// ─────────────────────────────────────────────────────────────
//  HORARIUM · Configuración del servidor (variables de entorno)
// ─────────────────────────────────────────────────────────────

import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '..');

// Carga opcional de .env (Node >= 20.12). Las variables ya definidas tienen prioridad.
const envFile = path.join(ROOT, '.env');
if (existsSync(envFile) && typeof process.loadEnvFile === 'function') {
  try {
    process.loadEnvFile(envFile);
  } catch {
    // Un .env ilegible no debe impedir el arranque.
  }
}

function intEnv(name, fallback, { min = 1, max = Number.MAX_SAFE_INTEGER } = {}) {
  const parsed = Number.parseInt(process.env[name] ?? '', 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

export const config = {
  port: intEnv('PORT', 4173, { min: 1, max: 65535 }),
  host: process.env.HOST || '0.0.0.0',
  databasePath: process.env.DATABASE_PATH || path.join(ROOT, 'data', 'horarium.sqlite'),
  sessionTtlMinutes: intEnv('SESSION_TTL_MINUTES', 720, { min: 5, max: 60 * 24 * 30 }),
  loginMaxAttempts: intEnv('LOGIN_MAX_ATTEMPTS', 5, { min: 1, max: 100 }),
  loginWindowMinutes: intEnv('LOGIN_WINDOW_MINUTES', 15, { min: 1, max: 1440 }),
  bcryptRounds: intEnv('BCRYPT_ROUNDS', 12, { min: 10, max: 14 }),
  // Las cookies siempre llevan Secure salvo que se indique explícitamente COOKIE_SECURE=false
  // para desarrollo local sin HTTPS. En producción debe permanecer en true.
  secureCookies: process.env.COOKIE_SECURE !== 'false',
  trustProxy: process.env.TRUST_PROXY === '1' || process.env.TRUST_PROXY === 'true',
  tlsCertFile: process.env.TLS_CERT_FILE || '',
  tlsKeyFile: process.env.TLS_KEY_FILE || '',
  distDir: path.join(ROOT, 'dist'),
};

export function validateProductionConfig() {
  const problems = [];
  if (process.env.NODE_ENV === 'production' && process.env.COOKIE_SECURE === 'false') {
    problems.push('COOKIE_SECURE=false no está permitido con NODE_ENV=production.');
  }
  if (Boolean(config.tlsCertFile) !== Boolean(config.tlsKeyFile)) {
    problems.push('TLS_CERT_FILE y TLS_KEY_FILE deben definirse juntos.');
  }
  return problems;
}
