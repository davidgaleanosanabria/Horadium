// ─────────────────────────────────────────────────────────────
//  HORARIUM · Pruebas del artefacto estático (`dist/`)
//  Uso: node scripts/test-site.mjs
//  Sin dependencias externas: sirve dist/ bajo /Horadium/ en
//  0.0.0.0 (LAN) con un puerto efímero y comprueba el resultado.
// ─────────────────────────────────────────────────────────────

import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const PREFIX = '/Horadium/';
const REQUIRED_FILES = [
  'index.html',
  '404.html',
  '.nojekyll',
  'favicon.svg',
  'data/characters.json',
  'data/lines.json',
  'data/hours.json',
  'data/meta.json',
];
const FORBIDDEN_ASSET_STRINGS = [
  '/api/',
  'server.mjs',
  'bcrypt',
  'sqlite',
  'horarium-images',
  'owner_name',
  'password_hash',
];
const FORBIDDEN_BUNDLE_STRINGS = [
  'api.',
  'ApiError',
  'indexedDB',
  'horarium-images',
  'sessionStorage',
];
const TEXT_EXTENSIONS = new Set([
  '.js',
  '.mjs',
  '.cjs',
  '.css',
  '.html',
  '.htm',
  '.json',
  '.svg',
  '.txt',
  '.xml',
  '.webmanifest',
]);

let failures = 0;
let passes = 0;

function ok(message) {
  passes += 1;
  console.log(`  ✓ ${message}`);
}

function fail(message) {
  failures += 1;
  console.error(`  ✖ ${message}`);
}

async function check(label, fn) {
  try {
    const detail = await fn();
    ok(detail ? `${label} — ${detail}` : label);
    return true;
  } catch (error) {
    fail(`${label} — ${error?.message || error}`);
    return false;
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function walkFiles(dir) {
  if (!existsSync(dir)) return [];
  const result = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      result.push(...walkFiles(full));
    } else if (entry.isFile()) {
      result.push(full);
    }
  }
  return result;
}

function relFromDist(file) {
  return path.relative(DIST, file).split(path.sep).join('/');
}

function isTextFile(file) {
  const ext = path.extname(file).toLowerCase();
  if (TEXT_EXTENSIONS.has(ext)) return true;
  const base = path.basename(file);
  return base === '.nojekyll' || base.startsWith('.');
}

const NOT_FOUND_HTML = `<!doctype html>
<html lang="es">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>404 · Folio no encontrado — HORARIUM</title>
  </head>
  <body>
    <main>
      <h1>Folio no encontrado</h1>
      <p>La página solicitada no existe en el códice estático.</p>
    </main>
  </body>
</html>
`;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
};

function createStaticServer() {
  return http.createServer((req, res) => {
    const sendNotFound = () => {
      res.writeHead(404, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Length': Buffer.byteLength(NOT_FOUND_HTML),
        'Cache-Control': 'no-store',
      });
      res.end(NOT_FOUND_HTML);
    };

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method Not Allowed');
      return;
    }

    let pathname;
    try {
      const rawUrl = req.url || '/';
      pathname = decodeURIComponent(rawUrl.split('?')[0]);
    } catch {
      sendNotFound();
      return;
    }

    if (!pathname.startsWith(PREFIX)) {
      sendNotFound();
      return;
    }

    let relative = pathname.slice(PREFIX.length);
    if (relative === '') relative = 'index.html';
    if (relative.endsWith('/')) relative += 'index.html';
    if (relative.includes('\0')) {
      sendNotFound();
      return;
    }

    const target = path.resolve(DIST, relative);
    if (target !== DIST && !target.startsWith(`${DIST}${path.sep}`)) {
      sendNotFound();
      return;
    }

    let stat;
    try {
      stat = statSync(target);
    } catch {
      sendNotFound();
      return;
    }
    if (!stat.isFile()) {
      sendNotFound();
      return;
    }

    const ext = path.extname(target).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': stat.size,
      'Cache-Control': 'no-store',
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    createReadStream(target)
      .on('error', () => {
        if (!res.headersSent) sendNotFound();
        else res.destroy();
      })
      .pipe(res);
  });
}

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '0.0.0.0', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        reject(new Error('No se obtuvo un puerto local válido.'));
        return;
      }
      resolve(address.port);
    });
  });
}

function closeServer(server) {
  return new Promise((resolve) => {
    server.close(() => resolve());
  });
}

function fetchText(url) {
  return fetch(url).then(async (response) => ({
    response,
    text: await response.text(),
  }));
}

function encodePath(relative) {
  return relative
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

async function main() {
  console.log('HORARIUM · test-site (artefacto estático en dist/)');

  // ── 1. Comprobaciones del sistema de archivos ─────────────
  console.log('\n[1/4] Archivos del artefacto');

  await check('dist/ existe', () => {
    assert(existsSync(DIST) && statSync(DIST).isDirectory(), 'No existe el directorio dist/. Ejecuta npm run build.');
  });

  await check('archivos y directorios requeridos presentes', () => {
    const missing = [];
    for (const name of REQUIRED_FILES) {
      const full = path.join(DIST, name);
      if (!existsSync(full) || !statSync(full).isFile()) missing.push(name);
    }
    if (!existsSync(path.join(DIST, 'assets')) || !statSync(path.join(DIST, 'assets')).isDirectory()) {
      missing.push('assets/');
    }
    assert(missing.length === 0, `Faltan: ${missing.join(', ')}`);
    return `${REQUIRED_FILES.length} archivos + assets/`;
  });

  await check('sin archivos prohibidos en dist/', () => {
    const all = walkFiles(DIST);
    const forbidden = [];
    for (const file of all) {
      const rel = relFromDist(file);
      const base = path.basename(file);
      if (
        rel === 'login.html' ||
        rel === 'admin.html' ||
        base === 'server.mjs' ||
        base.includes('.sqlite') ||
        base.startsWith('.env') ||
        base.endsWith('.map')
      ) {
        forbidden.push(rel);
      }
    }
    assert(forbidden.length === 0, `Encontrados: ${forbidden.join(', ')}`);
    return `${all.length} archivos revisados`;
  });

  await check('sin cadenas prohibidas en dist/assets', () => {
    const assetFiles = walkFiles(path.join(DIST, 'assets')).filter(isTextFile);
    const findings = [];
    for (const file of assetFiles) {
      const content = readFileSync(file, 'utf8');
      for (const needle of FORBIDDEN_ASSET_STRINGS) {
        if (content.includes(needle)) {
          findings.push(`${relFromDist(file)} contiene «${needle}»`);
        }
      }
    }
    assert(findings.length === 0, findings.join('; '));
    return `${assetFiles.length} archivos de texto revisados`;
  });

  await check('sin restos de backend en dist/assets/*.js', () => {
    const jsFiles = walkFiles(path.join(DIST, 'assets')).filter((file) => path.extname(file).toLowerCase() === '.js');
    const findings = [];
    for (const file of jsFiles) {
      const content = readFileSync(file, 'utf8');
      for (const needle of FORBIDDEN_BUNDLE_STRINGS) {
        if (content.includes(needle)) {
          findings.push(`${relFromDist(file)} contiene «${needle}»`);
        }
      }
    }
    assert(findings.length === 0, findings.join('; '));
    return `${jsFiles.length} bundles JS revisados`;
  });

  if (!existsSync(DIST) || !statSync(DIST).isDirectory()) {
    console.error('\nNo se pueden ejecutar las pruebas HTTP sin dist/.');
    console.error(`\nResultado: ${passes} comprobación(es) correcta(s), ${failures} fallo(s).`);
    process.exitCode = 1;
    return;
  }

  // ── 2. Servidor HTTP temporal ─────────────────────────────
  const server = createStaticServer();
  let port;
  try {
    port = await listen(server);
  } catch (error) {
    fail(`No se pudo iniciar el servidor local — ${error?.message || error}`);
    console.error(`\nResultado: ${passes} comprobación(es) correcta(s), ${failures} fallo(s).`);
    process.exitCode = 1;
    return;
  }

  const origin = `http://127.0.0.1:${port}`;
  const baseUrl = `${origin}${PREFIX}`;

  try {
    console.log(`\n[2/4] Respuestas HTTP (${baseUrl})`);

    let indexHtml = '';
    await check('GET /Horadium/ devuelve 200 HTML con loader o marca', async () => {
      const { response, text } = await fetchText(baseUrl);
      assert(response.status === 200, `estado ${response.status}`);
      assert(
        (response.headers.get('content-type') || '').toLowerCase().includes('text/html'),
        `content-type inesperado: ${response.headers.get('content-type')}`
      );
      assert(text.includes('id="loader"') || text.includes('HORARIUM'), 'no contiene id="loader" ni HORARIUM');
      indexHtml = text;
      return `${text.length} bytes`;
    });

    await check('index.html sin marcadores sin resolver ni restos privados', () => {
      assert(indexHtml.length > 0, 'no se pudo obtener index.html');
      assert(!indexHtml.includes('%BASE_URL%'), 'contiene %BASE_URL% sin reemplazar');
      for (const needle of ['/api/', '/login', '/admin']) {
        assert(!indexHtml.includes(needle), `contiene «${needle}»`);
      }
      return 'sin %BASE_URL%, /api/, /login ni /admin';
    });

    await check('assets referenciados por index.html responden 200', async () => {
      assert(indexHtml.length > 0, 'no se pudo obtener index.html');
      const tagRegex = /<(script|link|img|source)\b[^>]*>/gi;
      const attrRegex = /\b(?:src|href)\s*=\s*(?:"([^"]+)"|'([^']+)')/gi;
      const refs = new Set();
      for (const tagMatch of indexHtml.matchAll(tagRegex)) {
        const tag = tagMatch[0];
        for (const attrMatch of tag.matchAll(attrRegex)) {
          const raw = (attrMatch[1] || attrMatch[2] || '').trim();
          if (!raw) continue;
          if (/^(?:https?:|data:|mailto:|tel:|javascript:|#|\/\/)/i.test(raw)) continue;
          assert(!raw.includes('%BASE_URL%'), `referencia sin resolver: ${raw}`);
          refs.add(new URL(raw, baseUrl).toString());
        }
      }
      assert(refs.size > 0, 'no se encontraron referencias en script/link/img/source');
      const problems = [];
      for (const ref of refs) {
        try {
          const response = await fetch(ref);
          if (response.status !== 200) problems.push(`${ref} → ${response.status}`);
        } catch (error) {
          problems.push(`${ref} → ${error?.message || error}`);
        }
      }
      assert(problems.length === 0, problems.join('; '));
      return `${refs.size} referencias`;
    });

    console.log('\n[3/4] Recorrido de assets/ y data/ por HTTP');

    await check('assets/ y data/ completos se sirven por HTTP (200)', async () => {
      const files = [
        ...walkFiles(path.join(DIST, 'assets')),
        ...walkFiles(path.join(DIST, 'data')),
      ];
      assert(files.length > 0, 'no hay archivos en assets/ ni data/');
      const problems = [];
      for (const file of files) {
        const rel = relFromDist(file);
        const url = new URL(encodePath(rel), baseUrl).toString();
        try {
          const response = await fetch(url);
          if (response.status !== 200) {
            problems.push(`${rel} → ${response.status}`);
            continue;
          }
          const bytes = (await response.arrayBuffer()).byteLength;
          const expected = statSync(file).size;
          if (bytes !== expected) problems.push(`${rel} → ${bytes} bytes (esperado ${expected})`);
        } catch (error) {
          problems.push(`${rel} → ${error?.message || error}`);
        }
      }
      assert(problems.length === 0, problems.join('; '));
      return `${files.length} archivos descargados`;
    });

    await check('favicon.svg, 404.html y .nojekyll responden 200', async () => {
      const problems = [];
      for (const rel of ['favicon.svg', '404.html', '.nojekyll']) {
        const response = await fetch(`${baseUrl}${rel}`);
        if (response.status !== 200) problems.push(`${rel} → ${response.status}`);
      }
      assert(problems.length === 0, problems.join('; '));
      return '3 recursos';
    });

    await check('ruta inexistente devuelve 404 con HTML propio', async () => {
      const missing = await fetchText(`${baseUrl}folio-que-no-existe-404`);
      assert(missing.response.status === 404, `estado ${missing.response.status}`);
      assert(
        (missing.response.headers.get('content-type') || '').toLowerCase().includes('text/html'),
        `content-type inesperado: ${missing.response.headers.get('content-type')}`
      );
      assert(
        missing.text.includes('Folio no encontrado') && missing.text.includes('404'),
        'el cuerpo 404 no parece la página propia'
      );
      assert(!missing.text.includes('<div id="loader"'), 'la ruta desconocida devolvió el index');
      const outside = await fetchText(`${origin}/ruta-fuera-de-base`);
      assert(outside.response.status === 404, `ruta fuera de base: estado ${outside.response.status}`);
      assert(outside.text.includes('Folio no encontrado'), '404 fuera de base sin HTML propio');
      return '404 propio dentro y fuera de /Horadium/';
    });

    console.log('\n[4/4] Datos públicos');

    await check('data/*.json válidos y coherentes con meta.json', async () => {
      const names = ['characters', 'lines', 'hours', 'meta'];
      const docs = {};
      for (const name of names) {
        const url = `${baseUrl}data/${name}.json`;
        const response = await fetch(url);
        assert(response.status === 200, `${name}.json → ${response.status}`);
        const contentType = (response.headers.get('content-type') || '').toLowerCase();
        assert(contentType.includes('application/json'), `${name}.json content-type: ${contentType}`);
        const text = await response.text();
        try {
          docs[name] = JSON.parse(text);
        } catch (error) {
          throw new Error(`${name}.json no es JSON válido: ${error?.message || error}`);
        }
        assert(docs[name] && typeof docs[name] === 'object' && !Array.isArray(docs[name]), `${name}.json no es un objeto`);
        if (name !== 'meta') {
          assert(Array.isArray(docs[name].items), `${name}.json sin array items`);
        }
      }

      const { characters, lines, hours, meta } = docs;
      assert(characters.items.length >= 0, 'personajes inválidos');
      assert(lines.items.length >= 0, 'líneas inválidas');
      assert(hours.items.length === 12, `hours.json debe tener 12 horas (tiene ${hours.items.length})`);

      const seenHours = new Set();
      hours.items.forEach((hour, index) => {
        assert(
          hour && Number.isInteger(hour.n) && hour.n >= 1 && hour.n <= 12,
          `hours.items[${index}].n inválido: ${JSON.stringify(hour?.n)}`
        );
        assert(!seenHours.has(hour.n), `hora duplicada: ${hour.n}`);
        seenHours.add(hour.n);
        assert(typeof hour.name === 'string' && hour.name.length > 0, `hours.items[${index}].name vacío`);
        assert(typeof hour.text === 'string' && hour.text.length > 0, `hours.items[${index}].text vacío`);
      });
      for (let n = 1; n <= 12; n += 1) {
        assert(seenHours.has(n), `falta la hora ${n}`);
      }

      assert(meta.counts && typeof meta.counts === 'object', 'meta.json sin counts');
      assert(
        meta.counts.characters === characters.items.length,
        `meta.counts.characters=${meta.counts.characters} pero characters.json tiene ${characters.items.length}`
      );
      assert(
        meta.counts.lines === lines.items.length,
        `meta.counts.lines=${meta.counts.lines} pero lines.json tiene ${lines.items.length}`
      );
      assert(
        meta.counts.hours === hours.items.length,
        `meta.counts.hours=${meta.counts.hours} pero hours.json tiene ${hours.items.length}`
      );

      return `${characters.items.length} personajes, ${lines.items.length} líneas, ${hours.items.length} horas`;
    });
  } finally {
    await closeServer(server);
  }

  console.log(`\nResultado: ${passes} comprobación(es) correcta(s), ${failures} fallo(s).`);
  if (failures > 0) {
    console.error('✖ test-site falló.');
    process.exitCode = 1;
  } else {
    console.log('✔ Sitio estático válido.');
  }
}

main().catch((error) => {
  console.error(`✖ Error inesperado en test-site: ${error?.stack || error}`);
  process.exitCode = 1;
});
