// Persistent, isolated local API worker owned by ui-preview.js.
import { readdir, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { parseEnv } from 'node:util';

const root = fileURLToPath(new URL('../', import.meta.url));
const backend = join(root, 'backend');
// The local database tool is installed with the backend's development packages.
const require = createRequire(join(backend, 'package.json'));
let database, api, prisma, healthTimer, closing = false;
async function findTooling() {
  try { return require.resolve('@prisma/dev'); } catch { /* Search existing cache. */ }
  if (!process.env.LOCALAPPDATA) throw new Error('The local database tool is not installed. Run: npm --prefix backend install');
  const cache = join(process.env.LOCALAPPDATA, 'npm-cache', '_npx');
  for (const entry of await readdir(cache, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    try { return require.resolve(join(cache, entry.name, 'node_modules', '@prisma', 'dev')); }
    catch { /* Try next cached package. */ }
  }
  throw new Error('The local database tool is not installed. Run: npm --prefix backend install');
}
async function migrate() {
  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], {
      cwd: backend, env: process.env, stdio: 'inherit', windowsHide: true,
    });
    child.once('error', reject);
    child.once('exit', code => code === 0 ? resolve() : reject(new Error('Preview migrations failed.')));
  });
}
async function close() {
  if (closing) return;
  closing = true;
  clearInterval(healthTimer);
  if (api) await new Promise(resolve => api.close(resolve));
  await prisma?.$disconnect();
  await database?.close();
}
process.once('SIGINT', () => close().then(() => process.exit(0)));
process.once('SIGTERM', () => close().then(() => process.exit(0)));
process.on('message', message => {
  if (message === 'shutdown') close().then(() => process.exit(0));
});

async function previewSecret() {
  const directory = join(root, 'tmp');
  const path = join(directory, 'ui-preview-session-secret');
  await mkdir(directory, { recursive: true });
  try { return await readFile(path, 'utf8'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const secret = randomBytes(48).toString('hex');
  await writeFile(path, secret, { flag: 'wx', mode: 0o600 });
  return secret;
}

try {
  const tooling = (await findTooling()).replace(/\.cjs$/, '.js');
  const { startPrismaDevServer } = await import(pathToFileURL(tooling).href);
  database = await startPrismaDevServer({ name: 'agentshield-ui-review-persistent', persistenceMode: 'stateful',
    port: 51413, databasePort: 51414, shadowDatabasePort: 51415, streamsPort: 51416 });
  const url = new URL(database.database.connectionString);
  url.searchParams.set('sslmode', 'disable');
  url.searchParams.set('connection_limit', '1');
  process.env.DATABASE_URL = url.href;
  process.env.APP_ORIGIN = 'http://127.0.0.1:5174';
  process.env.JWT_SECRET = await previewSecret();
  process.env.NODE_ENV = 'development';
  const emailEnv = parseEnv(await readFile(join(backend, '.env'), 'utf8').catch(error => {
    if (error.code === 'ENOENT') return '';
    throw error;
  }));
  for (const key of ['EMAIL_DELIVERY_MODE', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM', 'EMAIL_ALLOWED_RECIPIENTS']) {
    if (emailEnv[key] !== undefined) process.env[key] = emailEnv[key];
  }
  process.env.EMAIL_DELIVERY_MODE = emailEnv.EMAIL_DELIVERY_MODE || 'SIMULATED';
  await migrate();
  const { setupDemo } = await import('../backend/src/services/demoService.js');
  await setupDemo({ userPassword: 'AgentShieldDemo!2026', managerPassword: 'AgentShieldDemo!2026' });
  ({ prisma } = await import('../backend/src/lib/prisma.js'));
  const { app } = await import('../backend/src/app.js');
  api = app.listen(3000, '127.0.0.1', () => {
    console.log('Local review API ready. Open http://127.0.0.1:5174/');
    console.log('USER: user@agentshield.test | MANAGER: manager@agentshield.test');
    console.log('Both preview passwords: AgentShieldDemo!2026');
    console.log(`Persistent local review database. Email mode: ${process.env.EMAIL_DELIVERY_MODE}.`);
    process.send?.('ready');
    let checking = false;
    healthTimer = setInterval(async () => {
      if (checking || closing) return;
      checking = true;
      try { await prisma.$queryRaw`SELECT 1`; process.send?.('healthy'); }
      catch { process.send?.('unhealthy'); }
      finally { checking = false; }
    }, 10000);
  });
  api.once('error', async error => { console.error(error.message); await close(); process.exit(1); });
} catch (error) {
  console.error('Local preview failed:', error.message);
  await close();
  process.exit(1);
}
