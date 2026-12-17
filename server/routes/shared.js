// Used by all three apps: request detail, request chat, masked calls and photo upload.
import { Router } from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import path from 'node:path';
import { one } from '../db.js';
import { savePhoto } from '../lib/storage.js';
import { requireRole } from '../auth.js';
import { bad, intParam, str } from '../lib/http.js';
import { loadRequestFor, requestDetail, logEvent, pickMaskedNumber } from '../lib/requests.js';

const r = Router();
r.use(requireRole('resident', 'assistant', 'admin'));

// Photos are held in memory for a moment, then kept in Supabase Storage or the uploads/ folder (lib/storage.js)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024, files: 6 },
  fileFilter: (_req, file, cb) => cb(null, /^image\//.test(file.mimetype)),
});

// Upload up to 6 photos; returns their URLs to put in a message, card or note.
r.post('/uploads', upload.array('photos', 6), async (req, res) => {
  if (!req.files?.length) throw bad('Please choose a photo (JPG or PNG, up to 8 MB)');
  const urls = [];
  for (const f of req.files) {
    const ext = (path.extname(f.originalname) || '.jpg').toLowerCase().replace(/[^.a-z0-9]/g, '') || '.jpg';
    const name = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`;
    await savePhoto(name, f.buffer, f.mimetype);
    urls.push(`/uploads/${name}`);
  }
  res.json({ urls });
});

r.get('/requests/:id', async (req, res) => {
  const id = intParam(req.params.id);
  await loadRequestFor(req.user, id);
  res.json({ request: await requestDetail(id, req.user) });
});

r.post('/requests/:id/messages', async (req, res) => {
  const id = intParam(req.params.id);
  await loadRequestFor(req.user, id);
  const body = str(req.body.body, 2000);
  const attachments = Array.isArray(req.body.attachments) ? req.body.attachments.filter((u) => String(u).startsWith('/uploads/')) : [];
  if (!body && !attachments.length) throw bad('Message is empty');
  const msg = await one(
    `INSERT INTO request_messages (request_id, sender_id, sender_role, body, attachments) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
    [id, req.user.id, req.user.role, body, JSON.stringify(attachments)]);
  await one('UPDATE requests SET updated_at = now() WHERE id = $1 RETURNING id', [id]);
  res.json({ message: msg });
});

// Masked call. Until a telephony provider (Exotel/Knowlarity) is connected this only logs the call
// and returns a placeholder masked number to show on screen.
r.post('/requests/:id/call', async (req, res) => {
  const id = intParam(req.params.id);
  const request = await loadRequestFor(req.user, id);
  const to = str(req.body.to, 20);
  const allowed = req.user.role === 'resident' ? ['assistant', 'provider'] : ['resident', 'provider'];
  if (!allowed.includes(to)) throw bad('You cannot call this person from here');
  if (to === 'provider' && !request.assigned_provider_id) throw bad('No provider is assigned yet');
  const masked = await pickMaskedNumber();
  const log = await one(
    `INSERT INTO call_logs (request_id, caller_id, caller_role, callee_role, masked_number) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
    [id, req.user.id, req.user.role, to, masked]);
  await logEvent(undefined, id, req.user, { event: 'call', note: `${req.user.role} called ${to} via masked number` });
  res.json({
    call: log,
    message: `Masked calling is not connected yet. In the live app this would connect you to the ${to} through ${masked}.`,
  });
});

export default r;
