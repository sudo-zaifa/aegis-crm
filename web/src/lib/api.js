// Two separate auth realms: client workspace sessions and provider console sessions.
const KEYS = { app: 'aegis.app', console: 'aegis.console' };

export const session = {
  get: (realm) => { try { return sessionStorage.getItem(KEYS[realm]); } catch { return null; } },
  set: (realm, t) => { try { t ? sessionStorage.setItem(KEYS[realm], t) : sessionStorage.removeItem(KEYS[realm]); } catch { /* storage unavailable */ } },
};

export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function request(realm, method, path, body) {
  const headers = { 'content-type': 'application/json' };
  const t = session.get(realm);
  if (t) headers.authorization = `Bearer ${t}`;
  const res = await fetch(`/api${path}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && t) {
    session.set(realm, null);
    window.dispatchEvent(new CustomEvent('aegis:signed-out', { detail: realm }));
  }
  if (!res.ok) throw new ApiError(res.status, data.error || `Request failed (${res.status})`);
  return data;
}

const client = (realm, prefix = '') => ({
  get: (p) => request(realm, 'GET', prefix + p),
  post: (p, b = {}) => request(realm, 'POST', prefix + p, b),
  patch: (p, b = {}) => request(realm, 'PATCH', prefix + p, b),
  del: (p, b) => request(realm, 'DELETE', prefix + p, b),
});

export const api = client('app');
export const papi = client('console', '/provider');
