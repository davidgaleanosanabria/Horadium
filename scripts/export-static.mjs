// ─────────────────────────────────────────────────────────────
//  HORARIUM · Exportación estática de SQLite a JSON público
//  Uso:
//    node scripts/export-static.mjs [ruta.sqlite]
//    node scripts/export-static.mjs --db ruta.sqlite
//    DATABASE_PATH=ruta.sqlite node scripts/export-static.mjs
//
//  Abre la base de datos en modo readOnly y escribe únicamente
//  los cuatro JSON públicos en public/data/.
// ─────────────────────────────────────────────────────────────

import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = path.join(PUBLIC_DIR, 'data');
const PORTRAITS_DIR = path.join(PUBLIC_DIR, 'images', 'characters');

const OUTPUT_FILES = {
  characters: 'characters.json',
  lines: 'lines.json',
  hours: 'hours.json',
  meta: 'meta.json',
};

function parseDatabaseArg(argv) {
  let argument = null;
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--db' || token === '--database') {
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        throw new Error(`Falta la ruta después de ${token}.`);
      }
      argument = next;
      i += 1;
    } else if (token.startsWith('--db=')) {
      argument = token.slice('--db='.length);
    } else if (token.startsWith('--database=')) {
      argument = token.slice('--database='.length);
    } else if (token.startsWith('--')) {
      throw new Error(`Opción desconocida: ${token}`);
    } else if (argument === null) {
      argument = token;
    } else {
      throw new Error(`Argumento inesperado: ${token}`);
    }
  }

  const raw = argument ?? process.env.DATABASE_PATH ?? '';
  if (!raw) {
    return {
      dbPath: path.join(ROOT, 'data', 'horarium.sqlite'),
      source: 'ruta por defecto',
    };
  }

  return {
    dbPath: path.resolve(process.cwd(), raw),
    source: argument !== null ? 'argumento' : 'DATABASE_PATH',
  };
}

function slugify(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function makeSlug(name, id) {
  const idPart = String(id ?? '')
    .slice(0, 8)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const base = slugify(name) || slugify(id) || 'personaje';
  return idPart ? `${base}-${idPart}` : base;
}

function portraitPathFor(slug) {
  const relative = `images/characters/${slug}.webp`;
  const absolute = path.join(PORTRAITS_DIR, `${slug}.webp`);
  if (!existsSync(absolute)) return null;
  try {
    if (!statSync(absolute).isFile()) return null;
  } catch {
    return null;
  }
  return relative;
}

function buildCharacters(db) {
  const lines = db
    .prepare(
      `SELECT id, name, description, history
         FROM lines
        WHERE status = 'aprobado'
        ORDER BY name COLLATE NOCASE ASC, id ASC`
    )
    .all();
  const publicLineIds = new Set(lines.map((line) => line.id));

  const rows = db
    .prepare(
      `SELECT id, name, epithet, archetype, era, sigil, history, legacy, hour, line_id
         FROM characters
        WHERE status = 'aprobado'
        ORDER BY name COLLATE NOCASE ASC, id ASC`
    )
    .all();
  const publicCharacterIds = new Set(rows.map((row) => row.id));

  const relationsByCharacter = new Map();
  const relationRows = db
    .prepare(
      `SELECT character_id, related_character_id, label
         FROM relations
        ORDER BY character_id ASC, related_character_id ASC`
    )
    .all();

  for (const relation of relationRows) {
    if (!publicCharacterIds.has(relation.character_id)) continue;
    if (!publicCharacterIds.has(relation.related_character_id)) continue;
    if (relation.character_id === relation.related_character_id) continue;

    let list = relationsByCharacter.get(relation.character_id);
    if (!list) {
      list = [];
      relationsByCharacter.set(relation.character_id, list);
    }
    if (list.some((item) => item.character_id === relation.related_character_id)) continue;
    list.push({
      character_id: relation.related_character_id,
      label: String(relation.label ?? ''),
    });
  }

  const usedSlugs = new Set();
  const items = rows.map((row) => {
    let slug = makeSlug(row.name, row.id);
    if (usedSlugs.has(slug)) {
      const fallback = slugify(`${slug}-${row.id}`) || `personaje-${slugify(row.id)}`;
      slug = fallback;
    }
    usedSlugs.add(slug);

    return {
      id: row.id,
      slug,
      name: row.name,
      epithet: row.epithet,
      archetype: row.archetype,
      era: row.era,
      sigil: row.sigil,
      history: row.history,
      legacy: row.legacy,
      hour: row.hour === null || row.hour === undefined ? null : Number(row.hour),
      line_id: row.line_id && publicLineIds.has(row.line_id) ? row.line_id : null,
      portrait: portraitPathFor(slug),
      relations: relationsByCharacter.get(row.id) || [],
    };
  });

  return {
    lines: lines.map((line) => ({
      id: line.id,
      name: line.name,
      description: line.description,
      history: line.history,
    })),
    characters: items,
  };
}

function buildHours(db) {
  const rows = db
    .prepare(
      `SELECT n, name, text, archetype
         FROM hours
        ORDER BY n ASC`
    )
    .all();

  if (rows.length !== 12) {
    throw new Error(
      `La tabla hours debe contener exactamente 12 filas (encontradas ${rows.length}).`
    );
  }

  const seen = new Set();
  for (const row of rows) {
    if (!Number.isInteger(row.n) || row.n < 1 || row.n > 12) {
      throw new Error(`La tabla hours contiene un número de hora inválido: ${row.n}.`);
    }
    seen.add(row.n);
  }
  for (let n = 1; n <= 12; n += 1) {
    if (!seen.has(n)) {
      throw new Error(`La tabla hours no contiene la hora ${n} (se esperaban las horas 1 a 12).`);
    }
  }

  return rows.map((row) => ({
    n: Number(row.n),
    name: row.name,
    text: row.text,
    archetype: row.archetype,
  }));
}

function writeJson(fileName, data) {
  const destination = path.join(DATA_DIR, fileName);
  writeFileSync(destination, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  return destination;
}

function main() {
  const { dbPath, source } = parseDatabaseArg(process.argv.slice(2));

  if (!existsSync(dbPath)) {
    throw new Error(`No se encontró la base de datos SQLite: ${dbPath} (${source}).`);
  }
  try {
    if (!statSync(dbPath).isFile()) {
      throw new Error(`La ruta de la base de datos no es un archivo: ${dbPath} (${source}).`);
    }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('La ruta de la base de datos')) {
      throw error;
    }
    throw new Error(`No se pudo leer la base de datos SQLite: ${dbPath} (${error.message}).`);
  }

  let db = null;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });

    const { lines, characters } = buildCharacters(db);
    const hours = buildHours(db);

    const charactersDoc = {
      format: 'horarium.static.characters',
      version: 1,
      items: characters,
    };
    const linesDoc = {
      format: 'horarium.static.lines',
      version: 1,
      items: lines,
    };
    const hoursDoc = {
      format: 'horarium.static.hours',
      version: 1,
      items: hours,
    };
    const metaDoc = {
      format: 'horarium.static.meta',
      schema_version: 1,
      generated_at: new Date().toISOString(),
      counts: {
        characters: characters.length,
        lines: lines.length,
        hours: hours.length,
      },
      files: {
        characters: OUTPUT_FILES.characters,
        lines: OUTPUT_FILES.lines,
        hours: OUTPUT_FILES.hours,
      },
    };

    mkdirSync(DATA_DIR, { recursive: true });
    writeJson(OUTPUT_FILES.characters, charactersDoc);
    writeJson(OUTPUT_FILES.lines, linesDoc);
    writeJson(OUTPUT_FILES.hours, hoursDoc);
    writeJson(OUTPUT_FILES.meta, metaDoc);

    console.log('✔ Exportación estática completada.');
    console.log(`  Base de datos: ${dbPath} (${source}, solo lectura)`);
    console.log(`  Destino:       ${DATA_DIR}`);
    console.log(
      `  Resumen:       ${characters.length} personajes, ${lines.length} líneas, ${hours.length} horas`
    );
    console.log(`  Archivos:      ${Object.values(OUTPUT_FILES).join(', ')}`);
  } finally {
    if (db) db.close();
  }
}

try {
  main();
} catch (error) {
  console.error(`✖ Error al exportar datos estáticos: ${error?.message || error}`);
  process.exitCode = 1;
}
