// Talks to the Habrio server. Each app (resident, assistant, admin) keeps its own login,
// so you can test all three side by side in different browser tabs.

const tokenKey = (app) => `habrio.token.${app}`;
export const getToken = (app) => localStorage.getItem(tokenKey(app));
export const setToken = (app, token) => localStorage.setItem(tokenKey(app), token);
export const clearToken = (app) => localStorage.removeItem(tokenKey(app));

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function request(app, method, path, body) {
  const headers = {};
  const token = app ? getToken(app) : null;
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(`/api${path}`, { method, headers, body: payload });
  } catch {
    throw new ApiError(0, 'Cannot reach the Habrio server. Is it running?');
  }
  if (res.status === 401 && app) clearToken(app);
  const type = res.headers.get('content-type') || '';
  const data = type.includes('application/json') ? await res.json() : await res.text();
  if (!res.ok) throw new ApiError(res.status, (data && data.error) || `Error ${res.status}`);
  return data;
}

/** api('resident').get('/resident/requests') */
export function api(app) {
  return {
    get: (p) => request(app, 'GET', p),
    post: (p, b = {}) => request(app, 'POST', p, b),
    put: (p, b = {}) => request(app, 'PUT', p, b),
    patch: (p, b = {}) => request(app, 'PATCH', p, b),
    del: (p) => request(app, 'DELETE', p),
    async upload(files) {
      const fd = new FormData();
      [...files].slice(0, 6).forEach((f) => fd.append('photos', f));
      const { urls } = await request(app, 'POST', '/uploads', fd);
      return urls;
    },
    async download(p, filename) {
      const res = await fetch(`/api${p}`, { headers: { Authorization: `Bearer ${getToken(app)}` } });
      if (!res.ok) throw new ApiError(res.status, 'Download failed');
      const blob = await res.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = filename;
      a.click();
      URL.revokeObjectURL(a.href);
    },
  };
}
