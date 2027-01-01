// ─────────────────────────────────────────────────────────────
//  HORARIUM · Contenido estático del códice
//  Carga y normaliza los JSON publicados junto al sitio.
// ─────────────────────────────────────────────────────────────

import { ARCHETYPES, CHARACTER_STATUS, ERAS, SIGILS, HOURS, ROMANS } from './data.js';

const cleanString = (value, maxLength = Infinity) => {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, maxLength);
};

const cleanMultiline = (value, maxLength = Infinity) => {
  if (typeof value !== 'string') return '';
  return value
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, maxLength);
};

function isSafePortrait(value) {
  if (typeof value !== 'string') return false;
  const candidate = value.trim();
  if (!candidate) return false;
  if (/^(?:https?:|data:|blob:|javascript:)/i.test(candidate)) return false;
  if (candidate.includes('..')) return false;
  if (candidate.startsWith('/') || candidate.startsWith('\\') || candidate.includes('\\')) return false;
  return true;
}

function fallbackHours(fallback = HOURS) {
  const source = Array.isArray(fallback) ? fallback : HOURS;
  return source.map((hour, index) => {
    const n = index + 1;
    return {
      n,
      name: cleanString(hour?.name) || `Hora ${ROMANS[index] || n}`,
      text: cleanString(hour?.text),
      archetype: ARCHETYPES[hour?.archetype] ? hour.archetype : 'soberano',
      roman: ROMANS[n - 1] || String(n),
    };
  });
}

function normalizeHours(hours, fallback = HOURS) {
  if (!Array.isArray(hours) || hours.length !== 12) return fallbackHours(fallback);

  const seen = new Set();
  const valid = hours.every((hour) => {
    if (!hour || typeof hour !== 'object') return false;
    const n = Number(hour.n);
    if (!Number.isInteger(n) || n < 1 || n > 12 || seen.has(n)) return false;
    seen.add(n);
    return true;
  });
  if (!valid || seen.size !== 12) return fallbackHours(fallback);

  return hours
    .map((hour) => {
      const n = Number(hour.n);
      return {
        n,
        name: cleanString(hour.name) || `Hora ${ROMANS[n - 1] || n}`,
        text: cleanString(hour.text),
        archetype: ARCHETYPES[hour.archetype] ? hour.archetype : 'soberano',
        roman: ROMANS[n - 1] || String(n),
      };
    })
    .sort((a, b) => a.n - b.n);
}

function normalizeLines(lines) {
  if (!Array.isArray(lines)) return [];
  return lines
    .filter((line) => line && typeof line === 'object' && typeof line.id === 'string' && line.id.trim() && typeof line.name === 'string' && line.name.trim())
    .map((line) => ({
      id: line.id.trim(),
      name: cleanString(line.name),
      description: cleanMultiline(line.description, 1200),
      history: cleanMultiline(line.history, 4000),
    }));
}

function normalizeStatus(value) {
  if (typeof value !== 'string') return 'vivo';
  const normalized = value.trim().toLowerCase();
  if (Object.hasOwn(CHARACTER_STATUS, normalized)) return normalized;
  const aliases = {
    fallecido: 'muerto',
    fallecida: 'muerto',
    dead: 'muerto',
    alive: 'vivo',
    unknown: 'desconocido',
    desconocida: 'desconocido',
  };
  return aliases[normalized] || 'vivo';
}

function normalizeEra(value, fallback = 'Era Actual') {
  if (typeof value !== 'string') return fallback;
  const candidate = value.trim();
  if (ERAS.includes(candidate)) return candidate;
  const slug = candidate
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, '-');
  const match = ERAS.find((era) => {
    const eraSlug = era
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, '-');
    return eraSlug === slug;
  });
  return match || fallback;
}

function firstText(source, keys) {
  if (!source || typeof source !== 'object') return '';
  for (const key of keys) {
    if (typeof source[key] === 'string' && source[key].trim()) return source[key];
  }
  return '';
}

function normalizeVariants(variants) {
  if (!Array.isArray(variants)) return [];
  return variants
    .map((variant) => {
      if (!variant || typeof variant !== 'object') return null;
      const etiqueta = cleanString(
        firstText(variant, ['etiqueta', 'label', 'nombre', 'name']),
        120
      );
      if (!etiqueta) return null;
      const historia = cleanMultiline(
        firstText(variant, ['historia', 'history', 'story']),
        2000
      );
      return {
        etiqueta,
        era: normalizeEra(variant.era ?? variant.era_label, 'Por definir'),
        estado: normalizeStatus(variant.estado ?? variant.status),
        historia,
      };
    })
    .filter(Boolean);
}

function normalizeCharacters(characters, lineMap) {
  if (!Array.isArray(characters)) return [];

  const source = characters.filter(
    (character) =>
      character &&
      typeof character === 'object' &&
      typeof character.id === 'string' &&
      character.id.trim() &&
      typeof character.name === 'string' &&
      character.name.trim()
  );

  const nameById = new Map(source.map((character) => [character.id.trim(), cleanString(character.name)]));

  return source.map((character) => {
    const id = character.id.trim();
    const lineId = typeof character.line_id === 'string' && character.line_id.trim() ? character.line_id.trim() : null;
    const hourValue = Number(character.hour);
    const hour = Number.isInteger(hourValue) && hourValue >= 1 && hourValue <= 12 ? hourValue : null;
    const relations = Array.isArray(character.relations)
      ? character.relations
          .filter((relation) => {
            if (!relation || typeof relation !== 'object') return false;
            if (typeof relation.character_id !== 'string') return false;
            return nameById.has(relation.character_id.trim());
          })
          .map((relation) => {
            const relatedId = relation.character_id.trim();
            return {
              character_id: relatedId,
              label: cleanString(relation.label, 120),
              related_name: nameById.get(relatedId) || null,
            };
          })
      : [];

    return {
      id,
      slug: cleanString(character.slug),
      name: cleanString(character.name),
      epithet: cleanString(character.epithet, 120),
      archetype: ARCHETYPES[character.archetype] ? character.archetype : 'soberano',
      era: normalizeEra(character.era, 'Era Actual'),
      sigil: SIGILS[character.sigil] ? character.sigil : 'sol',
      history: cleanMultiline(firstText(character, ['history', 'historia', 'story']), 4000),
      legacy: cleanMultiline(firstText(character, ['legacy', 'legado']), 600),
      estado: normalizeStatus(character.estado ?? character.status),
      variantes: normalizeVariants(character.variantes ?? character.variants),
      rasgo: cleanString(firstText(character, ['rasgo', 'trait']), 160),
      poder: cleanString(firstText(character, ['poder', 'power']), 200),
      hour,
      line_id: lineId,
      line_name: lineId ? lineMap.get(lineId) || null : null,
      portrait: isSafePortrait(character.portrait) ? character.portrait.trim() : null,
      relations,
    };
  });
}

export function normalizeCharacterList(characters, lines = []) {
  const normalizedLines = normalizeLines(lines);
  const lineMap = new Map(normalizedLines.map((line) => [line.id, line.name]));
  return normalizeCharacters(characters, lineMap);
}

export function characterCardDefaults(character) {
  return {
    name: character.name || '',
    epithet: character.epithet || '',
    archetype: ARCHETYPES[character.archetype] ? character.archetype : 'soberano',
    era: ERAS.includes(character.era) ? character.era : 'Era Actual',
    sigil: SIGILS[character.sigil] ? character.sigil : 'sol',
    hour: typeof character.hour === 'number' && character.hour >= 1 && character.hour <= 12 ? character.hour : null,
    estado: normalizeStatus(character.estado ?? character.status),
    variantes: normalizeVariants(character.variantes ?? character.variants),
    rasgo: cleanString(firstText(character, ['rasgo', 'trait']), 160),
    poder: cleanString(firstText(character, ['poder', 'power']), 200),
    line_name: typeof character.line_id === 'string' && character.line_id.trim() ? character.line_id.trim() : null,
    portrait: isSafePortrait(character.portrait) ? character.portrait.trim() : null,
    relations: [],
  };
}

export function warningsIfMissingData(data) {
  const warnings = [];
  if (!data || !Array.isArray(data.characters) || data.characters.length === 0) {
    warnings.push('No hay personajes cargados: el sitio mostrará el estado vacío diseñado.');
  }
  if (!data || !Array.isArray(data.lines) || data.lines.length === 0) {
    warnings.push('No hay líneas de Raíces cargadas: algunos expedientes pueden mostrar "Sin línea".');
  }
  if (!data || !Array.isArray(data.hours) || data.hours.length === 0) {
    warnings.push('No hay horas cargadas: la rueda y el reloj no tendrán datos.');
  }
  return warnings;
}

export function normalizeCodexData({ characters, lines, hours } = {}, { base = '/', fallbackHours: fallback = HOURS } = {}) {
  const normalizedLines = normalizeLines(lines);
  const lineMap = new Map(normalizedLines.map((line) => [line.id, line.name]));
  return {
    characters: normalizeCharacters(characters, lineMap),
    lines: normalizedLines,
    hours: normalizeHours(hours, fallback),
  };
}

export function portraitUrl(portrait, base) {
  if (!isSafePortrait(portrait)) return null;
  const defaultBase = (import.meta.env && import.meta.env.BASE_URL) || '/';
  const prefix = String(base || defaultBase);
  const safeBase = prefix.endsWith('/') ? prefix : `${prefix}/`;
  const encoded = portrait
    .trim()
    .split('/')
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  if (!encoded) return null;
  return `${safeBase}${encoded}`;
}

function resolveUrl(path, base) {
  const prefix = String(base || '/');
  const safeBase = prefix.endsWith('/') ? prefix : `${prefix}/`;
  const origin = (typeof location !== 'undefined' && location && location.href) || 'http://localhost/';
  try {
    return new URL(path, new URL(safeBase, origin)).href;
  } catch {
    return `${safeBase}${path.replace(/^\/+/, '')}`;
  }
}

export function createCodexLoader({ base, fetchImpl } = {}) {
  const defaultBase = (import.meta.env && import.meta.env.BASE_URL) || '/';
  const resolvedBase = base || defaultBase;
  const fetcher = fetchImpl || globalThis.fetch;

  async function readJson(path) {
    if (typeof fetcher !== 'function') throw new Error('fetch no está disponible');
    const response = await fetcher(resolveUrl(path, resolvedBase), { cache: 'no-store' });
    if (!response || !response.ok) {
      throw new Error(`${path}: respuesta ${response ? response.status : 'sin estado'}`);
    }
    return response.json();
  }

  function extractItems(payload) {
    if (Array.isArray(payload)) return payload;
    if (payload && Array.isArray(payload.items)) return payload.items;
    return [];
  }

  async function load() {
    const [charactersRes, linesRes, hoursRes, metaRes] = await Promise.allSettled([
      readJson('data/characters.json'),
      readJson('data/lines.json'),
      readJson('data/hours.json'),
      readJson('data/meta.json'),
    ]);

    const warnings = [];
    const pick = (result, label, fallbackValue) => {
      if (result.status === 'fulfilled') return result.value;
      warnings.push(`${label}: ${result.reason?.message || 'no se pudo cargar'}`);
      return fallbackValue;
    };

    const charactersPayload = pick(charactersRes, 'characters.json', null);
    const linesPayload = pick(linesRes, 'lines.json', null);
    const hoursPayload = pick(hoursRes, 'hours.json', null);
    const metaPayload = pick(metaRes, 'meta.json', null);

    const normalized = normalizeCodexData(
      {
        characters: extractItems(charactersPayload),
        lines: extractItems(linesPayload),
        hours: extractItems(hoursPayload),
      },
      { base: resolvedBase }
    );

    return {
      ...normalized,
      meta: metaPayload && typeof metaPayload === 'object' && !Array.isArray(metaPayload) ? metaPayload : null,
      warnings,
    };
  }

  return { load };
}

export function loadCodex(options = {}) {
  return createCodexLoader(options).load();
}
