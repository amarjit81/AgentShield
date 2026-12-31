import test from 'node:test';
import assert from 'node:assert/strict';
import { createFileTools } from './file-tools.js';

const id = '0b8f7c1e-1111-4222-8333-444455556666';
const fail = (code, message = 'message') => async () => { throw Object.assign(new Error(message), { code }); };
function setup(overrides = {}) {
  const calls = [];
  const client = { login: async () => ({ user: { role: 'USER' } }), logout: async () => {}, ...overrides };
  for (const [name, original] of Object.entries(client)) client[name] = (...args) => { calls.push(name); return original(...args); };
  return { calls, tools: createFileTools(client, { email: 'user@example.test', password: 'secret-password', agentId: 'Claude-MCP' }) };
}

test('an expired session signs in again and repeats the call once', async () => {
  let attempts = 0;
  const { calls, tools } = setup({ get: async () => {
    attempts += 1;
    if (attempts === 1) await fail('AUTH_REQUIRED')();
    return { status: 'APPROVED', target: 'workspace/a.txt', arguments: { operation: 'DELETE' } };
  } });
  assert.match((await tools.status({ request_id: id })).text, /APPROVED/);
  assert.deepEqual(calls, ['login', 'get', 'login', 'get']);
});

test('a session that keeps failing stops after one repeat', async () => {
  const { calls, tools } = setup({ get: fail('AUTH_REQUIRED') });
  assert.equal((await tools.status({ request_id: id })).failed, true);
  assert.deepEqual(calls, ['login', 'get', 'login', 'get']);
});

test('calls made together share one login', async () => {
  const { calls, tools } = setup({ get: async () => ({ status: 'APPROVED', target: 'x', arguments: {} }) });
  await Promise.all([tools.status({ request_id: id }), tools.status({ request_id: id })]);
  assert.equal(calls.filter(name => name === 'login').length, 1);
});

test('a refused call keeps the session, so logins are not wasted', async () => {
  const { calls, tools } = setup({ get: fail('ACTION_NOT_FOUND') });
  await tools.status({ request_id: id });
  await tools.status({ request_id: id });
  assert.deepEqual(calls, ['login', 'get', 'get']);
});

for (const code of [undefined, 'SANDBOX_OUTCOME_UNKNOWN', 'INTERNAL_SERVER_ERROR']) test(`an execution with an unknown result (${code}) is never repeated`, async () => {
  const { calls, tools } = setup({ submit: async () => ({ status: 'AUTHORIZED', requestId: id }), execute: fail(code) });
  const result = await tools.create({ path: 'workspace/a.txt', content: 'a' });
  assert.equal(calls.filter(name => name === 'execute').length, 1);
  assert.equal(result.failed, true);
  assert.match(result.text, /may have run/);
  assert.match(result.text, new RegExp(id));
});

test('a failed submission is reported as not run and is not repeated', async () => {
  const { calls, tools } = setup({ submit: fail(undefined, 'Local API unreachable') });
  assert.match((await tools.remove({ path: 'workspace/a.txt' })).text, /Nothing was run/);
  assert.deepEqual(calls, ['login', 'submit']);
});

test('a Manager account is refused before any file request', async () => {
  const { calls, tools } = setup({ login: async () => ({ user: { role: 'MANAGER' } }), submit: async () => assert.fail('must not submit') });
  assert.match((await tools.read({ path: 'workspace/a.txt' })).text, /USER account/);
  assert.deepEqual(calls, ['login', 'logout']);
});

test('the password never appears in what the agent sees', async () => {
  const { tools } = setup({ login: fail('INVALID_CREDENTIALS', 'Email or password is incorrect.') });
  assert.doesNotMatch((await tools.read({ path: 'workspace/a.txt' })).text, /secret-password/);
});
