import { useEffect, useRef, useState } from 'react';
import { Button, TextField } from '@mui/material';
import { createAction, executeAction, getAction, getEmailDelivery } from '../services/actions';
import { getAgents } from '../services/agents';
import {
  amountRefundPrompt, delayPrompt, demoOrders, formatRupees, isChatRequest, pickAgent,
  prepareOrderTask, refundPrompt, requestUpdate, waitingNotice,
} from '../services/orderAgent';

const ready = ['APPROVED', 'AUTHORIZED'];
const live = ['PENDING_APPROVAL', ...ready];
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const welcome = 'Try “Refund ₹9,000,” “Send a mail to casey@example.test,” or “Create file workspace/notes.txt.” I’ll show you a proposal to review.';
const titles = { REFUND: 'Refund simulation', SEND_EMAIL: 'Email simulation', SANDBOX_FILE: 'Sandbox file request' };
const operationNames = { READ: 'Read file', WRITE: 'Create file', CHANGE: 'Replace file contents', DELETE: 'Delete file' };
const byteLength = text => new TextEncoder().encode(text).length;
const dispatching = saved => saved?.execution?.result?.operationStatus === 'DISPATCHING'
  || saved?.execution?.result?.deliveryStatus === 'DISPATCHING';

function readTracking(key) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key));
    return uuid.test(saved?.id ?? '') ? { id: saved.id, attempted: saved.attempted === true } : null;
  } catch { return null; }
}

function Proposal({ proposal, busy, onSubmit, onCancel, onEdit, delivery }) {
  const { subject, body, operation, content } = proposal.arguments;
  const tooLong = (body !== undefined && byteLength(body) > 8000) || (content !== undefined && byteLength(content) > 8000);
  const incomplete = proposal.action === 'SEND_EMAIL' && (!subject.trim() || !body.trim());
  const isEmail = proposal.action === 'SEND_EMAIL';
  const real = isEmail && delivery?.mode === 'SMTP';
  const unavailable = isEmail && (!delivery?.ready || (real && !proposal.editable));
  return <div className="agent-proposal">
    <span className="agent-tag">{unavailable ? 'Draft' : 'Ready to submit'}</span>
    <h3>{real ? 'Real email' : isEmail && !delivery?.ready ? 'Email draft' : titles[proposal.action]}</h3>
    {isEmail && <p>
      {!delivery ? 'Checking delivery settings…' : !delivery.ready ? 'Email delivery is unavailable. Retrying automatically. Your draft will stay here.'
        : real && !proposal.editable ? 'Sample order notices use fictional addresses and require simulation mode.'
        : real ? `From ${delivery.from}. If Manager approval is required, approving sends the real email.`
        : 'Simulation mode. No email will be delivered.'}
    </p>}
    {proposal.action === 'REFUND' ? <div className="agent-amount">
      <strong>{formatRupees(proposal.arguments.amount)}</strong><span>{proposal.target}</span>
    </div> : proposal.action === 'SANDBOX_FILE' ? <div className="agent-email-preview">
      <p><strong>{operationNames[operation]}</strong></p>
      <code className="file-path">{proposal.target}</code>
      {proposal.editable && <div>
        <TextField fullWidth size="small" multiline minRows={3} maxRows={6} label="File contents" value={content} disabled={busy}
          helperText={tooLong ? 'Use at most 8,000 bytes.' : 'Plain text. Leaving this empty will produce an empty file.'}
          slotProps={{ htmlInput: { maxLength: 8000 } }} onChange={event => onEdit('content', event.target.value)} />
      </div>}
      {operation === 'DELETE' && <p>Execution will remove the file from the demo workspace.</p>}
    </div> : <div className="agent-email-preview">
      <p><strong>To</strong> {proposal.target}</p>
      {proposal.editable ? <div className="agent-email-fields">
        <TextField fullWidth size="small" label="Subject" value={subject} disabled={busy} slotProps={{ htmlInput: { maxLength: 200 } }}
          onChange={event => onEdit('subject', event.target.value)} />
        <TextField fullWidth size="small" multiline minRows={3} maxRows={6} label="Message" value={body} disabled={busy}
          helperText={tooLong ? 'Use at most 8,000 bytes.' : undefined}
          slotProps={{ htmlInput: { maxLength: 8000 } }} onChange={event => onEdit('body', event.target.value)} />
      </div> : <><p><strong>Subject</strong> {subject}</p><div>{body}</div></>}
    </div>}
    <div className="agent-task-actions">
      <Button variant="contained" disabled={busy || incomplete || tooLong || unavailable} onClick={onSubmit}>{busy ? 'Submitting…' : 'Submit to AgentShield'}</Button>
      <Button disabled={busy} onClick={onCancel}>Cancel proposal</Button>
    </div>
  </div>;
}

export default function AgentChat({ userId, onBack, onOpenRequest, onBusyChange }) {
  const storageKey = `agentshield-chat:v1:${userId}`;
  const [tracking, setTracking] = useState(() => readTracking(storageKey));
  const [record, setRecord] = useState(null);
  const [prompt, setPrompt] = useState('');
  const [proposal, setProposal] = useState(null);
  const [delivery, setDelivery] = useState(null);
  const [messages, setMessages] = useState([{ sender: 'agent', text: welcome }]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [syncError, setSyncError] = useState('');
  const [checkVersion, setCheckVersion] = useState(0);
  const writeInProgress = useRef(false);
  const lastStatus = useRef('');
  const automaticId = useRef(null);
  const attemptedId = useRef(tracking?.attempted ? tracking.id : null);
  const log = useRef(null);
  const heading = useRef(null);
  const requestId = tracking?.id;
  const checkingEmailDelivery = proposal?.action === 'SEND_EMAIL' && !delivery?.ready;

  useEffect(() => {
    if (!checkingEmailDelivery) return;
    const controller = new AbortController();
    let timer;
    async function checkDelivery() {
      let config;
      try { config = await getEmailDelivery(controller.signal); }
      catch { config = { ready: false }; }
      if (controller.signal.aborted) return;
      setDelivery(config);
      if (!config.ready) timer = setTimeout(checkDelivery, 3000);
    }
    checkDelivery();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [checkingEmailDelivery]);

  function remember(saved) {
    setTracking(saved);
    try {
      if (saved) sessionStorage.setItem(storageKey, JSON.stringify(saved));
      else sessionStorage.removeItem(storageKey);
    } catch { /* The current page can still track its request. */ }
  }

  function say(sender, text) { setMessages(previous => [...previous, { sender, text }]); }
  function observe(saved) {
    setRecord(saved);
    const status = dispatching(saved) ? 'DISPATCHING' : saved.status;
    if (status === lastStatus.current) return;
    lastStatus.current = status;
    say('agent', status === 'DISPATCHING' ? 'Execution is in progress. I’ll check for its saved result.' : requestUpdate(saved));
  }

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [messages, proposal, error, syncError]);

  async function complete(saved) {
    if (writeInProgress.current || attemptedId.current === saved.requestId || !ready.includes(saved.status)) return;
    if (!isChatRequest(saved) || saved.execution) return;
    writeInProgress.current = true;
    attemptedId.current = saved.requestId;
    remember({ id: saved.requestId, attempted: true });
    setBusy(true); onBusyChange(true); setError('');
    try {
      await executeAction(saved.requestId, {
        agentId: saved.agentId, action: saved.action, target: saved.target, arguments: saved.arguments,
      });
    } catch (err) {
      setError(`Execution response: ${err.message} Check the saved status before taking another action.`);
    } finally {
      writeInProgress.current = false;
      setBusy(false); onBusyChange(false);
      setCheckVersion(value => value + 1);
    }
  }

  useEffect(() => {
    if (!requestId) return;
    const controller = new AbortController();
    let timer;
    function schedule() { timer = setTimeout(check, 3000); }
    async function check() {
      try {
        const saved = await getAction(requestId, controller.signal);
        if (controller.signal.aborted) return;
        if (saved.requestId !== requestId || !isChatRequest(saved) || !saved.arguments) {
          setSyncError('This saved request cannot be tracked in Agent Chat. Use its domain workspace.');
          return;
        }
        setSyncError('');
        observe(saved);
        if (saved.executionMode !== 'SMTP' && ready.includes(saved.status) && automaticId.current === requestId && attemptedId.current !== requestId && !saved.execution) {
          await complete(saved);
        } else if (saved.status === 'PENDING_APPROVAL' || dispatching(saved)
          || (saved.executionMode === 'SMTP' && saved.status === 'APPROVED' && !saved.execution)) schedule();
      } catch (err) {
        if (controller.signal.aborted) return;
        setSyncError(err.code === 'ACTION_NOT_FOUND' ? 'The saved request is no longer available to this account.' : 'Can’t refresh the request right now. Trying again shortly.');
        if (err.code !== 'ACTION_NOT_FOUND') schedule();
      }
    }
    check();
    return () => { controller.abort(); clearTimeout(timer); };
    // The request ID and explicit refresh are the only triggers. The observer checks
    // current refs before any write and always uses the server's saved action.
  }, [requestId, checkVersion]);

  function prepare(command) {
    if (!command.trim() || busy || tracking || proposal) return;
    setPrompt('');
    setDelivery(null);
    setError('');
    say('you', command.trim());
    try {
      const prepared = prepareOrderTask(command);
      setProposal(prepared);
      say('agent', prepared.explanation);
    } catch (err) { say('agent', err.message); }
  }

  async function submit() {
    if (!proposal || writeInProgress.current) return;
    writeInProgress.current = true;
    setBusy(true); onBusyChange(true); setError('');
    let posting = false;
    try {
      const { action: tool, target, arguments: args } = proposal;
      const action = { action: tool, target, arguments: args };
      if (tool === 'SEND_EMAIL' && (!delivery?.ready || (delivery.mode === 'SMTP' && !proposal.editable))) {
        throw new Error('Email is unavailable for this draft.');
      }
      const agents = await getAgents();
      const agent = pickAgent(agents, action.action);
      if (!agent) throw new Error('This account needs an active registered agent with permission for this action.');
      posting = true;
      const created = await createAction({ agentId: agent.id, ...action }, tool === 'SEND_EMAIL' ? delivery.mode : undefined);
      if (!uuid.test(created.requestId ?? '')) throw new Error('The server did not return a valid request ID.');
      setProposal(null);
      automaticId.current = created.requestId;
      remember({ id: created.requestId, attempted: false });
      if (isChatRequest(created)) observe(created);
    } catch (err) {
      if (err.code === 'EMAIL_MODE_CHANGED') {
        setDelivery(null);
        setError('Email delivery mode changed. Review the updated mode before submitting again.');
      } else if (posting && !(err.status >= 400 && err.status < 500)) {
        setProposal(null);
        setError(`Submission could not be confirmed. Check the Manager queue before submitting again. ${err.message}`);
      } else setError(err.message);
    } finally {
      writeInProgress.current = false;
      setBusy(false); onBusyChange(false);
    }
  }

  function newTask() {
    // Leaving a waiting request only stops following it here. It stays in the Manager queue.
    const notice = waitingNotice(record);
    remember(null);
    automaticId.current = null;
    attemptedId.current = null;
    lastStatus.current = '';
    setRecord(null); setProposal(null); setError(''); setSyncError('');
    setMessages([...(notice ? [{ sender: 'agent', text: notice }] : []), { sender: 'agent', text: welcome }]);
  }

  const locked = Boolean(proposal || tracking || busy);
  const isRealEmail = record?.executionMode === 'SMTP';
  const canComplete = record && ready.includes(record.status) && !record.execution && !tracking?.attempted
    && (isRealEmail ? record.status === 'AUTHORIZED' : automaticId.current !== requestId);
  const completeLabel = isRealEmail ? 'Send real email' : record?.action === 'SANDBOX_FILE' ? 'Run file operation' : 'Complete simulation';
  const readContent = record?.action === 'SANDBOX_FILE' && record.status === 'EXECUTED'
    && record.execution?.result?.operation === 'READ' ? record.execution.result.content : undefined;
  const canStartOver = tracking && (
    (!record && (syncError.includes('no longer') || syncError.includes('cannot be tracked')))
    || Boolean(record && (!live.includes(record.status) || record.status === 'PENDING_APPROVAL' || (ready.includes(record.status) && tracking.attempted && error)))
  );

  return <div className="agent-workspace">
    <div className="workspace-breadcrumb">
      <Button onClick={onBack} disabled={busy}>← Back to dashboard</Button>
    </div>
    <header className="agent-workspace-heading">
      <div><h1 ref={heading} id="workspace-heading" tabIndex={-1}>Agent Chat</h1>
        <p>Prepare a refund, email or sandbox request. Follow the decision and result in chat.</p>
      </div>
      <span className="agent-tag">Scripted demo</span>
    </header>
    <div className="agent-layout">
      <aside className="agent-orders" aria-labelledby="agent-orders-title">
        <h2 id="agent-orders-title">Sample orders</h2>
        <p>Choose an order to prepare its refund. The active policy decides what happens next.</p>
        <ul>{demoOrders.map(order => <li key={order.id}>
          <button type="button" disabled={locked} onClick={() => prepare(refundPrompt(order.id))}>
            <span><strong>#{order.id}</strong><small>{order.item}</small></span>
            <span>{order.refund ? formatRupees(order.amount) : 'Not refundable'}</span>
          </button>
        </li>)}</ul>
        <Button variant="outlined" size="small" disabled={locked} onClick={() => prepare(delayPrompt)}>Draft a delay notice for #1042</Button>
        <Button variant="outlined" size="small" disabled={locked} sx={{ mt: 1 }} onClick={() => prepare('Create file workspace/chat-notes.txt')}>Create a sandbox note</Button>
      </aside>
      <section className="agent-console" aria-labelledby="agent-console-title">
        <div className="agent-console-heading">
          <h2 id="agent-console-title">Conversation</h2>
          {record?.status && <span className={`status-tag status-${record.status.toLowerCase()}`}>{record.status.replaceAll('_', ' ')}</span>}
        </div>
        <div className="agent-chat-log" ref={log} role="log" aria-label="Agent conversation">
          {messages.map((message, index) => <div key={index} className={`agent-message from-${message.sender}`}>
            <span>{message.sender === 'you' ? 'You' : 'Agent'}</span><p>{message.text}</p>
          </div>)}
          {proposal && <Proposal proposal={proposal} delivery={delivery} busy={busy} onSubmit={submit}
            onEdit={(field, value) => setProposal(current => ({ ...current, arguments: { ...current.arguments, [field]: value } }))}
            onCancel={() => { setProposal(null); setError(''); say('agent', 'Proposal canceled.'); }} />}
          {typeof readContent === 'string' && <div className="file-content"><h3>File contents</h3><pre>{readContent || '(empty file)'}</pre></div>}
          {requestId && !record && !syncError && <p role="status">Checking saved request…</p>}
          {error && <p className="agent-chat-error" role="alert">{error}</p>}
          {syncError && <p className="agent-chat-error" role="status">{syncError}</p>}
        </div>
        {requestId && <div className="agent-ticket">
          <code title={requestId}>Request {requestId}</code>
          <div className="agent-task-actions">
            {record && <Button size="small" disabled={busy} onClick={() => onOpenRequest(record)}>Open saved request</Button>}
            <Button size="small" disabled={busy} onClick={() => setCheckVersion(value => value + 1)}>Check status</Button>
            {canComplete && <Button size="small" variant="contained" disabled={busy} onClick={() => complete(record)}>{completeLabel}</Button>}
            {canStartOver && <Button size="small" variant="outlined" disabled={busy} onClick={newTask}>New task</Button>}
          </div>
          {record?.status === 'PENDING_APPROVAL' && <p className="agent-ticket-hint">You can wait here for the Manager, or select New task. This request will stay in the review queue.</p>}
          {canComplete && <p className="agent-ticket-hint">This request is ready. Select {completeLabel} to resume it in this page.</p>}
        </div>}
        <form className="agent-composer" onSubmit={event => { event.preventDefault(); prepare(prompt); }}>
          <TextField fullWidth size="small" label="Give the agent a task" placeholder={amountRefundPrompt}
            value={prompt} disabled={locked} onChange={event => setPrompt(event.target.value)} slotProps={{ htmlInput: { maxLength: 160 } }} />
          <Button type="submit" variant="contained" disabled={locked || !prompt.trim()}>Prepare task</Button>
        </form>
      </section>
    </div>
  </div>;
}
