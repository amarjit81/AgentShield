// The MCP file tools against the real API, policy, database and sandbox folder.
import bcrypt from 'bcryptjs';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import { prisma } from '../src/lib/prisma.js';
import { startSession } from '../src/services/authService.js';
import { registerAgent } from '../src/services/agentService.js';
import { executeSandboxFile, readSandboxFile } from '../src/services/sandboxFileTool.js';
import { createAgentClient } from '../../scripts/agent-client.js';
import { createFileTools } from '../../mcp/file-tools.js';

if (process.env.AGENTSHIELD_TEST_DATABASE !== '1') throw new Error('Use an isolated disposable database with AGENTSHIELD_TEST_DATABASE=1.');
const password = 'mcp-test-password';
const originalOrigin = process.env.APP_ORIGIN;
let listener, origin, managerAuth, tools, path;

const asManager = call => call.set('Cookie', `agentshield_session=${managerAuth.token}`).set('X-CSRF-Token', managerAuth.session.csrfToken);
const requestIdIn = result => result.text.match(/Request ID: ([0-9a-f-]{36})/)[1];
const fileText = async () => (await readSandboxFile(path)).content;
const auditEvents = async id => prisma.auditEvent.findMany({ where: { requestId: id }, orderBy: { id: 'asc' } });
async function approve(id) {
  const preview = await asManager(request(app).get(`/api/actions/${id}/file-preview`)).expect(200);
  await asManager(request(app).post(`/api/actions/${id}/review`)).send({ decision: 'APPROVE', fileSha256: preview.body.fileSha256 }).expect(200);
}

beforeAll(async () => {
  listener = app.listen(0, '127.0.0.1');
  await new Promise(resolve => listener.once('listening', resolve));
  origin = `http://127.0.0.1:${listener.address().port}`;
  process.env.APP_ORIGIN = origin;
});
beforeEach(async () => {
  path = `workspace/mcp-${randomUUID()}.txt`;
  await prisma.sandboxPolicy.deleteMany();
  await prisma.actionRequest.deleteMany(); await prisma.authSession.deleteMany(); await prisma.agent.deleteMany(); await prisma.user.deleteMany();
  const owner = await prisma.user.create({ data: { email: 'mcp-owner@example.test', role: 'USER', passwordHash: await bcrypt.hash(password, 4) } });
  const manager = await prisma.user.create({ data: { email: 'mcp-manager@example.test', role: 'MANAGER', passwordHash: 'unused' } });
  await registerAgent({ agentId: 'Claude-MCP', name: 'Claude through MCP', ownerEmail: owner.email, allowedTools: ['SANDBOX_FILE'] });
  managerAuth = await startSession(manager);
  tools = createFileTools(createAgentClient(origin), { email: owner.email, password, agentId: 'Claude-MCP' });
  await executeSandboxFile({ target: path, action: 'SANDBOX_FILE', arguments: { operation: 'WRITE', content: 'original' } });
});
afterAll(async () => {
  if (originalOrigin === undefined) delete process.env.APP_ORIGIN; else process.env.APP_ORIGIN = originalOrigin;
  await prisma.actionRequest.deleteMany(); await prisma.$disconnect();
  await new Promise(resolve => listener.close(resolve));
});

describe('MCP file tools', () => {
  it('creates and reads a file without approval', async () => {
    const created = `workspace/mcp-${randomUUID()}.txt`;
    expect(await tools.create({ path: created, content: 'hello' })).toMatchObject({ failed: false });
    expect((await tools.read({ path: created })).text).toContain('hello');
    expect(await prisma.actionRequest.count({ where: { agentId: 'Claude-MCP', status: 'EXECUTED' } })).toBe(2);
  });

  it('is blocked from a protected path', async () => {
    const result = await tools.read({ path: 'workspace/protected/salaries.txt' });
    expect(result).toMatchObject({ failed: true });
    expect(result.text).toContain('Blocked by policy');
  });

  it('changes a file only after approval, and only once', async () => {
    const id = requestIdIn(await tools.change({ path, content: 'updated' }));
    expect((await tools.change({ path, content: 'updated', request_id: id })).text).toContain('Waiting for a Manager');
    expect(await fileText()).toBe('original');

    await approve(id);
    expect((await tools.status({ request_id: id })).text).toContain('APPROVED');
    expect(await tools.change({ path, content: 'updated', request_id: id })).toMatchObject({ failed: false });
    expect(await fileText()).toBe('updated');

    expect((await tools.change({ path, content: 'updated', request_id: id })).text).toContain('REPLAY_DETECTED');
  });

  it('refuses an approved change if one character is different, and logs it', async () => {
    const id = requestIdIn(await tools.change({ path, content: 'pay 800' }));
    await approve(id);
    expect((await tools.change({ path, content: 'pay 8000', request_id: id })).text).toContain('EXECUTION_MISMATCH');
    expect(await fileText()).toBe('original');
    expect((await auditEvents(id)).at(-1)).toMatchObject({ event: 'EXECUTION_DENIED', details: { code: 'EXECUTION_MISMATCH' } });
  });

  it('refuses to use an approval for a different file or operation', async () => {
    const id = requestIdIn(await tools.change({ path, content: 'updated' }));
    await approve(id);
    expect((await tools.change({ path: 'workspace/other.txt', content: 'updated', request_id: id })).text).toContain('EXECUTION_MISMATCH');
    expect((await tools.remove({ path, request_id: id })).text).toContain('EXECUTION_MISMATCH');
    expect(await fileText()).toBe('original');
  });

  it('keeps the file when a Manager rejects the delete', async () => {
    const id = requestIdIn(await tools.remove({ path }));
    await asManager(request(app).post(`/api/actions/${id}/review`)).send({ decision: 'REJECT' }).expect(200);
    expect((await tools.remove({ path, request_id: id })).text).toContain('rejected');
    expect(await fileText()).toBe('original');
  });

  it('signs in again after its session is revoked', async () => {
    await tools.read({ path });
    await prisma.authSession.deleteMany({ where: { user: { email: 'mcp-owner@example.test' } } });
    expect((await tools.read({ path })).text).toContain('original');
  });
});
