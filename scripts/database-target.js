import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

// The port used by backend/scripts/start-local-database.js.
export const localDatabasePort = 51214;
const localHosts = ['localhost', '127.0.0.1', '[::1]'];

// Decide whether the supervisor starts the bundled database or waits for the
// PostgreSQL server named in backend/.env. Real environment variables win, as in dotenv.
export function readDatabaseTarget(envPath, env = process.env) {
  let saved = {};
  try { saved = parseEnv(readFileSync(envPath, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const value = env.DATABASE_URL ?? saved.DATABASE_URL;
  if (!value) {
    throw new Error('DATABASE_URL is missing. For a ready-made local demo run: npm run preview:local\nTo use your own PostgreSQL, create backend/.env first (see Local setup in README.md).');
  }
  let url;
  try { url = new URL(value); }
  catch { throw new Error('DATABASE_URL in backend/.env is not a valid PostgreSQL URL.'); }
  const port = Number(url.port || 5432);
  if (localHosts.includes(url.hostname) && port === localDatabasePort) return { port };
  return { port, host: url.hostname.replace(/^\[|\]$/g, ''), external: true };
}
