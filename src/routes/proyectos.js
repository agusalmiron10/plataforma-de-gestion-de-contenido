// Proyectos — tipados por servicio. Un proyecto web no se gestiona
// igual que un mes de contenido, y forzarlos al mismo flujo es lo que
// hace que el equipo vuelva al Excel.

import { Hono } from 'hono';
import {
  scopedGetOrFail, scopedSelect, insert, update, archive, audit, views,
} from '../db/query.js';
import { requireRole } from '../middleware/auth.js';
import { badRequest, assertEnum, pick, uuid } from '../lib/util.js';

const proyectos = new Hono();

const TIPOS = ['content', 'web', 'mockup', 'branding', 'ads', 'other'];
const ESTADOS = ['planning', 'active', 'review', 'on_hold', 'done', 'cancelled'];

const CAMPOS = [
  'name', 'type', 'status', 'description', 'start_date', 'due_date',
  'budget_cents', 'currency', 'owner_user_id',
];

/** GET /api/proyectos?cliente=ID&estado=active */
proyectos.get('/', async (c) => {
  const rows = await views.projectsWithClient(c.env.DB, c.get('scope'), {
    clientId: c.req.query('cliente') ?? null,
    status: c.req.query('estado') ?? null,
  });
  return c.json({ proyectos: rows });
});

/** GET /api/proyectos/:id — proyecto + sus tareas agrupadas por columna. */
proyectos.get('/:id', async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const id = c.req.param('id');

  const proyecto = await scopedGetOrFail(db, scope, 'projects', id);
  const cliente = await scopedGetOrFail(db, scope, 'clients', proyecto.client_id);
  const tareas = await views.tasksWithContext(db, scope, { projectId: id });

  const columnas = { backlog: [], todo: [], doing: [], review: [], done: [] };
  for (const t of tareas) (columnas[t.status] ??= []).push(t);

  return c.json({ proyecto, cliente, columnas });
});

/** POST /api/proyectos */
proyectos.post('/', requireRole('owner', 'admin', 'member'), async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const body = await c.req.json().catch(() => ({}));

  if (!body.name?.trim()) throw badRequest('El nombre del proyecto es obligatorio');
  if (!body.client_id) throw badRequest('Falta el cliente');
  assertEnum(body.type, TIPOS, 'type');
  assertEnum(body.status, ESTADOS, 'status');

  // Confirma que el cliente existe Y está dentro del scope de quien crea.
  await scopedGetOrFail(db, scope, 'clients', body.client_id);

  const row = await insert(db, scope, 'projects', {
    id: uuid(),
    client_id: body.client_id,
    ...pick(body, CAMPOS),
    name: body.name.trim(),
    type: body.type ?? 'other',
    visible_to_client: body.visible_to_client ? 1 : 0,
  });

  await audit(db, { user: c.get('user'), ip: c.get('ip') }, 'proyecto.creado', {
    type: 'project', id: row.id, clientId: row.client_id, metadata: { name: row.name },
  });

  return c.json({ proyecto: row }, 201);
});

/** PATCH /api/proyectos/:id */
proyectos.patch('/:id', requireRole('owner', 'admin', 'member'), async (c) => {
  const db = c.env.DB;
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));

  assertEnum(body.type, TIPOS, 'type');
  assertEnum(body.status, ESTADOS, 'status');

  const data = pick(body, CAMPOS);
  if (body.visible_to_client !== undefined) data.visible_to_client = body.visible_to_client ? 1 : 0;
  if (Object.keys(data).length === 0) throw badRequest('No hay campos para actualizar');

  const row = await update(db, c.get('scope'), 'projects', id, data);

  // Publicar al portal es una decisión importante: se audita aparte.
  if (body.visible_to_client !== undefined) {
    await audit(db, { user: c.get('user'), ip: c.get('ip') },
      data.visible_to_client ? 'proyecto.publicado_al_portal' : 'proyecto.ocultado_del_portal',
      { type: 'project', id, clientId: row.client_id });
  }

  return c.json({ proyecto: row });
});

/** DELETE /api/proyectos/:id — archiva. */
proyectos.delete('/:id', requireRole('owner', 'admin'), async (c) => {
  const db = c.env.DB;
  const id = c.req.param('id');
  const proyecto = await scopedGetOrFail(db, c.get('scope'), 'projects', id);
  await archive(db, c.get('scope'), 'projects', id);
  await audit(db, { user: c.get('user'), ip: c.get('ip') }, 'proyecto.archivado', {
    type: 'project', id, clientId: proyecto.client_id,
  });
  return c.json({ ok: true });
});

/** POST /api/proyectos/:id/miembros — asignar equipo o un freelance con vencimiento. */
proyectos.post('/:id/miembros', requireRole('owner', 'admin'), async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const projectId = c.req.param('id');
  const proyecto = await scopedGetOrFail(db, scope, 'projects', projectId);

  const body = await c.req.json().catch(() => ({}));
  if (!body.user_id) throw badRequest('Falta el usuario');
  assertEnum(body.role, ['lead', 'collaborator', 'reviewer'], 'role');

  await insert(db, scope, 'project_members', {
    project_id: projectId,
    user_id: body.user_id,
    role: body.role ?? 'collaborator',
    expires_at: body.expires_at ?? null,
  });

  await audit(db, { user: c.get('user'), ip: c.get('ip') }, 'proyecto.miembro_agregado', {
    type: 'project', id: projectId, clientId: proyecto.client_id,
    metadata: { user_id: body.user_id, expires_at: body.expires_at ?? null },
  });

  const miembros = await scopedSelect(db, scope, 'project_members', {
    where: 'project_id = ?', params: [projectId],
  });
  return c.json({ miembros }, 201);
});

export default proyectos;
