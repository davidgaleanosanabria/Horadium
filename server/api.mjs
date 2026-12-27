// ─────────────────────────────────────────────────────────────
//  HORARIUM · API REST (autenticación, personajes, líneas,
//  horas, usuarios y registro de cambios)
// ─────────────────────────────────────────────────────────────

import crypto from 'node:crypto';
import { withTransaction } from './db.mjs';
import {
  authenticate,
  clearAuthCookies,
  clearFailedLogins,
  createSession,
  deleteSessionByRequest,
  ensureCsrf,
  getClientIp,
  getDummyHash,
  hashPassword,
  recentFailedLogins,
  recordFailedLogin,
  verifyCsrf,
  verifyPassword,
} from './security.mjs';
import {
  LIMITS,
  validateCharacterPayload,
  validateHourPayload,
  validateLinePayload,
  validateLoginPayload,
  validateRegisterPayload,
  validateRolePayload,
} from './validation.mjs';
import { config } from './config.mjs';

class HttpError extends Error {
  constructor(status, code, message, extra = {}, cookies = []) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
    this.cookies = cookies;
  }
}

const nowIso = () => new Date().toISOString();

function jsonHeaders(extra = {}) {
  return {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extra,
  };
}

function sendJson(res, status, payload, cookies = [], extraHeaders = {}) {
  const body = JSON.stringify(payload);
  const headers = jsonHeaders({ 'Content-Length': Buffer.byteLength(body), ...extraHeaders });
  if (cookies.length) headers['Set-Cookie'] = cookies;
  res.writeHead(status, headers);
  res.end(body);
}

function sendError(res, status, code, message, extra = {}, cookies = [], extraHeaders = {}) {
  sendJson(res, status, { error: code, message, ...extra }, cookies, extraHeaders);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let tooLarge = false;
    const chunks = [];

    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > LIMITS.maxBodyBytes) {
        tooLarge = true;
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooLarge) {
        reject(new HttpError(413, 'payload_too_large', 'La solicitud supera el tamaño máximo permitido (64 KB).'));
        return;
      }
      if (!chunks.length) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(new HttpError(400, 'invalid_body', 'El cuerpo de la solicitud debe ser un objeto JSON.'));
          return;
        }
        resolve(parsed);
      } catch {
        reject(new HttpError(400, 'invalid_json', 'El cuerpo de la solicitud no es un JSON válido.'));
      }
    });
    req.on('error', () => reject(new HttpError(400, 'bad_request', 'No se pudo leer la solicitud.')));
  });
}

function isUnsafeMethod(method) {
  return !['GET', 'HEAD', 'OPTIONS'].includes(method);
}

function publicUser(row) {
  return { id: row.id, username: row.username, role: row.role, created_at: row.created_at };
}

function hasPreviousVersion(db, targetType, targetId) {
  const row = db
    .prepare(
      `SELECT 1 AS ok FROM audit_log
       WHERE target_type = ? AND target_id = ? AND before_json IS NOT NULL
         AND action IN ('character.update', 'character.moderate', 'character.restore',
                        'line.update', 'line.restore', 'hour.update', 'hour.restore')
       LIMIT 1`
    )
    .get(targetType, targetId);
  return Boolean(row);
}

function getCharacterRelations(db, characterId) {
  return db
    .prepare(
      `SELECT r.character_id, r.related_character_id, r.label, c.name AS related_name
       FROM relations r JOIN characters c ON c.id = r.related_character_id
       WHERE r.character_id = ? ORDER BY c.name COLLATE NOCASE ASC`
    )
    .all(characterId)
    .map((row) => ({
      character_id: row.character_id,
      related_character_id: row.related_character_id,
      related_name: row.related_name,
      label: row.label,
    }));
}

function serializeCharacter(db, row) {
  const lineName = row.line_id
    ? db.prepare('SELECT name FROM lines WHERE id = ?').get(row.line_id)?.name || null
    : null;
  return {
    id: row.id,
    name: row.name,
    epithet: row.epithet,
    archetype: row.archetype,
    era: row.era,
    sigil: row.sigil,
    history: row.history,
    legacy: row.legacy,
    hour: row.hour ?? null,
    line_id: row.line_id ?? null,
    line_name: lineName,
    image_id: row.image_id ?? null,
    owner_id: row.owner_id,
    owner_name: row.owner_name || null,
    status: row.status,
    version: row.version,
    created_at: row.created_at,
    updated_at: row.updated_at,
    relations: getCharacterRelations(db, row.id),
    can_restore: hasPreviousVersion(db, 'character', row.id),
  };
}

function characterSnapshot(db, row) {
  const snapshot = serializeCharacter(db, row);
  delete snapshot.can_restore;
  delete snapshot.owner_name;
  delete snapshot.line_name;
  snapshot.relations = snapshot.relations.map((item) => ({
    character_id: item.related_character_id,
    label: item.label,
  }));
  return snapshot;
}

function serializeLine(db, row) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    history: row.history,
    owner_id: row.owner_id,
    owner_name: row.owner_name || null,
    status: row.status,
    version: row.version,
    created_at: row.created_at,
    updated_at: row.updated_at,
    can_restore: hasPreviousVersion(db, 'line', row.id),
  };
}

function lineSnapshot(row) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    history: row.history,
    owner_id: row.owner_id,
    status: row.status,
    version: row.version,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function serializeHour(row) {
  return {
    n: row.n,
    name: row.name,
    text: row.text,
    archetype: row.archetype,
    version: row.version,
    updated_at: row.updated_at,
    can_restore: Boolean(row.can_restore),
  };
}

function hourSnapshot(row) {
  return { n: row.n, name: row.name, text: row.text, archetype: row.archetype };
}

function logAudit(db, { userId = null, action, targetType, targetId = null, before = null, after = null, ip = null }) {
  db.prepare(
    `INSERT INTO audit_log (user_id, action, target_type, target_id, before_json, after_json, timestamp, ip)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    userId,
    action,
    targetType,
    targetId === null || targetId === undefined ? null : String(targetId),
    before === null ? null : JSON.stringify(before),
    after === null ? null : JSON.stringify(after),
    nowIso(),
    ip
  );
}

function loadCharacter(db, id) {
  return db
    .prepare(
      `SELECT c.*, u.username AS owner_name
       FROM characters c JOIN users u ON u.id = c.owner_id WHERE c.id = ?`
    )
    .get(id);
}

function loadLine(db, id) {
  return db
    .prepare(
      `SELECT l.*, u.username AS owner_name
       FROM lines l JOIN users u ON u.id = l.owner_id WHERE l.id = ?`
    )
    .get(id);
}

function loadHour(db, n) {
  const row = db.prepare('SELECT * FROM hours WHERE n = ?').get(n);
  if (!row) return null;
  return { ...row, can_restore: hasPreviousVersion(db, 'hour', String(n)) };
}

function loadUser(db, id) {
  return db.prepare('SELECT id, username, role, created_at FROM users WHERE id = ?').get(id);
}

function canManage(user, row) {
  return Boolean(user) && (user.role === 'admin' || row.owner_id === user.id);
}

function assertVersion(row, version, serialize) {
  if (version !== null && version !== undefined && Number(version) !== Number(row.version)) {
    throw new HttpError(
      409,
      'version_conflict',
      'Otra sesión ha modificado este registro. Elige si conservar tu versión o la del servidor.',
      { current: serialize(row) }
    );
  }
}

function requireVersionField(body) {
  const version = Number(body?.version);
  if (body?.version === undefined || body?.version === null || body?.version === '' || !Number.isInteger(version) || version < 1) {
    throw new HttpError(422, 'validation_error', 'Faltan datos por corregir.', {
      fields: { version: 'Falta la versión del registro.' },
    });
  }
  return version;
}

function validationError(fields, message = 'Revisa los campos marcados.') {
  return new HttpError(422, 'validation_error', message, { fields });
}

function conflictError(first) {
  return new HttpError(409, 'version_conflict', first, {});
}

function ensureRelatedCharacter(db, id) {
  return Boolean(db.prepare('SELECT 1 AS ok FROM characters WHERE id = ?').get(id));
}

function resolveLineReference(db, lineId, user) {
  if (!lineId) return;
  const line = db.prepare('SELECT id, status, owner_id FROM lines WHERE id = ?').get(lineId);
  if (!line) {
    throw validationError({ line_id: 'La raíz seleccionada no existe.' });
  }
  if (line.status !== 'aprobado' && !(user && (user.role === 'admin' || line.owner_id === user.id))) {
    throw validationError({ line_id: 'La raíz seleccionada no está disponible.' });
  }
}

function replaceRelations(db, characterId, relations) {
  db.prepare('DELETE FROM relations WHERE character_id = ?').run(characterId);
  const insert = db.prepare('INSERT INTO relations (character_id, related_character_id, label) VALUES (?, ?, ?)');
  for (const relation of relations) {
    insert.run(characterId, relation.character_id, relation.label || '');
  }
}

export function createApi({ db }) {
  async function handleAuth(req, res, url, method, ctx) {
    const pathname = url.pathname;

    if (pathname === '/api/auth/me' && method === 'GET') {
      const auth = authenticate(db, req);
      const { token, cookie } = ensureCsrf(req);
      const cookies = [];
      if (cookie) cookies.push(cookie);
      // Si hay sesión, la cookie CSRF debe existir (aunque falte, el cliente usa el token devuelto).
      sendJson(res, 200, { user: auth ? publicUser(auth.user) : null, csrfToken: token }, cookies);
      return;
    }

    if (pathname === '/api/auth/register' && method === 'POST') {
      const body = await readJsonBody(req);
      const result = validateRegisterPayload(body);
      if (!result.ok) throw validationError(result.errors, 'Revisa los datos de la cuenta.');

      const { username, password } = result.value;
      const existing = db.prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE').get(username);
      if (existing) {
        throw new HttpError(409, 'username_taken', 'Ese nombre de usuario ya está en uso.');
      }

      const passwordHash = await hashPassword(password);
      const id = crypto.randomUUID();
      const createdAt = nowIso();

      try {
        withTransaction(db, () => {
          db.prepare('INSERT INTO users (id, username, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)').run(
            id,
            username,
            passwordHash,
            'user',
            createdAt
          );
        });
      } catch (error) {
        if (String(error?.message || '').includes('UNIQUE')) {
          throw new HttpError(409, 'username_taken', 'Ese nombre de usuario ya está en uso.');
        }
        throw error;
      }

      deleteSessionByRequest(db, req);
      const session = createSession(db, { userId: id, ip: ctx.ip, userAgent: req.headers['user-agent'] });
      const user = { id, username, role: 'user', created_at: createdAt };

      withTransaction(db, () => {
        logAudit(db, {
          userId: id,
          action: 'auth.register',
          targetType: 'user',
          targetId: id,
          after: publicUser(user),
          ip: ctx.ip,
        });
      });

      sendJson(res, 201, { user: publicUser(user), csrfToken: session.csrfToken }, session.cookies);
      return;
    }

    if (pathname === '/api/auth/login' && method === 'POST') {
      const body = await readJsonBody(req);
      const result = validateLoginPayload(body);
      if (!result.ok) throw validationError(result.errors, result.errors.form || 'Revisa los datos de acceso.');

      const { username, password } = result.value;
      const ip = ctx.ip;

      if (recentFailedLogins(db, ip, username) >= config.loginMaxAttempts) {
        throw new HttpError(
          429,
          'too_many_attempts',
          'Demasiados intentos de acceso. Espera unos minutos antes de volver a intentarlo.'
        );
      }

      const row = db
        .prepare('SELECT id, username, password_hash, role, created_at FROM users WHERE username = ? COLLATE NOCASE')
        .get(username);

      let passwordOk = false;
      if (row) {
        passwordOk = await verifyPassword(password, row.password_hash);
      } else {
        // Tiempo similar aunque el usuario no exista; nunca se revela si existe.
        await verifyPassword(password, await getDummyHash());
      }

      if (!row || !passwordOk) {
        recordFailedLogin(db, ip, username);
        throw new HttpError(401, 'invalid_credentials', 'Usuario o contraseña incorrectos.');
      }

      clearFailedLogins(db, ip, username);
      const oldAuth = authenticate(db, req);
      if (oldAuth) db.prepare('DELETE FROM sessions WHERE id = ?').run(oldAuth.sessionId);

      const session = createSession(db, { userId: row.id, ip, userAgent: req.headers['user-agent'] });

      withTransaction(db, () => {
        logAudit(db, {
          userId: row.id,
          action: 'auth.login',
          targetType: 'user',
          targetId: row.id,
          after: { username: row.username },
          ip,
        });
      });

      sendJson(
        res,
        200,
        { user: publicUser(row), csrfToken: session.csrfToken },
        session.cookies
      );
      return;
    }

    if (pathname === '/api/auth/logout' && method === 'POST') {
      const auth = authenticate(db, req);
      deleteSessionByRequest(db, req);
      if (auth) {
        withTransaction(db, () => {
          logAudit(db, {
            userId: auth.user.id,
            action: 'auth.logout',
            targetType: 'user',
            targetId: auth.user.id,
            ip: ctx.ip,
          });
        });
      }
      sendJson(res, 200, { ok: true }, clearAuthCookies());
      return;
    }

    throw new HttpError(404, 'not_found', 'Recurso no encontrado.');
  }

  async function handleCharacters(req, res, url, method, ctx) {
    const pathname = url.pathname;
    const auth = ctx.auth;
    const user = auth?.user || null;

    if (pathname === '/api/characters' && method === 'GET') {
      const status = url.searchParams.get('status');
      const allowedStatus = ['pendiente', 'aprobado', 'rechazado'];
      if (status && !allowedStatus.includes(status)) {
        throw new HttpError(400, 'invalid_query', 'El estado solicitado no es válido.');
      }

      let rows;
      if (user?.role === 'admin') {
        rows = status
          ? db
              .prepare(
                `SELECT c.*, u.username AS owner_name FROM characters c JOIN users u ON u.id = c.owner_id
                 WHERE c.status = ? ORDER BY c.created_at ASC, c.id ASC`
              )
              .all(status)
          : db
              .prepare(
                `SELECT c.*, u.username AS owner_name FROM characters c JOIN users u ON u.id = c.owner_id
                 ORDER BY c.created_at ASC, c.id ASC`
              )
              .all();
      } else if (user) {
        const approved = db
          .prepare(
            `SELECT c.*, u.username AS owner_name FROM characters c JOIN users u ON u.id = c.owner_id
             WHERE c.status = 'aprobado' ORDER BY c.created_at ASC, c.id ASC`
          )
          .all();
        const own = status
          ? db
              .prepare(
                `SELECT c.*, u.username AS owner_name FROM characters c JOIN users u ON u.id = c.owner_id
                 WHERE c.owner_id = ? AND c.status = ? AND c.status <> 'aprobado' ORDER BY c.created_at ASC, c.id ASC`
              )
              .all(user.id, status)
          : db
              .prepare(
                `SELECT c.*, u.username AS owner_name FROM characters c JOIN users u ON u.id = c.owner_id
                 WHERE c.owner_id = ? AND c.status <> 'aprobado' ORDER BY c.created_at ASC, c.id ASC`
              )
              .all(user.id);
        const map = new Map();
        for (const row of [...approved, ...own]) map.set(row.id, row);
        rows = [...map.values()].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
        if (status === 'aprobado') rows = rows.filter((row) => row.status === 'aprobado');
      } else {
        if (status && status !== 'aprobado') {
          rows = [];
        } else {
          rows = db
            .prepare(
              `SELECT c.*, u.username AS owner_name FROM characters c JOIN users u ON u.id = c.owner_id
               WHERE c.status = 'aprobado' ORDER BY c.created_at ASC, c.id ASC`
            )
            .all();
        }
      }

      sendJson(res, 200, { characters: rows.map((row) => serializeCharacter(db, row)) });
      return;
    }

    if (pathname === '/api/characters' && method === 'POST') {
      if (!user) throw new HttpError(401, 'authentication_required', 'Inicia sesión para inscribir un alma.');
      const body = await readJsonBody(req);
      const result = validateCharacterPayload(body);
      if (!result.ok) throw validationError(result.errors);
      const value = result.value;

      resolveLineReference(db, value.line_id, user);
      if (value.hour !== null && !db.prepare('SELECT 1 AS ok FROM hours WHERE n = ?').get(value.hour)) {
        throw validationError({ hour: 'La hora seleccionada no existe.' });
      }
      for (const relation of value.relations) {
        if (!ensureRelatedCharacter(db, relation.character_id)) {
          throw validationError({ relations: 'Uno de los personajes relacionados no existe.' });
        }
      }

      const id = crypto.randomUUID();
      const timestamp = nowIso();
      const status = user.role === 'admin' ? 'aprobado' : 'pendiente';

      withTransaction(db, () => {
        db.prepare(
          `INSERT INTO characters
            (id, name, epithet, archetype, era, sigil, history, legacy, hour, line_id, image_id, owner_id, status, version, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
        ).run(
          id,
          value.name,
          value.epithet,
          value.archetype,
          value.era,
          value.sigil,
          value.history,
          value.legacy,
          value.hour,
          value.line_id,
          value.image_id,
          user.id,
          status,
          timestamp,
          timestamp
        );
        replaceRelations(db, id, value.relations);
        const row = loadCharacter(db, id);
        logAudit(db, {
          userId: user.id,
          action: 'character.create',
          targetType: 'character',
          targetId: id,
          after: characterSnapshot(db, row),
          ip: ctx.ip,
        });
      });

      const created = loadCharacter(db, id);
      sendJson(res, 201, { character: serializeCharacter(db, created) });
      return;
    }

    const characterMatch = pathname.match(/^\/api\/characters\/([^/]+)(?:\/(moderate|restore))?$/);
    if (!characterMatch) throw new HttpError(404, 'not_found', 'Recurso no encontrado.');
    const id = decodeURIComponent(characterMatch[1]);
    const action = characterMatch[2] || null;

    if (!action && method === 'GET') {
      const row = loadCharacter(db, id);
      if (!row) throw new HttpError(404, 'not_found', 'Expediente no encontrado.');
      const canSee = row.status === 'aprobado' || (user && (user.role === 'admin' || row.owner_id === user.id));
      if (!canSee) throw new HttpError(404, 'not_found', 'Expediente no encontrado.');
      sendJson(res, 200, { character: serializeCharacter(db, row) });
      return;
    }

    if (!action && method === 'PUT') {
      if (!user) throw new HttpError(401, 'authentication_required', 'Inicia sesión para editar este expediente.');
      const row = loadCharacter(db, id);
      if (!row) throw new HttpError(404, 'not_found', 'Expediente no encontrado.');
      if (!canManage(user, row)) throw new HttpError(403, 'forbidden', 'No tienes permiso para editar este expediente.');
      const body = await readJsonBody(req);
      const version = requireVersionField(body);
      if (version !== row.version) assertVersion(row, version, (current) => serializeCharacter(db, current));

      // Si el cliente no envía relaciones, se conservan las actuales.
      if (body.relations === undefined) {
        body.relations = getCharacterRelations(db, id).map((item) => ({
          character_id: item.related_character_id,
          label: item.label,
        }));
      }
      const result = validateCharacterPayload(body);
      if (!result.ok) throw validationError(result.errors);
      const value = result.value;

      resolveLineReference(db, value.line_id, user);
      for (const relation of value.relations) {
        if (relation.character_id === id) {
          throw validationError({ relations: 'Un expediente no puede relacionarse consigo mismo.' });
        }
        if (!ensureRelatedCharacter(db, relation.character_id)) {
          throw validationError({ relations: 'Uno de los personajes relacionados no existe.' });
        }
      }

      const before = characterSnapshot(db, row);
      const updatedAt = nowIso();

      withTransaction(db, () => {
        db.prepare(
          `UPDATE characters SET name = ?, epithet = ?, archetype = ?, era = ?, sigil = ?, history = ?, legacy = ?,
             hour = ?, line_id = ?, image_id = ?, version = version + 1, updated_at = ?
           WHERE id = ? AND version = ?`
        ).run(
          value.name,
          value.epithet,
          value.archetype,
          value.era,
          value.sigil,
          value.history,
          value.legacy,
          value.hour,
          value.line_id,
          value.image_id,
          updatedAt,
          id,
          version
        );
        replaceRelations(db, id, value.relations);
        const updated = loadCharacter(db, id);
        logAudit(db, {
          userId: user.id,
          action: 'character.update',
          targetType: 'character',
          targetId: id,
          before,
          after: characterSnapshot(db, updated),
          ip: ctx.ip,
        });
      });

      sendJson(res, 200, { character: serializeCharacter(db, loadCharacter(db, id)) });
      return;
    }

    if (!action && method === 'DELETE') {
      if (!user) throw new HttpError(401, 'authentication_required', 'Inicia sesión para retirar este expediente.');
      const row = loadCharacter(db, id);
      if (!row) throw new HttpError(404, 'not_found', 'Expediente no encontrado.');
      if (!canManage(user, row)) throw new HttpError(403, 'forbidden', 'No tienes permiso para retirar este expediente.');
      const body = await readJsonBody(req);
      const providedVersion = body.version ?? url.searchParams.get('version');
      if (providedVersion !== undefined && providedVersion !== null && providedVersion !== '') {
        assertVersion(row, Number(providedVersion), (current) => serializeCharacter(db, current));
      }
      const before = characterSnapshot(db, row);
      withTransaction(db, () => {
        db.prepare('DELETE FROM characters WHERE id = ?').run(id);
        logAudit(db, {
          userId: user.id,
          action: 'character.delete',
          targetType: 'character',
          targetId: id,
          before,
          after: null,
          ip: ctx.ip,
        });
      });
      sendJson(res, 200, { ok: true, id });
      return;
    }

    if (action === 'moderate' && method === 'POST') {
      if (!user) throw new HttpError(401, 'authentication_required', 'Inicia sesión para moderar expedientes.');
      if (user.role !== 'admin') throw new HttpError(403, 'forbidden', 'Solo un administrador puede moderar expedientes.');
      const row = loadCharacter(db, id);
      if (!row) throw new HttpError(404, 'not_found', 'Expediente no encontrado.');
      const body = await readJsonBody(req);
      const status = body.status;
      if (!['aprobado', 'rechazado'].includes(status)) {
        throw validationError({ status: 'El estado debe ser aprobado o rechazado.' });
      }
      const providedVersion = body.version;
      if (providedVersion !== undefined && providedVersion !== null && providedVersion !== '') {
        assertVersion(row, Number(providedVersion), (current) => serializeCharacter(db, current));
      }
      const before = characterSnapshot(db, row);
      const updatedAt = nowIso();
      withTransaction(db, () => {
        db.prepare('UPDATE characters SET status = ?, version = version + 1, updated_at = ? WHERE id = ?').run(
          status,
          updatedAt,
          id
        );
        const updated = loadCharacter(db, id);
        logAudit(db, {
          userId: user.id,
          action: 'character.moderate',
          targetType: 'character',
          targetId: id,
          before,
          after: characterSnapshot(db, updated),
          ip: ctx.ip,
        });
      });
      sendJson(res, 200, { character: serializeCharacter(db, loadCharacter(db, id)) });
      return;
    }

    if (action === 'restore' && method === 'POST') {
      if (!user) throw new HttpError(401, 'authentication_required', 'Inicia sesión para restaurar expedientes.');
      if (user.role !== 'admin') throw new HttpError(403, 'forbidden', 'Solo un administrador puede restaurar versiones.');
      const row = loadCharacter(db, id);
      if (!row) throw new HttpError(404, 'not_found', 'Expediente no encontrado.');
      const previous = db
        .prepare(
          `SELECT before_json FROM audit_log
           WHERE target_type = 'character' AND target_id = ? AND before_json IS NOT NULL
             AND action IN ('character.update', 'character.moderate', 'character.restore')
           ORDER BY id DESC LIMIT 1`
        )
        .get(id);
      if (!previous) throw new HttpError(409, 'no_previous_version', 'No hay una versión anterior para restaurar.');

      let snapshot;
      try {
        snapshot = JSON.parse(previous.before_json);
      } catch {
        throw new HttpError(500, 'internal_error', 'La versión anterior no se pudo leer.');
      }

      const before = characterSnapshot(db, row);
      const updatedAt = nowIso();
      const restoredRelations = Array.isArray(snapshot.relations)
        ? snapshot.relations.filter((item) => item && typeof item.character_id === 'string' && item.character_id !== id)
        : [];
      for (const relation of restoredRelations) {
        if (!ensureRelatedCharacter(db, relation.character_id)) {
          throw validationError({ relations: 'La versión anterior hace referencia a un personaje que ya no existe.' });
        }
      }

      withTransaction(db, () => {
        db.prepare(
          `UPDATE characters SET name = ?, epithet = ?, archetype = ?, era = ?, sigil = ?, history = ?, legacy = ?,
             hour = ?, line_id = ?, image_id = ?, version = version + 1, updated_at = ?
           WHERE id = ?`
        ).run(
          snapshot.name,
          snapshot.epithet ?? '',
          snapshot.archetype,
          snapshot.era,
          snapshot.sigil,
          snapshot.history ?? '',
          snapshot.legacy ?? '',
          snapshot.hour ?? null,
          snapshot.line_id && db.prepare('SELECT 1 AS ok FROM lines WHERE id = ?').get(snapshot.line_id)
            ? snapshot.line_id
            : null,
          snapshot.image_id ?? null,
          updatedAt,
          id
        );
        replaceRelations(db, id, restoredRelations);
        const updated = loadCharacter(db, id);
        logAudit(db, {
          userId: user.id,
          action: 'character.restore',
          targetType: 'character',
          targetId: id,
          before,
          after: characterSnapshot(db, updated),
          ip: ctx.ip,
        });
      });

      sendJson(res, 200, { character: serializeCharacter(db, loadCharacter(db, id)) });
      return;
    }

    if (action) throw new HttpError(405, 'method_not_allowed', 'Método no permitido.');
    if (method !== 'GET' && method !== 'PUT' && method !== 'DELETE') {
      throw new HttpError(405, 'method_not_allowed', 'Método no permitido.');
    }
    throw new HttpError(404, 'not_found', 'Recurso no encontrado.');
  }

  async function handleLines(req, res, url, method, ctx) {
    const pathname = url.pathname;
    const user = ctx.auth?.user || null;

    if (pathname === '/api/lines' && method === 'GET') {
      const status = url.searchParams.get('status');
      let rows;
      if (user?.role === 'admin') {
        rows = status
          ? db
              .prepare(
                `SELECT l.*, u.username AS owner_name FROM lines l JOIN users u ON u.id = l.owner_id
                 WHERE l.status = ? ORDER BY l.created_at ASC, l.id ASC`
              )
              .all(status)
          : db
              .prepare(
                `SELECT l.*, u.username AS owner_name FROM lines l JOIN users u ON u.id = l.owner_id
                 ORDER BY l.created_at ASC, l.id ASC`
              )
              .all();
      } else if (user) {
        rows = db
          .prepare(
            `SELECT l.*, u.username AS owner_name FROM lines l JOIN users u ON u.id = l.owner_id
             WHERE l.status = 'aprobado' OR l.owner_id = ? ORDER BY l.created_at ASC, l.id ASC`
          )
          .all(user.id);
        if (status) rows = rows.filter((row) => row.status === status && (status === 'aprobado' || row.owner_id === user.id));
      } else {
        rows =
          status && status !== 'aprobado'
            ? []
            : db
                .prepare(
                  `SELECT l.*, u.username AS owner_name FROM lines l JOIN users u ON u.id = l.owner_id
                   WHERE l.status = 'aprobado' ORDER BY l.created_at ASC, l.id ASC`
                )
                .all();
      }
      sendJson(res, 200, { lines: rows.map((row) => serializeLine(db, row)) });
      return;
    }

    if (pathname === '/api/lines' && method === 'POST') {
      if (!user) throw new HttpError(401, 'authentication_required', 'Inicia sesión para crear una línea de Raíces.');
      const body = await readJsonBody(req);
      const result = validateLinePayload(body);
      if (!result.ok) throw validationError(result.errors);
      const value = result.value;
      const id = crypto.randomUUID();
      const timestamp = nowIso();
      const status = user.role === 'admin' ? value.status || 'aprobado' : 'aprobado';

      withTransaction(db, () => {
        db.prepare(
          `INSERT INTO lines (id, name, description, history, owner_id, status, version, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`
        ).run(id, value.name, value.description, value.history, user.id, status, timestamp, timestamp);
        const row = loadLine(db, id);
        logAudit(db, {
          userId: user.id,
          action: 'line.create',
          targetType: 'line',
          targetId: id,
          after: lineSnapshot(row),
          ip: ctx.ip,
        });
      });
      sendJson(res, 201, { line: serializeLine(db, loadLine(db, id)) });
      return;
    }

    const lineMatch = pathname.match(/^\/api\/lines\/([^/]+)(?:\/(restore))?$/);
    if (!lineMatch) throw new HttpError(404, 'not_found', 'Recurso no encontrado.');
    const id = decodeURIComponent(lineMatch[1]);
    const action = lineMatch[2] || null;

    if (!action && method === 'GET') {
      const row = loadLine(db, id);
      if (!row) throw new HttpError(404, 'not_found', 'Línea de Raíces no encontrada.');
      const canSee = row.status === 'aprobado' || (user && (user.role === 'admin' || row.owner_id === user.id));
      if (!canSee) throw new HttpError(404, 'not_found', 'Línea de Raíces no encontrada.');
      sendJson(res, 200, { line: serializeLine(db, row) });
      return;
    }

    if (!action && method === 'PUT') {
      if (!user) throw new HttpError(401, 'authentication_required', 'Inicia sesión para editar esta línea.');
      const row = loadLine(db, id);
      if (!row) throw new HttpError(404, 'not_found', 'Línea de Raíces no encontrada.');
      if (!canManage(user, row)) throw new HttpError(403, 'forbidden', 'No tienes permiso para editar esta línea.');
      const body = await readJsonBody(req);
      const version = requireVersionField(body);
      if (version !== row.version) assertVersion(row, version, (current) => serializeLine(db, current));
      const result = validateLinePayload(body);
      if (!result.ok) throw validationError(result.errors);
      const value = result.value;
      const status = user.role === 'admin' && value.status ? value.status : row.status;
      const before = lineSnapshot(row);
      const updatedAt = nowIso();

      withTransaction(db, () => {
        db.prepare(
          `UPDATE lines SET name = ?, description = ?, history = ?, status = ?, version = version + 1, updated_at = ?
           WHERE id = ? AND version = ?`
        ).run(value.name, value.description, value.history, status, updatedAt, id, version);
        const updated = loadLine(db, id);
        logAudit(db, {
          userId: user.id,
          action: 'line.update',
          targetType: 'line',
          targetId: id,
          before,
          after: lineSnapshot(updated),
          ip: ctx.ip,
        });
      });
      sendJson(res, 200, { line: serializeLine(db, loadLine(db, id)) });
      return;
    }

    if (!action && method === 'DELETE') {
      if (!user) throw new HttpError(401, 'authentication_required', 'Inicia sesión para eliminar esta línea.');
      const row = loadLine(db, id);
      if (!row) throw new HttpError(404, 'not_found', 'Línea de Raíces no encontrada.');
      if (!canManage(user, row)) throw new HttpError(403, 'forbidden', 'No tienes permiso para eliminar esta línea.');
      const body = await readJsonBody(req);
      const providedVersion = body.version ?? url.searchParams.get('version');
      if (providedVersion !== undefined && providedVersion !== null && providedVersion !== '') {
        assertVersion(row, Number(providedVersion), (current) => serializeLine(db, current));
      }
      const before = lineSnapshot(row);
      withTransaction(db, () => {
        db.prepare('DELETE FROM lines WHERE id = ?').run(id);
        logAudit(db, {
          userId: user.id,
          action: 'line.delete',
          targetType: 'line',
          targetId: id,
          before,
          after: null,
          ip: ctx.ip,
        });
      });
      sendJson(res, 200, { ok: true, id });
      return;
    }

    if (action === 'restore' && method === 'POST') {
      if (!user) throw new HttpError(401, 'authentication_required', 'Inicia sesión para restaurar líneas.');
      if (user.role !== 'admin') throw new HttpError(403, 'forbidden', 'Solo un administrador puede restaurar versiones.');
      const row = loadLine(db, id);
      if (!row) throw new HttpError(404, 'not_found', 'Línea de Raíces no encontrada.');
      const previous = db
        .prepare(
          `SELECT before_json FROM audit_log
           WHERE target_type = 'line' AND target_id = ? AND before_json IS NOT NULL
             AND action IN ('line.update', 'line.restore')
           ORDER BY id DESC LIMIT 1`
        )
        .get(id);
      if (!previous) throw new HttpError(409, 'no_previous_version', 'No hay una versión anterior para restaurar.');
      let snapshot;
      try {
        snapshot = JSON.parse(previous.before_json);
      } catch {
        throw new HttpError(500, 'internal_error', 'La versión anterior no se pudo leer.');
      }
      const before = lineSnapshot(row);
      const updatedAt = nowIso();
      withTransaction(db, () => {
        db.prepare(
          `UPDATE lines SET name = ?, description = ?, history = ?, version = version + 1, updated_at = ? WHERE id = ?`
        ).run(snapshot.name, snapshot.description ?? '', snapshot.history ?? '', updatedAt, id);
        const updated = loadLine(db, id);
        logAudit(db, {
          userId: user.id,
          action: 'line.restore',
          targetType: 'line',
          targetId: id,
          before,
          after: lineSnapshot(updated),
          ip: ctx.ip,
        });
      });
      sendJson(res, 200, { line: serializeLine(db, loadLine(db, id)) });
      return;
    }

    if (action) throw new HttpError(405, 'method_not_allowed', 'Método no permitido.');
    if (method !== 'GET' && method !== 'PUT' && method !== 'DELETE') {
      throw new HttpError(405, 'method_not_allowed', 'Método no permitido.');
    }
    throw new HttpError(404, 'not_found', 'Recurso no encontrado.');
  }

  async function handleHours(req, res, url, method, ctx) {
    const pathname = url.pathname;
    const user = ctx.auth?.user || null;

    if (pathname === '/api/hours' && method === 'GET') {
      const rows = db.prepare('SELECT n FROM hours ORDER BY n ASC').all();
      sendJson(res, 200, { hours: rows.map((row) => serializeHour(loadHour(db, row.n))) });
      return;
    }

    const match = pathname.match(/^\/api\/hours\/(\d{1,2})(?:\/(restore))?$/);
    if (!match) throw new HttpError(404, 'not_found', 'Recurso no encontrado.');
    const n = Number(match[1]);
    const action = match[2] || null;
    if (!Number.isInteger(n) || n < 1 || n > 12) throw new HttpError(404, 'not_found', 'Hora no encontrada.');

    if (!action && method === 'GET') {
      const row = loadHour(db, n);
      if (!row) throw new HttpError(404, 'not_found', 'Hora no encontrada.');
      sendJson(res, 200, { hour: serializeHour(row) });
      return;
    }

    if (!action && method === 'PUT') {
      if (!user) throw new HttpError(401, 'authentication_required', 'Inicia sesión para editar la rueda.');
      if (user.role !== 'admin') throw new HttpError(403, 'forbidden', 'Solo un administrador puede editar las horas.');
      const row = loadHour(db, n);
      if (!row) throw new HttpError(404, 'not_found', 'Hora no encontrada.');
      const body = await readJsonBody(req);
      const version = requireVersionField(body);
      if (version !== row.version) assertVersion(row, version, (current) => serializeHour(current));
      const result = validateHourPayload(body);
      if (!result.ok) throw validationError(result.errors);
      const value = result.value;
      const before = hourSnapshot(row);
      const updatedAt = nowIso();
      withTransaction(db, () => {
        db.prepare(
          `UPDATE hours SET name = ?, text = ?, archetype = ?, version = version + 1, updated_at = ? WHERE n = ? AND version = ?`
        ).run(value.name, value.text, value.archetype, updatedAt, n, version);
        const updated = loadHour(db, n);
        logAudit(db, {
          userId: user.id,
          action: 'hour.update',
          targetType: 'hour',
          targetId: String(n),
          before,
          after: hourSnapshot(updated),
          ip: ctx.ip,
        });
      });
      sendJson(res, 200, { hour: serializeHour(loadHour(db, n)) });
      return;
    }

    if (action === 'restore' && method === 'POST') {
      if (!user) throw new HttpError(401, 'authentication_required', 'Inicia sesión para restaurar horas.');
      if (user.role !== 'admin') throw new HttpError(403, 'forbidden', 'Solo un administrador puede restaurar horas.');
      const row = loadHour(db, n);
      if (!row) throw new HttpError(404, 'not_found', 'Hora no encontrada.');
      const previous = db
        .prepare(
          `SELECT before_json FROM audit_log
           WHERE target_type = 'hour' AND target_id = ? AND before_json IS NOT NULL
             AND action IN ('hour.update', 'hour.restore')
           ORDER BY id DESC LIMIT 1`
        )
        .get(String(n));
      if (!previous) throw new HttpError(409, 'no_previous_version', 'No hay una versión anterior para restaurar.');
      let snapshot;
      try {
        snapshot = JSON.parse(previous.before_json);
      } catch {
        throw new HttpError(500, 'internal_error', 'La versión anterior no se pudo leer.');
      }
      const before = hourSnapshot(row);
      const updatedAt = nowIso();
      withTransaction(db, () => {
        db.prepare(
          `UPDATE hours SET name = ?, text = ?, archetype = ?, version = version + 1, updated_at = ? WHERE n = ?`
        ).run(snapshot.name, snapshot.text, snapshot.archetype, updatedAt, n);
        const updated = loadHour(db, n);
        logAudit(db, {
          userId: user.id,
          action: 'hour.restore',
          targetType: 'hour',
          targetId: String(n),
          before,
          after: hourSnapshot(updated),
          ip: ctx.ip,
        });
      });
      sendJson(res, 200, { hour: serializeHour(loadHour(db, n)) });
      return;
    }

    if (action) throw new HttpError(405, 'method_not_allowed', 'Método no permitido.');
    if (method !== 'GET' && method !== 'PUT') throw new HttpError(405, 'method_not_allowed', 'Método no permitido.');
    throw new HttpError(404, 'not_found', 'Recurso no encontrado.');
  }

  async function handleAdmin(req, res, url, method, ctx) {
    const pathname = url.pathname;
    const user = ctx.auth?.user || null;

    if (pathname === '/api/audit' && method === 'GET') {
      if (!user) throw new HttpError(401, 'authentication_required', 'Inicia sesión para ver el registro.');
      if (user.role !== 'admin') throw new HttpError(403, 'forbidden', 'Solo un administrador puede ver el registro de cambios.');
      const rawLimit = Number.parseInt(url.searchParams.get('limit') || '100', 10);
      const limit = Math.min(500, Math.max(1, Number.isFinite(rawLimit) ? rawLimit : 100));
      const targetType = url.searchParams.get('target_type');
      const rows = targetType
        ? db
            .prepare(
              `SELECT a.*, u.username FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
               WHERE a.target_type = ? ORDER BY a.id DESC LIMIT ?`
            )
            .all(targetType, limit)
        : db
            .prepare(
              `SELECT a.*, u.username FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
               ORDER BY a.id DESC LIMIT ?`
            )
            .all(limit);
      const parse = (value) => {
        if (!value) return null;
        try {
          return JSON.parse(value);
        } catch {
          return null;
        }
      };
      sendJson(res, 200, {
        entries: rows.map((row) => ({
          id: row.id,
          user_id: row.user_id,
          username: row.username || null,
          action: row.action,
          target_type: row.target_type,
          target_id: row.target_id,
          before: parse(row.before_json),
          after: parse(row.after_json),
          timestamp: row.timestamp,
          ip: row.ip,
        })),
      });
      return;
    }

    if (pathname === '/api/users' && method === 'GET') {
      if (!user) throw new HttpError(401, 'authentication_required', 'Inicia sesión para ver los usuarios.');
      if (user.role !== 'admin') throw new HttpError(403, 'forbidden', 'Solo un administrador puede ver los usuarios.');
      const rows = db.prepare('SELECT id, username, role, created_at FROM users ORDER BY created_at ASC').all();
      sendJson(res, 200, { users: rows.map(publicUser) });
      return;
    }

    const userMatch = pathname.match(/^\/api\/users\/([^/]+)\/role$/);
    if (userMatch && method === 'POST') {
      if (!user) throw new HttpError(401, 'authentication_required', 'Inicia sesión para cambiar roles.');
      if (user.role !== 'admin') throw new HttpError(403, 'forbidden', 'Solo un administrador puede cambiar roles.');
      const targetId = decodeURIComponent(userMatch[1]);
      const body = await readJsonBody(req);
      const result = validateRolePayload(body);
      if (!result.ok) throw validationError(result.errors);
      const target = db.prepare('SELECT id, username, role, created_at FROM users WHERE id = ?').get(targetId);
      if (!target) throw new HttpError(404, 'not_found', 'Usuario no encontrado.');
      if (target.id === user.id) {
        throw new HttpError(409, 'cannot_change_own_role', 'No puedes cambiar tu propio rol de administrador.');
      }
      if (target.role === 'admin' && result.value.role !== 'admin') {
        const adminCount = db.prepare("SELECT COUNT(*) AS total FROM users WHERE role = 'admin'").get().total;
        if (adminCount <= 1) throw new HttpError(409, 'last_admin', 'Debe existir al menos un administrador.');
      }
      if (target.role !== result.value.role) {
        const before = publicUser(target);
        withTransaction(db, () => {
          db.prepare('UPDATE users SET role = ? WHERE id = ?').run(result.value.role, target.id);
          const updated = loadUser(db, target.id);
          logAudit(db, {
            userId: user.id,
            action: 'user.role_update',
            targetType: 'user',
            targetId: target.id,
            before,
            after: publicUser(updated),
            ip: ctx.ip,
          });
        });
      }
      sendJson(res, 200, { user: publicUser(loadUser(db, target.id)) });
      return;
    }

    throw new HttpError(404, 'not_found', 'Recurso no encontrado.');
  }

  async function route(req, res, url) {
    const method = (req.method || 'GET').toUpperCase();
    const pathname = url.pathname;

    if (method === 'OPTIONS') {
      res.writeHead(204, { Allow: 'GET, POST, PUT, DELETE' });
      res.end();
      return;
    }

    if (isUnsafeMethod(method) && !verifyCsrf(req)) {
      throw new HttpError(
        403,
        'csrf_invalid',
        'La solicitud no incluye un token de seguridad válido. Recarga la página e inténtalo de nuevo.'
      );
    }

    const auth = authenticate(db, req);
    const ctx = { ip: getClientIp(req), auth };

    if (pathname === '/api/auth/me' || pathname.startsWith('/api/auth/')) {
      await handleAuth(req, res, url, method, ctx);
      return;
    }
    if (pathname === '/api/characters' || pathname.startsWith('/api/characters/')) {
      await handleCharacters(req, res, url, method, ctx);
      return;
    }
    if (pathname === '/api/lines' || pathname.startsWith('/api/lines/')) {
      await handleLines(req, res, url, method, ctx);
      return;
    }
    if (pathname === '/api/hours' || pathname.startsWith('/api/hours/')) {
      await handleHours(req, res, url, method, ctx);
      return;
    }
    if (pathname === '/api/audit' || pathname === '/api/users' || pathname.startsWith('/api/users/')) {
      await handleAdmin(req, res, url, method, ctx);
      return;
    }

    throw new HttpError(404, 'not_found', 'Recurso no encontrado.');
  }

  return async function handleApi(req, res, url) {
    if (!url.pathname.startsWith('/api/')) return false;
    try {
      await route(req, res, url);
    } catch (error) {
      if (res.headersSent) {
        try {
          res.end();
        } catch {
          // La respuesta ya estaba cerrada.
        }
        return true;
      }
      if (error instanceof HttpError) {
        sendError(res, error.status, error.code, error.message, error.extra, error.cookies);
      } else {
        console.error('[HORARIUM] Error interno en la API:', error);
        sendError(res, 500, 'internal_error', 'Ha ocurrido un error interno. Inténtalo de nuevo más tarde.');
      }
    }
    return true;
  };
}
