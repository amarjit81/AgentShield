const operations = {
  read: 'READ', open: 'READ', create: 'WRITE', write: 'WRITE',
  change: 'CHANGE', update: 'CHANGE', edit: 'CHANGE', delete: 'DELETE', remove: 'DELETE',
};

export function hasFileContent(operation) {
  return operation === 'WRITE' || operation === 'CHANGE';
}

export function prepareSandboxTask(command) {
  const match = command.trim().match(/^(?:hey[, ]+)?(?:(?:can|could|would) (?:you|u) )?(?:please )?(read|open|create|write|change|update|edit|delete|remove)(?: (?:to|the|a|an|new|sandbox|file))* (.+)$/is);
  if (!match) return null;
  const operation = operations[match[1].toLowerCase()];
  const input = match[2].trim().replace(/\s+please[.!?]?$/i, '').replace(/[.!?]$/, '').replace(/^(["'])(.*)\1$/, '$2');
  // Only logical sandbox paths. A bare name is shorthand for a file in workspace/.
  const target = input.includes('/') ? input : `workspace/${input}`;
  if (target.length > 240 || !/^workspace\/(?:[a-z0-9][a-z0-9_-]*(?:\.[a-z0-9_-]+)*\/)*[a-z0-9][a-z0-9_-]*(?:\.[a-z0-9_-]+)*$/.test(target)) {
    throw new Error('Use a lowercase filename or a path under workspace/, like workspace/notes.txt. Then enter any file content in the proposal.');
  }
  const editable = hasFileContent(operation);
  return {
    action: 'SANDBOX_FILE', target, editable,
    arguments: editable ? { operation, content: '' } : { operation },
    explanation: editable
      ? `I prepared a ${operation === 'WRITE' ? 'create file' : 'replace file contents'} request for ${target}. Enter the text and review the proposal before submitting it.`
      : `I prepared a ${operation.toLowerCase()} request for ${target}. Review the path before submitting it to AgentShield.`,
  };
}
