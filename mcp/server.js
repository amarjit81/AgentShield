// MCP server: lets an AI app such as Claude Desktop use files through AgentShield.
// The AI app starts this process and talks to it over stdin/stdout, so nothing
// except MCP messages may be written to stdout. Use console.error for logs.
import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { z } from 'zod';
import { createAgentClient } from '../scripts/agent-client.js';
import { createFileTools } from './file-tools.js';

const { AGENTSHIELD_URL = 'http://localhost:5173', AGENTSHIELD_EMAIL = 'user@agentshield.test',
  AGENTSHIELD_PASSWORD, AGENTSHIELD_AGENT_ID = 'Claude-MCP' } = process.env;
if (!AGENTSHIELD_PASSWORD) {
  console.error('Set AGENTSHIELD_PASSWORD to the password of the AgentShield USER account.');
  process.exit(1);
}

const tools = createFileTools(createAgentClient(AGENTSHIELD_URL),
  { email: AGENTSHIELD_EMAIL, password: AGENTSHIELD_PASSWORD, agentId: AGENTSHIELD_AGENT_ID });

const path = z.string().describe('Lowercase path starting with workspace/, for example workspace/notes.txt. No spaces.');
const content = z.string().describe('The complete text of the file, at most 8,000 bytes.');
const request_id = z.uuid().optional()
  .describe('Only when continuing a request that a Manager has approved. Repeat the other inputs exactly.');

const definitions = [
  ['read_file', 'Read a text file.', { path, request_id }, tools.read, { readOnlyHint: true }],
  ['create_file', 'Create a new text file. Fails if the file already exists.', { path, content, request_id }, tools.create, { destructiveHint: false }],
  ['change_file', 'Replace the whole text of an existing file. Normally needs Manager approval.', { path, content, request_id }, tools.change, { destructiveHint: true }],
  ['delete_file', 'Delete a file. Normally needs Manager approval.', { path, request_id }, tools.remove, { destructiveHint: true }],
  ['request_status', 'Check whether a saved request is waiting, approved, rejected or finished. Runs nothing.', { request_id: z.uuid() }, tools.status, { readOnlyHint: true }],
];

serveStdio(() => {
  const server = new McpServer({ name: 'agentshield', version: '0.1.0' });
  for (const [name, description, inputs, handler, annotations] of definitions) {
    server.registerTool(name, { description, inputSchema: z.object(inputs), annotations }, async input => {
      const { text, failed } = await handler(input);
      return { content: [{ type: 'text', text }], isError: failed };
    });
  }
  return server;
});
