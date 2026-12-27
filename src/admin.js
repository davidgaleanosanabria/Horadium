// ─────────────────────────────────────────────────────────────
//  HORARIUM · Cámara del Custodio (panel de administración)
// ─────────────────────────────────────────────────────────────

import '@fontsource/cinzel-decorative/latin-700.css';
import '@fontsource/cinzel/latin-500.css';
import '@fontsource/cinzel/latin-600.css';
import '@fontsource/cormorant-garamond/latin-400.css';
import '@fontsource/cormorant-garamond/latin-400-italic.css';
import '@fontsource/cormorant-garamond/latin-600.css';
import '@fontsource/cormorant-garamond/latin-600-italic.css';
import '@fontsource/manrope/latin-400.css';
import '@fontsource/manrope/latin-500.css';
import '@fontsource/manrope/latin-600.css';
import '@fontsource/manrope/latin-700.css';
import '@fontsource/manrope/latin-800.css';

import './style.css';
import './admin.css';

import { api, ApiError } from './api.js';
import { ARCHETYPES, ERAS, ROMANS, SIGILS, formatChronicleDate } from './data.js';
import { escapeHTML, formatDateTime, statusLabel, stripAccents } from './ui.js';
import { getImageURL } from './imageStore.js';

const $ = (selector, scope = document) => scope.querySelector(selector);
const $$ = (selector, scope = document) => Array.from(scope.querySelectorAll(selector));
const pad = (value, length = 3) => String(value).padStart(length, '0');

const TABS = ['characters', 'lines', 'hours', 'audit', 'users'];

const AUDIT_ACTIONS = {
  'auth.register': 'Cuenta creada',
  'auth.login': 'Inicio de sesión',
  'auth.logout': 'Cierre de sesión',
  'user.bootstrap_admin': 'Alta de custodio',
  'user.role_update': 'Cambio de rol',
  'character.create': 'Alma inscrita',
  'character.update': 'Alma editada',
  'character.delete': 'Alma eliminada',
  'character.moderate': 'Alma moderada',
  'character.restore': 'Alma restaurada',
  'line.create': 'Raíz creada',
  'line.update': 'Raíz editada',
  'line.delete': 'Raíz eliminada',
  'line.restore': 'Raíz restaurada',
  'hour.update': 'Hora editada',
  'hour.restore': 'Hora restaurada',
};

const TARGET_LABELS = {
  character: 'Personaje',
  line: 'Línea de Raíces',
  hour: 'Hora',
  user: 'Usuario',
};

const state = {
  user: null,
  tab: 'characters',
  charFilter: 'all',
  charSearch: '',
  auditFilter: '',
  characters: [],
  lines: [],
  hours: [],
  users: [],
  audit: [],
  loaded: false,
};

const modal = {
  open: false,
  kind: null,
  data: null,
  relations: [],
  sigil: 'sol',
  trigger: null,
  previewToken: 0,
};

const confirmTimers = new WeakMap();
let toastTimer = null;
let redirectTimer = null;
let booting = false;

// ─────────────────────────────────────────────────────────────
//  Utilidades
// ─────────────────────────────────────────────────────────────

function showToast(message) {
  const toast = $('#admin-toast');
  const text = $('#admin-toast-msg');
  if (!toast || !text) return;
  text.textContent = message;
  toast.classList.add('is-visible');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove('is-visible'), 4800);
}

function redirectToLogin() {
  window.location.replace('/login?next=/admin');
}

function handleAuthFailure(error) {
  if (!(error instanceof ApiError)) return false;
  if (error.status === 401 || error.code === 'forbidden') {
    showToast(
      error.status === 401
        ? 'Tu sesión ha caducado. Vuelve a iniciar sesión para continuar.'
        : 'Tu cuenta ya no tiene permisos de custodio.'
    );
    if (!redirectTimer) redirectTimer = window.setTimeout(redirectToLogin, 700);
    return true;
  }
  return false;
}

function statusKey(status) {
  return ['pendiente', 'aprobado', 'rechazado'].includes(status) ? status : 'pendiente';
}

function truncate(value, max = 180) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

function findCharacter(id) {
  return state.characters.find((character) => character.id === id) || null;
}

function findLine(id) {
  return state.lines.find((line) => line.id === id) || null;
}

function hourLabel(n) {
  const hour = state.hours.find((item) => item.n === Number(n));
  if (!hour) return `Hora ${ROMANS[Number(n) - 1] || n}`;
  return `Hora ${ROMANS[hour.n - 1] || hour.n} · ${hour.name}`;
}

function folioFor(id) {
  return state.characters.findIndex((character) => character.id === id) + 1;
}

function emptyState(title, text) {
  return `<div class="admin-empty">
    <span class="admin-empty__mark" aria-hidden="true">✦</span>
    <p class="admin-empty__title">${escapeHTML(title)}</p>
    <p class="admin-empty__text">${escapeHTML(text)}</p>
  </div>`;
}

function actionButton(label, action, id, { variant = '', extra = '', busyLabel = 'Procesando…' } = {}) {
  return `<button class="admin-act${variant ? ` ${variant}` : ''}" type="button" data-action="${action}" data-id="${escapeHTML(
    id
  )}" data-label="${escapeHTML(label)}" data-busy-label="${escapeHTML(busyLabel)}" ${extra}><span>${escapeHTML(
    label
  )}</span></button>`;
}

// ─────────────────────────────────────────────────────────────
//  Carga y renderizado general
// ─────────────────────────────────────────────────────────────

async function loadAll({ quiet = false } = {}) {
  try {
    const [charsRes, linesRes, hoursRes, usersRes, auditRes] = await Promise.all([
      api.getCharacters(),
      api.getLines(),
      api.getHours(),
      api.getUsers(),
      api.getAudit({ limit: 200 }),
    ]);
    state.characters = charsRes.characters || [];
    state.lines = linesRes.lines || [];
    state.hours = hoursRes.hours || [];
    state.users = usersRes.users || [];
    state.audit = auditRes.entries || [];
    state.loaded = true;
    renderAll();
    return true;
  } catch (error) {
    if (handleAuthFailure(error)) return false;
    if (!quiet) showToast(error?.message || 'No se pudieron cargar los datos del panel.');
    return false;
  }
}

function renderAll() {
  renderSummary();
  renderCharacters();
  renderLines();
  renderHours();
  renderAudit();
  renderUsers();
}

function renderSummary() {
  const pending = state.characters.filter((character) => character.status === 'pendiente').length;
  const approved = state.characters.filter((character) => character.status === 'aprobado').length;
  const setText = (selector, value) => {
    const node = $(selector);
    if (node) node.textContent = String(value);
  };
  setText('#stat-pending', pending);
  setText('#stat-approved', approved);
  setText('#stat-lines', state.lines.length);
  setText('#stat-users', state.users.length);

  setText('[data-tab-count="characters"]', state.characters.length);
  setText('[data-tab-count="lines"]', state.lines.length);
  setText('[data-tab-count="hours"]', state.hours.length);
  setText('[data-tab-count="audit"]', state.audit.length);
  setText('[data-tab-count="users"]', state.users.length);

  const pendingStat = $('.admin-stat--pending');
  if (pendingStat) pendingStat.classList.toggle('has-pending', pending > 0);
}

// ─────────────────────────────────────────────────────────────
//  Personajes
// ─────────────────────────────────────────────────────────────

function renderCharacters() {
  const host = $('#character-list');
  if (!host) return;

  const counts = { all: state.characters.length, pendiente: 0, aprobado: 0, rechazado: 0 };
  state.characters.forEach((character) => {
    counts[statusKey(character.status)] += 1;
  });

  $$('#character-filters [data-char-filter]').forEach((button) => {
    const key = button.dataset.charFilter || 'all';
    const active = key === state.charFilter;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', active ? 'true' : 'false');
    const badge = $('[data-char-count]', button);
    if (badge) badge.textContent = String(counts[key] ?? 0);
  });

  const tokens = stripAccents(state.charSearch.trim()).split(/\s+/).filter(Boolean);
  const priority = { pendiente: 0, aprobado: 1, rechazado: 2 };
  const list = state.characters
    .filter((character) => state.charFilter === 'all' || character.status === state.charFilter)
    .filter((character) => {
      if (!tokens.length) return true;
      const haystack = stripAccents(
        [
          character.name,
          character.epithet,
          character.owner_name,
          character.line_name,
          character.era,
          ARCHETYPES[character.archetype]?.label,
          SIGILS[character.sigil]?.label,
        ].join(' ')
      );
      return tokens.every((token) => haystack.includes(token));
    })
    .sort(
      (a, b) =>
        priority[statusKey(a.status)] - priority[statusKey(b.status)] ||
        String(b.updated_at || '').localeCompare(String(a.updated_at || ''))
    );

  if (!state.characters.length) {
    host.innerHTML = emptyState(
      'El códice aún no tiene almas',
      'Cuando un inscriptor cree su primer personaje aparecerá aquí como pendiente de revisión.'
    );
    return;
  }

  if (!list.length) {
    host.innerHTML = emptyState(
      'Sin expedientes que mostrar',
      state.charSearch.trim()
        ? `Ningún personaje coincide con «${state.charSearch.trim()}» en este filtro.`
        : 'No hay personajes en este estado por ahora.'
    );
    return;
  }

  host.innerHTML = list.map((character) => characterCardMarkup(character)).join('');
}

function characterCardMarkup(character) {
  const status = statusKey(character.status);
  const archetype = ARCHETYPES[character.archetype]?.label || character.archetype;
  const sigil = SIGILS[character.sigil]?.label || character.sigil;
  const folio = folioFor(character.id);
  const excerpt =
    truncate(character.legacy, 160) || truncate(character.history, 180) || 'Sin historia ni legado inscritos.';
  const relations = Array.isArray(character.relations) ? character.relations : [];

  const meta = [
    `<span class="admin-chip">${escapeHTML(archetype)}</span>`,
    `<span class="admin-chip">${escapeHTML(character.era)}</span>`,
    `<span class="admin-chip">Sello ${escapeHTML(sigil)}</span>`,
  ];
  if (character.hour) meta.push(`<span class="admin-chip admin-chip--gold">${escapeHTML(hourLabel(character.hour))}</span>`);
  if (character.line_name) meta.push(`<span class="admin-chip">${escapeHTML(character.line_name)}</span>`);
  if (character.image_id) meta.push('<span class="admin-chip admin-chip--local">Retrato local referenciado</span>');
  if (relations.length) {
    meta.push(
      `<span class="admin-chip">${relations.length} ${relations.length === 1 ? 'vínculo' : 'vínculos'}</span>`
    );
  }

  const actions = [];
  if (status !== 'aprobado') {
    actions.push(actionButton('Aprobar', 'char-approve', character.id, { variant: 'admin-act--gold', busyLabel: 'Aprobando…' }));
  }
  if (status !== 'rechazado') {
    actions.push(actionButton('Rechazar', 'char-reject', character.id, { variant: 'admin-act--warn', busyLabel: 'Rechazando…' }));
  }
  actions.push(actionButton('Vista previa', 'char-preview', character.id));
  actions.push(actionButton('Editar', 'char-edit', character.id));
  if (character.can_restore) {
    actions.push(actionButton('Restaurar', 'char-restore', character.id, { busyLabel: 'Restaurando…' }));
  }
  actions.push(actionButton('Eliminar', 'char-delete', character.id, { variant: 'admin-act--danger' }));

  return `<article class="admin-card admin-card--${status}" data-card-id="${escapeHTML(character.id)}">
    <header class="admin-card__head">
      <div class="admin-card__title">
        <span class="admin-card__kicker">Expediente ${pad(folio)} · versión ${character.version}</span>
        <h3>${escapeHTML(character.name)}</h3>
        <p class="admin-card__epithet">${character.epithet ? escapeHTML(character.epithet) : 'Sin epíteto'}</p>
      </div>
      <span class="admin-status admin-status--${status}">${escapeHTML(statusLabel(character.status))}</span>
    </header>
    <div class="admin-card__meta">${meta.join('')}</div>
    <p class="admin-card__excerpt">${escapeHTML(excerpt)}</p>
    <div class="admin-card__byline">
      <span>Inscrito por <b>${escapeHTML(character.owner_name || '—')}</b></span>
      <span>Actualizado ${escapeHTML(formatDateTime(character.updated_at))}</span>
    </div>
    <footer class="admin-card__actions">${actions.join('')}</footer>
  </article>`;
}

async function runButtonAction(button, task) {
  if (button.dataset.busy === 'true') return;
  const label = $('span', button);
  const original = label?.textContent || '';
  button.dataset.busy = 'true';
  button.disabled = true;
  button.classList.add('is-busy');
  if (label) label.textContent = button.dataset.busyLabel || 'Procesando…';
  try {
    await task();
  } finally {
    if (button.isConnected) {
      button.dataset.busy = 'false';
      button.disabled = false;
      button.classList.remove('is-busy');
      if (label) label.textContent = original;
    }
  }
}

async function handleActionError(error) {
  if (error instanceof ApiError) {
    if (handleAuthFailure(error)) return;
    if (error.code === 'version_conflict') {
      if (modal.open) closeModal();
      showToast('Conflicto de versiones: otro custodio guardó antes. Se han recargado los datos; revisa la versión más reciente.');
      await loadAll({ quiet: true });
      return;
    }
    showToast(error.message || 'No se pudo completar la acción.');
    return;
  }
  showToast('No se pudo completar la acción. Inténtalo de nuevo.');
}

function moderateCharacter(id, status, button) {
  const character = findCharacter(id);
  if (!character) return;
  return runButtonAction(button, async () => {
    try {
      const res = await api.moderateCharacter(id, status, character.version);
      showToast(
        status === 'aprobado'
          ? `«${res.character.name}» aprobado y visible en el códice público.`
          : `«${res.character.name}» marcado como rechazado. Solo su creador y los custodios pueden verlo.`
      );
      await loadAll({ quiet: true });
    } catch (error) {
      await handleActionError(error);
    }
  });
}

function restoreCharacter(id, button) {
  const character = findCharacter(id);
  if (!character) return;
  return runButtonAction(button, async () => {
    try {
      const res = await api.restoreCharacter(id);
      showToast(`«${res.character.name}» restaurado a su versión anterior (ahora versión ${res.character.version}).`);
      await loadAll({ quiet: true });
    } catch (error) {
      await handleActionError(error);
    }
  });
}

function armConfirm(button) {
  if (button.dataset.confirming === 'true') {
    window.clearTimeout(confirmTimers.get(button));
    confirmTimers.delete(button);
    return true;
  }
  button.dataset.confirming = 'true';
  button.classList.add('is-confirming');
  const label = $('span', button);
  if (label) label.textContent = '¿Confirmar eliminación?';
  const timer = window.setTimeout(() => {
    confirmTimers.delete(button);
    if (!button.isConnected) return;
    button.dataset.confirming = 'false';
    button.classList.remove('is-confirming');
    if (label) label.textContent = button.dataset.label || 'Eliminar';
  }, 4000);
  confirmTimers.set(button, timer);
  return false;
}

function deleteCharacter(id, button) {
  const character = findCharacter(id);
  if (!character) return;
  return runButtonAction(button, async () => {
    try {
      await api.deleteCharacter(id, character.version);
      showToast(`«${character.name}» eliminado del códice. La versión anterior queda en el registro de cambios.`);
      await loadAll({ quiet: true });
    } catch (error) {
      await handleActionError(error);
    }
  });
}

// ─────────────────────────────────────────────────────────────
//  Líneas de Raíces
// ─────────────────────────────────────────────────────────────

function renderLines() {
  const host = $('#line-list');
  if (!host) return;
  if (!state.lines.length) {
    host.innerHTML = emptyState('Sin líneas de Raíces', 'Crea la primera raíz para agrupar almas bajo un mismo linaje.');
    return;
  }
  const lines = state.lines.slice().sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  host.innerHTML = lines.map((line) => lineCardMarkup(line)).join('');
}

function lineCardMarkup(line) {
  const status = statusKey(line.status);
  const description = truncate(line.description, 220) || 'Sin descripción.';
  const history = truncate(line.history, 200);
  const actions = [actionButton('Editar', 'line-edit', line.id)];
  if (line.can_restore) actions.push(actionButton('Restaurar', 'line-restore', line.id, { busyLabel: 'Restaurando…' }));
  actions.push(actionButton('Eliminar', 'line-delete', line.id, { variant: 'admin-act--danger' }));

  return `<article class="admin-card admin-card--${status}" data-line-id="${escapeHTML(line.id)}">
    <header class="admin-card__head">
      <div class="admin-card__title">
        <span class="admin-card__kicker">Raíz · versión ${line.version}</span>
        <h3>${escapeHTML(line.name)}</h3>
      </div>
      <span class="admin-status admin-status--${status}">${escapeHTML(statusLabel(line.status))}</span>
    </header>
    <div class="admin-card__meta">
      <span class="admin-chip">Inscrita por ${escapeHTML(line.owner_name || '—')}</span>
      <span class="admin-chip">Actualizada ${escapeHTML(formatDateTime(line.updated_at))}</span>
    </div>
    <p class="admin-card__excerpt">${escapeHTML(description)}</p>
    ${history ? `<p class="admin-card__history"><span>Historia</span>${escapeHTML(history)}</p>` : ''}
    <footer class="admin-card__actions">${actions.join('')}</footer>
  </article>`;
}

function deleteLine(id, button) {
  const line = findLine(id);
  if (!line) return;
  return runButtonAction(button, async () => {
    try {
      await api.deleteLine(id, line.version);
      showToast(`«${line.name}» eliminada del códice.`);
      await loadAll({ quiet: true });
    } catch (error) {
      await handleActionError(error);
    }
  });
}

function restoreLine(id, button) {
  const line = findLine(id);
  if (!line) return;
  return runButtonAction(button, async () => {
    try {
      const res = await api.restoreLine(id);
      showToast(`«${res.line.name}» restaurada a su versión anterior (ahora versión ${res.line.version}).`);
      await loadAll({ quiet: true });
    } catch (error) {
      await handleActionError(error);
    }
  });
}

// ─────────────────────────────────────────────────────────────
//  Rueda de las Horas
// ─────────────────────────────────────────────────────────────

function renderHours() {
  const host = $('#hour-list');
  if (!host) return;
  const hours = state.hours.slice().sort((a, b) => a.n - b.n);
  if (!hours.length) {
    host.innerHTML = emptyState('La rueda está vacía', 'No se pudieron cargar las doce horas del códice.');
    return;
  }
  host.innerHTML = hours.map((hour) => hourCardMarkup(hour)).join('');
}

function hourCardMarkup(hour) {
  const roman = ROMANS[hour.n - 1] || String(hour.n);
  const archetype = ARCHETYPES[hour.archetype]?.label || hour.archetype;
  const actions = [actionButton('Editar', 'hour-edit', String(hour.n), { extra: `data-hour="${hour.n}"` })];
  if (hour.can_restore) {
    actions.push(actionButton('Restaurar', 'hour-restore', String(hour.n), { busyLabel: 'Restaurando…', extra: `data-hour="${hour.n}"` }));
  }
  return `<article class="admin-card admin-card--hour" data-hour-card="${hour.n}">
    <header class="admin-card__head">
      <div class="admin-card__title admin-hour-title">
        <span class="admin-hour-num" aria-hidden="true">${escapeHTML(roman)}</span>
        <div>
          <span class="admin-card__kicker">Hora ${escapeHTML(roman)} de XII · versión ${hour.version}</span>
          <h3>${escapeHTML(hour.name)}</h3>
        </div>
      </div>
      <span class="admin-chip admin-chip--gold">${escapeHTML(archetype)}</span>
    </header>
    <p class="admin-card__excerpt admin-hour-text">${escapeHTML(hour.text)}</p>
    <div class="admin-card__byline">
      <span>Actualizada ${escapeHTML(formatDateTime(hour.updated_at))}</span>
    </div>
    <footer class="admin-card__actions">${actions.join('')}</footer>
  </article>`;
}

function restoreHour(n, button) {
  return runButtonAction(button, async () => {
    try {
      const res = await api.restoreHour(n);
      showToast(`Hora ${ROMANS[n - 1] || n} restaurada a su versión anterior (ahora versión ${res.hour.version}).`);
      await loadAll({ quiet: true });
    } catch (error) {
      await handleActionError(error);
    }
  });
}

// ─────────────────────────────────────────────────────────────
//  Registro de cambios
// ─────────────────────────────────────────────────────────────

function renderAudit() {
  const host = $('#audit-list');
  if (!host) return;
  const filterSelect = $('#audit-filter');
  if (filterSelect && filterSelect.value !== state.auditFilter) filterSelect.value = state.auditFilter;

  if (!state.audit.length) {
    host.innerHTML = emptyState('El registro está en silencio', 'Todavía no se ha registrado ningún movimiento en el códice.');
    return;
  }

  const entries = state.audit.filter((entry) => !state.auditFilter || entry.target_type === state.auditFilter);
  if (!entries.length) {
    host.innerHTML = emptyState('Sin movimientos de ese tipo', 'Prueba con otro filtro para consultar el registro de cambios.');
    return;
  }

  host.innerHTML = entries
    .map((entry) => {
      const actionLabel = AUDIT_ACTIONS[entry.action] || entry.action;
      const targetLabel = TARGET_LABELS[entry.target_type] || entry.target_type || 'Registro';
      const targetShort = entry.target_id ? String(entry.target_id).slice(0, 8) : null;
      const before = entry.before ?? null;
      const after = entry.after ?? null;
      const details = JSON.stringify({ antes: before, despues: after }, null, 2);
      let summary = '';
      if (entry.action === 'character.moderate' && after?.status) summary = `Estado resultante: ${statusLabel(after.status)}.`;
      else if (entry.action === 'user.role_update' && after?.role) {
        summary = `Rol resultante: ${after.role === 'admin' ? 'Custodio' : 'Inscriptor'}.`;
      } else if (after?.name) summary = `«${after.name}»`;
      else if (before?.name) summary = `«${before.name}»`;

      return `<article class="admin-audit" data-audit-id="${entry.id}">
        <div class="admin-audit__main">
          <div class="admin-audit__head">
            <span class="admin-audit__label">${escapeHTML(actionLabel)}</span>
            <code class="admin-audit__code">${escapeHTML(entry.action)}</code>
          </div>
          <p class="admin-audit__target">${escapeHTML(targetLabel)}${targetShort ? ` · <code>${escapeHTML(targetShort)}</code>` : ''}${
            summary ? ` · ${escapeHTML(summary)}` : ''
          }</p>
          <p class="admin-audit__meta">
            <span>${escapeHTML(formatDateTime(entry.timestamp))}</span>
            <span>${escapeHTML(entry.username || 'sistema')}</span>
            ${entry.ip ? `<span>IP ${escapeHTML(entry.ip)}</span>` : ''}
          </p>
        </div>
        <details class="admin-audit__details">
          <summary>Ver antes y después</summary>
          <pre>${escapeHTML(details)}</pre>
        </details>
      </article>`;
    })
    .join('');
}

// ─────────────────────────────────────────────────────────────
//  Usuarios
// ─────────────────────────────────────────────────────────────

function renderUsers() {
  const host = $('#user-list');
  if (!host) return;
  if (!state.users.length) {
    host.innerHTML = emptyState('Sin usuarios', 'No se encontraron cuentas registradas en el códice.');
    return;
  }
  const users = state.users.slice().sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  host.innerHTML = users.map((user) => userRowMarkup(user)).join('');
}

function userRowMarkup(user) {
  const isSelf = state.user && state.user.id === user.id;
  const isAdmin = user.role === 'admin';
  const initial = (user.username || '?').slice(0, 1).toUpperCase();
  const nextRole = isAdmin ? 'user' : 'admin';
  const label = isAdmin ? 'Retirar custodia' : 'Hacer custodio';
  const action = isSelf
    ? '<span class="admin-user-self">Tu sesión</span>'
    : `<button class="admin-act ${isAdmin ? 'admin-act--warn' : 'admin-act--gold'}" type="button" data-action="user-role" data-id="${escapeHTML(
        user.id
      )}" data-role="${nextRole}" data-label="${label}" data-busy-label="Cambiando rol…" data-username="${escapeHTML(
        user.username
      )}"><span>${label}</span></button>`;
  return `<article class="admin-user-row" data-user-id="${escapeHTML(user.id)}">
    <span class="admin-user-avatar" aria-hidden="true">${escapeHTML(initial)}</span>
    <div class="admin-user-info">
      <b>${escapeHTML(user.username)}${isSelf ? ' <em>(tú)</em>' : ''}</b>
      <span>${isAdmin ? 'Custodio del códice' : 'Inscriptor'} · en el códice desde ${escapeHTML(formatDateOnly(user.created_at))}</span>
    </div>
    <span class="admin-role admin-role--${isAdmin ? 'admin' : 'user'}">${isAdmin ? 'Custodio' : 'Inscriptor'}</span>
    ${action}
  </article>`;
}

function formatDateOnly(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  try {
    return new Intl.DateTimeFormat('es-ES', { day: '2-digit', month: 'short', year: 'numeric' }).format(date);
  } catch {
    return date.toLocaleDateString();
  }
}

function changeUserRole(id, role, button) {
  const username = button.dataset.username || 'El usuario';
  return runButtonAction(button, async () => {
    try {
      const res = await api.updateUserRole(id, role);
      showToast(
        res.user.role === 'admin'
          ? `${res.user.username} ahora es custodio del códice.`
          : `${res.user.username} vuelve a ser inscriptor.`
      );
      await loadAll({ quiet: true });
    } catch (error) {
      if (error instanceof ApiError && (error.code === 'cannot_change_own_role' || error.code === 'last_admin')) {
        showToast(error.message);
        return;
      }
      if (error instanceof ApiError && error.status === 403 && error.code === 'forbidden') {
        // El rol pudo cambiar en otra pestaña; se recargan los datos.
        showToast(error.message || `No se pudo cambiar el rol de ${username}.`);
        await loadAll({ quiet: true });
        return;
      }
      await handleActionError(error);
    }
  });
}

// ─────────────────────────────────────────────────────────────
//  Modal
// ─────────────────────────────────────────────────────────────

function openModal({ kind, data = null, html, relations = [], sigil = 'sol' }) {
  modal.open = true;
  modal.kind = kind;
  modal.data = data;
  modal.relations = relations;
  modal.sigil = sigil;
  modal.trigger = document.activeElement;
  modal.previewToken += 1;

  const host = $('#admin-modal');
  const body = $('#admin-modal-body');
  body.innerHTML = html;
  host.hidden = false;
  document.body.classList.add('admin-modal-open');
  const scroller = $('.admin-modal__scroll', host);
  if (scroller) scroller.scrollTop = 0;

  window.setTimeout(() => {
    if (!modal.open) return;
    const dialog = $('#admin-modal-dialog');
    const focusTarget = $('input:not([type="hidden"]), textarea, select', body) || dialog;
    focusTarget?.focus({ preventScroll: true });
  }, reduceMotion() ? 0 : 60);
}

function reduceMotion() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function closeModal() {
  if (!modal.open) return;
  const trigger = modal.trigger;
  modal.open = false;
  modal.kind = null;
  modal.data = null;
  modal.relations = [];
  modal.trigger = null;
  modal.previewToken += 1;
  const host = $('#admin-modal');
  if (host) host.hidden = true;
  const body = $('#admin-modal-body');
  if (body) body.innerHTML = '';
  document.body.classList.remove('admin-modal-open');
  if (trigger?.isConnected) trigger.focus({ preventScroll: true });
}

function modalHead({ kicker, title, description }) {
  return `<header class="admin-modal__head">
    <span class="admin-modal__kicker">${kicker}</span>
    <h2 id="admin-modal-title">${title}</h2>
    <p>${description}</p>
  </header>`;
}

function setFormBusy(form, busy, busyLabel = 'Guardando…') {
  if (!form) return;
  form.dataset.busy = busy ? 'true' : 'false';
  form.setAttribute('aria-busy', busy ? 'true' : 'false');
  const submit = $('button[type="submit"]', form);
  if (!submit) return;
  submit.disabled = busy;
  const label = $('span', submit);
  if (!label) return;
  if (busy) {
    submit.dataset.originalLabel = label.textContent;
    label.textContent = busyLabel;
  } else if (submit.dataset.originalLabel) {
    label.textContent = submit.dataset.originalLabel;
  }
}

function clearFormError(form) {
  const box = $('.admin-form__error', form);
  if (box) {
    box.textContent = '';
    box.hidden = true;
  }
  $$('[aria-invalid="true"]', form).forEach((input) => input.removeAttribute('aria-invalid'));
  $$('.admin-field__error', form).forEach((node) => {
    node.textContent = '';
  });
}

function showFormError(form, error, fieldMap) {
  const box = $('.admin-form__error', form);
  const messages = [];
  if (error instanceof ApiError && error.fields) {
    Object.entries(error.fields).forEach(([field, message]) => {
      if (!message) return;
      messages.push(message);
      const targetId = fieldMap[field];
      const target = targetId ? document.getElementById(targetId) : null;
      if (target) target.setAttribute('aria-invalid', 'true');
    });
  }
  if (!messages.length) messages.push(error?.message || 'No se pudo guardar. Revisa los datos e inténtalo de nuevo.');
  if (box) {
    box.textContent = Array.from(new Set(messages)).join(' ');
    box.hidden = false;
  }
  const firstInvalid = $('[aria-invalid="true"]', form);
  if (firstInvalid) firstInvalid.focus({ preventScroll: true });
}

function onModalClick(event) {
  const sigilButton = event.target.closest?.('[data-admin-sigil]');
  if (sigilButton) {
    const value = sigilButton.dataset.adminSigil;
    if (!SIGILS[value]) return;
    modal.sigil = value;
    $$('[data-admin-sigil]').forEach((button) => {
      const active = button.dataset.adminSigil === value;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    return;
  }
  if (event.target.closest?.('[data-relation-add]')) {
    addRelationFromModal();
    return;
  }
  const remove = event.target.closest?.('[data-relation-remove]');
  if (remove) {
    const index = Number(remove.dataset.relationRemove);
    if (Number.isInteger(index) && index >= 0) {
      modal.relations.splice(index, 1);
      renderModalRelations();
    }
  }
}

function addRelationFromModal() {
  const select = $('#admin-relation-target');
  const input = $('#admin-relation-label');
  const id = select?.value;
  if (!id) {
    showToast('No hay otra alma disponible para vincular.');
    return;
  }
  if (modal.relations.some((relation) => relation.character_id === id)) {
    showToast('Ese vínculo ya está añadido.');
    return;
  }
  const target = state.characters.find((character) => character.id === id);
  modal.relations.push({
    character_id: id,
    label: (input?.value || '').replace(/\s+/g, ' ').trim().slice(0, 60),
    name: target?.name || 'Alma',
  });
  if (input) input.value = '';
  renderModalRelations();
  input?.focus({ preventScroll: true });
}

function renderModalRelations() {
  const list = $('#admin-relations-list');
  const select = $('#admin-relation-target');
  if (list) {
    list.innerHTML = modal.relations.length
      ? modal.relations
          .map(
            (relation, index) => `<li class="admin-relation">
              <span><b>${escapeHTML(relation.name)}</b>${relation.label ? ` <em>· ${escapeHTML(relation.label)}</em>` : ''}</span>
              <button type="button" data-relation-remove="${index}" aria-label="Quitar vínculo con ${escapeHTML(relation.name)}">Quitar</button>
            </li>`
          )
          .join('')
      : '<li class="admin-relation admin-relation--empty">Sin vínculos.</li>';
  }
  if (select) {
    const previous = select.value;
    const editingId = modal.kind === 'character' ? modal.data?.id || null : null;
    const used = new Set(modal.relations.map((relation) => relation.character_id));
    const candidates = state.characters.filter((character) => character.id !== editingId && !used.has(character.id));
    select.innerHTML = candidates.length
      ? candidates
          .slice()
          .sort((a, b) => a.name.localeCompare(b.name, 'es'))
          .map(
            (character) =>
              `<option value="${escapeHTML(character.id)}">${escapeHTML(character.name)} · ${escapeHTML(character.owner_name || '—')}</option>`
          )
          .join('')
      : '<option value="">No hay otras almas disponibles</option>';
    if (previous && candidates.some((character) => character.id === previous)) select.value = previous;
  }
}

// ─────────────────────────────────────────────────────────────
//  Editor de personaje
// ─────────────────────────────────────────────────────────────

function openCharacterEditor(id = null) {
  const editing = id ? findCharacter(id) : null;
  if (id && !editing) {
    showToast('El expediente ya no está disponible. Se recargarán los datos.');
    loadAll({ quiet: true });
    return;
  }
  const values = editing || {
    name: '',
    epithet: '',
    archetype: 'soberano',
    era: 'Era Actual',
    sigil: 'sol',
    history: '',
    legacy: '',
    hour: null,
    line_id: null,
    relations: [],
  };
  const sigil = SIGILS[values.sigil] ? values.sigil : 'sol';

  const archetypeOptions = Object.entries(ARCHETYPES)
    .map(([key, value]) => `<option value="${key}" ${key === values.archetype ? 'selected' : ''}>${escapeHTML(value.label)}</option>`)
    .join('');
  const eraOptions = ERAS.map(
    (era) => `<option value="${escapeHTML(era)}" ${era === values.era ? 'selected' : ''}>${escapeHTML(era)}</option>`
  ).join('');
  const hours = state.hours.slice().sort((a, b) => a.n - b.n);
  const hourOptions = [
    '<option value="">Sin hora asignada</option>',
    ...hours.map(
      (hour) =>
        `<option value="${hour.n}" ${Number(values.hour) === hour.n ? 'selected' : ''}>Hora ${escapeHTML(
          ROMANS[hour.n - 1] || String(hour.n)
        )} · ${escapeHTML(hour.name)}</option>`
    ),
  ].join('');
  const lines = state.lines.slice().sort((a, b) => a.name.localeCompare(b.name, 'es'));
  const lineOptions = ['<option value="">Sin raíz</option>'];
  lines.forEach((line) => {
    const suffix = line.status !== 'aprobado' ? ` · ${statusLabel(line.status).toLowerCase()}` : '';
    lineOptions.push(
      `<option value="${escapeHTML(line.id)}" ${values.line_id === line.id ? 'selected' : ''}>${escapeHTML(line.name)}${escapeHTML(
        suffix
      )}</option>`
    );
  });
  if (values.line_id && !lines.some((line) => line.id === values.line_id)) {
    lineOptions.push(
      `<option value="${escapeHTML(values.line_id)}" selected>${escapeHTML(values.line_name || 'Raíz no disponible')}</option>`
    );
  }
  const sigilOptions = Object.entries(SIGILS)
    .map(
      ([key, item]) => `<button class="admin-sigil-btn${key === sigil ? ' is-active' : ''}" type="button" data-admin-sigil="${key}" aria-pressed="${
        key === sigil
      }">
        <span class="admin-sigil-btn__icon" aria-hidden="true">${item.svg}</span>
        <span class="admin-sigil-btn__label">${escapeHTML(item.label)}</span>
      </button>`
    )
    .join('');

  const relations = editing
    ? (editing.relations || []).map((relation) => ({
        character_id: relation.related_character_id,
        label: relation.label || '',
        name: relation.related_name || 'Alma',
      }))
    : [];

  const html = `${modalHead({
    kicker: editing
      ? `Expediente existente · versión ${editing.version} · inscrito por ${escapeHTML(editing.owner_name || '—')}`
      : 'Nuevo expediente · se creará aprobado',
    title: editing ? 'Editar <em>expediente</em>' : 'Inscribir <em>un alma</em>',
    description: editing
      ? 'Los cambios incrementan la versión del expediente y quedan registrados en la auditoría. Si otra sesión guardó antes, se avisará del conflicto.'
      : 'Como custodio, el alma queda aprobada y visible de inmediato en el códice público. El retrato local solo puede añadirlo su creador desde el códice.',
  })}
  <form class="admin-form" id="admin-character-form" novalidate>
    <div class="admin-form__grid">
      <label class="admin-field" for="ac-name">
        <span class="admin-field__label">Nombre <i>*</i></span>
        <input id="ac-name" name="name" type="text" maxlength="42" required autocomplete="off" value="${escapeHTML(values.name)}" placeholder="Ej. Lyra Vael" />
        <span class="admin-field__error" id="ac-name-error" role="alert"></span>
      </label>
      <label class="admin-field" for="ac-epithet">
        <span class="admin-field__label">Epíteto <small>Opcional · máx. 64</small></span>
        <input id="ac-epithet" name="epithet" type="text" maxlength="64" autocomplete="off" value="${escapeHTML(values.epithet || '')}" placeholder="Ej. La que Teje Amaneceres" />
      </label>
      <label class="admin-field" for="ac-archetype">
        <span class="admin-field__label">Arquetipo</span>
        <span class="admin-select-wrap">
          <select id="ac-archetype" name="archetype">${archetypeOptions}</select>
        </span>
      </label>
      <label class="admin-field" for="ac-era">
        <span class="admin-field__label">Era</span>
        <span class="admin-select-wrap">
          <select id="ac-era" name="era">${eraOptions}</select>
        </span>
      </label>
      <label class="admin-field" for="ac-hour">
        <span class="admin-field__label">Hora de la rueda <small>Opcional</small></span>
        <span class="admin-select-wrap">
          <select id="ac-hour" name="hour">${hourOptions}</select>
        </span>
      </label>
      <label class="admin-field" for="ac-line">
        <span class="admin-field__label">Línea de Raíces <small>Opcional</small></span>
        <span class="admin-select-wrap">
          <select id="ac-line" name="line_id">${lineOptions.join('')}</select>
        </span>
      </label>
    </div>

    <fieldset class="admin-field admin-field--sigil">
      <legend class="admin-field__label">Sello del expediente</legend>
      <div class="admin-sigil-grid" role="group" aria-label="Elegir sello">${sigilOptions}</div>
    </fieldset>

    ${
      editing?.image_id
        ? `<p class="admin-note"><span aria-hidden="true">※</span> Este expediente referencia un retrato local. Solo el navegador de su creador puede mostrarlo; aquí se conserva el identificador sin modificarlo.</p>`
        : ''
    }

    <label class="admin-field" for="ac-history">
      <span class="admin-field__label">Historia <small>Opcional · máx. 700</small></span>
      <textarea id="ac-history" name="history" rows="4" maxlength="700" placeholder="¿De dónde viene? ¿Qué desea? ¿A qué renunció?">${escapeHTML(
        values.history || ''
      )}</textarea>
    </label>

    <label class="admin-field" for="ac-legacy">
      <span class="admin-field__label">Legado o cita <small>Opcional · máx. 260</small></span>
      <textarea id="ac-legacy" name="legacy" rows="2" maxlength="260" placeholder="Una frase que el tiempo no pudo borrar…">${escapeHTML(
        values.legacy || ''
      )}</textarea>
    </label>

    <fieldset class="admin-field admin-field--relations">
      <legend class="admin-field__label">Vínculos con otras almas <small>Opcional · máx. 20</small></legend>
      <div class="admin-relation-row">
        <span class="admin-select-wrap admin-relation-row__select">
          <select id="admin-relation-target" aria-label="Personaje relacionado"></select>
        </span>
        <input id="admin-relation-label" type="text" maxlength="60" placeholder="Vínculo (ej. rival, mentor, hermana)" aria-label="Etiqueta del vínculo" autocomplete="off" />
        <button class="admin-btn admin-btn--ghost admin-btn--sm" type="button" data-relation-add><span>Añadir</span></button>
      </div>
      <ul class="admin-relations" id="admin-relations-list"></ul>
    </fieldset>

    <p class="admin-form__error" id="admin-form-error" role="alert" hidden></p>

    <div class="admin-form__foot">
      <p>Los campos se validan de nuevo en el servidor. Los mensajes de error indican qué corregir.</p>
      <div class="admin-form__actions">
        <button class="admin-btn admin-btn--text" type="button" data-modal-close>Cancelar</button>
        <button class="admin-btn admin-btn--gold" type="submit">
          <span>${editing ? 'Guardar cambios' : 'Inscribir alma'}</span>
        </button>
      </div>
    </div>
  </form>`;

  openModal({ kind: 'character', data: editing, html, relations, sigil });
  renderModalRelations();

  const form = $('#admin-character-form');
  if (!form) return;
  const fieldMap = {
    name: 'ac-name',
    epithet: 'ac-epithet',
    archetype: 'ac-archetype',
    era: 'ac-era',
    hour: 'ac-hour',
    line_id: 'ac-line',
    history: 'ac-history',
    legacy: 'ac-legacy',
  };

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (form.dataset.busy === 'true') return;
    clearFormError(form);

    const nameInput = $('#ac-name');
    const name = nameInput.value.replace(/\s+/g, ' ').trim();
    if (!name) {
      const nameError = $('#ac-name-error');
      if (nameError) nameError.textContent = 'Toda alma necesita un nombre antes de ser inscrita.';
      nameInput.setAttribute('aria-invalid', 'true');
      nameInput.focus({ preventScroll: true });
      return;
    }

    const payload = {
      name,
      epithet: $('#ac-epithet').value,
      archetype: $('#ac-archetype').value,
      era: $('#ac-era').value,
      sigil: modal.sigil,
      history: $('#ac-history').value,
      legacy: $('#ac-legacy').value,
      hour: $('#ac-hour').value ? Number($('#ac-hour').value) : null,
      line_id: $('#ac-line').value || null,
      image_id: editing?.image_id ?? null,
      relations: modal.relations.map((relation) => ({ character_id: relation.character_id, label: relation.label })),
    };

    setFormBusy(form, true, 'Guardando…');
    try {
      const res = editing
        ? await api.updateCharacter(editing.id, { ...payload, version: editing.version })
        : await api.createCharacter(payload);
      setFormBusy(form, false);
      closeModal();
      showToast(
        editing
          ? `«${res.character.name}» actualizado (versión ${res.character.version}).`
          : `«${res.character.name}» inscrito y aprobado en el códice.`
      );
      await loadAll({ quiet: true });
    } catch (error) {
      setFormBusy(form, false);
      if (error instanceof ApiError && error.code === 'version_conflict') {
        closeModal();
        showToast('Conflicto de versiones: el expediente cambió mientras lo editabas. Se han recargado los datos; revisa la versión más reciente.');
        await loadAll({ quiet: true });
        return;
      }
      if (handleAuthFailure(error)) return;
      showFormError(form, error, fieldMap);
    }
  });

  $('#ac-name')?.addEventListener('input', () => {
    const error = $('#ac-name-error');
    if (error) error.textContent = '';
    $('#ac-name')?.removeAttribute('aria-invalid');
  });
}

// ─────────────────────────────────────────────────────────────
//  Editor de Línea de Raíces
// ─────────────────────────────────────────────────────────────

function linePreviewText(rawValue) {
  const raw = rawValue.trim();
  if (!raw) return 'Escribe un nombre: se guardará con el prefijo «Línea».';
  const alreadyPrefixed = /^l[ií]nea\s+/i.test(raw);
  const full = alreadyPrefixed ? raw.replace(/^l[ií]nea\s+/i, 'Línea ') : `Línea ${raw}`;
  return `Se guardará como «${full}».`;
}

function openLineEditor(id = null) {
  const editing = id ? findLine(id) : null;
  if (id && !editing) {
    showToast('La línea ya no está disponible. Se recargarán los datos.');
    loadAll({ quiet: true });
    return;
  }
  const values = editing || { name: '', description: '', history: '', status: 'aprobado' };
  const statusOptions = [
    ['aprobado', 'Aprobada'],
    ['pendiente', 'Pendiente'],
    ['rechazado', 'Rechazada'],
  ]
    .map(
      ([value, label]) =>
        `<option value="${value}" ${(values.status || 'aprobado') === value ? 'selected' : ''}>${label}</option>`
    )
    .join('');

  const html = `${modalHead({
    kicker: editing ? `Raíz existente · versión ${editing.version}` : 'Nueva raíz del códice',
    title: editing ? 'Editar <em>línea de Raíces</em>' : 'Crear <em>línea de Raíces</em>',
    description: editing
      ? 'El nombre completo no puede superar los 80 caracteres. Los cambios de una línea no modifican las almas ya vinculadas.'
      : 'El nombre se guardará automáticamente con el prefijo «Línea». Podrás vincular personajes a ella desde el editor de cada alma o al editarla.',
  })}
  <form class="admin-form" id="admin-line-form" novalidate>
    <label class="admin-field" for="al-name">
      <span class="admin-field__label">Nombre de la raíz <i>*</i></span>
      <input id="al-name" name="name" type="text" maxlength="74" required autocomplete="off" value="${escapeHTML(
        values.name || ''
      )}" placeholder="Ej. de los Vael" />
      <span class="admin-field__hint" id="line-name-preview">${escapeHTML(linePreviewText(values.name || ''))}</span>
      <span class="admin-field__error" id="al-name-error" role="alert"></span>
    </label>

    <label class="admin-field" for="al-status">
      <span class="admin-field__label">Estado de la línea</span>
      <span class="admin-select-wrap">
        <select id="al-status" name="status">${statusOptions}</select>
      </span>
      <span class="admin-field__hint">Solo los custodios pueden fijar el estado de una línea. Las líneas creadas por inscriptores se aprueban automáticamente.</span>
    </label>

    <label class="admin-field" for="al-description">
      <span class="admin-field__label">Descripción <small>Opcional · máx. 500</small></span>
      <textarea id="al-description" name="description" rows="3" maxlength="500" placeholder="¿Qué une a las almas de esta raíz?">${escapeHTML(
        values.description || ''
      )}</textarea>
    </label>

    <label class="admin-field" for="al-history">
      <span class="admin-field__label">Historia de la línea <small>Opcional · máx. 1200</small></span>
      <textarea id="al-history" name="history" rows="5" maxlength="1200" placeholder="Origen, juramentos, heridas y destino de la raíz…">${escapeHTML(
        values.history || ''
      )}</textarea>
    </label>

    <p class="admin-form__error" id="admin-form-error" role="alert" hidden></p>

    <div class="admin-form__foot">
      <p>Los campos se validan de nuevo en el servidor. Los cambios quedan registrados en la auditoría.</p>
      <div class="admin-form__actions">
        <button class="admin-btn admin-btn--text" type="button" data-modal-close>Cancelar</button>
        <button class="admin-btn admin-btn--gold" type="submit">
          <span>${editing ? 'Guardar cambios' : 'Crear línea'}</span>
        </button>
      </div>
    </div>
  </form>`;

  openModal({ kind: 'line', data: editing, html });

  const form = $('#admin-line-form');
  if (!form) return;
  const fieldMap = {
    name: 'al-name',
    status: 'al-status',
    description: 'al-description',
    history: 'al-history',
  };
  const nameInput = $('#al-name');
  const preview = $('#line-name-preview');

  nameInput?.addEventListener('input', () => {
    if (preview) preview.textContent = linePreviewText(nameInput.value);
    const error = $('#al-name-error');
    if (error) error.textContent = '';
    nameInput.removeAttribute('aria-invalid');
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (form.dataset.busy === 'true') return;
    clearFormError(form);

    const name = nameInput.value.replace(/\s+/g, ' ').trim();
    if (!name) {
      const nameError = $('#al-name-error');
      if (nameError) nameError.textContent = 'La raíz necesita un nombre antes de ser creada.';
      nameInput.setAttribute('aria-invalid', 'true');
      nameInput.focus({ preventScroll: true });
      return;
    }

    const payload = {
      name,
      status: $('#al-status').value,
      description: $('#al-description').value,
      history: $('#al-history').value,
    };

    setFormBusy(form, true, 'Guardando…');
    try {
      const res = editing
        ? await api.updateLine(editing.id, { ...payload, version: editing.version })
        : await api.createLine(payload);
      setFormBusy(form, false);
      closeModal();
      showToast(
        editing
          ? `«${res.line.name}» actualizada (versión ${res.line.version}).`
          : `«${res.line.name}» creada en el códice.`
      );
      await loadAll({ quiet: true });
    } catch (error) {
      setFormBusy(form, false);
      if (error instanceof ApiError && error.code === 'version_conflict') {
        closeModal();
        showToast('Conflicto de versiones: la línea cambió mientras la editabas. Se han recargado los datos; revisa la versión más reciente.');
        await loadAll({ quiet: true });
        return;
      }
      if (handleAuthFailure(error)) return;
      showFormError(form, error, fieldMap);
    }
  });
}

// ─────────────────────────────────────────────────────────────
//  Editor de Hora
// ─────────────────────────────────────────────────────────────

function openHourEditor(n) {
  const hourNumber = Number(n);
  const editing = state.hours.find((hour) => hour.n === hourNumber);
  if (!editing) {
    showToast('La hora indicada no existe. Se recargarán los datos.');
    loadAll({ quiet: true });
    return;
  }
  const roman = ROMANS[editing.n - 1] || String(editing.n);
  const archetypeOptions = Object.entries(ARCHETYPES)
    .map(
      ([key, value]) =>
        `<option value="${key}" ${key === editing.archetype ? 'selected' : ''}>${escapeHTML(value.label)}</option>`
    )
    .join('');

  const html = `${modalHead({
    kicker: `Hora ${escapeHTML(roman)} de XII · versión ${editing.version}`,
    title: `Editar <em>${escapeHTML(editing.name)}</em>`,
    description:
      'Este texto aparece en la Rueda de las Horas del códice público y define el arquetipo sugerido para quienes eligen esta hora.',
  })}
  <form class="admin-form" id="admin-hour-form" novalidate>
    <label class="admin-field" for="ah-name">
      <span class="admin-field__label">Nombre de la hora <i>*</i> <small>máx. 80</small></span>
      <input id="ah-name" name="name" type="text" maxlength="80" required autocomplete="off" value="${escapeHTML(
        editing.name
      )}" />
    </label>

    <label class="admin-field" for="ah-archetype">
      <span class="admin-field__label">Arquetipo sugerido</span>
      <span class="admin-select-wrap">
        <select id="ah-archetype" name="archetype">${archetypeOptions}</select>
      </span>
    </label>

    <label class="admin-field" for="ah-text">
      <span class="admin-field__label">Texto de la hora <i>*</i> <small>máx. 600</small></span>
      <textarea id="ah-text" name="text" rows="6" maxlength="600" required>${escapeHTML(editing.text)}</textarea>
    </label>

    <p class="admin-form__error" id="admin-form-error" role="alert" hidden></p>

    <div class="admin-form__foot">
      <p>La hora ${escapeHTML(roman)} se actualizará en la rueda pública al guardar. La versión anterior podrá restaurarse desde la lista.</p>
      <div class="admin-form__actions">
        <button class="admin-btn admin-btn--text" type="button" data-modal-close>Cancelar</button>
        <button class="admin-btn admin-btn--gold" type="submit">
          <span>Guardar hora</span>
        </button>
      </div>
    </div>
  </form>`;

  openModal({ kind: 'hour', data: editing, html });

  const form = $('#admin-hour-form');
  if (!form) return;
  const fieldMap = { name: 'ah-name', text: 'ah-text', archetype: 'ah-archetype' };

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (form.dataset.busy === 'true') return;
    clearFormError(form);

    const payload = {
      name: $('#ah-name').value.replace(/\s+/g, ' ').trim(),
      text: $('#ah-text').value,
      archetype: $('#ah-archetype').value,
      version: editing.version,
    };
    setFormBusy(form, true, 'Guardando…');
    try {
      const res = await api.updateHour(hourNumber, payload);
      setFormBusy(form, false);
      closeModal();
      showToast(`Hora ${roman} actualizada (versión ${res.hour.version}).`);
      await loadAll({ quiet: true });
    } catch (error) {
      setFormBusy(form, false);
      if (error instanceof ApiError && error.code === 'version_conflict') {
        closeModal();
        showToast(`Conflicto de versiones: la Hora ${roman} cambió mientras la editabas. Se han recargado los datos; revisa la versión más reciente.`);
        await loadAll({ quiet: true });
        return;
      }
      if (handleAuthFailure(error)) return;
      showFormError(form, error, fieldMap);
    }
  });
}

// ─────────────────────────────────────────────────────────────
//  Vista previa pública del expediente
// ─────────────────────────────────────────────────────────────

function openCharacterPreview(id) {
  const character = findCharacter(id);
  if (!character) {
    showToast('El expediente ya no está disponible. Se recargarán los datos.');
    loadAll({ quiet: true });
    return;
  }
  const sigil = SIGILS[character.sigil] || SIGILS.sol;
  const archetype = ARCHETYPES[character.archetype]?.label || character.archetype;
  const status = statusKey(character.status);
  const relations = Array.isArray(character.relations) ? character.relations : [];
  const folio = Math.max(1, folioFor(character.id));

  const portrait = character.image_id
    ? `<div class="sheet-portrait" id="admin-preview-portrait" data-state="loading">
        <div class="sheet-portrait__media" id="admin-preview-media">
          <span class="sheet-portrait__loading">Buscando retrato local…</span>
        </div>
        <span class="sheet-portrait__caption" id="admin-preview-caption"></span>
      </div>`
    : '';

  const details = [];
  if (character.hour) {
    details.push(`<div><dt>Hora de la rueda</dt><dd>${escapeHTML(hourLabel(character.hour))}</dd></div>`);
  }
  if (character.line_name) {
    details.push(`<div><dt>Línea de Raíces</dt><dd>${escapeHTML(character.line_name)}</dd></div>`);
  }
  details.push(
    `<div><dt>Última versión</dt><dd>Versión ${character.version} · ${escapeHTML(formatDateTime(character.updated_at))}</dd></div>`
  );

  const relationsHtml = relations.length
    ? `<div class="char-sheet__section char-sheet__relations">
        <h3>Vínculos</h3>
        <ul class="sheet-relations">${relations
          .map(
            (relation) =>
              `<li><b>${escapeHTML(relation.related_name)}</b>${relation.label ? ` <span>· ${escapeHTML(relation.label)}</span>` : ''}</li>`
          )
          .join('')}</ul>
      </div>`
    : '';

  const html = `<div class="char-sheet admin-preview" id="admin-preview-sheet" data-preview-id="${escapeHTML(character.id)}">
    <div class="char-sheet__crest">
      <span class="char-sheet__ornament char-sheet__ornament--l" aria-hidden="true"></span>
      <div class="char-sheet__sigil" aria-hidden="true">${sigil.svg}</div>
      <span class="char-sheet__ornament char-sheet__ornament--r" aria-hidden="true"></span>
    </div>
    ${portrait}
    <span class="char-sheet__folio">EXPEDIENTE ${pad(folio, 3)}</span>
    <h2 class="char-sheet__name">${escapeHTML(character.name)}</h2>
    <p class="char-sheet__epithet">${character.epithet ? escapeHTML(character.epithet) : 'Sin epíteto'}</p>
    <div class="char-sheet__tags">
      <span>${escapeHTML(archetype)}</span>
      <span>${escapeHTML(character.era)}</span>
      <span>${escapeHTML(formatChronicleDate(character.created_at))}</span>
      <span class="char-sheet__status char-sheet__status--${status}" ${status === 'aprobado' ? 'hidden' : ''}>${escapeHTML(
        statusLabel(character.status)
      )}</span>
    </div>
    <p class="char-sheet__by">Inscrito por <b>${escapeHTML(character.owner_name || '—')}</b></p>
    <div class="ornament" aria-hidden="true"><span></span><i>✦</i><span></span></div>
    <dl class="char-sheet__details" id="char-details">
      ${details.join('')}
    </dl>
    ${
      character.history
        ? `<div class="char-sheet__section char-sheet__story">
            <h3>Historia</h3>
            <p>${escapeHTML(character.history)}</p>
          </div>`
        : ''
    }
    ${
      character.legacy
        ? `<blockquote class="char-sheet__quote"><p>«${escapeHTML(
            character.legacy.replace(/^[«»"“”]+|[«»"“”]+$/g, '')
          )}»</p></blockquote>`
        : ''
    }
    ${relationsHtml}
    ${
      !character.history && !character.legacy && !relations.length
        ? '<p class="admin-preview__blank">Este expediente aún no tiene historia, legado ni vínculos inscritos. Así se mostrará en el códice público.</p>'
        : ''
    }
    <div class="char-sheet__actions admin-preview__actions">
      <span class="admin-preview__hint">Vista previa · así se ve el expediente en el códice público</span>
      <button class="btn btn--gold" type="button" data-modal-close><span class="btn__label">Cerrar vista previa</span></button>
    </div>
  </div>`;

  openModal({ kind: 'preview', data: character, html });

  if (character.image_id) {
    const token = modal.previewToken;
    const imageId = character.image_id;
    getImageURL(imageId)
      .then((url) => {
        if (!modal.open || modal.previewToken !== token) return;
        const frame = $('#admin-preview-portrait');
        const media = $('#admin-preview-media');
        const caption = $('#admin-preview-caption');
        if (!frame || !media) return;
        if (url) {
          frame.dataset.state = 'ready';
          media.innerHTML = '';
          const img = document.createElement('img');
          img.className = 'sheet-portrait__img';
          img.src = url;
          img.alt = `Retrato de ${character.name}`;
          img.loading = 'lazy';
          media.appendChild(img);
          if (caption) caption.textContent = 'Retrato local · visible solo en este navegador';
        } else {
          frame.dataset.state = 'missing';
          media.innerHTML = `<div class="sheet-portrait__missing">
            <span class="sheet-portrait__seal" aria-hidden="true">${sigil.svg}</span>
            <span class="sheet-portrait__missing-text">imagen local no disponible</span>
          </div>`;
          if (caption) caption.textContent = 'El retrato está guardado en el navegador de quien inscribió el alma.';
        }
      })
      .catch(() => {
        if (!modal.open || modal.previewToken !== token) return;
        const frame = $('#admin-preview-portrait');
        const media = $('#admin-preview-media');
        if (frame && media) {
          frame.dataset.state = 'missing';
          media.innerHTML = `<div class="sheet-portrait__missing">
            <span class="sheet-portrait__seal" aria-hidden="true">${sigil.svg}</span>
            <span class="sheet-portrait__missing-text">imagen local no disponible</span>
          </div>`;
        }
      });
  }
}

// ─────────────────────────────────────────────────────────────
//  Pestañas y eventos
// ─────────────────────────────────────────────────────────────

function setTab(tab, { updateHash = true } = {}) {
  const next = TABS.includes(tab) ? tab : 'characters';
  state.tab = next;
  $$('[data-admin-tab]').forEach((button) => {
    const active = button.dataset.adminTab === next;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-selected', active ? 'true' : 'false');
    button.tabIndex = active ? 0 : -1;
  });
  TABS.forEach((name) => {
    const panel = $(`#admin-panel-${name}`);
    if (panel) panel.hidden = name !== next;
  });
  if (updateHash) {
    try {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#${next}`);
    } catch {
      // Si el navegador bloquea history, las pestañas siguen funcionando.
    }
  }
}

function handleTabKeys(event) {
  const tab = event.target.closest?.('[data-admin-tab]');
  if (!tab || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const buttons = $$('[data-admin-tab]');
  const currentIndex = buttons.indexOf(tab);
  let nextIndex = currentIndex;
  if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + buttons.length) % buttons.length;
  else if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % buttons.length;
  else if (event.key === 'Home') nextIndex = 0;
  else if (event.key === 'End') nextIndex = buttons.length - 1;
  const target = buttons[nextIndex];
  if (!target) return;
  setTab(target.dataset.adminTab);
  target.focus({ preventScroll: true });
}

function handleDocumentClick(event) {
  if (event.target.closest?.('[data-modal-close]')) {
    closeModal();
    return;
  }

  const tab = event.target.closest?.('[data-admin-tab]');
  if (tab) {
    setTab(tab.dataset.adminTab);
    return;
  }

  const filter = event.target.closest?.('[data-char-filter]');
  if (filter) {
    state.charFilter = filter.dataset.charFilter || 'all';
    renderCharacters();
    return;
  }

  if (event.target.closest?.('#new-line')) {
    openLineEditor();
    return;
  }

  const actionButtonEl = event.target.closest?.('[data-action]');
  if (!actionButtonEl) return;
  const id = actionButtonEl.dataset.id;
  const action = actionButtonEl.dataset.action;

  switch (action) {
    case 'char-approve':
      moderateCharacter(id, 'aprobado', actionButtonEl);
      break;
    case 'char-reject':
      moderateCharacter(id, 'rechazado', actionButtonEl);
      break;
    case 'char-preview':
      openCharacterPreview(id);
      break;
    case 'char-edit':
      openCharacterEditor(id);
      break;
    case 'char-restore':
      restoreCharacter(id, actionButtonEl);
      break;
    case 'char-delete':
      if (armConfirm(actionButtonEl)) deleteCharacter(id, actionButtonEl);
      break;
    case 'line-edit':
      openLineEditor(id);
      break;
    case 'line-restore':
      restoreLine(id, actionButtonEl);
      break;
    case 'line-delete':
      if (armConfirm(actionButtonEl)) deleteLine(id, actionButtonEl);
      break;
    case 'hour-edit':
      openHourEditor(Number(actionButtonEl.dataset.hour || id));
      break;
    case 'hour-restore':
      restoreHour(Number(actionButtonEl.dataset.hour || id), actionButtonEl);
      break;
    case 'user-role':
      changeUserRole(id, actionButtonEl.dataset.role, actionButtonEl);
      break;
    default:
      break;
  }
}

function handleKeydown(event) {
  if (event.key === 'Escape' && modal.open) {
    event.preventDefault();
    closeModal();
    return;
  }
  if (event.key === 'Tab' && modal.open) {
    const dialog = $('#admin-modal-dialog');
    if (!dialog) return;
    const focusable = $$(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      dialog
    ).filter((element) => element.offsetParent !== null || element === document.activeElement);
    if (!focusable.length) {
      event.preventDefault();
      dialog.focus();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && (active === first || !dialog.contains(active))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || !dialog.contains(active))) {
      event.preventDefault();
      first.focus();
    }
    return;
  }
  handleTabKeys(event);
}

async function handleLogout() {
  const button = $('#admin-logout');
  if (button.disabled) return;
  button.disabled = true;
  try {
    await api.logout();
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 401)) {
      button.disabled = false;
      showToast(error?.message || 'No se pudo cerrar la sesión. Inténtalo de nuevo.');
      return;
    }
  }
  window.location.replace('/login');
}

function initStaticEvents() {
  document.addEventListener('click', handleDocumentClick);
  document.addEventListener('keydown', handleKeydown);
  $('#admin-modal')?.addEventListener('click', onModalClick);
  $('#admin-logout')?.addEventListener('click', handleLogout);

  $('#refresh-admin')?.addEventListener('click', async (event) => {
    const button = event.currentTarget;
    if (button.disabled) return;
    button.disabled = true;
    button.classList.add('is-busy');
    const ok = await loadAll();
    button.disabled = false;
    button.classList.remove('is-busy');
    if (ok) showToast('Datos del códice recargados.');
  });

  $('#character-search')?.addEventListener('input', (event) => {
    state.charSearch = event.target.value;
    renderCharacters();
  });

  $('#audit-filter')?.addEventListener('change', (event) => {
    state.auditFilter = event.target.value;
    renderAudit();
  });

  $('#admin-boot-retry')?.addEventListener('click', () => boot());
}

// ─────────────────────────────────────────────────────────────
//  Arranque
// ─────────────────────────────────────────────────────────────

async function boot() {
  if (booting) return;
  booting = true;
  const bootEl = $('#admin-boot');
  const bootText = $('#admin-boot-text');
  const retry = $('#admin-boot-retry');
  if (retry) retry.hidden = true;
  if (bootText) bootText.textContent = 'Verificando tu sesión de administrador…';
  if (bootEl) bootEl.hidden = false;
  document.body.classList.remove('is-ready');

  try {
    const data = await api.me();
    if (!data.user) {
      redirectToLogin();
      return;
    }
    if (data.user.role !== 'admin') {
      redirectToLogin();
      return;
    }
    state.user = data.user;
    const userLabel = $('#admin-username');
    if (userLabel) userLabel.textContent = data.user.username;

    const ok = await loadAll();
    if (!ok) {
      if (bootText) bootText.textContent = 'No se pudieron cargar los datos del códice. Comprueba tu conexión e inténtalo de nuevo.';
      if (retry) retry.hidden = false;
      return;
    }

    const hashTab = window.location.hash.replace('#', '');
    setTab(TABS.includes(hashTab) ? hashTab : 'characters', { updateHash: false });
    if (bootEl) bootEl.hidden = true;
    document.body.classList.add('is-ready');
  } catch (error) {
    if (bootText) {
      bootText.textContent =
        error instanceof ApiError
          ? error.message
          : 'No se pudo conectar con el servidor del códice. Comprueba tu conexión e inténtalo de nuevo.';
    }
    if (retry) retry.hidden = false;
  } finally {
    booting = false;
  }
}

initStaticEvents();
boot();
