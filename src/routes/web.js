// Desarrollo web: sitios, dominios, uptime y deploys.

import { Hono } from 'hono';
import { scopedGetOrFail, insert, update, archive, audit, views } from '../db/query.js';
import { requireRole } from '../middleware/auth.js';
import { chequearSitios } from '../lib/monitoreo.js';
import { badRequest, pick, uuid, assertEnum, notFound } from '../lib/util.js';

const web = new Hono();

const CAMPOS = [
  'domain', 'registrar', 'domain_expires_at', 'ssl_expires_at',
  'hosting_provider', 'stack', 'repo_url', 'staging_url', 'production_url',
  'project_id',
];

/** GET /api/web?cliente= */
web.get('/', async (c) => {
  const sitios = await views.estadoDeSitios(c.env.DB, c.get('scope'), {
    clientId: c.req.query('cliente') ?? null,
  });
  const vencimientos = await views.vencimientos(c.env.DB, c.get('scope'), 45);
  return c.json({ sitios, vencimientos });
});

/** GET /api/web/:id — historial de chequeos y deploys. */
web.get('/:id', async (c) => {
  const datos = await views.detalleDeSitio(c.env.DB, c.get('scope'), c.req.param('id'));
  if (!datos) throw notFound('No se encontró el sitio');
  return c.json(datos);
});

/** POST /api/web */
web.post('/', requireRole('owner', 'admin', 'member'), async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const body = await c.req.json().catch(() => ({}));

  if (!body.client_id) throw badRequest('Falta el cliente');
  const dominio = normalizarDominio(body.domain);
  if (!dominio) throw badRequest('Ingresá un dominio válido (ej: cliente.com)');

  await scopedGetOrFail(db, scope, 'clients', body.client_id);
  if (body.project_id) await scopedGetOrFail(db, scope, 'projects', body.project_id);

  const row = await insert(db, scope, 'web_properties', {
    id: uuid(),
    client_id: body.client_id,
    ...pick(body, CAMPOS),
    domain: dominio,
    monitoring_enabled: body.monitoring_enabled === false ? 0 : 1,
  });

  await audit(db, { user: c.get('user'), ip: c.get('ip') }, 'sitio.creado', {
    type: 'web_property', id: row.id, clientId: row.client_id, metadata: { domain: dominio },
  });

  return c.json({ sitio: row }, 201);
});

/** PATCH /api/web/:id */
web.patch('/:id', requireRole('owner', 'admin', 'member'), async (c) => {
  const db = c.env.DB;
  const body = await c.req.json().catch(() => ({}));

  const data = pick(body, CAMPOS);
  if (data.domain) {
    const d = normalizarDominio(data.domain);
    if (!d) throw badRequest('Dominio inválido');
    data.domain = d;
  }
  if (body.monitoring_enabled !== undefined) {
    data.monitoring_enabled = body.monitoring_enabled ? 1 : 0;
  }
  if (Object.keys(data).length === 0) throw badRequest('No hay campos para actualizar');

  const row = await update(db, c.get('scope'), 'web_properties', c.req.param('id'), data);
  return c.json({ sitio: row });
});

/** DELETE /api/web/:id */
web.delete('/:id', requireRole('owner', 'admin'), async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const sitio = await scopedGetOrFail(db, scope, 'web_properties', c.req.param('id'));
  // No hay archived_at en esta tabla: apagamos el monitoreo y listo.
  await update(db, scope, 'web_properties', sitio.id, { monitoring_enabled: 0 });
  await audit(db, { user: c.get('user'), ip: c.get('ip') }, 'sitio.monitoreo_apagado', {
    type: 'web_property', id: sitio.id, clientId: sitio.client_id,
  });
  return c.json({ ok: true });
});

/**
 * POST /api/web/:id/deploys
 * El changelog es lo que después ve el cliente en su portal.
 */
web.post('/:id/deploys', requireRole('owner', 'admin', 'member', 'freelancer'), async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const sitio = await scopedGetOrFail(db, scope, 'web_properties', c.req.param('id'));
  const body = await c.req.json().catch(() => ({}));

  assertEnum(body.environment, ['staging', 'production'], 'environment');

  const row = await insert(db, scope, 'deploys', {
    id: uuid(),
    web_property_id: sitio.id,
    client_id: sitio.client_id,
    environment: body.environment ?? 'production',
    version: body.version ?? null,
    changelog: body.changelog ?? null,
    deployed_by: scope.userId,
    // Los deploys a producción se muestran al cliente por defecto:
    // que vea el avance sin que tengas que escribir un mail.
    visible_to_client: body.visible_to_client === false ? 0
      : (body.environment === 'staging' ? 0 : 1),
  });

  return c.json({ deploy: row }, 201);
});

/**
 * POST /api/web/:id/chequear — dispara un chequeo manual.
 * Útil para probar el monitoreo sin esperar al cron.
 */
web.post('/:id/chequear', requireRole('owner', 'admin', 'member'), async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const sitio = await scopedGetOrFail(db, scope, 'web_properties', c.req.param('id'));

  // Mismo código que el cron, acotado a este sitio.
  const resultados = await chequearSitios(c.env, { propertyId: sitio.id });
  return c.json({ resultado: resultados[0] ?? null });
});

/** GET /api/web/vencimientos?dias=45 */
web.get('/vencimientos/proximos', async (c) => {
  const dias = Number(c.req.query('dias') ?? 45);
  const vencimientos = await views.vencimientos(c.env.DB, c.get('scope'), dias);
  return c.json({ vencimientos });
});

// ---- helpers ----

/** Acepta "https://cliente.com/algo" o "cliente.com" y devuelve el host. */
function normalizarDominio(entrada) {
  if (!entrada) return null;
  let v = String(entrada).trim().toLowerCase();
  v = v.replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '');
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(v) ? v : null;
}

export default web;
