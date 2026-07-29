// Adaptador mínimo de node:sqlite a la interfaz de D1.
// Permite testear src/db/query.js sin levantar Workers ni Cloudflare.

import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

export function crearD1(schemaPath) {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(schemaPath, 'utf8'));
  db.exec('PRAGMA foreign_keys = ON');

  const normalizar = (v) => {
    if (v === undefined || v === null) return null;
    if (typeof v === 'boolean') return v ? 1 : 0;
    return v;
  };

  return {
    _raw: db,
    prepare(sql) {
      let params = [];
      const api = {
        bind(...p) { params = p.map(normalizar); return api; },
        all() { return { results: db.prepare(sql).all(...params), success: true }; },
        first() { return db.prepare(sql).get(...params) ?? null; },
        run() {
          const r = db.prepare(sql).run(...params);
          // D1 devuelve el conteo dentro de `meta`; node:sqlite lo pone plano.
          return {
            success: true,
            meta: { changes: r.changes, last_row_id: Number(r.lastInsertRowid ?? 0) },
          };
        },
      };
      return api;
    },
  };
}

/**
 * Bucket R2 simulado en memoria. Implementa lo que usa la app:
 * put / get / delete, con writeHttpMetadata y httpEtag.
 */
export function crearR2() {
  const objetos = new Map();

  return {
    _objetos: objetos,

    async put(key, body, opciones = {}) {
      let bytes;
      if (body instanceof ReadableStream) {
        bytes = new Uint8Array(await new Response(body).arrayBuffer());
      } else if (typeof body === 'string') {
        bytes = new TextEncoder().encode(body);
      } else {
        bytes = new Uint8Array(body);
      }
      objetos.set(key, { bytes, meta: opciones.httpMetadata ?? {}, custom: opciones.customMetadata ?? {} });
      return { key, size: bytes.length };
    },

    async get(key) {
      const o = objetos.get(key);
      if (!o) return null;
      return {
        body: new Response(o.bytes).body,
        httpEtag: `"${key.length}-${o.bytes.length}"`,
        size: o.bytes.length,
        writeHttpMetadata(headers) {
          if (o.meta.contentType) headers.set('content-type', o.meta.contentType);
        },
        async text() { return new TextDecoder().decode(o.bytes); },
      };
    },

    async delete(key) { objetos.delete(key); },
  };
}

/** Scope de un usuario del equipo interno: ve todo. */
export const scopeStaff = (role = 'owner', userId = 'usr-owner') => ({
  userId, role, clientId: null, onlyVisible: false, projectIds: null,
});

/** Scope de un usuario del portal: encerrado en su cliente y solo lo publicado. */
export const scopeCliente = (clientId, userId = 'usr-cli') => ({
  userId, role: 'client', clientId, onlyVisible: true, projectIds: null,
});

/** Scope de un freelance: limitado a los proyectos asignados. */
export const scopeFreelance = (projectIds, userId = 'usr-free') => ({
  userId, role: 'freelancer', clientId: null, onlyVisible: false, projectIds,
});
