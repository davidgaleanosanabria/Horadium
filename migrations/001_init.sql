-- HORARIUM · Migración inicial
-- Tablas base: usuarios, sesiones, intentos de acceso, personajes, líneas,
-- relaciones, horas de la rueda y registro de cambios.

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY, -- SHA-256 del token de sesión; nunca el token en claro
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf_token TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  ip TEXT,
  user_agent TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS login_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ip TEXT NOT NULL,
  username TEXT NOT NULL,
  attempted_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_login_attempts_lookup
  ON login_attempts(ip, username, attempted_at);

CREATE TABLE IF NOT EXISTS lines (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  history TEXT NOT NULL DEFAULT '',
  owner_id TEXT NOT NULL REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'aprobado' CHECK (status IN ('pendiente', 'aprobado', 'rechazado')),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lines_owner ON lines(owner_id);

CREATE TABLE IF NOT EXISTS characters (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 42),
  epithet TEXT NOT NULL DEFAULT '',
  archetype TEXT NOT NULL CHECK (archetype IN ('soberano', 'errante', 'oraculo', 'sombra')),
  era TEXT NOT NULL,
  sigil TEXT NOT NULL CHECK (sigil IN ('sol', 'luna', 'corona', 'espada', 'ojo', 'llama')),
  history TEXT NOT NULL DEFAULT '',
  legacy TEXT NOT NULL DEFAULT '',
  hour INTEGER CHECK (hour IS NULL OR (hour BETWEEN 1 AND 12)),
  line_id TEXT REFERENCES lines(id) ON DELETE SET NULL,
  image_id TEXT,
  owner_id TEXT NOT NULL REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'pendiente' CHECK (status IN ('pendiente', 'aprobado', 'rechazado')),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_characters_owner ON characters(owner_id);
CREATE INDEX IF NOT EXISTS idx_characters_status ON characters(status);
CREATE INDEX IF NOT EXISTS idx_characters_line ON characters(line_id);

CREATE TABLE IF NOT EXISTS relations (
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  related_character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  label TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (character_id, related_character_id),
  CHECK (character_id <> related_character_id)
);
CREATE INDEX IF NOT EXISTS idx_relations_related ON relations(related_character_id);

CREATE TABLE IF NOT EXISTS hours (
  n INTEGER PRIMARY KEY CHECK (n BETWEEN 1 AND 12),
  name TEXT NOT NULL,
  text TEXT NOT NULL,
  archetype TEXT NOT NULL CHECK (archetype IN ('soberano', 'errante', 'oraculo', 'sombra')),
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT,
  before_json TEXT,
  after_json TEXT,
  timestamp TEXT NOT NULL,
  ip TEXT
);
CREATE INDEX IF NOT EXISTS idx_audit_timestamp ON audit_log(timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_audit_target ON audit_log(target_type, target_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_audit_user ON audit_log(user_id);
