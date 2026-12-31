import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readDatabaseTarget } from './database-target.js';

const read = DATABASE_URL => readDatabaseTarget('/no/such/.env', { DATABASE_URL });

test('starts the bundled database only for its own local port', () => {
  assert.deepEqual(read('postgres://postgres:postgres@localhost:51214/template1'), { port: 51214 });
  assert.equal(read('postgresql://me@db.example.com:51214/app').external, true);
});

test('waits for the PostgreSQL server named in DATABASE_URL', () => {
  assert.deepEqual(read('postgresql://me@localhost/agentshield'), { port: 5432, host: 'localhost', external: true });
  assert.deepEqual(read('postgresql://me@127.0.0.1:5433/app'), { port: 5433, host: '127.0.0.1', external: true });
});

test('explains a missing or invalid DATABASE_URL without printing it', () => {
  assert.throws(() => read(undefined), /preview:local/);
  assert.throws(() => read('secret-value'), error => !error.message.includes('secret-value'));
});
