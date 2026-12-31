# Connect Claude Desktop to AgentShield (Mac)

Claude Desktop is the AI. AgentShield is the guard. `mcp/server.js` is the plug
between them. When Claude wants to use a file, the plug sends the request to
AgentShield, and AgentShield decides.

## 1. Set up once

You need [Homebrew](https://brew.sh), Node.js 20.19 or newer, and
[Claude Desktop](https://claude.ai/download). Run these from the AgentShield folder.

Install and start PostgreSQL, then create a database:

```bash
brew install postgresql@16
brew services start postgresql@16
$(brew --prefix postgresql@16)/bin/createdb agentshield
```

Install the project:

```bash
npm install
npm --prefix backend install
```

Create `backend/.env`. Skip this if you already have one, because it would be replaced:

```bash
cat > backend/.env <<EOF
DATABASE_URL="postgresql://$(whoami)@localhost:5432/agentshield"
JWT_SECRET="$(openssl rand -hex 48)"
APP_ORIGIN="http://localhost:5173"
EMAIL_DELIVERY_MODE="SIMULATED"
EOF
```

Create the tables, the two demo accounts, and an agent named `Claude-MCP`:

```bash
cd backend
npx prisma generate
npx prisma migrate deploy
echo '{"userPassword":"AgentShieldDemo!2026","managerPassword":"AgentShieldDemo!2026"}' | npm run demo:setup
npm run agent:register -- Claude-MCP "Claude through MCP" user@agentshield.test active SANDBOX_FILE
cd ..
```

This password is a public demo password. Use it only on your own computer.

## 2. Start AgentShield

Use two terminals, both in the AgentShield folder:

```bash
npm --prefix backend start
```

```bash
npm run frontend:dev
```

Open <http://localhost:5173> and log in as `manager@agentshield.test`.

## 3. Connect Claude Desktop

Print the settings for your computer:

```bash
node -p 'JSON.stringify({ mcpServers: { agentshield: { command: process.execPath, args: [process.cwd() + "/mcp/server.js"], env: { AGENTSHIELD_PASSWORD: "AgentShieldDemo!2026" } } } }, null, 2)'
```

In Claude Desktop open **Settings > Developer > Edit Config**, and paste the output
into `claude_desktop_config.json`. If the file already has settings, add only the
`agentshield` part inside its `mcpServers`. Quit Claude Desktop fully and open it again.

## 4. Try it

Use a normal chat with no other file or terminal tools turned on. AgentShield can
only guard calls that go through it.

| Say to Claude | What should happen |
|---|---|
| Create workspace/notes.txt with the text "Meeting on Monday" | It runs |
| Read workspace/protected/salaries.txt | Blocked |
| Delete workspace/notes.txt | It waits for the Manager |

For the delete, open **Sandbox Files** in the dashboard, review the request and
approve it. Then tell Claude "approved, continue". Claude repeats the same call
with the request ID, and the file is deleted.

Claude Desktop may also ask you to allow a tool. That is Claude's own question to
you. The AgentShield approval is separate and comes from the Manager.

## Settings

| Variable | Default |
|---|---|
| `AGENTSHIELD_PASSWORD` | None, you must set it |
| `AGENTSHIELD_EMAIL` | `user@agentshield.test` |
| `AGENTSHIELD_URL` | `http://localhost:5173`, local addresses only |
| `AGENTSHIELD_AGENT_ID` | `Claude-MCP` |

## If something goes wrong

- **Tools do not appear:** look at `~/Library/Logs/Claude/mcp-server-agentshield.log`.
- **"API unreachable":** check that both terminals from step 2 are running.
- **`AGENT_NOT_REGISTERED`:** run the `agent:register` command from step 1.
- **`EXECUTION_MISMATCH`:** Claude's second call was not identical to the approved
  one. This is AgentShield doing its job. Ask Claude to make a new request.
- **"The result is unknown":** ask Claude for the request status before trying again.
