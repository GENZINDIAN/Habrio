import jwt from 'jsonwebtoken';
import { config } from './config.js';
import { one } from './db.js';
import { HttpError } from './lib/http.js';

export function signToken(user) {
  return jwt.sign({ uid: user.id, role: user.role }, config.jwtSecret, { expiresIn: '30d' });
}

export function signSignupToken(phone) {
  return jwt.sign({ phone, purpose: 'signup' }, config.jwtSecret, { expiresIn: '1h' });
}

export function readSignupToken(token) {
  try {
    const data = jwt.verify(token, config.jwtSecret);
    if (data.purpose !== 'signup') throw new Error('wrong token');
    return data.phone;
  } catch {
    throw new HttpError(401, 'Sign-up session expired, please verify your number again');
  }
}

/**
 * Express middleware: requires a logged-in user with one of the given roles.
 * Admins may use every app.
 */
export function requireRole(...roles) {
  return async (req, _res, next) => {
    try {
      const header = req.get('authorization') || '';
      const token = header.startsWith('Bearer ') ? header.slice(7) : null;
      if (!token) throw new HttpError(401, 'Please log in');
      let data;
      try {
        data = jwt.verify(token, config.jwtSecret);
      } catch {
        throw new HttpError(401, 'Your session has expired, please log in again');
      }
      const user = await one(
        `SELECT u.*, s.name AS society_name, h.flat, h.name AS household_name,
                h.verification_status, t.name AS tower_name
           FROM users u
           LEFT JOIN societies s ON s.id = u.society_id
           LEFT JOIN households h ON h.id = u.household_id
           LEFT JOIN towers t ON t.id = h.tower_id
          WHERE u.id = $1`,
        [data.uid],
      );
      if (!user) throw new HttpError(401, 'Please log in');
      if (user.status === 'blocked') throw new HttpError(403, 'This account is blocked. Contact Habrio.');
      if (roles.length && !roles.includes(user.role) && user.role !== 'admin') {
        throw new HttpError(403, 'This account cannot use this app');
      }
      req.user = user;
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function publicUser(u) {
  return {
    id: u.id,
    name: u.name,
    phone: u.phone,
    role: u.role,
    status: u.status,
    societyId: u.society_id,
    societyName: u.society_name,
    householdId: u.household_id,
    householdName: u.household_name,
    flat: u.flat,
    towerName: u.tower_name,
    verificationStatus: u.verification_status,
  };
}
