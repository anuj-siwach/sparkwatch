export class ApiError extends Error {
  constructor(message, status, code, issues) { super(message); this.status = status; this.code = code; this.issues = issues; }
}

let token = null;
let onAuthLost = () => {};
let refreshing = null;
export const setToken = (t) => { token = t; };
export const setAuthLostHandler = (fn) => { onAuthLost = fn; };

async function send(path, { method = 'GET', body, form, query } = {}) {
  const qs = query ? '?' + new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => [k, v instanceof Date ? v.toISOString() : String(v)])) : '';
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers['Content-Type'] = 'application/json';
  try {
    return await fetch(`/api${path}${qs}`, { method, headers, credentials: 'same-origin', body: form || (body ? JSON.stringify(body) : undefined) });
  } catch {
    throw new ApiError('Cannot reach the server. Check your connection and try again.', 0, 'network');
  }
}

export function refreshSession() {
  refreshing ||= send('/auth/refresh', { method: 'POST' })
    .then(async (r) => { if (!r.ok) throw new ApiError('Session expired', 401, 'unauthenticated'); const d = await r.json(); token = d.accessToken; return d; })
    .finally(() => { refreshing = null; });
  return refreshing;
}

async function parse(res, raw) {
  if (res.ok) return raw ? res : res.status === 204 ? null : res.json();
  let d = {};
  try { d = await res.json(); } catch { /* non-JSON error body */ }
  throw new ApiError(d.error || (res.status >= 500 ? 'The server had a problem. Please try again.' : 'Request failed'), res.status, d.code, d.issues);
}

/** JSON API call. Retries once after a silent token refresh. Pass raw:true to get the Response (downloads). */
export async function api(path, opts = {}) {
  let res = await send(path, opts);
  if (res.status === 401 && !path.startsWith('/auth/')) {
    try { await refreshSession(); res = await send(path, opts); }
    catch { onAuthLost(); throw new ApiError('Your session has expired. Please sign in again.', 401, 'unauthenticated'); }
  }
  return parse(res, opts.raw);
}

export const authCall = async (path, body) => { const d = await parse(await send(path, { method: 'POST', body })); token = d.accessToken; return d; };
export const logoutCall = async () => { try { await send('/auth/logout', { method: 'POST' }); } finally { token = null; } };

export async function download(path, query, filename) {
  const res = await api(path, { query, raw: true });
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.append(a); a.click(); a.remove(); URL.revokeObjectURL(url);
}
