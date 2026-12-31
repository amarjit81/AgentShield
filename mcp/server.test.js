// Starts the real server process and talks to it with the official MCP client.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const server = fileURLToPath(new URL('./server.js', import.meta.url));

test('refuses to start without a password', () => {
  const { AGENTSHIELD_PASSWORD: _unused, ...env } = process.env;
  const result = spawnSync(process.execPath, [server], { env, encoding: 'utf8', timeout: 10000 });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /AGENTSHIELD_PASSWORD/);
  assert.equal(result.stdout, '');
});

test('offers only the file tools and passes a policy block back to the agent', async context => {
  const submitted = [];
  const api = createServer(async (request, response) => {
    let text = '';
    for await (const chunk of request) text += chunk;
    response.setHeader('Content-Type', 'application/json');
    if (request.url === '/api/auth/login') {
      response.setHeader('Set-Cookie', 'agentshield_session=test; Path=/api');
      return response.end(JSON.stringify({ user: { role: 'USER' }, csrfToken: 'test' }));
    }
    submitted.push(JSON.parse(text));
    return response.end(JSON.stringify({ requestId: 'saved-id', status: 'BLOCKED', reason: 'Protected path.' }));
  });
  await new Promise(resolve => api.listen(0, '127.0.0.1', resolve));
  context.after(() => api.close());

  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [server],
    env: { ...process.env, AGENTSHIELD_URL: `http://127.0.0.1:${api.address().port}`, AGENTSHIELD_PASSWORD: 'test-password' } }));
  context.after(() => client.close());

  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(tool => tool.name), ['read_file', 'create_file', 'change_file', 'delete_file', 'request_status']);

  const result = await client.callTool({ name: 'read_file', arguments: { path: 'workspace/protected/salaries.txt' } });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /Blocked by policy/);
  assert.deepEqual(submitted, [{ agentId: 'Claude-MCP', action: 'SANDBOX_FILE',
    target: 'workspace/protected/salaries.txt', arguments: { operation: 'READ' } }]);
});
