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
  const type = res.headers.get('content-type') || '';
  const data = type.includes('application/json') ? await res.json() : await res.text();
  // The hosted test version wants its access code again: show the code screen, keep the login
  if (res.status === 401 && data?.error === 'site_locked') {
    window.dispatchEvent(new Event('habrio:site-locked'));
    throw new ApiError(401, 'Enter the access code to continue.');
  }
  if (res.status === 401 && app) clearToken(app);
  if (res.status === 413) throw new ApiError(413, 'That is too large to send. Try a smaller photo.');
  if (!res.ok) throw new ApiError(res.status, (data && data.error) || `Error ${res.status}`);
  return data;
}

/**
 * A phone photo made smaller before it is sent (longest side 1600 px, JPEG): quicker to upload, and under the
 * hosted version's limit of about 4 MB per request. A photo the browser cannot read is sent as it is.
 */
async function shrink(file, max = 1600, quality = 0.82) {
  if (!/^image\//.test(file.type) || file.type === 'image/gif' || file.size < 300 * 1024) return file;
  try {
    const img = await createImageBitmap(file);
    const scale = Math.min(1, max / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    img.close?.();
    const blob = await new Promise((done) => canvas.toBlob(done, 'image/jpeg', quality));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], `${file.name.replace(/\.[^.]+$/, '') || 'photo'}.jpg`, { type: 'image/jpeg' });
  } catch {
    return file;
  }
}

/** api('resident').get('/resident/requests') */
export function api(app) {
  return {
    get: (p) => request(app, 'GET', p),
    post: (p, b = {}) => request(app, 'POST', p, b),
    put: (p, b = {}) => request(app, 'PUT', p, b),
    patch: (p, b = {}) => request(app, 'PATCH', p, b),
    del: (p) => request(app, 'DELETE', p),
    /** Up to 6 photos, each made smaller first and sent on its own (one large photo never holds up the rest). */
    async upload(files) {
      const urls = [];
      for (const f of [...files].slice(0, 6)) {
        const fd = new FormData();
        fd.append('photos', await shrink(f));
        urls.push(...(await request(app, 'POST', '/uploads', fd)).urls);
      }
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
