// Where photos live. With SUPABASE_SECRET_KEY set they go to Supabase Storage (a private bucket), which the hosted
// version on Vercel needs because its disk is temporary; otherwise to the uploads/ folder on this computer.
// Either way a photo's address in the app is /uploads/<name>, so nothing else needs to know where it is kept.
import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config.js';

const TYPES = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.heic': 'image/heic', '.heif': 'image/heif' };
export const photoType = (name) => TYPES[path.extname(String(name)).toLowerCase()] || 'application/octet-stream';

/** A stored photo's file name from its address or name, with nothing that could reach outside the folder or bucket. */
export const photoName = (urlOrName) => path.basename(String(urlOrName || '')).replace(/[^A-Za-z0-9._-]/g, '');

// The new Supabase secret keys (sb_secret_…) go in the apikey header; the older service_role key is a JWT and also
// goes in Authorization.
const authHeaders = () => {
  const key = config.supabaseSecretKey;
  return { apikey: key, ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}) };
};
const objectUrl = (name) => `${config.supabaseUrl}/storage/v1/object/${encodeURIComponent(config.storageBucket)}/${encodeURIComponent(name)}`;

/** Keep a photo under `name`. */
export async function savePhoto(name, data, contentType = photoType(name)) {
  if (!config.useStorage) {
    await fs.mkdir(config.uploadDir, { recursive: true });
    await fs.writeFile(path.join(config.uploadDir, name), data);
    return;
  }
  const res = await fetch(objectUrl(name), {
    method: 'POST',
    headers: { ...authHeaders(), 'Content-Type': contentType, 'Cache-Control': 'max-age=604800', 'x-upsert': 'false' },
    body: data,
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`Photo storage refused the upload (${res.status}): ${(await res.text()).slice(0, 200)}`);
}

/** A kept photo: { data, contentType }, or null when there is no such photo. */
export async function readPhoto(urlOrName) {
  const name = photoName(urlOrName);
  if (!name) return null;
  if (!config.useStorage) {
    try {
      return { data: await fs.readFile(path.join(config.uploadDir, name)), contentType: photoType(name) };
    } catch {
      return null;
    }
  }
  const res = await fetch(objectUrl(name), { headers: authHeaders(), signal: AbortSignal.timeout(20000) });
  if (res.status === 400 || res.status === 404) return null;
  if (!res.ok) throw new Error(`Photo storage error (${res.status}): ${(await res.text()).slice(0, 200)}`);
  return { data: Buffer.from(await res.arrayBuffer()), contentType: res.headers.get('content-type') || photoType(name) };
}

/** Make sure the private bucket exists (npm run storage:setup). Returns what was done. */
export async function ensureBucket() {
  if (!config.useStorage) throw new Error('Set SUPABASE_SECRET_KEY (and SUPABASE_URL unless DATABASE_URL is a Supabase one) first');
  const bucket = config.storageBucket;
  const got = await fetch(`${config.supabaseUrl}/storage/v1/bucket/${encodeURIComponent(bucket)}`, { headers: authHeaders() });
  if (got.ok) return `bucket "${bucket}" already exists`;
  const res = await fetch(`${config.supabaseUrl}/storage/v1/bucket`, {
    method: 'POST',
    headers: { ...authHeaders(), 'Content-Type': 'application/json' },
    // Private: photos are only reached through the app, never by a public link
    body: JSON.stringify({ id: bucket, name: bucket, public: false, file_size_limit: 8 * 1024 * 1024, allowed_mime_types: ['image/*'] }),
  });
  if (!res.ok) throw new Error(`Could not create the bucket (${res.status}): ${(await res.text()).slice(0, 300)}`);
  return `bucket "${bucket}" created (private, images up to 8 MB)`;
}
