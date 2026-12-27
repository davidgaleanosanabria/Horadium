// ─────────────────────────────────────────────────────────────
//  HORARIUM · Servidor de archivos estáticos y rutas /admin /login
// ─────────────────────────────────────────────────────────────

import { createReadStream, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { authenticate } from './security.mjs';
import { config } from './config.mjs';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

function redirect(res, location) {
  res.writeHead(302, { Location: location, 'Cache-Control': 'no-store', 'Content-Length': 0 });
  res.end();
}

function sendHtml(res, status, title, message) {
  const body = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title} · HORARIUM</title>
<style>html,body{margin:0;height:100%;background:#050403;color:#f3e6c4;font-family:Georgia,'Times New Roman',serif;display:grid;place-items:center}main{text-align:center;padding:32px;max-width:560px}h1{font-size:clamp(28px,5vw,44px);color:#d4af37;margin:0 0 14px;letter-spacing:.04em}p{font-family:system-ui,sans-serif;color:#c8bda4;line-height:1.6}a{color:#f0d78c}</style></head>
<body><main><h1>${title}</h1><p>${message}</p><p><a href="/">Volver al códice</a></p></main></body></html>`;
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function resolveDistFile(distDir, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return { error: 400 };
  }
  if (decoded.includes('\0')) return { error: 400 };
  const relative = decoded.replace(/^\/+/, '');
  const candidate = path.resolve(distDir, relative);
  if (candidate !== distDir && !candidate.startsWith(distDir + path.sep)) return { error: 403 };

  let file = candidate;
  try {
    if (existsSync(file) && statSync(file).isDirectory()) file = path.join(file, 'index.html');
  } catch {
    return { error: 404 };
  }
  if (!existsSync(file) || !statSync(file).isFile()) return { error: 404 };
  return { file };
}

function streamFile(req, res, file, { cacheControl } = {}) {
  const info = statSync(file);
  const ext = path.extname(file).toLowerCase();
  const etag = `W/"${info.size.toString(16)}-${Math.floor(info.mtimeMs).toString(16)}"`;
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, { ETag: etag, 'Cache-Control': cacheControl || 'no-cache' });
    res.end();
    return;
  }
  const headers = {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Length': info.size,
    'Last-Modified': info.mtime.toUTCString(),
    ETag: etag,
    'Cache-Control': cacheControl || (file.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache'),
    'X-Content-Type-Options': 'nosniff',
  };
  res.writeHead(200, headers);
  if ((req.method || 'GET').toUpperCase() === 'HEAD') {
    res.end();
    return;
  }
  const stream = createReadStream(file);
  stream.on('error', () => {
    if (!res.headersSent) sendHtml(res, 500, 'Error', 'No se pudo leer el archivo.');
    else res.destroy();
  });
  stream.pipe(res);
}

async function serveHtmlRoute(req, res, distDir, htmlFile, cacheControl = 'no-cache') {
  const file = path.join(distDir, htmlFile);
  if (!existsSync(file)) {
    sendHtml(res, 404, 'No encontrado', 'La aplicación aún no está compilada. Ejecuta <code>npm.cmd run build</code>.');
    return;
  }
  streamFile(req, res, file, { cacheControl });
}

export async function serveStatic(req, res, url, db) {
  const method = (req.method || 'GET').toUpperCase();
  const pathname = url.pathname;
  const distDir = config.distDir;

  if (!existsSync(path.join(distDir, 'index.html'))) {
    sendHtml(res, 503, 'Códice sin compilar', 'No existe <code>dist/index.html</code>. Ejecuta <code>npm.cmd run build</code> y vuelve a arrancar el servidor.');
    return;
  }

  if (method !== 'GET' && method !== 'HEAD') {
    sendHtml(res, 405, 'Método no permitido', 'Esta ruta solo admite GET.');
    return;
  }

  if (pathname === '/admin' || pathname === '/admin/' || pathname === '/admin.html') {
    const auth = authenticate(db, req);
    if (!auth || auth.user.role !== 'admin') {
      redirect(res, '/login?next=/admin');
      return;
    }
    await serveHtmlRoute(req, res, distDir, 'admin.html');
    return;
  }

  if (pathname === '/login' || pathname === '/login/' || pathname === '/login.html') {
    await serveHtmlRoute(req, res, distDir, 'login.html');
    return;
  }

  if (pathname === '/' || pathname === '/index.html') {
    await serveHtmlRoute(req, res, distDir, 'index.html');
    return;
  }

  const resolved = resolveDistFile(distDir, pathname);
  if (resolved.error === 400) {
    sendHtml(res, 400, 'Solicitud inválida', 'La dirección no es válida.');
    return;
  }
  if (resolved.error === 403) {
    sendHtml(res, 403, 'Acceso denegado', 'No puedes acceder a esa ruta.');
    return;
  }
  if (resolved.error) {
    sendHtml(res, 404, 'Página no encontrada', 'Ese folio no existe en el códice.');
    return;
  }
  streamFile(req, res, resolved.file);
}
