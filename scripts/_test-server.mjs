// ─────────────────────────────────────────────────────────────
//  Utilidad de pruebas: arranca un servidor aislado con una base
//  de datos temporal y un administrador generado al azar.
// ─────────────────────────────────────────────────────────────

import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function waitForServer(baseUrl, timeoutMs = 20000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(`${baseUrl}/api/hours`);
      if (res.ok) return true;
    } catch {
      // Aún arrancando.
    }
    await new Promise((resolve) => setTimeout(resolve, 120));
  }
  return false;
}

export async function startTestServer({ env = {}, admin = true } = {}) {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'horarium-test-'));
  const databasePath = path.join(tempDir, 'horarium.sqlite');
  const port = await getFreePort();
  const adminUsername = 'custos';
  const adminPassword = `Test-${crypto.randomBytes(9).toString('base64url')}`;
  const baseEnv = {
    ...process.env,
    DATABASE_PATH: databasePath,
    BCRYPT_ROUNDS: '10',
    LOGIN_MAX_ATTEMPTS: '5',
    LOGIN_WINDOW_MINUTES: '15',
    SESSION_TTL_MINUTES: '60',
    ...env,
  };

  if (admin) {
    const created = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'create-admin.mjs')], {
      cwd: ROOT,
      env: { ...baseEnv, ADMIN_USERNAME: adminUsername, ADMIN_PASSWORD: adminPassword },
      encoding: 'utf8',
    });
    if (created.status !== 0) {
      throw new Error(`No se pudo crear el administrador de prueba:\n${created.stdout}\n${created.stderr}`);
    }
  }

  const child = spawn(process.execPath, [path.join(ROOT, 'server.mjs')], {
    cwd: ROOT,
    env: { ...baseEnv, PORT: String(port), HOST: '127.0.0.1', NODE_ENV: 'test' },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });

  let output = '';
  child.stdout.on('data', (chunk) => {
    output += chunk.toString();
  });
  child.stderr.on('data', (chunk) => {
    output += chunk.toString();
  });

  const baseUrl = `http://127.0.0.1:${port}`;
  const ready = await waitForServer(baseUrl);
  if (!ready) {
    child.kill();
    rmSync(tempDir, { recursive: true, force: true });
    throw new Error(`El servidor de prueba no arrancó a tiempo.\n${output}`);
  }

  return {
    baseUrl,
    port,
    databasePath,
    admin: { username: adminUsername, password: adminPassword },
    getOutput: () => output,
    async stop() {
      if (!child.killed) child.kill();
      await new Promise((resolve) => {
        const timer = setTimeout(() => {
          try {
            child.kill('SIGKILL');
          } catch {
            // Ya terminó.
          }
          resolve();
        }, 3000);
        child.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
      });
      rmSync(tempDir, { recursive: true, force: true });
    },
  };
}
