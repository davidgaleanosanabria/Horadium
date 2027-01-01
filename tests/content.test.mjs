// ─────────────────────────────────────────────────────────────
//  HORARIUM · Pruebas de contenido estático (`src/content.js`)
//  Uso: node --test tests/content.test.mjs
// ─────────────────────────────────────────────────────────────

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  normalizeCodexData,
  normalizeCharacterList,
  createCodexLoader,
  portraitUrl,
  loadCodex,
} from '../src/content.js';
import { ARCHETYPES, CHARACTERS_SEED, CHARACTER_STATUS, ERAS, SIGILS } from '../src/data.js';

const ROMANS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];

function makeHours(overrides = {}) {
  return Array.from({ length: 12 }, (_, index) => {
    const n = index + 1;
    return {
      n,
      name: `Hora ${n}`,
      text: `Texto de la hora ${n}.`,
      archetype: 'soberano',
      ...(overrides[n] || {}),
    };
  });
}

function makeResponse(payload, { ok = true, status = 200 } = {}) {
  return {
    ok,
    status,
    async json() {
      return payload;
    },
  };
}

function makeFetchMock(routes) {
  const requests = [];
  async function fetchImpl(url, init) {
    requests.push({ url: String(url), init });
    const key = Object.keys(routes).find((name) => String(url).endsWith(name));
    if (!key) {
      return makeResponse({ error: 'not found' }, { ok: false, status: 404 });
    }
    const entry = routes[key];
    if (entry instanceof Error) throw entry;
    if (typeof entry === 'function') return entry(String(url), init);
    const { status = 200, body } = entry;
    return makeResponse(body, { ok: status >= 200 && status < 300, status });
  }
  return { fetchImpl, requests };
}

test('normalizeCodexData normaliza líneas, personajes, relaciones y enums', () => {
  const lines = [{ id: 'line-1', name: 'Linaje de la Ceniza', description: 'Desc', history: 'Hist' }];
  const characters = [
    {
      id: 'char-1',
      slug: 'uno',
      name: 'Uno',
      epithet: 'El Primero',
      archetype: 'arquetipo-invalido',
      era: 'Era Inventada',
      sigil: 'sello-invalido',
      history: 'Historia',
      legacy: 'Legado',
      hour: 3,
      line_id: 'line-1',
      portrait: 'images/characters/uno.webp',
      relations: [
        { character_id: 'char-2', label: 'Aliado' },
        { character_id: 'char-inexistente', label: 'Fantasma' },
      ],
    },
    {
      id: 'char-2',
      slug: 'dos',
      name: 'Dos',
      archetype: 'sombra',
      era: 'Era de Bronce',
      sigil: 'luna',
      hour: 99,
      line_id: 'line-inexistente',
      portrait: '../secreto.webp',
      relations: [],
    },
    {
      id: 'char-3',
      slug: 'tres',
      name: 'Tres',
      archetype: 'errante',
      era: 'Era Actual',
      sigil: 'espada',
      hour: 12,
      line_id: null,
      portrait: 'https://evil.example/retrato.png',
      relations: [],
    },
  ];

  const result = normalizeCodexData(
    { characters, lines, hours: makeHours() },
    { base: '/Horadium/' }
  );

  assert.equal(result.lines.length, 1);
  assert.equal(result.lines[0].id, 'line-1');
  assert.equal(result.lines[0].name, 'Linaje de la Ceniza');

  assert.equal(result.characters.length, 3);
  const uno = result.characters[0];
  assert.equal(uno.id, 'char-1');
  assert.equal(uno.archetype, 'soberano');
  assert.equal(uno.era, 'Era Actual');
  assert.equal(uno.sigil, 'sol');
  assert.equal(uno.hour, 3);
  assert.equal(uno.line_id, 'line-1');
  assert.equal(uno.line_name, 'Linaje de la Ceniza');
  assert.equal(uno.portrait, 'images/characters/uno.webp');
  assert.equal(uno.relations.length, 1, 'la relación a un personaje inexistente se omite');
  assert.equal(uno.relations[0].character_id, 'char-2');
  assert.equal(uno.relations[0].label, 'Aliado');

  const dos = result.characters[1];
  assert.equal(dos.hour, null, 'una hora fuera de rango queda en null');
  assert.equal(dos.line_name, null);
  assert.equal(dos.portrait, null, 'una ruta con ../ no es un retrato seguro');

  const tres = result.characters[2];
  assert.equal(tres.portrait, null, 'una URL https no es un retrato seguro');
  assert.equal(tres.hour, 12);
  assert.equal(tres.archetype, 'errante');
  assert.equal(tres.era, 'Era Actual');
  assert.equal(tres.sigil, 'espada');
});

test('normalizeCodexData añade roman a las horas válidas', () => {
  const result = normalizeCodexData({ characters: [], lines: [], hours: makeHours() });
  assert.equal(result.hours.length, 12);
  result.hours.forEach((hour, index) => {
    assert.equal(hour.n, index + 1);
    assert.equal(hour.roman, ROMANS[index]);
  });
});

test('normalizeCodexData usa fallback de 12 horas con roman si las horas son inválidas o incompletas', () => {
  for (const hours of [
    [],
    [{ n: 1, name: 'Solo una', text: 'Texto', archetype: 'soberano' }],
    makeHours().slice(0, 11),
    [
      ...makeHours().slice(0, 11),
      { n: 13, name: 'Fuera de rango', text: 'Texto', archetype: 'soberano' },
    ],
  ]) {
    const result = normalizeCodexData({ characters: [], lines: [], hours });
    assert.equal(result.hours.length, 12);
    result.hours.forEach((hour, index) => {
      assert.equal(hour.n, index + 1);
      assert.equal(hour.roman, ROMANS[index]);
      assert.equal(typeof hour.name, 'string');
      assert.ok(hour.name.length > 0);
    });
  }

  const customFallback = Array.from({ length: 12 }, (_, index) => ({
    n: index + 1,
    name: `Respaldo ${index + 1}`,
    text: 'Texto de respaldo',
    archetype: 'sombra',
  }));
  const result = normalizeCodexData(
    { characters: [], lines: [], hours: [] },
    { fallbackHours: customFallback }
  );
  assert.equal(result.hours.length, 12);
  assert.equal(result.hours[0].name, 'Respaldo 1');
  assert.equal(result.hours[0].roman, 'I');
  assert.equal(result.hours[11].roman, 'XII');
});

test('portraitUrl resuelve rutas seguras con y sin slash final en la base', () => {
  assert.equal(
    portraitUrl('images/characters/x.webp', '/Horadium/'),
    '/Horadium/images/characters/x.webp'
  );
  assert.equal(
    portraitUrl('images/characters/x.webp', '/Horadium'),
    '/Horadium/images/characters/x.webp'
  );
  assert.equal(portraitUrl('images/characters/x.webp', '/'), '/images/characters/x.webp');
  assert.equal(portraitUrl(null, '/Horadium/'), null);
  assert.equal(portraitUrl(undefined, '/Horadium/'), null);
  assert.equal(portraitUrl('../secreto.webp', '/Horadium/'), null);
  assert.equal(portraitUrl('https://evil.example/x.webp', '/Horadium/'), null);
});

test('createCodexLoader carga y normaliza los datos con fetchImpl mock', async () => {
  const validHours = makeHours();
  const { fetchImpl, requests } = makeFetchMock({
    'data/characters.json': {
      body: {
        format: 'horarium.static.characters',
        version: 1,
        items: [
          {
            id: 'c1',
            slug: 'c1',
            name: 'Personaje Uno',
            archetype: 'soberano',
            era: 'Era Actual',
            sigil: 'sol',
            hour: 2,
            line_id: 'l1',
            portrait: 'images/characters/c1.webp',
            relations: [],
          },
        ],
      },
    },
    'data/lines.json': {
      body: {
        format: 'horarium.static.lines',
        version: 1,
        items: [{ id: 'l1', name: 'Línea Uno', description: '', history: '' }],
      },
    },
    'data/hours.json': {
      body: { format: 'horarium.static.hours', version: 1, items: validHours },
    },
    'data/meta.json': {
      body: {
        format: 'horarium.static.meta',
        schema_version: 1,
        counts: { characters: 1, lines: 1, hours: 12 },
      },
    },
  });

  const loader = createCodexLoader({ base: '/Horadium/', fetchImpl });
  const result = await loader.load();

  assert.equal(result.characters.length, 1);
  assert.equal(result.characters[0].name, 'Personaje Uno');
  assert.equal(result.characters[0].line_name, 'Línea Uno');
  assert.equal(result.lines.length, 1);
  assert.equal(result.hours.length, 12);
  assert.equal(result.hours[0].roman, 'I');
  assert.equal(result.hours[11].roman, 'XII');
  assert.equal(result.warnings.length, 0);
  assert.equal(result.meta.counts.hours, 12);

  assert.equal(requests.length, 4);
  for (const request of requests) {
    assert.match(request.url, /\/Horadium\/data\/(characters|lines|hours|meta)\.json$/);
  }
});

test('createCodexLoader usa 12 horas fallback con warnings si hours.json falla', async () => {
  const { fetchImpl } = makeFetchMock({
    'data/characters.json': {
      body: { format: 'horarium.static.characters', version: 1, items: [] },
    },
    'data/lines.json': {
      body: { format: 'horarium.static.lines', version: 1, items: [] },
    },
    'data/hours.json': { status: 404, body: { error: 'no encontrado' } },
    'data/meta.json': {
      body: {
        format: 'horarium.static.meta',
        schema_version: 1,
        counts: { characters: 0, lines: 0, hours: 12 },
      },
    },
  });

  const loader = createCodexLoader({ base: '/Horadium/', fetchImpl });
  const result = await loader.load();

  assert.deepEqual(result.characters, []);
  assert.deepEqual(result.lines, []);
  assert.equal(result.hours.length, 12);
  result.hours.forEach((hour, index) => {
    assert.equal(hour.n, index + 1);
    assert.equal(hour.roman, ROMANS[index]);
  });
  assert.ok(result.warnings.length >= 1);
  assert.ok(result.warnings.some((warning) => warning.includes('hours.json')));
});

test('createCodexLoader no lanza si hours.json rechaza y permite arrays vacíos', async () => {
  const { fetchImpl } = makeFetchMock({
    'data/characters.json': {
      body: { format: 'horarium.static.characters', version: 1, items: [] },
    },
    'data/lines.json': {
      body: { format: 'horarium.static.lines', version: 1, items: [] },
    },
    'data/hours.json': new Error('fallo de red simulado'),
    'data/meta.json': {
      body: {
        format: 'horarium.static.meta',
        schema_version: 1,
        counts: { characters: 0, lines: 0, hours: 12 },
      },
    },
  });

  const loader = createCodexLoader({ base: '/Horadium/', fetchImpl });
  const result = await loader.load();

  assert.equal(result.characters.length, 0);
  assert.equal(result.lines.length, 0);
  assert.equal(result.hours.length, 12);
  assert.equal(result.hours[0].roman, 'I');
  assert.ok(result.warnings.length >= 1);
});

test('loadCodex está exportado como función', () => {
  assert.equal(typeof loadCodex, 'function');
});

test('CHARACTERS_SEED contiene a Afanasy y David con claves válidas y estados/variantes', () => {
  assert.equal(CHARACTERS_SEED.length, 2);
  for (const character of CHARACTERS_SEED) {
    assert.ok(ARCHETYPES[character.archetype], `arquetipo inválido: ${character.archetype}`);
    assert.ok(ERAS.includes(character.era), `era inválida: ${character.era}`);
    assert.ok(SIGILS[character.sigil], `sello inválido: ${character.sigil}`);
    assert.ok(Object.hasOwn(CHARACTER_STATUS, character.estado), `estado inválido: ${character.estado}`);
    assert.ok(Array.isArray(character.variantes));
    for (const variant of character.variantes) {
      assert.ok(ERAS.includes(variant.era), `era de variante inválida: ${variant.era}`);
      assert.ok(Object.hasOwn(CHARACTER_STATUS, variant.estado), `estado de variante inválido: ${variant.estado}`);
    }
  }

  const afanasy = CHARACTERS_SEED.find((character) => character.id === 'afanasy');
  const david = CHARACTERS_SEED.find((character) => character.id === 'david');
  assert.ok(afanasy, 'falta Afanasy');
  assert.ok(david, 'falta David');
  assert.equal(afanasy.estado, 'vivo');
  assert.equal(afanasy.legacy, '');
  assert.equal(afanasy.variantes.length, 1);
  assert.equal(afanasy.variantes[0].etiqueta, 'Afanasy del futuro');
  assert.equal(afanasy.variantes[0].estado, 'desconocido');
  assert.equal(david.estado, 'vivo');
  assert.equal(david.variantes.length, 0);
  assert.equal(david.poder, 'Controlar el tiempo');
});

test('normalizeCharacterList mantiene compatibilidad con localStorage antiguo', () => {
  const legacy = [
    {
      id: 'viejo-1',
      name: 'Alma Antigua',
      epithet: 'La Heredada',
      archetype: 'errante',
      era: 'Era de Bronce',
      sigil: 'espada',
      story: 'Historia antigua guardada en story.',
      legacy: 'Legado antiguo.',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
  ];
  const [character] = normalizeCharacterList(legacy, []);
  assert.equal(character.history, 'Historia antigua guardada en story.');
  assert.equal(character.legacy, 'Legado antiguo.');
  assert.equal(character.estado, 'vivo', 'sin estado debe asumir vivo');
  assert.deepEqual(character.variantes, [], 'sin variantes debe asumir []');
  assert.equal(character.rasgo, '');
  assert.equal(character.poder, '');
});

test('normalizeCharacterList normaliza estados y variantes', () => {
  const [character] = normalizeCharacterList(
    [
      {
        id: 'con-variantes',
        name: 'Con Variantes',
        archetype: 'soberano',
        era: 'Fuera del Tiempo',
        sigil: 'ojo',
        history: 'Historia principal.',
        legacy: '',
        estado: 'muerto',
        rasgo: 'Un rasgo',
        poder: 'Un poder',
        variantes: [
          {
            etiqueta: 'Futura',
            era: 'por-definir',
            estado: 'desconocido',
            historia: 'Historia de la variante.',
          },
        ],
      },
    ],
    []
  );
  assert.equal(character.estado, 'muerto');
  assert.equal(character.rasgo, 'Un rasgo');
  assert.equal(character.poder, 'Un poder');
  assert.equal(character.variantes.length, 1);
  assert.equal(character.variantes[0].etiqueta, 'Futura');
  assert.equal(character.variantes[0].era, 'Por definir');
  assert.equal(character.variantes[0].estado, 'desconocido');
  assert.equal(character.variantes[0].historia, 'Historia de la variante.');
});
