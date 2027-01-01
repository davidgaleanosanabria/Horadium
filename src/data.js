// ─────────────────────────────────────────────────────────────
//  HORARIUM · Datos del códice
// ─────────────────────────────────────────────────────────────

export const ROMANS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];

export const ARCHETYPES = {
  soberano: {
    label: 'Soberano/a',
    plural: 'Soberanos',
    chamber: 'Cámara de los que portan corona',
    icon: 'corona',
  },
  errante: {
    label: 'Errante',
    plural: 'Errantes',
    chamber: 'Cámara de los que no tienen mapa',
    icon: 'espada',
  },
  oraculo: {
    label: 'Oráculo/a',
    plural: 'Oráculos',
    chamber: 'Cámara de los que miran lo invisible',
    icon: 'ojo',
  },
  sombra: {
    label: 'Sombra',
    plural: 'Sombras',
    chamber: 'Cámara de los que rompen el reloj',
    icon: 'luna',
  },
};

export const ERAS = [
  'Primera Era',
  'Era de Bronce',
  'Era de Ceniza',
  'Era Actual',
  'Fuera del Tiempo',
  'Por definir',
];

export const SIGILS = {
  sol: {
    label: 'Sol',
    svg: `<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <circle cx="32" cy="32" r="10"/>
      <circle cx="32" cy="32" r="3.2" fill="currentColor" stroke="none"/>
      <path d="M32 5v9M32 50v9M5 32h9M50 32h9M12.9 12.9l6.4 6.4M44.7 44.7l6.4 6.4M51.1 12.9l-6.4 6.4M19.3 44.7l-6.4 6.4"/>
      <path d="M20.4 8.7l4 8.1M43.6 55.3l-4-8.1M8.7 20.4l8.1 4M55.3 43.6l-8.1-4M43.6 8.7l-4 8.1M20.4 55.3l4-8.1M55.3 20.4l-8.1 4M8.7 43.6l8.1-4" opacity=".55"/>
    </svg>`,
  },
  luna: {
    label: 'Luna',
    svg: `<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M41 8a25 25 0 1 0 15 39A21 21 0 0 1 41 8Z"/>
      <path d="M48 19l1.8 4.7L54.5 25.5l-4.7 1.8L48 32l-1.8-4.7L41.5 25.5l4.7-1.8L48 19Z"/>
      <path d="M37 34l1 2.8 2.8 1-2.8 1-1 2.8-1-2.8-2.8-1 2.8-1 1-2.8Z" opacity=".65"/>
    </svg>`,
  },
  corona: {
    label: 'Corona',
    svg: `<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M9 46 5 19l14 11L32 9l13 21 14-11-4 27Z"/>
      <path d="M10 53h44"/>
      <circle cx="5" cy="17" r="2.2" fill="currentColor" stroke="none"/>
      <circle cx="32" cy="7.5" r="2.2" fill="currentColor" stroke="none"/>
      <circle cx="59" cy="17" r="2.2" fill="currentColor" stroke="none"/>
      <path d="M32 24l3 7 7 2-7 2-3 7-3-7-7-2 7-2 3-7Z" fill="currentColor" stroke="none"/>
    </svg>`,
  },
  espada: {
    label: 'Espada',
    svg: `<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M32 5l7 9v24H25V14Z"/>
      <path d="M17 43h30M32 43v12M27 58h10"/>
      <path d="M32 13v19" opacity=".5"/>
      <circle cx="32" cy="5.5" r="1.8" fill="currentColor" stroke="none"/>
    </svg>`,
  },
  ojo: {
    label: 'Ojo',
    svg: `<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M4 32c8-12 17-18 28-18s20 6 28 18c-8 12-17 18-28 18S12 44 4 32Z"/>
      <circle cx="32" cy="32" r="9"/>
      <circle cx="32" cy="32" r="3.2" fill="currentColor" stroke="none"/>
      <path d="M32 6v6M32 52v6M11 12l4 5M53 12l-4 5M11 52l4-5M53 52l-4-5" opacity=".6"/>
    </svg>`,
  },
  llama: {
    label: 'Llama',
    svg: `<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M35 4c3 10-4 14-2 21 4-3 6-7 6-11 9 9 14 17 14 27a21 21 0 0 1-42 0c0-9 5-15 12-21 0 6 2 9 5 11-1-11 3-19 7-27Z"/>
      <path d="M32 56c-6 0-10-4-10-9 0-4 3-7 6-10 1 4 3 5 5 6 0-4 2-6 4-8 3 5 6 8 6 12 0 5-5 9-11 9Z" fill="currentColor" stroke="none" opacity=".45"/>
    </svg>`,
  },
};

export const HOURS = [
  {
    n: 1,
    roman: 'I',
    name: 'La Primera Chispa',
    text: 'Aquí aguardan quienes encienden mundos dormidos y no temen quemarse en el intento. Su nombre será la primera luz que despierte al códice.',
    archetype: 'soberano',
  },
  {
    n: 2,
    roman: 'II',
    name: 'El Pacto de la Brisa',
    text: 'Voces que juran lealtad a lo invisible y descubren, demasiado tarde, que el viento recuerda cada promesa que los mortales olvidan.',
    archetype: 'errante',
  },
  {
    n: 3,
    roman: 'III',
    name: 'El Espejo Roto',
    text: 'Almas que aprenden a leer lo que aún no ha ocurrido, aunque el precio sea no volver a mirarse igual en ningún reflejo.',
    archetype: 'oraculo',
  },
  {
    n: 4,
    roman: 'IV',
    name: 'La Corona de Ceniza',
    text: 'Reyes y reinas de lo que fue, dispuestos a gobernar de nuevo aunque el trono esté hecho de recuerdos y la corona pese más que el olvido.',
    archetype: 'soberano',
  },
  {
    n: 5,
    roman: 'V',
    name: 'El Camino Sin Mapas',
    text: 'Viajeros que hacen del extravío una brújula y de cada extraño un capítulo por escribir. Nunca llegan; siempre encuentran.',
    archetype: 'errante',
  },
  {
    n: 6,
    roman: 'VI',
    name: 'El Ojo que No Duerme',
    text: 'Vigilantes de lo oculto, atados a una verdad que brilla demasiado para ser mirada de frente y arde demasiado para ser callada.',
    archetype: 'oraculo',
  },
  {
    n: 7,
    roman: 'VII',
    name: 'La Herida Abierta',
    text: 'Aquellos que nacieron de una herida y decidieron convertir el dolor en una lengua propia. Nadie que los escuche volverá a ser el mismo.',
    archetype: 'sombra',
  },
  {
    n: 8,
    roman: 'VIII',
    name: 'El Reloj Roto',
    text: 'Rebeldes que rompen el orden de las horas para salvar a quien el tiempo ya había sentenciado. Su crimen fue querer demasiado.',
    archetype: 'sombra',
  },
  {
    n: 9,
    roman: 'IX',
    name: 'El Nombre Pronunciado',
    text: 'La hora en que una palabra dicha en voz baja cambia el destino de una dinastía entera. Cuidado con el nombre que elijas: el códice escucha.',
    archetype: 'soberano',
  },
  {
    n: 10,
    roman: 'X',
    name: 'La Puerta Entreabierta',
    text: 'Exploradores del límite: ni aquí ni allá, siempre a un paso de cruzar lo que nadie ha cruzado. Su sombra pertenece a dos mundos.',
    archetype: 'errante',
  },
  {
    n: 11,
    roman: 'XI',
    name: 'El Silencio Dorado',
    text: 'Mentes que escuchan el porvenir en el silencio y solo hablan cuando el mundo está listo para oírlas. Su profecía siempre llega tarde.',
    archetype: 'oraculo',
  },
  {
    n: 12,
    roman: 'XII',
    name: 'El Último Compás',
    text: 'Para quienes bailan con el final sin pedir clemencia ni perdón. La última hora también es una promesa: todo lo que cae vuelve a empezar.',
    archetype: 'sombra',
  },
];

// ─────────────────────────────────────────────────────────────
//  Estados del personaje
// ─────────────────────────────────────────────────────────────

export const CHARACTER_STATUS = {
  vivo: { label: 'Vivo', plural: 'Vivos' },
  muerto: { label: 'Fallecido', plural: 'Fallecidos' },
  desconocido: { label: 'Desconocido', plural: 'Desconocidos' },
};

// ─────────────────────────────────────────────────────────────
//  Personajes base del códice (semilla estática)
// ─────────────────────────────────────────────────────────────

export const CHARACTERS_SEED = [
  {
    id: 'afanasy',
    slug: 'afanasy',
    name: 'Afanasy',
    epithet: 'La guardiana del equilibrio',
    archetype: 'soberano',
    era: 'Fuera del Tiempo',
    sigil: 'ojo',
    hour: 6,
    estado: 'vivo',
    history:
      'Nació fuera de las líneas temporales, en un universo que existe fuera del tiempo. Sus padres son anónimos. Es la asistente leal de David en la custodia del tiempo: cálida y alegre con él, fría y distante en el departamento temporal. Sabe más de lo que aparenta. Maneja la materia y las líneas temporales, viaja entre eras con libertad y tiene ataques con la magia del reloj, como congelar un instante. Su libro contiene la historia e información de todo el universo y de las líneas. Lo que más le importa es su relación con David.',
    legacy: '',
    rasgo: 'Reloj de bolsillo en el cuello',
    variantes: [
      {
        etiqueta: 'Afanasy del futuro',
        era: 'Por definir',
        estado: 'desconocido',
        historia:
          'Versión de Afanasy en un futuro aún no definido. Se desconoce si sigue junto a David y qué ha pasado con su libro.',
      },
    ],
    portrait: null,
    line_id: null,
    relations: [],
  },
  {
    id: 'david',
    slug: 'david',
    name: 'David',
    epithet: 'El guardián del tiempo',
    archetype: 'sombra',
    era: 'Fuera del Tiempo',
    sigil: 'corona',
    hour: 12,
    estado: 'vivo',
    history:
      'Surgió del universo fuera del tiempo, como Afanasy. Es inmortal y tiene el trabajo único de controlar el tiempo por completo. Su motivación más profunda es llegar a un futuro feliz y dejar sus cargos para estar con Afanasy, aunque tarde millones o miles de millones de años. Su final no está definido.',
    legacy: 'Creó las líneas temporales que hoy existen.',
    rasgo: 'Halo de engranajes dorados y reloj que muestra la Hora Verdadera',
    poder: 'Controlar el tiempo',
    variantes: [],
    portrait: null,
    line_id: null,
    relations: [],
  },
];

// ─────────────────────────────────────────────────────────────
//  Almacenamiento local (solo personajes creados por el usuario)
//  Los personajes base viven en src/data.js y public/data/.
// ─────────────────────────────────────────────────────────────

export const STORAGE_KEY = 'horarium.characters.v1';

export function createId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `alma-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function readStoredCharacters() {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    console.warn('HORARIUM: no se pudo leer el archivo local.', error);
    return [];
  }
}

export function writeStoredCharacters(characters) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(characters));
    return true;
  } catch (error) {
    console.warn('HORARIUM: no se pudo guardar en el archivo local.', error);
    return false;
  }
}

// ─────────────────────────────────────────────────────────────
//  Fechas y números romanos
// ─────────────────────────────────────────────────────────────

export function toRoman(number) {
  let n = Math.max(0, Math.floor(Number(number) || 0));
  if (n === 0) return '0';
  const table = [
    [1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'],
    [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I'],
  ];
  let result = '';
  for (const [value, glyph] of table) {
    while (n >= value) {
      result += glyph;
      n -= value;
    }
  }
  return result;
}

const MONTHS_ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];

export function formatChronicleDate(dateLike = new Date()) {
  const date = dateLike instanceof Date ? dateLike : new Date(dateLike);
  if (Number.isNaN(date.getTime())) return '—';
  const day = String(date.getDate()).padStart(2, '0');
  const month = MONTHS_ROMAN[date.getMonth()];
  const year = toRoman(date.getFullYear());
  return `${day} · ${month} · ${year}`;
}

export function formatLongDate(date = new Date()) {
  try {
    return new Intl.DateTimeFormat('es-ES', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    })
      .format(date)
      .replace(/^./, (letter) => letter.toUpperCase());
  } catch (error) {
    return formatChronicleDate(date);
  }
}
