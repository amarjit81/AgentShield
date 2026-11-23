import { parseArgs } from 'node:util';
import { randomUUID } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { createAgentClient } from './agent-client.js';

// All file operations, including reads, go through AgentShield. No fs imports.
export async function finishRequest(client, id, { timeout = 300000, interval = 2000, log = console.log, sleep = pause, signal } = {}) {
  const deadline = Date.now() + timeout;
  let lastStatus;
  while (true) {
    signal?.throwIfAborted();
    const record = await client.get(id);
    if (record.action !== 'SANDBOX_FILE') throw new Error('This runner only executes sandbox file requests.');
    if (record.status !== lastStatus) {
      log(`Status: ${record.status}`); lastStatus = record.status;
      if (record.status === 'PENDING_APPROVAL') log('Waiting for Manager approval (Ctrl+C stops the runner, not the saved request).');
    }
    if (record.status === 'EXECUTED') return record.execution?.result;
    if (['BLOCKED', 'REJECTED', 'FAILED'].includes(record.status)) {
      throw Object.assign(new Error(`Stopped: ${record.status}. No file execution requested.`), { code: record.status });
    }
    if (['AUTHORIZED', 'APPROVED'].includes(record.status)) {
      // Execute once using the saved payload. Never invent or modify authorization.
      const result = await client.execute(id, { agentId: record.agentId, action: record.action,
        target: record.target, arguments: record.arguments });
      if (result.status !== 'EXECUTED' || result.execution?.result?.tool !== 'SANDBOX_FILE') {
        throw new Error('Execution not confirmed. Inspect the saved request; no retry was attempted.');
      }
      log(`Executed: ${record.arguments.operation} ${record.target}`);
      return result.execution.result;
    }
    if (record.status !== 'PENDING_APPROVAL') throw new Error(`Unexpected request status: ${record.status}`);
    if (Date.now() >= deadline) throw Object.assign(new Error(`Approval wait expired. Request remains saved. Resume with --resume ${id}.`), { code: 'WAIT_TIMEOUT' });
    await sleep(Math.min(interval, Math.max(1, deadline - Date.now())), undefined, { signal });
  }
}

export async function runMaintenance(client, { agentId = 'Demo-Sandbox', log = console.log, ...waitOptions } = {}) {
  const target = `workspace/agent-runs/summary-${randomUUID()}.txt`;
  async function action(operation, content) {
    const created = await client.submit({ agentId, action: 'SANDBOX_FILE', target,
      arguments: { operation, ...(content === undefined ? {} : { content }) } });
    if (!created.requestId) throw new Error('Submission returned no request ID. Stop and inspect the server before rerunning.');
    log(`Request ID: ${created.requestId}`);
    log(`${operation}: ${target}`);
    const result = await finishRequest(client, created.requestId, { ...waitOptions, log });
    const audit = await client.audit(created.requestId);
    log(`Audit: ${audit.events.map(event => event.event).join(' → ')}`);
    return result;
  }
  log('SCRIPTED WORKSPACE AGENT / no LLM / all tools mediated by AgentShield');
  await action('WRITE', 'Project summary\nStatus: draft\n');
  const read = await action('READ');
  if (typeof read?.content !== 'string') throw new Error('Read receipt did not include file contents.');
  const replacement = `${read.content}Review: human approval required before this update.\nStatus: ready for team review\n`;
  log('Proposing a real file change. In Manager > Sandbox Files, review the current file and approve or reject.');
  await action('CHANGE', replacement);
  const verified = await action('READ');
  if (verified.content !== replacement) throw new Error('Read-back did not match the proposed content. Inspect the saved receipts.');
  log(`COMPLETE: verified the updated file through AgentShield: ${target}`);
  return target;
}

async function main() {
  const { values } = parseArgs({ options: {
    demo: { type: 'boolean', default: false }, help: { type: 'boolean', default: false },
    url: { type: 'string', default: 'http://127.0.0.1:5174' }, email: { type: 'string', default: 'user@agentshield.test' },
    agent: { type: 'string', default: 'Demo-Sandbox' }, resume: { type: 'string' },
    'timeout-seconds': { type: 'string', default: '300' }, scenario: { type: 'string', default: 'maintenance' },
  } });
  if (values.help) {
    console.log('node scripts/scripted-agent.js --demo [--scenario maintenance|blocked] [--resume REQUEST_UUID] [--timeout-seconds 300]');
    console.log('Without --demo, provide the USER password on stdin; it is never accepted as a command argument. Local HTTP origins only.');
    return;
  }
  const timeout = Number(values['timeout-seconds']) * 1000;
  if (!Number.isInteger(timeout) || timeout < 1000 || timeout > 1800000) throw new Error('Timeout must be 1–1800 seconds.');
  if (!['maintenance', 'blocked'].includes(values.scenario)) throw new Error('Scenario must be maintenance or blocked.');
  if (values.resume && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(values.resume)) throw new Error('Resume requires a request UUID.');
  const cancellation = new AbortController();
  const cancelled = () => cancellation.abort();
  process.once('SIGINT', cancelled); process.once('SIGTERM', cancelled);
  const client = createAgentClient(values.url, cancellation.signal);
  let password = 'AgentShieldDemo!2026';
  if (!values.demo) {
    if (process.stdin.isTTY) throw new Error('Provide the USER password on stdin, or use --demo for the public local review account.');
    password = ''; for await (const chunk of process.stdin) { password += chunk; if (password.length > 100) throw new Error('Password input too long.'); }
    password = password.replace(/\r?\n$/, '');
  }
  try {
    const session = await client.login(values.email, password);
    password = '';
    if (session.user.role !== 'USER') throw new Error('Use a USER account; this runner never acts as a Manager.');
    const { agents } = await client.agents();
    if (!agents.some(agent => agent.id === values.agent && agent.active && agent.allowedTools.includes('SANDBOX_FILE'))) {
      throw new Error('The account has no active matching sandbox agent. Register/grant it using the existing operator tools.');
    }
    if (values.resume) {
      const record = await client.get(values.resume);
      if (record.agentId !== values.agent) throw new Error('Saved request belongs to a different agent.');
      await finishRequest(client, values.resume, { timeout, signal: cancellation.signal });
      console.log('Resumed request complete. No remaining workflow steps are automatically created.');
    } else if (values.scenario === 'blocked') {
      const created = await client.submit({ agentId: values.agent, action: 'SANDBOX_FILE',
        target: 'workspace/protected/agent-demo.txt', arguments: { operation: 'READ' } });
      console.log(`Request ID: ${created.requestId}`);
      if (created.decision !== 'BLOCK') throw new Error('Current policy did not block this proposal. Stopped without execution.');
      console.log('BLOCKED by policy. No execution call or filesystem read was made.');
    } else await runMaintenance(client, { agentId: values.agent, timeout, signal: cancellation.signal });
  } finally {
    await client.logout().catch(() => console.error('Session logout was not confirmed; it will expire normally.'));
    process.removeListener('SIGINT', cancelled); process.removeListener('SIGTERM', cancelled);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
