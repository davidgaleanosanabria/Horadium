// ─────────────────────────────────────────────────────────────
//  HORARIUM · Prueba E2E ligera: móvil, tableta y movimiento reducido
//
//  Arranca su propio servidor aislado (base SQLite temporal y
//  COOKIE_SECURE=false solo para la prueba HTTP local) y recorre:
//    · Movimiento reducido: sin cursor personalizado, todo visible.
//    · Móvil 390×844: menú, registro, alma pendiente con retrato
//      local, ficha, cierre de sesión desde el menú, panel /admin
//      (pestañas, vista previa, aprobación) y visibilidad pública.
//    · Tableta 820×1180: portada, secciones y pie sin desbordes.
//
//  Uso: node scripts/smoke-lite.mjs
// ─────────────────────────────────────────────────────────────

import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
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
  await page.waitForTimeout(650);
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

async function overflow(page) {
  return page.evaluate(() => {
    const doc = document.documentElement;
    const offenders = [];
    if (doc.scrollWidth > innerWidth + 1) {
      for (const el of document.querySelectorAll('body *')) {
        const st = getComputedStyle(el);
        if (st.position === 'fixed' || st.visibility === 'hidden' || st.display === 'none') continue;
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0 && r.right > innerWidth + 2) {
          const sec = el.closest('section, header, footer, .modal, .admin-modal, .admin-shell');
          offenders.push(
            `${el.tagName.toLowerCase()}.${String(el.className?.baseVal ?? el.className ?? '').split(' ').slice(0, 2).join('.')} right=${Math.round(r.right)}${
              sec ? ` @#${sec.id || String(sec.className).split(' ')[0]}` : ''
            }`
          );
          if (offenders.length >= 8) break;
        }
      }
    }
    return { w: doc.scrollWidth, iw: innerWidth, offenders };
  });
}

async function checkOverflow(page, label) {
  const o = await overflow(page);
  check(o.w <= o.iw + 1, `Sin desborde horizontal: ${label}`, JSON.stringify(o));
  return o;
}

async function scrollTo(page, selector, wait = 750) {
  await page.locator(selector).first().scrollIntoViewIfNeeded();
  await page.waitForTimeout(wait);
}

async function portraitBuffer(page) {
  const dataUrl = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 900;
    canvas.height = 1200;
    const g = canvas.getContext('2d');
    const grad = g.createLinearGradient(0, 0, 900, 1200);
    grad.addColorStop(0, '#24180a');
    grad.addColorStop(0.5, '#c2943a');
    grad.addColorStop(1, '#0c0905');
    g.fillStyle = grad;
    g.fillRect(0, 0, 900, 1200);
    g.fillStyle = '#f6e296';
    g.beginPath();
    g.arc(450, 470, 200, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#140d04';
    g.font = 'bold 100px serif';
    g.textAlign = 'center';
    g.fillText('SELENE', 450, 505);
    return canvas.toDataURL('image/png');
  });
  return Buffer.from(dataUrl.split(',')[1], 'base64');
}

function adminCard(page, name) {
  return page.locator('#character-list .admin-card', { hasText: name }).first();
}

const server = await startTestServer({ env: { COOKIE_SECURE: 'false' } });
const BASE = server.baseUrl;
let browser;

try {
  browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--force-color-profile=srgb'] });

  // ══════════════ 1 · MOVIMIENTO REDUCIDO ══════════════
  console.log('\n— Movimiento reducido (1280×800) —');
  const rmCtx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  const rm = await rmCtx.newPage();
  watch(rm, 'reducido');
  await rm.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await waitReady(rm);
  await rm.waitForTimeout(400);
  const reduced = await rm.evaluate(() => ({
    loader: getComputedStyle(document.getElementById('loader')).display,
    hasCursor: document.documentElement.classList.contains('has-cursor'),
    heroWords: Array.from(document.querySelectorAll('.hero__word')).map((el) => getComputedStyle(el).opacity),
    quote: getComputedStyle(document.querySelector('.interlude__quote')).opacity,
    wheelName: document.getElementById('hour-name')?.textContent,
    cards: document.querySelectorAll('#character-grid .char-card').length,
  }));
  check(reduced.loader === 'none', 'Movimiento reducido: el cargador desaparece sin animación', reduced.loader);
  check(reduced.hasCursor === false, 'Movimiento reducido: no se activa el cursor personalizado');
  check(reduced.heroWords.length === 4 && reduced.heroWords.every((o) => o === '1'), 'Movimiento reducido: las palabras de la portada son visibles', JSON.stringify(reduced.heroWords));
  check(reduced.quote === '1', 'Movimiento reducido: la cita del interludio es visible sin revelarse al hacer scroll', reduced.quote);
  check(Boolean(reduced.wheelName), 'Movimiento reducido: la rueda de las horas carga su hora inicial', reduced.wheelName);
  await checkOverflow(rm, 'portada con movimiento reducido');
  await rm.screenshot({ path: `${SHOTS}/lite-01-reduced-motion.png` });
  await rmCtx.close();

  // ══════════════ 2 · MÓVIL 390×844 ══════════════
  console.log('\n— Móvil: portada, menú, sellos y rueda —');
  const mctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    acceptDownloads: true,
  });
  const mp = await mctx.newPage();
  watch(mp, 'móvil');
  await mp.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await waitReady(mp);
  await mp.waitForTimeout(700);

  const mobileHero = await mp.evaluate(() => ({
    menuToggle: getComputedStyle(document.getElementById('menu-toggle')).display,
    astroW: Math.round(document.getElementById('astrolabe').getBoundingClientRect().width),
    heroH: Math.round(document.getElementById('portada').getBoundingClientRect().height),
    ctas: Array.from(document.querySelectorAll('[data-open-form]')).map((b) => ({
      label: b.querySelector('.btn__label')?.textContent.trim(),
      guest: b.dataset.guest,
      visible: b.offsetParent !== null,
    })),
  }));
  check(mobileHero.menuToggle !== 'none', 'Móvil: el botón del índice es visible en lugar de la navegación de escritorio');
  check(mobileHero.astroW > 0 && mobileHero.astroW <= 390, 'Móvil: el astrolabio de la portada cabe en el ancho de pantalla', String(mobileHero.astroW));
  check(
    mobileHero.ctas.length >= 2 && mobileHero.ctas.every((c) => c.label === 'Inicia sesión para inscribir' && c.guest === 'true'),
    'Móvil: los CTA de invitado piden iniciar sesión',
    JSON.stringify(mobileHero.ctas)
  );
  await checkOverflow(mp, 'portada móvil');
  await mp.screenshot({ path: `${SHOTS}/lite-02-mobile-hero.png` });

  // Menú móvil
  await mp.locator('#menu-toggle').tap();
  await mp.waitForTimeout(800);
  const menuOpen = await mp.evaluate(() => {
    const m = document.getElementById('mobile-menu');
    const cs = getComputedStyle(m);
    const account = document.getElementById('mobile-account');
    return {
      cls: m.className,
      body: document.body.className,
      expanded: document.getElementById('menu-toggle').getAttribute('aria-expanded'),
      hiddenAria: m.getAttribute('aria-hidden'),
      visibility: cs.visibility,
      opacity: cs.opacity,
      focus: document.activeElement?.textContent?.replace(/\s+/g, ' ').trim().slice(0, 30),
      account: account?.textContent.replace(/\s+/g, ' ').trim(),
    };
  });
  check(menuOpen.cls.includes('is-open') && menuOpen.hiddenAria === 'false' && menuOpen.expanded === 'true', 'Móvil: pulsar el índice abre el menú', JSON.stringify(menuOpen));
  check(menuOpen.body.includes('menu-open') && menuOpen.visibility === 'visible' && Number(menuOpen.opacity) > 0.9, 'Móvil: el menú queda visible y bloquea el fondo');
  check(/Portada/.test(menuOpen.focus || ''), 'Móvil: el foco entra en el primer enlace del menú', menuOpen.focus);
  check(/Invitado/.test(menuOpen.account || '') && /Iniciar sesión/.test(menuOpen.account || ''), 'Móvil: el menú muestra la sesión de invitado y el acceso', menuOpen.account);
  await checkOverflow(mp, 'menú móvil abierto');
  await mp.screenshot({ path: `${SHOTS}/lite-03-mobile-menu.png` });

  // Navegación desde el menú
  const scrollBeforeMenu = await mp.evaluate(() => Math.round(scrollY));
  await mp.locator('.mobile-menu__nav a[href="#codice"]').tap();
  await mp.waitForTimeout(1800);
  const menuAfterNav = await mp.evaluate(() => ({
    ariaHidden: document.getElementById('mobile-menu')?.getAttribute('aria-hidden'),
    body: document.body.className,
    expanded: document.getElementById('menu-toggle')?.getAttribute('aria-expanded'),
    scrollY: Math.round(scrollY),
    codexTop: Math.round(document.getElementById('codice').getBoundingClientRect().top),
  }));
  check(menuAfterNav.ariaHidden === 'true' && !menuAfterNav.body.includes('menu-open') && menuAfterNav.expanded === 'false', 'Móvil: al elegir una sección el menú se cierra', JSON.stringify(menuAfterNav));
  check(menuAfterNav.scrollY > scrollBeforeMenu + 400 && Math.abs(menuAfterNav.codexTop) < 160, 'Móvil: el enlace lleva hasta la sección del Códice', JSON.stringify(menuAfterNav));

  // Sellos del códice
  const sealCount = await mp.locator('.seal-card').count();
  check(sealCount === 4, 'Móvil: la Anatomía del códice muestra sus 4 sellos', String(sealCount));
  await mp.locator('.seal-card').first().tap({ position: { x: 50, y: 40 } });
  await mp.waitForTimeout(1100);
  const seal = await mp.evaluate(() => ({
    flipped: document.querySelector('.seal-card').classList.contains('is-flipped'),
    pressed: document.querySelector('.seal-card').getAttribute('aria-pressed'),
    cols: getComputedStyle(document.querySelector('.seals-grid')).gridTemplateColumns,
  }));
  check(seal.flipped && seal.pressed === 'true', 'Móvil: el sello se voltea al tocarlo', JSON.stringify(seal));
  await mp.locator('.seal-card').first().scrollIntoViewIfNeeded();
  await mp.waitForTimeout(450);
  await checkOverflow(mp, 'sellos del códice en móvil');
  await mp.screenshot({ path: `${SHOTS}/lite-04-mobile-seal.png` });

  // Rueda de las Horas
  await scrollTo(mp, '#horas', 950);
  await checkOverflow(mp, 'rueda de las horas en móvil');
  await mp.locator('.wheel__hour[data-hour="6"]').tap();
  await mp.waitForTimeout(900);
  const wheel6 = await mp.evaluate(() => ({
    name: document.getElementById('hour-name')?.textContent,
    kicker: document.getElementById('hour-kicker')?.textContent,
    active: document.querySelector('.wheel__hour.is-active')?.dataset.hour,
    archetype: document.getElementById('hour-archetype')?.textContent,
    wheelW: Math.round(document.getElementById('wheel').getBoundingClientRect().width),
  }));
  check(wheel6.kicker === 'HORA VI DE XII' && wheel6.active === '6' && Boolean(wheel6.name), 'Móvil: tocar la Hora VI actualiza la rueda', JSON.stringify(wheel6));
  check(wheel6.wheelW > 0 && wheel6.wheelW <= 390, 'Móvil: la rueda cabe en el ancho de pantalla', String(wheel6.wheelW));
  await mp.screenshot({ path: `${SHOTS}/lite-05-mobile-wheel.png` });
  await mp.locator('#hour-next').tap();
  await mp.waitForTimeout(800);
  const wheel7 = await mp.evaluate(() => ({
    active: document.querySelector('.wheel__hour.is-active')?.dataset.hour,
    kicker: document.getElementById('hour-kicker')?.textContent,
  }));
  check(wheel7.active === '7' && wheel7.kicker === 'HORA VII DE XII', 'Móvil: el botón siguiente avanza a la Hora VII', JSON.stringify(wheel7));

  // ══════════════ 2b · MÓVIL: REGISTRO Y ALMA PENDIENTE ══════════════
  console.log('\n— Móvil: registro, alma pendiente con retrato local y ficha —');
  await scrollTo(mp, '#archivo', 800);
  await checkOverflow(mp, 'archivo vacío en móvil');
  await mp.screenshot({ path: `${SHOTS}/lite-06-mobile-archive-empty.png` });

  await mp.locator('.archive__add').tap();
  await mp.waitForURL((url) => url.pathname === '/login', { timeout: 10000 });
  const mobileLoginUrl = new URL(mp.url());
  check(mobileLoginUrl.searchParams.get('next') === '/#archivo', 'Móvil: el CTA de invitado redirige a /login con destino al archivo', mp.url());
  await mp.waitForSelector('#auth-username', { state: 'visible' });
  await mp.waitForTimeout(500);
  await checkOverflow(mp, 'página de acceso en móvil');
  await mp.screenshot({ path: `${SHOTS}/lite-07-mobile-login.png` });

  await mp.locator('#tab-register').tap();
  await mp.fill('#auth-username', 'selene');
  await mp.fill('#auth-password', 'Test-pass-1234');
  await mp.locator('#auth-submit').tap();
  await mp.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 15000 });
  await waitReady(mp);
  const mobileSession = await mp.evaluate(() => ({
    loginHidden: document.getElementById('session-login')?.hidden,
    userHidden: document.getElementById('session-user')?.hidden,
    username: document.getElementById('session-username')?.textContent,
    adminHidden: document.getElementById('session-admin')?.hidden,
    ctas: Array.from(document.querySelectorAll('[data-open-form]')).map((b) => b.querySelector('.btn__label')?.textContent.trim()),
    hash: location.hash,
  }));
  check(mobileSession.loginHidden === true && mobileSession.userHidden === false && mobileSession.username === 'selene', 'Móvil: tras registrarse la sesión de «selene» queda activa', JSON.stringify(mobileSession));
  check(mobileSession.adminHidden === true && mobileSession.hash === '#archivo', 'Móvil: sin enlace de custodia y de vuelta en el archivo');
  check(mobileSession.ctas.length > 0 && mobileSession.ctas.every((t) => /^Inscribir/.test(t)), 'Móvil: los CTA cambian a «Inscribir…»', JSON.stringify(mobileSession.ctas));

  await scrollTo(mp, '#archivo', 300);
  await mp.locator('.archive__add').tap();
  await mp.waitForFunction(() => document.getElementById('form-modal')?.hidden === false);
  await mp.waitForTimeout(700);
  const mobileFormOpen = await mp.evaluate(() => {
    const dialog = document.querySelector('#form-modal .modal__dialog')?.getBoundingClientRect();
    const scroller = document.querySelector('#form-modal .modal__scroll');
    return {
      focus: document.activeElement?.id,
      dialogW: Math.round(dialog?.width || 0),
      dialogTop: Math.round(dialog?.top || 0),
      scrollH: scroller?.scrollHeight || 0,
      clientH: scroller?.clientHeight || 0,
      imageInputHidden: getComputedStyle(document.getElementById('f-image')).display === 'none' ||
        document.getElementById('f-image').getBoundingClientRect().width <= 1,
    };
  });
  check(mobileFormOpen.focus === 'f-name', 'Móvil: el formulario abre con el foco en el nombre', mobileFormOpen.focus);
  check(mobileFormOpen.dialogW > 0 && mobileFormOpen.dialogW <= 390 && mobileFormOpen.dialogTop >= 0, 'Móvil: el diálogo del formulario cabe en la pantalla', JSON.stringify(mobileFormOpen));
  check(mobileFormOpen.scrollH > mobileFormOpen.clientH, 'Móvil: el formulario largo se desplaza dentro del modal', JSON.stringify(mobileFormOpen));
  check(mobileFormOpen.imageInputHidden, 'Móvil: el selector nativo de archivo está oculto (solo se ve el botón dorado)');
  await checkOverflow(mp, 'formulario de alta en móvil');
  await mp.screenshot({ path: `${SHOTS}/lite-08-mobile-form-empty.png` });

  await mp.fill('#f-name', 'Selene Nocturna');
  await mp.fill('#f-epithet', 'Guardiana del Reloj Inverso');
  await mp.selectOption('#f-archetype', 'errante');
  await mp.selectOption('#f-era', 'Era Actual');
  await mp.locator('.sigil-option[data-sigil="ojo"]').tap();
  await mp.selectOption('#f-hour', '6');
  await mp.fill('#f-story', 'Cruza desiertos de horas muertas buscando la campana que la vio nacer.');
  await mp.fill('#f-legacy', 'Quien mira demasiado el reloj olvida mirar el camino.');

  const png = await portraitBuffer(mp);
  await mp.setInputFiles('#f-image', { name: 'selene.png', mimeType: 'image/png', buffer: png });
  await mp.waitForFunction(() => document.getElementById('f-image-frame')?.dataset.state === 'ready', null, { timeout: 15000 });
  await mp.waitForTimeout(450);
  const mobileImage = await mp.evaluate(() => ({
    previewSrc: (document.getElementById('f-image-preview')?.getAttribute('src') || '').slice(0, 5),
    usage: document.getElementById('image-usage')?.textContent,
    label: document.getElementById('f-image-label')?.textContent,
  }));
  check(mobileImage.previewSrc === 'blob:' && /1 retrato/.test(mobileImage.usage || ''), 'Móvil: el retrato se comprime y se guarda como retrato local', JSON.stringify(mobileImage));
  await mp.screenshot({ path: `${SHOTS}/lite-09-mobile-form-filled.png` });

  await mp.locator('#form-submit').tap();
  await mp.waitForFunction(() => document.getElementById('form-modal')?.hidden === true, null, { timeout: 15000 });
  const mobilePendingToast = await expectToast(mp, 'pendiente de revisión');
  await mp.waitForFunction(() => document.querySelectorAll('#character-grid .char-card').length === 1, null, { timeout: 10000 });
  await mp.waitForTimeout(650);
  const mobileCard = await mp.evaluate(() => {
    const card = document.querySelector('#character-grid .char-card');
    return {
      name: card?.querySelector('.char-card__name')?.textContent,
      badge: card?.querySelector('.char-card__badge')?.textContent,
      by: card?.querySelector('.char-card__by')?.textContent.replace(/\s+/g, ' ').trim(),
      width: Math.round(card?.getBoundingClientRect().width || 0),
      count: document.getElementById('archive-count-text')?.textContent,
    };
  });
  check(mobileCard.name === 'Selene Nocturna' && mobileCard.badge === 'Pendiente de revisión', 'Móvil: el alma creada aparece pendiente de revisión', JSON.stringify(mobileCard));
  check(mobileCard.by === 'Inscrito por selene' && mobileCard.count === '1 alma en el códice', 'Móvil: la tarjeta indica autoría y el contador marca 1 alma', JSON.stringify(mobileCard));
  check(mobileCard.width > 250 && mobileCard.width <= 390, 'Móvil: la tarjeta ocupa el ancho disponible sin desbordar', String(mobileCard.width));
  check(/pendiente de revisión/i.test(mobilePendingToast), 'Móvil: toast de confirmación con aviso de revisión', mobilePendingToast);
  await scrollTo(mp, '#archivo', 500);
  await checkOverflow(mp, 'archivo con un alma pendiente en móvil');
  await mp.screenshot({ path: `${SHOTS}/lite-10-mobile-archive-pending.png` });

  // Ficha individual en móvil (con retrato local)
  await mp.locator('#character-grid .char-card .char-card__name').first().tap();
  await mp.waitForFunction(() => document.getElementById('char-modal')?.hidden === false);
  await mp.waitForFunction(() => document.getElementById('char-image-frame')?.dataset.state === 'ready', null, { timeout: 10000 });
  await mp.waitForTimeout(500);
  const mobileSheet = await mp.evaluate(() => {
    const dialog = document.querySelector('#char-modal .modal__dialog')?.getBoundingClientRect();
    return {
      name: document.getElementById('char-name')?.textContent,
      status: document.getElementById('char-status')?.textContent,
      statusHidden: document.getElementById('char-status')?.hidden,
      owner: document.getElementById('char-owner')?.textContent,
      hour: document.getElementById('char-hour')?.textContent,
      portrait: document.getElementById('char-image-frame')?.dataset.state,
      editHidden: document.getElementById('char-edit')?.hidden,
      dialogW: Math.round(dialog?.width || 0),
    };
  });
  check(mobileSheet.name === 'Selene Nocturna' && mobileSheet.statusHidden === false && mobileSheet.status === 'Pendiente de revisión', 'Móvil: la ficha muestra el estado pendiente', JSON.stringify(mobileSheet));
  check(mobileSheet.portrait === 'ready' && mobileSheet.editHidden === false, 'Móvil: la ficha carga el retrato local y permite editar a su autora');
  check(/^Hora VI · /.test(mobileSheet.hour || '') && mobileSheet.owner === 'selene', 'Móvil: la ficha muestra la Hora VI y la autoría', mobileSheet.hour);
  check(mobileSheet.dialogW > 0 && mobileSheet.dialogW <= 390, 'Móvil: la ficha cabe en el ancho de pantalla', String(mobileSheet.dialogW));
  await checkOverflow(mp, 'ficha de personaje en móvil');
  await mp.screenshot({ path: `${SHOTS}/lite-11-mobile-char-sheet.png` });
  await mp.keyboard.press('Escape');
  await mp.waitForFunction(() => document.getElementById('char-modal')?.hidden === true, null, { timeout: 6000 });
  await mp.waitForTimeout(400);

  // ══════════════ 2c · MÓVIL: MENÚ CON SESIÓN Y CIERRE DE SESIÓN ══════════════
  console.log('\n— Móvil: menú con sesión y cierre de sesión —');
  await scrollTo(mp, '#portada', 500);
  await mp.locator('#menu-toggle').tap();
  await mp.waitForTimeout(800);
  const mobileAccount = await mp.evaluate(() => ({
    text: document.getElementById('mobile-account')?.textContent.replace(/\s+/g, ' ').trim(),
    hasLogout: Boolean(document.querySelector('#mobile-account [data-logout]')),
    panelLink: Boolean(document.querySelector('#mobile-account a[href="/admin"]')),
  }));
  check(/Conectado como selene/.test(mobileAccount.text || '') && /Inscriptor/.test(mobileAccount.text || '') && mobileAccount.hasLogout, 'Móvil: el menú muestra «Conectado como selene» y el botón de cerrar sesión', mobileAccount.text);
  check(mobileAccount.panelLink === false, 'Móvil: el menú de un inscriptor no ofrece el panel del custodio');
  await checkOverflow(mp, 'menú móvil con sesión de usuario');
  await mp.screenshot({ path: `${SHOTS}/lite-12-mobile-menu-session.png` });

  await mp.locator('#mobile-account [data-logout]').tap();
  const mobileLogoutToast = await expectToast(mp, 'Sesión cerrada');
  await mp.waitForFunction(() => document.getElementById('session-user')?.hidden === true, null, { timeout: 8000 });
  await mp.waitForFunction(() => document.querySelectorAll('#character-grid .char-card').length === 0, null, { timeout: 8000 });
  await mp.waitForTimeout(400);
  const mobileGuestMenu = await mp.evaluate(() => ({
    account: document.getElementById('mobile-account')?.textContent.replace(/\s+/g, ' ').trim(),
    emptyHidden: document.getElementById('empty-state')?.hidden,
    badges: document.querySelectorAll('#character-grid .char-card__badge').length,
  }));
  check(/Sesión cerrada/.test(mobileLogoutToast), 'Móvil: cerrar sesión desde el menú muestra confirmación', mobileLogoutToast);
  check(/Invitado/.test(mobileGuestMenu.account || '') && mobileGuestMenu.emptyHidden === false && mobileGuestMenu.badges === 0, 'Móvil: al cerrar sesión el invitado deja de ver el alma pendiente', JSON.stringify(mobileGuestMenu));
  await mp.locator('#menu-toggle').tap();
  await mp.waitForTimeout(600);
  await scrollTo(mp, '#archivo', 500);
  const mobileArchiveAfterLogout = await mp.evaluate(() => ({
    cards: document.querySelectorAll('#character-grid .char-card').length,
    emptyHidden: document.getElementById('empty-state')?.hidden,
    loginHidden: document.getElementById('session-login')?.hidden,
  }));
  check(mobileArchiveAfterLogout.cards === 0 && mobileArchiveAfterLogout.emptyHidden === false && mobileArchiveAfterLogout.loginHidden === false, 'Móvil: el archivo vuelve al estado vacío para invitados', JSON.stringify(mobileArchiveAfterLogout));

  // ══════════════ 2d · MÓVIL: PANEL DE ADMINISTRACIÓN ══════════════
  console.log('\n— Móvil: /admin (acceso, vista previa, aprobación y pestañas) —');
  // El custodio entra desde otro navegador (contexto con su propio IndexedDB):
  // el retrato local de selene no existe en este dispositivo.
  const actx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  const ap = await actx.newPage();
  watch(ap, 'móvil-admin');
  await ap.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
  await ap.waitForSelector('#auth-username', { state: 'visible' });
  await ap.waitForTimeout(450);
  await ap.fill('#auth-username', server.admin.username);
  await ap.fill('#auth-password', server.admin.password);
  await ap.locator('#auth-submit').tap();
  await ap.waitForURL((url) => url.pathname === '/admin', { timeout: 15000 });
  await waitAdminReady(ap);
  const adminMobile = await ap.evaluate(() => ({
    username: document.getElementById('admin-username')?.textContent,
    pending: document.getElementById('stat-pending')?.textContent,
    approved: document.getElementById('stat-approved')?.textContent,
    cards: document.querySelectorAll('#character-list .admin-card').length,
    tabs: Array.from(document.querySelectorAll('[data-admin-tab]')).map((b) => b.textContent.replace(/\s+/g, ' ').trim()),
  }));
  check(adminMobile.username === 'custos' && adminMobile.pending === '1' && adminMobile.approved === '0', 'Móvil: el panel del custodio carga con 1 pendiente y 0 aprobados', JSON.stringify(adminMobile));
  check(adminMobile.tabs.length === 5, 'Móvil: el panel muestra las 5 pestañas', JSON.stringify(adminMobile.tabs));
  await checkOverflow(ap, 'panel de administración (Personajes) en móvil');
  await ap.screenshot({ path: `${SHOTS}/lite-13-mobile-admin-characters.png` });

  // Vista previa pública: el retrato local de selene no está en este otro dispositivo.
  await adminCard(ap, 'Selene Nocturna').locator('[data-action="char-preview"]').tap();
  await ap.waitForFunction(() => document.getElementById('admin-modal')?.hidden === false);
  await ap.waitForFunction(() => document.querySelector('#admin-modal .sheet-portrait')?.dataset.state === 'missing', null, { timeout: 10000 });
  await ap.waitForTimeout(500);
  const mobilePreview = await ap.evaluate(() => {
    const dialog = document.querySelector('#admin-modal-dialog')?.getBoundingClientRect();
    return {
      name: document.querySelector('#admin-modal .char-sheet__name')?.textContent,
      state: document.querySelector('#admin-modal .sheet-portrait')?.dataset.state,
      text: document.querySelector('#admin-modal .sheet-portrait__missing-text')?.textContent,
      dialogW: Math.round(dialog?.width || 0),
    };
  });
  check(mobilePreview.name === 'Selene Nocturna' && mobilePreview.state === 'missing' && mobilePreview.text === 'imagen local no disponible', 'Móvil: la vista previa del custodio muestra «imagen local no disponible»', JSON.stringify(mobilePreview));
  check(mobilePreview.dialogW > 0 && mobilePreview.dialogW <= 390, 'Móvil: la vista previa del panel cabe en el ancho de pantalla', String(mobilePreview.dialogW));
  await checkOverflow(ap, 'vista previa de ficha en el panel móvil');
  await ap.screenshot({ path: `${SHOTS}/lite-14-mobile-admin-preview.png` });
  await ap.locator('#admin-preview-sheet [data-modal-close]').tap();
  await ap.waitForFunction(() => document.getElementById('admin-modal')?.hidden === true, null, { timeout: 8000 });
  await ap.waitForTimeout(350);

  // Aprobar el alma desde el móvil
  await adminCard(ap, 'Selene Nocturna').locator('[data-action="char-approve"]').tap();
  await ap.waitForFunction(() =>
    Array.from(document.querySelectorAll('#character-list .admin-card')).some(
      (c) => c.textContent.includes('Selene Nocturna') && c.querySelector('.admin-status--aprobado')
    )
  );
  await expectToast(ap, 'aprobado y visible', '#admin-toast');
  const afterApproveMobile = await ap.evaluate(() => ({
    pending: document.getElementById('stat-pending')?.textContent,
    approved: document.getElementById('stat-approved')?.textContent,
  }));
  check(afterApproveMobile.pending === '0' && afterApproveMobile.approved === '1', 'Móvil: aprobar actualiza los contadores del panel', JSON.stringify(afterApproveMobile));
  await ap.screenshot({ path: `${SHOTS}/lite-15-mobile-admin-approved.png` });

  // Resto de pestañas del panel
  const tabs = [
    ['lines', 'Líneas de Raíces'],
    ['hours', 'Rueda de las Horas (12 horas)'],
    ['audit', 'Registro de cambios'],
    ['users', 'Usuarios'],
  ];
  for (const [tab, label] of tabs) {
    await ap.locator(`#admin-tab-${tab}`).tap();
    await ap.waitForFunction((id) => document.getElementById(`admin-panel-${id}`)?.hidden === false, tab);
    await ap.waitForTimeout(450);
    await checkOverflow(ap, `panel de administración · ${label}`);
  }
  const adminTabContent = await ap.evaluate(() => ({
    hours: document.querySelectorAll('#hour-list [data-hour-card]').length,
    audit: document.querySelectorAll('#audit-list .admin-audit').length,
    users: document.querySelectorAll('#user-list .admin-user-row').length,
    activeTab: document.querySelector('[data-admin-tab].is-active')?.dataset.adminTab,
  }));
  check(adminTabContent.hours === 12, 'Móvil: la pestaña de Horas muestra las 12 horas', String(adminTabContent.hours));
  check(adminTabContent.audit >= 3, 'Móvil: el registro de cambios lista las acciones recientes', String(adminTabContent.audit));
  check(adminTabContent.users === 2, 'Móvil: la pestaña de Usuarios lista las 2 cuentas (custodio y selene)', String(adminTabContent.users));
  await ap.screenshot({ path: `${SHOTS}/lite-16-mobile-admin-users.png` });

  // Cerrar sesión del custodio y comprobar la visibilidad pública del alma aprobada
  await ap.locator('#admin-logout').tap();
  await ap.waitForURL((url) => url.pathname === '/login', { timeout: 12000 });
  await ap.waitForSelector('#auth-username', { state: 'visible' });
  await ap.waitForTimeout(400);

  await ap.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await waitReady(ap);
  await scrollTo(ap, '#archivo', 600);
  const publicMobile = await ap.evaluate(() => {
    const card = document.querySelector('#character-grid .char-card');
    return {
      names: Array.from(document.querySelectorAll('#character-grid .char-card__name')).map((n) => n.textContent),
      badges: document.querySelectorAll('#character-grid .char-card__badge').length,
      by: card?.querySelector('.char-card__by')?.textContent.replace(/\s+/g, ' ').trim(),
      count: document.getElementById('archive-count-text')?.textContent,
      ctas: Array.from(document.querySelectorAll('[data-open-form]')).map((b) => b.querySelector('.btn__label')?.textContent.trim()),
    };
  });
  check(publicMobile.names.join('|') === 'Selene Nocturna' && publicMobile.badges === 0 && publicMobile.count === '1 alma en el códice', 'Móvil: el alma aprobada ya es pública y sin insignia', JSON.stringify(publicMobile));
  check(publicMobile.by === 'Inscrito por selene' && publicMobile.ctas.every((t) => t === 'Inicia sesión para inscribir'), 'Móvil: la ficha pública indica autoría y los CTA vuelven a pedir sesión', JSON.stringify({ by: publicMobile.by, ctas: publicMobile.ctas }));
  await checkOverflow(ap, 'archivo público con un alma aprobada en móvil');
  await ap.screenshot({ path: `${SHOTS}/lite-17-mobile-public-approved.png` });

  // Retrato ausente en este navegador (el de selene era local)
  await ap.locator('#character-grid .char-card .char-card__name').first().tap();
  await ap.waitForFunction(() => document.getElementById('char-modal')?.hidden === false);
  await ap.waitForFunction(() => document.getElementById('char-image-frame')?.dataset.state === 'missing', null, { timeout: 10000 });
  await ap.waitForTimeout(450);
  const guestPortrait = await ap.evaluate(() => ({
    text: document.querySelector('#char-image-media .sheet-portrait__missing-text')?.textContent,
    caption: document.getElementById('char-image-caption')?.textContent,
    statusHidden: document.getElementById('char-status')?.hidden,
    editHidden: document.getElementById('char-edit')?.hidden,
    deleteHidden: document.getElementById('char-delete')?.hidden,
  }));
  check(guestPortrait.text === 'imagen local no disponible' && /guardado en el navegador de quien inscribió/.test(guestPortrait.caption || ''), 'Móvil: en otro navegador el retrato local se sustituye por el marco con aviso', JSON.stringify(guestPortrait));
  check(guestPortrait.statusHidden === true && guestPortrait.editHidden === true && guestPortrait.deleteHidden === true, 'Móvil: el invitado no ve insignias ni acciones de edición');
  await ap.screenshot({ path: `${SHOTS}/lite-18-mobile-missing-portrait.png` });
  await ap.keyboard.press('Escape');
  await ap.waitForFunction(() => document.getElementById('char-modal')?.hidden === true, null, { timeout: 6000 });
  await ap.waitForTimeout(350);
  await ap.screenshot({ path: `${SHOTS}/lite-18b-mobile-public-approved-admin-browser.png` });
  await actx.close();

  // Cierre y pie en móvil (en el dispositivo de selene, ya como invitada)
  await scrollTo(mp, '#juramento', 1000);
  await checkOverflow(mp, 'juramento en móvil');
  await mp.screenshot({ path: `${SHOTS}/lite-19-mobile-closing.png` });
  await scrollTo(mp, '.site-footer', 600);
  await checkOverflow(mp, 'pie de página en móvil');
  await mp.screenshot({ path: `${SHOTS}/lite-20-mobile-footer.png` });

  // De vuelta en el navegador de selene: el alma ya es pública y su retrato local sigue ahí
  await mp.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await waitReady(mp);
  await scrollTo(mp, '#archivo', 600);
  const localDevice = await mp.evaluate(() => {
    const card = document.querySelector('#character-grid .char-card');
    return {
      names: Array.from(document.querySelectorAll('#character-grid .char-card__name')).map((n) => n.textContent),
      badges: document.querySelectorAll('#character-grid .char-card__badge').length,
      by: card?.querySelector('.char-card__by')?.textContent.replace(/\s+/g, ' ').trim(),
      count: document.getElementById('archive-count-text')?.textContent,
      loginHidden: document.getElementById('session-login')?.hidden,
      ctas: Array.from(document.querySelectorAll('[data-open-form]')).map((b) => b.querySelector('.btn__label')?.textContent.trim()),
    };
  });
  check(localDevice.names.join('|') === 'Selene Nocturna' && localDevice.badges === 0 && localDevice.count === '1 alma en el códice', 'Móvil: en el dispositivo de selene el alma aprobada ya es pública y sin insignia', JSON.stringify(localDevice));
  check(localDevice.by === 'Inscrito por selene' && localDevice.loginHidden === false && localDevice.ctas.every((t) => t === 'Inicia sesión para inscribir'), 'Móvil: tras aprobarla, la invitada del mismo navegador ve autoría y CTA de acceso', JSON.stringify({ by: localDevice.by, ctas: localDevice.ctas }));
  await mp.locator('#character-grid .char-card .char-card__name').first().tap();
  await mp.waitForFunction(() => document.getElementById('char-modal')?.hidden === false);
  await mp.waitForFunction(() => document.getElementById('char-image-frame')?.dataset.state === 'ready', null, { timeout: 10000 });
  await mp.waitForTimeout(450);
  const localPortrait = await mp.evaluate(() => ({
    state: document.getElementById('char-image-frame')?.dataset.state,
    caption: document.getElementById('char-image-caption')?.textContent,
    img: document.querySelector('#char-image-media .sheet-portrait__img')?.getAttribute('src')?.slice(0, 5) || '',
    editHidden: document.getElementById('char-edit')?.hidden,
    deleteHidden: document.getElementById('char-delete')?.hidden,
    statusHidden: document.getElementById('char-status')?.hidden,
  }));
  check(localPortrait.state === 'ready' && localPortrait.img === 'blob:' && /Retrato local/.test(localPortrait.caption || ''), 'Móvil: el retrato local sigue disponible en el navegador de quien lo inscribió', JSON.stringify(localPortrait));
  check(localPortrait.editHidden === true && localPortrait.deleteHidden === true && localPortrait.statusHidden === true, 'Móvil: como invitada en su propio navegador no ve insignias ni acciones de edición');
  await mp.screenshot({ path: `${SHOTS}/lite-19b-mobile-local-portrait.png` });
  await mp.keyboard.press('Escape');
  await mp.waitForFunction(() => document.getElementById('char-modal')?.hidden === true, null, { timeout: 6000 });
  await mp.waitForTimeout(300);
  await mctx.close();

  // ══════════════ 3 · TABLETA 820×1180 ══════════════
  console.log('\n— Tableta 820×1180: secciones y pie —');
  const tctx = await browser.newContext({ viewport: { width: 820, height: 1180 }, deviceScaleFactor: 1 });
  const tp = await tctx.newPage();
  watch(tp, 'tableta');
  await tp.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await waitReady(tp);
  await tp.waitForTimeout(700);
  await checkOverflow(tp, 'portada en tableta');
  await tp.screenshot({ path: `${SHOTS}/lite-21-tablet-hero.png` });
  const tabletHero = await tp.evaluate(() => ({
    menuToggle: getComputedStyle(document.getElementById('menu-toggle')).display,
    navDisplay: getComputedStyle(document.querySelector('.site-nav')).display,
    astroW: Math.round(document.getElementById('astrolabe').getBoundingClientRect().width),
  }));
  check(tabletHero.astroW > 0 && tabletHero.astroW <= 820, 'Tableta: el astrolabio cabe en el ancho de pantalla', String(tabletHero.astroW));

  for (const [selector, label] of [
    ['#archivo', 'El Archivo'],
    ['#codice', 'La Anatomía (sellos)'],
    ['#horas', 'La Rueda de las Horas'],
    ['#juramento', 'El Juramento'],
    ['.site-footer', 'pie de página'],
  ]) {
    await scrollTo(tp, selector, 800);
    await checkOverflow(tp, `${label} en tableta`);
  }
  const tabletArchive = await tp.evaluate(() => ({
    names: Array.from(document.querySelectorAll('#character-grid .char-card__name')).map((n) => n.textContent),
    badges: document.querySelectorAll('#character-grid .char-card__badge').length,
  }));
  check(tabletArchive.names.join('|') === 'Selene Nocturna' && tabletArchive.badges === 0, 'Tableta: el invitado ve el alma aprobada sin insignias', JSON.stringify(tabletArchive));
  await tp.screenshot({ path: `${SHOTS}/lite-22-tablet-closing.png` });

  // La página de acceso también cabe en tableta
  await tp.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
  await tp.waitForSelector('#auth-username', { state: 'visible' });
  await tp.waitForTimeout(450);
  await checkOverflow(tp, 'página de acceso en tableta');
  await tctx.close();
} catch (error) {
  failures.push(`Error no controlado: ${error.message}`);
  console.error('\n✖ La prueba se detuvo por un error no controlado:');
  console.error(error);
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
console.log('Capturas en shots/lite-*.png.');
process.exit(failures.length || errors.length ? 1 : 0);
