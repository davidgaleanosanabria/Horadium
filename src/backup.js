// ─────────────────────────────────────────────────────────────
//  HORARIUM · Copia de seguridad del códice (JSON)
//  Exporta e importa personajes, líneas y horas. Las imágenes
//  locales de IndexedDB no se incluyen en el JSON.
// ─────────────────────────────────────────────────────────────

import { ARCHETYPES, ERAS, SIGILS } from './data.js';

export const BACKUP_FORMAT = 'horarium.backup';
export const BACKUP_VERSION = 1;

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
};

function text(value, max = 5000) {
  return typeof value === 'string' ? value.replace(/\r\n?/g, '\n').trim().slice(0, max) : '';
}

function singleLine(value, max = 5000) {
  return text(value, max).replace(/\s+/g, ' ');
}

function characterForBackup(character) {
  return {
    name: singleLine(character.name, LIMITS.name),
    epithet: singleLine(character.epithet, LIMITS.epithet),
    archetype: character.archetype,
    era: character.era,
    sigil: character.sigil,
    history: text(character.history, LIMITS.history),
    legacy: text(character.legacy, LIMITS.legacy),
    hour: Number.isInteger(character.hour) ? character.hour : null,
    line_name: character.line_name || null,
    owner_name: character.owner_name || null,
    status: character.status || 'aprobado',
    relations: Array.isArray(character.relations)
      ? character.relations.map((relation) => ({
          character_name: relation.related_name || relation.character_name || '',
          label: singleLine(relation.label, 60),
        }))
      : [],
  };
}

function lineForBackup(line) {
  return {
    name: singleLine(line.name, LIMITS.lineName),
    description: text(line.description, LIMITS.lineDescription),
    history: text(line.history, LIMITS.lineHistory),
    owner_name: line.owner_name || null,
  };
}

function hourForBackup(hour) {
  return {
    n: hour.n,
    name: singleLine(hour.name, LIMITS.hourName),
    text: text(hour.text, LIMITS.hourText),
    archetype: hour.archetype,
  };
}

export function buildBackup({ characters = [], lines = [], hours = [] }) {
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exported_at: new Date().toISOString(),
    generator: 'HORARIUM · El Libro del Tiempo',
    characters: characters.map(characterForBackup),
    lines: lines.map(lineForBackup),
    hours: hours.map(hourForBackup),
  };
}

export function downloadBackup(codex) {
  const payload = buildBackup(codex);
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const stamp = new Date().toISOString().slice(0, 10);
  link.href = url;
  link.download = `horarium-codice-${stamp}.json`;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  return payload;
}

// Convierte el JSON (formato nuevo o una lista antigua de personajes) en
// registros seguros para enviar a la API. Devuelve también cuántos se descartan.
export function parseBackup(textValue) {
  let raw;
  try {
    raw = JSON.parse(textValue);
  } catch {
    throw new Error('El archivo no contiene un JSON válido.');
  }

  let rawCharacters = [];
  let rawLines = [];
  const rawHours = [];

  if (Array.isArray(raw)) {
    rawCharacters = raw; // formato antiguo de localStorage
  } else if (raw && typeof raw === 'object') {
    if (Array.isArray(raw.characters)) rawCharacters = raw.characters;
    if (Array.isArray(raw.lines)) rawLines = raw.lines;
    if (Array.isArray(raw.hours)) rawHours.push(...raw.hours);
    if (!Array.isArray(raw.characters) && !Array.isArray(raw.lines) && !Array.isArray(raw.hours)) {
      throw new Error('El archivo no parece una copia del códice de HORARIUM.');
    }
  } else {
    throw new Error('El archivo no parece una copia del códice de HORARIUM.');
  }

  const characters = [];
  const lines = [];
  let skipped = 0;

  for (const item of rawCharacters) {
    if (!item || typeof item !== 'object') {
      skipped += 1;
      continue;
    }
    const name = singleLine(item.name, LIMITS.name);
    if (!name || !ARCHETYPES[item.archetype] || !ERAS.includes(item.era) || !SIGILS[item.sigil]) {
      skipped += 1;
      continue;
    }
    const hourValue = item.hour === null || item.hour === undefined || item.hour === '' ? null : Number(item.hour);
    const hour = Number.isInteger(hourValue) && hourValue >= 1 && hourValue <= 12 ? hourValue : null;
    const relations = Array.isArray(item.relations)
      ? item.relations
          .filter((relation) => relation && typeof relation === 'object')
          .map((relation) => ({
            character_name: singleLine(relation.character_name ?? relation.related_name ?? relation.name, LIMITS.name),
            label: singleLine(relation.label, 60),
          }))
          .filter((relation) => relation.character_name)
          .slice(0, 20)
      : [];
    characters.push({
      name,
      epithet: singleLine(item.epithet, LIMITS.epithet),
      archetype: item.archetype,
      era: item.era,
      sigil: item.sigil,
      history: text(item.history ?? item.story, LIMITS.history),
      legacy: text(item.legacy, LIMITS.legacy),
      hour,
      line_name: singleLine(item.line_name, LIMITS.lineName) || null,
      relations,
    });
  }

  for (const item of rawLines) {
    if (!item || typeof item !== 'object') {
      skipped += 1;
      continue;
    }
    const name = singleLine(item.name, LIMITS.lineName);
    if (!name) {
      skipped += 1;
      continue;
    }
    lines.push({
      name,
      description: text(item.description, LIMITS.lineDescription),
      history: text(item.history, LIMITS.lineHistory),
    });
  }

  const hours = [];
  for (const item of rawHours) {
    if (!item || typeof item !== 'object') continue;
    const n = Number(item.n);
    if (!Number.isInteger(n) || n < 1 || n > 12) continue;
    hours.push({
      n,
      name: singleLine(item.name, LIMITS.hourName),
      text: text(item.text, LIMITS.hourText),
      archetype: ARCHETYPES[item.archetype] ? item.archetype : null,
    });
  }

  return { characters, lines, hours, skipped };
}
