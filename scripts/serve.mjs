#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────
//  HORARIUM · Servidor estático persistente (paridad GitHub Pages)
//  Sirve dist/ bajo el prefijo /Horadium/ en 0.0.0.0 (local + LAN).
//  Uso:
//    npm run serve
//    PORT=8080 npm run serve
//    BASE_PATH=/Horadium/ HOST=0.0.0.0 PORT=8080 node scripts/serve.mjs
// ─────────────────────────────────────────────────────────────

import { createReadStream, existsSync, statSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');
const DIST = path.join(PROJECT_ROOT, 'dist');
const PREFIX = process.env.BASE_PATH || '/Horadium/';
const HOST = process.env.HOST || '0.0.0.0';
const PORT = Number(process.env.PORT || 8080);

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
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

const NOT_FOUND_FILE = path.join(DIST, '404.html');
const NOT_FOUND_HTML = existsSync(NOT_FOUND_FILE)
  ? null
  : `<!doctype html>
<html lang="es">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>404 · Folio no encontrado — HORARIUM</title>
  </head>
  <body>
    <main>
      <h1>404 · Folio no encontrado</h1>
      <p>La página solicitada no existe en el códice estático.</p>
    </main>
  </body>
</html>
`;

if (!existsSync(DIST) || !statSync(DIST).isDirectory()) {
  console.error('No existe dist/. Ejecuta primero: npm run build');
  process.exit(1);
}

function send404(res) {
  const headers = {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
  };
  if (NOT_FOUND_HTML) {
    res.writeHead(404, { ...headers, 'Content-Length': Buffer.byteLength(NOT_FOUND_HTML) });
    res.end(NOT_FOUND_HTML);
    return;
  }
  const notFoundStat = statSync(NOT_FOUND_FILE);
  res.writeHead(404, { ...headers, 'Content-Length': notFoundStat.size });
  createReadStream(NOT_FOUND_FILE).pipe(res);
}

function resolveTarget(pathname) {
  // Acepta tanto /Horadium/... como /... (mapeando ambos a dist/)
  let relative = pathname;
  if (relative.startsWith(PREFIX)) {
    relative = relative.slice(PREFIX.length);
  } else {
    relative = relative.replace(/^\/+/, '');
  }

  if (relative === '') relative = 'index.html';
  if (relative.endsWith('/')) relative += 'index.html';
  if (relative.includes('\0')) return null;

  const target = path.resolve(DIST, relative);
  if (target !== DIST && !target.startsWith(`${DIST}${path.sep}`)) return null;
  return target;
}

const server = http.createServer((req, res) => {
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
    send404(res);
    return;
  }

  // Raíz y prefijo sin barra final: redirige a la URL con prefijo (igual que GitHub Pages)
  const barePrefix = PREFIX.endsWith('/') ? PREFIX.slice(0, -1) : PREFIX;
  if (pathname === '/' || pathname === '' || (barePrefix && pathname === barePrefix)) {
    res.writeHead(302, { Location: PREFIX });
    res.end();
    return;
  }

  const target = resolveTarget(pathname);
  if (!target) {
    send404(res);
    return;
  }

  let stat;
  try {
    stat = statSync(target);
  } catch {
    send404(res);
    return;
  }
  if (!stat.isFile()) {
    send404(res);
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
      if (!res.headersSent) send404(res);
      else res.destroy();
    })
    .pipe(res);
});

server.on('error', (error) => {
  if (error?.code === 'EADDRINUSE') {
    console.error(`El puerto ${PORT} ya está ocupado. Prueba: PORT=8081 npm run serve`);
  } else {
    console.error('Error del servidor:', error?.message || error);
  }
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  const lanIps = [];
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal) lanIps.push(entry.address);
    }
  }

  console.log('HORARIUM · servidor estático');
  console.log(`Escuchando en ${HOST}:${PORT}`);
  console.log(`  Local:  http://127.0.0.1:${PORT}${PREFIX}`);
  for (const ip of lanIps) {
    console.log(`  LAN:    http://${ip}:${PORT}${PREFIX}`);
  }
  console.log('Ctrl+C para detener.');
});
