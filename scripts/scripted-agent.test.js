import test from 'node:test';
import assert from 'node:assert/strict';
import { finishRequest, runMaintenance } from './scripted-agent.js';
import { localOrigin } from './agent-client.js';

test('credentials can only be sent to a loopback HTTP origin', () => {
  assert.equal(localOrigin('http://127.0.0.1:5174'), 'http://127.0.0.1:5174');
  for (const url of ['https://example.com', 'http://127.0.0.1.evil.test', 'http://user:pass@localhost', 'http://localhost/api', 'file:///tmp']) {
    assert.throws(() => localOrigin(url));
  }
});
for (const status of ['BLOCKED', 'REJECTED', 'FAILED']) test(`${status} stops without execution`, async () => {
  let executed = false;
  await assert.rejects(finishRequest({ get: async () => ({ action: 'SANDBOX_FILE', status }), execute: () => { executed = true; } }, 'request', { log: () => {} }), { code: status });
  assert.equal(executed, false);
});
test('pending request times out without execution or resubmission', async () => {
  let executed = false;
  await assert.rejects(finishRequest({ get: async () => ({ action: 'SANDBOX_FILE', status: 'PENDING_APPROVAL' }), execute: () => { executed = true; } }, 'saved-id', { timeout: 0, log: () => {} }), { code: 'WAIT_TIMEOUT' });
  assert.equal(executed, false);
});
test('approved request executes exactly its saved payload once', async () => {
  const record = { action: 'SANDBOX_FILE', status: 'APPROVED', agentId: 'Agent', target: 'workspace/a.txt', arguments: { operation: 'CHANGE', content: 'Approved text' } };
  let calls = 0;
  await finishRequest({ get: async () => record, execute: async (id, body) => {
    calls++; assert.equal(id, 'saved-id'); const { status, ...expected } = record; assert.deepEqual(body, expected);
    return { status: 'EXECUTED', execution: { result: { tool: 'SANDBOX_FILE' } } };
  } }, 'saved-id', { log: () => {} });
  assert.equal(calls, 1);
});
test('uncertain execution is never retried', async () => {
  let calls = 0;
  await assert.rejects(finishRequest({ get: async () => ({ action: 'SANDBOX_FILE', status: 'AUTHORIZED', arguments: {} }), execute: async () => { calls++; throw new Error('Network interrupted'); } }, 'saved-id', { log: () => {} }));
  assert.equal(calls, 1);
});
test('executed request returns existing receipt without replay', async () => {
  const receipt = { tool: 'SANDBOX_FILE', content: 'existing' };
  assert.deepEqual(await finishRequest({ get: async () => ({ action: 'SANDBOX_FILE', status: 'EXECUTED', execution: { result: receipt } }) }, 'saved-id', { log: () => {} }), receipt);
});
test('maintenance stops immediately if policy blocks the first step', async () => {
  let submissions = 0;
  await assert.rejects(runMaintenance({ submit: async () => { submissions++; return { requestId: 'blocked' }; }, get: async () => ({ action: 'SANDBOX_FILE', status: 'BLOCKED' }) }, { log: () => {} }), { code: 'BLOCKED' });
  assert.equal(submissions, 1);
});
