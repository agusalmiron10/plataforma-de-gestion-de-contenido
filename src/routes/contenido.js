// Content hub: piezas de contenido, pipeline, calendario y repurposing.

import { Hono } from 'hono';
import {
  scopedSelect, scopedGetOrFail, insert, update, hardDelete, audit, views,
} from '../db/query.js';
import { requireRole } from '../middleware/auth.js';
import { badRequest, assertEnum, pick, uuid, sqlNow, notFound } from '../lib/util.js';

const contenido = new Hono();

const ESTADOS = ['idea', 'scripted', 'recorded', 'editing', 'ready', 'scheduled', 'published', 'archived'];
const FORMATOS = ['reel', 'post', 'carousel', 'story', 'short', 'video', 'article'];
const REDES = ['instagram', 'tiktok', 'linkedin', 'youtube', 'facebook', 'x', 'other'];

const CAMPOS = [
  'title', 'hook', 'script', 'caption', 'hashtags', 'cta',
  'format', 'status', 'scheduled_at', 'published_at', 'published_url',
  'project_id', 'social_account_id',
];

/** GET /api/contenido?cliente=&mes=2026-08&estado= */
contenido.get('/', async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const mes = c.req.query('mes');

  let desde = null, hasta = null;
  if (mes) {
    if (!/^\d{4}-\d{2}$/.test(mes)) throw badRequest('El mes debe tener formato AAAA-MM');
    desde = `${mes}-01 00:00:00`;
    hasta = `${mes}-31 23:59:59`;
  }

  const piezas = await views.contenido(db, scope, {
    clientId: c.req.query('cliente') ?? null,
    projectId: c.req.query('proyecto') ?? null,
    status: c.req.query('estado') ?? null,
    desde, hasta,
  });

  const resumen = await views.resumenContenido(db, scope, c.req.query('cliente') ?? null);
  return c.json({ piezas, resumen });
});

/** GET /api/contenido/pipeline?cliente= — agrupado por estado, para el tablero. */
contenido.get('/pipeline', async (c) => {
  const piezas = await views.contenido(c.env.DB, c.get('scope'), {
    clientId: c.req.query('cliente') ?? null,
  });

  const columnas = {};
  for (const estado of ESTADOS) columnas[estado] = [];
  for (const p of piezas) (columnas[p.status] ??= []).push(p);

  return c.json({ columnas });
});

/** GET /api/contenido/:id — pieza + archivos + derivadas. */
contenido.get('/:id', async (c) => {
  const datos = await views.piezaCompleta(c.env.DB, c.get('scope'), c.req.param('id'));
  if (!datos) throw notFound('No se encontró la pieza');
  return c.json(datos);
});

/** POST /api/contenido */
contenido.post('/', requireRole('owner', 'admin', 'member', 'freelancer'), async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const body = await c.req.json().catch(() => ({}));

  if (!body.title?.trim()) throw badRequest('El título es obligatorio');
  if (!body.client_id) throw badRequest('Falta el cliente');
  assertEnum(body.status, ESTADOS, 'status');
  assertEnum(body.format, FORMATOS, 'format');

  await scopedGetOrFail(db, scope, 'clients', body.client_id);
  if (body.project_id) await scopedGetOrFail(db, scope, 'projects', body.project_id);
  if (body.social_account_id) await scopedGetOrFail(db, scope, 'social_accounts', body.social_account_id);

  const row = await insert(db, scope, 'content_items', {
    id: uuid(),
    client_id: body.client_id,
    ...pick(body, CAMPOS),
    title: body.title.trim(),
    status: body.status ?? 'idea',
    created_by: scope.userId,
    visible_to_client: body.visible_to_client ? 1 : 0,
  });

  return c.json({ pieza: row }, 201);
});

/** PATCH /api/contenido/:id */
contenido.patch('/:id', requireRole('owner', 'admin', 'member', 'freelancer'), async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));

  assertEnum(body.status, ESTADOS, 'status');
  assertEnum(body.format, FORMATOS, 'format');

  const previa = await scopedGetOrFail(db, scope, 'content_items', id);
  const data = pick(body, CAMPOS);
  if (body.visible_to_client !== undefined) data.visible_to_client = body.visible_to_client ? 1 : 0;

  // Pasar a "published" sin fecha explícita sella el momento.
  const reciénPublicada = data.status === 'published' && previa.status !== 'published';
  if (reciénPublicada) {
    if (!data.published_at) data.published_at = sqlNow();
    // Una vez publicada en la red, ocultarla del portal no tiene sentido:
    // el cliente ya la puede ver en su propio Instagram. Y necesita verla
    // acá para seguir sus resultados.
    data.visible_to_client = 1;
  }
  // Poner fecha de programación mueve el estado, si venía de más atrás.
  if (data.scheduled_at && !data.status && ['idea', 'ready'].includes(previa.status)) {
    data.status = 'scheduled';
  }

  if (Object.keys(data).length === 0) throw badRequest('No hay campos para actualizar');

  const row = await update(db, scope, 'content_items', id, data);

  if (reciénPublicada) {
    const { emitirEnSegundoPlano } = await import('../lib/eventos.js');
    emitirEnSegundoPlano(c, 'contenido.publicado', {
      client_id: row.client_id,
      pieza_id: row.id,
      titulo: row.title,
      formato: row.format,
      url: row.published_url,
    });
  }

  if (body.visible_to_client !== undefined) {
    await audit(db, { user: c.get('user'), ip: c.get('ip') },
      data.visible_to_client ? 'contenido.publicado_al_portal' : 'contenido.ocultado_del_portal',
      { type: 'content_item', id, clientId: row.client_id });
  }

  return c.json({ pieza: row });
});

/**
 * POST /api/contenido/:id/derivar
 * Repurposing: crea una pieza hija que hereda cliente, proyecto y guión,
 * pero arranca su propio ciclo. El vínculo queda en parent_id.
 */
contenido.post('/:id/derivar', requireRole('owner', 'admin', 'member', 'freelancer'), async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const padre = await scopedGetOrFail(db, scope, 'content_items', c.req.param('id'));
  const body = await c.req.json().catch(() => ({}));

  assertEnum(body.format, FORMATOS, 'format');
  if (body.social_account_id) await scopedGetOrFail(db, scope, 'social_accounts', body.social_account_id);

  const hija = await insert(db, scope, 'content_items', {
    id: uuid(),
    client_id: padre.client_id,
    project_id: padre.project_id,
    parent_id: padre.id,
    title: body.title?.trim() || `${padre.title} — ${body.format ?? 'derivada'}`,
    format: body.format ?? padre.format,
    social_account_id: body.social_account_id ?? padre.social_account_id,
    // Hereda el material de origen, no el copy: cada formato necesita el suyo.
    hook: padre.hook,
    script: padre.script,
    status: 'idea',
    created_by: scope.userId,
    visible_to_client: 0,
  });

  await audit(db, { user: c.get('user'), ip: c.get('ip') }, 'contenido.derivado', {
    type: 'content_item', id: hija.id, clientId: padre.client_id,
    metadata: { desde: padre.id, formato: hija.format },
  });

  return c.json({ pieza: hija }, 201);
});

/**
 * POST /api/contenido/:id/enviar
 * Publica la pieza al portal y se la manda al cliente para que decida.
 */
contenido.post('/:id/enviar', requireRole('owner', 'admin', 'member'), async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const pieza = await scopedGetOrFail(db, scope, 'content_items', c.req.param('id'));

  if (!pieza.caption?.trim() && !pieza.script?.trim()) {
    throw badRequest('Escribí al menos el guión o el caption antes de mandarlo a aprobación');
  }

  await update(db, scope, 'content_items', pieza.id, {
    approval_status: 'pending',
    visible_to_client: 1,
  });

  const { avisarAlCliente } = await import('../lib/avisos.js');
  const avisados = await avisarAlCliente(c.env, {
    clientId: pieza.client_id,
    titulo: `Para tu aprobación: ${pieza.title}`,
    cuerpo: `Preparamos "${pieza.title}"${pieza.format ? ` (${pieza.format})` : ''} y necesitamos tu visto bueno.`,
    entityType: 'content_item',
    entityId: pieza.id,
  });

  await audit(db, { user: c.get('user'), ip: c.get('ip') }, 'contenido.enviado_a_aprobacion', {
    type: 'content_item', id: pieza.id, clientId: pieza.client_id, metadata: { avisados },
  });

  return c.json({ ok: true, avisados });
});

/** DELETE /api/contenido/:id */
contenido.delete('/:id', requireRole('owner', 'admin'), async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const pieza = await scopedGetOrFail(db, scope, 'content_items', c.req.param('id'));

  await hardDelete(db, scope, 'content_items', pieza.id, ['owner', 'admin']);
  await audit(db, { user: c.get('user'), ip: c.get('ip') }, 'contenido.borrado', {
    type: 'content_item', id: pieza.id, clientId: pieza.client_id,
    metadata: { title: pieza.title },
  });
  return c.json({ ok: true });
});

// =============================================================
//  Cuentas de redes sociales
// =============================================================

export const cuentas = new Hono();

/** GET /api/cuentas?cliente= */
cuentas.get('/', async (c) => {
  const clientId = c.req.query('cliente');
  const filas = await scopedSelect(c.env.DB, c.get('scope'), 'social_accounts', {
    where: clientId ? 'client_id = ? AND is_active = 1' : 'is_active = 1',
    params: clientId ? [clientId] : [],
    orderBy: 'network, handle',
  });
  return c.json({ cuentas: filas });
});

/** POST /api/cuentas */
cuentas.post('/', requireRole('owner', 'admin'), async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const body = await c.req.json().catch(() => ({}));

  if (!body.client_id) throw badRequest('Falta el cliente');
  if (!body.handle?.trim()) throw badRequest('Falta el usuario de la cuenta');
  assertEnum(body.network, REDES, 'network');

  await scopedGetOrFail(db, scope, 'clients', body.client_id);

  const row = await insert(db, scope, 'social_accounts', {
    id: uuid(),
    client_id: body.client_id,
    network: body.network ?? 'instagram',
    handle: body.handle.trim().replace(/^@/, ''),
    display_name: body.display_name ?? null,
    // Ojo: acá NO va la contraseña. Solo la referencia al vault (Fase 5).
    credential_id: body.credential_id ?? null,
  });

  return c.json({ cuenta: row }, 201);
});

/** DELETE /api/cuentas/:id — desactiva, no borra (hay contenido apuntando). */
cuentas.delete('/:id', requireRole('owner', 'admin'), async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  await scopedGetOrFail(db, scope, 'social_accounts', c.req.param('id'));
  await update(db, scope, 'social_accounts', c.req.param('id'), { is_active: 0 });
  return c.json({ ok: true });
});

export default contenido;
