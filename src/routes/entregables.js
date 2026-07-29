// Entregables con versionado. Mockups, diseños, videos, documentos.
//
// El versionado es lo que hace útil esta tabla: v1, v2, v3 con changelog,
// y cada una con sus propios comentarios y su propia decisión del cliente.

import { Hono } from 'hono';
import {
  scopedGetOrFail, scopedSelect, insert, update, audit, views,
} from '../db/query.js';
import { requireRole } from '../middleware/auth.js';
import { avisarAlCliente } from '../lib/avisos.js';
import { badRequest, assertEnum, pick, uuid, notFound } from '../lib/util.js';

const entregables = new Hono();

const TIPOS = ['mockup', 'design', 'video', 'document', 'website', 'other'];
const ESTADOS = ['draft', 'in_review', 'approved', 'changes_requested', 'delivered'];

/** GET /api/entregables?cliente=&proyecto=&estado= */
entregables.get('/', async (c) => {
  const filas = await views.entregables(c.env.DB, c.get('scope'), {
    clientId: c.req.query('cliente') ?? null,
    projectId: c.req.query('proyecto') ?? null,
    status: c.req.query('estado') ?? null,
  });
  return c.json({ entregables: filas });
});

/** GET /api/entregables/:id — versiones, comentarios y decisiones. */
entregables.get('/:id', async (c) => {
  const datos = await views.entregableCompleto(c.env.DB, c.get('scope'), c.req.param('id'));
  if (!datos) throw notFound('No se encontró el entregable');
  return c.json(datos);
});

/** POST /api/entregables */
entregables.post('/', requireRole('owner', 'admin', 'member', 'freelancer'), async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const body = await c.req.json().catch(() => ({}));

  if (!body.title?.trim()) throw badRequest('El título es obligatorio');
  if (!body.client_id) throw badRequest('Falta el cliente');
  assertEnum(body.type, TIPOS, 'type');

  await scopedGetOrFail(db, scope, 'clients', body.client_id);
  if (body.project_id) await scopedGetOrFail(db, scope, 'projects', body.project_id);

  const row = await insert(db, scope, 'deliverables', {
    id: uuid(),
    client_id: body.client_id,
    project_id: body.project_id ?? null,
    title: body.title.trim(),
    type: body.type ?? 'mockup',
    status: 'draft',
    current_version: 0,       // sube a 1 con la primera versión
    visible_to_client: 0,
  });

  return c.json({ entregable: row }, 201);
});

/**
 * POST /api/entregables/:id/versiones
 * Cada versión apunta a un asset de R2 o a una URL externa (Figma, staging).
 */
entregables.post('/:id/versiones', requireRole('owner', 'admin', 'member', 'freelancer'), async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const entregable = await scopedGetOrFail(db, scope, 'deliverables', c.req.param('id'));
  const body = await c.req.json().catch(() => ({}));

  if (!body.asset_id && !body.external_url) {
    throw badRequest('La versión necesita un archivo o una URL externa');
  }
  if (body.asset_id) await scopedGetOrFail(db, scope, 'assets', body.asset_id);

  const numero = (entregable.current_version ?? 0) + 1;

  const version = await insert(db, scope, 'deliverable_versions', {
    id: uuid(),
    deliverable_id: entregable.id,
    version: numero,
    asset_id: body.asset_id ?? null,
    external_url: body.external_url ?? null,
    changelog: body.changelog ?? null,
    created_by: scope.userId,
  });

  // Nueva versión reabre el ciclo: vuelve a borrador hasta que se reenvíe.
  await update(db, scope, 'deliverables', entregable.id, {
    current_version: numero,
    status: 'draft',
  });

  await audit(db, { user: c.get('user'), ip: c.get('ip') }, 'entregable.nueva_version', {
    type: 'deliverable', id: entregable.id, clientId: entregable.client_id,
    metadata: { version: numero },
  });

  return c.json({ version }, 201);
});

/**
 * POST /api/entregables/:id/enviar
 * Publica al portal y le avisa al cliente. Este es el momento en que
 * el trabajo deja de ser interno.
 */
entregables.post('/:id/enviar', requireRole('owner', 'admin', 'member'), async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const entregable = await scopedGetOrFail(db, scope, 'deliverables', c.req.param('id'));

  if (!entregable.current_version) {
    throw badRequest('Cargá al menos una versión antes de enviarlo a aprobación');
  }

  await update(db, scope, 'deliverables', entregable.id, {
    status: 'in_review',
    visible_to_client: 1,
  });

  const avisados = await avisarAlCliente(c.env, {
    clientId: entregable.client_id,
    titulo: `Hay algo para revisar: ${entregable.title}`,
    cuerpo: `Subimos la versión ${entregable.current_version} de "${entregable.title}".`,
    entityType: 'deliverable',
    entityId: entregable.id,
  });

  await audit(db, { user: c.get('user'), ip: c.get('ip') }, 'entregable.enviado_a_aprobacion', {
    type: 'deliverable', id: entregable.id, clientId: entregable.client_id,
    metadata: { version: entregable.current_version, avisados },
  });

  return c.json({ ok: true, avisados });
});

/** PATCH /api/entregables/:id */
entregables.patch('/:id', requireRole('owner', 'admin', 'member'), async (c) => {
  const db = c.env.DB;
  const body = await c.req.json().catch(() => ({}));

  assertEnum(body.type, TIPOS, 'type');
  assertEnum(body.status, ESTADOS, 'status');

  const data = pick(body, ['title', 'type', 'status', 'project_id']);
  if (body.visible_to_client !== undefined) data.visible_to_client = body.visible_to_client ? 1 : 0;
  if (Object.keys(data).length === 0) throw badRequest('No hay campos para actualizar');

  const row = await update(db, c.get('scope'), 'deliverables', c.req.param('id'), data);
  return c.json({ entregable: row });
});

/** GET /api/entregables/:id/versiones */
entregables.get('/:id/versiones', async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  await scopedGetOrFail(db, scope, 'deliverables', c.req.param('id'));
  const datos = await views.entregableCompleto(db, scope, c.req.param('id'));
  return c.json({ versiones: datos?.versiones ?? [] });
});

export default entregables;
