// ─────────────────────────────────────────────────────────────
//  HORARIUM · El Libro del Tiempo
//  Lógica principal: reloj, rueda de horas, archivo local y animaciones.
// ─────────────────────────────────────────────────────────────

import '@fontsource/cinzel-decorative/latin-400.css';
import '@fontsource/cinzel-decorative/latin-700.css';
import '@fontsource/cinzel-decorative/latin-900.css';
import '@fontsource/cinzel/latin-400.css';
import '@fontsource/cinzel/latin-500.css';
import '@fontsource/cinzel/latin-600.css';
import '@fontsource/cinzel/latin-700.css';
import '@fontsource/cormorant-garamond/latin-300.css';
import '@fontsource/cormorant-garamond/latin-400.css';
import '@fontsource/cormorant-garamond/latin-500.css';
import '@fontsource/cormorant-garamond/latin-600.css';
import '@fontsource/cormorant-garamond/latin-300-italic.css';
import '@fontsource/cormorant-garamond/latin-400-italic.css';
import '@fontsource/cormorant-garamond/latin-500-italic.css';
import '@fontsource/cormorant-garamond/latin-600-italic.css';
import '@fontsource/manrope/latin-400.css';
import '@fontsource/manrope/latin-500.css';
import '@fontsource/manrope/latin-600.css';
import '@fontsource/manrope/latin-700.css';
import '@fontsource/manrope/latin-800.css';

import './style.css';

import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import Lenis from 'lenis';

import {
  ARCHETYPES,
  CHARACTERS_SEED,
  CHARACTER_STATUS,
  HOURS,
  ROMANS,
  SIGILS,
  createId,
  formatChronicleDate,
  formatLongDate,
  readStoredCharacters,
  writeStoredCharacters,
} from './data.js';
import { escapeHTML, stripAccents } from './ui.js';
import { loadCodex, normalizeCharacterList, portraitUrl } from './content.js';

gsap.registerPlugin(ScrollTrigger);

// ─────────────────────────────────────────────────────────────
//  Utilidades y estado
// ─────────────────────────────────────────────────────────────

const $ = (selector, scope = document) => scope.querySelector(selector);
const $$ = (selector, scope = document) => Array.from(scope.querySelectorAll(selector));
const SVG_NS = 'http://www.w3.org/2000/svg';
const pad = (value, length = 3) => String(value).padStart(length, '0');
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
const root = document.documentElement;

const FALLBACK_HOURS = HOURS.map((hour) => ({
  ...hour,
  roman: hour.roman || ROMANS[hour.n - 1] || String(hour.n),
}));

const state = {
  characters: [],
  baseCharacters: [],
  localCharacters: [],
  baseIds: new Set(),
  lines: [],
  hours: [],
  filter: 'all',
  statusFilter: 'all',
  query: '',
  viewingId: null,
  viewingVariant: null,
  hour: 1,
  activeSection: 'portada',
  dataLoaded: false,
};

let lenis = null;
let infoTl = null;
let toastTimer = null;

// ─────────────────────────────────────────────────────────────
//  Toast
// ─────────────────────────────────────────────────────────────

function showToast(message) {
  const toast = $('#toast');
  const msg = $('#toast-msg');
  if (!toast || !msg) return;
  window.clearTimeout(toastTimer);
  msg.textContent = message;
  toast.classList.add('is-visible');

  if (!reduceMotion) {
    gsap.killTweensOf(toast);
    gsap.fromTo(
      toast,
      { autoAlpha: 0, y: 22, scale: 0.96 },
      { autoAlpha: 1, y: 0, scale: 1, duration: 0.5, ease: 'back.out(1.7)', overwrite: true }
    );
  }

  toastTimer = window.setTimeout(() => {
    if (reduceMotion) {
      toast.classList.remove('is-visible');
      return;
    }
    gsap.to(toast, {
      autoAlpha: 0,
      y: 14,
      duration: 0.35,
      ease: 'power2.in',
      overwrite: true,
      onComplete: () => toast.classList.remove('is-visible'),
    });
  }, 3600);
}

// ─────────────────────────────────────────────────────────────
//  Horas y datos estáticos del códice
// ─────────────────────────────────────────────────────────────

function currentHours() {
  return state.hours.length ? state.hours : FALLBACK_HOURS;
}

function hourByNumber(n) {
  return currentHours().find((hour) => hour.n === n) || null;
}

function hourLabel(n) {
  const hour = hourByNumber(Number(n));
  if (!hour) return `Hora ${ROMANS[Number(n) - 1] || n}`;
  const roman = hour.roman || ROMANS[hour.n - 1] || String(hour.n);
  return `Hora ${roman} · ${hour.name}`;
}

function normalizeStatus(value) {
  return Object.hasOwn(CHARACTER_STATUS, value) ? value : 'vivo';
}

function statusLabel(value) {
  return CHARACTER_STATUS[normalizeStatus(value)]?.label || 'Vivo';
}

function statusBadgeMarkup(value, extraClass = '') {
  const estado = normalizeStatus(value);
  const mark = estado === 'desconocido' ? '<span class="status-badge__mark" aria-hidden="true">?</span>' : '';
  const classes = ['status-badge', `status-badge--${estado}`, extraClass].filter(Boolean).join(' ');
  return `<span class="${classes}" data-estado="${estado}">${mark}<span>${escapeHTML(statusLabel(estado))}</span></span>`;
}

function setStatusBadge(node, value, extraClass = '') {
  if (!node) return;
  const estado = normalizeStatus(value);
  node.className = ['status-badge', `status-badge--${estado}`, extraClass].filter(Boolean).join(' ');
  node.dataset.estado = estado;
  const mark = estado === 'desconocido' ? '<span class="status-badge__mark" aria-hidden="true">?</span>' : '';
  node.innerHTML = `${mark}<span>${escapeHTML(statusLabel(estado))}</span>`;
}

function prepareLocalRecords(records) {
  if (!Array.isArray(records)) return [];
  return records
    .filter((record) => record && typeof record === 'object')
    .map((record) => (typeof record.id === 'string' && record.id.trim() ? record : { ...record, id: createId() }));
}

function mergeBaseAndLocal(base, local) {
  const merged = [];
  const seen = new Set();
  for (const character of base) {
    if (seen.has(character.id)) continue;
    seen.add(character.id);
    merged.push(character);
  }
  for (const character of local) {
    if (seen.has(character.id)) continue;
    seen.add(character.id);
    merged.push(character);
  }
  return merged;
}

function refreshCharacters() {
  state.characters = mergeBaseAndLocal(state.baseCharacters, state.localCharacters);
}

async function loadStaticState() {
  let base = [];
  let lines = [];
  let hours = FALLBACK_HOURS;
  let warningCount = 0;

  try {
    const data = await loadCodex();
    const warnings = Array.isArray(data?.warnings) ? data.warnings : [];
    warningCount = warnings.length;
    if (warnings.length) console.warn('HORARIUM · avisos al cargar el códice:', warnings);
    hours = Array.isArray(data?.hours) && data.hours.length ? data.hours : FALLBACK_HOURS;
    lines = Array.isArray(data?.lines) ? data.lines : [];
    base = Array.isArray(data?.characters) ? data.characters : [];
  } catch (error) {
    console.warn('HORARIUM · no se pudieron cargar los datos del códice:', error);
  }

  if (base.length === 0) {
    base = normalizeCharacterList(CHARACTERS_SEED, lines);
  }

  state.hours = hours;
  state.lines = lines;
  state.baseCharacters = base;
  state.baseIds = new Set(base.map((character) => character.id));

  const rawLocal = prepareLocalRecords(readStoredCharacters());
  const normalizedLocal = normalizeCharacterList(rawLocal, lines).filter(
    (character) => !state.baseIds.has(character.id)
  );
  state.localCharacters = normalizedLocal;
  refreshCharacters();
  state.dataLoaded = state.characters.length > 0 && warningCount === 0;
  return state.characters;
}

// ─────────────────────────────────────────────────────────────
//  Construcción de piezas gráficas generadas
// ─────────────────────────────────────────────────────────────

function buildAstrolabe() {
  const host = $('#astrolabe');
  if (!host) return;

  const ticks = [];
  for (let i = 0; i < 120; i += 1) {
    const major = i % 5 === 0;
    const r1 = major ? 362 : 372;
    ticks.push(
      `<line x1="400" y1="${400 - r1}" x2="400" y2="389" transform="rotate(${i * 3} 400 400)" ${
        major ? 'stroke-width="1.7"' : 'stroke-width="0.9"'
      } opacity="${major ? 0.9 : 0.5}"/>`
    );
  }

  const numerals = ROMANS.map((roman, index) => {
    const angle = index * 30;
    return `<text x="400" y="400" transform="rotate(${angle} 400 400) translate(0 -328) rotate(${-angle})" text-anchor="middle" dominant-baseline="central">${roman}</text>`;
  }).join('');

  const spokes = Array.from({ length: 24 }, (_, i) => {
    const a = (i * 15 * Math.PI) / 180;
    const x1 = 400 + Math.sin(a) * 156;
    const y1 = 400 - Math.cos(a) * 156;
    const x2 = 400 + Math.sin(a) * 290;
    const y2 = 400 - Math.cos(a) * 290;
    return `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" opacity="0.35"/>`;
  }).join('');

  host.innerHTML = `
    <svg viewBox="0 0 800 800" class="astro-svg" aria-hidden="true">
      <defs>
        <radialGradient id="astroCore" cx="50%" cy="50%" r="50%">
          <stop offset="0" stop-color="#d4af37" stop-opacity="0.2"/>
          <stop offset="0.55" stop-color="#d4af37" stop-opacity="0.04"/>
          <stop offset="1" stop-color="#d4af37" stop-opacity="0"/>
        </radialGradient>
      </defs>
      <circle cx="400" cy="400" r="395" fill="url(#astroCore)"/>
      <g class="astro__spin astro__spin--slow">
        <circle cx="400" cy="400" r="394" class="astro__line"/>
        <circle cx="400" cy="400" r="388" class="astro__line astro__line--thin"/>
        <g class="astro__ticks">${ticks.join('')}</g>
        <circle cx="400" cy="400" r="356" class="astro__line astro__line--dashed"/>
        <g class="astro__numerals">${numerals}</g>
        <circle cx="400" cy="400" r="296" class="astro__line astro__line--thin"/>
      </g>
      <g class="astro__spin astro__spin--mid">
        <circle cx="400" cy="400" r="286" class="astro__line astro__line--dotted"/>
        <circle cx="400" cy="400" r="252" class="astro__line astro__line--arcs"/>
        <circle cx="400" cy="400" r="210" class="astro__line astro__line--dotted"/>
        <path d="M400 110 L409 391 L690 400 L409 409 L400 690 L391 409 L110 400 L391 391 Z" class="astro__line astro__line--compass"/>
        <circle cx="400" cy="114" r="7" class="astro__node"/>
        <circle cx="685" cy="400" r="4.5" class="astro__node"/>
        <circle cx="400" cy="686" r="5" class="astro__node astro__node--hollow"/>
        <circle cx="115" cy="400" r="4.5" class="astro__node astro__node--hollow"/>
      </g>
      <g class="astro__spin astro__spin--fast">
        <circle cx="400" cy="400" r="176" class="astro__line astro__line--arcs"/>
        <circle cx="400" cy="400" r="140" class="astro__line astro__line--thin"/>
        <path d="M400 228 L422 378 L572 400 L422 422 L400 572 L378 422 L228 400 L378 378 Z" class="astro__line astro__line--star"/>
        <path d="M400 262 L411 389 L538 400 L411 411 L400 538 L389 411 L262 400 L389 389 Z" class="astro__line astro__line--star astro__line--thin"/>
      </g>
      <g class="astro__static">
        ${spokes}
        <circle cx="400" cy="400" r="318" class="astro__line astro__line--thin"/>
        <circle cx="400" cy="400" r="6" class="astro__node"/>
      </g>
    </svg>`;
}

function gearMarkup(teeth = 12) {
  const outerR = 43;
  const rootR = 34.5;
  const step = (Math.PI * 2) / teeth;
  const point = (angle, radius) =>
    `${(50 + Math.sin(angle) * radius).toFixed(2)} ${(50 - Math.cos(angle) * radius).toFixed(2)}`;

  let d = `M ${point(-0.3 * step, rootR)}`;
  for (let i = 0; i < teeth; i += 1) {
    const a = i * step;
    d += ` L ${point(a - 0.17 * step, outerR)} L ${point(a + 0.17 * step, outerR)} L ${point(a + 0.3 * step, rootR)}`;
    d += ` A ${rootR} ${rootR} 0 0 1 ${point(a + 0.7 * step, rootR)}`;
  }
  d += ' Z';

  return `<svg viewBox="0 0 100 100" aria-hidden="true">
    <path d="${d}" fill="rgba(212,175,55,0.06)" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round"/>
    <circle cx="50" cy="50" r="17" fill="none" stroke="currentColor" stroke-width="1.1"/>
    <circle cx="50" cy="50" r="7" fill="none" stroke="currentColor" stroke-width="1.1"/>
    <path d="M50 21v12M50 67v12M21 50h12M67 50h12" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round"/>
  </svg>`;
}

function buildGears() {
  $$('.js-gear').forEach((gear) => {
    gear.innerHTML = gearMarkup(Number(gear.dataset.teeth) || 12);
  });
}

function buildTomeNumerals() {
  const host = $('.tome__dial-numerals');
  if (!host) return;
  const radius = 61;
  host.innerHTML = ROMANS.map((roman, index) => {
    const angle = (index * 30 * Math.PI) / 180;
    const x = 110 + Math.sin(angle) * radius;
    const y = 110 - Math.cos(angle) * radius;
    return `<text x="${x.toFixed(2)}" y="${y.toFixed(2)}" text-anchor="middle" dominant-baseline="central" fill="url(#tomeGold)">${roman}</text>`;
  }).join('');
}

function buildWheelMarks() {
  const svg = $('#wheel-marks');
  if (!svg) return;

  const ticks = [];
  for (let i = 0; i < 60; i += 1) {
    const major = i % 5 === 0;
    ticks.push(
      `<line x1="300" y1="${300 - (major ? 250 : 262)}" x2="300" y2="274" transform="rotate(${i * 6} 300 300)" class="${
        major ? 'w-tick w-tick--major' : 'w-tick'
      }"/>`
    );
  }

  const rays = Array.from({ length: 12 }, (_, i) => {
    const a = (i * 30 * Math.PI) / 180;
    const x1 = 300 + Math.sin(a) * 150;
    const y1 = 300 - Math.cos(a) * 150;
    const x2 = 300 + Math.sin(a) * 236;
    const y2 = 300 - Math.cos(a) * 236;
    return `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" class="w-ray"/>`;
  }).join('');

  svg.innerHTML = `
    <circle cx="300" cy="300" r="292" class="w-ring"/>
    <circle cx="300" cy="300" r="280" class="w-ring w-ring--thin"/>
    <circle cx="300" cy="300" r="238" class="w-ring w-ring--dash"/>
    <circle cx="300" cy="300" r="208" class="w-ring w-ring--zodiac" pathLength="12" stroke-dasharray="0.25 0.75"/>
    <circle cx="300" cy="300" r="132" class="w-ring w-ring--thin"/>
    ${rays}
    ${ticks.join('')}`;
}

function buildFilters() {
  const host = $('#filters');
  if (!host) return;
  const defs = [{ key: 'all', label: 'Todas' }, ...Object.entries(ARCHETYPES).map(([key, value]) => ({ key, label: value.plural }))];
  host.innerHTML = defs
    .map(
      (def) => `<button class="filter${def.key === 'all' ? ' is-active' : ''}" type="button" data-filter="${def.key}" aria-pressed="${
        def.key === 'all'
      }"><span>${def.label}</span><span class="filter__count" data-filter-count="${def.key}">0</span></button>`
    )
    .join('');
}

function buildStatusFilters() {
  const host = $('#status-filters');
  if (!host) return;
  const defs = [
    { key: 'all', label: 'Todos' },
    ...Object.entries(CHARACTER_STATUS).map(([key, value]) => ({ key, label: value.plural })),
  ];
  host.innerHTML =
    '<span class="filters__label" aria-hidden="true">Estado</span>' +
    defs
      .map(
        (def) => `<button class="filter filter--status${def.key === 'all' ? ' is-active' : ''}" type="button" data-status-filter="${def.key}" aria-pressed="${
          def.key === 'all'
        }"><span>${def.label}</span><span class="filter__count" data-status-count="${def.key}">0</span></button>`
      )
      .join('');
}

// ─────────────────────────────────────────────────────────────
//  Reloj vivo (cabecera, portada y pie)
// ─────────────────────────────────────────────────────────────

let clockTimer = null;

function setDialHand(id, angle) {
  const hand = document.getElementById(id);
  if (!hand) return;
  hand.setAttribute('transform', `rotate(${angle.toFixed(2)} 110 110)`);
}

function updateClocks() {
  const now = new Date();
  const hours = now.getHours();
  const minutes = now.getMinutes();
  const seconds = now.getSeconds();

  const headerClock = $('#header-clock');
  if (headerClock) {
    const text = `${pad(hours, 2)}:${pad(minutes, 2)}:${pad(seconds, 2)}`;
    if (headerClock.textContent !== text) headerClock.textContent = text;
    headerClock.dateTime = now.toISOString();
  }

  const hourAngle = ((hours % 12) + minutes / 60) * 30;
  const minuteAngle = (minutes + (seconds + now.getMilliseconds() / 1000) / 60) * 6;
  const secondAngle = (seconds + now.getMilliseconds() / 1000) * 6;

  setDialHand('tome-hour-hand', hourAngle);
  setDialHand('tome-minute-hand', minuteAngle);
  setDialHand('tome-second-hand', secondAngle);

  const footerDate = $('#footer-date');
  const longDate = formatLongDate(now);
  if (footerDate && footerDate.dataset.day !== String(now.getDate())) {
    footerDate.dataset.day = String(now.getDate());
    footerDate.textContent = longDate;
  }

  const mobileDate = $('#mobile-menu-date');
  if (mobileDate) mobileDate.textContent = formatChronicleDate(now);
}

function startClock() {
  updateClocks();
  const tick = () => {
    updateClocks();
    clockTimer = window.setTimeout(tick, 1000 - (Date.now() % 1000) + 12);
  };
  window.clearTimeout(clockTimer);
  clockTimer = window.setTimeout(tick, 1000 - (Date.now() % 1000) + 12);
}

// ─────────────────────────────────────────────────────────────
//  Apertura del códice e introducción de la portada
// ─────────────────────────────────────────────────────────────

const loaderState = { value: 0 };
let loaderStatus = '';

function paintLoader(value) {
  const clamped = clamp(value, 0, 100);
  const count = $('#loader-count');
  const status = $('#loader-status');
  if (count) count.textContent = String(Math.round(clamped));

  let nextStatus = 'Abriendo el códice';
  if (clamped >= 90) nextStatus = 'El libro está abierto';
  else if (clamped >= 62) nextStatus = 'Despertando las horas';
  else if (clamped >= 30) nextStatus = 'Afinando las agujas';

  if (status && nextStatus !== loaderStatus) {
    loaderStatus = nextStatus;
    status.textContent = nextStatus;
  }
}

function prepHeroIntro() {
  gsap.set('.site-header', { autoAlpha: 0, y: -26 });
  gsap.set('.hero__eyebrow, .hero__sub, .hero__lede, .hero__actions, .hero__meta', { autoAlpha: 0, y: 22 });
  gsap.set('.hero__scroll', { autoAlpha: 0 });
  gsap.set('.hero__word', { autoAlpha: 0, yPercent: 118, rotateX: -65, transformPerspective: 900 });
  gsap.set('.astrolabe', { autoAlpha: 0, scale: 0.78, rotation: -26 });
  gsap.set('.tome-intro', { autoAlpha: 0, y: 80, rotationY: -34, rotationX: 10 });
  gsap.set('.gear', { autoAlpha: 0, scale: 0.45 });
  gsap.set('.float-chip', { autoAlpha: 0, scale: 0.72, y: 14 });
}

function playHeroIntro() {
  const tl = gsap.timeline({
    defaults: { ease: 'power4.out' },
    onComplete: () => ScrollTrigger.refresh(),
  });

  tl.to('.site-header', { autoAlpha: 1, y: 0, duration: 0.9, ease: 'power3.out' }, 0)
    .to('.hero__eyebrow', { autoAlpha: 1, y: 0, duration: 0.7 }, 0.05)
    .to('.hero__word', { autoAlpha: 1, yPercent: 0, rotateX: 0, duration: 1.25, stagger: 0.11 }, 0.12)
    .to('.hero__sub', { autoAlpha: 1, y: 0, duration: 0.85 }, 0.62)
    .to('.hero__lede', { autoAlpha: 1, y: 0, duration: 0.85 }, 0.72)
    .to('.hero__actions', { autoAlpha: 1, y: 0, duration: 0.85 }, 0.84)
    .to('.hero__meta', { autoAlpha: 1, y: 0, duration: 0.85 }, 0.94)
    .to('.hero__scroll', { autoAlpha: 1, duration: 0.7 }, 1.15)
    .to('.astrolabe', { autoAlpha: 1, scale: 1, rotation: 0, duration: 1.9, ease: 'power3.out' }, 0.18)
    .to('.tome-intro', { autoAlpha: 1, y: 0, rotationY: 0, rotationX: 0, duration: 1.55, ease: 'power4.out' }, 0.36)
    .to('.gear', { autoAlpha: 1, scale: 1, duration: 0.9, stagger: 0.1, ease: 'power3.out' }, 0.7)
    .to('.float-chip', { autoAlpha: 1, scale: 1, y: 0, duration: 0.65, stagger: 0.11, ease: 'back.out(2)' }, 1.15);

  return tl;
}

function runLoader() {
  const loader = $('#loader');
  if (!loader) return Promise.resolve();
  window.clearTimeout(window.__horariumFailsafe);

  loaderStatus = '';
  loaderState.value = 0;
  paintLoader(0);
  prepHeroIntro();

  return new Promise((resolve) => {
    const tl = gsap.timeline({
      defaults: { ease: 'none' },
      onComplete: () => {
        loader.style.display = 'none';
        resolve();
      },
    });

    tl.to(loaderState, {
      value: 100,
      duration: 1.55,
      ease: 'power2.inOut',
      onUpdate: () => paintLoader(loaderState.value),
    }, 0)
      .fromTo('#loader-bar', { scaleX: 0 }, { scaleX: 1, duration: 1.55, ease: 'power2.inOut', transformOrigin: 'left center' }, 0)
      .fromTo('.loader__ring-dash', { rotation: 0 }, { rotation: 180, duration: 1.55, ease: 'power1.inOut', svgOrigin: '100 100' }, 0)
      .fromTo('.loader__hand--hour', { rotation: 0 }, { rotation: 300, duration: 1.55, ease: 'power2.inOut', svgOrigin: '100 100' }, 0)
      .fromTo('.loader__hand--minute', { rotation: 0 }, { rotation: 660, duration: 1.55, ease: 'power2.inOut', svgOrigin: '100 100' }, 0)
      .fromTo('.loader__hand--second', { rotation: 0 }, { rotation: 1080, duration: 1.55, ease: 'power1.inOut', svgOrigin: '100 100' }, 0)
      .fromTo('.loader__clock', { scale: 0.86, autoAlpha: 0 }, { scale: 1, autoAlpha: 1, duration: 0.8, ease: 'power3.out' }, 0)
      .to('.loader__clock', { scale: 1.06, duration: 0.75, ease: 'power1.inOut' }, 0.8)
      .to('.loader__content', { autoAlpha: 0, y: -22, duration: 0.32, ease: 'power2.in' }, '+=0.08')
      .addLabel('open')
      .to('.loader__panel--left', { xPercent: -101, duration: 1.08, ease: 'power4.inOut' }, 'open')
      .to('.loader__panel--right', { xPercent: 101, duration: 1.08, ease: 'power4.inOut' }, 'open')
      .add(playHeroIntro(), 'open+=0.24')
      .call(() => { loader.style.display = 'none'; }, null, 'open+=1.1');
  });
}

// ─────────────────────────────────────────────────────────────
//  Scroll suave, navegación y sección activa
// ─────────────────────────────────────────────────────────────

function initSmoothScroll() {
  if (reduceMotion || lenis) return;
  lenis = new Lenis({
    lerp: 0.09,
    wheelMultiplier: 0.95,
    smoothWheel: true,
    touchMultiplier: 1.4,
  });

  lenis.on('scroll', ScrollTrigger.update);
  gsap.ticker.add((time) => {
    if (lenis) lenis.raf(time * 1000);
  });
  gsap.ticker.lagSmoothing(0);
}

function scrollToTarget(target, onComplete) {
  if (!target) return;
  const isTop = target.id === 'portada';

  if (lenis && !reduceMotion) {
    lenis.scrollTo(target, {
      offset: isTop ? 0 : -42,
      duration: isTop ? 1.6 : 1.45,
      easing: (t) => 1 - Math.pow(1 - t, 4),
      onComplete,
    });
  } else {
    const top = target.getBoundingClientRect().top + window.scrollY - (isTop ? 0 : 62);
    window.scrollTo({ top: Math.max(0, top), behavior: reduceMotion ? 'auto' : 'smooth' });
    if (onComplete) window.setTimeout(onComplete, reduceMotion ? 0 : 500);
  }
}

function setActiveSection(id) {
  if (!id || state.activeSection === id) return;
  state.activeSection = id;
  $$('[data-nav]').forEach((link) => link.classList.toggle('is-active', link.dataset.nav === id));
  $$('[data-rail]').forEach((link) => {
    const active = link.dataset.rail === id;
    link.classList.toggle('is-active', active);
    if (active) link.setAttribute('aria-current', 'true');
    else link.removeAttribute('aria-current');
  });
}

function initSectionSpy() {
  $$('[data-section]').forEach((section) => {
    ScrollTrigger.create({
      trigger: section,
      start: 'top 45%',
      end: 'bottom 45%',
      onToggle: (self) => {
        if (self.isActive) setActiveSection(section.dataset.section);
      },
    });
  });
}

function onWindowScroll() {
  const doc = document.documentElement;
  const max = doc.scrollHeight - window.innerHeight;
  const y = window.scrollY || doc.scrollTop || 0;
  const header = $('#site-header');
  if (header) header.classList.toggle('is-scrolled', y > 36);

  const bar = $('#scroll-progress-bar');
  if (bar) {
    const progress = max > 0 ? clamp(y / max, 0, 1) : 0;
    bar.style.transform = `scaleX(${progress.toFixed(4)})`;
  }
}

// ─────────────────────────────────────────────────────────────
//  Menú móvil
// ─────────────────────────────────────────────────────────────

let menuOpen = false;

function openMenu() {
  if (menuOpen) return;
  const menu = $('#mobile-menu');
  const toggle = $('#menu-toggle');
  if (!menu || !toggle) return;

  menuOpen = true;
  menu.classList.add('is-open');
  menu.setAttribute('aria-hidden', 'false');
  toggle.setAttribute('aria-expanded', 'true');
  toggle.setAttribute('aria-label', 'Cerrar índice del códice');
  document.body.classList.add('menu-open');
  if (lenis) lenis.stop();

  if (reduceMotion) {
    gsap.set(menu, { autoAlpha: 1 });
  } else {
    gsap.killTweensOf([menu, ...$$('.mobile-menu__nav a', menu), ...$$('.eyebrow, .mobile-menu__account, .mobile-menu__foot', menu)]);
    gsap.fromTo(menu, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.38, ease: 'power2.out' });
    gsap.fromTo(
      $$('.mobile-menu__nav a', menu),
      { autoAlpha: 0, y: 36, rotateX: -24 },
      { autoAlpha: 1, y: 0, rotateX: 0, duration: 0.65, stagger: 0.07, delay: 0.1, ease: 'power3.out' }
    );
    gsap.fromTo(
      $$('.eyebrow, .mobile-menu__account, .mobile-menu__foot', menu),
      { autoAlpha: 0 },
      { autoAlpha: 1, duration: 0.5, stagger: 0.08, delay: 0.24, ease: 'power2.out' }
    );
  }

  window.setTimeout(() => {
    if (menuOpen) $('.mobile-menu__nav a', menu)?.focus({ preventScroll: true });
  }, 260);
}

function closeMenu(immediate = false) {
  if (!menuOpen) return;
  const menu = $('#mobile-menu');
  const toggle = $('#menu-toggle');
  if (!menu || !toggle) return;

  // Devuelve el foco antes de ocultar el panel a tecnologías de asistencia.
  const active = document.activeElement;
  if (active && menu.contains(active)) {
    if (toggle.offsetParent !== null) toggle.focus({ preventScroll: true });
    else active.blur?.();
  }

  menuOpen = false;
  menu.classList.remove('is-open');
  menu.setAttribute('aria-hidden', 'true');
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-label', 'Abrir índice del códice');
  document.body.classList.remove('menu-open');
  if (!document.body.classList.contains('modal-open') && lenis) lenis.start();

  if (reduceMotion || immediate) {
    gsap.killTweensOf(menu);
    gsap.set(menu, { autoAlpha: 0 });
  } else {
    gsap.killTweensOf(menu);
    gsap.to(menu, { autoAlpha: 0, duration: 0.32, ease: 'power2.in' });
  }
}

function initMenu() {
  const toggle = $('#menu-toggle');
  if (!toggle) return;
  toggle.addEventListener('click', () => {
    if (menuOpen) closeMenu();
    else openMenu();
  });

  window.addEventListener('resize', () => {
    if (window.innerWidth > 1080 && menuOpen) closeMenu(true);
  });
}

// ─────────────────────────────────────────────────────────────
//  Tic-tac opcional (Web Audio, apagado por defecto)
// ─────────────────────────────────────────────────────────────

let audioCtx = null;
let soundOn = false;
let tickTimer = null;
let tickParity = false;

function ensureAudio() {
  const AudioCtor = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtor) return null;
  if (!audioCtx) audioCtx = new AudioCtor();
  if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  return audioCtx;
}

function playTick() {
  if (!audioCtx || !soundOn) return;
  const ctx = audioCtx;
  const t = ctx.currentTime + 0.01;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const filter = ctx.createBiquadFilter();

  osc.type = 'triangle';
  osc.frequency.setValueAtTime(tickParity ? 640 : 860, t);
  osc.frequency.exponentialRampToValueAtTime(tickParity ? 170 : 230, t + 0.055);

  filter.type = 'lowpass';
  filter.frequency.value = 1800;

  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(0.055, t + 0.007);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.095);

  osc.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);
  osc.start(t);
  osc.stop(t + 0.12);
  tickParity = !tickParity;
}

function initSound() {
  const button = $('#sound-toggle');
  if (!button) return;

  button.addEventListener('click', () => {
    if (!soundOn) {
      const ctx = ensureAudio();
      if (!ctx) {
        showToast('Este navegador no permite reproducir el tic-tac.');
        return;
      }
      soundOn = true;
      tickParity = false;
      playTick();
      window.clearInterval(tickTimer);
      tickTimer = window.setInterval(playTick, 1000);
      button.classList.add('is-on');
      button.setAttribute('aria-pressed', 'true');
      button.setAttribute('aria-label', 'Desactivar el tic-tac del reloj');
      showToast('El tic-tac del reloj está activado.');
    } else {
      soundOn = false;
      window.clearInterval(tickTimer);
      button.classList.remove('is-on');
      button.setAttribute('aria-pressed', 'false');
      button.setAttribute('aria-label', 'Activar el tic-tac del reloj');
      showToast('Silencio en el códice. El reloj sigue girando.');
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (!audioCtx) return;
    if (document.hidden) audioCtx.suspend().catch(() => {});
    else if (soundOn) audioCtx.resume().catch(() => {});
  });
}

// ─────────────────────────────────────────────────────────────
//  Cursor personalizado y botones magnéticos
// ─────────────────────────────────────────────────────────────

function initCursor() {
  if (!finePointer || reduceMotion) return;
  const ring = $('#cursor-ring');
  const dot = $('#cursor-dot');
  const label = $('#cursor-label');
  if (!ring || !dot || !label) return;

  root.classList.add('has-cursor');
  gsap.set([ring, dot], { xPercent: -50, yPercent: -50, autoAlpha: 0 });
  gsap.set(ring, { x: window.innerWidth / 2, y: window.innerHeight / 2 });
  gsap.set(dot, { x: window.innerWidth / 2, y: window.innerHeight / 2 });

  const ringX = gsap.quickTo(ring, 'x', { duration: 0.42, ease: 'power3.out' });
  const ringY = gsap.quickTo(ring, 'y', { duration: 0.42, ease: 'power3.out' });
  const dotX = gsap.quickTo(dot, 'x', { duration: 0.11, ease: 'power2.out' });
  const dotY = gsap.quickTo(dot, 'y', { duration: 0.11, ease: 'power2.out' });

  let ringShown = false;
  const show = () => {
    if (ringShown) return;
    ringShown = true;
    gsap.to([ring, dot], { autoAlpha: 1, duration: 0.25, overwrite: 'auto' });
  };
  const hide = () => {
    ringShown = false;
    gsap.to([ring, dot], { autoAlpha: 0, duration: 0.2, overwrite: 'auto' });
  };

  const lastPointer = { x: 0, y: 0 };
  window.addEventListener('pointermove', (event) => {
    if (event.pointerType === 'touch') return;
    lastPointer.x = event.clientX;
    lastPointer.y = event.clientY;
    show();
    ringX(event.clientX);
    ringY(event.clientY);
    dotX(event.clientX);
    dotY(event.clientY);
  });
  document.addEventListener('mouseleave', hide);
  document.addEventListener('mouseenter', () => {
    if (lastPointer.x || lastPointer.y) show();
  });

  const interactiveSelector =
    'a, button, input, textarea, select, [role="button"], [data-cursor], .seal-card, .wheel__hour, .char-card';

  document.addEventListener('pointerover', (event) => {
    const target = event.target.closest?.(interactiveSelector);
    if (!target) return;
    const text = target.dataset?.cursor || '';
    if (text) {
      label.textContent = text;
      ring.classList.add('has-label');
      dot.classList.add('is-hidden');
      gsap.to(ring, { scale: 1, duration: 0.35, ease: 'power3.out', overwrite: 'auto' });
    } else {
      ring.classList.remove('has-label');
      label.textContent = '';
      gsap.to(ring, { scale: 1.55, backgroundColor: 'rgba(212,175,55,0.10)', duration: 0.35, ease: 'power3.out', overwrite: 'auto' });
      gsap.to(dot, { scale: 0.6, duration: 0.3, overwrite: 'auto' });
    }
  });

  document.addEventListener('pointerout', (event) => {
    const target = event.target.closest?.(interactiveSelector);
    if (!target) return;
    if (event.relatedTarget && target.contains(event.relatedTarget)) return;
    ring.classList.remove('has-label');
    label.textContent = '';
    dot.classList.remove('is-hidden');
    gsap.to(ring, { scale: 1, backgroundColor: 'rgba(212,175,55,0)', duration: 0.35, ease: 'power3.out', overwrite: 'auto' });
    gsap.to(dot, { scale: 1, duration: 0.3, overwrite: 'auto' });
  });

  window.addEventListener('pointerdown', () => gsap.to(ring, { scale: 0.82, duration: 0.18, overwrite: 'auto' }));
  window.addEventListener('pointerup', () => {
    gsap.to(ring, {
      scale: ring.classList.contains('has-label') ? 1 : 1,
      duration: 0.25,
      ease: 'power3.out',
      overwrite: 'auto',
    });
  });
}

function initMagnetic() {
  if (!finePointer || reduceMotion) return;
  const selector = '.btn, .icon-btn, .filter, .sound-toggle, .menu-toggle, .modal__close, .brand';

  document.addEventListener('pointermove', (event) => {
    const el = event.target.closest?.(selector);
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const relX = (event.clientX - rect.left) / rect.width - 0.5;
    const relY = (event.clientY - rect.top) / rect.height - 0.5;
    el.style.setProperty('--mx', `${(relX * 7).toFixed(2)}px`);
    el.style.setProperty('--my', `${(relY * 5).toFixed(2)}px`);
  });

  document.addEventListener('pointerout', (event) => {
    const el = event.target.closest?.(selector);
    if (!el) return;
    if (event.relatedTarget && el.contains(event.relatedTarget)) return;
    el.style.setProperty('--mx', '0px');
    el.style.setProperty('--my', '0px');
  });
}

// ─────────────────────────────────────────────────────────────
//  Portada: inclinación 3D del libro y polvo dorado
// ─────────────────────────────────────────────────────────────

let heroTick = null;

function initHero() {
  if (!finePointer || reduceMotion) return;
  const visual = $('#hero-visual');
  const tomeTilt = $('#tome-tilt');
  const orbit = $('.hero__orbit-wrap');
  if (!visual || !tomeTilt || !orbit) return;

  const rotY = gsap.quickTo(tomeTilt, 'rotationY', { duration: 0.95, ease: 'power3.out' });
  const rotX = gsap.quickTo(tomeTilt, 'rotationX', { duration: 0.95, ease: 'power3.out' });
  const shiftX = gsap.quickTo(orbit, 'x', { duration: 1.1, ease: 'power3.out' });
  const shiftY = gsap.quickTo(orbit, 'y', { duration: 1.1, ease: 'power3.out' });

  visual.addEventListener('pointermove', (event) => {
    const rect = visual.getBoundingClientRect();
    const x = clamp((event.clientX - rect.left) / rect.width - 0.5, -0.5, 0.5);
    const y = clamp((event.clientY - rect.top) / rect.height - 0.5, -0.5, 0.5);
    rotY(x * 26);
    rotX(-y * 18);
    shiftX(-x * 18);
    shiftY(-y * 12);
  });

  visual.addEventListener('pointerleave', () => {
    rotY(0);
    rotX(0);
    shiftX(0);
    shiftY(0);
  });
}

function initDust() {
  if (reduceMotion) return;
  const canvas = $('#dust');
  const hero = $('#portada');
  if (!canvas || !hero) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  let width = 0;
  let height = 0;
  let dpr = 1;
  let particles = [];
  let raf = null;
  let inView = true;

  const random = (min, max) => min + Math.random() * (max - min);

  function makeParticle(initial = false) {
    return {
      x: Math.random() * width,
      y: initial ? Math.random() * height : height + 12,
      r: random(0.5, 2.1),
      vx: random(-0.10, 0.16),
      vy: random(-0.32, -0.07),
      alpha: random(0.14, 0.62),
      phase: Math.random() * Math.PI * 2,
      speed: random(0.0005, 0.0014),
      drift: random(0.05, 0.28),
      big: Math.random() > 0.9,
    };
  }

  function resize() {
    const rect = hero.getBoundingClientRect();
    width = rect.width;
    height = rect.height;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const count = clamp(Math.floor((width * height) / 16500), 34, 96);
    particles = Array.from({ length: count }, () => makeParticle(true));
  }

  function draw(time) {
    ctx.clearRect(0, 0, width, height);
    ctx.globalCompositeOperation = 'lighter';

    for (const p of particles) {
      p.x += p.vx + Math.sin(time * p.speed + p.phase) * p.drift * 0.08;
      p.y += p.vy;

      if (p.y < -16) {
        p.y = height + 12;
        p.x = Math.random() * width;
      }
      if (p.x < -20) p.x = width + 10;
      if (p.x > width + 20) p.x = -10;

      const twinkle = 0.55 + 0.45 * Math.sin(time * p.speed * 2.2 + p.phase);
      const alpha = p.alpha * twinkle;

      if (p.big) {
        const gradient = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r * 5);
        gradient.addColorStop(0, `rgba(255, 236, 176, ${alpha * 0.85})`);
        gradient.addColorStop(0.4, `rgba(212, 175, 55, ${alpha * 0.28})`);
        gradient.addColorStop(1, 'rgba(212, 175, 55, 0)');
        ctx.fillStyle = gradient;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r * 5, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = `rgba(248, 227, 161, ${alpha})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.globalCompositeOperation = 'source-over';
    raf = window.requestAnimationFrame(draw);
  }

  function start() {
    if (raf === null && inView && !document.hidden) raf = window.requestAnimationFrame(draw);
  }

  function stop() {
    if (raf !== null) {
      window.cancelAnimationFrame(raf);
      raf = null;
    }
  }

  resize();
  start();

  let resizeTimer = null;
  window.addEventListener('resize', () => {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      resize();
    }, 180);
  });

  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(
      (entries) => {
        inView = entries[0]?.isIntersecting ?? true;
        if (inView) start();
        else stop();
      },
      { threshold: 0.02 }
    );
    observer.observe(hero);
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stop();
    else start();
  });
}

// ─────────────────────────────────────────────────────────────
//  Rueda de las Horas
// ─────────────────────────────────────────────────────────────

function buildWheel() {
  const host = $('#wheel-numerals');
  if (!host) return;

  host.innerHTML = currentHours()
    .map(
      (hour) =>
        `<button class="wheel__hour" type="button" data-hour="${hour.n}" style="--a: ${(hour.n % 12) * 30}deg" aria-label="Hora ${escapeHTML(
          hour.roman
        )}: ${escapeHTML(hour.name)}" aria-pressed="false" data-cursor="Hora ${escapeHTML(hour.roman)}"><span>${escapeHTML(hour.roman)}</span></button>`
    )
    .join('');
}

function updateHourInfo(hour) {
  const archetype = ARCHETYPES[hour.archetype] || ARCHETYPES.soberano;
  const roman = hour.roman || ROMANS[hour.n - 1] || String(hour.n);
  const kicker = $('#hour-kicker');
  const count = $('#hour-count');
  const name = $('#hour-name');
  const text = $('#hour-text');
  const tag = $('#hour-archetype');
  const hub = $('#wheel-hub-roman');

  if (kicker) kicker.textContent = `HORA ${roman} DE XII`;
  if (count) count.textContent = `${pad(hour.n, 2)} / 12`;
  if (name) name.textContent = hour.name;
  if (text) text.textContent = hour.text;
  if (tag) tag.textContent = archetype.label;
  if (hub) hub.textContent = roman;
}

function animateHourInfo(hour) {
  if (reduceMotion) {
    updateHourInfo(hour);
    return;
  }
  const elements = ['#hour-kicker', '#hour-count', '#hour-name', '#hour-text', '#hour-archetype']
    .map((selector) => $(selector))
    .filter(Boolean);
  if (!elements.length) {
    updateHourInfo(hour);
    return;
  }

  if (infoTl) infoTl.kill();
  infoTl = gsap.timeline();
  infoTl
    .to(elements, { autoAlpha: 0, y: 9, duration: 0.16, stagger: 0.025, ease: 'power2.in', overwrite: true })
    .add(() => updateHourInfo(hour))
    .fromTo(
      elements,
      { autoAlpha: 0, y: 15 },
      { autoAlpha: 1, y: 0, duration: 0.48, stagger: 0.055, ease: 'power3.out', overwrite: true },
      '<'
    );
}

function selectHour(value, { animate = true } = {}) {
  const hourNumber = ((Math.round(Number(value)) - 1 + 12) % 12) + 1;
  state.hour = hourNumber;
  const hour = hourByNumber(hourNumber);
  if (!hour) return;

  $$('.wheel__hour').forEach((button) => {
    const active = Number(button.dataset.hour) === hourNumber;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', active ? 'true' : 'false');
  });

  const hand = $('#wheel-hand');
  if (hand) {
    const angle = (hourNumber % 12) * 30;
    if (animate && !reduceMotion) {
      gsap.to(hand, { rotation: angle, duration: 1.15, ease: 'power4.inOut', overwrite: true });
    } else {
      gsap.set(hand, { rotation: angle });
    }
  }

  if (animate) animateHourInfo(hour);
  else updateHourInfo(hour);
}

function initHours() {
  const wheel = $('#wheel');
  const host = $('#wheel-numerals');
  if (!wheel || !host) return;

  const now = new Date();
  const currentHour = now.getHours() % 12 || 12;
  selectHour(currentHour, { animate: false });

  host.addEventListener('click', (event) => {
    const button = event.target.closest?.('.wheel__hour');
    if (!button) return;
    selectHour(Number(button.dataset.hour));
  });

  $('#hour-prev')?.addEventListener('click', () => {
    selectHour(state.hour - 1);
    $(`.wheel__hour[data-hour="${state.hour}"]`)?.focus({ preventScroll: true });
  });

  $('#hour-next')?.addEventListener('click', () => {
    selectHour(state.hour + 1);
    $(`.wheel__hour[data-hour="${state.hour}"]`)?.focus({ preventScroll: true });
  });

  wheel.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      event.preventDefault();
      selectHour(state.hour + 1);
      $(`.wheel__hour[data-hour="${state.hour}"]`)?.focus({ preventScroll: true });
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      event.preventDefault();
      selectHour(state.hour - 1);
      $(`.wheel__hour[data-hour="${state.hour}"]`)?.focus({ preventScroll: true });
    }
  });
}

// ─────────────────────────────────────────────────────────────
//  Sellos del códice (tarjetas 3D)
// ─────────────────────────────────────────────────────────────

function initSeals() {
  $$('[data-flip]').forEach((card) => {
    const toggle = () => {
      const flipped = card.classList.toggle('is-flipped');
      card.setAttribute('aria-pressed', String(flipped));
      card.classList.remove('is-tilting');
      card.style.setProperty('--rx', '0deg');
      card.style.setProperty('--ry', '0deg');
    };

    card.addEventListener('click', toggle);
    card.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        toggle();
      }
    });

    card.addEventListener('pointerenter', () => {
      if (finePointer && !reduceMotion && !card.classList.contains('is-flipped')) {
        card.classList.add('is-tilting');
      }
    });

    card.addEventListener('pointermove', (event) => {
      if (!finePointer || reduceMotion || card.classList.contains('is-flipped')) return;
      const rect = card.getBoundingClientRect();
      const x = (event.clientX - rect.left) / rect.width - 0.5;
      const y = (event.clientY - rect.top) / rect.height - 0.5;
      card.style.setProperty('--ry', `${(x * 13).toFixed(2)}deg`);
      card.style.setProperty('--rx', `${(-y * 13).toFixed(2)}deg`);
    });

    card.addEventListener('pointerleave', () => {
      card.classList.remove('is-tilting');
      card.style.setProperty('--rx', '0deg');
      card.style.setProperty('--ry', '0deg');
    });
  });
}

// ─────────────────────────────────────────────────────────────
//  Archivo de almas (códice estático)
// ─────────────────────────────────────────────────────────────

function refreshScrollTriggersSoon() {
  window.clearTimeout(refreshScrollTriggersSoon.timer);
  refreshScrollTriggersSoon.timer = window.setTimeout(() => {
    if (typeof ScrollTrigger !== 'undefined') ScrollTrigger.refresh();
  }, 80);
}

function getVisibleCharacters() {
  const tokens = stripAccents(state.query.trim()).split(/\s+/).filter(Boolean);

  return state.characters
    .map((character, index) => ({ character, folio: index + 1 }))
    .filter(({ character }) => {
      if (state.filter !== 'all' && character.archetype !== state.filter) return false;
      if (state.statusFilter !== 'all' && normalizeStatus(character.estado) !== state.statusFilter) return false;
      if (!tokens.length) return true;
      const haystack = stripAccents(
        [
          character.name,
          character.epithet,
          character.era,
          statusLabel(character.estado),
          ARCHETYPES[character.archetype]?.label || '',
          SIGILS[character.sigil]?.label || '',
          character.history,
          character.legacy,
          character.rasgo,
          character.poder,
          character.line_name,
          character.hour ? hourLabel(character.hour) : '',
        ].join(' ')
      );
      return tokens.every((token) => haystack.includes(token));
    })
    .reverse();
}

function characterCardMarkup(character, folio, index) {
  const archetype = ARCHETYPES[character.archetype] || { label: character.archetype };
  const sigil = SIGILS[character.sigil] || SIGILS.sol;
  const source = character.legacy || character.history || 'Expediente sellado. La historia aún aguarda ser leída.';
  const excerpt = source.length > 170 ? `${source.slice(0, 166).trimEnd()}…` : source;
  const footMeta = character.hour ? hourLabel(character.hour) : character.era;

  return `<article class="char-card" data-id="${escapeHTML(character.id)}" data-cursor="Abrir" tabindex="0" role="button" aria-label="Abrir expediente de ${escapeHTML(character.name)}" style="--i: ${index}">
    <span class="char-card__edge" aria-hidden="true"></span>
    <header class="char-card__head">
      <span class="char-card__folio">Expediente ${pad(folio)}</span>
      <span class="char-card__era">${escapeHTML(character.era)}</span>
    </header>
    <div class="char-card__crest">
      <span class="char-card__sigil">${sigil.svg}</span>
      <span class="char-card__sello">Sello de ${escapeHTML(String(sigil.label || '').toLowerCase())}</span>
    </div>
    <span class="char-card__arch">${escapeHTML(archetype.label)}</span>
    <h3 class="char-card__name">${escapeHTML(character.name)}</h3>
    <p class="char-card__epithet">${character.epithet ? escapeHTML(character.epithet) : 'Sin epíteto'}</p>
    <p class="char-card__excerpt">${escapeHTML(excerpt)}</p>
    <footer class="char-card__foot">
      <span class="char-card__meta">
        <span class="char-card__date">${statusBadgeMarkup(character.estado, 'status-badge--sm')}</span>
        <span class="char-card__by">${escapeHTML(footMeta)}</span>
      </span>
      <span class="char-card__open">Abrir expediente
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
      </span>
    </footer>
  </article>`;
}

function renderArchive({ animateNew = null } = {}) {
  const total = state.characters.length;
  const emptyState = $('#empty-state');
  const grid = $('#character-grid');
  const noResults = $('#no-results');
  if (!emptyState || !grid || !noResults) return;

  $$('[data-total-count]').forEach((node) => {
    node.textContent = String(total);
  });

  const countText = $('#archive-count-text');
  if (countText) {
    countText.textContent = total === 0 ? '0 almas en el códice' : total === 1 ? '1 alma en el códice' : `${total} almas en el códice`;
  }

  const descTail = $('#archive-desc-tail');
  if (descTail) {
    descTail.innerHTML =
      total === 0
        ? 'Por ahora, el códice contiene una sola verdad: <strong>aún no hay ningún expediente.</strong>'
        : total === 1
          ? 'Una sola alma habita el códice: <strong>su folio ya tiene historia.</strong>'
          : 'Cada alma ocupa un folio: <strong>el códice guarda su memoria.</strong>';
  }

  const counts = { all: total, soberano: 0, errante: 0, oraculo: 0, sombra: 0 };
  const statusCounts = { all: total, vivo: 0, muerto: 0, desconocido: 0 };
  state.characters.forEach((character) => {
    counts[character.archetype] = (counts[character.archetype] || 0) + 1;
    const estado = normalizeStatus(character.estado);
    statusCounts[estado] = (statusCounts[estado] || 0) + 1;
  });

  $$('#filters .filter').forEach((button) => {
    const key = button.dataset.filter || 'all';
    const active = key === state.filter;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', active ? 'true' : 'false');
    const badge = $('[data-filter-count]', button);
    if (badge) badge.textContent = String(counts[key] ?? 0);
  });

  $$('#status-filters .filter').forEach((button) => {
    const key = button.dataset.statusFilter || 'all';
    const active = key === state.statusFilter;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', active ? 'true' : 'false');
    const badge = $('[data-status-count]', button);
    if (badge) badge.textContent = String(statusCounts[key] ?? 0);
  });

  const visible = getVisibleCharacters();
  const hasCharacters = total > 0;
  const hasVisible = hasCharacters && visible.length > 0;

  emptyState.hidden = hasCharacters;
  grid.hidden = !hasVisible;
  noResults.hidden = !(hasCharacters && !hasVisible);

  if (hasVisible) {
    grid.innerHTML = visible.map(({ character, folio }, index) => characterCardMarkup(character, folio, index)).join('');

    if (animateNew) {
      const card = grid.querySelector(`[data-id="${typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(animateNew) : animateNew}"]`);
      if (card && !reduceMotion) {
        gsap.fromTo(
          card,
          { autoAlpha: 0, y: 44, scale: 0.94, rotateX: -9, transformPerspective: 900 },
          {
            autoAlpha: 1,
            y: 0,
            scale: 1,
            rotateX: 0,
            duration: 0.9,
            ease: 'power3.out',
            onComplete: () => gsap.set(card, { clearProps: 'transform,opacity,visibility' }),
          }
        );
      }
    }
  } else {
    grid.innerHTML = '';
  }

  if (hasCharacters && !hasVisible) {
    const title = $('h3', noResults);
    if (title) {
      title.textContent = state.query.trim() ? `No hay rastro de «${state.query.trim()}».` : 'Ninguna alma habita esta cámara.';
    }
  }

  refreshScrollTriggersSoon();
}

function initCardTilt() {
  if (!finePointer || reduceMotion) return;

  document.addEventListener('pointermove', (event) => {
    const card = event.target.closest?.('.char-card');
    if (!card) return;
    const rect = card.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width - 0.5;
    const y = (event.clientY - rect.top) / rect.height - 0.5;
    card.style.setProperty('--ry', `${(x * 8).toFixed(2)}deg`);
    card.style.setProperty('--rx', `${(-y * 8).toFixed(2)}deg`);
    card.style.setProperty('--lift', '-6px');
  });

  document.addEventListener('pointerout', (event) => {
    const card = event.target.closest?.('.char-card');
    if (!card) return;
    if (event.relatedTarget && card.contains(event.relatedTarget)) return;
    card.style.setProperty('--ry', '0deg');
    card.style.setProperty('--rx', '0deg');
    card.style.setProperty('--lift', '0px');
  });
}

// ─────────────────────────────────────────────────────────────
//  Modales (gestión de foco, scroll bloqueado y transiciones)
// ─────────────────────────────────────────────────────────────

const modalState = { active: null, lastFocus: null };

function getFocusable(container) {
  return $$(
    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    container
  ).filter((element) => element.offsetParent !== null || element === document.activeElement);
}

function openModal(modal, focusTarget = null) {
  if (!modal) return;
  if (modalState.active && modalState.active !== modal) closeModal(true, true);
  if (!modalState.active) modalState.lastFocus = document.activeElement;
  modalState.active = modal;

  if (menuOpen) closeMenu(true);
  modal.hidden = false;
  document.body.classList.add('modal-open');
  if (lenis) lenis.stop();

  const scroller = $('.modal__scroll', modal);
  if (scroller) scroller.scrollTop = 0;
  const dialog = $('.modal__dialog', modal);

  if (!reduceMotion) {
    gsap.killTweensOf([modal, dialog]);
    // La visibilidad es inmediata (solo se anima la opacidad) para que el foco
    // pueda entrar en el diálogo aunque el navegador posponga la animación.
    gsap.set(modal, { opacity: 0, visibility: 'visible' });
    gsap.set(dialog, { opacity: 0, visibility: 'visible', y: 46, scale: 0.95 });
    gsap.to(modal, { opacity: 1, duration: 0.32, ease: 'power2.out' });
    gsap.to(dialog, {
      opacity: 1,
      y: 0,
      scale: 1,
      duration: 0.58,
      delay: 0.04,
      ease: 'power3.out',
      onComplete: () => refreshScrollTriggersSoon(),
    });
  } else {
    gsap.set([modal, dialog], { clearProps: 'all' });
  }

  window.setTimeout(() => {
    if (modalState.active !== modal) return;
    const target = focusTarget ? $(focusTarget, modal) : null;
    (target || getFocusable(dialog)[0] || dialog).focus({ preventScroll: true });
  }, reduceMotion ? 0 : 130);
}

function finishCloseModal(modal, skipRestore = false) {
  if (modalState.active === modal) return;
  modal.hidden = true;
  gsap.set($('.modal__dialog', modal), { clearProps: 'all' });
  gsap.set(modal, { clearProps: 'all' });

  if (!skipRestore && modalState.lastFocus && document.contains(modalState.lastFocus)) {
    const target = modalState.lastFocus;
    if (target.offsetParent !== null) target.focus({ preventScroll: true });
  }
  if (!modalState.active) {
    modalState.lastFocus = null;
    if (!menuOpen && lenis) lenis.start();
  }
}

function closeModal(immediate = false, skipRestore = false) {
  const modal = modalState.active;
  if (!modal) return;
  modalState.active = null;
  document.body.classList.remove('modal-open');

  const dialog = $('.modal__dialog', modal);
  if (!immediate && !reduceMotion) {
    gsap.killTweensOf([modal, dialog]);
    gsap.to(dialog, { autoAlpha: 0, y: 26, scale: 0.97, duration: 0.24, ease: 'power2.in' });
    gsap.to(modal, {
      autoAlpha: 0,
      duration: 0.28,
      delay: 0.03,
      ease: 'power2.in',
      onComplete: () => finishCloseModal(modal, skipRestore),
    });
  } else {
    finishCloseModal(modal, skipRestore);
  }
}

function trapFocus(event, modal) {
  const dialog = $('.modal__dialog', modal);
  if (!dialog) return;
  const focusable = getFocusable(dialog);
  if (!focusable.length) {
    event.preventDefault();
    dialog.focus();
    return;
  }
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  const active = document.activeElement;
  const inside = dialog.contains(active);

  if (event.shiftKey && (!inside || active === first)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (!inside || active === last)) {
    event.preventDefault();
    first.focus();
  }
}

// ─────────────────────────────────────────────────────────────
//  Expediente individual
// ─────────────────────────────────────────────────────────────

let charImageToken = 0;

function showMissingPortrait(frame, media, caption, sigil) {
  frame.dataset.state = 'missing';
  media.innerHTML = `<div class="sheet-portrait__missing">
    <span class="sheet-portrait__seal" aria-hidden="true">${sigil.svg}</span>
    <span class="sheet-portrait__missing-text">retrato no disponible</span>
  </div>`;
  if (caption) caption.textContent = 'El retrato no está disponible.';
}

function renderCharacterPortrait(character) {
  const frame = $('#char-image-frame');
  const media = $('#char-image-media');
  const caption = $('#char-image-caption');
  const token = ++charImageToken;
  if (!frame || !media) return;

  const url = character.portrait ? portraitUrl(character.portrait) : null;
  if (!url) {
    frame.hidden = true;
    frame.dataset.state = 'none';
    media.innerHTML = '';
    if (caption) caption.textContent = '';
    return;
  }

  const sigil = SIGILS[character.sigil] || SIGILS.sol;
  frame.hidden = false;
  frame.dataset.state = 'loading';
  media.innerHTML = '<span class="sheet-portrait__loading">Buscando retrato…</span>';
  if (caption) caption.textContent = 'Retrato del códice';

  const img = document.createElement('img');
  img.className = 'sheet-portrait__img';
  img.src = url;
  img.alt = `Retrato de ${character.name}`;
  img.loading = 'lazy';
  img.addEventListener('load', () => {
    if (token !== charImageToken) return;
    frame.dataset.state = 'ready';
  });
  img.addEventListener('error', () => {
    if (token !== charImageToken) return;
    showMissingPortrait(frame, media, caption, sigil);
  });
  media.innerHTML = '';
  media.appendChild(img);
}

function renderVariants(character) {
  const wrap = $('#char-variants-wrap');
  const list = $('#char-variants-list');
  if (!wrap || !list) return;
  const variants = Array.isArray(character.variantes) ? character.variantes : [];
  wrap.hidden = variants.length === 0;
  if (variants.length === 0) {
    list.innerHTML = '';
    return;
  }
  list.innerHTML = variants
    .map((variant, index) => {
      const estado = normalizeStatus(variant.estado);
      return `<button class="variant-card" type="button" data-variant-index="${index}" aria-label="Abrir variante ${escapeHTML(variant.etiqueta)}">
        <span class="variant-card__head">
          <span class="variant-card__label">${escapeHTML(variant.etiqueta)}</span>
          ${statusBadgeMarkup(estado, 'status-badge--sm')}
        </span>
        <span class="variant-card__era">${escapeHTML(variant.era || 'Por definir')}</span>
        <span class="variant-card__history">${escapeHTML(variant.historia || 'Sin historia registrada.')}</span>
      </button>`;
    })
    .join('');
}

function showMainCharacterView() {
  const mainView = $('#char-main-view');
  const variantView = $('#char-variant-view');
  if (mainView) mainView.hidden = false;
  if (variantView) variantView.hidden = true;
  const dialog = $('#char-modal .modal__dialog');
  if (dialog) dialog.setAttribute('aria-labelledby', 'char-name');
  state.viewingVariant = null;
}

function openVariantView(character, index) {
  const variant = character?.variantes?.[Number(index)];
  if (!variant) return;
  const mainView = $('#char-main-view');
  const variantView = $('#char-variant-view');
  if (!mainView || !variantView) return;

  state.viewingVariant = Number(index);
  mainView.hidden = true;
  variantView.hidden = false;

  const setText = (selector, text) => {
    const node = $(selector);
    if (node) node.textContent = text;
  };
  setText('#variant-parent', `Variante de ${character.name}`);
  setText('#variant-label', variant.etiqueta || 'Variante');
  setText('#variant-era', variant.era || 'Por definir');
  setText('#variant-history', variant.historia || 'Sin historia registrada.');
  setStatusBadge($('#variant-status'), variant.estado);

  const dialog = $('#char-modal .modal__dialog');
  if (dialog) dialog.setAttribute('aria-labelledby', 'variant-label');
  const scroller = $('#char-modal .modal__scroll');
  if (scroller) scroller.scrollTop = 0;
  $('#variant-back')?.focus({ preventScroll: true });
}

function openCharacterModal(id) {
  const modal = $('#char-modal');
  if (!modal) return;
  const index = state.characters.findIndex((character) => character.id === id);
  if (index === -1) return;
  const character = state.characters[index];
  const sigil = SIGILS[character.sigil] || SIGILS.sol;
  const archetype = ARCHETYPES[character.archetype]?.label || character.archetype;

  showMainCharacterView();

  const sigilHost = $('#char-sigil');
  if (sigilHost) sigilHost.innerHTML = sigil.svg;

  const setText = (selector, text) => {
    const node = $(selector);
    if (node) node.textContent = text;
  };

  setText('#char-folio', `EXPEDIENTE ${pad(index + 1)}`);
  setText('#char-name', character.name);
  setText('#char-epithet', character.epithet || 'Sin epíteto');
  setStatusBadge($('#char-status'), character.estado);
  setText('#char-archetype', archetype);
  setText('#char-era', character.era);

  const hourRow = $('#char-hour-row');
  const hourText = character.hour ? hourLabel(character.hour) : '';
  if (hourRow) hourRow.hidden = !hourText;
  setText('#char-hour', hourText);

  const lineRow = $('#char-line-row');
  if (lineRow) lineRow.hidden = !character.line_name;
  setText('#char-line', character.line_name || '');

  const traitRow = $('#char-trait-row');
  if (traitRow) traitRow.hidden = !character.rasgo;
  setText('#char-trait', character.rasgo || '');

  const powerRow = $('#char-power-row');
  if (powerRow) powerRow.hidden = !character.poder;
  setText('#char-power', character.poder || '');

  const storyWrap = $('#char-story-wrap');
  const story = $('#char-story');
  if (storyWrap && story) {
    storyWrap.hidden = !character.history;
    story.textContent = character.history || '';
  }

  renderVariants(character);

  const quoteWrap = $('#char-quote-wrap');
  const quote = $('#char-quote');
  if (quoteWrap && quote) {
    quoteWrap.hidden = false;
    const legacy = (character.legacy || '').trim();
    quoteWrap.classList.toggle('is-pending', !legacy);
    quote.textContent = legacy ? `«${legacy.replace(/^[«»"“”]+|[«»"“”]+$/g, '')}»` : 'Pendiente de revelar';
  }

  const relationsWrap = $('#char-relations-wrap');
  const relationsList = $('#char-relations-list');
  const relations = Array.isArray(character.relations) ? character.relations : [];
  if (relationsWrap && relationsList) {
    relationsWrap.hidden = relations.length === 0;
    relationsList.innerHTML = relations
      .map(
        (relation) =>
          `<li><b>${escapeHTML(relation.related_name || 'Alma desconocida')}</b>${relation.label ? ` · ${escapeHTML(relation.label)}` : ''}</li>`
      )
      .join('');
  }

  renderCharacterPortrait(character);

  state.viewingId = id;
  openModal(modal, '.modal__close');
}

// ─────────────────────────────────────────────────────────────
//  Eventos del archivo y de los modales
// ─────────────────────────────────────────────────────────────

function handleModalDismiss(modal) {
  if (!modal) return false;
  if (modal.id === 'char-modal') {
    state.viewingId = null;
    state.viewingVariant = null;
  }
  return true;
}

function initArchiveEvents() {
  const search = $('#archive-search');
  const filters = $('#filters');
  const statusFilters = $('#status-filters');
  const grid = $('#character-grid');
  const reset = $('#clear-filters');

  search?.addEventListener('input', () => {
    state.query = search.value;
    renderArchive();
  });

  filters?.addEventListener('click', (event) => {
    const button = event.target.closest?.('.filter');
    if (!button) return;
    state.filter = button.dataset.filter || 'all';
    renderArchive();
  });

  statusFilters?.addEventListener('click', (event) => {
    const button = event.target.closest?.('.filter');
    if (!button) return;
    state.statusFilter = button.dataset.statusFilter || 'all';
    renderArchive();
  });

  reset?.addEventListener('click', () => {
    state.filter = 'all';
    state.statusFilter = 'all';
    state.query = '';
    if (search) {
      search.value = '';
      search.focus({ preventScroll: true });
    }
    renderArchive();
  });

  grid?.addEventListener('click', (event) => {
    if (event.target.closest?.('a, button')) return;
    const card = event.target.closest?.('.char-card');
    if (card) openCharacterModal(card.dataset.id);
  });

  grid?.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const card = event.target.closest?.('.char-card');
    if (!card) return;
    event.preventDefault();
    openCharacterModal(card.dataset.id);
  });
}

function exportableCharacter(character) {
  return {
    id: character.id,
    slug: character.slug || character.id,
    name: character.name,
    epithet: character.epithet || '',
    archetype: character.archetype,
    era: character.era,
    sigil: character.sigil,
    hour: character.hour ?? null,
    estado: normalizeStatus(character.estado),
    history: character.history || '',
    legacy: character.legacy || '',
    rasgo: character.rasgo || '',
    poder: character.poder || '',
    variantes: Array.isArray(character.variantes) ? character.variantes : [],
    portrait: character.portrait || null,
    line_id: character.line_id || null,
    relations: Array.isArray(character.relations)
      ? character.relations.map((relation) => ({
          character_id: relation.character_id,
          label: relation.label || '',
        }))
      : [],
  };
}

function exportCodexJson() {
  const payload = {
    format: 'horarium.characters.export',
    version: 1,
    exported_at: new Date().toISOString(),
    characters: state.characters.map(exportableCharacter),
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `horarium-codice-${new Date().toISOString().slice(0, 10)}.json`;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  showToast('Códice exportado como JSON.');
}

function parseImportedCharacters(textValue) {
  let raw;
  try {
    raw = JSON.parse(textValue);
  } catch {
    throw new Error('El archivo no contiene un JSON válido.');
  }
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === 'object') {
    if (Array.isArray(raw.characters)) return raw.characters;
    if (Array.isArray(raw.items)) return raw.items;
  }
  throw new Error('El JSON no contiene una lista de personajes.');
}

async function importCodexFile(file, input) {
  if (!file) return;
  try {
    const textValue = await file.text();
    const raw = parseImportedCharacters(textValue);
    const prepared = prepareLocalRecords(raw);
    const normalized = normalizeCharacterList(prepared, state.lines);
    if (normalized.length === 0) {
      throw new Error('El archivo no contiene personajes válidos.');
    }

    const localMap = new Map(state.localCharacters.map((character) => [character.id, character]));
    let importedCount = 0;
    let skippedBase = 0;
    for (const character of normalized) {
      if (state.baseIds.has(character.id)) {
        skippedBase += 1;
        continue;
      }
      localMap.set(character.id, character);
      importedCount += 1;
    }

    state.localCharacters = Array.from(localMap.values());
    writeStoredCharacters(state.localCharacters);
    refreshCharacters();
    renderArchive();

    if (importedCount === 0 && skippedBase > 0) {
      showToast('Los personajes base ya forman parte del códice.');
    } else if (importedCount === 0) {
      showToast('No se encontraron personajes nuevos para importar.');
    } else {
      showToast(
        importedCount === 1
          ? '1 alma importada al códice.'
          : `${importedCount} almas importadas al códice.`
      );
    }
  } catch (error) {
    showToast(error?.message || 'No se pudo importar el JSON.');
  } finally {
    if (input) input.value = '';
  }
}

function initBackupTools() {
  const exportButton = $('#export-codex');
  const importInput = $('#import-codex');
  exportButton?.addEventListener('click', exportCodexJson);
  importInput?.addEventListener('change', () => {
    const file = importInput.files && importInput.files[0];
    importCodexFile(file, importInput);
  });
}

function initModalEvents() {
  document.addEventListener('click', (event) => {
    if (modalState.active?.id === 'char-modal') {
      const backButton = event.target.closest?.('#variant-back');
      if (backButton) {
        event.preventDefault();
        showMainCharacterView();
        return;
      }
      const variantCard = event.target.closest?.('[data-variant-index]');
      if (variantCard) {
        event.preventDefault();
        const character = state.characters.find((item) => item.id === state.viewingId);
        if (character) openVariantView(character, variantCard.dataset.variantIndex);
        return;
      }
    }

    const closer = event.target.closest?.('[data-close-modal]');
    if (closer) {
      event.preventDefault();
      const active = modalState.active;
      if (!active) return;
      if (!handleModalDismiss(active)) return;
      closeModal();
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (modalState.active) {
        event.preventDefault();
        if (handleModalDismiss(modalState.active)) closeModal();
        return;
      }
      if (menuOpen) {
        event.preventDefault();
        closeMenu();
        $('#menu-toggle')?.focus({ preventScroll: true });
      }
      return;
    }

    if (event.key === 'Tab' && modalState.active) {
      trapFocus(event, modalState.active);
      return;
    }

    if (event.key === '/' && !modalState.active && !menuOpen) {
      const target = event.target;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;
      event.preventDefault();
      closeMenu(true);
      scrollToTarget($('#archivo'));
      window.setTimeout(() => {
        $('#archive-search')?.focus({ preventScroll: true });
      }, reduceMotion ? 60 : 660);
    }
  });
}

// ─────────────────────────────────────────────────────────────
//  Animaciones de scroll y texto
// ─────────────────────────────────────────────────────────────

function splitChars(element) {
  if (!element) return [];
  const chars = [];
  const label = element.textContent.replace(/\s+/g, ' ').trim();
  if (label) element.setAttribute('aria-label', label);

  const walk = (node) => {
    const children = Array.from(node.childNodes);
    for (const child of children) {
      if (child.nodeType === Node.TEXT_NODE) {
        const text = child.nodeValue;
        if (!text || !text.trim()) continue;
        const fragment = document.createDocumentFragment();
        const tokens = text.split(/(\s+)/);

        for (const token of tokens) {
          if (!token) continue;
          if (/^\s+$/.test(token)) {
            fragment.appendChild(document.createTextNode(token));
            continue;
          }
          const word = document.createElement('span');
          word.className = 'split-word';
          word.setAttribute('aria-hidden', 'true');
          Array.from(token).forEach((character) => {
            const span = document.createElement('span');
            span.className = 'split-char';
            span.textContent = character;
            chars.push(span);
            word.appendChild(span);
          });
          fragment.appendChild(word);
        }
        node.replaceChild(fragment, child);
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        walk(child);
      }
    }
  };

  walk(element);
  return chars;
}

function setupSplitReveal(element, trigger, { start = 'top 82%', stagger = 0.022, duration = 0.9 } = {}) {
  const target = typeof element === 'string' ? $(element) : element;
  if (!target) return;
  const chars = splitChars(target);
  if (!chars.length) return;
  gsap.set(chars, { autoAlpha: 0, yPercent: 88, rotateX: -62, transformOrigin: '50% 100%' });
  gsap.to(chars, {
    autoAlpha: 1,
    yPercent: 0,
    rotateX: 0,
    duration,
    stagger,
    ease: 'power3.out',
    scrollTrigger: { trigger: trigger || target, start, once: true },
  });
}

function initScrollAnimations() {
  if (reduceMotion) return;

  // Revelado genérico
  $$('.reveal').forEach((element) => {
    gsap.fromTo(
      element,
      { autoAlpha: 0, y: 38 },
      {
        autoAlpha: 1,
        y: 0,
        duration: 0.95,
        ease: 'power3.out',
        scrollTrigger: { trigger: element, start: 'top 86%', once: true },
      }
    );
  });

  // Portada: parallax y giro del astrolabio
  gsap
    .timeline({
      scrollTrigger: { trigger: '#portada', start: 'top top', end: 'bottom top', scrub: true },
    })
    .to('.hero__left-inner', { yPercent: -9, autoAlpha: 0.12, ease: 'none' }, 0)
    .to('.hero__visual', { yPercent: 10, scale: 0.9, autoAlpha: 0.22, ease: 'none' }, 0)
    .to('.hero__ghost', { xPercent: -8, ease: 'none' }, 0);

  gsap.to('.astro__spin--slow', { rotation: 360, duration: 170, repeat: -1, ease: 'none', svgOrigin: '400 400' });
  gsap.to('.astro__spin--mid', { rotation: -360, duration: 110, repeat: -1, ease: 'none', svgOrigin: '400 400' });
  gsap.to('.astro__spin--fast', { rotation: 360, duration: 64, repeat: -1, ease: 'none', svgOrigin: '400 400' });

  // Cabeceras de capítulo
  $$('.chapter-head').forEach((head) => {
    const title = $('.chapter-head__title', head);
    if (title) setupSplitReveal(title, head, { start: 'top 82%', stagger: 0.02, duration: 0.9 });

    const top = $('.chapter-head__top', head);
    const desc = $('.chapter-head__desc', head);
    const ghost = $('.chapter-head__ghost', head);

    if (top) {
      gsap.from(top, {
        autoAlpha: 0,
        x: -28,
        duration: 0.8,
        ease: 'power3.out',
        scrollTrigger: { trigger: head, start: 'top 86%', once: true },
      });
    }
    if (desc) {
      gsap.from(desc, {
        autoAlpha: 0,
        y: 24,
        duration: 0.85,
        delay: 0.25,
        ease: 'power3.out',
        scrollTrigger: { trigger: head, start: 'top 82%', once: true },
      });
    }
    if (ghost) {
      gsap.fromTo(
        ghost,
        { yPercent: 20, rotate: -4 },
        {
          yPercent: -16,
          rotate: 4,
          ease: 'none',
          scrollTrigger: { trigger: head, start: 'top bottom', end: 'bottom top', scrub: true },
        }
      );
    }
  });

  // Estado vacío: el libro abierto entra en escena
  if (state.characters.length === 0) {
    const empty = $('#empty-state');
    gsap.fromTo(
      '#book-spread',
      { autoAlpha: 0, y: 86, rotateX: 9, transformPerspective: 1500 },
      {
        autoAlpha: 1,
        y: 0,
        rotateX: 0,
        duration: 1.25,
        ease: 'power3.out',
        scrollTrigger: { trigger: empty, start: 'top 84%', once: true },
      }
    );
    gsap.from('.page--left > *:not(.page__corner)', {
      autoAlpha: 0,
      y: 26,
      duration: 0.8,
      stagger: 0.075,
      delay: 0.25,
      ease: 'power3.out',
      scrollTrigger: { trigger: empty, start: 'top 76%', once: true },
    });
    gsap.from('.page--right .void-scene, .page--right .page__head, .void-number, .void-label, .void-caption, .page__right .page__foot', {
      autoAlpha: 0,
      y: 26,
      duration: 0.8,
      stagger: 0.085,
      delay: 0.2,
      ease: 'power3.out',
      scrollTrigger: { trigger: empty, start: 'top 76%', once: true },
    });
  }

  //personajes ya guardados
  if (state.characters.length > 0) {
    gsap.fromTo(
      '.char-card',
      { autoAlpha: 0, y: 46, rotateX: -6, transformPerspective: 900 },
      {
        autoAlpha: 1,
        y: 0,
        rotateX: 0,
        duration: 0.85,
        stagger: 0.1,
        ease: 'power3.out',
        scrollTrigger: { trigger: '#character-grid', start: 'top 82%', once: true },
        onComplete: () => gsap.set('.char-card', { clearProps: 'transform,opacity,visibility' }),
      }
    );
  }

  // Interludio
  setupSplitReveal('.interlude__quote', '.interlude', { start: 'top 72%', stagger: 0.011, duration: 0.75 });
  gsap.fromTo(
    '.interlude__mark',
    { autoAlpha: 0, scale: 0.6, rotate: -20 },
    {
      autoAlpha: 0.85,
      scale: 1,
      rotate: 0,
      duration: 1.2,
      ease: 'power3.out',
      scrollTrigger: { trigger: '.interlude', start: 'top 75%', once: true },
    }
  );
  gsap.from('.interlude__by', {
    autoAlpha: 0,
    y: 18,
    duration: 0.8,
    ease: 'power3.out',
    scrollTrigger: { trigger: '.interlude', start: 'top 65%', once: true },
  });

  // Sellos del códice
  gsap.fromTo(
    '.seal-card',
    { autoAlpha: 0, y: 72, rotateY: -12, transformPerspective: 1200 },
    {
      autoAlpha: 1,
      y: 0,
      rotateY: 0,
      duration: 1,
      stagger: 0.12,
      ease: 'power3.out',
      scrollTrigger: { trigger: '.seals-grid', start: 'top 82%', once: true },
    }
  );

  // Números de la rueda
  gsap.fromTo(
    '.wheel__hour span',
    { autoAlpha: 0, scale: 0.4 },
    {
      autoAlpha: 1,
      scale: 1,
      duration: 0.6,
      stagger: 0.045,
      ease: 'back.out(1.6)',
      scrollTrigger: { trigger: '.wheel-wrap', start: 'top 78%', once: true },
    }
  );

  // Cierre y juramento
  gsap.from('.closing__eyebrow', {
    autoAlpha: 0,
    y: 20,
    duration: 0.8,
    ease: 'power3.out',
    scrollTrigger: { trigger: '#juramento', start: 'top 75%', once: true },
  });
  setupSplitReveal('.closing__title', '#juramento', { start: 'top 75%', stagger: 0.028, duration: 1 });
  gsap.from('.closing__text', {
    autoAlpha: 0,
    y: 26,
    duration: 0.9,
    delay: 0.25,
    ease: 'power3.out',
    scrollTrigger: { trigger: '#juramento', start: 'top 75%', once: true },
  });
  gsap.from('.closing__actions', {
    autoAlpha: 0,
    y: 28,
    duration: 0.9,
    delay: 0.35,
    ease: 'power3.out',
    scrollTrigger: { trigger: '#juramento', start: 'top 75%', once: true },
  });
  gsap.from('.closing__oath', {
    autoAlpha: 0,
    y: 26,
    duration: 0.9,
    delay: 0.45,
    ease: 'power3.out',
    scrollTrigger: { trigger: '#juramento', start: 'top 75%', once: true },
  });
  gsap.fromTo(
    '.closing__word',
    { xPercent: -4 },
    {
      xPercent: 4,
      ease: 'none',
      scrollTrigger: { trigger: '#juramento', start: 'top bottom', end: 'bottom bottom', scrub: true },
    }
  );
  gsap.from('.site-footer__inner > *', {
    autoAlpha: 0,
    y: 22,
    duration: 0.8,
    stagger: 0.1,
    ease: 'power3.out',
    scrollTrigger: { trigger: '.site-footer', start: 'top 94%', once: true },
  });
}

// ─────────────────────────────────────────────────────────────
//  Navegación por anclas y arranque
// ─────────────────────────────────────────────────────────────

function initAnchorNavigation() {
  document.addEventListener('click', (event) => {
    const link = event.target.closest?.('a[href^="#"]');
    if (!link) return;
    const hash = link.getAttribute('href');
    if (!hash || hash === '#') return;
    const target = document.querySelector(hash);
    if (!target) return;

    event.preventDefault();
    const fromMenu = menuOpen;
    if (fromMenu) closeMenu();

    window.setTimeout(
      () => {
        scrollToTarget(target);
        if (target.id === 'archivo') {
          // El foco no debe quedar atrapado en el enlace de la portada.
          link.blur?.();
        }
      },
      fromMenu && !reduceMotion ? 240 : 0
    );
  });
}

function hideLoaderImmediately() {
  window.clearTimeout(window.__horariumFailsafe);
  const loader = $('#loader');
  if (loader) loader.style.display = 'none';
  root.classList.add('is-ready');
  document.body.classList.add('is-ready');
}

function recoverFromError(error) {
  console.error('HORARIUM · error de arranque:', error);
  hideLoaderImmediately();
  try {
    const nodes = $$('.hero__eyebrow, .hero__word, .hero__sub, .hero__lede, .hero__actions, .hero__meta, .hero__scroll, .astrolabe, .tome-intro, .gear, .float-chip, .reveal, .chapter-head__top, .chapter-head__desc, .split-char, .seal-card, .char-card, .interlude__mark, .interlude__by, .closing__eyebrow, .closing__text, .closing__actions, .closing__oath, .site-footer__inner > *, #book-spread, #empty-state .page > *');
    nodes.forEach((node) => {
      node.style.removeProperty('opacity');
      node.style.removeProperty('visibility');
      node.style.removeProperty('transform');
    });
    gsap.set('#site-header', { autoAlpha: 1, y: 0 });
  } catch (recoveryError) {
    console.warn(recoveryError);
  }
}

async function boot() {
  // Piezas generadas
  buildAstrolabe();
  buildGears();
  buildTomeNumerals();
  buildWheelMarks();
  buildFilters();
  buildStatusFilters();

  // Reloj y módulos funcionales que no dependen de datos del códice
  startClock();
  initSound();
  initMenu();
  initArchiveEvents();
  initModalEvents();
  initBackupTools();
  initCardTilt();
  initSeals();

  // Datos estáticos del códice: horas, líneas de Raíces y expedientes.
  try {
    await loadStaticState();
  } catch (error) {
    console.warn('HORARIUM · no se pudieron cargar los datos del códice:', error);
  }

  buildWheel();
  renderArchive();
  initHours();
  refreshScrollTriggersSoon();

  // Espera breve a que las fuentes locales estén listas antes de dividir titulares.
  try {
    await Promise.race([document.fonts.ready, new Promise((resolve) => window.setTimeout(resolve, 1400))]);
  } catch (fontError) {
    console.warn(fontError);
  }

  initSectionSpy();
  window.addEventListener('scroll', onWindowScroll, { passive: true });
  window.addEventListener('resize', onWindowScroll);
  onWindowScroll();

  if (reduceMotion) {
    hideLoaderImmediately();
    initAnchorNavigation();
    ScrollTrigger.refresh();
    return;
  }

  initSmoothScroll();
  initCursor();
  initMagnetic();
  initHero();
  initDust();
  initScrollAnimations();

  await runLoader();
  root.classList.add('is-ready');
  document.body.classList.add('is-ready');
  initAnchorNavigation();
  ScrollTrigger.refresh();
}

boot().catch(recoverFromError);

// Mantiene el enrutado de teclado y el foco coherentes si se redimensiona con un modal abierto.
window.addEventListener('resize', () => {
  if (menuOpen && window.innerWidth > 1080) closeMenu(true);
  refreshScrollTriggersSoon();
});
