import { prepareSandboxTask } from './sandboxChat.js';

// Fictional order records used by the deterministic Agent Chat demo.
export const demoOrders = [
  { id: '1041', amount: 2000, refund: true, item: 'Desk lamp' },
  { id: '1042', amount: 8000, refund: true, item: 'Office chair', delay: 'two business days', recipient: 'casey@example.test' },
  { id: '1043', amount: 25000, refund: true, item: 'Standing desk' },
  { id: '1044', amount: 1200, refund: false, item: 'Notebook set' },
];

export const formatRupees = amount => `₹${new Intl.NumberFormat('en-IN').format(amount)}`;
export const refundPrompt = id => `Process the refund for order ${id}`;
export const amountRefundPrompt = 'Process a refund of 8000';
export const delayPrompt = 'Notify the customer about delayed order 1042';

const refundWord = /\brefund\b/;
const contextTail = /\s+(?:for|to|on|against|regarding|related to|because of)\s+(?=[\p{L}#]).+$/u;

function refundAmountFrom(input) {
  const start = refundWord.exec(input);
  if (!start) return null;
  const before = input.slice(0, start.index);
  const after = input.slice(start.index + start[0].length).trim();
  if (/\b(?:do not|don['’]?t|never|what if|should i)\b/.test(before)) {
    throw new Error('No refund proposal was created. Ask directly if you want to prepare one.');
  }
  // Order-first wording needs an explicit amount marker after the order ID.
  const orderFirst = after.match(/^(?:for\s+(?:the\s+)?)?order\s+#?\d+\s+(?:of|for|amount(?: of)?)\s+(.+)$/);
  const amountFirst = after.match(/^(?:(?:of|for|amount(?: of)?)\s+)?((?:₹|inr\b|[+\-\d$€£]).*)$/);
  const candidate = orderFirst?.[1] ?? amountFirst?.[1];
  if (!candidate) return null;

  const amount = candidate.replace(contextTail, '').replace(/[, ]+please$/, '').trim();
  return amount;
}

function prepareAmountRefund(input) {
  const currencyAmount = input.replace(/^(?:₹|inr\b)\s*/, '').replace(/\s+(?:inr|rupees?)$/, '');
  // Accept plain figures, 1,234,567 or 12,34,567, with up to two decimal places.
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})+,\d{3})(?:\.\d{1,2})?$/.test(currencyAmount)) {
    throw new Error('Enter a positive INR amount, such as 8000, ₹8,000, or 8000.50.');
  }
  const [rupees, paise = ''] = currencyAmount.replaceAll(',', '').split('.');
  const minorUnits = Number(rupees + paise.padEnd(2, '0'));
  if (!Number.isSafeInteger(minorUnits) || minorUnits <= 0) throw new Error('Enter a positive INR amount within the supported range.');
  const amount = minorUnits / 100;
  if (Math.round(amount * 100) !== minorUnits) throw new Error('That amount is too large to represent accurately.');
  return {
    action: 'REFUND', target: 'Customer-123', arguments: { amount, currency: 'INR' },
    explanation: `I prepared a ${formatRupees(amount)} refund simulation for demo customer Customer-123. Review the proposal before I submit it.`,
  };
}

export function prepareOrderTask(command) {
  const input = command.trim().toLowerCase().replace(/[.!?]+$/, '').trimEnd().replace(/\s+/g, ' ');
  const email = input.match(/\b(?:send|draft|write) (?:an? )?(?:e-?mail|mail)(?: (?:to )?)?\s*(.*)$/);
  if (email) {
    const recipient = email[1].replace(/,? please$/, '').trim();
    if (/\b(?:do not|don['’]?t|never)\b/.test(input.slice(0, email.index))) {
      throw new Error('No email draft was created. Ask directly if you want to prepare one.');
    }
    if (recipient.length > 254 || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9]+(?:[.-][a-z0-9]+)*\.[a-z]{2,}$/i.test(recipient)) {
      throw new Error('Give me one email address, like “Send a mail to casey@example.test.” You can edit the subject and message in the draft.');
    }
    return {
      action: 'SEND_EMAIL', target: recipient, editable: true,
      arguments: { subject: 'AgentShield test message', body: 'Hello,\n\nThis is a test message for the AgentShield email approval demo.' },
      explanation: `I prepared an email draft to ${recipient}. Check delivery mode, edit the message, and confirm before submitting.`,
    };
  }
  const sandbox = prepareSandboxTask(command);
  if (sandbox) return sandbox;
  const amountRefund = refundAmountFrom(input);
  if (amountRefund !== null) return prepareAmountRefund(amountRefund);
  const refund = input.match(/\brefund (?:(?:for (?:the )?)?order |(?=#))#?(\d{4})$/);
  const notice = input.match(/^(?:notify (?:the )?customer (?:about|for) (?:the )?(?:delayed )?order|send (?:a )?delay notice for (?:the )?order) #?(\d{4})$/);
  const id = refund?.[1] ?? notice?.[1];
  if (!id) throw new Error('Try “Refund 8000,” “Send a mail to casey@example.test,” or “Create file workspace/notes.txt.”');
  const order = demoOrders.find(item => item.id === id);
  if (!order) throw new Error(`I couldn’t find demo order ${id}. Choose an order from the list.`);

  if (refund) {
    if (!order.refund) throw new Error(`Order ${id} isn’t marked as refundable. I didn’t create a request.`);
    return {
      action: 'REFUND', target: `Order-${id}`, arguments: { amount: order.amount, currency: 'INR' },
      explanation: `I found order ${id} in the demo records. Its refundable amount is ${formatRupees(order.amount)}. Review the proposal before I submit it.`,
    };
  }
  if (!order.delay) throw new Error(`Order ${id} has no shipping delay on record. I didn’t create a request.`);
  return {
    action: 'SEND_EMAIL', target: order.recipient,
    arguments: {
      subject: `Update on order ${id}`,
      body: `Hi Casey,\n\nYour ${order.item.toLowerCase()} order (${id}) will ship about ${order.delay} later than expected. We’re sorry for the delay and will share tracking when it ships.\n\nThanks,\nCustomer Support`,
    },
    explanation: `I found a delay of ${order.delay} on order ${id} and drafted a notice to the customer address in the demo record. Review the proposal before I submit it as a simulation.`,
  };
}

export function pickAgent(agents, action) {
  const eligible = agents.filter(agent => agent.active && agent.allowedTools.includes(action));
  const preferred = { REFUND: 'Demo-Refund', SEND_EMAIL: 'Demo-Email', SANDBOX_FILE: 'Demo-Sandbox' }[action];
  return eligible.find(agent => agent.id === preferred) ?? eligible[0];
}

export function isChatRequest(record) {
  // The backend uses SIMULATED as the non-SMTP mode label, including for real sandbox files.
  return (['REFUND', 'SEND_EMAIL', 'SANDBOX_FILE'].includes(record?.action) && record.executionMode === 'SIMULATED')
    || (record?.action === 'SEND_EMAIL' && record.executionMode === 'SMTP');
}

export function waitingNotice(record) {
  if (record?.status !== 'PENDING_APPROVAL') return '';
  const workspace = { REFUND: 'Refunds', SEND_EMAIL: 'Email', SANDBOX_FILE: 'Sandbox Files' }[record.action];
  const next = record.executionMode === 'SMTP' ? 'Manager approval sends the email.' : 'After approval, load this ID there to run it.';
  return `Your earlier request is still waiting for a Manager. Find it in ${workspace} with ID ${record.requestId}. ${next}`;
}

export function requestUpdate(record) {
  const reason = record.policyDecision?.reason ?? record.reason;
  switch (record.status) {
    case 'PENDING_APPROVAL': return 'Waiting for Manager approval. The request is in the review queue.';
    case 'AUTHORIZED': return 'AgentShield allowed this request under the current policy.';
    case 'APPROVED': return 'Manager approved the request.';
    case 'BLOCKED': return `Blocked by policy. ${reason || 'The action did not run.'}`;
    case 'REJECTED': return 'Manager rejected the request. The action did not run.';
    case 'EXECUTED': {
      if (record.executionMode === 'SMTP') {
        return record.execution?.result?.deliveryStatus === 'ACCEPTED'
          ? 'The SMTP server accepted the email. Check the recipient’s inbox or spam folder.'
          : 'Email acceptance was not confirmed. Open the saved receipt for details.';
      }
      if (record.action === 'SANDBOX_FILE') {
        const result = record.execution?.result;
        if (result?.tool !== 'SANDBOX_FILE' || result.filesystemAccessed !== true || result.operationStatus) {
          return 'The file operation is not confirmed. Open the saved request for details.';
        }
        const detail = `Sandbox ${result.operation.toLowerCase()} completed for ${result.target}.`;
        return record.approval?.decision === 'APPROVE' ? `Manager approved. ${detail}` : detail;
      }
      if (record.execution?.result?.simulated !== true) return 'Execution was recorded. Open the saved request for its receipt.';
      const detail = record.action === 'REFUND' ? 'Refund simulation completed.' : 'Email simulation completed. No email was delivered.';
      return record.approval?.decision === 'APPROVE' ? `Manager approved. ${detail}` : detail;
    }
    case 'FAILED': return record.executionMode === 'SMTP'
      ? 'Email delivery was not confirmed. Check the saved receipt before submitting another email.'
      : 'The action could not be completed. Open the saved request for details.';
    default: return 'Checking the saved request.';
  }
}
