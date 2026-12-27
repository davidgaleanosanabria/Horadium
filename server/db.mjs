// ─────────────────────────────────────────────────────────────
//  HORARIUM · Base de datos SQLite (node:sqlite) y migraciones
// ─────────────────────────────────────────────────────────────

import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readdirSync, readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HOURS } from '../src/data.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

export function defaultDatabasePath() {
  return process.env.DATABASE_PATH || path.join(ROOT, 'data', 'horarium.sqlite');
}

export function openDatabase(dbPath = defaultDatabasePath()) {
  if (dbPath !== ':memory:') {
    mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA busy_timeout = 5000;');
  return db;
}

export function runMigrations(db, migrationsDir = path.join(ROOT, 'migrations')) {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL
  );`);

  const applied = new Set(db.prepare('SELECT name FROM schema_migrations').all().map((row) => row.name));
  const files = existsSync(migrationsDir)
    ? readdirSync(migrationsDir).filter((file) => file.endsWith('.sql')).sort()
    : [];

  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = readFileSync(path.join(migrationsDir, file), 'utf8');
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(sql);
      db.prepare('INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)').run(file, new Date().toISOString());
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
}

export function seedHours(db) {
  const count = db.prepare('SELECT COUNT(*) AS total FROM hours').get().total;
  if (count > 0) return;

  const insert = db.prepare(
    'INSERT INTO hours (n, name, text, archetype, version, updated_at) VALUES (?, ?, ?, ?, 1, ?)'
  );
  const now = new Date().toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const hour of HOURS) {
      insert.run(hour.n, hour.name, hour.text, hour.archetype, now);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function initDatabase(dbPath = defaultDatabasePath()) {
  const db = openDatabase(dbPath);
  runMigrations(db);
  seedHours(db);
  return db;
}

export function withTransaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // La transacción ya pudo haber sido revertida por SQLite.
    }
    throw error;
  }
}
