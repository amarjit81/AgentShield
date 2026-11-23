// One command owns the frontend and the isolated API/database worker.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));
let worker, frontend, restartTimer, watchdog, stopping = false;
let lastHealthy = Date.now(), failures = 0;

function startWorker() {
  if (stopping) return;
  lastHealthy = Date.now();
  const child = spawn(process.execPath, ['scripts/ui-preview-api.js'], {
    cwd: root, stdio: ['ignore', 'inherit', 'inherit', 'ipc'], windowsHide: true,
  });
  worker = child;
  child.on('message', async message => {
    if (worker !== child || stopping) return;
    if (message === 'ready' || message === 'healthy') lastHealthy = Date.now();
    if (message === 'unhealthy') { console.error('Preview database health check failed. Restarting owned worker.'); restartWorker(); }
    if (message !== 'ready') return;
    failures = 0;
    if (!frontend) {
      try {
        frontend = await createServer({ root, server: { host: '127.0.0.1', port: 5174, strictPort: true,
          proxy: { '/api': { target: 'http://127.0.0.1:3000', configure(proxy) {
            proxy.on('error', (_error, _request, response) => {
              if (!response.headersSent && typeof response.writeHead === 'function') {
                response.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
                response.end(JSON.stringify({ error: 'PREVIEW_STARTING', message: 'The local preview service is restarting. Please try again in a few seconds.' }));
              }
            });
          } } },
        } });
        await frontend.listen();
        console.log('ALL SERVICES READY: http://127.0.0.1:5174/');
      } catch (error) { console.error('Preview frontend failed:', error.message); await stop(1); }
    } else console.log('Preview API/database recovered.');
  });
  child.on('error', error => console.error('Preview worker error:', error.message));
  child.on('exit', (code, signal) => {
    if (worker === child) worker = undefined;
    if (stopping) return;
    const delay = Math.min(30000, 2000 * 2 ** Math.min(failures++, 4));
    console.error(`Preview worker exited (${signal || code}); retrying in ${delay / 1000}s.`);
    restartTimer = setTimeout(startWorker, delay);
  });
}
function restartWorker() {
  const child = worker;
  if (!child || child.stopping) return;
  child.stopping = true;
  if (child.connected) child.send('shutdown');
  const deadline = setTimeout(() => child.kill(), 8000);
  child.once('exit', () => clearTimeout(deadline));
}
async function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  clearTimeout(restartTimer); clearInterval(watchdog);
  await frontend?.close();
  if (worker) await new Promise(resolve => {
    const child = worker;
    child.once('exit', resolve);
    restartWorker();
  });
  process.exit(code);
}
process.once('SIGINT', () => stop());
process.once('SIGTERM', () => stop());
watchdog = setInterval(() => {
  if (worker && Date.now() - lastHealthy > 90000) {
    console.error('Preview worker stopped answering database health checks.'); restartWorker();
  }
}, 10000);
console.log('Starting managed local preview. Production and the original database are not used.');
startWorker();
