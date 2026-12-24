import { useEffect, useRef, useState } from 'react';

export const workspacePaths = { REFUND: 'refunds', SEND_EMAIL: 'email', SANDBOX_FILE: 'sandbox-files' };
const chatPath = '#/agent-chat';
export function readWorkspace(allowChat = false) {
  if (allowChat && location.hash === chatPath) return 'AGENT_CHAT';
  return Object.entries(workspacePaths).find(([, path]) => location.hash === `#/domains/${path}`)?.[0] || null;
}
const routeHash = action => action === 'AGENT_CHAT' ? chatPath : action ? `#/domains/${workspacePaths[action]}` : '#/';
export default function useWorkspaceNavigation(locked, onDomainChange, allowChat = false) {
  const [page, setPage] = useState(() => readWorkspace(allowChat));
  const current = useRef(page);
  const config = useRef({ locked, onDomainChange, allowChat });
  config.current = { locked, onDomainChange, allowChat };
  function navigate(action, { replace = false, notify = true } = {}) {
    if (config.current.locked || (action === 'AGENT_CHAT' && !config.current.allowChat)) return;
    history[replace ? 'replaceState' : 'pushState'](null, '', routeHash(action));
    current.current = action;
    if (workspacePaths[action] && notify) config.current.onDomainChange(action);
    setPage(action);
  }
  useEffect(() => {
    const changed = () => {
      if (config.current.locked) { history.replaceState(null, '', routeHash(current.current)); return; }
      const action = readWorkspace(config.current.allowChat);
      current.current = action;
      if (workspacePaths[action]) config.current.onDomainChange(action);
      setPage(action);
    };
    window.addEventListener('hashchange', changed);
    return () => window.removeEventListener('hashchange', changed);
  }, []);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      document.getElementById('workspace-heading')?.focus({ preventScroll: true });
      window.scrollTo({ top: 0, behavior: 'instant' });
    });
    return () => cancelAnimationFrame(frame);
  }, [page]);
  return { page, navigate };
}
