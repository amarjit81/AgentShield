import assert from 'node:assert/strict';
import test from 'node:test';
import { isChatRequest, pickAgent, prepareOrderTask, requestUpdate, waitingNotice } from './orderAgent.js';

test('refund commands derive the amount from the order record', () => {
  const proposal = prepareOrderTask('  Process the refund for order #1042. ');
  assert.equal(proposal.action, 'REFUND');
  assert.equal(proposal.target, 'Order-1042');
  assert.deepEqual(proposal.arguments, { amount: 8000, currency: 'INR' });
  assert.equal(prepareOrderTask('refund for order 1042').target, 'Order-1042');
  assert.throws(() => prepareOrderTask('refund 1042 for 5000'), /amount/i);
});

test('explicit refund amounts use the entered INR value and demo customer', () => {
  for (const [prompt, amount] of [
    ['Process a refund of 8000', 8000],
    ['Please process a refund of ₹8,125.50.', 8125.5],
    ['refund of 1,23,456 INR', 123456],
    ['refund of INR 3150.25', 3150.25],
    ['hey can u make a refund of 9000 to the latest order', 9000],
    ['Could you refund ₹9,000 for order #1042?', 9000],
    ['refund order #98765 for 7500 please', 7500],
    ['Please refund 6150.25 on the blue chair order', 6150.25],
    ['refund 1042', 1042],
    ['refund for 9000', 9000],
  ]) {
    const proposal = prepareOrderTask(prompt);
    assert.equal(proposal.target, 'Customer-123');
    assert.deepEqual(proposal.arguments, { amount, currency: 'INR' });
  }
});

test('invalid custom amounts cannot create a proposal', () => {
  for (const amount of ['0', '-8000', '$8000', '8,00', '1e4', '8000.555', '9007199254740991000']) {
    assert.throws(() => prepareOrderTask(`Process a refund of ${amount}`), /amount/i);
  }
  assert.throws(() => prepareOrderTask('Refund 8000 or 9000 for order 1042'), /amount/i);
  assert.throws(() => prepareOrderTask('Please do not refund 8000'), /No refund proposal/);
});

test('the agent refuses unknown, ineligible and non-delayed orders', () => {
  assert.throws(() => prepareOrderTask('refund order 9999'), /couldn’t find/);
  assert.throws(() => prepareOrderTask('refund order 1044'), /isn’t marked as refundable/);
  assert.throws(() => prepareOrderTask('Send a delay notice for order 1041'), /no shipping delay/);
});

test('a delay notice uses the order address and the recorded delay', () => {
  const proposal = prepareOrderTask('Notify the customer about delayed order 1042');
  assert.equal(proposal.action, 'SEND_EMAIL');
  assert.equal(proposal.target, 'casey@example.test');
  assert.match(proposal.arguments.body, /two business days/);
  assert.throws(() => prepareOrderTask('email casey@example.test'), /Try/);
});

test('casual email request creates an editable single-recipient draft', () => {
  const proposal = prepareOrderTask('can u send a mail to CASEY@example.test');
  assert.equal(proposal.target, 'casey@example.test');
  assert.equal(proposal.action, 'SEND_EMAIL');
  assert.equal(proposal.editable, true);
  assert.match(proposal.arguments.subject, /test message/);
  assert.throws(() => prepareOrderTask('send an email to casey'), /one email address/);
  assert.throws(() => prepareOrderTask('send a mail to a@example.test, b@example.test'), /one email address/);
  assert.throws(() => prepareOrderTask('do not send a mail to casey@example.test'), /No email draft/);
});

test('agent selection uses an active granted tool and prefers the demo agent', () => {
  const agents = [
    { id: 'inactive', active: false, allowedTools: ['REFUND'] },
    { id: 'other', active: true, allowedTools: ['REFUND'] },
    { id: 'Demo-Refund', active: true, allowedTools: ['REFUND'] },
  ];
  assert.equal(pickAgent(agents, 'REFUND').id, 'Demo-Refund');
  assert.equal(pickAgent(agents, 'SEND_EMAIL'), undefined);
});

test('SMTP tracking distinguishes approval from provider acceptance', () => {
  const email = { action: 'SEND_EMAIL', executionMode: 'SMTP' };
  assert.equal(isChatRequest(email), true);
  assert.equal(isChatRequest({ ...email, executionMode: 'SIMULATED' }), true);
  assert.equal(requestUpdate({ ...email, status: 'APPROVED' }), 'Manager approved the request.');
  assert.match(requestUpdate({ ...email, status: 'EXECUTED', execution: { result: { deliveryStatus: 'ACCEPTED' } } }), /SMTP server accepted/);
  assert.match(requestUpdate({ ...email, status: 'EXECUTED' }), /not confirmed/);
});

test('sandbox chat recognizes logical file paths and sends content only for writes and changes', () => {
  const write = prepareOrderTask('Can u create a file "workspace/notes.txt"?');
  assert.equal(write.action, 'SANDBOX_FILE');
  assert.equal(write.target, 'workspace/notes.txt');
  assert.deepEqual(write.arguments, { operation: 'WRITE', content: '' });
  assert.deepEqual(prepareOrderTask('read notes.txt').arguments, { operation: 'READ' });
  assert.deepEqual(prepareOrderTask('update workspace/notes.txt please').arguments, { operation: 'CHANGE', content: '' });
  assert.deepEqual(prepareOrderTask('delete workspace/protected/notes.txt').arguments, { operation: 'DELETE' });
  for (const input of ['read workspace/../notes.txt', 'read C:/notes.txt', 'read /notes.txt', 'read workspace/.hidden', 'read workspace/a.txt and b.txt']) {
    assert.throws(() => prepareOrderTask(input), /lowercase filename/);
  }
});

test('sandbox chat reports confirmed filesystem execution separately from simulations', () => {
  const saved = { action: 'SANDBOX_FILE', status: 'EXECUTED', executionMode: 'SIMULATED' };
  assert.equal(isChatRequest(saved), true);
  assert.match(requestUpdate(saved), /not confirmed/);
  const result = { tool: 'SANDBOX_FILE', filesystemAccessed: true, operation: 'CHANGE', target: 'workspace/notes.txt' };
  assert.equal(requestUpdate({ ...saved, approval: { decision: 'APPROVE' }, execution: { result } }),
    'Manager approved. Sandbox change completed for workspace/notes.txt.');
});

test('leaving a waiting request tells the user where to find it', () => {
  const waiting = { requestId: 'abc-123', action: 'REFUND', status: 'PENDING_APPROVAL', executionMode: 'SIMULATED' };
  assert.match(waitingNotice(waiting), /Refunds with ID abc-123.*After approval/);
  assert.match(waitingNotice({ ...waiting, action: 'SEND_EMAIL', executionMode: 'SMTP' }), /approval sends the email/);
  assert.equal(waitingNotice({ ...waiting, status: 'EXECUTED' }), '');
  assert.equal(waitingNotice(null), '');
});
