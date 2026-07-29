// =============================================================
//  FINANZAS — propuestas, facturas, horas y rentabilidad
// =============================================================
//  Toda la plata se guarda en centavos (INTEGER). Los totales de una
//  factura nunca se escriben a mano: se recalculan desde las líneas.
// =============================================================

import { Hono } from 'hono';
import {
  scopedGetOrFail, scopedSelect, insert, update, audit, views,
} from '../db/query.js';
import { requireRole } from '../middleware/auth.js';
import { avisarAlCliente } from '../lib/avisos.js';
import { emitirEnSegundoPlano } from '../lib/eventos.js';
import { badRequest, assertEnum, pick, uuid, sqlNow, notFound, forbidden } from '../lib/util.js';

const finanzas = new Hono();

const ESTADOS_FACTURA = ['draft', 'sent', 'paid', 'overdue', 'void'];
const ESTADOS_PROPUESTA = ['draft', 'sent', 'accepted', 'rejected', 'expired'];

// =============================================================
//  Resumen
// =============================================================

/** GET /api/finanzas/resumen */
finanzas.get('/resumen', async (c) => {
  const resumen = await views.resumenFinanciero(c.env.DB, c.get('scope'));
  const retainers = await views.consumoDeRetainers(c.env.DB, c.get('scope'));
  return c.json({ resumen, retainers });
});

/**
 * GET /api/finanzas/rentabilidad
 * Solo el owner. Acá se ve cuánto cuesta cada cliente en horas del equipo,
 * y eso incluye la tarifa de cada persona.
 */
finanzas.get('/rentabilidad', requireRole('owner'), async (c) => {
  const filas = await views.rentabilidad(c.env.DB, c.get('scope'), {
    desde: c.req.query('desde') ?? null,
    hasta: c.req.query('hasta') ?? null,
  });
  return c.json({
    rentabilidad: filas,
    // Si nadie tiene tarifa cargada, el margen sale inflado. Avisamos.
    advertencia: filas.some((f) => f.entradas_sin_tarifa > 0)
      ? 'Hay horas cargadas por personas sin tarifa. El costo real es mayor al que se muestra.'
      : null,
  });
});

// =============================================================
//  Propuestas
// =============================================================

/** GET /api/finanzas/propuestas */
finanzas.get('/propuestas', async (c) => {
  const propuestas = await views.propuestas(c.env.DB, c.get('scope'), {
    clientId: c.req.query('cliente') ?? null,
    status: c.req.query('estado') ?? null,
  });
  return c.json({ propuestas });
});

/** POST /api/finanzas/propuestas */
finanzas.post('/propuestas', requireRole('owner', 'admin'), async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const body = await c.req.json().catch(() => ({}));

  if (!body.client_id) throw badRequest('Falta el cliente');
  if (!body.title?.trim()) throw badRequest('Falta el título');
  await scopedGetOrFail(db, scope, 'clients', body.client_id);

  const row = await insert(db, scope, 'proposals', {
    id: uuid(),
    client_id: body.client_id,
    project_id: body.project_id ?? null,
    number: await views.siguienteNumero(db, 'proposals'),
    title: body.title.trim(),
    status: 'draft',
    total_cents: montoValido(body.total_cents, 'total_cents'),
    currency: body.currency ?? 'ARS',
    body: body.body ?? null,
    valid_until: body.valid_until ?? null,
  });

  return c.json({ propuesta: row }, 201);
});

/** PATCH /api/finanzas/propuestas/:id */
finanzas.patch('/propuestas/:id', requireRole('owner', 'admin'), async (c) => {
  const db = c.env.DB;
  const body = await c.req.json().catch(() => ({}));
  assertEnum(body.status, ESTADOS_PROPUESTA, 'status');

  const data = pick(body, ['title', 'body', 'valid_until', 'status', 'project_id', 'currency']);
  if (body.total_cents !== undefined) data.total_cents = montoValido(body.total_cents, 'total_cents');
  if (Object.keys(data).length === 0) throw badRequest('No hay campos para actualizar');

  const row = await update(db, c.get('scope'), 'proposals', c.req.param('id'), data);
  return c.json({ propuesta: row });
});

/** POST /api/finanzas/propuestas/:id/enviar — la publica al portal. */
finanzas.post('/propuestas/:id/enviar', requireRole('owner', 'admin'), async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const propuesta = await scopedGetOrFail(db, scope, 'proposals', c.req.param('id'));

  if (propuesta.status !== 'draft') throw badRequest('Esta propuesta ya fue enviada');
  if (!propuesta.total_cents) throw badRequest('Cargá el monto antes de enviarla');

  await update(db, scope, 'proposals', propuesta.id, { status: 'sent', sent_at: sqlNow() });

  const avisados = await avisarAlCliente(c.env, {
    clientId: propuesta.client_id,
    titulo: `Propuesta ${propuesta.number}: ${propuesta.title}`,
    cuerpo: `Te enviamos la propuesta por ${formatear(propuesta.total_cents, propuesta.currency)}.`,
    entityType: 'proposal',
    entityId: propuesta.id,
  });

  await audit(db, { user: c.get('user'), ip: c.get('ip') }, 'propuesta.enviada', {
    type: 'proposal', id: propuesta.id, clientId: propuesta.client_id,
    metadata: { number: propuesta.number, total: propuesta.total_cents, avisados },
  });

  return c.json({ ok: true, avisados });
});

// =============================================================
//  Facturas
// =============================================================

/** GET /api/finanzas/facturas */
finanzas.get('/facturas', async (c) => {
  const facturas = await views.facturas(c.env.DB, c.get('scope'), {
    clientId: c.req.query('cliente') ?? null,
    status: c.req.query('estado') ?? null,
  });
  return c.json({ facturas });
});

/** GET /api/finanzas/facturas/:id */
finanzas.get('/facturas/:id', async (c) => {
  const datos = await views.facturaCompleta(c.env.DB, c.get('scope'), c.req.param('id'));
  if (!datos) throw notFound('No se encontró la factura');
  return c.json(datos);
});

/** POST /api/finanzas/facturas */
finanzas.post('/facturas', requireRole('owner', 'admin'), async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const body = await c.req.json().catch(() => ({}));

  if (!body.client_id) throw badRequest('Falta el cliente');
  await scopedGetOrFail(db, scope, 'clients', body.client_id);

  const row = await insert(db, scope, 'invoices', {
    id: uuid(),
    client_id: body.client_id,
    project_id: body.project_id ?? null,
    number: await views.siguienteNumero(db, 'invoices'),
    status: 'draft',
    issue_date: body.issue_date ?? sqlNow().slice(0, 10),
    due_date: body.due_date ?? null,
    currency: body.currency ?? 'ARS',
  });

  // Líneas opcionales al crear.
  if (Array.isArray(body.items)) {
    for (const [i, item] of body.items.entries()) {
      await agregarLinea(db, scope, row.id, item, i);
    }
    Object.assign(row, await views.recalcularFactura(db, row.id, tasa(body)));
  }

  return c.json({ factura: row }, 201);
});

/** POST /api/finanzas/facturas/:id/items */
finanzas.post('/facturas/:id/items', requireRole('owner', 'admin'), async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const factura = await scopedGetOrFail(db, scope, 'invoices', c.req.param('id'));
  if (factura.status === 'paid') throw badRequest('No se puede modificar una factura ya cobrada');

  const body = await c.req.json().catch(() => ({}));
  await agregarLinea(db, scope, factura.id, body);
  const totales = await views.recalcularFactura(db, factura.id, tasa(body));

  return c.json({ totales }, 201);
});

/** PATCH /api/finanzas/facturas/:id */
finanzas.patch('/facturas/:id', requireRole('owner', 'admin'), async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));

  assertEnum(body.status, ESTADOS_FACTURA, 'status');
  const previa = await scopedGetOrFail(db, scope, 'invoices', id);

  const data = pick(body, ['status', 'issue_date', 'due_date', 'currency', 'project_id', 'pdf_r2_key']);

  // Marcar como cobrada sella la fecha.
  if (data.status === 'paid' && previa.status !== 'paid') data.paid_at = sqlNow();
  if (data.status && data.status !== 'paid' && previa.status === 'paid') data.paid_at = null;

  if (Object.keys(data).length === 0) throw badRequest('No hay campos para actualizar');

  const row = await update(db, scope, 'invoices', id, data);

  if (data.status === 'paid') {
    await audit(db, { user: c.get('user'), ip: c.get('ip') }, 'factura.cobrada', {
      type: 'invoice', id, clientId: row.client_id,
      metadata: { number: row.number, total: row.total_cents },
    });
    emitirEnSegundoPlano(c, 'factura.cobrada', {
      client_id: row.client_id,
      numero: row.number,
      total_cents: row.total_cents,
      moneda: row.currency,
    });
  }

  return c.json({ factura: row });
});

/** POST /api/finanzas/facturas/:id/enviar */
finanzas.post('/facturas/:id/enviar', requireRole('owner', 'admin'), async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const factura = await scopedGetOrFail(db, scope, 'invoices', c.req.param('id'));

  if (factura.status !== 'draft') throw badRequest('Esta factura ya fue enviada');
  if (!factura.total_cents) throw badRequest('La factura no tiene líneas cargadas');

  await update(db, scope, 'invoices', factura.id, { status: 'sent' });

  const avisados = await avisarAlCliente(c.env, {
    clientId: factura.client_id,
    titulo: `Factura ${factura.number}`,
    cuerpo: `Te enviamos la factura por ${formatear(factura.total_cents, factura.currency)}${
      factura.due_date ? `, con vencimiento el ${factura.due_date}` : ''}.`,
    entityType: 'invoice',
    entityId: factura.id,
  });

  return c.json({ ok: true, avisados });
});

// =============================================================
//  Horas
// =============================================================

/** GET /api/finanzas/horas?cliente=&desde=&hasta=&mias=1 */
finanzas.get('/horas', async (c) => {
  const scope = c.get('scope');
  const filas = await views.horas(c.env.DB, scope, {
    clientId: c.req.query('cliente') ?? null,
    projectId: c.req.query('proyecto') ?? null,
    userId: c.req.query('mias') === '1' ? scope.userId : (c.req.query('persona') ?? null),
    desde: c.req.query('desde') ?? null,
    hasta: c.req.query('hasta') ?? null,
  });

  const minutos = filas.reduce((s, f) => s + f.minutes, 0);
  return c.json({
    horas: filas,
    total_horas: Math.round((minutos / 60) * 10) / 10,
    total_facturables: Math.round(
      (filas.filter((f) => f.is_billable).reduce((s, f) => s + f.minutes, 0) / 60) * 10
    ) / 10,
  });
});

/** POST /api/finanzas/horas */
finanzas.post('/horas', requireRole('owner', 'admin', 'member', 'freelancer'), async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const body = await c.req.json().catch(() => ({}));

  if (!body.client_id) throw badRequest('Falta el cliente');
  await scopedGetOrFail(db, scope, 'clients', body.client_id);
  if (body.project_id) await scopedGetOrFail(db, scope, 'projects', body.project_id);

  // Acepta minutos directos o un decimal de horas ("1.5").
  let minutos = body.minutes != null ? Number(body.minutes) : Math.round(Number(body.horas ?? 0) * 60);
  if (!Number.isFinite(minutos) || minutos <= 0) throw badRequest('Cargá cuánto tiempo dedicaste');
  if (minutos > 24 * 60) throw badRequest('Más de 24 horas en un día no es posible');

  const row = await insert(db, scope, 'time_entries', {
    id: uuid(),
    // Cada uno carga sus propias horas: no se pueden imputar a otro.
    user_id: scope.userId,
    client_id: body.client_id,
    project_id: body.project_id ?? null,
    task_id: body.task_id ?? null,
    minutes: Math.round(minutos),
    description: body.description ?? null,
    entry_date: body.entry_date ?? sqlNow().slice(0, 10),
    is_billable: body.is_billable === false ? 0 : 1,
  });

  return c.json({ entrada: row }, 201);
});

/** DELETE /api/finanzas/horas/:id — solo las propias, salvo el owner. */
finanzas.delete('/horas/:id', requireRole('owner', 'admin', 'member', 'freelancer'), async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const entrada = await scopedGetOrFail(db, scope, 'time_entries', c.req.param('id'));

  if (entrada.user_id !== scope.userId && scope.role !== 'owner') {
    throw forbidden('Solo podés borrar tus propias horas');
  }

  const { hardDelete } = await import('../db/query.js');
  await hardDelete(db, scope, 'time_entries', entrada.id, ['owner', 'admin', 'member', 'freelancer']);
  return c.json({ ok: true });
});

// =============================================================
//  Retainers
// =============================================================

/** GET /api/finanzas/retainers */
finanzas.get('/retainers', async (c) => {
  const retainers = await views.consumoDeRetainers(c.env.DB, c.get('scope'));
  return c.json({ retainers });
});

/** POST /api/finanzas/retainers */
finanzas.post('/retainers', requireRole('owner', 'admin'), async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const body = await c.req.json().catch(() => ({}));

  if (!body.client_id) throw badRequest('Falta el cliente');
  if (!body.name?.trim()) throw badRequest('Ponele un nombre al abono');
  await scopedGetOrFail(db, scope, 'clients', body.client_id);

  const row = await insert(db, scope, 'retainers', {
    id: uuid(),
    client_id: body.client_id,
    name: body.name.trim(),
    monthly_hours: body.monthly_hours != null ? Number(body.monthly_hours) : null,
    monthly_amount_cents: montoValido(body.monthly_amount_cents, 'monthly_amount_cents', true),
    currency: body.currency ?? 'ARS',
    billing_day: Number(body.billing_day ?? 1),
    started_at: body.started_at ?? sqlNow().slice(0, 10),
  });

  return c.json({ retainer: row }, 201);
});

/** PATCH /api/finanzas/retainers/:id */
finanzas.patch('/retainers/:id', requireRole('owner', 'admin'), async (c) => {
  const db = c.env.DB;
  const body = await c.req.json().catch(() => ({}));
  const data = pick(body, ['name', 'monthly_hours', 'billing_day', 'ended_at']);
  if (body.monthly_amount_cents !== undefined) {
    data.monthly_amount_cents = montoValido(body.monthly_amount_cents, 'monthly_amount_cents', true);
  }
  if (body.is_active !== undefined) data.is_active = body.is_active ? 1 : 0;
  if (Object.keys(data).length === 0) throw badRequest('No hay campos para actualizar');

  const row = await update(db, c.get('scope'), 'retainers', c.req.param('id'), data);
  return c.json({ retainer: row });
});

// ---- helpers ----

async function agregarLinea(db, scope, invoiceId, item, posicion = 0) {
  if (!item?.description?.trim()) throw badRequest('Cada línea necesita una descripción');

  const cantidad = Number(item.quantity ?? 1);
  if (!Number.isFinite(cantidad) || cantidad <= 0) throw badRequest('Cantidad inválida');

  return insert(db, scope, 'invoice_items', {
    id: uuid(),
    invoice_id: invoiceId,
    description: item.description.trim(),
    quantity: cantidad,
    unit_price_cents: montoValido(item.unit_price_cents, 'unit_price_cents', true),
    position: Number(item.position ?? posicion),
  });
}

/**
 * Valida un monto en centavos. Rechaza decimales: si alguien manda 1500.5
 * centavos, en algún lado hay una cuenta mal hecha y prefiero que explote
 * acá antes que arrastrar el error hasta una factura.
 */
function montoValido(valor, campo, obligatorio = false) {
  if (valor === undefined || valor === null || valor === '') {
    if (obligatorio) throw badRequest(`Falta ${campo}`);
    return 0;
  }
  const n = Number(valor);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 0) {
    throw badRequest(`${campo} debe ser un entero de centavos (ej: 150000 = $1.500)`);
  }
  return n;
}

const tasa = (body) => {
  const t = Number(body?.tasa_impuesto ?? 0);
  return Number.isFinite(t) && t >= 0 && t < 1 ? t : 0;
};

const formatear = (centavos, moneda = 'ARS') =>
  new Intl.NumberFormat('es-AR', { style: 'currency', currency: moneda })
    .format((centavos ?? 0) / 100);

export default finanzas;
