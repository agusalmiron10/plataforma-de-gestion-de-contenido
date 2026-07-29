// Tareas — kanban con reordenamiento por índice fraccional.

import { Hono } from 'hono';
import { scopedGetOrFail, insert, update, hardDelete, audit, views } from '../db/query.js';
import { requireRole } from '../middleware/auth.js';
import { badRequest, assertEnum, pick, uuid, sqlNow } from '../lib/util.js';

const tareas = new Hono();

const ESTADOS = ['backlog', 'todo', 'doing', 'review', 'done'];
const PRIORIDADES = ['low', 'normal', 'high', 'urgent'];
const CAMPOS = ['title', 'description', 'status', 'priority', 'assignee_user_id', 'due_date', 'project_id'];

/** GET /api/tareas?cliente=&proyecto=&mias=1 */
tareas.get('/', async (c) => {
  const scope = c.get('scope');
  const rows = await views.tasksWithContext(c.env.DB, scope, {
    clientId: c.req.query('cliente') ?? null,
    projectId: c.req.query('proyecto') ?? null,
    assignee: c.req.query('mias') === '1' ? scope.userId : (c.req.query('responsable') ?? null),
    status: c.req.query('estado') ?? null,
  });
  return c.json({ tareas: rows });
});

/** POST /api/tareas */
tareas.post('/', requireRole('owner', 'admin', 'member', 'freelancer'), async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const body = await c.req.json().catch(() => ({}));

  if (!body.title?.trim()) throw badRequest('El título es obligatorio');
  if (!body.client_id) throw badRequest('Falta el cliente');
  assertEnum(body.status, ESTADOS, 'status');
  assertEnum(body.priority, PRIORIDADES, 'priority');

  await scopedGetOrFail(db, scope, 'clients', body.client_id);
  if (body.project_id) await scopedGetOrFail(db, scope, 'projects', body.project_id);

  const status = body.status ?? 'todo';
  const row = await insert(db, scope, 'tasks', {
    id: uuid(),
    client_id: body.client_id,
    ...pick(body, CAMPOS),
    title: body.title.trim(),
    status,
    position: await views.nextPosition(db, body.project_id ?? null, status),
    created_by: scope.userId,
    visible_to_client: body.visible_to_client ? 1 : 0,
  });

  return c.json({ tarea: row }, 201);
});

/** PATCH /api/tareas/:id — incluye mover de columna. */
tareas.patch('/:id', requireRole('owner', 'admin', 'member', 'freelancer'), async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));

  assertEnum(body.status, ESTADOS, 'status');
  assertEnum(body.priority, PRIORIDADES, 'priority');

  const previa = await scopedGetOrFail(db, scope, 'tasks', id);
  const data = pick(body, CAMPOS);

  if (body.visible_to_client !== undefined) data.visible_to_client = body.visible_to_client ? 1 : 0;
  if (body.position !== undefined) data.position = Number(body.position);

  // Al cambiar de columna sin posición explícita, va al final de la nueva.
  if (data.status && data.status !== previa.status && body.position === undefined) {
    data.position = await views.nextPosition(db, previa.project_id, data.status);
  }
  // "done" sella la fecha de cierre; sacarlo de done la limpia.
  if (data.status === 'done' && previa.status !== 'done') data.completed_at = sqlNow();
  if (data.status && data.status !== 'done' && previa.status === 'done') data.completed_at = null;

  if (Object.keys(data).length === 0) throw badRequest('No hay campos para actualizar');

  const row = await update(db, scope, 'tasks', id, data);
  return c.json({ tarea: row });
});

/**
 * POST /api/tareas/:id/mover { status, antes, despues }
 *
 * Índice fraccional: la tarea que cae entre 1000 y 2000 recibe 1500.
 * Reordenar cuesta un solo UPDATE, no reescribir la columna entera.
 */
tareas.post('/:id/mover', requireRole('owner', 'admin', 'member', 'freelancer'), async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const id = c.req.param('id');
  const { status, antes, despues } = await c.req.json().catch(() => ({}));

  assertEnum(status, ESTADOS, 'status');
  const tarea = await scopedGetOrFail(db, scope, 'tasks', id);

  let position;
  if (antes != null && despues != null) position = (Number(antes) + Number(despues)) / 2;
  else if (despues != null) position = Number(despues) - 500;
  else if (antes != null) position = Number(antes) + 500;
  else position = await views.nextPosition(db, tarea.project_id, status ?? tarea.status);

  const data = { position };
  if (status && status !== tarea.status) {
    data.status = status;
    if (status === 'done') data.completed_at = sqlNow();
    if (tarea.status === 'done') data.completed_at = null;
  }

  const row = await update(db, scope, 'tasks', id, data);
  return c.json({ tarea: row });
});

/** DELETE /api/tareas/:id — las tareas sí se borran de verdad. */
tareas.delete('/:id', requireRole('owner'), async (c) => {
  const db = c.env.DB;
  const tarea = await scopedGetOrFail(db, c.get('scope'), 'tasks', c.req.param('id'));
  await hardDelete(db, c.get('scope'), 'tasks', tarea.id);
  await audit(db, { user: c.get('user'), ip: c.get('ip') }, 'tarea.borrada', {
    type: 'task', id: tarea.id, clientId: tarea.client_id, metadata: { title: tarea.title },
  });
  return c.json({ ok: true });
});

export default tareas;
