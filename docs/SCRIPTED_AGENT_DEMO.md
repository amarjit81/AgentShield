# Scripted workspace agent demo

This is a deterministic automation script, not an AI/LLM agent. It uses the same
authenticated API as the User dashboard. Both User and Manager dashboards remain
available. No new backend, database schema, model API key or paid service is needed.

## Start the local preview

From the repository folder:

```powershell
npm run preview:start
```

Open [the local dashboard](http://127.0.0.1:5174/). Select Sandbox Files after login.
The local preview has these accounts (both passwords: `AgentShieldDemo!2026`):

- User: `user@agentshield.test`
- Manager: `manager@agentshield.test`

These are public local demo credentials. The runner deliberately refuses remote
origins. It does not connect to the submitted deployment or change its accounts.

## Run the agent

Keep a terminal open in the repository and run:

```powershell
npm run agent:demo
```

With the default sandbox policy, the runner:

1. Logs in as User and confirms Demo-Sandbox is active with SANDBOX_FILE permission.
2. Requests WRITE for a unique `workspace/agent-runs/summary-<uuid>.txt` file.
3. Executes the authorized request through AgentShield, then requests/executes READ.
4. Submits CHANGE with a proposed summary update and prints the saved request ID.
5. Polls its saved request while the Manager reviews it.
6. On approval, requests execution with exactly the saved action payload.
7. Requests READ again and checks that the actual contents match the proposal.

Every successful step prints its saved audit events (the first page, up to 100
events). There is no direct filesystem access in the runner; the backend sandbox
tool performs the real operation after policy/approval checks. Files are real,
but limited to the existing ignored local demo workspace. Running again uses a
new filename and does not overwrite earlier runs.

## Review as Manager

Open the dashboard as `manager@agentshield.test` and enter **Sandbox Files**.
The pending CHANGE appears automatically. Select the request matching the path
printed in the terminal. Read the current-file preview and proposed replacement,
then choose Approve or Reject. Approval saves the reviewed file hash; the existing
backend refuses execution if the file changes after review.

The script never approves its own request or uses a Manager session. Rejection or
a policy block stops the workflow without attempting that operation. Earlier
authorized steps remain completed; this demo does not roll them back.

To demonstrate a block without any execution:

```powershell
npm run agent:demo -- --scenario blocked
```

This submits a READ proposal for `workspace/protected/agent-demo.txt`, checks for
the BLOCK policy decision, and stops without calling execute. A changed policy
that does not block the proposal also causes the runner to stop without execution.

## Waiting, stopping, and resuming

The approval wait defaults to five minutes; use `--timeout-seconds 600` for ten.
Ctrl+C stops the runner; it does not withdraw or delete a saved request. Session
logout is attempted on normal completion, error and graceful cancellation. If the
process is forcibly terminated its session expires normally.

```powershell
npm run agent:demo -- --resume REQUEST_UUID
```

Resume retrieves the saved request and processes only that one operation. It does
not repeat completed execution or recreate the remaining maintenance steps. Inspect
the saved request/receipt before resuming after a network failure. POSTs are never
automatically retried because a lost response does not prove the server did nothing.

Custom accounts can use `node scripts/scripted-agent.js --email ... --agent ...`
with a password on stdin (never in command arguments). `--url` accepts only a local
HTTP origin and must match APP_ORIGIN. The account must be USER and must own an
active sandbox agent. No new machine credential scheme or unattended scheduling
has been implemented; this is a local interactive integration demonstration.

Run the runner's dependency-free behavior tests with:

```powershell
node --test scripts/scripted-agent.test.js
```
