// ─────────────────────────────────────────────────────────────
//  HORARIUM · Validación y saneado de datos en el servidor
// ─────────────────────────────────────────────────────────────

import { ARCHETYPES, ERAS, SIGILS } from '../src/data.js';

export const LIMITS = {
  name: 42,
  epithet: 64,
  history: 700,
  legacy: 260,
  lineName: 80,
  lineDescription: 500,
  lineHistory: 1200,
  hourName: 80,
  hourText: 600,
  usernameMin: 3,
  usernameMax: 24,
  passwordMin: 8,
  passwordMaxBytes: 72,
  imageId: 64,
  relationsMax: 20,
  relationLabel: 60,
  maxBodyBytes: 64 * 1024,
};

const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

export function cleanSingleLine(value) {
  return String(value ?? '')
    .replace(CONTROL_CHARS, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function cleanMultiline(value) {
  return String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(CONTROL_CHARS, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function charLength(value) {
  return Array.from(value).length;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function readText(raw, { field, label, min = 0, max, multiline = false }, errors) {
  if (raw === undefined || raw === null) {
    if (min > 0) {
      errors[field] = `${label} es obligatorio.`;
      return '';
    }
    return '';
  }
  if (typeof raw !== 'string') {
    errors[field] = `${label} debe ser texto.`;
    return '';
  }
  const cleaned = multiline ? cleanMultiline(raw) : cleanSingleLine(raw);
  if (charLength(cleaned) < min) {
    errors[field] = min === 1 ? `${label} es obligatorio.` : `${label} debe tener al menos ${min} caracteres.`;
  } else if (charLength(cleaned) > max) {
    errors[field] = `${label} no puede superar los ${max} caracteres.`;
  }
  return cleaned;
}

function readOptionalVersion(raw, { required = false } = {}, errors) {
  if (raw === undefined || raw === null || raw === '') {
    if (required) errors.version = 'Falta la versión del registro.';
    return null;
  }
  const version = Number(raw);
  if (!Number.isInteger(version) || version < 1) {
    errors.version = 'La versión debe ser un número entero positivo.';
    return null;
  }
  return version;
}

export function validateCharacterPayload(rawInput) {
  const raw = isPlainObject(rawInput) ? rawInput : {};
  const errors = {};

  const name = readText(raw.name, { field: 'name', label: 'El nombre', min: 1, max: LIMITS.name }, errors);
  const epithet = readText(raw.epithet, { field: 'epithet', label: 'El epíteto', max: LIMITS.epithet }, errors);
  const history = readText(
    raw.history ?? raw.story,
    { field: 'history', label: 'La historia', max: LIMITS.history, multiline: true },
    errors
  );
  const legacy = readText(raw.legacy, { field: 'legacy', label: 'El legado', max: LIMITS.legacy, multiline: true }, errors);

  const archetype = typeof raw.archetype === 'string' ? raw.archetype : '';
  if (!ARCHETYPES[archetype]) errors.archetype = 'El arquetipo no es válido.';

  const era = typeof raw.era === 'string' ? raw.era : '';
  if (!ERAS.includes(era)) errors.era = 'La era no es válida.';

  const sigil = typeof raw.sigil === 'string' ? raw.sigil : '';
  if (!SIGILS[sigil]) errors.sigil = 'El sello no es válido.';

  let hour = null;
  if (raw.hour !== undefined && raw.hour !== null && raw.hour !== '') {
    const parsedHour = Number(raw.hour);
    if (!Number.isInteger(parsedHour) || parsedHour < 1 || parsedHour > 12) {
      errors.hour = 'La hora debe ser un número entero entre 1 y 12.';
    } else {
      hour = parsedHour;
    }
  }

  let lineId = null;
  if (raw.line_id !== undefined && raw.line_id !== null && raw.line_id !== '') {
    if (typeof raw.line_id !== 'string' || raw.line_id.length > 64) {
      errors.line_id = 'La raíz indicada no es válida.';
    } else {
      lineId = raw.line_id;
    }
  }

  let imageId = null;
  if (raw.image_id !== undefined && raw.image_id !== null && raw.image_id !== '') {
    if (
      typeof raw.image_id !== 'string' ||
      raw.image_id.length > LIMITS.imageId ||
      !/^[A-Za-z0-9._-]+$/.test(raw.image_id)
    ) {
      errors.image_id = 'El identificador de imagen local no es válido.';
    } else {
      imageId = raw.image_id;
    }
  }

  const relations = [];
  if (raw.relations !== undefined && raw.relations !== null) {
    if (!Array.isArray(raw.relations)) {
      errors.relations = 'Las relaciones deben enviarse como una lista.';
    } else if (raw.relations.length > LIMITS.relationsMax) {
      errors.relations = `No se pueden guardar más de ${LIMITS.relationsMax} relaciones por expediente.`;
    } else {
      const seen = new Set();
      for (const item of raw.relations) {
        if (!isPlainObject(item)) {
          errors.relations = 'Cada relación debe tener personaje y etiqueta.';
          break;
        }
        const relatedId = typeof item.character_id === 'string' ? item.character_id.trim() : '';
        if (!relatedId || relatedId.length > 64) {
          errors.relations = 'Cada relación debe indicar un personaje válido.';
          break;
        }
        if (seen.has(relatedId)) continue;
        seen.add(relatedId);
        const label = cleanSingleLine(item.label ?? '').slice(0, LIMITS.relationLabel);
        relations.push({ character_id: relatedId, label });
      }
    }
  }

  const version = readOptionalVersion(raw.version, { required: false }, errors);

  return {
    ok: Object.keys(errors).length === 0,
    errors,
    value: {
      name,
      epithet,
      archetype,
      era,
      sigil,
      history,
      legacy,
      hour,
      line_id: lineId,
      image_id: imageId,
      relations,
      version,
    },
  };
}

export function validateLinePayload(rawInput) {
  const raw = isPlainObject(rawInput) ? rawInput : {};
  const errors = {};

  const rawName = readText(raw.name, { field: 'name', label: 'El nombre de la raíz', min: 1, max: LIMITS.lineName - 6 }, errors);
  let name = rawName;
  if (rawName) {
    const alreadyPrefixed = /^l[ií]nea\s+/i.test(rawName);
    name = alreadyPrefixed ? rawName.replace(/^l[ií]nea\s+/i, 'Línea ') : `Línea ${rawName}`;
    if (charLength(name) > LIMITS.lineName) {
      errors.name = `El nombre completo de la línea no puede superar los ${LIMITS.lineName} caracteres.`;
    }
  }

  const description = readText(
    raw.description,
    { field: 'description', label: 'La descripción', max: LIMITS.lineDescription, multiline: true },
    errors
  );
  const history = readText(
    raw.history,
    { field: 'history', label: 'La historia de la línea', max: LIMITS.lineHistory, multiline: true },
    errors
  );

  let status = null;
  if (raw.status !== undefined && raw.status !== null && raw.status !== '') {
    if (!['pendiente', 'aprobado', 'rechazado'].includes(raw.status)) {
      errors.status = 'El estado indicado no es válido.';
    } else {
      status = raw.status;
    }
  }

  const version = readOptionalVersion(raw.version, { required: false }, errors);

  return {
    ok: Object.keys(errors).length === 0,
    errors,
    value: { name, description, history, status, version },
  };
}

export function validateHourPayload(rawInput) {
  const raw = isPlainObject(rawInput) ? rawInput : {};
  const errors = {};
  const name = readText(raw.name, { field: 'name', label: 'El nombre de la hora', min: 1, max: LIMITS.hourName }, errors);
  const text = readText(raw.text, { field: 'text', label: 'El texto de la hora', min: 1, max: LIMITS.hourText, multiline: true }, errors);
  const archetype = typeof raw.archetype === 'string' ? raw.archetype : '';
  if (!ARCHETYPES[archetype]) errors.archetype = 'El arquetipo no es válido.';
  const version = readOptionalVersion(raw.version, { required: true }, errors);
  return { ok: Object.keys(errors).length === 0, errors, value: { name, text, archetype, version } };
}

export function validateRegisterPayload(rawInput) {
  const raw = isPlainObject(rawInput) ? rawInput : {};
  const errors = {};
  const username = typeof raw.username === 'string' ? raw.username.trim() : '';
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{2,23}$/.test(username)) {
    errors.username = 'El usuario debe tener entre 3 y 24 caracteres (letras, números, punto, guion o guion bajo).';
  }
  const password = typeof raw.password === 'string' ? raw.password : '';
  if (password.length < LIMITS.passwordMin) {
    errors.password = `La contraseña debe tener al menos ${LIMITS.passwordMin} caracteres.`;
  } else if (Buffer.byteLength(password, 'utf8') > LIMITS.passwordMaxBytes) {
    errors.password = 'La contraseña es demasiado larga (máximo 72 bytes).';
  }
  return { ok: Object.keys(errors).length === 0, errors, value: { username, password } };
}

export function validateLoginPayload(rawInput) {
  const raw = isPlainObject(rawInput) ? rawInput : {};
  const username = typeof raw.username === 'string' ? raw.username.trim().slice(0, 64) : '';
  const password = typeof raw.password === 'string' ? raw.password.slice(0, 200) : '';
  if (!username || !password) return { ok: false, errors: { form: 'Introduce tu usuario y tu contraseña.' }, value: { username, password } };
  return { ok: true, errors: {}, value: { username, password } };
}

export function validateRolePayload(rawInput) {
  const raw = isPlainObject(rawInput) ? rawInput : {};
  if (!['admin', 'user'].includes(raw.role)) {
    return { ok: false, errors: { role: 'El rol debe ser admin o user.' }, value: { role: null } };
  }
  return { ok: true, errors: {}, value: { role: raw.role } };
}
