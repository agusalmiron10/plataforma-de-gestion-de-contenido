// Analytics: métricas de las piezas publicadas y su rendimiento.
//
// Las métricas entran de dos formas: cargadas a mano, o empujadas por
// n8n desde la API de Instagram. La app no habla con Meta directamente:
// esa integración vive afuera y cambia sin que haya que tocar acá.

import { Hono } from 'hono';
import { scopedGetOrFail, insert, views } from '../db/query.js';
import { requireRole } from '../middleware/auth.js';
import { badRequest, uuid, sqlNow } from '../lib/util.js';

const analytics = new Hono();

const CAMPOS_METRICA = [
  'impressions', 'reach', 'likes', 'comments', 'saves', 'shares', 'watch_time_sec',
];

/** GET /api/analytics?cliente=&desde= */
analytics.get('/', async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const clientId = c.req.query('cliente') ?? null;

  const [piezas, formatos, evolucion] = await Promise.all([
    views.rendimientoPorPieza(db, scope, { clientId, desde: c.req.query('desde') ?? null }),
    views.rendimientoPorFormato(db, scope, { clientId }),
    views.evolucionMensual(db, scope, { clientId, meses: 6 }),
  ]);

  const conDatos = piezas.filter((p) => p.tiene_metricas);
  const totalReach = conDatos.reduce((s, p) => s + (p.reach ?? 0), 0);
  const totalInteracciones = conDatos.reduce((s, p) => s + p.interacciones, 0);

  return c.json({
    piezas,
    formatos,
    evolucion,
    resumen: {
      publicadas: piezas.length,
      con_metricas: conDatos.length,
      // Si nadie cargó métricas todavía, decimos "no hay dato" en vez de 0.
      alcance_total: conDatos.length ? totalReach : null,
      interacciones_totales: conDatos.length ? totalInteracciones : null,
      engagement_promedio: totalReach > 0
        ? Math.round((totalInteracciones / totalReach) * 1000) / 10
        : null,
    },
    mejores: [...conDatos]
      .filter((p) => p.engagement_pct !== null)
      .sort((a, b) => b.engagement_pct - a.engagement_pct)
      .slice(0, 5),
  });
});

/**
 * POST /api/analytics/metricas
 * Cada carga es una fila nueva, no un update: así queda el historial
 * y se puede ver cómo evolucionó una pieza en el tiempo.
 */
analytics.post('/metricas', requireRole('owner', 'admin', 'member'), async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const body = await c.req.json().catch(() => ({}));

  if (!body.content_item_id) throw badRequest('Falta la pieza');
  const pieza = await scopedGetOrFail(db, scope, 'content_items', body.content_item_id);

  const datos = {};
  for (const campo of CAMPOS_METRICA) {
    if (body[campo] === undefined || body[campo] === null || body[campo] === '') continue;
    const n = Number(body[campo]);
    if (!Number.isFinite(n) || n < 0 || !Number.isInteger(n)) {
      throw badRequest(`${campo} debe ser un entero mayor o igual a cero`);
    }
    datos[campo] = n;
  }
  if (Object.keys(datos).length === 0) throw badRequest('No hay métricas para guardar');

  // Coherencia básica: el alcance nunca puede superar las impresiones.
  if (datos.reach && datos.impressions && datos.reach > datos.impressions) {
    throw badRequest('El alcance no puede ser mayor que las impresiones');
  }

  const fila = await insert(db, scope, 'content_metrics', {
    id: uuid(),
    content_item_id: pieza.id,
    client_id: pieza.client_id,
    captured_at: body.captured_at ?? sqlNow(),
    ...datos,
  });

  return c.json({ metrica: fila }, 201);
});

/** GET /api/analytics/pieza/:id — historial de capturas de una pieza. */
analytics.get('/pieza/:id', async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const pieza = await scopedGetOrFail(db, scope, 'content_items', c.req.param('id'));

  const { scopedSelect } = await import('../db/query.js');
  const historial = await scopedSelect(db, scope, 'content_metrics', {
    where: 'content_item_id = ?',
    params: [pieza.id],
    orderBy: 'captured_at ASC',
  });

  return c.json({ pieza, historial });
});

/** GET /api/analytics/formatos?cliente= */
analytics.get('/formatos', async (c) => {
  const formatos = await views.rendimientoPorFormato(c.env.DB, c.get('scope'), {
    clientId: c.req.query('cliente') ?? null,
  });
  return c.json({ formatos });
});

export default analytics;
