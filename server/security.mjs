// ─────────────────────────────────────────────────────────────
//  HORARIUM · Contraseñas, sesiones, cookies, CSRF e intentos
// ─────────────────────────────────────────────────────────────

import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { config } from './config.mjs';

const SESSION_COOKIE = 'horarium_session';
const CSRF_COOKIE = 'horarium_csrf';

let dummyHashPromise = null;

export function hashPassword(password) {
  return bcrypt.hash(password, config.bcryptRounds);
}

export function verifyPassword(password, hash) {
  return bcrypt.compare(password, hash);
}

// Hash señuelo para igualar tiempos cuando el usuario no existe.
export function getDummyHash() {
  if (!dummyHashPromise) {
    dummyHashPromise = bcrypt.hash('horarium-dummy-password-for-timing', config.bcryptRounds);
  }
  return dummyHashPromise;
}

export function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

export function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function parseCookies(header) {
  const cookies = {};
  if (typeof header !== 'string' || !header) return cookies;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (!name) continue;
    try {
      cookies[name] = decodeURIComponent(value);
    } catch {
      cookies[name] = value;
    }
  }
  return cookies;
}

function sameSiteStrictCookie(name, value, { httpOnly, maxAgeSeconds, secure = config.secureCookies } = {}) {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
    `SameSite=Strict`,
  ];
  if (httpOnly) parts.push('HttpOnly');
  if (secure) parts.push('Secure');
  if (maxAgeSeconds <= 0) parts.push('Expires=Thu, 01 Jan 1970 00:00:00 GMT');
  return parts.join('; ');
}

export function clearCookie(name) {
  // Para borrar una cookie Secure también debe llevar Secure.
  return sameSiteStrictCookie(name, '', { httpOnly: name === SESSION_COOKIE, maxAgeSeconds: 0 });
}

export function sessionCookie(token) {
  return sameSiteStrictCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    maxAgeSeconds: config.sessionTtlMinutes * 60,
  });
}

export function csrfCookie(token) {
  return sameSiteStrictCookie(CSRF_COOKIE, token, { httpOnly: false, maxAgeSeconds: config.sessionTtlMinutes * 60 });
}

export function clearAuthCookies() {
  return [clearCookie(SESSION_COOKIE), clearCookie(CSRF_COOKIE)];
}

export function getSessionToken(req) {
  return parseCookies(req.headers.cookie)[SESSION_COOKIE] || null;
}

export function getCsrfCookie(req) {
  const token = parseCookies(req.headers.cookie)[CSRF_COOKIE];
  return typeof token === 'string' && token.length >= 20 ? token : null;
}

export function createSession(db, { userId, ip = null, userAgent = null }) {
  const token = randomToken(32);
  const id = sha256(token);
  const csrfToken = randomToken(24);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + config.sessionTtlMinutes * 60 * 1000).toISOString();

  db.prepare(
    'INSERT INTO sessions (id, user_id, csrf_token, created_at, expires_at, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(id, userId, csrfToken, now.toISOString(), expiresAt, ip, userAgent ? String(userAgent).slice(0, 240) : null);

  return { token, csrfToken, expiresAt, cookies: [sessionCookie(token), csrfCookie(csrfToken)] };
}

export function authenticate(db, req) {
  const token = getSessionToken(req);
  if (!token) return null;
  const id = sha256(token);
  const row = db
    .prepare(
      `SELECT s.id AS session_id, s.csrf_token, s.expires_at, u.id, u.username, u.role, u.created_at
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.id = ?`
    )
    .get(id);
  if (!row) return null;

  if (Date.parse(row.expires_at) <= Date.now()) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
    return null;
  }

  return {
    sessionId: row.session_id,
    csrfToken: row.csrf_token,
    user: { id: row.id, username: row.username, role: row.role, created_at: row.created_at },
  };
}

export function deleteSessionByRequest(db, req) {
  const token = getSessionToken(req);
  if (!token) return;
  db.prepare('DELETE FROM sessions WHERE id = ?').run(sha256(token));
}

export function verifyCsrf(req) {
  const cookieToken = getCsrfCookie(req);
  const headerToken = req.headers['x-csrf-token'];
  if (!cookieToken || typeof headerToken !== 'string' || headerToken.length < 20) return false;
  const a = Buffer.from(cookieToken);
  const b = Buffer.from(headerToken);
  if (a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

// Devuelve el token CSRF vigente (cookie) o genera uno nuevo y su cookie.
export function ensureCsrf(req) {
  const existing = getCsrfCookie(req);
  if (existing) return { token: existing, cookie: null };
  const token = randomToken(24);
  return { token, cookie: csrfCookie(token) };
}

// ── Límite de intentos fallidos de acceso ───────────────────

export function normalizeLoginKey(username) {
  return String(username || '').trim().toLowerCase().slice(0, 64);
}

export function recentFailedLogins(db, ip, username) {
  const cutoff = new Date(Date.now() - config.loginWindowMinutes * 60 * 1000).toISOString();
  const row = db
    .prepare('SELECT COUNT(*) AS total FROM login_attempts WHERE ip = ? AND username = ? AND attempted_at > ?')
    .get(ip, normalizeLoginKey(username), cutoff);
  return row?.total || 0;
}

export function recordFailedLogin(db, ip, username) {
  const now = new Date().toISOString();
  db.prepare('INSERT INTO login_attempts (ip, username, attempted_at) VALUES (?, ?, ?)').run(
    ip,
    normalizeLoginKey(username),
    now
  );
  const cutoff = new Date(Date.now() - config.loginWindowMinutes * 60 * 1000).toISOString();
  db.prepare('DELETE FROM login_attempts WHERE attempted_at <= ?').run(cutoff);
}

export function clearFailedLogins(db, ip, username) {
  db.prepare('DELETE FROM login_attempts WHERE ip = ? AND username = ?').run(ip, normalizeLoginKey(username));
}

export function getClientIp(req) {
  if (config.trustProxy) {
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.trim()) {
      return forwarded.split(',')[0].trim().slice(0, 64);
    }
  }
  return String(req.socket?.remoteAddress || 'desconocida').slice(0, 64);
}
