// A session client for the existing API, with no database or filesystem access.
export function localOrigin(value) {
  const url = new URL(value);
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('This demo accepts only a loopback HTTP origin, such as http://127.0.0.1:5174.');
  }
  return url.origin;
}
export function createAgentClient(baseUrl, signal) {
  const origin = localOrigin(baseUrl);
  let cookie = '', csrfToken = '';
  async function request(path, body) {
    let response;
    try {
      const timeout = AbortSignal.timeout(10000);
      response = await fetch(`${origin}/api${path}`, { redirect: 'error', signal: signal && path !== '/auth/logout' ? AbortSignal.any([signal, timeout]) : timeout,
        headers: { Cookie: cookie, Origin: origin, 'X-AgentShield-Client': 'dashboard',
          'X-CSRF-Token': csrfToken, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
      });
    } catch { throw new Error('Local API unreachable or timed out. No mutation will be retried automatically; inspect any printed request ID before resuming.'); }
    const data = response.status === 204 ? null : await response.json().catch(() => null);
    if (!response.ok) throw Object.assign(new Error(data?.message || `API returned HTTP ${response.status}.`), { code: data?.error });
    if (path === '/auth/login') {
      const header = response.headers.getSetCookie().find(value => value.startsWith('agentshield_session='));
      if (!header || !data?.csrfToken) throw new Error('Login response did not include a session and CSRF token.');
      cookie = header.split(';')[0]; csrfToken = data.csrfToken;
    }
    return data;
  }
  return {
    login: (email, password) => request('/auth/login', { email, password }),
    agents: () => request('/agents'),
    submit: body => request('/actions', body),
    get: id => request(`/actions/${encodeURIComponent(id)}`),
    execute: (id, body) => request(`/actions/${encodeURIComponent(id)}/execute`, body),
    audit: (id, after = 0) => request(`/actions/${encodeURIComponent(id)}/audit?after=${after}&limit=100`),
    logout: async () => { try { if (cookie) await request('/auth/logout', {}); } finally { cookie = ''; csrfToken = ''; } },
  };
}
