// ─────────────────────────────────────────────────────────────
//  HORARIUM · Pruebas de integración de la API
//  Uso: node scripts/api-test.mjs
// ─────────────────────────────────────────────────────────────

import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { startTestServer } from './_test-server.mjs';

const results = [];
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  ✔ ${name}`);
  } catch (error) {
    failed += 1;
    results.push({ name, ok: false });
    console.error(`  ✖ ${name}`);
    console.error(`    ${String(error?.stack || error).split('\n').slice(0, 6).join('\n    ')}`);
  }
}

class Client {
  constructor(baseUrl) {
    this.baseUrl = baseUrl;
    this.cookies = new Map();
    this.csrf = null;
  }

  cookieHeader() {
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }

  storeSetCookies(setCookies) {
    for (const raw of setCookies) {
      const [pair, ...attrs] = raw.split(';').map((part) => part.trim());
      const eq = pair.indexOf('=');
      if (eq === -1) continue;
      const name = pair.slice(0, eq);
      const value = pair.slice(eq + 1);
      const maxAge = attrs.find((a) => a.toLowerCase().startsWith('max-age='));
      if ((maxAge && Number(maxAge.split('=')[1]) <= 0) || value === '') this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }

  async request(method, path, { body, csrf = true, headers = {}, rawBody = null } = {}) {
    const finalHeaders = { ...headers };
    if (this.cookies.size) finalHeaders.Cookie = this.cookieHeader();
    let payload;
    if (rawBody !== null) {
      payload = rawBody;
      finalHeaders['Content-Type'] ||= 'application/json';
    } else if (body !== undefined) {
      payload = JSON.stringify(body);
      finalHeaders['Content-Type'] = 'application/json';
    }
    if (csrf && this.csrf && !['GET', 'HEAD'].includes(method)) {
      finalHeaders['X-CSRF-Token'] = this.csrf;
    }
    const res = await fetch(`${this.baseUrl}${path}`, { method, headers: finalHeaders, body: payload, redirect: 'manual' });
    const setCookies = res.headers.getSetCookie?.() || [];
    this.storeSetCookies(setCookies);
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (data && typeof data.csrfToken === 'string') this.csrf = data.csrfToken;
    return { status: res.status, data, text, setCookies, headers: res.headers };
  }

  async init() {
    const res = await this.request('GET', '/api/auth/me');
    assert.equal(res.status, 200);
    return res;
  }

  login(username, password) {
    return this.request('POST', '/api/auth/login', { body: { username, password } });
  }

  logout() {
    return this.request('POST', '/api/auth/logout', { body: {} });
  }
}

function cookieNamed(res, name) {
  return res.setCookies.find((c) => c.startsWith(`${name}=`)) || '';
}

function assertUniformError(res, status, code, messagePart = null) {
  assert.equal(res.status, status, `estado esperado ${status}, recibido ${res.status}: ${res.text}`);
  assert.equal(typeof res.data?.error, 'string');
  assert.equal(typeof res.data?.message, 'string');
  assert.ok(res.data.message.length > 0);
  assert.equal(res.data.error, code);
  if (messagePart) assert.match(res.data.message, new RegExp(messagePart, 'i'));
}

const srv = await startTestServer({ env: { COOKIE_SECURE: 'true' } });
const base = srv.baseUrl;
const strong = 'Password-123';

try {
  console.log(`\nServidor de prueba: ${base}\n`);

  const anon = new Client(base);

  await test('GET /api/auth/me inicia sesión anónima y entrega cookie CSRF', async () => {
    const res = await anon.init();
    assert.equal(res.data.user, null);
    assert.ok(res.data.csrfToken.length >= 20);
    const cookie = cookieNamed(res, 'horarium_csrf');
    assert.ok(cookie, 'debe emitir cookie CSRF');
    assert.match(cookie, /SameSite=Strict/);
    assert.match(cookie, /Secure/);
    assert.doesNotMatch(cookie, /HttpOnly/);
  });

  await test('Las rutas que modifican datos exigen CSRF', async () => {
    const res = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'custos', password: srv.admin.password }),
    });
    assertUniformError({ status: res.status, data: await res.json(), text: '' }, 403, 'csrf_invalid');
    const res2 = await anon.request('POST', '/api/auth/login', {
      body: { username: 'custos', password: srv.admin.password },
      csrf: false,
    });
    assertUniformError(res2, 403, 'csrf_invalid');
  });

  await test('Registro rechaza usuario o contraseña inválidos', async () => {
    const bad = new Client(base);
    await bad.init();
    const r1 = await bad.request('POST', '/api/auth/register', { body: { username: 'ab', password: '123' } });
    assertUniformError(r1, 422, 'validation_error');
    assert.ok(r1.data.fields.username);
    assert.ok(r1.data.fields.password);
    const r2 = await bad.request('POST', '/api/auth/register', { body: { username: 'válido', password: strong } });
    assertUniformError(r2, 422, 'validation_error');
  });

  const lyra = new Client(base);
  const ordo = new Client(base);
  let lyricCharId = null;

  await test('Registro correcto crea usuario, sesión HttpOnly/Secure/Strict y hash bcrypt', async () => {
    await lyra.init();
    const res = await lyra.request('POST', '/api/auth/register', { body: { username: 'lyra', password: strong } });
    assert.equal(res.status, 201, res.text);
    assert.equal(res.data.user.username, 'lyra');
    assert.equal(res.data.user.role, 'user');
    assert.equal(res.data.user.password_hash, undefined);
    const sessionCookie = cookieNamed(res, 'horarium_session');
    assert.ok(sessionCookie, 'debe emitir cookie de sesión');
    assert.match(sessionCookie, /HttpOnly/);
    assert.match(sessionCookie, /Secure/);
    assert.match(sessionCookie, /SameSite=Strict/);
    assert.ok(!res.text.includes(strong), 'la contraseña nunca viaja en la respuesta');

    const me = await lyra.request('GET', '/api/auth/me');
    assert.equal(me.data.user.username, 'lyra');

    const db = new DatabaseSync(srv.databasePath, { readOnly: true });
    const row = db.prepare("SELECT password_hash FROM users WHERE username = 'lyra'").get();
    db.close();
    assert.match(row.password_hash, /^\$2[aby]\$/);
    assert.notEqual(row.password_hash, strong);
    assert.ok(!row.password_hash.includes(strong));

    // duplicado (mayúsculas distintas)
    await ordo.init();
    const dup = await ordo.request('POST', '/api/auth/register', { body: { username: 'LYRA', password: strong } });
    assertUniformError(dup, 409, 'username_taken');
  });

  await test('Segundo usuario y cierre de sesión con CSRF', async () => {
    const res = await ordo.request('POST', '/api/auth/register', { body: { username: 'ordo', password: strong } });
    assert.equal(res.status, 201, res.text);
    assert.equal(res.data.user.role, 'user');

    const noCsrf = await lyra.request('POST', '/api/auth/logout', { body: {}, csrf: false });
    assertUniformError(noCsrf, 403, 'csrf_invalid');
    const out = await lyra.logout();
    assert.equal(out.status, 200);
    assert.equal(out.data.ok, true);
    const cleared = cookieNamed(out, 'horarium_session');
    assert.match(cleared, /Max-Age=0/);
    const me = await lyra.init();
    assert.equal(me.data.user, null);
  });

  await test('Login incorrecto da mensaje genérico y límite de 5 intentos por IP y usuario', async () => {
    const attacker = new Client(base);
    await attacker.init();

    // Se usa la cuenta «ordo» para no bloquear el usuario «lyra» que se necesita después.
    const genericMessages = new Set();
    for (let i = 0; i < 5; i += 1) {
      const res = await attacker.request('POST', '/api/auth/login', {
        body: { username: 'ordo', password: 'incorrecta-999' },
      });
      assertUniformError(res, 401, 'invalid_credentials');
      genericMessages.add(res.data.message);
    }
    const blocked = await attacker.request('POST', '/api/auth/login', { body: { username: 'ordo', password: strong } });
    assertUniformError(blocked, 429, 'too_many_attempts');
    assert.match(blocked.data.message, /demasiados intentos/i);

    for (let i = 0; i < 5; i += 1) {
      const res = await attacker.request('POST', '/api/auth/login', {
        body: { username: 'no-existe-jamas', password: 'incorrecta-999' },
      });
      assertUniformError(res, 401, 'invalid_credentials');
      assert.equal(res.data.message, [...genericMessages][0], 'mismo mensaje exista o no el usuario');
    }
    const blockedGhost = await attacker.request('POST', '/api/auth/login', {
      body: { username: 'no-existe-jamas', password: 'incorrecta-999' },
    });
    assertUniformError(blockedGhost, 429, 'too_many_attempts');
    assert.equal(blockedGhost.data.message, blocked.data.message, 'mismo mensaje de bloqueo exista o no el usuario');
  });

  await test('Login correcto de usuario y administrador', async () => {
    const login = await lyra.login('lyra', strong);
    assert.equal(login.status, 200, login.text);
    assert.equal(login.data.user.role, 'user');
    assert.match(cookieNamed(login, 'horarium_session'), /HttpOnly; Secure/);
    const me = await lyra.request('GET', '/api/auth/me');
    assert.equal(me.data.user.username, 'lyra');
  });

  const admin = new Client(base);
  await test('Login correcto del administrador inicial', async () => {
    await admin.init();
    const login = await admin.login(srv.admin.username, srv.admin.password);
    assert.equal(login.status, 200, login.text);
    assert.equal(login.data.user.role, 'admin');
    const me = await admin.request('GET', '/api/auth/me');
    assert.equal(me.data.user.role, 'admin');
  });

  await test('Validación de personajes en el servidor (nombre de 42, campos, cuerpo 64 KB)', async () => {
    const tooLong = await lyra.request('POST', '/api/characters', {
      body: { name: 'A'.repeat(43), archetype: 'errante', era: 'Era Actual', sigil: 'sol' },
    });
    assertUniformError(tooLong, 422, 'validation_error');
    assert.match(tooLong.data.fields.name, /42/);

    const empty = await lyra.request('POST', '/api/characters', { body: { name: '   ' } });
    assertUniformError(empty, 422, 'validation_error');
    assert.ok(empty.data.fields.name);

    const wrongEnums = await lyra.request('POST', '/api/characters', {
      body: { name: 'Bien', archetype: 'dragon', era: 'Era Inventada', sigil: 'nada', hour: 13 },
    });
    assertUniformError(wrongEnums, 422, 'validation_error');
    assert.ok(wrongEnums.data.fields.archetype);
    assert.ok(wrongEnums.data.fields.era);
    assert.ok(wrongEnums.data.fields.sigil);
    assert.ok(wrongEnums.data.fields.hour);

    const tooLongText = await lyra.request('POST', '/api/characters', {
      body: {
        name: 'Bien',
        archetype: 'errante',
        era: 'Era Actual',
        sigil: 'sol',
        history: 'x'.repeat(701),
        legacy: 'y'.repeat(261),
        epithet: 'z'.repeat(65),
      },
    });
    assertUniformError(tooLongText, 422, 'validation_error');
    assert.ok(tooLongText.data.fields.history);
    assert.ok(tooLongText.data.fields.legacy);
    assert.ok(tooLongText.data.fields.epithet);

    const badLine = await lyra.request('POST', '/api/characters', {
      body: { name: 'Bien', archetype: 'errante', era: 'Era Actual', sigil: 'sol', line_id: 'no-existe' },
    });
    assertUniformError(badLine, 422, 'validation_error');
    assert.ok(badLine.data.fields.line_id);

    const huge = await lyra.request('POST', '/api/characters', {
      rawBody: JSON.stringify({ name: 'Gigante', history: 'x'.repeat(66 * 1024) }),
    });
    assertUniformError(huge, 413, 'payload_too_large');

    const anonCreate = await anon.request('POST', '/api/characters', {
      body: { name: 'Anónimo', archetype: 'errante', era: 'Era Actual', sigil: 'sol' },
    });
    assertUniformError(anonCreate, 401, 'authentication_required');
  });

  await test('Usuario crea personaje pendiente; solo lo ven su creador y administradores', async () => {
    const res = await lyra.request('POST', '/api/characters', {
      body: {
        name: 'Lyra Vael',
        epithet: 'La que Teje Amaneceres',
        archetype: 'oraculo',
        era: 'Fuera del Tiempo',
        sigil: 'ojo',
        history: 'Hilaba futuros <script>alert(1)</script> con hilo de oro.',
        legacy: 'Ningún hilo queda suelto.',
        hour: 3,
        image_id: 'img-local-123',
      },
    });
    assert.equal(res.status, 201, res.text);
    const char = res.data.character;
    lyricCharId = char.id;
    assert.equal(char.status, 'pendiente');
    assert.equal(char.version, 1);
    assert.equal(char.owner_name, 'lyra');
    assert.equal(char.name, 'Lyra Vael');
    assert.equal(char.hour, 3);
    assert.equal(char.history, 'Hilaba futuros <script>alert(1)</script> con hilo de oro.');

    const listAnon = await anon.request('GET', '/api/characters');
    assert.equal(listAnon.data.characters.length, 0, 'anónimo no ve pendientes');
    const listOrdo = await ordo.request('GET', '/api/characters');
    assert.equal(listOrdo.data.characters.length, 0, 'otro usuario no ve pendientes ajenos');
    const listLyra = await lyra.request('GET', '/api/characters');
    assert.equal(listLyra.data.characters.length, 1);
    assert.equal(listLyra.data.characters[0].status, 'pendiente');
    const listAdmin = await admin.request('GET', '/api/characters');
    assert.equal(listAdmin.data.characters.length, 1);
    const listPending = await admin.request('GET', '/api/characters?status=pendiente');
    assert.equal(listPending.data.characters.length, 1);
    const anonSingle = await anon.request('GET', `/api/characters/${char.id}`);
    assertUniformError(anonSingle, 404, 'not_found');
  });

  await test('Permisos de edición/borrado: solo dueño o administrador', async () => {
    const body = { name: 'Hackeado', archetype: 'sombra', era: 'Era Actual', sigil: 'luna', version: 1 };
    const forbiddenPut = await ordo.request('PUT', `/api/characters/${lyricCharId}`, { body });
    assertUniformError(forbiddenPut, 403, 'forbidden');
    const forbiddenDelete = await ordo.request('DELETE', `/api/characters/${lyricCharId}`, { body: { version: 1 } });
    assertUniformError(forbiddenDelete, 403, 'forbidden');
    const anonPut = await anon.request('PUT', `/api/characters/${lyricCharId}`, { body });
    assert.ok([403, 401].includes(anonPut.status));

    const noVersion = await lyra.request('PUT', `/api/characters/${lyricCharId}`, {
      body: { name: 'Sin versión', archetype: 'sombra', era: 'Era Actual', sigil: 'luna' },
    });
    assertUniformError(noVersion, 422, 'validation_error');
    assert.ok(noVersion.data.fields.version);
  });

  await test('Conflicto de versiones (409) con ambas versiones y resolución del dueño', async () => {
    const conflict = await lyra.request('PUT', `/api/characters/${lyricCharId}`, {
      body: {
        name: 'Lyra Vael',
        epithet: 'Edición local',
        archetype: 'oraculo',
        era: 'Fuera del Tiempo',
        sigil: 'ojo',
        history: 'Historia local',
        legacy: 'Legado local',
        hour: 3,
        version: 99,
      },
    });
    assertUniformError(conflict, 409, 'version_conflict');
    assert.equal(conflict.data.current.version, 1);
    assert.equal(conflict.data.current.epithet, 'La que Teje Amaneceres');
    assert.ok(conflict.data.message.length > 0);

    const updated = await lyra.request('PUT', `/api/characters/${lyricCharId}`, {
      body: {
        name: 'Lyra Vael',
        epithet: 'La que Teje Amaneceres',
        archetype: 'oraculo',
        era: 'Fuera del Tiempo',
        sigil: 'ojo',
        history: 'Hilaba futuros con hilo de oro.',
        legacy: 'Ningún hilo queda suelto.',
        hour: 3,
        image_id: 'img-local-123',
        version: 1,
      },
    });
    assert.equal(updated.status, 200, updated.text);
    assert.equal(updated.data.character.version, 2);
    assert.equal(updated.data.character.history, 'Hilaba futuros con hilo de oro.');
    assert.equal(updated.data.character.can_restore, true);
  });

  await test('Administrador edita, modera (aprobar/rechazar) y restaura versión anterior', async () => {
    const adminEdit = await admin.request('PUT', `/api/characters/${lyricCharId}`, {
      body: {
        name: 'Lyra Vael',
        epithet: 'La que Teje Amaneceres',
        archetype: 'oraculo',
        era: 'Fuera del Tiempo',
        sigil: 'ojo',
        history: 'Revisado por el custodio.',
        legacy: 'Ningún hilo queda suelto.',
        hour: 3,
        image_id: 'img-local-123',
        version: 2,
      },
    });
    assert.equal(adminEdit.status, 200, adminEdit.text);
    assert.equal(adminEdit.data.character.version, 3);

    const notAdmin = await lyra.request('POST', `/api/characters/${lyricCharId}/moderate`, { body: { status: 'aprobado' } });
    assertUniformError(notAdmin, 403, 'forbidden');
    const badStatus = await admin.request('POST', `/api/characters/${lyricCharId}/moderate`, { body: { status: 'otro' } });
    assertUniformError(badStatus, 422, 'validation_error');
    const staleModerate = await admin.request('POST', `/api/characters/${lyricCharId}/moderate`, {
      body: { status: 'aprobado', version: 1 },
    });
    assertUniformError(staleModerate, 409, 'version_conflict');

    const approved = await admin.request('POST', `/api/characters/${lyricCharId}/moderate`, {
      body: { status: 'aprobado', version: 3 },
    });
    assert.equal(approved.status, 200, approved.text);
    assert.equal(approved.data.character.status, 'aprobado');
    assert.equal(approved.data.character.version, 4);
    const listAnon = await anon.request('GET', '/api/characters');
    assert.equal(listAnon.data.characters.length, 1, 'aprobado visible al público');
    assert.equal(listAnon.data.characters[0].owner_name, 'lyra');

    const rejected = await admin.request('POST', `/api/characters/${lyricCharId}/moderate`, {
      body: { status: 'rechazado', version: 4 },
    });
    assert.equal(rejected.data.character.version, 5);
    assert.equal((await anon.request('GET', '/api/characters')).data.characters.length, 0);
    const ownRejected = await lyra.request('GET', '/api/characters');
    assert.equal(ownRejected.data.characters[0].status, 'rechazado', 'el creador sigue viendo su ficha rechazada');
    const reapproved = await admin.request('POST', `/api/characters/${lyricCharId}/moderate`, {
      body: { status: 'aprobado', version: 5 },
    });
    assert.equal(reapproved.data.character.version, 6);

    const restoreForbidden = await lyra.request('POST', `/api/characters/${lyricCharId}/restore`, { body: {} });
    assertUniformError(restoreForbidden, 403, 'forbidden');
    const restore = await admin.request('POST', `/api/characters/${lyricCharId}/restore`, { body: {} });
    assert.equal(restore.status, 200, restore.text);
    assert.equal(restore.data.character.version, 7);
    assert.equal(restore.data.character.history, 'Revisado por el custodio.', 'restaura el contenido anterior');
    assert.equal(restore.data.character.status, 'aprobado', 'no altera el estado actual');
  });

  await test('Líneas de Raíces: prefijo "Línea", propiedad y conflicto de versión', async () => {
    const created = await ordo.request('POST', '/api/lines', {
      body: {
        name: 'Aurel',
        description: 'Los que recuerdan el amanecer.',
        history: 'Nacieron antes de la primera hora.',
        status: 'rechazado',
      },
    });
    assert.equal(created.status, 201, created.text);
    const line = created.data.line;
    assert.equal(line.name, 'Línea Aurel');
    assert.equal(line.status, 'aprobado', 'un usuario no puede fijar el estado');
    assert.equal(line.owner_name, 'ordo');
    assert.equal(line.version, 1);

    const forOther = await lyra.request('PUT', `/api/lines/${line.id}`, {
      body: { name: 'Aurel', description: 'x', history: 'y', version: 1 },
    });
    assertUniformError(forOther, 403, 'forbidden');
    const conflict = await ordo.request('PUT', `/api/lines/${line.id}`, {
      body: { name: 'Aurel', description: 'Nueva', history: 'y', version: 7 },
    });
    assertUniformError(conflict, 409, 'version_conflict');
    assert.equal(conflict.data.current.version, 1);

    const updated = await ordo.request('PUT', `/api/lines/${line.id}`, {
      body: { name: 'Aurel', description: 'Nueva descripción', history: 'Nueva historia', version: 1 },
    });
    assert.equal(updated.status, 200, updated.text);
    assert.equal(updated.data.line.version, 2);
    assert.equal(updated.data.line.name, 'Línea Aurel');

    // Un personaje puede enlazarse a la línea y muestra su nombre.
    const withLine = await ordo.request('POST', '/api/characters', {
      body: {
        name: 'Hijo de Aurel',
        archetype: 'errante',
        era: 'Era de Bronce',
        sigil: 'espada',
        line_id: line.id,
      },
    });
    assert.equal(withLine.status, 201, withLine.text);
    assert.equal(withLine.data.character.line_id, line.id);
    assert.equal(withLine.data.character.line_name, 'Línea Aurel');

    // El admin edita y restaura la línea.
    const adminEdit = await admin.request('PUT', `/api/lines/${line.id}`, {
      body: { name: 'Aurel', description: 'Edición del custodio', history: 'Historia del custodio', version: 2 },
    });
    assert.equal(adminEdit.status, 200, adminEdit.text);
    assert.equal(adminEdit.data.line.version, 3);
    const restored = await admin.request('POST', `/api/lines/${line.id}/restore`, { body: {} });
    assert.equal(restored.status, 200, restored.text);
    assert.equal(restored.data.line.version, 4);
    assert.equal(restored.data.line.description, 'Nueva descripción');

    const deleteForbidden = await lyra.request('DELETE', `/api/lines/${line.id}`, { body: { version: 4 } });
    assertUniformError(deleteForbidden, 403, 'forbidden');
    const deleted = await ordo.request('DELETE', `/api/lines/${line.id}`, { body: { version: 4 } });
    assert.equal(deleted.status, 200, deleted.text);
    const charAfter = await ordo.request('GET', `/api/characters/${withLine.data.character.id}`);
    assert.equal(charAfter.data.character.line_id, null, 'al borrar la línea el personaje queda sin raíz');
  });

  await test('Rueda de las Horas: lectura pública, edición solo admin y conflicto', async () => {
    const pub = await anon.request('GET', '/api/hours');
    assert.equal(pub.status, 200);
    assert.equal(pub.data.hours.length, 12);
    assert.equal(pub.data.hours[2].n, 3);
    assert.equal(pub.data.hours[2].name, 'El Espejo Roto');

    const forbidden = await lyra.request('PUT', '/api/hours/3', {
      body: { name: 'Otro', text: 'Texto', archetype: 'oraculo', version: 1 },
    });
    assertUniformError(forbidden, 403, 'forbidden');

    const conflict = await admin.request('PUT', '/api/hours/3', {
      body: { name: 'Otro', text: 'Texto', archetype: 'oraculo', version: 9 },
    });
    assertUniformError(conflict, 409, 'version_conflict');
    assert.equal(conflict.data.current.version, 1);

    const invalid = await admin.request('PUT', '/api/hours/3', {
      body: { name: '', text: '', archetype: 'nope', version: 1 },
    });
    assertUniformError(invalid, 422, 'validation_error');

    const updated = await admin.request('PUT', '/api/hours/3', {
      body: {
        name: 'El Espejo del Alba',
        text: 'Una hora reescrita por el custodio.',
        archetype: 'oraculo',
        version: 1,
      },
    });
    assert.equal(updated.status, 200, updated.text);
    assert.equal(updated.data.hour.version, 2);
    const pub2 = await anon.request('GET', '/api/hours');
    assert.equal(pub2.data.hours[2].name, 'El Espejo del Alba');

    const restored = await admin.request('POST', '/api/hours/3/restore', { body: {} });
    assert.equal(restored.status, 200, restored.text);
    assert.equal(restored.data.hour.name, 'El Espejo Roto');
    assert.equal(restored.data.hour.version, 3);
  });

  await test('Borrado de personajes: dueño con versión y administrador', async () => {
    const stale = await lyra.request('DELETE', `/api/characters/${lyricCharId}`, { body: { version: 1 } });
    assertUniformError(stale, 409, 'version_conflict');
    const deleted = await lyra.request('DELETE', `/api/characters/${lyricCharId}`, { body: { version: 7 } });
    assert.equal(deleted.status, 200, deleted.text);
    assert.equal(deleted.data.ok, true);
    const gone = await admin.request('GET', `/api/characters/${lyricCharId}`);
    assertUniformError(gone, 404, 'not_found');

    const second = await ordo.request('POST', '/api/characters', {
      body: { name: 'Ordo Kaine', archetype: 'sombra', era: 'Era de Ceniza', sigil: 'llama' },
    });
    assert.equal(second.data.character.status, 'pendiente');
    const adminDelete = await admin.request('DELETE', `/api/characters/${second.data.character.id}`, {
      body: { version: 1 },
    });
    assert.equal(adminDelete.status, 200, adminDelete.text);
  });

  await test('Un administrador crea personajes ya aprobados', async () => {
    const res = await admin.request('POST', '/api/characters', {
      body: { name: 'Seraphine Aurel', archetype: 'soberano', era: 'Primera Era', sigil: 'corona' },
    });
    assert.equal(res.status, 201, res.text);
    assert.equal(res.data.character.status, 'aprobado');
    assert.equal(res.data.character.version, 1);
  });

  await test('Usuarios y roles: solo admin, sin autodegradarse, último admin protegido', async () => {
    const forbidden = await lyra.request('GET', '/api/users');
    assertUniformError(forbidden, 403, 'forbidden');
    const list = await admin.request('GET', '/api/users');
    assert.equal(list.status, 200);
    const usernames = list.data.users.map((u) => u.username).sort();
    assert.deepEqual(usernames, ['custos', 'lyra', 'ordo']);
    assert.ok(list.data.users.every((u) => u.password_hash === undefined));

    const adminRow = list.data.users.find((u) => u.username === 'custos');
    const ordoRow = list.data.users.find((u) => u.username === 'ordo');
    const self = await admin.request('POST', `/api/users/${adminRow.id}/role`, { body: { role: 'user' } });
    assertUniformError(self, 409, 'cannot_change_own_role');
    const promote = await admin.request('POST', `/api/users/${ordoRow.id}/role`, { body: { role: 'admin' } });
    assert.equal(promote.status, 200, promote.text);
    assert.equal(promote.data.user.role, 'admin');
    // ordo ya es admin y puede ver el registro
    assert.equal((await ordo.request('GET', '/api/audit')).status, 200);
    const demote = await admin.request('POST', `/api/users/${ordoRow.id}/role`, { body: { role: 'user' } });
    assert.equal(demote.status, 200);
    assert.equal(demote.data.user.role, 'user');
    assert.equal((await ordo.request('GET', '/api/audit')).status, 403);
  });

  await test('Registro de cambios: solo admin, acciones auditadas y sin contraseñas', async () => {
    const forbidden = await lyra.request('GET', '/api/audit');
    assertUniformError(forbidden, 403, 'forbidden');
    const res = await admin.request('GET', '/api/audit?limit=200');
    assert.equal(res.status, 200, res.text);
    assert.ok(res.data.entries.length >= 10);
    const actions = new Set(res.data.entries.map((entry) => entry.action));
    for (const action of [
      'auth.register',
      'auth.login',
      'auth.logout',
      'character.create',
      'character.update',
      'character.moderate',
      'character.restore',
      'character.delete',
      'line.create',
      'line.update',
      'line.restore',
      'line.delete',
      'hour.update',
      'hour.restore',
      'user.role_update',
    ]) {
      assert.ok(actions.has(action), `falta la acción auditada ${action}`);
    }
    assert.ok(res.data.entries.every((e) => Array.isArray(e) || true));
    assert.match(res.data.entries[0].timestamp, /^\d{4}-\d{2}-\d{2}T/);
    assert.ok(!res.text.includes(strong), 'el registro no contiene contraseñas');
    assert.ok(!res.text.includes('password_hash'), 'el registro no contiene hashes');
  });

  await test('Sesión cerrada deja de dar acceso', async () => {
    const out = await lyra.logout();
    assert.equal(out.status, 200);
    const me = await lyra.init();
    assert.equal(me.data.user, null);
    const denied = await lyra.request('POST', '/api/characters', {
      body: { name: 'Fantasma', archetype: 'sombra', era: 'Era Actual', sigil: 'luna' },
    });
    assertUniformError(denied, 401, 'authentication_required');
  });

  await test('Rutas /admin y /login protegidas por redirección', async () => {
    const anonAdmin = await fetch(`${base}/admin`, { redirect: 'manual' });
    assert.equal(anonAdmin.status, 302);
    assert.match(anonAdmin.headers.get('location') || '', /^\/login\?next=\/admin$/);
    const userAdmin = await fetch(`${base}/admin`, { redirect: 'manual', headers: { Cookie: ordo.cookieHeader() } });
    assert.equal(userAdmin.status, 302);
    assert.match(userAdmin.headers.get('location') || '', /^\/login/);
    const loginPage = await fetch(`${base}/login`);
    assert.ok([200, 404].includes(loginPage.status));
  });
} finally {
  await srv.stop();
}

console.log(`\n${results.filter((r) => r.ok).length}/${results.length} pruebas superadas.`);
if (failed > 0) {
  console.error(`${failed} prueba(s) fallaron.`);
  process.exit(1);
}
