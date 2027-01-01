// ─────────────────────────────────────────────────────────────
//  HORARIUM · Validador de JSON estáticos públicos
//  Uso: node scripts/validate-data.mjs
//  Sin dependencias externas. Sale con código 1 si hay errores.
// ─────────────────────────────────────────────────────────────

import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = path.join(PUBLIC_DIR, 'data');

const ARCHETYPES = new Set(['soberano', 'errante', 'oraculo', 'sombra']);
const ERAS = new Set([
  'Primera Era',
  'Era de Bronce',
  'Era de Ceniza',
  'Era Actual',
  'Fuera del Tiempo',
  'Por definir',
]);
const SIGILS = new Set(['sol', 'luna', 'corona', 'espada', 'ojo', 'llama']);
const STATUSES = new Set(['vivo', 'muerto', 'desconocido']);

const LIMITS = {
  name: 42,
  epithet: 64,
  history: 700,
  legacy: 260,
  lineName: 80,
  lineDescription: 500,
  lineHistory: 1200,
  hourName: 80,
  hourText: 600,
  relationLabel: 60,
  relationsMax: 20,
  rasgo: 160,
  poder: 200,
  variantLabel: 120,
  variantHistory: 2000,
  variantsMax: 20,
};

const FORBIDDEN_KEYS = new Set([
  'owner_id',
  'owner_name',
  'status',
  'version',
  'created_at',
  'updated_at',
  'can_restore',
  'image_id',
  'password_hash',
  'role',
  'csrf_token',
  'session',
  'ip',
  'user_agent',
  'audit',
  'username',
  'email',
]);

const CHARACTER_KEYS = new Set([
  'id',
  'slug',
  'name',
  'epithet',
  'archetype',
  'era',
  'sigil',
  'history',
  'legacy',
  'hour',
  'line_id',
  'portrait',
  'relations',
  'estado',
  'variantes',
  'rasgo',
  'poder',
]);
const LINE_KEYS = new Set(['id', 'name', 'description', 'history']);
const HOUR_KEYS = new Set(['n', 'name', 'text', 'archetype']);
const RELATION_KEYS = new Set(['character_id', 'label']);
const VARIANT_KEYS = new Set(['etiqueta', 'era', 'estado', 'historia']);
const META_KEYS = new Set([
  'format',
  'schema_version',
  'generated_at',
  'counts',
  'files',
]);

const errors = [];

function report(message) {
  errors.push(message);
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function charLength(value) {
  return Array.from(value).length;
}

function readJson(fileName) {
  const filePath = path.join(DATA_DIR, fileName);
  if (!existsSync(filePath)) {
    report(`${fileName}: no existe (${filePath}).`);
    return null;
  }
  try {
    if (!statSync(filePath).isFile()) {
      report(`${fileName}: no es un archivo.`);
      return null;
    }
    const raw = readFileSync(filePath, 'utf8');
    return JSON.parse(raw);
  } catch (error) {
    report(`${fileName}: JSON inválido (${error?.message || error}).`);
    return null;
  }
}

function scanForbidden(value, location, isRoot = false) {
  if (Array.isArray(value)) {
    value.forEach((entry, index) => {
      scanForbidden(entry, `${location}[${index}]`);
    });
    return;
  }
  if (!isPlainObject(value)) return;

  for (const [key, nested] of Object.entries(value)) {
    const normalized = key.toLowerCase();
    // La clave raíz `version` forma parte del sobre del formato estático.
    const isAllowedRootVersion = isRoot && key === 'version';
    if (FORBIDDEN_KEYS.has(normalized) && !isAllowedRootVersion) {
      report(`${location}: clave prohibida «${key}».`);
    }
    scanForbidden(nested, `${location}.${key}`);
  }
}

function checkKeys(obj, allowed, location) {
  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_KEYS.has(key.toLowerCase())) continue;
    if (!allowed.has(key)) {
      report(`${location}: clave no permitida «${key}».`);
    }
  }
}

function validateString(obj, key, min, max, location) {
  const value = obj[key];
  if (typeof value !== 'string') {
    report(`${location}.${key}: debe ser texto.`);
    return null;
  }
  const length = charLength(value);
  if (length < min || length > max) {
    const range = min > 0 ? `${min}-${max}` : `0-${max}`;
    report(`${location}.${key}: longitud ${length}, se esperaba ${range} caracteres.`);
  }
  return value;
}

function validateEnvelope(doc, fileName, expectedFormat, expectedKeys) {
  if (!isPlainObject(doc)) {
    report(`${fileName}: la raíz debe ser un objeto JSON.`);
    return false;
  }
  if (doc.format !== expectedFormat) {
    report(`${fileName}: format debe ser «${expectedFormat}» (recibido ${JSON.stringify(doc.format)}).`);
  }
  if (doc.version !== 1) {
    report(`${fileName}: version debe ser 1 (recibido ${JSON.stringify(doc.version)}).`);
  }
  checkKeys(doc, expectedKeys, fileName);
  if (!Array.isArray(doc.items)) {
    report(`${fileName}: items debe ser un array.`);
    return false;
  }
  return true;
}

function validatePortrait(value, location) {
  if (value === null) return;
  if (typeof value !== 'string' || value.length === 0) {
    report(`${location}: portrait debe ser null o una ruta relativa no vacía.`);
    return;
  }
  if (
    value.startsWith('/') ||
    value.includes('\\') ||
    value.includes('..') ||
    value.includes('\0') ||
    value.includes('?') ||
    value.includes('#') ||
    /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(value) ||
    value.startsWith('//')
  ) {
    report(`${location}: portrait no es una ruta relativa segura («${value}»).`);
    return;
  }

  const resolved = path.resolve(PUBLIC_DIR, value);
  if (!resolved.startsWith(`${PUBLIC_DIR}${path.sep}`)) {
    report(`${location}: portrait escapa del directorio public/ («${value}»).`);
    return;
  }
  if (!existsSync(resolved)) {
    report(`${location}: portrait no existe en public/ («${value}»).`);
    return;
  }
  try {
    if (!statSync(resolved).isFile()) {
      report(`${location}: portrait no es un archivo («${value}»).`);
    }
  } catch (error) {
    report(`${location}: no se pudo comprobar portrait («${value}»): ${error?.message || error}.`);
  }
}

function main() {
  const docs = {
    characters: readJson('characters.json'),
    lines: readJson('lines.json'),
    hours: readJson('hours.json'),
    meta: readJson('meta.json'),
  };

  for (const [name, doc] of Object.entries(docs)) {
    if (doc !== null) scanForbidden(doc, name, true);
  }

  // ── Líneas ────────────────────────────────────────────────
  const lineIds = new Set();
  let linesItems = null;
  if (
    docs.lines !== null &&
    validateEnvelope(
      docs.lines,
      'lines.json',
      'horarium.static.lines',
      new Set(['format', 'version', 'items'])
    )
  ) {
    linesItems = docs.lines.items;
    const seenIds = new Set();
    linesItems.forEach((item, index) => {
      const location = `lines.items[${index}]`;
      if (!isPlainObject(item)) {
        report(`${location}: debe ser un objeto.`);
        return;
      }
      checkKeys(item, LINE_KEYS, location);
      const id = validateString(item, 'id', 1, Number.MAX_SAFE_INTEGER, location);
      if (id !== null) {
        if (id.length === 0) report(`${location}.id: no puede estar vacío.`);
        if (seenIds.has(id)) report(`${location}.id: id duplicado «${id}».`);
        seenIds.add(id);
        lineIds.add(id);
      }
      validateString(item, 'name', 1, LIMITS.lineName, location);
      validateString(item, 'description', 0, LIMITS.lineDescription, location);
      validateString(item, 'history', 0, LIMITS.lineHistory, location);
    });
  }

  // ── Horas ─────────────────────────────────────────────────
  let hoursItems = null;
  if (
    docs.hours !== null &&
    validateEnvelope(
      docs.hours,
      'hours.json',
      'horarium.static.hours',
      new Set(['format', 'version', 'items'])
    )
  ) {
    hoursItems = docs.hours.items;
    if (hoursItems.length !== 12) {
      report(`hours.json: items debe contener exactamente 12 horas (recibidas ${hoursItems.length}).`);
    }
    hoursItems.forEach((item, index) => {
      const location = `hours.items[${index}]`;
      if (!isPlainObject(item)) {
        report(`${location}: debe ser un objeto.`);
        return;
      }
      checkKeys(item, HOUR_KEYS, location);
      if (!Number.isInteger(item.n) || item.n < 1 || item.n > 12) {
        report(`${location}.n: debe ser un entero entre 1 y 12 (recibido ${JSON.stringify(item.n)}).`);
      } else if (item.n !== index + 1) {
        report(`${location}.n: las horas deben estar ordenadas de 1 a 12 (recibido ${item.n} en posición ${index + 1}).`);
      }
      validateString(item, 'name', 1, LIMITS.hourName, location);
      validateString(item, 'text', 1, LIMITS.hourText, location);
      if (!ARCHETYPES.has(item.archetype)) {
        report(`${location}.archetype: arquetipo no válido (${JSON.stringify(item.archetype)}).`);
      }
    });
  }

  // ── Personajes ────────────────────────────────────────────
  let charactersItems = null;
  if (
    docs.characters !== null &&
    validateEnvelope(
      docs.characters,
      'characters.json',
      'horarium.static.characters',
      new Set(['format', 'version', 'items'])
    )
  ) {
    charactersItems = docs.characters.items;
    const characterIds = new Set();
    const seenSlugs = new Set();
    const pendingLineRefs = [];
    const pendingRelationRefs = [];

    charactersItems.forEach((item, index) => {
      const location = `characters.items[${index}]`;
      if (!isPlainObject(item)) {
        report(`${location}: debe ser un objeto.`);
        return;
      }
      checkKeys(item, CHARACTER_KEYS, location);

      const id = validateString(item, 'id', 1, Number.MAX_SAFE_INTEGER, location);
      if (id !== null) {
        if (id.length === 0) report(`${location}.id: no puede estar vacío.`);
        if (characterIds.has(id)) report(`${location}.id: id duplicado «${id}».`);
        characterIds.add(id);
      }

      const slug = validateString(item, 'slug', 1, Number.MAX_SAFE_INTEGER, location);
      if (slug !== null) {
        if (slug.length === 0) report(`${location}.slug: no puede estar vacío.`);
        if (seenSlugs.has(slug)) report(`${location}.slug: slug duplicado «${slug}».`);
        seenSlugs.add(slug);
      }

      validateString(item, 'name', 1, LIMITS.name, location);
      validateString(item, 'epithet', 0, LIMITS.epithet, location);

      if (!ARCHETYPES.has(item.archetype)) {
        report(`${location}.archetype: arquetipo no válido (${JSON.stringify(item.archetype)}).`);
      }
      if (!ERAS.has(item.era)) {
        report(`${location}.era: era no válida (${JSON.stringify(item.era)}).`);
      }
      if (!SIGILS.has(item.sigil)) {
        report(`${location}.sigil: sello no válido (${JSON.stringify(item.sigil)}).`);
      }

      validateString(item, 'history', 0, LIMITS.history, location);
      validateString(item, 'legacy', 0, LIMITS.legacy, location);

      if (item.estado !== undefined && !STATUSES.has(item.estado)) {
        report(`${location}.estado: estado no válido (${JSON.stringify(item.estado)}).`);
      }
      if (item.rasgo !== undefined) {
        validateString(item, 'rasgo', 0, LIMITS.rasgo, location);
      }
      if (item.poder !== undefined) {
        validateString(item, 'poder', 0, LIMITS.poder, location);
      }
      if (item.variantes !== undefined) {
        if (!Array.isArray(item.variantes)) {
          report(`${location}.variantes: debe ser un array.`);
        } else {
          if (item.variantes.length > LIMITS.variantsMax) {
            report(`${location}.variantes: máximo ${LIMITS.variantsMax} variantes (recibidas ${item.variantes.length}).`);
          }
          item.variantes.forEach((variant, variantIndex) => {
            const variantLocation = `${location}.variantes[${variantIndex}]`;
            if (!isPlainObject(variant)) {
              report(`${variantLocation}: debe ser un objeto.`);
              return;
            }
            checkKeys(variant, VARIANT_KEYS, variantLocation);
            validateString(variant, 'etiqueta', 1, LIMITS.variantLabel, variantLocation);
            if (!ERAS.has(variant.era)) {
              report(`${variantLocation}.era: era no válida (${JSON.stringify(variant.era)}).`);
            }
            if (!STATUSES.has(variant.estado)) {
              report(`${variantLocation}.estado: estado no válido (${JSON.stringify(variant.estado)}).`);
            }
            validateString(variant, 'historia', 0, LIMITS.variantHistory, variantLocation);
          });
        }
      }

      if (item.hour !== null) {
        if (!Number.isInteger(item.hour) || item.hour < 1 || item.hour > 12) {
          report(`${location}.hour: debe ser null o un entero entre 1 y 12 (recibido ${JSON.stringify(item.hour)}).`);
        }
      }

      if (item.line_id !== null) {
        if (typeof item.line_id !== 'string' || item.line_id.length === 0) {
          report(`${location}.line_id: debe ser null o un id de línea no vacío.`);
        } else {
          pendingLineRefs.push({ location, lineId: item.line_id });
        }
      }

      validatePortrait(item.portrait, location);

      if (!Array.isArray(item.relations)) {
        report(`${location}.relations: debe ser un array.`);
      } else {
        if (item.relations.length > LIMITS.relationsMax) {
          report(`${location}.relations: máximo ${LIMITS.relationsMax} relaciones (recibidas ${item.relations.length}).`);
        }
        const seenTargets = new Set();
        item.relations.forEach((relation, relationIndex) => {
          const relationLocation = `${location}.relations[${relationIndex}]`;
          if (!isPlainObject(relation)) {
            report(`${relationLocation}: debe ser un objeto.`);
            return;
          }
          checkKeys(relation, RELATION_KEYS, relationLocation);
          if (typeof relation.character_id !== 'string' || relation.character_id.length === 0) {
            report(`${relationLocation}.character_id: debe ser un id no vacío.`);
          } else {
            if (relation.character_id === id) {
              report(`${relationLocation}.character_id: no se permite autorreferencia («${relation.character_id}»).`);
            }
            if (seenTargets.has(relation.character_id)) {
              report(`${relationLocation}.character_id: relación duplicada hacia «${relation.character_id}».`);
            }
            seenTargets.add(relation.character_id);
            pendingRelationRefs.push({
              location: relationLocation,
              sourceId: id,
              targetId: relation.character_id,
            });
          }
          validateString(relation, 'label', 0, LIMITS.relationLabel, relationLocation);
        });
      }
    });

    if (linesItems !== null) {
      for (const ref of pendingLineRefs) {
        if (!lineIds.has(ref.lineId)) {
          report(`${ref.location}.line_id: referencia a línea inexistente o no pública «${ref.lineId}».`);
        }
      }
    }
    for (const ref of pendingRelationRefs) {
      if (!characterIds.has(ref.targetId)) {
        report(`${ref.location}.character_id: referencia a personaje inexistente o no público «${ref.targetId}».`);
      }
    }
  }

  // ── Meta ──────────────────────────────────────────────────
  if (docs.meta !== null) {
    const meta = docs.meta;
    if (!isPlainObject(meta)) {
      report('meta.json: la raíz debe ser un objeto JSON.');
    } else {
      checkKeys(meta, META_KEYS, 'meta.json');
      if (meta.format !== 'horarium.static.meta') {
        report('meta.json: format debe ser «horarium.static.meta».');
      }
      if (meta.schema_version !== 1) {
        report('meta.json: schema_version debe ser 1.');
      }
      if (typeof meta.generated_at !== 'string' || Number.isNaN(Date.parse(meta.generated_at))) {
        report('meta.json: generated_at debe ser una fecha ISO válida.');
      }
      if (!isPlainObject(meta.counts)) {
        report('meta.json: counts debe ser un objeto.');
      } else {
        for (const key of Object.keys(meta.counts)) {
          if (!['characters', 'lines', 'hours'].includes(key)) {
            report(`meta.json: counts contiene una clave no permitida «${key}».`);
          }
        }
        const expected = {
          characters: charactersItems?.length,
          lines: linesItems?.length,
          hours: hoursItems?.length,
        };
        for (const key of ['characters', 'lines', 'hours']) {
          const value = meta.counts[key];
          if (!Number.isInteger(value) || value < 0) {
            report(`meta.json: counts.${key} debe ser un entero no negativo.`);
          } else if (expected[key] !== undefined && value !== expected[key]) {
            report(
              `meta.json: counts.${key} es ${value}, pero ${key}.json contiene ${expected[key]} elementos.`
            );
          }
        }
      }
      if (!isPlainObject(meta.files)) {
        report('meta.json: files debe ser un objeto.');
      } else {
        const expectedFiles = {
          characters: 'characters.json',
          lines: 'lines.json',
          hours: 'hours.json',
        };
        for (const key of Object.keys(meta.files)) {
          if (!Object.hasOwn(expectedFiles, key)) {
            report(`meta.json: files contiene una clave no permitida «${key}».`);
          }
        }
        for (const [key, expectedFile] of Object.entries(expectedFiles)) {
          if (meta.files[key] !== expectedFile) {
            report(`meta.json: files.${key} debe ser «${expectedFile}».`);
          }
        }
      }
    }
  }

  if (errors.length > 0) {
    console.error(`✖ Validación fallida: ${errors.length} error(es).`);
    for (const message of errors) {
      console.error(`  - ${message}`);
    }
    process.exitCode = 1;
    return;
  }

  console.log('✔ Datos estáticos válidos.');
  console.log(
    `  Resumen: ${charactersItems?.length ?? 0} personajes, ${linesItems?.length ?? 0} líneas, ${hoursItems?.length ?? 0} horas.`
  );
}

try {
  main();
} catch (error) {
  console.error(`✖ Error inesperado en la validación: ${error?.message || error}`);
  process.exitCode = 1;
}
