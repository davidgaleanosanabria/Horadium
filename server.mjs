// ─────────────────────────────────────────────────────────────
//  HORARIUM · Servidor HTTP(S) y API
//  Uso: node server.mjs   →   http://localhost:4173
//  Variables de entorno: ver .env.example y README.md
// ─────────────────────────────────────────────────────────────

import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import { readFileSync } from 'node:fs';
import { config, validateProductionConfig } from './server/config.mjs';
import { initDatabase } from './server/db.mjs';
import { createApi } from './server/api.mjs';
import { serveStatic } from './server/static.mjs';

const configProblems = validateProductionConfig();
if (configProblems.length) {
  console.error('\n✖ Configuración inválida:');
  for (const problem of configProblems) console.error(`  - ${problem}`);
  process.exit(1);
}

const db = initDatabase(config.databasePath);
const handleApi = createApi({ db });

function getLanAddresses() {
  const addresses = [];
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal) addresses.push(entry.address);
    }
  }
  return [...new Set(addresses)];
}

function applySecurityHeaders(res, isHttps) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (isHttps) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
}

async function handleRequest(req, res, isHttps) {
  applySecurityHeaders(res, isHttps);
  let url;
  try {
    url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Solicitud inválida');
    return;
  }

  try {
    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url);
      return;
    }
    await serveStatic(req, res, url, db);
  } catch (error) {
    console.error('[HORARIUM] Error no controlado:', error);
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'internal_error', message: 'Ha ocurrido un error interno.' }));
    } else {
      try {
        res.end();
      } catch {
        // Respuesta ya cerrada.
      }
    }
  }
}

const useTls = Boolean(config.tlsCertFile && config.tlsKeyFile);
let server;
if (useTls) {
  let cert;
  let key;
  try {
    cert = readFileSync(config.tlsCertFile);
    key = readFileSync(config.tlsKeyFile);
  } catch (error) {
    console.error(`✖ No se pudieron leer los certificados TLS: ${error.message}`);
    process.exit(1);
  }
  server = https.createServer({ cert, key }, (req, res) => handleRequest(req, res, true));
} else {
  server = http.createServer((req, res) => handleRequest(req, res, false));
}

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(
      `✖ El puerto ${config.port} ya está en uso. Cierra la instancia anterior o usa otro puerto: $env:PORT=4174; node server.mjs`
    );
  } else {
    console.error('✖ Error del servidor:', error.message);
  }
  process.exit(1);
});

server.listen(config.port, config.host, () => {
  const scheme = useTls ? 'https' : 'http';
  console.log('');
  console.log('  * HORARIUM - El Libro del Tiempo | servidor encendido');
  console.log('  -----------------------------------------------------');
  console.log(`  Entorno: ${process.env.NODE_ENV || 'development'} · Base de datos: ${config.databasePath}`);
  console.log(`  Local:   ${scheme}://localhost:${config.port}/`);
  for (const ip of getLanAddresses()) {
    console.log(`  Red LAN: ${scheme}://${ip}:${config.port}/`);
  }
  console.log(`  Panel:   ${scheme}://localhost:${config.port}/admin`);
  if (!useTls) {
    console.log('  Aviso:   HTTP sin TLS. Usa HTTPS (TLS_CERT_FILE/TLS_KEY_FILE) en producción.');
  }
  if (config.secureCookies && !useTls) {
    console.log('  Cookies: Secure activado (funciona en localhost; para LAN por HTTP usa COOKIE_SECURE=false solo en desarrollo).');
  }
  console.log('');
  console.log('  Pulsa Ctrl+C para detenerlo.');
  console.log('');
});

function shutdown() {
  server.close(() => {
    try {
      db.close();
    } catch {
      // Base ya cerrada.
    }
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 2000).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
