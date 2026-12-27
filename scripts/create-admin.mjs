// ─────────────────────────────────────────────────────────────
//  HORARIUM · Crea o promociona al primer administrador
//  Uso:
//    $env:ADMIN_USERNAME='custos'; $env:ADMIN_PASSWORD='...'; node scripts/create-admin.mjs
//  o bien:
//    node scripts/create-admin.mjs --username custos   (lee ADMIN_PASSWORD)
//  Nunca contiene credenciales por defecto.
// ─────────────────────────────────────────────────────────────

import crypto from 'node:crypto';
import { config } from '../server/config.mjs';
import { initDatabase, withTransaction } from '../server/db.mjs';
import { hashPassword } from '../server/security.mjs';
import { validateRegisterPayload } from '../server/validation.mjs';

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) {
        args[key] = next;
        i += 1;
      } else {
        args[key] = true;
      }
    }
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
const username = String(args.username || process.env.ADMIN_USERNAME || '').trim();
const password = String(process.env.ADMIN_PASSWORD || '');

if (!username || !password) {
  console.error(
    [
      '',
      '✖ Faltan credenciales para crear el administrador.',
      '  Define ADMIN_USERNAME y ADMIN_PASSWORD (o pasa --username y define ADMIN_PASSWORD):',
      '',
      "    $env:ADMIN_USERNAME='custos'",
      "    $env:ADMIN_PASSWORD='una-contraseña-larga-y-única'",
      '    node scripts/create-admin.mjs',
      '',
      '  El script no tiene credenciales por defecto y no guarda la contraseña en claro.',
      '',
    ].join('\n')
  );
  process.exit(1);
}

const validation = validateRegisterPayload({ username, password });
if (!validation.ok) {
  console.error('\n✖ Credenciales no válidas:');
  for (const message of Object.values(validation.errors)) console.error(`  - ${message}`);
  console.error('');
  process.exit(1);
}

const db = initDatabase(config.databasePath);
try {
  const existing = db
    .prepare('SELECT id, username, role, created_at FROM users WHERE username = ? COLLATE NOCASE')
    .get(validation.value.username);
  const passwordHash = await hashPassword(validation.value.password);
  const now = new Date().toISOString();

  if (existing) {
    withTransaction(db, () => {
      db.prepare("UPDATE users SET role = 'admin', password_hash = ? WHERE id = ?").run(passwordHash, existing.id);
      db.prepare(
        `INSERT INTO audit_log (user_id, action, target_type, target_id, before_json, after_json, timestamp, ip)
         VALUES (?, 'user.bootstrap_admin', 'user', ?, ?, ?, ?, NULL)`
      ).run(
        existing.id,
        existing.id,
        JSON.stringify({ id: existing.id, username: existing.username, role: existing.role }),
        JSON.stringify({ id: existing.id, username: existing.username, role: 'admin' }),
        now
      );
    });
    console.log(`✔ El usuario «${existing.username}» ahora es administrador y su contraseña se ha actualizado.`);
  } else {
    const id = crypto.randomUUID();
    withTransaction(db, () => {
      db.prepare('INSERT INTO users (id, username, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)').run(
        id,
        validation.value.username,
        passwordHash,
        'admin',
        now
      );
      db.prepare(
        `INSERT INTO audit_log (user_id, action, target_type, target_id, before_json, after_json, timestamp, ip)
         VALUES (?, 'user.bootstrap_admin', 'user', ?, NULL, ?, ?, NULL)`
      ).run(id, id, JSON.stringify({ id, username: validation.value.username, role: 'admin' }), now);
    });
    console.log(`✔ Administrador «${validation.value.username}» creado correctamente.`);
  }
  console.log(`  Base de datos: ${config.databasePath}`);
  console.log('  Ya puedes iniciar sesión en /login (y entrar en /admin).');
} finally {
  db.close();
}
