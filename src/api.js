// ─────────────────────────────────────────────────────────────
//  HORARIUM · Cliente de la API (cookies + CSRF)
// ─────────────────────────────────────────────────────────────

export class ApiError extends Error {
  constructor(status, code, message, data = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.data = data;
    this.fields = data.fields || null;
    this.current = data.current || null;
  }
}

let csrfToken = null;

function readCookie(name) {
  const prefix = `${name}=`;
  for (const part of document.cookie.split(';')) {
    const item = part.trim();
    if (item.startsWith(prefix)) {
      try {
        return decodeURIComponent(item.slice(prefix.length));
      } catch {
        return item.slice(prefix.length);
      }
    }
  }
  return '';
}

function currentCsrf() {
  return csrfToken || readCookie('horarium_csrf') || null;
}

export function resetCsrf() {
  csrfToken = null;
}

export function getCsrfToken() {
  return currentCsrf();
}

async function rawRequest(method, path, { body, headers = {} } = {}) {
  const finalHeaders = { Accept: 'application/json', ...headers };
  const unsafe = !['GET', 'HEAD'].includes(method);

  if (unsafe) {
    let token = currentCsrf();
    if (!token) {
      // Obtiene la cookie CSRF inicial antes de la primera escritura.
      await rawRequest('GET', '/api/auth/me');
      token = currentCsrf();
    }
    if (token) finalHeaders['X-CSRF-Token'] = token;
  }

  let payload;
  if (body !== undefined) {
    finalHeaders['Content-Type'] = 'application/json';
    payload = typeof body === 'string' ? body : JSON.stringify(body);
  }

  let res;
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: finalHeaders,
      body: payload,
      cache: 'no-store',
    });
  } catch {
    throw new ApiError(0, 'network_error', 'No se pudo conectar con el servidor. Comprueba tu conexión e inténtalo de nuevo.');
  }

  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (data && typeof data.csrfToken === 'string') csrfToken = data.csrfToken;

  if (!res.ok) {
    if (res.status === 403 && data?.error === 'csrf_invalid') csrfToken = readCookie('horarium_csrf') || null;
    throw new ApiError(
      res.status,
      data?.error || 'http_error',
      data?.message || 'Ha ocurrido un error inesperado. Inténtalo de nuevo.',
      data || {}
    );
  }
  return data;
}

function request(method, path, options) {
  return rawRequest(method, path, options);
}

function query(params = {}) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') search.set(key, String(value));
  }
  const qs = search.toString();
  return qs ? `?${qs}` : '';
}

export const api = {
  me: () => request('GET', '/api/auth/me'),
  login: (username, password) => request('POST', '/api/auth/login', { body: { username, password } }),
  register: (username, password) => request('POST', '/api/auth/register', { body: { username, password } }),
  async logout() {
    const result = await request('POST', '/api/auth/logout', { body: {} });
    resetCsrf();
    return result;
  },

  getCharacters: (params) => request('GET', `/api/characters${query(params)}`),
  getCharacter: (id) => request('GET', `/api/characters/${encodeURIComponent(id)}`),
  createCharacter: (data) => request('POST', '/api/characters', { body: data }),
  updateCharacter: (id, data) => request('PUT', `/api/characters/${encodeURIComponent(id)}`, { body: data }),
  deleteCharacter: (id, version) =>
    request('DELETE', `/api/characters/${encodeURIComponent(id)}`, { body: { version } }),
  moderateCharacter: (id, status, version) =>
    request('POST', `/api/characters/${encodeURIComponent(id)}/moderate`, { body: { status, version } }),
  restoreCharacter: (id) => request('POST', `/api/characters/${encodeURIComponent(id)}/restore`, { body: {} }),

  getLines: (params) => request('GET', `/api/lines${query(params)}`),
  createLine: (data) => request('POST', '/api/lines', { body: data }),
  updateLine: (id, data) => request('PUT', `/api/lines/${encodeURIComponent(id)}`, { body: data }),
  deleteLine: (id, version) => request('DELETE', `/api/lines/${encodeURIComponent(id)}`, { body: { version } }),
  restoreLine: (id) => request('POST', `/api/lines/${encodeURIComponent(id)}/restore`, { body: {} }),

  getHours: () => request('GET', '/api/hours'),
  updateHour: (n, data) => request('PUT', `/api/hours/${n}`, { body: data }),
  restoreHour: (n) => request('POST', `/api/hours/${n}/restore`, { body: {} }),

  getAudit: (params) => request('GET', `/api/audit${query(params)}`),
  getUsers: () => request('GET', '/api/users'),
  updateUserRole: (id, role) => request('POST', `/api/users/${encodeURIComponent(id)}/role`, { body: { role } }),
};
