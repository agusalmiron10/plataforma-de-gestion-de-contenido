// =============================================================
//  PORTAL DEL CLIENTE
// =============================================================
//  El cliente entra con magic link y ve SOLO lo suyo, y solo lo
//  que el equipo marcó como visible. No hay una sola consulta acá
//  que no pase por el scope.
//
//  El equipo interno también puede usar estas rutas pasando
//  ?cliente=ID, para previsualizar exactamente lo que ve el cliente.
// =============================================================

import { Hono } from 'hono';
import {
  scopedSelect, scopedGetOrFail, insert, audit, views,
  registrarDecision, aplicarDecisionEnEntidad,
} from '../db/query.js';
import { avisarAlEquipo } from '../lib/avisos.js';
import { emitirEnSegundoPlano } from '../lib/eventos.js';
import { badRequest, forbidden, assertEnum, notFound } from '../lib/util.js';

const portal = new Hono();

/**
 * Resuelve de qué cliente estamos hablando.
 * - Usuario del portal: siempre el suyo, sin importar lo que mande.
 * - Equipo interno: el que pida por query, para previsualizar.
 */
function clienteDelContexto(c) {
  const scope = c.get('scope');
  if (scope.role === 'client') return scope.clientId;

  const pedido = c.req.query('cliente');
  if (!pedido) throw badRequest('Falta ?cliente=ID para previsualizar el portal');
  return pedido;
}

/** GET /api/portal/inicio */
portal.get('/inicio', async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const clientId = clienteDelContexto(c);

  const cliente = await scopedGetOrFail(db, scope, 'clients', clientId);
  const resumen = await views.resumenPortal(db, scope, clientId);

  return c.json({
    cliente: {
      id: cliente.id,
      name: cliente.name,
      logo_r2_key: cliente.logo_r2_key,
      color_primary: cliente.color_primary,
      color_secondary: cliente.color_secondary,
    },
    ...resumen,
  });
});

/** GET /api/portal/contenido?mes=2026-08 */
portal.get('/contenido', async (c) => {
  const clientId = clienteDelContexto(c);
  const mes = c.req.query('mes');

  let desde = null, hasta = null;
  if (mes) {
    if (!/^\d{4}-\d{2}$/.test(mes)) throw badRequest('El mes debe tener formato AAAA-MM');
    desde = `${mes}-01 00:00:00`;
    hasta = `${mes}-31 23:59:59`;
  }

  const piezas = await views.contenido(c.env.DB, c.get('scope'), { clientId, desde, hasta });
  return c.json({ piezas });
});

/** GET /api/portal/contenido/:id */
portal.get('/contenido/:id', async (c) => {
  const datos = await views.piezaCompleta(c.env.DB, c.get('scope'), c.req.param('id'));
  if (!datos) throw notFound('No se encontró la pieza');

  const comentarios = await views.comentarios(c.env.DB, c.get('scope'), 'content_item', [datos.pieza.id]);
  const decisiones = await views.decisionesDe(c.env.DB, c.get('scope'), 'content_item', datos.pieza.id);

  return c.json({ ...datos, comentarios, decisiones });
});

/** GET /api/portal/entregables */
portal.get('/entregables', async (c) => {
  const clientId = clienteDelContexto(c);
  const filas = await views.entregables(c.env.DB, c.get('scope'), { clientId });
  return c.json({ entregables: filas });
});

/** GET /api/portal/entregables/:id */
portal.get('/entregables/:id', async (c) => {
  const datos = await views.entregableCompleto(c.env.DB, c.get('scope'), c.req.param('id'));
  if (!datos) throw notFound('No se encontró el entregable');
  return c.json(datos);
});

/** GET /api/portal/archivos — solo lo publicado. */
portal.get('/archivos', async (c) => {
  const clientId = clienteDelContexto(c);
  const archivos = await views.biblioteca(c.env.DB, c.get('scope'), { clientId });
  return c.json({ archivos });
});

/**
 * POST /api/portal/decidir
 * { entity_type, entity_id, decision: 'approved'|'changes_requested', comment }
 *
 * El corazón de la Fase 3. Deja un registro inmutable en `approvals`
 * con quién decidió, qué, cuándo y desde qué IP.
 */
portal.post('/decidir', async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const user = c.get('user');
  const body = await c.req.json().catch(() => ({}));

  const { entity_type: tipo, entity_id: id, decision, comment } = body;
  assertEnum(tipo, ['content_item', 'deliverable', 'proposal'], 'entity_type');
  assertEnum(decision, ['approved', 'changes_requested'], 'decision');
  if (!tipo || !id || !decision) throw badRequest('Faltan datos de la decisión');

  // En una propuesta, "pedir cambios" es rechazarla o pedir renegociar:
  // en cualquier caso queremos saber por qué.
  if (decision === 'changes_requested' && !comment?.trim()) {
    throw badRequest(tipo === 'proposal'
      ? 'Contanos qué habría que ajustar de la propuesta'
      : 'Contanos qué querés cambiar para que podamos trabajarlo');
  }

  const TABLAS = { content_item: 'content_items', deliverable: 'deliverables', proposal: 'proposals' };
  const tabla = TABLAS[tipo];
  // scopedGetOrFail es la barrera: si la entidad no es de este cliente,
  // o no está publicada al portal, acá se corta con 404.
  const entidad = await scopedGetOrFail(db, scope, tabla, id);

  // Solo se decide sobre lo que efectivamente se envió a aprobación.
  const enRevision =
    tipo === 'content_item' ? entidad.approval_status === 'pending'
    : tipo === 'proposal'   ? entidad.status === 'sent'
    : entidad.status === 'in_review';
  if (!enRevision) throw badRequest('Este ítem no está esperando una decisión');

  const TIPO_REGISTRO = {
    content_item: 'content_item',
    deliverable: 'deliverable_version',
    proposal: 'proposal',
  };

  const registro = await registrarDecision(db, {
    clientId: entidad.client_id,
    entityType: TIPO_REGISTRO[tipo],
    entityId: id,
    decision,
    decidedBy: scope.userId,
    comment: comment?.trim() || null,
    ip: c.get('ip'),
  });

  // Refleja la decisión en la entidad. El cliente no tiene permiso de
  // escritura sobre estas tablas: el cambio lo aplica el sistema.
  if (tipo === 'content_item') {
    await aplicarDecisionEnEntidad(db, 'content_items', id, {
      approval_status: decision === 'approved' ? 'approved' : 'changes_requested',
      status: decision === 'approved' ? 'ready' : entidad.status,
    });
  } else if (tipo === 'proposal') {
    await aplicarDecisionEnEntidad(db, 'proposals', id, {
      status: decision === 'approved' ? 'accepted' : 'rejected',
      decided_at: new Date().toISOString().replace('T', ' ').slice(0, 19),
    });
  } else {
    await aplicarDecisionEnEntidad(db, 'deliverables', id, {
      status: decision === 'approved' ? 'approved' : 'changes_requested',
    });
  }

  // Anuncia lo que pasó. Qué se hace con eso lo decide n8n.
  const EVENTO = {
    content_item: decision === 'approved' ? 'contenido.aprobado' : 'contenido.cambios_pedidos',
    deliverable: decision === 'approved' ? 'entregable.aprobado' : 'contenido.cambios_pedidos',
    proposal: decision === 'approved' ? 'propuesta.aceptada' : 'propuesta.rechazada',
  };
  emitirEnSegundoPlano(c, EVENTO[tipo], {
    client_id: entidad.client_id,
    entidad_tipo: tipo,
    entidad_id: id,
    titulo: entidad.title,
    decidido_por: user.name,
    comentario: comment?.trim() || null,
  });

  const verbo = decision === 'approved' ? 'aprobó' : 'pidió cambios en';
  await avisarAlEquipo(c.env, {
    clientId: entidad.client_id,
    titulo: `${user.name} ${verbo} "${entidad.title}"`,
    cuerpo: comment?.trim()
      ? `Comentario: "${escapar(comment.trim())}"`
      : 'Sin comentarios adicionales.',
    entityType: tipo,
    entityId: id,
    url: tipo === 'content_item' ? '/app#/contenido' : '/app#/entregables',
  });

  await audit(db, { user, ip: c.get('ip') },
    decision === 'approved' ? 'portal.aprobado' : 'portal.cambios_pedidos',
    { type: tipo, id, clientId: entidad.client_id, metadata: { comment: comment ?? null } });

  return c.json({ ok: true, decision: registro });
});

/**
 * POST /api/portal/comentarios
 * Comentario del cliente, opcionalmente anclado a un punto de la imagen.
 */
portal.post('/comentarios', async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const body = await c.req.json().catch(() => ({}));

  assertEnum(body.entity_type,
    ['content_item', 'deliverable_version', 'project', 'asset'], 'entity_type');
  if (!body.entity_id) throw badRequest('Falta la entidad comentada');
  if (!body.body?.trim()) throw badRequest('El comentario está vacío');

  const clientId = clienteDelContexto(c);

  // Coordenadas relativas 0..1: sirven en cualquier tamaño de pantalla.
  const x = body.anchor_x != null ? Math.min(1, Math.max(0, Number(body.anchor_x))) : null;
  const y = body.anchor_y != null ? Math.min(1, Math.max(0, Number(body.anchor_y))) : null;

  // `comments` es la única tabla donde un usuario del portal puede escribir
  // (ver ESCRIBIBLES_POR_CLIENTE en db/query.js).
  const fila = await insert(db, scope, 'comments', {
    client_id: clientId,
    entity_type: body.entity_type,
    entity_id: body.entity_id,
    user_id: scope.userId,
    body: body.body.trim().slice(0, 4000),
    anchor_x: x,
    anchor_y: y,
    // Un usuario del portal JAMÁS puede crear un comentario interno.
    is_internal: scope.role === 'client' ? 0 : (body.is_internal ? 1 : 0),
  });

  if (scope.role === 'client') {
    await avisarAlEquipo(c.env, {
      clientId,
      titulo: `Nuevo comentario de ${c.get('user').name}`,
      cuerpo: escapar(body.body.trim().slice(0, 200)),
      entityType: body.entity_type,
      entityId: body.entity_id,
    });
  }

  return c.json({ comentario: fila }, 201);
});

/**
 * GET /api/portal/web
 * Estado del sitio y changelog de deploys. Que el cliente vea que
 * trabajás, sin que tengas que escribirle un mail contándolo.
 */
portal.get('/web', async (c) => {
  const clientId = clienteDelContexto(c);
  const sitios = await views.estadoDeSitios(c.env.DB, c.get('scope'), { clientId });
  const changelog = await views.changelogDeCliente(c.env.DB, c.get('scope'), clientId);

  // El cliente ve si su sitio anda y cuán disponible estuvo,
  // no el registrar, el repo ni la URL de staging.
  return c.json({
    sitios: sitios.map((s) => ({
      id: s.id,
      domain: s.domain,
      production_url: s.production_url,
      esta_arriba: s.last_status_code === null ? null : s.last_status_code < 400,
      uptime_30d: s.uptime_30d,
      ms_promedio: s.ms_promedio ? Math.round(s.ms_promedio) : null,
      last_check_at: s.last_check_at,
    })),
    changelog,
  });
});

/**
 * GET /api/portal/resultados
 * El cliente ve cómo rindió su contenido. Solo números de sus piezas
 * publicadas — nada de comparaciones con otros clientes.
 */
portal.get('/resultados', async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const clientId = clienteDelContexto(c);

  const [piezas, formatos, evolucion] = await Promise.all([
    views.rendimientoPorPieza(db, scope, { clientId, limite: 20 }),
    views.rendimientoPorFormato(db, scope, { clientId }),
    views.evolucionMensual(db, scope, { clientId, meses: 6 }),
  ]);

  const conDatos = piezas.filter((p) => p.tiene_metricas);
  const reach = conDatos.reduce((s, p) => s + (p.reach ?? 0), 0);
  const interacciones = conDatos.reduce((s, p) => s + p.interacciones, 0);

  return c.json({
    resumen: {
      publicadas: piezas.length,
      alcance_total: conDatos.length ? reach : null,
      interacciones_totales: conDatos.length ? interacciones : null,
      engagement_promedio: reach > 0 ? Math.round((interacciones / reach) * 1000) / 10 : null,
    },
    formatos,
    evolucion,
    mejores: [...conDatos]
      .filter((p) => p.engagement_pct !== null)
      .sort((a, b) => b.engagement_pct - a.engagement_pct)
      .slice(0, 5)
      .map((p) => ({
        id: p.id, title: p.title, format: p.format,
        published_at: p.published_at, published_url: p.published_url,
        reach: p.reach, interacciones: p.interacciones, engagement_pct: p.engagement_pct,
      })),
  });
});

/** GET /api/portal/notificaciones */
portal.get('/notificaciones', async (c) => {
  const filas = await views.notificaciones(c.env.DB, c.get('scope').userId);
  return c.json({ notificaciones: filas });
});

/** POST /api/portal/notificaciones/leer */
portal.post('/notificaciones/leer', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  await views.marcarLeidas(c.env.DB, c.get('scope').userId, body.id ?? null);
  return c.json({ ok: true });
});

/**
 * GET /api/portal/facturas
 * Los borradores nunca salen: hasta que no la enviás, no existe para el cliente.
 */
portal.get('/facturas', async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const clientId = clienteDelContexto(c);

  const facturas = await scopedSelect(db, scope, 'invoices', {
    where: 'client_id = ? AND status != ?',
    params: [clientId, 'draft'],
    orderBy: 'issue_date DESC',
  });

  const propuestas = await scopedSelect(db, scope, 'proposals', {
    where: 'client_id = ? AND status != ?',
    params: [clientId, 'draft'],
    orderBy: 'created_at DESC',
  });

  return c.json({ facturas, propuestas });
});

/** GET /api/portal/facturas/:id — con el detalle de las líneas. */
portal.get('/facturas/:id', async (c) => {
  const datos = await views.facturaCompleta(c.env.DB, c.get('scope'), c.req.param('id'));
  if (!datos || datos.factura.status === 'draft') throw notFound('No se encontró la factura');
  return c.json(datos);
});

const escapar = (s) =>
  String(s).replace(/[&<>"]/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[m]));

export default portal;
