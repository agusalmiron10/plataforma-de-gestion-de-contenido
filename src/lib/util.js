// Utilidades transversales. Sin dependencias, todo Web Crypto (nativo en Workers).

export const uuid = () => crypto.randomUUID();

/** SHA-256 en hex. Se usa para guardar hashes de tokens, nunca el token en claro. */
export async function sha256(text) {
  const data = new TextEncoder().encode(text);
  const buf = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Token aleatorio de 32 bytes en base64url. */
export function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/**
 * Fecha en el formato que usa SQLite (datetime('now')): "YYYY-MM-DD HH:MM:SS" UTC.
 * Mantener este formato en TODA la app: ordena alfabéticamente igual que
 * cronológicamente, así que ORDER BY y comparaciones funcionan sin conversión.
 */
export function sqlNow(offsetMs = 0) {
  return new Date(Date.now() + offsetMs).toISOString().replace('T', ' ').slice(0, 19);
}

export const sqlMinutesFromNow = (m) => sqlNow(m * 60_000);
export const sqlDaysFromNow = (d) => sqlNow(d * 86_400_000);

/** Slug URL-safe a partir de un nombre. */
export function slugify(text) {
  return String(text)
    .normalize('NFD')
    // eslint-disable-next-line no-misleading-character-class
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

/** Comparación en tiempo constante, para no filtrar información por timing. */
export function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const badRequest = (m) => new HttpError(400, m);
export const unauthorized = (m = 'No autenticado') => new HttpError(401, m);
export const forbidden = (m = 'Sin permiso para esta acción') => new HttpError(403, m);
export const notFound = (m = 'No encontrado') => new HttpError(404, m);

/** Toma solo las claves permitidas de un body. Evita que alguien mande campos de más. */
export function pick(obj, keys) {
  const out = {};
  for (const k of keys) if (obj[k] !== undefined) out[k] = obj[k];
  return out;
}

/** Valida que un valor esté dentro de un enum, o tira 400. */
export function assertEnum(value, allowed, field) {
  if (value === undefined || value === null) return;
  if (!allowed.includes(value)) {
    throw badRequest(`${field} inválido: "${value}". Valores permitidos: ${allowed.join(', ')}`);
  }
}
