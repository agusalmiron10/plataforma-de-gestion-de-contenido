// Notas y wiki interna, con búsqueda full-text (FTS5).
//
// Los triggers del schema mantienen el índice sincronizado solos:
// no hay que reindexar nada al crear, editar ni borrar.

import { Hono } from 'hono';
import {
  scopedSelect, scopedGetOrFail, insert, update, hardDelete, audit, views,
} from '../db/query.js';
import { requireRole } from '../middleware/auth.js';
import { badRequest, pick, uuid, sqlNow } from '../lib/util.js';

const notas = new Hono();

const CAMPOS = ['title', 'body', 'client_id', 'project_id'];

/** GET /api/notas?cliente=ID&q=texto */
notas.get('/', async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const q = c.req.query('q');

  // Con búsqueda: FTS5. Sin búsqueda: listado normal.
  if (q?.trim()) {
    const resultados = await views.searchNotes(db, scope, prepararConsultaFts(q));
    return c.json({ notas: resultados, modo: 'busqueda' });
  }

  const where = [];
  const params = [];
  const cliente = c.req.query('cliente');
  if (cliente === 'internas') {
    where.push('client_id IS NULL');
  } else if (cliente) {
    where.push('client_id = ?');
    params.push(cliente);
  }

  const rows = await scopedSelect(db, scope, 'notes', {
    where: where.length ? where.join(' AND ') : null,
    params,
    orderBy: 'is_pinned DESC, updated_at DESC',
  });
  return c.json({ notas: rows, modo: 'listado' });
});

/** GET /api/notas/:id */
notas.get('/:id', async (c) => {
  const nota = await scopedGetOrFail(c.env.DB, c.get('scope'), 'notes', c.req.param('id'));
  return c.json({ nota });
});

/** POST /api/notas */
notas.post('/', requireRole('owner', 'admin', 'member', 'freelancer'), async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const body = await c.req.json().catch(() => ({}));

  if (!body.title?.trim()) throw badRequest('El título es obligatorio');
  if (body.client_id) await scopedGetOrFail(db, scope, 'clients', body.client_id);

  const row = await insert(db, scope, 'notes', {
    id: uuid(),
    ...pick(body, CAMPOS),
    title: body.title.trim(),
    client_id: body.client_id ?? null,
    // Por defecto interna: una nota no llega al portal salvo decisión explícita.
    is_internal: body.is_internal === false ? 0 : 1,
    is_pinned: body.is_pinned ? 1 : 0,
    created_by: scope.userId,
  });

  return c.json({ nota: row }, 201);
});

/** PATCH /api/notas/:id */
notas.patch('/:id', requireRole('owner', 'admin', 'member', 'freelancer'), async (c) => {
  const db = c.env.DB;
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));

  const data = pick(body, CAMPOS);
  if (body.is_internal !== undefined) data.is_internal = body.is_internal ? 1 : 0;
  if (body.is_pinned !== undefined) data.is_pinned = body.is_pinned ? 1 : 0;
  if (Object.keys(data).length === 0) throw badRequest('No hay campos para actualizar');

  data.updated_at = sqlNow();
  const row = await update(db, c.get('scope'), 'notes', id, data);
  return c.json({ nota: row });
});

/** DELETE /api/notas/:id */
notas.delete('/:id', requireRole('owner', 'admin'), async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const nota = await scopedGetOrFail(db, scope, 'notes', c.req.param('id'));
  await hardDelete(db, scope, 'notes', nota.id, ['owner', 'admin']);

  await audit(db, { user: c.get('user'), ip: c.get('ip') }, 'nota.borrada', {
    type: 'note', id: nota.id, clientId: nota.client_id, metadata: { title: nota.title },
  });
  return c.json({ ok: true });
});

/**
 * FTS5 interpreta caracteres especiales como operadores y explota con
 * input suelto de un usuario. Se citan los términos y se agrega prefijo.
 */
function prepararConsultaFts(q) {
  const terminos = q
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(/["*^:()-]/g, ''))
    .filter(Boolean);
  if (terminos.length === 0) return '""';
  return terminos.map((t) => `"${t}"*`).join(' AND ');
}

export default notas;
