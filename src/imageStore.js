// ─────────────────────────────────────────────────────────────
//  HORARIUM · Almacén local de retratos (IndexedDB)
//  Las imágenes nunca se suben: se comprimen en el navegador
//  (máx. 512 px de ancho, WebP o JPEG) y se guardan aquí.
// ─────────────────────────────────────────────────────────────

const DB_NAME = 'horarium-images';
const DB_VERSION = 1;
const STORE = 'images';
const MAX_WIDTH = 512;
const MAX_HEIGHT = 768;
const MAX_SOURCE_BYTES = 14 * 1024 * 1024;
const WARN_RATIO = 0.8;
const WARN_FALLBACK_BYTES = 50 * 1024 * 1024;

let dbPromise = null;
const urlCache = new Map(); // id -> Promise<string|null>

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB no está disponible en este navegador.'));
      return;
    }
    let request;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (error) {
      reject(error);
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('No se pudo abrir el almacén de imágenes.'));
    request.onblocked = () => reject(new Error('El almacén de imágenes está bloqueado por otra pestaña.'));
  }).catch((error) => {
    dbPromise = null;
    throw error;
  });
  return dbPromise;
}

async function runStore(mode, action) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    let tx;
    try {
      tx = db.transaction(STORE, mode);
    } catch (error) {
      reject(error);
      return;
    }
    const store = tx.objectStore(STORE);
    let result;
    let actionError = null;
    try {
      result = action(store);
    } catch (error) {
      actionError = error;
    }
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error || actionError || new Error('Error en el almacén de imágenes.'));
    tx.onabort = () => reject(actionError || tx.error || new Error('Operación cancelada en el almacén de imágenes.'));
  });
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export function isQuotaError(error) {
  if (!error) return false;
  return error.name === 'QuotaExceededError' || error.code === 22 || /quota/i.test(String(error.message || ''));
}

function makeId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `img-${crypto.randomUUID()}`;
  }
  return `img-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

// ── Compresión en cliente ────────────────────────────────────

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve) => {
    try {
      canvas.toBlob(resolve, type, quality);
    } catch {
      resolve(null);
    }
  });
}

async function decodeImage(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        close: () => bitmap.close?.(),
      };
    } catch {
      // Se intenta con <img> como alternativa.
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error('No se pudo leer la imagen.'));
      element.src = url;
    });
    return {
      source: img,
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      close: () => URL.revokeObjectURL(url),
    };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

export async function compressImage(file) {
  if (!(file instanceof Blob)) throw new Error('Selecciona un archivo de imagen válido.');
  const typeOk = typeof file.type === 'string' && /^image\/(jpeg|png|webp|gif|bmp|avif)$/i.test(file.type);
  const nameOk = /\.(jpe?g|png|webp|gif|bmp|avif)$/i.test(file.name || '');
  if (!typeOk && !nameOk) throw new Error('Formato no admitido. Usa JPG, PNG, WebP, GIF o AVIF.');
  if (file.size > MAX_SOURCE_BYTES) throw new Error('La imagen original supera los 14 MB. Elige una más ligera.');

  const decoded = await decodeImage(file);
  try {
    if (!decoded.width || !decoded.height) throw new Error('La imagen no tiene dimensiones válidas.');
    const scale = Math.min(1, MAX_WIDTH / decoded.width, MAX_HEIGHT / decoded.height);
    const targetWidth = Math.max(1, Math.round(decoded.width * scale));
    const targetHeight = Math.max(1, Math.round(decoded.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Este navegador no permite procesar imágenes.');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(decoded.source, 0, 0, targetWidth, targetHeight);

    // WebP conserva transparencia y comprime mejor; si no está soportado, JPEG.
    let blob = await canvasToBlob(canvas, 'image/webp', 0.82);
    if (!blob || blob.type !== 'image/webp') {
      // JPEG no admite transparencia: se pinta un fondo del códice.
      ctx.globalCompositeOperation = 'destination-over';
      ctx.fillStyle = '#0b0806';
      ctx.fillRect(0, 0, targetWidth, targetHeight);
      blob = await canvasToBlob(canvas, 'image/jpeg', 0.85);
    }
    if (!blob) throw new Error('No se pudo comprimir la imagen.');

    return {
      blob,
      width: targetWidth,
      height: targetHeight,
      type: blob.type || 'image/jpeg',
      bytes: blob.size,
    };
  } finally {
    try {
      decoded.close();
    } catch {
      // Sin recursos que liberar.
    }
  }
}

// ── Operaciones sobre IndexedDB ──────────────────────────────

export function newImageId() {
  return makeId();
}

export async function saveImage(id, blob) {
  if (!id || typeof id !== 'string') throw new Error('Identificador de imagen no válido.');
  const record = {
    id,
    blob,
    type: blob.type || 'image/jpeg',
    size: blob.size || 0,
    createdAt: new Date().toISOString(),
  };
  await runStore('readwrite', (store) => {
    store.put(record);
  });
  // Invalida la URL en caché si se reemplazó el retrato.
  const cached = urlCache.get(id);
  if (cached) {
    cached.then((url) => url && URL.revokeObjectURL(url)).catch(() => {});
    urlCache.delete(id);
  }
  return record;
}

export async function getImage(id) {
  if (!id) return null;
  const db = await openDb();
  return new Promise((resolve, reject) => {
    let request;
    try {
      request = db.transaction(STORE, 'readonly').objectStore(STORE).get(id);
    } catch (error) {
      reject(error);
      return;
    }
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error);
  }).catch(() => null);
}

export async function deleteImage(id) {
  if (!id) return;
  try {
    await runStore('readwrite', (store) => {
      store.delete(id);
    });
  } catch {
    // Un borrado fallido no debe romper la interfaz.
  }
  const cached = urlCache.get(id);
  if (cached) {
    cached.then((url) => url && URL.revokeObjectURL(url)).catch(() => {});
    urlCache.delete(id);
  }
}

export function getImageURL(id) {
  if (!id) return Promise.resolve(null);
  if (urlCache.has(id)) return urlCache.get(id);
  const promise = getImage(id).then((record) => {
    if (!record?.blob) return null;
    return URL.createObjectURL(record.blob);
  });
  urlCache.set(id, promise);
  promise.then((url) => {
    if (!url) urlCache.delete(id);
  });
  return promise;
}

export function getObjectURL(blob) {
  return URL.createObjectURL(blob);
}

export function revokeObjectURL(url) {
  if (url) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Nada que revocar.
    }
  }
}

export async function getImageUsage() {
  let bytes = 0;
  let count = 0;
  let readable = true;
  try {
    const records = await runStore('readonly', (store) => requestResult(store.getAll()));
    for (const record of records || []) {
      count += 1;
      bytes += Number(record?.size) || record?.blob?.size || 0;
    }
  } catch {
    readable = false;
  }

  let originUsage = null;
  let quota = null;
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      const estimate = await navigator.storage.estimate();
      if (Number.isFinite(estimate?.usage)) originUsage = estimate.usage;
      if (Number.isFinite(estimate?.quota) && estimate.quota > 0) quota = estimate.quota;
    }
  } catch {
    // La estimación de cuota no está disponible (por ejemplo, sin contexto seguro).
  }

  const used = originUsage !== null ? Math.max(originUsage, bytes) : bytes;
  const ratio = quota ? used / quota : null;
  const nearLimit = ratio !== null ? ratio >= WARN_RATIO : bytes >= WARN_FALLBACK_BYTES;

  return { bytes, count, readable, originUsage, quota, used, ratio, nearLimit };
}
