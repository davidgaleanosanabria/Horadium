// ─────────────────────────────────────────────────────────────
//  HORARIUM · Prueba E2E de escritorio (servidor real + Chrome)
//
//  Arranca un servidor aislado con base SQLite temporal, un
//  administrador aleatorio y COOKIE_SECURE=false solo para la
//  prueba HTTP local. Recorre el flujo completo:
//    invitado → registro → personajes pendientes con retrato local
//    → moderación en /admin → líneas, horas, auditoría y roles
//    → conflicto de versiones 409 → imagen ausente en otro navegador
//    → exportar/importar JSON → cierre de sesión y visibilidad pública.
//
//  Uso: node scripts/smoke.mjs
// ─────────────────────────────────────────────────────────────

import { chromium } from 'playwright-core';
import { mkdirSync, readFileSync } from 'node:fs';
import { startTestServer } from './_test-server.mjs';

const CHROME = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const SHOTS = 'shots';
mkdirSync(SHOTS, { recursive: true });

let passed = 0;
const failures = [];
function check(condition, label, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`  ✔ ${label}`);
  } else {
    failures.push(label);
    console.log(`  ✖ ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

const logs = [];
const errors = [];
function watch(page, label) {
  page.on('console', (msg) => {
    const text = msg.text();
    const type = msg.type();
    // Los 401/409 provocados a propósito en las pruebas de conflicto son esperados.
    if (type === 'error' && /Failed to load resource: the server responded with a status of (401|409)/.test(text)) {
      logs.push(`[${label}][console.error esperado] ${text}`);
      return;
    }
    if (type === 'error' || type === 'warning') logs.push(`[${label}][console.${type}] ${text}`);
    if (type === 'error') errors.push(`[${label}] ${text}`);
  });
  page.on('pageerror', (err) => {
    logs.push(`[${label}][pageerror] ${err.message}`);
    errors.push(`[${label}] ${err.message}`);
  });
  page.on('requestfailed', (req) => {
    logs.push(`[${label}][requestfailed] ${req.url()} ${req.failure()?.errorText}`);
  });
}

async function waitReady(page) {
  await page.waitForFunction(
    () => {
      const root = document.documentElement;
      const loader = document.getElementById('loader');
      return root.classList.contains('is-ready') && (!loader || getComputedStyle(loader).display === 'none');
    }, null,
    { timeout: 20000 }
  );
  await page.waitForTimeout(700);
}

async function waitAdminReady(page) {
  await page.waitForFunction(
    () => document.body.classList.contains('is-ready') && document.getElementById('admin-boot')?.hidden === true, null,
    { timeout: 20000 }
  );
  await page.waitForTimeout(350);
}

async function expectToast(page, part, scope = '#toast') {
  const msgSelector = `${scope}-msg`;
  try {
    await page.waitForFunction(
      ({ selector, text }) => {
        const msg = document.querySelector(selector);
        const box = document.querySelector(selector.replace('-msg', ''));
        return Boolean(msg && box && msg.textContent.includes(text) && box.classList.contains('is-visible'));
      },
      { selector: msgSelector, text: part },
      { timeout: 12000, polling: 100 }
    );
  } catch (error) {
    const state = await page
      .evaluate((selector) => {
        const msg = document.querySelector(selector);
        const box = document.querySelector(selector.replace('-msg', ''));
        return { text: msg?.textContent, cls: box?.className, hidden: box?.hidden };
      }, msgSelector)
      .catch(() => null);
    throw new Error(`Toast «${part}» no apareció en ${scope} (estado: ${JSON.stringify(state)}): ${error.message}`);
  }
  return (await page.locator(msgSelector).textContent()) || '';
}

async function scrollTo(page, selector, wait = 700) {
  await page.locator(selector).first().scrollIntoViewIfNeeded();
  await page.waitForTimeout(wait);
}

async function cardNames(page) {
  return page.evaluate(() => Array.from(document.querySelectorAll('#character-grid .char-card__name')).map((n) => n.textContent.trim()));
}

async function openCard(page, name) {
  const card = page.locator('#character-grid .char-card', { hasText: name }).first();
  await card.scrollIntoViewIfNeeded();
  await page.waitForTimeout(250);
  await card.locator('.char-card__name').click();
  await page.waitForFunction(() => document.getElementById('char-modal')?.hidden === false);
  await page.waitForTimeout(650);
}

async function closeSheet(page) {
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.getElementById('char-modal')?.hidden === true, null, { timeout: 5000 });
  await page.waitForTimeout(350);
}

async function portraitBuffer(page) {
  const dataUrl = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 900;
    canvas.height = 1200;
    const g = canvas.getContext('2d');
    const grad = g.createLinearGradient(0, 0, 900, 1200);
    grad.addColorStop(0, '#2a1d0c');
    grad.addColorStop(0.5, '#b8862b');
    grad.addColorStop(1, '#0c0905');
    g.fillStyle = grad;
    g.fillRect(0, 0, 900, 1200);
    g.fillStyle = '#f6e296';
    g.beginPath();
    g.arc(450, 470, 205, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#140d04';
    g.font = 'bold 110px serif';
    g.textAlign = 'center';
    g.fillText('LYRA', 450, 510);
    return canvas.toDataURL('image/png');
  });
  return Buffer.from(dataUrl.split(',')[1], 'base64');
}

async function readIndexedImages(page) {
  return page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('horarium-images');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    if (!db.objectStoreNames.contains('images')) {
      db.close();
      return [];
    }
    const records = await new Promise((resolve, reject) => {
      const request = db.transaction('images', 'readonly').objectStore('images').getAll();
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error);
    });
    const out = [];
    for (const record of records) {
      let width = null;
      let height = null;
      try {
        const bitmap = await createImageBitmap(record.blob);
        width = bitmap.width;
        height = bitmap.height;
        bitmap.close?.();
      } catch {
        // Sin dimensiones legibles.
      }
      out.push({
        id: record.id,
        type: record.blob?.type || record.type,
        size: record.size || record.blob?.size || 0,
        width,
        height,
      });
    }
    db.close();
    return out;
  });
}

async function fillCharacterForm(page, data) {
  await page.waitForFunction(() => document.getElementById('form-modal')?.hidden === false);
  await page.waitForTimeout(450);
  await page.fill('#f-name', data.name);
  await page.fill('#f-epithet', data.epithet || '');
  await page.selectOption('#f-archetype', data.archetype);
  await page.selectOption('#f-era', data.era);
  await page.locator(`.sigil-option[data-sigil="${data.sigil}"]`).click();
  await page.selectOption('#f-hour', data.hour ? String(data.hour) : '');
  if (data.lineName) {
    const lineValue = await page.evaluate((name) => {
      const option = Array.from(document.querySelectorAll('#f-line option')).find((item) => item.textContent.startsWith(name));
      return option ? option.value : '';
    }, data.lineName);
    await page.selectOption('#f-line', lineValue);
  } else {
    await page.selectOption('#f-line', '');
  }
  await page.fill('#f-story', data.history || '');
  await page.fill('#f-legacy', data.legacy || '');
}

async function addFormRelation(page, { targetName, label }) {
  if (targetName) {
    const value = await page.evaluate((name) => {
      const option = Array.from(document.querySelectorAll('#f-relation-target option')).find((item) => item.textContent.startsWith(name));
      return option ? option.value : '';
    }, targetName);
    await page.selectOption('#f-relation-target', value);
  }
  await page.fill('#f-relation-label', label);
  await page.locator('#f-relation-add').click();
  await page.waitForTimeout(250);
}

const server = await startTestServer({ env: { COOKIE_SECURE: 'false' } });
const BASE = server.baseUrl;
let browser;

try {
  browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--force-color-profile=srgb'] });

  // ══════════════ 1 · INVITADO: PORTADA, SELLOS, RUEDA Y CTA ══════════════
  console.log('\n— Invitado: portada, diseño y sesión —');
  const userCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, acceptDownloads: true });
  const page = await userCtx.newPage();
  watch(page, 'usuario');
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await waitReady(page);
  await page.screenshot({ path: `${SHOTS}/01-hero-guest.png` });

  const guest = await page.evaluate(() => ({
    brand: document.querySelector('.brand__name')?.textContent.replace(/\s+/g, ' ').trim(),
    title: document.querySelector('.hero__title')?.textContent.replace(/\s+/g, ' ').trim(),
    loginHidden: document.getElementById('session-login')?.hidden,
    userHidden: document.getElementById('session-user')?.hidden,
    adminHidden: document.getElementById('session-admin')?.hidden,
    emptyHidden: document.getElementById('empty-state')?.hidden,
    cards: document.querySelectorAll('#character-grid .char-card').length,
    total: Array.from(document.querySelectorAll('[data-total-count]')).map((n) => n.textContent),
    ctas: Array.from(document.querySelectorAll('[data-open-form]')).map((b) => ({
      label: b.querySelector('.btn__label')?.textContent.trim(),
      guest: b.dataset.guest,
    })),
    fonts: {
      cinzelDecorative: getComputedStyle(document.querySelector('.brand__name')).fontFamily,
      manrope: getComputedStyle(document.body).fontFamily,
    },
    legacyKey: localStorage.getItem('horarium.characters.v1'),
  }));
  check(/HORARIUM/i.test(guest.brand || '') && /TIEMPO/i.test(guest.title || ''), 'La portada muestra la marca HORARIUM y el título «El Libro del Tiempo»', JSON.stringify({ brand: guest.brand, title: guest.title }));
  check(guest.emptyHidden === false && guest.cards === 0, 'El archivo arranca vacío (estado vacío visible, 0 tarjetas)');
  check(guest.total.every((t) => t === '0'), 'Los contadores del archivo marcan 000/0', JSON.stringify(guest.total));
  check(guest.loginHidden === false && guest.userHidden === true && guest.adminHidden === true, 'Cabecera de invitado: acceso visible, sesión y panel ocultos');
  check(guest.ctas.length >= 3 && guest.ctas.every((c) => c.label === 'Inicia sesión para inscribir' && c.guest === 'true'), 'Todos los CTA de invitado dicen «Inicia sesión para inscribir»', JSON.stringify(guest.ctas));
  check(guest.legacyKey === null, 'No se usan datos locales de la versión anterior (localStorage)');

  // Sellos del códice
  await scrollTo(page, '#codice');
  const seal = page.locator('.seal-card').first();
  await seal.click({ position: { x: 40, y: 40 } });
  await page.waitForTimeout(1100);
  check(await seal.evaluate((el) => el.classList.contains('is-flipped') && el.getAttribute('aria-pressed') === 'true'), 'Sello del códice: girar con clic funciona');
  await page.screenshot({ path: `${SHOTS}/02-codex-seal.png` });

  // Rueda de las Horas
  await scrollTo(page, '#horas');
  await page.locator('.wheel__hour[data-hour="3"]').click();
  await page.waitForTimeout(800);
  const wheel3 = await page.evaluate(() => ({
    kicker: document.getElementById('hour-kicker')?.textContent,
    name: document.getElementById('hour-name')?.textContent,
    count: document.getElementById('hour-count')?.textContent,
    active: document.querySelector('.wheel__hour.is-active')?.dataset.hour,
    archetype: document.getElementById('hour-archetype')?.textContent,
  }));
  check(wheel3.kicker === 'HORA III DE XII' && wheel3.name === 'El Espejo Roto' && wheel3.active === '3', 'Rueda de las Horas: la Hora III muestra su nombre y arquetipo', JSON.stringify(wheel3));
  await page.locator('#hour-next').click();
  await page.waitForTimeout(750);
  const wheel4 = await page.evaluate(() => ({
    kicker: document.getElementById('hour-kicker')?.textContent,
    active: document.querySelector('.wheel__hour.is-active')?.dataset.hour,
    hub: document.getElementById('wheel-hub-roman')?.textContent,
  }));
  check(wheel4.kicker === 'HORA IV DE XII' && wheel4.active === '4', 'Rueda de las Horas: el botón siguiente avanza a la Hora IV', JSON.stringify(wheel4));
  await page.screenshot({ path: `${SHOTS}/03-wheel.png` });

  // CTA de invitado → login
  await scrollTo(page, '#portada', 400);
  await page.locator('.hero__actions [data-open-form]').click();
  await page.waitForURL((url) => url.pathname === '/login', { timeout: 10000 });
  const loginUrl = new URL(page.url());
  check(loginUrl.searchParams.get('next') === '/#archivo' || loginUrl.searchParams.get('next') === '/', 'El CTA de invitado redirige a /login con destino seguro', page.url());
  await page.waitForSelector('#auth-username', { state: 'visible' });
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${SHOTS}/04-login.png` });
  check((await page.locator('#auth-tabs').isVisible()) && (await page.locator('#auth-session').isHidden()), 'Página de acceso: pestañas y formulario visibles sin sesión');

  // Registro de usuario normal
  await page.locator('#tab-register').click();
  check((await page.locator('#auth-title').textContent()) === 'Crea tu cuenta de inscriptor', 'La pestaña «Crear cuenta» cambia el formulario');
  await page.fill('#auth-username', 'lyra');
  await page.fill('#auth-password', 'Test-pass-1234');
  await page.locator('#auth-submit').click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 12000 });
  await waitReady(page);
  const userState = await page.evaluate(() => ({
    loginHidden: document.getElementById('session-login')?.hidden,
    userHidden: document.getElementById('session-user')?.hidden,
    adminHidden: document.getElementById('session-admin')?.hidden,
    username: document.getElementById('session-username')?.textContent,
    ctas: Array.from(document.querySelectorAll('[data-open-form]')).map((b) => b.querySelector('.btn__label')?.textContent.trim()),
    hash: location.hash,
  }));
  check(userState.loginHidden === true && userState.userHidden === false && userState.username === 'lyra', 'Tras registrarse, la cabecera muestra la sesión de «lyra»', JSON.stringify(userState));
  check(userState.adminHidden === true, 'Un usuario normal no ve el enlace al panel de administración');
  check(userState.ctas.every((t) => /^Inscribir/.test(t)), 'Los CTA cambian a «Inscribir…» con sesión iniciada', JSON.stringify(userState.ctas));
  check(userState.hash === '#archivo', 'El registro devuelve al archivo (#archivo)');

  const userCookies = await userCtx.cookies();
  const sessionCookie = userCookies.find((c) => c.name === 'horarium_session');
  const csrfCookie = userCookies.find((c) => c.name === 'horarium_csrf');
  check(Boolean(sessionCookie) && sessionCookie.httpOnly === true && sessionCookie.sameSite === 'Strict', 'Cookie de sesión presente con HttpOnly y SameSite=Strict', JSON.stringify(sessionCookie));
  check(sessionCookie?.value && sessionCookie.value.length >= 32 && !/[.@]/.test(sessionCookie.value), 'La cookie de sesión es un token aleatorio (no legible como usuario/contraseña)');
  check(Boolean(csrfCookie) && csrfCookie.httpOnly === false && csrfCookie.sameSite === 'Strict', 'Cookie CSRF presente (legible por el cliente, SameSite=Strict)');
  check(sessionCookie?.secure === false, 'En la prueba HTTP local COOKIE_SECURE=false (en producción es true por defecto)');

  // ══════════════ 2 · USUARIO: CREAR PENDIENTES CON RETRATO LOCAL ══════════════
  console.log('\n— Usuario: crear almas pendientes, retrato local y búsqueda —');
  await scrollTo(page, '#archivo', 500);
  await page.locator('.archive__add').click();
  await page.waitForFunction(() => document.getElementById('form-modal')?.hidden === false);
  await page.waitForTimeout(650);
  const emptyForm = await page.evaluate(() => ({
    title: document.getElementById('form-title')?.textContent,
    desc: document.getElementById('form-desc')?.textContent,
    note: document.getElementById('form-note')?.textContent,
    submit: document.getElementById('form-submit-label')?.textContent,
    focus: document.activeElement?.id,
  }));
  check(emptyForm.title === 'Inscribir un alma' && emptyForm.submit === 'Sellar en el códice', 'Formulario de alta con título y botón correctos', JSON.stringify(emptyForm));
  check(emptyForm.desc.includes('pendiente de revisión') && emptyForm.note.includes('retrato queda solo en tu navegador'), 'El formulario de usuario avisa de revisión y de que el retrato es local');
  await page.screenshot({ path: `${SHOTS}/05-form-empty.png` });

  // Validación de nombre vacío en cliente
  await page.locator('#form-submit').click();
  await page.waitForTimeout(300);
  const emptyName = await page.evaluate(() => ({
    error: document.getElementById('f-name-error')?.textContent,
    invalid: document.getElementById('f-name')?.getAttribute('aria-invalid'),
    hidden: document.getElementById('form-modal')?.hidden,
  }));
  check(Boolean(emptyName.error) && emptyName.invalid === 'true' && emptyName.hidden === false, 'El formulario bloquea un nombre vacío sin cerrarse', JSON.stringify(emptyName));

  await fillCharacterForm(page, {
    name: 'Lyra Vael',
    epithet: 'La que Teje Amaneceres',
    archetype: 'oraculo',
    era: 'Era de Ceniza',
    sigil: 'luna',
    hour: 3,
    history: 'Nació en la última torre de un reino que aprendió a contar sus días al revés. Teje cada amanecer con hilos de horas robadas.',
    legacy: 'Nada que el reloj no pueda devolver.',
  });

  // Retrato local: se comprime y se guarda en IndexedDB, nunca se sube.
  const png = await portraitBuffer(page);
  await page.setInputFiles('#f-image', { name: 'retrato.png', mimeType: 'image/png', buffer: png });
  await page.waitForFunction(() => document.getElementById('f-image-frame')?.dataset.state === 'ready', null, { timeout: 15000 });
  await page.waitForTimeout(400);
  const imageUi = await page.evaluate(() => ({
    label: document.getElementById('f-image-label')?.textContent,
    removeHidden: document.getElementById('f-image-remove')?.hidden,
    previewHidden: document.getElementById('f-image-preview')?.hidden,
    previewSrc: (document.getElementById('f-image-preview')?.getAttribute('src') || '').slice(0, 5),
    usage: document.getElementById('image-usage')?.textContent,
    error: document.getElementById('f-image-error')?.textContent,
  }));
  const storedImages = await readIndexedImages(page);
  check(storedImages.length === 1 && typeof storedImages[0]?.id === 'string', 'El retrato se guarda en IndexedDB (1 registro)', JSON.stringify(storedImages));
  check(storedImages[0]?.width > 0 && storedImages[0].width <= 512 && storedImages[0].height <= 768, 'El retrato se comprime a máx. 512 px de ancho / 768 de alto', JSON.stringify(storedImages[0]));
  check(['image/webp', 'image/jpeg'].includes(storedImages[0]?.type), 'El retrato comprimido es WebP o JPEG', storedImages[0]?.type);
  check(imageUi.previewSrc === 'blob:' && imageUi.previewHidden === false && imageUi.removeHidden === false, 'La vista previa del retrato usa un object URL local', JSON.stringify(imageUi));
  check(/1 retrato/.test(imageUi.usage || '') && imageUi.error === '', 'El contador de espacio local refleja 1 retrato', imageUi.usage);
  const imageId = storedImages[0]?.id;
  await page.screenshot({ path: `${SHOTS}/06-form-filled.png` });

  await page.locator('#form-submit').click();
  await page.waitForFunction(() => document.getElementById('form-modal')?.hidden === true, null, { timeout: 15000 });
  const pendingToast = await expectToast(page, 'pendiente de revisión');
  await page.waitForFunction(() => document.querySelectorAll('#character-grid .char-card').length === 1, null, { timeout: 10000 });

  const firstCard = await page.evaluate(() => {
    const card = document.querySelector('#character-grid .char-card');
    return {
      name: card?.querySelector('.char-card__name')?.textContent,
      badge: card?.querySelector('.char-card__badge')?.textContent,
      badgeClass: card?.querySelector('.char-card__badge')?.className,
      by: card?.querySelector('.char-card__by')?.textContent.replace(/\s+/g, ' ').trim(),
      cls: card?.className,
      aria: card?.getAttribute('aria-label'),
    };
  });
  check(firstCard.name === 'Lyra Vael' && firstCard.badge === 'Pendiente de revisión' && /char-card--unapproved/.test(firstCard.cls || ''), 'La tarjeta de Lyra Vael muestra la insignia «Pendiente de revisión»', JSON.stringify(firstCard));
  check(firstCard.by === 'Inscrito por lyra', 'La tarjeta indica «Inscrito por lyra»', firstCard.by);
  check(/pendiente de revisión/i.test(pendingToast) && /pendiente de revisión/i.test(firstCard.aria || ''), 'Toast y aria-label anuncian el estado pendiente', `${pendingToast} / ${firstCard.aria}`);
  check(/1 retrato/.test((await page.locator('#image-usage').textContent()) || ''), 'El retrato sigue contado tras sellar el expediente');
  check((await cardNames(page)).join('|') === 'Lyra Vael', 'El archivo muestra 1 alma (la pendiente propia)');

  // Segundo personaje con vínculo a Lyra y sin retrato
  await scrollTo(page, '#archivo', 300);
  await page.locator('.archive__add').click();
  await page.waitForFunction(() => document.getElementById('form-modal')?.hidden === false);
  await page.waitForTimeout(500);
  await fillCharacterForm(page, {
    name: 'Ordo Kaine',
    epithet: 'El Relojero de Ceniza',
    archetype: 'sombra',
    era: 'Fuera del Tiempo',
    sigil: 'llama',
    hour: 8,
    history: 'Aprendió el oficio de herrero de segundos en una fragua donde el tiempo se funde y se vuelve a vaciar.',
    legacy: 'Toda deuda se cobra en horas.',
  });
  await addFormRelation(page, { targetName: 'Lyra Vael', label: 'rival' });
  const relationUi = await page.evaluate(() => ({
    items: Array.from(document.querySelectorAll('#f-relations-list li')).map((li) => li.textContent.replace(/\s+/g, ' ').trim()),
    target: Array.from(document.querySelectorAll('#f-relation-target option')).map((o) => o.textContent),
  }));
  check(relationUi.items.length === 1 && relationUi.items[0].includes('Lyra Vael') && relationUi.items[0].includes('rival'), 'El formulario permite añadir un vínculo con etiqueta', JSON.stringify(relationUi.items));
  check(!relationUi.target.some((t) => t.startsWith('Lyra Vael')), 'El alma ya vinculada se excluye del selector de vínculos');
  await page.screenshot({ path: `${SHOTS}/07-form-relation.png` });
  await page.locator('#form-submit').click();
  await page.waitForFunction(() => document.getElementById('form-modal')?.hidden === true, null, { timeout: 15000 });
  await expectToast(page, 'pendiente de revisión');
  await page.waitForFunction(() => document.querySelectorAll('#character-grid .char-card').length === 2, null, { timeout: 10000 });
  await page.waitForTimeout(500);

  const twoCards = await page.evaluate(() =>
    Array.from(document.querySelectorAll('#character-grid .char-card')).map((card) => ({
      name: card.querySelector('.char-card__name')?.textContent,
      badge: card.querySelector('.char-card__badge')?.textContent,
      by: card.querySelector('.char-card__by')?.textContent.replace(/\s+/g, ' ').trim(),
    }))
  );
  check(twoCards.length === 2 && twoCards.every((c) => c.badge === 'Pendiente de revisión' && c.by === 'Inscrito por lyra'), 'Ambos personajes propios figuran pendientes y firmados por lyra', JSON.stringify(twoCards));
  check((await page.locator('#archive-count-text').textContent()) === '2 almas en el códice', 'El contador del archivo muestra «2 almas en el códice»');
  await scrollTo(page, '#archivo', 500);
  await page.screenshot({ path: `${SHOTS}/08-archive-pending.png` });

  // Filtros, búsqueda sin acentos y sin resultados
  await page.locator('.filter[data-filter="sombra"]').click();
  await page.waitForTimeout(250);
  check((await cardNames(page)).join('|') === 'Ordo Kaine', 'El filtro por arquetipo «Sombras» deja solo a Ordo Kaine');
  await page.locator('.filter[data-filter="all"]').click();
  await page.fill('#archive-search', 'lyra');
  await page.waitForTimeout(250);
  check((await cardNames(page)).includes('Lyra Vael') && (await page.locator('#no-results').isHidden()), 'La búsqueda «lyra» encuentra a Lyra Vael (y las obras firmadas por lyra)', JSON.stringify({ names: await cardNames(page), value: await page.inputValue('#archive-search'), filter: await page.evaluate(() => document.querySelector('.filter.is-active')?.dataset.filter) }));
  await page.fill('#archive-search', 'kÁINE');
  await page.waitForTimeout(250);
  check((await cardNames(page)).join('|') === 'Ordo Kaine', 'La búsqueda ignora mayúsculas y acentos («kÁINE» → Ordo Kaine)');
  await page.fill('#archive-search', 'oraculo');
  await page.waitForTimeout(250);
  check((await cardNames(page)).join('|') === 'Lyra Vael', 'La búsqueda también encuentra por arquetipo sin acento');
  await page.fill('#archive-search', 'zzz');
  await page.waitForTimeout(300);
  const noResults = await page.evaluate(() => ({
    hidden: document.getElementById('no-results')?.hidden,
    gridHidden: document.getElementById('character-grid')?.hidden,
    title: document.querySelector('#no-results h3')?.textContent,
  }));
  check(noResults.hidden === false && noResults.gridHidden === true && /No hay rastro de «zzz»/.test(noResults.title || ''), 'Sin resultados: se muestra el estado vacío de búsqueda', JSON.stringify(noResults));
  await page.screenshot({ path: `${SHOTS}/09-no-results.png` });
  await page.locator('#clear-filters').click();
  await page.waitForTimeout(300);
  check((await cardNames(page)).length === 2 && (await page.inputValue('#archive-search')) === '', 'Restablecer filtros devuelve las 2 almas y limpia la búsqueda');

  // Ficha propia con retrato local
  await openCard(page, 'Lyra Vael');
  await page.waitForFunction(() => document.getElementById('char-image-frame')?.dataset.state === 'ready', null, { timeout: 10000 });
  await page.waitForTimeout(300);
  const lyraSheet = await page.evaluate(() => ({
    name: document.getElementById('char-name')?.textContent,
    folio: document.getElementById('char-folio')?.textContent,
    owner: document.getElementById('char-owner')?.textContent,
    status: document.getElementById('char-status')?.textContent,
    statusHidden: document.getElementById('char-status')?.hidden,
    hour: document.getElementById('char-hour')?.textContent,
    hourHidden: document.getElementById('char-hour-row')?.hidden,
    lineHidden: document.getElementById('char-line-row')?.hidden,
    story: document.getElementById('char-story')?.textContent,
    quote: document.getElementById('char-quote')?.textContent,
    relationsHidden: document.getElementById('char-relations-wrap')?.hidden,
    editHidden: document.getElementById('char-edit')?.hidden,
    deleteHidden: document.getElementById('char-delete')?.hidden,
    portraitState: document.getElementById('char-image-frame')?.dataset.state,
    caption: document.getElementById('char-image-caption')?.textContent,
    imgAlt: document.querySelector('#char-image-media img')?.alt,
    version: document.getElementById('char-updated')?.textContent,
  }));
  check(lyraSheet.name === 'Lyra Vael' && lyraSheet.folio === 'EXPEDIENTE 001' && lyraSheet.owner === 'lyra', 'Ficha: nombre, folio y autoría de Lyra Vael', JSON.stringify(lyraSheet));
  check(lyraSheet.statusHidden === false && lyraSheet.status === 'Pendiente de revisión', 'Ficha: insignia «Pendiente de revisión» visible para su creadora');
  check(lyraSheet.hour === 'Hora III · El Espejo Roto' && lyraSheet.lineHidden === true, 'Ficha: hora de la rueda y ausencia de línea de Raíces', lyraSheet.hour);
  check(lyraSheet.portraitState === 'ready' && lyraSheet.imgAlt === 'Retrato de Lyra Vael' && /Retrato local/.test(lyraSheet.caption || ''), 'Ficha: retrato local cargado desde IndexedDB con su leyenda', JSON.stringify({ state: lyraSheet.portraitState, caption: lyraSheet.caption }));
  check(/^«Nada que el reloj/.test(lyraSheet.quote || ''), 'Ficha: legado mostrado como cita', lyraSheet.quote);
  check(lyraSheet.editHidden === false && lyraSheet.deleteHidden === false, 'Ficha: la dueña ve los botones de editar y retirar');
  check(/Versión 1 ·/.test(lyraSheet.version || ''), 'Ficha: muestra la versión y fecha de actualización', lyraSheet.version);
  await page.screenshot({ path: `${SHOTS}/10-char-sheet-owner.png` });
  await closeSheet(page);

  await openCard(page, 'Ordo Kaine');
  const ordoSheet = await page.evaluate(() => ({
    relations: Array.from(document.querySelectorAll('#char-relations-list li')).map((li) => li.textContent.replace(/\s+/g, ' ').trim()),
    relationsHidden: document.getElementById('char-relations-wrap')?.hidden,
    hour: document.getElementById('char-hour')?.textContent,
    portraitHidden: document.getElementById('char-image-frame')?.hidden,
    owner: document.getElementById('char-owner')?.textContent,
  }));
  check(ordoSheet.relationsHidden === false && ordoSheet.relations.length === 1 && ordoSheet.relations[0].includes('Lyra Vael') && ordoSheet.relations[0].includes('rival'), 'Ficha: el vínculo «Lyra Vael · rival» aparece en Ordo Kaine', JSON.stringify(ordoSheet.relations));
  check(ordoSheet.hour === 'Hora VIII · El Arbitro de las Mareas' || ordoSheet.hour?.startsWith('Hora VIII · '), 'Ficha: hora VIII asignada a Ordo Kaine', ordoSheet.hour);
  check(ordoSheet.portraitHidden === true, 'Ficha: sin retrato no se muestra marco de imagen');
  await closeSheet(page);

  // ══════════════ 3 · ADMINISTRADOR: /admin Y MODERACIÓN ══════════════
  console.log('\n— Custodio: acceso a /admin, moderación y restauración —');
  const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const admin = await adminCtx.newPage();
  watch(admin, 'custodio');

  await admin.goto(`${BASE}/admin`, { waitUntil: 'domcontentloaded' });
  await admin.waitForURL(/\/login\?next=(%2F|\/)admin$/, { timeout: 12000 });
  await admin.waitForSelector('#auth-username', { state: 'visible' });
  await admin.waitForTimeout(500);
  check(/\/login\?next=(%2F|\/)admin$/.test(admin.url()) && (await admin.locator('#auth-form').isVisible()), 'Sin sesión, /admin redirige a /login?next=/admin', admin.url());
  await admin.screenshot({ path: `${SHOTS}/11-admin-login-redirect.png` });

  await admin.fill('#auth-username', server.admin.username);
  await admin.fill('#auth-password', server.admin.password);
  await admin.locator('#auth-submit').click();
  await admin.waitForURL((url) => url.pathname === '/admin', { timeout: 12000 });
  await waitAdminReady(admin);
  const adminBoot = await admin.evaluate(() => ({
    username: document.getElementById('admin-username')?.textContent,
    pending: document.getElementById('stat-pending')?.textContent,
    approved: document.getElementById('stat-approved')?.textContent,
    cards: document.querySelectorAll('#character-list .admin-card').length,
    tabs: Array.from(document.querySelectorAll('[data-admin-tab]')).map((b) => b.textContent.replace(/\s+/g, ' ').trim()),
  }));
  check(adminBoot.username === 'custos' && adminBoot.pending === '2' && adminBoot.approved === '0', 'El panel del custodio carga con 2 pendientes y 0 aprobados', JSON.stringify(adminBoot));
  check(adminBoot.tabs.length === 5, 'El panel muestra las 5 pestañas (Personajes, Líneas, Horas, Registro, Usuarios)', JSON.stringify(adminBoot.tabs));
  await admin.screenshot({ path: `${SHOTS}/12-admin-characters.png` });

  const adminCard = (name) => admin.locator('#character-list .admin-card', { hasText: name }).first();
  const lyraAdminCard = adminCard('Lyra Vael');
  check((await lyraAdminCard.textContent()).includes('Inscrito por lyra') && (await lyraAdminCard.locator('.admin-status').textContent()) === 'Pendiente de revisión', 'Tarjeta de custodia: autoría y estado pendiente visibles');
  check((await lyraAdminCard.locator('[data-action="char-approve"]').count()) === 1 && (await lyraAdminCard.locator('[data-action="char-reject"]').count()) === 1, 'Acciones de moderación disponibles: aprobar y rechazar');

  // Vista previa de ficha pública desde el panel (otro navegador sin el retrato local)
  await lyraAdminCard.locator('[data-action="char-preview"]').click();
  await admin.waitForFunction(() => document.getElementById('admin-modal')?.hidden === false);
  await admin.waitForFunction(() => document.querySelector('#admin-modal .sheet-portrait')?.dataset.state === 'missing', null, { timeout: 8000 });
  await admin.waitForTimeout(350);
  const preview = await admin.evaluate(() => ({
    name: document.getElementById('admin-preview-name')?.textContent || document.querySelector('#admin-modal .char-sheet__name')?.textContent,
    text: document.getElementById('admin-modal')?.textContent.replace(/\s+/g, ' ').trim(),
    state: document.querySelector('#admin-modal .sheet-portrait')?.dataset.state,
    missing: document.querySelector('#admin-modal .sheet-portrait__missing-text')?.textContent,
  }));
  check(preview.name === 'Lyra Vael' && preview.state === 'missing', 'Vista previa del custodio: ficha pública de Lyra Vael con marco de sello', JSON.stringify({ name: preview.name, state: preview.state }));
  check(/imagen local no disponible/.test(preview.text || ''), 'Vista previa: el retrato local ajeno se marca como «imagen local no disponible»');
  await admin.screenshot({ path: `${SHOTS}/13-admin-preview-missing-image.png` });
  await admin.locator('#admin-preview-sheet [data-modal-close]').click();
  await admin.waitForFunction(() => document.getElementById('admin-modal')?.hidden === true);
  await admin.waitForTimeout(300);

  // Editar personaje desde el panel (epíteto + hora)
  await lyraAdminCard.locator('[data-action="char-edit"]').click();
  await admin.waitForFunction(() => document.getElementById('admin-character-form') !== null);
  await admin.waitForTimeout(350);
  await admin.fill('#ac-epithet', 'La que Teje Amaneceres de Oro');
  await admin.selectOption('#ac-hour', '4');
  await admin.screenshot({ path: `${SHOTS}/14-admin-edit-character.png` });
  await admin.locator('#admin-character-form button[type="submit"]').click();
  await admin.waitForFunction(() => document.getElementById('admin-modal')?.hidden === true, null, { timeout: 12000 });
  await expectToast(admin, 'actualizado (versión 2)', '#admin-toast');
  await admin.waitForFunction(() => /versión 2/.test(document.querySelector('#character-list .admin-card')?.textContent || '') || Array.from(document.querySelectorAll('#character-list .admin-card')).some((c) => c.textContent.includes('Lyra Vael') && c.textContent.includes('versión 2')));
  check((await adminCard('Lyra Vael').textContent()).includes('La que Teje Amaneceres de Oro'), 'El custodio edita el epíteto y la versión sube a 2');

  // Aprobar
  await adminCard('Lyra Vael').locator('[data-action="char-approve"]').click();
  await admin.waitForFunction(() => Array.from(document.querySelectorAll('#character-list .admin-card')).some((c) => c.textContent.includes('Lyra Vael') && c.querySelector('.admin-status--aprobado')));
  const approveToast = await expectToast(admin, 'aprobado y visible en el códice público', '#admin-toast');
  const statsAfterApprove = await admin.evaluate(() => ({
    pending: document.getElementById('stat-pending')?.textContent,
    approved: document.getElementById('stat-approved')?.textContent,
  }));
  check(statsAfterApprove.pending === '1' && statsAfterApprove.approved === '1', 'Aprobar Lyra Vael actualiza los contadores (1 pendiente, 1 aprobado)', JSON.stringify(statsAfterApprove));
  check(/aprobado y visible/.test(approveToast), 'Toast de aprobación visible');

  // Rechazar
  await adminCard('Ordo Kaine').locator('[data-action="char-reject"]').click();
  await admin.waitForFunction(() => Array.from(document.querySelectorAll('#character-list .admin-card')).some((c) => c.textContent.includes('Ordo Kaine') && c.querySelector('.admin-status--rechazado')));
  await expectToast(admin, 'marcado como rechazado', '#admin-toast');
  const statsAfterReject = await admin.evaluate(() => ({
    pending: document.getElementById('stat-pending')?.textContent,
    approved: document.getElementById('stat-approved')?.textContent,
    rejectedCards: document.querySelectorAll('#character-list .admin-card--rechazado').length,
  }));
  check(statsAfterReject.pending === '0' && statsAfterReject.rejectedCards === 1, 'Rechazar Ordo Kaine actualiza el panel (0 pendientes, 1 rechazado)', JSON.stringify(statsAfterReject));
  await admin.screenshot({ path: `${SHOTS}/15-admin-moderated.png` });

  // Restaurar versión anterior de Lyra Vael
  await admin.waitForFunction(() => Array.from(document.querySelectorAll('#character-list .admin-card')).some((c) => c.textContent.includes('Lyra Vael') && c.querySelector('[data-action="char-restore"]')));
  await adminCard('Lyra Vael').locator('[data-action="char-restore"]').click();
  const restoreToastChar = await expectToast(admin, 'restaurado a su versión anterior (ahora versión 4)', '#admin-toast');
  await admin.waitForFunction(() => Array.from(document.querySelectorAll('#character-list .admin-card')).some((c) => c.textContent.includes('Lyra Vael') && c.textContent.includes('versión 4')));
  const restored = await admin.evaluate(() => {
    const card = Array.from(document.querySelectorAll('#character-list .admin-card')).find((c) => c.textContent.includes('Lyra Vael'));
    return {
      status: card?.querySelector('.admin-status')?.textContent,
      text: card?.textContent.replace(/\s+/g, ' ').trim(),
    };
  });
  check(restored.status === 'Aprobado' && restored.text.includes('La que Teje Amaneceres de Oro'), 'Restaurar recupera el contenido anterior (v4) sin alterar el estado aprobado', JSON.stringify({ status: restored.status }));
  check(/restaurado a su versión anterior/.test(restoreToastChar), 'Toast de restauración visible');

  // Eliminar Ordo Kaine con confirmación en dos pasos
  const ordoButton = adminCard('Ordo Kaine').locator('[data-action="char-delete"]');
  await ordoButton.click();
  await admin.waitForTimeout(200);
  const confirmLabel = (await ordoButton.textContent()).replace(/\s+/g, ' ').trim();
  check(confirmLabel === '¿Confirmar eliminación?', 'Eliminar exige un primer clic de confirmación', confirmLabel);
  await ordoButton.click();
  const deleteToast = await expectToast(admin, 'eliminado del códice', '#admin-toast');
  await admin.waitForFunction(() => !Array.from(document.querySelectorAll('#character-list .admin-card')).some((c) => c.textContent.includes('Ordo Kaine')));
  check(/eliminado del códice/.test(deleteToast), 'Ordo Kaine se elimina tras el segundo clic');
  await admin.screenshot({ path: `${SHOTS}/16-admin-after-delete.png` });

  // ══════════════ 4 · LÍNEAS DE RAÍCES, HORAS, AUDITORÍA Y USUARIOS ══════════════
  console.log('\n— Custodio: Líneas de Raíces, Rueda de las Horas, registro y usuarios —');

  // Líneas de Raíces
  await admin.locator('#admin-tab-lines').click();
  await admin.waitForFunction(() => document.getElementById('admin-panel-lines')?.hidden === false);
  await admin.locator('#new-line').click();
  await admin.waitForFunction(() => document.getElementById('admin-line-form') !== null);
  await admin.waitForTimeout(350);
  await admin.fill('#al-name', 'de los Videntes');
  await admin.waitForTimeout(150);
  const linePreview = await admin.locator('#line-name-preview').textContent();
  check(linePreview === 'Se guardará como «Línea de los Videntes».', 'El editor de líneas previsualiza el prefijo «Línea»', linePreview);
  await admin.fill('#al-description', 'Archivistas de lo que aún no ha ocurrido.');
  await admin.fill('#al-history', 'Nacieron entre las páginas de un códice que aún no había sido escrito.');
  await admin.screenshot({ path: `${SHOTS}/17-admin-line-form.png` });
  await admin.locator('#admin-line-form button[type="submit"]').click();
  await admin.waitForFunction(() => document.getElementById('admin-modal')?.hidden === true, null, { timeout: 12000 });
  await expectToast(admin, 'creada en el códice', '#admin-toast');
  await admin.waitForFunction(() => document.querySelectorAll('#line-list [data-line-id]').length === 1, null, { timeout: 8000 });
  const lineCard = () => admin.locator('#line-list [data-line-id]').first();
  check((await lineCard().locator('h3').textContent()) === 'Línea de los Videntes' && /versión 1/.test(await lineCard().locator('.admin-card__kicker').textContent()), 'La línea «Línea de los Videntes» se crea aprobada en versión 1');

  // Editar y restaurar línea
  await lineCard().locator('[data-action="line-edit"]').click();
  await admin.waitForFunction(() => document.getElementById('admin-line-form') !== null);
  await admin.fill('#al-description', 'Archivistas de lo que aún no ha ocurrido, corregido.');
  await admin.locator('#admin-line-form button[type="submit"]').click();
  await admin.waitForFunction(() => document.getElementById('admin-modal')?.hidden === true, null, { timeout: 12000 });
  await expectToast(admin, 'actualizada (versión 2)', '#admin-toast');
  await admin.waitForFunction(() => /versión 2/.test(document.querySelector('#line-list [data-line-id] .admin-card__kicker')?.textContent || ''));
  check((await lineCard().textContent()).includes('corregido.'), 'Editar la línea la actualiza a la versión 2');
  await lineCard().locator('[data-action="line-restore"]').click();
  const restoreToastLine = await expectToast(admin, 'restaurada a su versión anterior (ahora versión 3)', '#admin-toast');
  await admin.waitForFunction(() => /versión 3/.test(document.querySelector('#line-list [data-line-id] .admin-card__kicker')?.textContent || ''));
  const restoredLineText = await lineCard().textContent();
  check(!restoredLineText.includes('corregido.') && /restaurada a su versión anterior/.test(restoreToastLine), 'Restaurar la línea recupera la versión anterior (v3)');
  await admin.screenshot({ path: `${SHOTS}/18-admin-lines.png` });

  // Rueda de las Horas
  await admin.locator('#admin-tab-hours').click();
  await admin.waitForFunction(() => document.getElementById('admin-panel-hours')?.hidden === false);
  await admin.waitForTimeout(250);
  const hourCount = await admin.locator('#hour-list [data-hour-card]').count();
  check(hourCount === 12, 'La pestaña de la Rueda de las Horas muestra las 12 horas', String(hourCount));
  const hourCard = (n) => admin.locator(`#hour-list [data-hour-card="${n}"]`);
  check((await hourCard(3).locator('h3').textContent()) === 'El Espejo Roto', 'La Hora III inicial es «El Espejo Roto»');
  await hourCard(3).locator('[data-action="hour-edit"]').click();
  await admin.waitForFunction(() => document.getElementById('admin-hour-form') !== null);
  await admin.waitForTimeout(300);
  await admin.fill('#ah-name', 'El Espejo Roto de Cristal');
  await admin.screenshot({ path: `${SHOTS}/19-admin-hour-form.png` });
  await admin.locator('#admin-hour-form button[type="submit"]').click();
  await admin.waitForFunction(() => document.getElementById('admin-modal')?.hidden === true, null, { timeout: 12000 });
  await expectToast(admin, 'Hora III actualizada (versión 2)', '#admin-toast');
  await admin.waitForFunction(() => document.querySelector('#hour-list [data-hour-card="3"] h3')?.textContent === 'El Espejo Roto de Cristal');
  check(true, 'El custodio edita la Hora III a la versión 2');
  await hourCard(3).locator('[data-action="hour-restore"]').click();
  await expectToast(admin, 'Hora III restaurada a su versión anterior (ahora versión 3)', '#admin-toast');
  await admin.waitForFunction(() => document.querySelector('#hour-list [data-hour-card="3"] h3')?.textContent === 'El Espejo Roto');
  check(/versión 3/.test(await hourCard(3).textContent()), 'Restaurar la Hora III recupera su nombre original en la versión 3');
  await admin.screenshot({ path: `${SHOTS}/20-admin-hours.png` });

  // Registro de cambios
  await admin.locator('#admin-tab-audit').click();
  await admin.waitForFunction(() => document.getElementById('admin-panel-audit')?.hidden === false);
  await admin.waitForTimeout(300);
  const audit = await admin.evaluate(() => ({
    count: document.querySelectorAll('#audit-list .admin-audit').length,
    codes: Array.from(document.querySelectorAll('#audit-list .admin-audit__code')).map((c) => c.textContent),
    entries: Array.from(document.querySelectorAll('#audit-list .admin-audit')).map((a) => a.textContent.replace(/\s+/g, ' ').trim().slice(0, 180)),
  }));
  const auditCodes = new Set(audit.codes);
  ['character.create', 'character.update', 'character.moderate', 'character.restore', 'character.delete', 'line.create', 'line.update', 'line.restore', 'hour.update', 'hour.restore', 'user.bootstrap_admin'].forEach((code) => {
    check(auditCodes.has(code), `Auditoría registra «${code}»`);
  });
  check(audit.count >= 12, 'El registro de cambios conserva todas las entradas', String(audit.count));
  await admin.locator('#audit-list .admin-audit summary').first().click();
  await admin.waitForTimeout(250);
  await admin.screenshot({ path: `${SHOTS}/21-admin-audit.png` });
  check((await admin.locator('#audit-list .admin-audit details').first().getAttribute('open')) !== null, 'Cada entrada de auditoría despliega «antes y después»');

  // Usuarios y roles
  await admin.locator('#admin-tab-users').click();
  await admin.waitForFunction(() => document.getElementById('admin-panel-users')?.hidden === false);
  await admin.waitForFunction(() => document.querySelectorAll('#user-list .admin-user-row').length === 2);
  await admin.waitForTimeout(250);
  const userRow = (name) => admin.locator('#user-list .admin-user-row', { hasText: name }).first();
  check((await userRow('custos').textContent()).includes('Tu sesión'), 'El custodio no puede cambiarse el rol a sí mismo (muestra «Tu sesión»)');
  check((await userRow('lyra').locator('.admin-role').textContent()) === 'Inscriptor', 'La cuenta «lyra» figura como Inscriptora');
  await userRow('lyra').locator('[data-action="user-role"]').click();
  await expectToast(admin, 'lyra ahora es custodio del códice.', '#admin-toast');
  await admin.waitForFunction(() => Array.from(document.querySelectorAll('#user-list .admin-user-row')).some((r) => r.textContent.includes('lyra') && r.querySelector('.admin-role--admin')));
  check((await userRow('lyra').locator('.admin-role').textContent()) === 'Custodio' && (await userRow('lyra').locator('[data-action="user-role"]').textContent()).includes('Retirar custodia'), 'El custodio promueve a lyra a Custodio');
  await admin.screenshot({ path: `${SHOTS}/22-admin-users.png` });
  await userRow('lyra').locator('[data-action="user-role"]').click();
  await expectToast(admin, 'lyra vuelve a ser inscriptor.', '#admin-toast');
  await admin.waitForFunction(() => Array.from(document.querySelectorAll('#user-list .admin-user-row')).some((r) => r.textContent.includes('lyra') && r.querySelector('.admin-role--user')));
  check((await userRow('lyra').locator('.admin-role').textContent()) === 'Inscriptor', 'El custodio devuelve a lyra el rol de Inscriptor');

  // ══════════════ 5 · CONFLICTO DE VERSIONES (409) EN EL CÓDICE PÚBLICO ══════════════
  console.log('\n— Conflicto de versiones (409) entre dos sesiones —');
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await waitReady(page);
  const userAfterReload = await page.evaluate(() => ({
    names: Array.from(document.querySelectorAll('#character-grid .char-card__name')).map((n) => n.textContent),
    badges: Array.from(document.querySelectorAll('#character-grid .char-card__badge')).map((n) => n.textContent),
    count: document.getElementById('archive-count-text')?.textContent,
    wheel3: document.querySelector('.wheel__hour[data-hour="3"]')?.getAttribute('aria-label'),
  }));
  check(userAfterReload.names.join('|') === 'Lyra Vael' && userAfterReload.badges.length === 0, 'Lyra aprobada ya es pública sin insignia; Ordo rechazado no aparece', JSON.stringify(userAfterReload));
  check(/El Espejo Roto/.test(userAfterReload.wheel3 || ''), 'La rueda pública conserva la Hora III original tras restaurarla', userAfterReload.wheel3);

  // Sesión de usuario: abre edición y deja el formulario sin enviar
  await openCard(page, 'Lyra Vael');
  await page.locator('#char-edit').click();
  await page.waitForFunction(() => document.getElementById('form-modal')?.hidden === false);
  await page.waitForTimeout(500);
  check((await page.inputValue('#f-name')) === 'Lyra Vael' && (await page.inputValue('#f-hour')) === '4', 'Editar precarga los campos actuales (hora 4 guardada por el custodio)');
  await page.waitForFunction(() => document.getElementById('f-image-frame')?.dataset.state === 'ready', null, { timeout: 10000 });
  check((await page.locator('#f-image-frame').getAttribute('data-state')) === 'ready', 'Editar precarga el retrato local existente en el formulario');
  await page.fill('#f-epithet', 'La que Teje Amaneceres de Plata');

  // Otra sesión (custodio) guarda antes desde el códice público
  await admin.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await waitReady(admin);
  const adminPublic = await admin.evaluate(() => ({
    adminHidden: document.getElementById('session-admin')?.hidden,
    userHidden: document.getElementById('session-user')?.hidden,
    username: document.getElementById('session-username')?.textContent,
    names: Array.from(document.querySelectorAll('#character-grid .char-card__name')).map((n) => n.textContent),
  }));
  check(adminPublic.adminHidden === false && adminPublic.userHidden === false && adminPublic.username === 'custos', 'La sesión de custodio ve el enlace al panel y su nombre en la cabecera pública', JSON.stringify(adminPublic));
  check(adminPublic.names.length === 1 && adminPublic.names[0] === 'Lyra Vael', 'El custodio ve la Lyra aprobada en el códice público');
  await openCard(admin, 'Lyra Vael');
  await admin.locator('#char-edit').click();
  await admin.waitForFunction(() => document.getElementById('form-modal')?.hidden === false);
  await admin.waitForTimeout(450);
  const adminEditForm = await admin.evaluate(() => ({
    title: document.getElementById('form-title')?.textContent,
    desc: document.getElementById('form-desc')?.textContent,
    note: document.getElementById('form-note')?.textContent,
    submit: document.getElementById('form-submit-label')?.textContent,
  }));
  check(adminEditForm.title === 'Editar un alma' && adminEditForm.submit === 'Guardar cambios', 'El custodio usa el mismo formulario para editar', JSON.stringify(adminEditForm));
  await admin.fill('#f-epithet', 'La que Teje Amaneceres de Ceniza');
  await admin.locator('#form-submit').click();
  await admin.waitForFunction(() => document.getElementById('form-modal')?.hidden === true, null, { timeout: 15000 });
  await expectToast(admin, 'actualizado en el códice');
  await admin.waitForTimeout(500);

  // La sesión de usuario envía con la versión antigua → 409 y comparador
  await page.locator('#form-submit').click();
  await page.waitForFunction(() => document.getElementById('conflict-modal')?.hidden === false, null, { timeout: 15000 });
  await page
    .waitForFunction(() => document.activeElement?.id === 'conflict-use-server', null, { timeout: 6000, polling: 100 })
    .catch(() => {});
  const conflictUi = await page.evaluate(() => {
    const facts = (id) =>
      Object.fromEntries(
        Array.from(document.querySelectorAll(`#${id} .conflict__fact`)).map((fact) => [
          fact.querySelector('dt')?.textContent.trim(),
          fact.querySelector('dd')?.textContent.trim(),
        ])
      );
    return {
      formHidden: document.getElementById('form-modal')?.hidden,
      mine: facts('conflict-mine-facts'),
      server: facts('conflict-server-facts'),
      focus: document.activeElement?.id || document.activeElement?.tagName,
    };
  });
  check(conflictUi.formHidden === true && conflictUi.mine['Epíteto'] === 'La que Teje Amaneceres de Plata', 'Conflicto 409: el comparador muestra mi versión («Plata»)', JSON.stringify(conflictUi.mine));
  check(conflictUi.server['Epíteto'] === 'La que Teje Amaneceres de Ceniza' && conflictUi.server['Versión'] === '5', 'Conflicto 409: muestra la versión del servidor («Ceniza», versión 5)', JSON.stringify(conflictUi.server));
  check(conflictUi.focus === 'conflict-use-server', 'Conflicto: el foco inicial va a «Conservar la del servidor»', String(conflictUi.focus));
  await page.screenshot({ path: `${SHOTS}/23-conflict.png` });

  // Elegir mi versión: se guarda sobre la última del servidor
  await page.locator('#conflict-use-mine').click();
  await page.waitForFunction(() => document.getElementById('conflict-modal')?.hidden === true, null, { timeout: 15000 });
  const mineToast = await expectToast(page, 'se ha guardado sobre la versión más reciente');
  await page.waitForTimeout(600);
  await openCard(page, 'Lyra Vael');
  await page.waitForFunction(() => document.getElementById('char-image-frame')?.dataset.state === 'ready', null, { timeout: 10000 });
  const afterMine = await page.evaluate(() => ({
    epithet: document.getElementById('char-epithet')?.textContent,
    updated: document.getElementById('char-updated')?.textContent,
    statusHidden: document.getElementById('char-status')?.hidden,
  }));
  check(afterMine.epithet === 'La que Teje Amaneceres de Plata' && /Versión 6/.test(afterMine.updated || ''), 'Al elegir mi versión, la edición se guarda como versión 6', JSON.stringify(afterMine));
  check(/se ha guardado sobre la versión más reciente/.test(mineToast) && afterMine.statusHidden === true, 'Toast de resolución y estado aprobado conservado');
  check((await page.locator('#char-image-frame').getAttribute('data-state')) === 'ready', 'La imagen local sobrevive a la resolución del conflicto');
  await closeSheet(page);

  // Segundo conflicto: esta vez conservar la versión del servidor
  await openCard(page, 'Lyra Vael');
  await page.locator('#char-edit').click();
  await page.waitForFunction(() => document.getElementById('form-modal')?.hidden === false);
  await page.waitForTimeout(450);
  await page.fill('#f-epithet', 'La que Teje Amaneceres de Bronce');

  await admin.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await waitReady(admin);
  await openCard(admin, 'Lyra Vael');
  await admin.locator('#char-edit').click();
  await admin.waitForFunction(() => document.getElementById('form-modal')?.hidden === false);
  await admin.waitForTimeout(450);
  await admin.fill('#f-epithet', 'La que Teje Amaneceres de Estrellas');
  await admin.locator('#form-submit').click();
  await admin.waitForFunction(() => document.getElementById('form-modal')?.hidden === true, null, { timeout: 15000 });
  await expectToast(admin, 'actualizado en el códice');
  await admin.waitForTimeout(500);

  await page.locator('#form-submit').click();
  await page.waitForFunction(() => document.getElementById('conflict-modal')?.hidden === false, null, { timeout: 15000 });
  await page.waitForTimeout(600);
  const conflict2 = await page.evaluate(() => {
    const facts = (id) =>
      Object.fromEntries(
        Array.from(document.querySelectorAll(`#${id} .conflict__fact`)).map((fact) => [
          fact.querySelector('dt')?.textContent.trim(),
          fact.querySelector('dd')?.textContent.trim(),
        ])
      );
    return { mine: facts('conflict-mine-facts'), server: facts('conflict-server-facts') };
  });
  check(
    conflict2.mine['Epíteto'] === 'La que Teje Amaneceres de Bronce' &&
      conflict2.server['Epíteto'] === 'La que Teje Amaneceres de Estrellas' &&
      conflict2.server['Versión'] === '7',
    'Segundo conflicto: «Bronce» frente a la versión 7 del servidor («Estrellas»)',
    JSON.stringify({ mine: conflict2.mine['Epíteto'], server: conflict2.server['Epíteto'], version: conflict2.server['Versión'] })
  );
  await page.locator('#conflict-use-server').click();
  await page.waitForFunction(() => document.getElementById('conflict-modal')?.hidden === true, null, { timeout: 8000 });
  const serverToast = await expectToast(page, 'Se conserva la versión del servidor');
  await page.waitForTimeout(700);
  await openCard(page, 'Lyra Vael');
  await page.waitForFunction(() => document.getElementById('char-image-frame')?.dataset.state === 'ready', null, { timeout: 10000 });
  const afterServer = await page.evaluate(() => ({
    epithet: document.getElementById('char-epithet')?.textContent,
    updated: document.getElementById('char-updated')?.textContent,
  }));
  check(afterServer.epithet === 'La que Teje Amaneceres de Estrellas' && /Versión 7/.test(afterServer.updated || ''), 'Al conservar la del servidor, la ficha muestra la versión 7 («Estrellas»)', JSON.stringify(afterServer));
  check(/Se conserva la versión del servidor/.test(serverToast), 'Toast al conservar la versión del servidor');
  await closeSheet(page);

  // ══════════════ 6 · CUSTODIO CREA UN ALMA APROBADA Y OTRO NAVEGADOR VE «IMAGEN LOCAL NO DISPONIBLE» ══════════════
  console.log('\n— Custodio en el códice público: alta aprobada, línea y retrato ajeno —');
  await admin.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await waitReady(admin);
  await scrollTo(admin, '#archivo', 400);
  await admin.locator('.archive__add').click();
  await admin.waitForFunction(() => document.getElementById('form-modal')?.hidden === false);
  await admin.waitForTimeout(500);
  const adminNew = await admin.evaluate(() => ({
    desc: document.getElementById('form-desc')?.textContent,
    note: document.getElementById('form-note')?.textContent,
    lineOptions: Array.from(document.querySelectorAll('#f-line option')).map((o) => o.textContent),
    targetOptions: Array.from(document.querySelectorAll('#f-relation-target option')).map((o) => o.textContent),
  }));
  check(/aprobado de inmediato/.test(adminNew.desc || '') && /aprobado/.test(adminNew.note || ''), 'Alta de custodio: el formulario avisa de aprobación inmediata', adminNew.desc);
  check(adminNew.lineOptions.some((o) => o.startsWith('Línea de los Videntes')), 'El formulario ofrece la línea de Raíces creada por el custodio', JSON.stringify(adminNew.lineOptions));
  check(adminNew.targetOptions.some((o) => o.startsWith('Lyra Vael')), 'El formulario ofrece a Lyra Vael como vínculo');

  await fillCharacterForm(admin, {
    name: 'Vesper Noctis',
    epithet: 'La Custodia de las Horas Muertas',
    archetype: 'sombra',
    era: 'Fuera del Tiempo',
    sigil: 'ojo',
    hour: 5,
    lineName: 'Línea de los Videntes',
    history: 'Vela los relojes que nadie reclama y anota en tinta de luna las horas que el mundo pierde al dormir.',
    legacy: 'Lo que el alba olvida, la noche lo anota.',
  });
  await addFormRelation(admin, { targetName: 'Lyra Vael', label: 'hermana' });
  await admin.screenshot({ path: `${SHOTS}/24-admin-new-character.png` });
  await admin.locator('#form-submit').click();
  await admin.waitForFunction(() => document.getElementById('form-modal')?.hidden === true, null, { timeout: 15000 });
  const createdToast = await expectToast(admin, 'inscrito en el códice.');
  await admin.waitForFunction(() => document.querySelectorAll('#character-grid .char-card').length === 2, null, { timeout: 10000 });
  await admin.waitForTimeout(600);
  const adminPublicCards = await admin.evaluate(() =>
    Array.from(document.querySelectorAll('#character-grid .char-card')).map((card) => ({
      name: card.querySelector('.char-card__name')?.textContent,
      badge: card.querySelector('.char-card__badge')?.textContent || null,
      by: card.querySelector('.char-card__by')?.textContent.replace(/\s+/g, ' ').trim(),
      cls: card.className,
    }))
  );
  const vesperCard = adminPublicCards.find((c) => c.name === 'Vesper Noctis');
  check(Boolean(vesperCard) && vesperCard.badge === null && !/char-card--unapproved/.test(vesperCard.cls) && vesperCard.by === 'Inscrito por custos', 'El alma creada por un custodio nace aprobada, sin insignia y firmada por custos', JSON.stringify(vesperCard));
  check(!/pendiente/i.test(createdToast), 'Toast de alta de custodio sin aviso de revisión', createdToast);
  await scrollTo(admin, '#archivo', 500);
  await admin.screenshot({ path: `${SHOTS}/25-public-approved.png` });

  // El retrato de Lyra no existe en el IndexedDB de este otro contexto
  await openCard(admin, 'Lyra Vael');
  await admin.waitForFunction(() => document.getElementById('char-image-frame')?.dataset.state === 'missing', null, { timeout: 10000 });
  await admin.waitForTimeout(350);
  const missingPortrait = await admin.evaluate(() => ({
    frameHidden: document.getElementById('char-image-frame')?.hidden,
    state: document.getElementById('char-image-frame')?.dataset.state,
    text: document.querySelector('#char-image-media .sheet-portrait__missing-text')?.textContent,
    seal: Boolean(document.querySelector('#char-image-media .sheet-portrait__seal svg')),
    caption: document.getElementById('char-image-caption')?.textContent,
    editHidden: document.getElementById('char-edit')?.hidden,
    deleteHidden: document.getElementById('char-delete')?.hidden,
  }));
  check(missingPortrait.frameHidden === false && missingPortrait.state === 'missing' && missingPortrait.text === 'imagen local no disponible' && missingPortrait.seal, 'Otro navegador: marco de sello con «imagen local no disponible» en lugar del retrato ajeno', JSON.stringify(missingPortrait));
  check(/guardado en el navegador de quien inscribió/.test(missingPortrait.caption || ''), 'Otro navegador: la leyenda explica dónde está guardado el retrato', missingPortrait.caption);
  check(missingPortrait.editHidden === false && missingPortrait.deleteHidden === false, 'El custodio puede editar o retirar el alma aunque el retrato no esté en su navegador');
  await admin.screenshot({ path: `${SHOTS}/26-local-image-missing.png` });
  await closeSheet(admin);

  // Usuario: ve el alma aprobada del custodio, sin permiso de edición y con su vínculo
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await waitReady(page);
  const userPublic = await page.evaluate(() => ({
    names: Array.from(document.querySelectorAll('#character-grid .char-card__name')).map((n) => n.textContent),
    badges: document.querySelectorAll('#character-grid .char-card__badge').length,
    count: document.getElementById('archive-count-text')?.textContent,
  }));
  check(userPublic.names.includes('Lyra Vael') && userPublic.names.includes('Vesper Noctis') && userPublic.badges === 0 && userPublic.count === '2 almas en el códice', 'La usuaria ve las 2 almas aprobadas sin insignias', JSON.stringify(userPublic));

  await openCard(page, 'Vesper Noctis');
  const vesperSheet = await page.evaluate(() => ({
    name: document.getElementById('char-name')?.textContent,
    owner: document.getElementById('char-owner')?.textContent,
    line: document.getElementById('char-line')?.textContent,
    lineHidden: document.getElementById('char-line-row')?.hidden,
    hour: document.getElementById('char-hour')?.textContent,
    relations: Array.from(document.querySelectorAll('#char-relations-list li')).map((li) => li.textContent.replace(/\s+/g, ' ').trim()),
    relationsHidden: document.getElementById('char-relations-wrap')?.hidden,
    statusHidden: document.getElementById('char-status')?.hidden,
    portraitHidden: document.getElementById('char-image-frame')?.hidden,
    editHidden: document.getElementById('char-edit')?.hidden,
    deleteHidden: document.getElementById('char-delete')?.hidden,
  }));
  check(vesperSheet.name === 'Vesper Noctis' && vesperSheet.owner === 'custos' && vesperSheet.line === 'Línea de los Videntes' && vesperSheet.lineHidden === false, 'Ficha pública: Vesper Noctis, autora custodio y línea de Raíces', JSON.stringify({ owner: vesperSheet.owner, line: vesperSheet.line }));
  check(/^Hora V · /.test(vesperSheet.hour || ''), 'Ficha pública: Vesper Noctis tiene la Hora V', vesperSheet.hour);
  check(vesperSheet.relationsHidden === false && vesperSheet.relations.length === 1 && /Lyra Vael/.test(vesperSheet.relations[0]) && /hermana/.test(vesperSheet.relations[0]), 'Ficha pública: vínculo «Lyra Vael · hermana»', JSON.stringify(vesperSheet.relations));
  check(vesperSheet.editHidden === true && vesperSheet.deleteHidden === true, 'Una usuaria no puede editar ni retirar almas ajenas (botones ocultos)');
  check(vesperSheet.portraitHidden === true && vesperSheet.statusHidden === true, 'Ficha pública: sin retrato ni insignia de estado');
  await page.screenshot({ path: `${SHOTS}/27-public-sheet-other.png` });
  await closeSheet(page);

  // ══════════════ 7 · EXPORTAR E IMPORTAR COPIA JSON ══════════════
  console.log('\n— Copia de seguridad: exportar e importar JSON —');
  await scrollTo(page, '#archivo', 350);
  // El toast de exportación se muestra a la vez que arranca la descarga: se
  // espera junto a ella para no perderlo si la descarga tarda en completarse.
  const [download, exportToast] = await Promise.all([
    page.waitForEvent('download', { timeout: 10000 }),
    expectToast(page, 'Copia exportada'),
    page.locator('#export-codex').click(),
  ]);
  const downloadPath = await download.path();
  const backup = JSON.parse(readFileSync(downloadPath, 'utf8'));
  check(/^horarium-codice-\d{4}-\d{2}-\d{2}\.json$/.test(download.suggestedFilename()), 'Exportar descarga «horarium-codice-AAAA-MM-DD.json»', download.suggestedFilename());
  check(backup.format === 'horarium.backup' && backup.version === 1, 'La copia usa el formato versionado horarium.backup v1');
  const exportedNames = (backup.characters || []).map((c) => c.name);
  check(exportedNames.includes('Lyra Vael') && exportedNames.includes('Vesper Noctis'), 'La copia incluye los expedientes visibles (Lyra y Vesper)', JSON.stringify(exportedNames));
  check((backup.lines || []).some((l) => l.name === 'Línea de los Videntes') && (backup.hours || []).length === 12, 'La copia incluye líneas y las 12 horas');
  check(!/data:image|base64|blob:/.test(JSON.stringify(backup.characters)), 'La copia JSON no contiene imágenes ni datos binarios');
  check(/Copia exportada: 2 expedientes y 1 línea/.test(exportToast), 'Toast de exportación con el recuento', exportToast);

  // Importar una copia con un alma y una línea nuevas
  const importPayload = JSON.parse(JSON.stringify(backup));
  importPayload.lines.push({ name: 'Línea del Alba', description: 'Primeras luces del códice.', history: '' });
  importPayload.characters.push({
    name: 'Mirra Sol',
    epithet: 'La Primera en Despertar',
    archetype: 'soberano',
    era: 'Primera Era',
    sigil: 'sol',
    history: 'Encendió la primera hora del códice y enseñó a los demás a contar el tiempo.',
    legacy: 'Todo amanecer empieza en alguien.',
    hour: 1,
    line_name: 'Línea del Alba',
    relations: [],
  });
  await page.setInputFiles('#import-codex', {
    name: 'copia-importar.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(importPayload), 'utf8'),
  });
  await page.waitForFunction(() => Array.from(document.querySelectorAll('#character-grid .char-card__name')).some((n) => n.textContent === 'Mirra Sol'), null, { timeout: 15000 });
  await page.waitForTimeout(500);
  const importToast = await page.evaluate(() => document.getElementById('toast-msg')?.textContent || '');
  check(/Importación completada: 1 expediente y 1 línea añadidos\./.test(importToast), 'Importación: añade 1 expediente y 1 línea nuevos', importToast);
  check(/pendientes de revisión/.test(importToast) && /omitidos por duplicados o inválidos/.test(importToast), 'Importación de usuario: avisa de revisión y de duplicados omitidos', importToast);

  const afterImport = await page.evaluate(() =>
    Array.from(document.querySelectorAll('#character-grid .char-card')).map((card) => ({
      name: card.querySelector('.char-card__name')?.textContent,
      badge: card.querySelector('.char-card__badge')?.textContent || null,
      by: card.querySelector('.char-card__by')?.textContent.replace(/\s+/g, ' ').trim(),
    }))
  );
  const mirraCard = afterImport.find((c) => c.name === 'Mirra Sol');
  check(afterImport.length === 3 && mirraCard?.badge === 'Pendiente de revisión' && mirraCard?.by === 'Inscrito por lyra', 'El alma importada por una usuaria queda pendiente y firmada por lyra', JSON.stringify(mirraCard));
  check(afterImport.find((c) => c.name === 'Lyra Vael')?.badge === null && afterImport.find((c) => c.name === 'Vesper Noctis')?.badge === null, 'Los duplicados no se reimportan ni pierden su estado aprobado');
  await scrollTo(page, '#archivo', 500);
  await page.screenshot({ path: `${SHOTS}/28-imported.png` });

  await openCard(page, 'Mirra Sol');
  const mirraSheet = await page.evaluate(() => ({
    line: document.getElementById('char-line')?.textContent,
    hour: document.getElementById('char-hour')?.textContent,
    status: document.getElementById('char-status')?.textContent,
    story: document.getElementById('char-story')?.textContent,
    owner: document.getElementById('char-owner')?.textContent,
    editHidden: document.getElementById('char-edit')?.hidden,
  }));
  check(mirraSheet.line === 'Línea del Alba' && /^Hora I · /.test(mirraSheet.hour || '') && mirraSheet.status === 'Pendiente de revisión', 'El alma importada conserva línea, hora y estado pendiente', JSON.stringify(mirraSheet));
  check(mirraSheet.editHidden === false && mirraSheet.owner === 'lyra', 'La usuaria puede editar el alma que acaba de importar');
  await closeSheet(page);

  // Archivo inválido
  await page.setInputFiles('#import-codex', { name: 'roto.json', mimeType: 'application/json', buffer: Buffer.from('esto no es json', 'utf8') });
  const invalidToast = await expectToast(page, 'El archivo no contiene un JSON válido.');
  check(/JSON válido/.test(invalidToast) && (await cardNames(page)).length === 3, 'Importar un archivo inválido muestra un error y no altera el archivo', invalidToast);

  // ══════════════ 8 · CERRAR SESIÓN Y VISIBILIDAD PÚBLICA ══════════════
  console.log('\n— Cierre de sesión y visibilidad pública —');
  await scrollTo(page, '#portada', 400);
  await page.locator('#session-user [data-logout]').click();
  await expectToast(page, 'Sesión cerrada');
  await page.waitForFunction(() => document.getElementById('session-user')?.hidden === true && document.getElementById('session-login')?.hidden === false, null, { timeout: 8000 });
  await page.waitForTimeout(700);
  const loggedOut = await page.evaluate(() => ({
    loginHidden: document.getElementById('session-login')?.hidden,
    names: Array.from(document.querySelectorAll('#character-grid .char-card__name')).map((n) => n.textContent),
    badges: document.querySelectorAll('#character-grid .char-card__badge').length,
    count: document.getElementById('archive-count-text')?.textContent,
    ctas: Array.from(document.querySelectorAll('[data-open-form]')).map((b) => b.querySelector('.btn__label')?.textContent.trim()),
  }));
  await scrollTo(page, '#archivo', 400);
  check(loggedOut.loginHidden === false && loggedOut.names.length === 2 && !loggedOut.names.includes('Mirra Sol'), 'Al cerrar sesión, el invitado solo ve las almas aprobadas (sin la pendiente propia)', JSON.stringify(loggedOut.names));
  check(loggedOut.badges === 0 && loggedOut.count === '2 almas en el códice', 'Las almas públicas se muestran sin insignias de revisión');
  check(loggedOut.ctas.every((t) => t === 'Inicia sesión para inscribir'), 'Tras cerrar sesión los CTA vuelven a pedir iniciar sesión', JSON.stringify(loggedOut.ctas));
  await page.screenshot({ path: `${SHOTS}/29-logged-out-public.png` });

  const cookiesAfterLogout = await userCtx.cookies();
  const sessionAfterLogout = cookiesAfterLogout.find((c) => c.name === 'horarium_session' && c.value);
  check(!sessionAfterLogout, 'La cookie de sesión se elimina al cerrar sesión');
  const apiAfterLogout = await page.evaluate(async () => {
    const res = await fetch('/api/auth/me', { credentials: 'same-origin' });
    return { status: res.status, body: await res.json() };
  });
  check(apiAfterLogout.status === 200 && apiAfterLogout.body.user === null, 'GET /api/auth/me confirma que no queda sesión', JSON.stringify(apiAfterLogout));

  // Cierre de sesión del custodio y nueva protección de /admin
  await admin.goto(`${BASE}/admin`, { waitUntil: 'domcontentloaded' });
  await waitAdminReady(admin);
  await admin.locator('#admin-logout').click();
  await admin.waitForURL((url) => url.pathname === '/login', { timeout: 12000 });
  await admin.waitForSelector('#auth-username', { state: 'visible' });
  await admin.waitForTimeout(400);
  check((await admin.locator('#auth-form').isVisible()) && (await admin.locator('#auth-session').isHidden()), 'Cerrar sesión del custodio lleva a /login sin sesión activa');
  await admin.goto(`${BASE}/admin`, { waitUntil: 'domcontentloaded' });
  await admin.waitForURL(/\/login\?next=(%2F|\/)admin$/, { timeout: 12000 });
  check(/\/login\?next=(%2F|\/)admin$/.test(admin.url()), '/admin vuelve a exigir sesión de administrador tras cerrar sesión', admin.url());

  // Las imágenes locales siguen en el IndexedDB del navegador de la usuaria
  const finalStored = await readIndexedImages(page);
  check(finalStored.length === 1 && finalStored[0].id === imageId && /1 retrato/.test((await page.locator('#image-usage').textContent()) || ''), 'El retrato local permanece en el navegador de quien lo inscribió');
} catch (error) {
  failures.push(`Error no controlado: ${error.message}`);
  console.error('\n✖ La prueba se detuvo por un error no controlado:');
  console.error(error);
  try {
    await browser?.contexts().forEach(async (ctx) => {});
  } catch {
    // Sin contexto que capturar.
  }
} finally {
  await browser?.close();
  await server.stop();
}

console.log('\n─────────────────────────────────────────────');
if (logs.length) {
  console.log(`Avisos de consola/red registrados (${logs.length}):`);
  for (const line of logs) console.log(`  · ${line}`);
}
if (errors.length) {
  console.log(`Errores de consola/página (${errors.length}):`);
  for (const line of errors) console.log(`  ✖ ${line}`);
}
console.log(`Resultado: ${passed} comprobaciones superadas, ${failures.length} fallidas, ${errors.length} errores de consola/página.`);
if (failures.length) {
  console.log('Fallos:');
  for (const item of failures) console.log(`  - ${item}`);
}
console.log('Capturas en shots/.');
process.exit(failures.length || errors.length ? 1 : 0);
