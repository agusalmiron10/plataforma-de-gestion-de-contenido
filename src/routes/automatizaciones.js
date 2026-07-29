// Automatizaciones (webhooks a n8n) y endpoints de IA.

import { Hono } from 'hono';
import {
  scopedGetOrFail, scopedSelect, insert, update, hardDelete, audit, views,
} from '../db/query.js';
import { requireRole } from '../middleware/auth.js';
import { EVENTOS, emitir, firmar } from '../lib/eventos.js';
import * as ia from '../lib/ia.js';
import { badRequest, assertEnum, pick, uuid, HttpError } from '../lib/util.js';

const automatizaciones = new Hono();

/** GET /api/automatizaciones */
automatizaciones.get('/', requireRole('owner', 'admin'), async (c) => {
  const filas = await views.automatizaciones(c.env.DB, c.get('scope'));
  return c.json({ automatizaciones: filas, eventos_disponibles: EVENTOS });
});

/** GET /api/automatizaciones/:id — con su historial de corridas. */
automatizaciones.get('/:id', requireRole('owner', 'admin'), async (c) => {
  const datos = await views.automatizacionCompleta(c.env.DB, c.get('scope'), c.req.param('id'));
  if (!datos) throw new HttpError(404, 'No se encontró la automatización');
  return c.json(datos);
});

/** POST /api/automatizaciones */
automatizaciones.post('/', requireRole('owner', 'admin'), async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const body = await c.req.json().catch(() => ({}));

  if (!body.name?.trim()) throw badRequest('Ponele un nombre');
  assertEnum(body.trigger_type, ['cron', 'event', 'manual'], 'trigger_type');

  const tipo = body.trigger_type ?? 'event';
  if (tipo === 'event') {
    if (!body.event_name) throw badRequest('Elegí qué evento dispara esta automatización');
    if (!EVENTOS.includes(body.event_name)) {
      throw badRequest(`Evento desconocido. Disponibles: ${EVENTOS.join(', ')}`);
    }
  }
  if (tipo === 'cron' && !body.cron_expr) throw badRequest('Falta la expresión cron');
  if (!body.webhook_url) throw badRequest('Falta la URL del webhook de n8n');
  if (!/^https:\/\//.test(body.webhook_url)) {
    throw badRequest('El webhook tiene que ser HTTPS: va a viajar información de clientes');
  }
  if (body.client_id) await scopedGetOrFail(db, scope, 'clients', body.client_id);

  const row = await insert(db, scope, 'automations', {
    id: uuid(),
    client_id: body.client_id ?? null,
    name: body.name.trim(),
    trigger_type: tipo,
    event_name: body.event_name ?? null,
    cron_expr: body.cron_expr ?? null,
    webhook_url: body.webhook_url,
    config: body.config ? JSON.stringify(body.config) : null,
    is_enabled: body.is_enabled === false ? 0 : 1,
  });

  await audit(db, { user: c.get('user'), ip: c.get('ip') }, 'automatizacion.creada', {
    type: 'automation', id: row.id, clientId: row.client_id,
    metadata: { name: row.name, evento: row.event_name },
  });

  return c.json({ automatizacion: row }, 201);
});

/** PATCH /api/automatizaciones/:id */
automatizaciones.patch('/:id', requireRole('owner', 'admin'), async (c) => {
  const db = c.env.DB;
  const body = await c.req.json().catch(() => ({}));

  if (body.event_name && !EVENTOS.includes(body.event_name)) throw badRequest('Evento desconocido');
  if (body.webhook_url && !/^https:\/\//.test(body.webhook_url)) {
    throw badRequest('El webhook tiene que ser HTTPS');
  }

  const data = pick(body, ['name', 'event_name', 'cron_expr', 'webhook_url']);
  if (body.is_enabled !== undefined) data.is_enabled = body.is_enabled ? 1 : 0;
  if (body.config !== undefined) data.config = JSON.stringify(body.config);
  if (Object.keys(data).length === 0) throw badRequest('No hay campos para actualizar');

  const row = await update(db, c.get('scope'), 'automations', c.req.param('id'), data);
  return c.json({ automatizacion: row });
});

/** DELETE /api/automatizaciones/:id */
automatizaciones.delete('/:id', requireRole('owner', 'admin'), async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  await scopedGetOrFail(db, scope, 'automations', c.req.param('id'));
  await hardDelete(db, scope, 'automations', c.req.param('id'), ['owner', 'admin']);
  return c.json({ ok: true });
});

/**
 * POST /api/automatizaciones/:id/probar
 * Dispara el webhook con datos de ejemplo, para verificar el otro extremo.
 */
automatizaciones.post('/:id/probar', requireRole('owner', 'admin'), async (c) => {
  const db = c.env.DB;
  const auto = await scopedGetOrFail(db, c.get('scope'), 'automations', c.req.param('id'));

  const resultado = await emitir(c.env, auto.event_name ?? 'contenido.aprobado', {
    prueba: true,
    client_id: auto.client_id,
    mensaje: 'Disparo de prueba desde el panel',
  });

  const datos = await views.automatizacionCompleta(db, c.get('scope'), auto.id);
  return c.json({ ...resultado, ultima_corrida: datos?.corridas?.[0] ?? null });
});

/** GET /api/automatizaciones/eventos/lista */
automatizaciones.get('/eventos/lista', requireRole('owner', 'admin'), (c) =>
  c.json({ eventos: EVENTOS }));

/**
 * GET /api/automatizaciones/firma/ejemplo
 * Muestra cómo verificar la firma del lado de n8n.
 */
automatizaciones.get('/firma/ejemplo', requireRole('owner'), async (c) => {
  const ejemplo = JSON.stringify({ evento: 'ejemplo', datos: {} });
  return c.json({
    configurado: Boolean(c.env.WEBHOOK_SECRET),
    cabecera: 'X-SAC-Firma',
    algoritmo: 'HMAC-SHA256 sobre el cuerpo crudo, en hexadecimal',
    ejemplo_cuerpo: ejemplo,
    ejemplo_firma: await firmar(ejemplo, c.env.WEBHOOK_SECRET),
    como_verificar:
      'En n8n: nodo Crypto (HMAC SHA256) sobre el body crudo con el mismo secreto, ' +
      'y comparar con la cabecera X-SAC-Firma. Si no coincide, descartar el pedido.',
  });
});

// =============================================================
//  IA
// =============================================================

export const inteligencia = new Hono();

/** POST /api/ia/caption { content_item_id, cantidad } */
inteligencia.post('/caption', requireRole('owner', 'admin', 'member', 'freelancer'), async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const body = await c.req.json().catch(() => ({}));

  if (!body.content_item_id) throw badRequest('Falta la pieza');
  const pieza = await scopedGetOrFail(db, scope, 'content_items', body.content_item_id);
  const cliente = await scopedGetOrFail(db, scope, 'clients', pieza.client_id);

  try {
    const opciones = await ia.generarCaption(c.env, {
      pieza, cliente, cantidad: Math.min(5, Number(body.cantidad ?? 3)),
    });
    return c.json({ opciones });
  } catch (e) {
    return respuestaSinIA(c, e);
  }
});

/** POST /api/ia/hashtags { content_item_id } */
inteligencia.post('/hashtags', requireRole('owner', 'admin', 'member', 'freelancer'), async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const body = await c.req.json().catch(() => ({}));

  const pieza = await scopedGetOrFail(db, scope, 'content_items', body.content_item_id);
  const cliente = await scopedGetOrFail(db, scope, 'clients', pieza.client_id);

  try {
    return c.json({ hashtags: await ia.generarHashtags(c.env, { pieza, cliente }) });
  } catch (e) {
    return respuestaSinIA(c, e);
  }
});

/** POST /api/ia/repurposing { content_item_id } */
inteligencia.post('/repurposing', requireRole('owner', 'admin', 'member', 'freelancer'), async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const body = await c.req.json().catch(() => ({}));

  const pieza = await scopedGetOrFail(db, scope, 'content_items', body.content_item_id);
  const cliente = await scopedGetOrFail(db, scope, 'clients', pieza.client_id);

  try {
    return c.json({ propuestas: await ia.sugerirRepurposing(c.env, { pieza, cliente }) });
  } catch (e) {
    return respuestaSinIA(c, e);
  }
});

/**
 * POST /api/ia/transcribir { asset_id }
 * Guarda la transcripción en el asset: después buscás por lo que se dijo,
 * no por el nombre del archivo.
 */
inteligencia.post('/transcribir', requireRole('owner', 'admin', 'member', 'freelancer'), async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const body = await c.req.json().catch(() => ({}));

  const asset = await scopedGetOrFail(db, scope, 'assets', body.asset_id);
  if (!['video', 'audio'].includes(asset.kind)) {
    throw badRequest('Solo se pueden transcribir archivos de video o audio');
  }
  if (asset.transcript && !body.rehacer) {
    return c.json({ transcripcion: asset.transcript, cacheada: true });
  }

  const objeto = await c.env.MEDIA.get(asset.r2_key);
  if (!objeto) throw new HttpError(404, 'El archivo no está en el almacenamiento');

  try {
    const texto = await ia.transcribir(c.env, await objeto.arrayBuffer());
    await update(db, scope, 'assets', asset.id, { transcript: texto });
    return c.json({ transcripcion: texto, cacheada: false });
  } catch (e) {
    return respuestaSinIA(c, e);
  }
});

/** POST /api/ia/resumir { texto } o { note_id } */
inteligencia.post('/resumir', requireRole('owner', 'admin', 'member', 'freelancer'), async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const body = await c.req.json().catch(() => ({}));

  let texto = body.texto;
  if (!texto && body.note_id) {
    const nota = await scopedGetOrFail(db, scope, 'notes', body.note_id);
    texto = nota.body;
  }
  if (!texto?.trim()) throw badRequest('No hay texto para resumir');

  try {
    return c.json({ resumen: await ia.resumir(c.env, { texto, enfoque: body.enfoque }) });
  } catch (e) {
    return respuestaSinIA(c, e);
  }
});

/**
 * Respuesta cuando la IA no está disponible.
 * 200 con `disponible: false` en vez de un 500: no es un error del sistema,
 * es una función opcional que hoy no está. La interfaz lo muestra y sigue.
 */
function respuestaSinIA(c, e) {
  if (!(e instanceof ia.IANoDisponible)) throw e;
  return c.json({
    disponible: false,
    motivo: e.message,
    sugerencia: c.env.AI
      ? 'Probá de nuevo en unos segundos.'
      : 'Agregá el binding "AI" en wrangler.jsonc para habilitar estas funciones.',
  });
}

export default automatizaciones;
