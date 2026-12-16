// Small helpers shared by the route files.

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const bad = (msg) => new HttpError(400, msg);
export const notFound = (msg = 'Not found') => new HttpError(404, msg);
export const forbidden = (msg = 'Not allowed') => new HttpError(403, msg);

/** Turn an id from the URL into an integer, or fail with 400. */
export function intParam(v, name = 'id') {
  const n = Number.parseInt(v, 10);
  if (!Number.isFinite(n)) throw bad(`Invalid ${name}`);
  return n;
}

/** Keep only 10-digit Indian mobile numbers. */
export function normalizePhone(p) {
  const digits = String(p || '').replace(/\D/g, '');
  const ten = digits.slice(-10);
  if (ten.length !== 10) throw bad('Enter a 10-digit mobile number');
  return ten;
}

export function requestCode(id) {
  return `HB-${1000 + Number(id)}`;
}

export function str(v, max = 2000) {
  if (v === undefined || v === null) return '';
  return String(v).trim().slice(0, max);
}
