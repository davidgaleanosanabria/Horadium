// ─────────────────────────────────────────────────────────────
//  HORARIUM · Acceso al códice (login y registro)
// ─────────────────────────────────────────────────────────────

import '@fontsource/cinzel-decorative/latin-700.css';
import '@fontsource/cinzel/latin-500.css';
import '@fontsource/cinzel/latin-600.css';
import '@fontsource/cormorant-garamond/latin-400-italic.css';
import '@fontsource/cormorant-garamond/latin-600.css';
import '@fontsource/cormorant-garamond/latin-600-italic.css';
import '@fontsource/manrope/latin-400.css';
import '@fontsource/manrope/latin-500.css';
import '@fontsource/manrope/latin-600.css';
import '@fontsource/manrope/latin-700.css';

import './login.css';
import { api, ApiError } from './api.js';
import { safeNextPath } from './ui.js';

const $ = (selector, scope = document) => scope.querySelector(selector);
const $$ = (selector, scope = document) => Array.from(scope.querySelectorAll(selector));

const params = new URLSearchParams(window.location.search);
const nextParam = params.get('next');

const ui = {
  loading: $('#auth-loading'),
  content: $('#auth-content'),
  tabs: $('#auth-tabs'),
  tabsButtons: $$('.auth-tab'),
  form: $('#auth-form'),
  kicker: $('#auth-kicker'),
  title: $('#auth-title'),
  subtitle: $('#auth-subtitle'),
  username: $('#auth-username'),
  password: $('#auth-password'),
  usernameError: $('#auth-username-error'),
  passwordError: $('#auth-password-error'),
  passwordHint: $('#auth-password-hint'),
  passwordToggle: $('#auth-password-toggle'),
  error: $('#auth-error'),
  submit: $('#auth-submit'),
  submitLabel: $('#auth-submit-label'),
  session: $('#auth-session'),
  sessionUser: $('#auth-session-user'),
  sessionRole: $('#auth-session-role'),
  continueLink: $('#auth-continue'),
  continueLabel: $('#auth-continue-label'),
  logout: $('#auth-logout'),
};

const COPY = {
  login: {
    kicker: 'Sesión de inscriptor',
    title: 'Abre de nuevo el códice',
    subtitle: 'Introduce tu nombre de usuario y tu contraseña para continuar.',
    submit: 'Entrar al códice',
    busy: 'Abriendo el códice…',
  },
  register: {
    kicker: 'Nueva alma en el códice',
    title: 'Crea tu cuenta de inscriptor',
    subtitle: 'Elige un nombre de usuario y una contraseña. Al registrarte entrarás directamente en tu sesión.',
    submit: 'Crear cuenta y entrar',
    busy: 'Inscribiendo tu cuenta…',
  },
};

let mode = 'login';
let busy = false;
let currentUser = null;

function destinationFor(user) {
  const isAdmin = user?.role === 'admin';
  if (isAdmin) {
    const next = safeNextPath(nextParam, '/admin');
    return next.startsWith('/login') ? '/admin' : next;
  }
  const next = safeNextPath(nextParam, '/');
  return next === '/admin' || next.startsWith('/admin/') || next.startsWith('/login') ? '/' : next;
}

function clearErrors() {
  ui.usernameError.textContent = '';
  ui.passwordError.textContent = '';
  ui.error.hidden = true;
  ui.error.textContent = '';
  ui.username.removeAttribute('aria-invalid');
  ui.password.removeAttribute('aria-invalid');
}

function showError(message) {
  ui.error.textContent = message;
  ui.error.hidden = false;
}

function applyMode(nextMode, { focus = false } = {}) {
  mode = nextMode === 'register' ? 'register' : 'login';
  const copy = COPY[mode];
  ui.tabsButtons.forEach((button) => {
    const active = button.dataset.mode === mode;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-selected', active ? 'true' : 'false');
    button.tabIndex = active ? 0 : -1;
  });
  ui.kicker.textContent = copy.kicker;
  ui.title.textContent = copy.title;
  ui.subtitle.textContent = copy.subtitle;
  ui.submitLabel.textContent = copy.submit;
  ui.passwordHint.hidden = mode !== 'register';
  ui.password.autocomplete = mode === 'register' ? 'new-password' : 'current-password';
  clearErrors();
  if (focus) ui.username.focus({ preventScroll: true });
}

function setBusy(value) {
  busy = value;
  ui.form.setAttribute('aria-busy', value ? 'true' : 'false');
  ui.submit.disabled = value;
  ui.username.disabled = value;
  ui.password.disabled = value;
  ui.submitLabel.textContent = value ? COPY[mode].busy : COPY[mode].submit;
}

function showSession(user) {
  currentUser = user;
  ui.tabs.hidden = true;
  ui.form.hidden = true;
  ui.session.hidden = false;
  ui.sessionUser.textContent = user.username;
  ui.sessionRole.textContent =
    user.role === 'admin' ? 'Custodio del códice · acceso al panel de administración' : 'Inscriptor · puede inscribir y editar sus propias almas';
  const dest = destinationFor(user);
  ui.continueLink.setAttribute('href', dest);
  if (user.role === 'admin' && dest === '/admin') {
    ui.continueLabel.textContent = 'Ir al panel del custodio';
  } else if (user.role === 'admin') {
    ui.continueLabel.textContent = 'Continuar al panel';
  } else {
    ui.continueLabel.textContent = 'Continuar al códice';
  }
}

function showForm() {
  currentUser = null;
  ui.session.hidden = true;
  ui.form.hidden = false;
  ui.tabs.hidden = false;
  showCard();
  applyMode(mode);
}

function showCard() {
  ui.loading.hidden = true;
  ui.content.hidden = false;
  document.body.classList.add('is-loaded');
}

async function handleSubmit(event) {
  event.preventDefault();
  if (busy) return;
  clearErrors();

  const username = ui.username.value.trim();
  const password = ui.password.value;
  let valid = true;

  if (!username) {
    ui.usernameError.textContent = 'Escribe tu nombre de usuario.';
    ui.username.setAttribute('aria-invalid', 'true');
    valid = false;
  }
  if (!password) {
    ui.passwordError.textContent = 'Escribe tu contraseña.';
    ui.password.setAttribute('aria-invalid', 'true');
    valid = false;
  } else if (mode === 'register' && password.length < 8) {
    ui.passwordError.textContent = 'La contraseña debe tener al menos 8 caracteres.';
    ui.password.setAttribute('aria-invalid', 'true');
    valid = false;
  }

  if (!valid) {
    (ui.username.getAttribute('aria-invalid') === 'true' ? ui.username : ui.password).focus();
    return;
  }

  setBusy(true);
  try {
    const result = mode === 'register' ? await api.register(username, password) : await api.login(username, password);
    showSession(result.user);
    window.location.assign(destinationFor(result.user));
  } catch (error) {
    if (error instanceof ApiError) {
      if (error.fields) {
        if (error.fields.username) {
          ui.usernameError.textContent = error.fields.username;
          ui.username.setAttribute('aria-invalid', 'true');
        }
        if (error.fields.password) {
          ui.passwordError.textContent = error.fields.password;
          ui.password.setAttribute('aria-invalid', 'true');
        }
      }
      const hasFieldErrors = Boolean(error.fields?.username || error.fields?.password);
      // Los errores de credenciales y de límite de intentos son deliberadamente genéricos.
      showError(error.message || (mode === 'register' ? 'No se pudo crear la cuenta.' : 'No se pudo iniciar sesión.'));
      if (error.code === 'invalid_credentials') {
        ui.username.setAttribute('aria-invalid', 'true');
        ui.password.setAttribute('aria-invalid', 'true');
      }
      if (!hasFieldErrors && error.fields && !error.message) {
        showError('Revisa los datos introducidos.');
      }
    } else {
      showError('No se pudo completar la solicitud. Inténtalo de nuevo.');
    }
    setBusy(false);
  }
}

function initTabs() {
  ui.tabs.addEventListener('click', (event) => {
    const button = event.target.closest?.('.auth-tab');
    if (!button || busy) return;
    applyMode(button.dataset.mode, { focus: false });
  });

  ui.tabs.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const index = ui.tabsButtons.findIndex((button) => button.dataset.mode === mode);
    let nextIndex = index;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      const direction = event.key === 'ArrowRight' ? 1 : -1;
      nextIndex = (index + direction + ui.tabsButtons.length) % ui.tabsButtons.length;
    } else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = ui.tabsButtons.length - 1;
    const target = ui.tabsButtons[nextIndex];
    applyMode(target.dataset.mode, { focus: false });
    target.focus({ preventScroll: true });
  });
}

function initForm() {
  ui.form.addEventListener('submit', handleSubmit);
  [ui.username, ui.password].forEach((input) => {
    input.addEventListener('input', () => {
      input.removeAttribute('aria-invalid');
      const errorNode = input === ui.username ? ui.usernameError : ui.passwordError;
      errorNode.textContent = '';
      if (!ui.error.hidden) {
        ui.error.hidden = true;
        ui.error.textContent = '';
      }
    });
  });

  ui.passwordToggle.addEventListener('click', () => {
    const show = ui.password.type === 'password';
    ui.password.type = show ? 'text' : 'password';
    ui.passwordToggle.setAttribute('aria-pressed', show ? 'true' : 'false');
    ui.passwordToggle.setAttribute('aria-label', show ? 'Ocultar contraseña' : 'Mostrar contraseña');
    ui.password.focus({ preventScroll: true });
  });

  ui.logout.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    ui.logout.disabled = true;
    try {
      await api.logout();
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) {
        ui.logout.disabled = false;
        busy = false;
        showError(error?.message || 'No se pudo cerrar la sesión. Inténtalo de nuevo.');
        return;
      }
    }
    ui.logout.disabled = false;
    busy = false;
    currentUser = null;
    showForm();
    ui.sessionRole.textContent = '';
    ui.submitLabel.textContent = COPY[mode].submit;
  });
}

async function boot() {
  initTabs();
  initForm();
  applyMode(nextParam && params.get('mode') === 'register' ? 'register' : 'login');

  try {
    const data = await api.me();
    if (data.user) {
      showCard();
      showSession(data.user);
      return;
    }
  } catch {
    // Si el servidor no responde, se muestra el formulario para que el usuario lo intente.
  }
  showCard();
  applyMode('login');
  document.body.classList.add('is-loaded');
  window.setTimeout(() => ui.username.focus({ preventScroll: true }), 260);
}

boot();
