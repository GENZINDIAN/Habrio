// Phone + OTP login for all three apps, and resident sign-up with a society invite code.
import { Router } from 'express';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { one, many, tx } from '../db.js';
import { signToken, signSignupToken, readSignupToken, requireRole, publicUser } from '../auth.js';
import { bad, normalizePhone, str, HttpError } from '../lib/http.js';

const r = Router();

async function sendOtpSms(phone, code) {
  // TODO (before launch): send the code with an SMS/WhatsApp OTP provider such as MSG91, and set OTP_DEV_MODE=false.
  console.log(`[otp] Code for ${phone}: ${code} (not sent: no SMS provider connected yet)`);
}

r.get('/config', (_req, res) => {
  res.json({
    otpDevMode: config.otpDevMode,
    aiEnabled: Boolean(config.aiProvider),
    aiModel: config.aiProvider ? config.geminiModel : null,
    demoUsers: config.otpDevMode
      ? [
          { role: 'admin', phone: '9000000001', name: 'Habrio Admin' },
          { role: 'assistant', phone: '9000000002', name: 'Demo Assistant' },
          { role: 'resident', phone: '9000000011', name: 'Priya (demo resident)' },
          { role: 'resident', phone: '9000000012', name: 'Arjun (demo resident)' },
        ]
      : [],
  });
});

r.post('/request-otp', async (req, res) => {
  const phone = normalizePhone(req.body.phone);
  const recent = await one(
    `SELECT count(*)::int AS n FROM otp_codes WHERE phone = $1 AND created_at > now() - interval '10 minutes'`, [phone]);
  if (recent.n >= 5) throw new HttpError(429, 'Too many codes requested. Try again in 10 minutes.');
  const code = config.otpDevMode ? '123456' : String(crypto.randomInt(100000, 1000000));
  await one(`INSERT INTO otp_codes (phone, code, expires_at) VALUES ($1,$2, now() + interval '10 minutes') RETURNING id`, [phone, code]);
  await sendOtpSms(phone, code);
  res.json({ ok: true, devCode: config.otpDevMode ? code : undefined });
});

r.post('/verify-otp', async (req, res) => {
  const phone = normalizePhone(req.body.phone);
  const code = str(req.body.code, 10);
  const otp = await one(
    `SELECT * FROM otp_codes WHERE phone = $1 AND NOT used AND expires_at > now() ORDER BY id DESC LIMIT 1`, [phone]);
  if (!otp) throw bad('Code expired. Please request a new one.');
  if (otp.attempts >= 5) throw bad('Too many wrong attempts. Please request a new code.');
  if (otp.code !== code) {
    await one('UPDATE otp_codes SET attempts = attempts + 1 WHERE id = $1 RETURNING id', [otp.id]);
    throw bad('Wrong code');
  }
  await one('UPDATE otp_codes SET used = TRUE WHERE id = $1 RETURNING id', [otp.id]);
  const user = await one('SELECT * FROM users WHERE phone = $1', [phone]);
  if (!user) return res.json({ needsSignup: true, signupToken: signSignupToken(phone) });
  if (user.status === 'blocked') throw new HttpError(403, 'This account is blocked. Contact Habrio.');
  await one('UPDATE users SET last_login_at = now() WHERE id = $1 RETURNING id', [user.id]);
  res.json({ token: signToken(user), role: user.role });
});

// Look up a society by invite code (sign-up step)
r.get('/society/:code', async (req, res) => {
  const society = await one('SELECT id, name, area, city FROM societies WHERE upper(invite_code) = upper($1) AND active', [str(req.params.code, 40)]);
  if (!society) throw bad('No society found for this invite code');
  const towers = await many('SELECT id, name FROM towers WHERE society_id = $1 ORDER BY name', [society.id]);
  res.json({ society, towers });
});

r.post('/signup', async (req, res) => {
  const phone = readSignupToken(req.body.signupToken);
  const name = str(req.body.name, 80);
  const flat = str(req.body.flat, 20);
  const householdName = str(req.body.householdName, 80) || `${name} household`;
  if (!name || !flat) throw bad('Please enter your name and flat number');
  const society = await one('SELECT * FROM societies WHERE upper(invite_code) = upper($1) AND active', [str(req.body.inviteCode, 40)]);
  if (!society) throw bad('Invalid society invite code');
  const tower = req.body.towerId
    ? await one('SELECT * FROM towers WHERE id = $1 AND society_id = $2', [Number(req.body.towerId), society.id])
    : null;
  const exists = await one('SELECT id FROM users WHERE phone = $1', [phone]);
  if (exists) throw bad('This number is already registered. Please log in.');

  const status = society.require_approval ? 'pending' : 'active';
  const user = await tx(async (db) => {
    // Join an existing household for the same flat, or create one
    let household = await one(
      `SELECT * FROM households WHERE society_id = $1 AND tower_id IS NOT DISTINCT FROM $2 AND lower(flat) = lower($3)`,
      [society.id, tower?.id || null, flat], db);
    if (!household) {
      household = await one(
        `INSERT INTO households (society_id, tower_id, flat, name, verification_status) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
        [society.id, tower?.id || null, flat, householdName, society.require_approval ? 'pending' : 'verified'], db);
    }
    return one(
      `INSERT INTO users (phone, name, role, society_id, household_id, status) VALUES ($1,$2,'resident',$3,$4,$5) RETURNING *`,
      [phone, name, society.id, household.id, status], db);
  });
  res.json({ token: signToken(user), role: user.role });
});

r.get('/me', requireRole(), (req, res) => {
  res.json({ user: publicUser(req.user) });
});

export default r;
