// =============================================================
//  CAPA DE DATOS — EL ÚNICO ARCHIVO QUE HABLA CON D1
// =============================================================
//
//  REGLA DE ORO: ningún otro archivo del proyecto puede llamar a
//  `db.prepare(...)`. Todas las lecturas y escrituras pasan por acá,
//  y acá se aplica el filtro de tenant automáticamente.
//
//  Por qué: si cada endpoint filtra por su cuenta, tarde o temprano
//  uno se olvida y un cliente termina viendo datos de otro. Ese es el
//  peor bug posible en una app multi-tenant. Con un solo punto de
//  entrada, es imposible olvidarse.
//
//  El script `npm run check` falla el build si alguien rompe la regla.
// =============================================================

import { sqlNow, uuid, HttpError, forbidden, notFound } from '../lib/util.js';

/**
 * Metadata de tablas: qué columnas de aislamiento tiene cada una.
 * Si agregás una tabla nueva, registrala acá o scopedSelect la rechaza.
 * Es a propósito: una tabla sin declarar es una tabla sin filtro.
 */
export const TABLES = {
  clients:        { client: 'id',        visible: null,               project: null },
  client_contacts:{ client: 'client_id', visible: null,               project: null },
  users:          { client: 'client_id', visible: null,               project: null },
  projects:       { client: 'client_id', visible: 'visible_to_client', project: 'id' },
  project_members:{ client: null,        visible: null,               project: 'project_id' },
  tasks:          { client: 'client_id', visible: 'visible_to_client', project: 'project_id' },
  notes:          { client: 'client_id', visible: null,               project: 'project_id' },
  content_items:  { client: 'client_id', visible: 'visible_to_client', project: 'project_id' },
  content_metrics:{ client: 'client_id', visible: null,               project: null },
  automations:    { client: 'client_id', visible: null,               project: null },
  social_accounts:{ client: 'client_id', visible: null,               project: null },
  assets:         { client: 'client_id', visible: 'visible_to_client', project: 'project_id' },
  deliverables:   { client: 'client_id', visible: 'visible_to_client', project: 'project_id' },
  // No tiene client_id: un usuario del portal la ve solo a través de
  // views.entregableCompleto, que hace el JOIN con deliverables y aplica scope ahí.
  deliverable_versions: { client: null,  visible: null,               project: null },
  comments:       { client: 'client_id', visible: null,               project: null },
  web_properties: { client: 'client_id', visible: null,               project: 'project_id' },
  deploys:        { client: 'client_id', visible: 'visible_to_client', project: null },
  // Sin client_id: el portal la ve solo vía views.estadoDeSitios.
  uptime_checks:  { client: null,        visible: null,               project: null },
  approvals:      { client: 'client_id', visible: null,               project: null },
  credentials:    { client: 'client_id', visible: null,               project: null },
  invoices:       { client: 'client_id', visible: null,               project: null },
  proposals:      { client: 'client_id', visible: null,               project: null },
  retainers:      { client: 'client_id', visible: null,               project: null },
  time_entries:   { client: 'client_id', visible: null,               project: 'project_id' },
  // Sin client_id: se accede siempre a través de la factura.
  invoice_items:  { client: null,        visible: null,               project: null },
  notifications:  { client: null,        visible: null,               project: null },
  audit_log:      { client: 'client_id', visible: null,               project: null },
};

/** Las notas internas nunca se muestran a un usuario cliente. */
const INTERNAL_FLAG_TABLES = new Set(['notes', 'comments']);

/**
 * Construye el fragmento WHERE del aislamiento multi-tenant.
 * Devuelve { sql, params } listo para concatenar.
 */
export function scopeClause(scope, table) {
  const meta = TABLES[table];
  if (!meta) throw new Error(`Tabla "${table}" no registrada en TABLES. Registrala antes de consultarla.`);

  const clauses = [];
  const params = [];

  // 1. Aislamiento por cliente. Solo aplica a usuarios del portal.
  if (scope.clientId) {
    if (!meta.client) {
      // La tabla no tiene columna de cliente: un usuario cliente no la puede leer.
      return { sql: '1 = 0', params: [] };
    }
    clauses.push(`${table}.${meta.client} = ?`);
    params.push(scope.clientId);
  }

  // 2. Solo lo que el equipo marcó como publicado.
  if (scope.onlyVisible && meta.visible) {
    clauses.push(`${table}.${meta.visible} = 1`);
  }

  // 3. Contenido marcado como interno nunca sale al portal.
  if (scope.onlyVisible && INTERNAL_FLAG_TABLES.has(table)) {
    clauses.push(`${table}.is_internal = 0`);
  }

  // 4. Freelancers: solo los proyectos donde están asignados.
  if (scope.projectIds && meta.project) {
    if (scope.projectIds.length === 0) return { sql: '1 = 0', params: [] };
    clauses.push(`${table}.${meta.project} IN (${scope.projectIds.map(() => '?').join(',')})`);
    params.push(...scope.projectIds);
  }

  return { sql: clauses.length ? clauses.join(' AND ') : '1 = 1', params };
}

/** SELECT con aislamiento aplicado. */
export async function scopedSelect(db, scope, table, opts = {}) {
  const { where = null, params = [], orderBy = null, limit = 200, offset = 0, columns = '*' } = opts;
  const scoped = scopeClause(scope, table);

  const conditions = [scoped.sql];
  const allParams = [...scoped.params];
  if (where) {
    conditions.push(`(${where})`);
    allParams.push(...params);
  }

  const sql =
    `SELECT ${columns} FROM ${table} WHERE ${conditions.join(' AND ')}` +
    (orderBy ? ` ORDER BY ${orderBy}` : '') +
    ` LIMIT ? OFFSET ?`;

  const res = await db.prepare(sql).bind(...allParams, limit, offset).all();
  return res.results ?? [];
}

/** SELECT de una fila por id. Devuelve null si no existe O si el scope no la alcanza. */
export async function scopedGet(db, scope, table, id) {
  const rows = await scopedSelect(db, scope, table, {
    where: `${table}.id = ?`,
    params: [id],
    limit: 1,
  });
  return rows[0] ?? null;
}

/** Igual que scopedGet pero tira 404 en vez de devolver null. */
export async function scopedGetOrFail(db, scope, table, id) {
  const row = await scopedGet(db, scope, table, id);
  if (!row) throw notFound(`No se encontró el registro en ${table}`);
  return row;
}

/** COUNT con aislamiento aplicado. */
export async function scopedCount(db, scope, table, opts = {}) {
  const { where = null, params = [] } = opts;
  const scoped = scopeClause(scope, table);
  const conditions = [scoped.sql];
  const allParams = [...scoped.params];
  if (where) {
    conditions.push(`(${where})`);
    allParams.push(...params);
  }
  const row = await db
    .prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${conditions.join(' AND ')}`)
    .bind(...allParams)
    .first();
  return row?.n ?? 0;
}

/**
 * Consulta libre para vistas y agregaciones que scopedSelect no cubre.
 * Exige pasar el scope y aplica el filtro de cliente sobre la columna indicada.
 * Solo para lecturas internas — nunca expongas esto directo a un endpoint del portal.
 */
export async function scopedRaw(db, scope, sql, params = [], clientColumn = 'client_id') {
  if (scope.clientId) {
    sql = `SELECT * FROM (${sql}) AS sub WHERE sub.${clientColumn} = ?`;
    params = [...params, scope.clientId];
  }
  const res = await db.prepare(sql).bind(...params).all();
  return res.results ?? [];
}

// -------------------------------------------------------------
//  Escrituras
// -------------------------------------------------------------

/**
 * Único lugar donde un usuario del portal puede escribir.
 * Todo lo demás lo tiene prohibido; los cambios de estado que produce
 * su decisión los aplica `aplicarDecisionEnEntidad`, no él.
 */
const ESCRIBIBLES_POR_CLIENTE = new Set(['comments']);

function assertCanWrite(scope, table, data) {
  if (scope.role === 'client' && !ESCRIBIBLES_POR_CLIENTE.has(table)) {
    throw forbidden('Los usuarios del portal no pueden modificar este recurso');
  }
  if (scope.projectIds && TABLES[table]?.project && data.project_id) {
    if (!scope.projectIds.includes(data.project_id)) {
      throw forbidden('No estás asignado a ese proyecto');
    }
  }
}

export async function insert(db, scope, table, data) {
  assertCanWrite(scope, table, data);
  const row = { id: data.id ?? uuid(), ...data };
  const keys = Object.keys(row);
  const sql = `INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`;
  try {
    await db.prepare(sql).bind(...keys.map((k) => row[k])).run();
  } catch (e) {
    throw translateDbError(e);
  }
  return row;
}

export async function update(db, scope, table, id, data) {
  assertCanWrite(scope, table, data);
  // Verifica que la fila esté dentro del scope ANTES de tocarla.
  await scopedGetOrFail(db, scope, table, id);

  const keys = Object.keys(data).filter((k) => k !== 'id' && k !== 'client_id');
  if (keys.length === 0) return scopedGet(db, scope, table, id);

  const sql = `UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`;
  try {
    await db.prepare(sql).bind(...keys.map((k) => data[k]), id).run();
  } catch (e) {
    throw translateDbError(e);
  }
  return scopedGet(db, scope, table, id);
}

/** Borrado lógico. Preferido sobre DELETE en casi todos los casos. */
export async function archive(db, scope, table, id, column = 'archived_at') {
  await scopedGetOrFail(db, scope, table, id);
  await db.prepare(`UPDATE ${table} SET ${column} = ? WHERE id = ?`).bind(sqlNow(), id).run();
  return { ok: true };
}

/**
 * Borrado físico. Por defecto solo el owner; cada ruta puede ampliar la lista
 * si para esa tabla tiene sentido (ej: notas y tareas también las borra un admin).
 */
export async function hardDelete(db, scope, table, id, allowedRoles = ['owner']) {
  if (!allowedRoles.includes(scope.role)) {
    throw forbidden(`Borrar definitivamente requiere rol: ${allowedRoles.join(' o ')}`);
  }
  await scopedGetOrFail(db, scope, table, id);
  await db.prepare(`DELETE FROM ${table} WHERE id = ?`).bind(id).run();
  return { ok: true };
}

// -------------------------------------------------------------
//  Auditoría
// -------------------------------------------------------------

/** Append-only. Nunca se hace UPDATE ni DELETE sobre audit_log. */
export async function audit(db, { user, ip }, action, entity = {}) {
  await db
    .prepare(
      `INSERT INTO audit_log (id, actor_user_id, actor_email, action, entity_type, entity_id, client_id, ip, metadata)
       VALUES (?,?,?,?,?,?,?,?,?)`
    )
    .bind(
      uuid(),
      user?.id ?? null,
      user?.email ?? 'sistema',
      action,
      entity.type ?? null,
      entity.id ?? null,
      entity.clientId ?? null,
      ip ?? null,
      entity.metadata ? JSON.stringify(entity.metadata) : null
    )
    .run();
}

// -------------------------------------------------------------
//  Consultas con JOIN — también con scope aplicado
// -------------------------------------------------------------
// scopedSelect no hace JOINs. Estas consultas viven acá, dentro del
// mismo archivo auditable, y aplican scopeClause igual que el resto.

export const views = {
  /** Proyectos con el nombre del cliente y contadores de tareas. */
  async projectsWithClient(db, scope, { clientId = null, status = null } = {}) {
    const scoped = scopeClause(scope, 'projects');
    const where = [scoped.sql, 'projects.archived_at IS NULL'];
    const params = [...scoped.params];
    if (clientId) { where.push('projects.client_id = ?'); params.push(clientId); }
    if (status)   { where.push('projects.status = ?');    params.push(status); }

    const res = await db.prepare(
      `SELECT projects.*, clients.name AS client_name, clients.slug AS client_slug,
              (SELECT COUNT(*) FROM tasks t WHERE t.project_id = projects.id) AS tareas_total,
              (SELECT COUNT(*) FROM tasks t WHERE t.project_id = projects.id AND t.status = 'done') AS tareas_hechas
       FROM projects JOIN clients ON clients.id = projects.client_id
       WHERE ${where.join(' AND ')}
       ORDER BY projects.due_date IS NULL, projects.due_date ASC, projects.created_at DESC
       LIMIT 300`
    ).bind(...params).all();
    return res.results ?? [];
  },

  /** Tareas con contexto de proyecto, cliente y responsable. */
  async tasksWithContext(db, scope, { clientId = null, projectId = null, assignee = null, status = null } = {}) {
    const scoped = scopeClause(scope, 'tasks');
    const where = [scoped.sql];
    const params = [...scoped.params];
    if (clientId)  { where.push('tasks.client_id = ?');        params.push(clientId); }
    if (projectId) { where.push('tasks.project_id = ?');       params.push(projectId); }
    if (assignee)  { where.push('tasks.assignee_user_id = ?'); params.push(assignee); }
    if (status)    { where.push('tasks.status = ?');           params.push(status); }

    const res = await db.prepare(
      `SELECT tasks.*, clients.name AS client_name, projects.name AS project_name,
              u.name AS assignee_name
       FROM tasks
       JOIN clients ON clients.id = tasks.client_id
       LEFT JOIN projects ON projects.id = tasks.project_id
       LEFT JOIN users u ON u.id = tasks.assignee_user_id
       WHERE ${where.join(' AND ')}
       ORDER BY tasks.status, tasks.position ASC
       LIMIT 500`
    ).bind(...params).all();
    return res.results ?? [];
  },

  /** Búsqueda full-text sobre notas (FTS5), con scope aplicado. */
  async searchNotes(db, scope, q) {
    const scoped = scopeClause(scope, 'notes');
    const res = await db.prepare(
      `SELECT notes.id, notes.title, notes.client_id, notes.updated_at, notes.is_internal,
              clients.name AS client_name,
              snippet(notes_fts, 1, '<mark>', '</mark>', '…', 20) AS extracto
       FROM notes_fts
       JOIN notes ON notes.rowid = notes_fts.rowid
       LEFT JOIN clients ON clients.id = notes.client_id
       WHERE notes_fts MATCH ? AND ${scoped.sql}
       ORDER BY rank
       LIMIT 50`
    ).bind(q, ...scoped.params).all();
    return res.results ?? [];
  },

  /** Números del dashboard, en una sola pasada. */
  async dashboard(db, scope) {
    const cli = scopeClause(scope, 'clients');
    const pro = scopeClause(scope, 'projects');
    const tar = scopeClause(scope, 'tasks');

    const [clientes, proyectos, tareas, vencidas] = await Promise.all([
      db.prepare(`SELECT COUNT(*) n FROM clients WHERE ${cli.sql} AND archived_at IS NULL AND status = 'active'`)
        .bind(...cli.params).first(),
      db.prepare(`SELECT COUNT(*) n FROM projects WHERE ${pro.sql} AND archived_at IS NULL AND status = 'active'`)
        .bind(...pro.params).first(),
      db.prepare(`SELECT COUNT(*) n FROM tasks WHERE ${tar.sql} AND status NOT IN ('done')`)
        .bind(...tar.params).first(),
      db.prepare(`SELECT COUNT(*) n FROM tasks WHERE ${tar.sql} AND status NOT IN ('done') AND due_date IS NOT NULL AND date(due_date) < date('now')`)
        .bind(...tar.params).first(),
    ]);

    return {
      clientes_activos: clientes?.n ?? 0,
      proyectos_activos: proyectos?.n ?? 0,
      tareas_abiertas: tareas?.n ?? 0,
      tareas_vencidas: vencidas?.n ?? 0,
    };
  },

  /** Siguiente posición libre en una columna del kanban. */
  async nextPosition(db, projectId, status) {
    const row = await db
      .prepare('SELECT MAX(position) AS m FROM tasks WHERE project_id IS ? AND status = ?')
      .bind(projectId ?? null, status)
      .first();
    return (row?.m ?? 0) + 1000;
  },

  /** ¿Ya existe ese slug de cliente? (mira también archivados) */
  slugTaken: (db, slug) => db.prepare('SELECT 1 FROM clients WHERE slug = ?').bind(slug).first(),

  // ---------- Fase 2: contenido y assets ----------

  /**
   * Piezas de contenido con cliente, cuenta de red y cantidad de archivos.
   * Sirve para el calendario, el pipeline y el listado.
   */
  async contenido(db, scope, { clientId = null, desde = null, hasta = null, status = null, projectId = null } = {}) {
    const scoped = scopeClause(scope, 'content_items');
    const where = [scoped.sql];
    const params = [...scoped.params];
    if (clientId)  { where.push('content_items.client_id = ?');  params.push(clientId); }
    if (projectId) { where.push('content_items.project_id = ?'); params.push(projectId); }
    if (status)    { where.push('content_items.status = ?');     params.push(status); }
    // Rango del calendario: incluye lo programado y, si no tiene fecha, queda fuera.
    if (desde)     { where.push('content_items.scheduled_at >= ?'); params.push(desde); }
    if (hasta)     { where.push('content_items.scheduled_at <= ?'); params.push(hasta); }

    const res = await db.prepare(
      `SELECT content_items.*,
              clients.name AS client_name,
              clients.color_primary AS client_color,
              sa.network AS network, sa.handle AS handle,
              (SELECT COUNT(*) FROM assets a
                WHERE a.content_item_id = content_items.id AND a.deleted_at IS NULL) AS archivos,
              (SELECT a.id FROM assets a
                WHERE a.content_item_id = content_items.id AND a.deleted_at IS NULL
                ORDER BY a.created_at LIMIT 1) AS preview_asset_id,
              (SELECT COUNT(*) FROM content_items h WHERE h.parent_id = content_items.id) AS derivadas
       FROM content_items
       JOIN clients ON clients.id = content_items.client_id
       LEFT JOIN social_accounts sa ON sa.id = content_items.social_account_id
       WHERE ${where.join(' AND ')}
       ORDER BY content_items.scheduled_at IS NULL, content_items.scheduled_at ASC,
                content_items.created_at DESC
       LIMIT 500`
    ).bind(...params).all();
    return res.results ?? [];
  },

  /** Biblioteca de archivos con contexto de cliente y pieza. */
  async biblioteca(db, scope, { clientId = null, kind = null, contentItemId = null, projectId = null } = {}) {
    const scoped = scopeClause(scope, 'assets');
    const where = [scoped.sql, 'assets.deleted_at IS NULL'];
    const params = [...scoped.params];
    if (clientId)      { where.push('assets.client_id = ?');       params.push(clientId); }
    if (kind)          { where.push('assets.kind = ?');            params.push(kind); }
    if (contentItemId) { where.push('assets.content_item_id = ?'); params.push(contentItemId); }
    if (projectId)     { where.push('assets.project_id = ?');      params.push(projectId); }

    const res = await db.prepare(
      `SELECT assets.*, clients.name AS client_name,
              content_items.title AS content_title,
              projects.name AS project_name
       FROM assets
       JOIN clients ON clients.id = assets.client_id
       LEFT JOIN content_items ON content_items.id = assets.content_item_id
       LEFT JOIN projects ON projects.id = assets.project_id
       WHERE ${where.join(' AND ')}
       ORDER BY assets.created_at DESC
       LIMIT 300`
    ).bind(...params).all();
    return res.results ?? [];
  },

  /** Una pieza con todo su contexto: archivos, derivadas y el padre si lo tiene. */
  async piezaCompleta(db, scope, id) {
    const scoped = scopeClause(scope, 'content_items');
    const pieza = await db.prepare(
      `SELECT content_items.*, clients.name AS client_name,
              sa.network AS network, sa.handle AS handle,
              padre.title AS parent_title
       FROM content_items
       JOIN clients ON clients.id = content_items.client_id
       LEFT JOIN social_accounts sa ON sa.id = content_items.social_account_id
       LEFT JOIN content_items padre ON padre.id = content_items.parent_id
       WHERE content_items.id = ? AND ${scoped.sql}`
    ).bind(id, ...scoped.params).first();
    if (!pieza) return null;

    const archivos = await views.biblioteca(db, scope, { contentItemId: id });
    const derivadas = await db.prepare(
      `SELECT id, title, format, status FROM content_items WHERE parent_id = ? ORDER BY created_at`
    ).bind(id).all();

    return { pieza, archivos, derivadas: derivadas.results ?? [] };
  },

  /** Totales del content hub, por estado. */
  async resumenContenido(db, scope, clientId = null) {
    const scoped = scopeClause(scope, 'content_items');
    const where = [scoped.sql];
    const params = [...scoped.params];
    if (clientId) { where.push('client_id = ?'); params.push(clientId); }

    const res = await db.prepare(
      `SELECT status, COUNT(*) AS n FROM content_items WHERE ${where.join(' AND ')} GROUP BY status`
    ).bind(...params).all();

    const salida = {};
    for (const fila of res.results ?? []) salida[fila.status] = fila.n;
    return salida;
  },

  // ---------- Fase 3: entregables, aprobaciones y portal ----------

  /** Entregables con su versión actual y estado de aprobación. */
  async entregables(db, scope, { clientId = null, projectId = null, status = null } = {}) {
    const scoped = scopeClause(scope, 'deliverables');
    const where = [scoped.sql];
    const params = [...scoped.params];
    if (clientId)  { where.push('deliverables.client_id = ?');  params.push(clientId); }
    if (projectId) { where.push('deliverables.project_id = ?'); params.push(projectId); }
    if (status)    { where.push('deliverables.status = ?');     params.push(status); }

    const res = await db.prepare(
      `SELECT deliverables.*, clients.name AS client_name, projects.name AS project_name,
              v.id AS version_id, v.asset_id, v.external_url, v.changelog, v.created_at AS version_at,
              (SELECT COUNT(*) FROM comments c
                WHERE c.entity_type = 'deliverable_version' AND c.entity_id = v.id
                  AND c.resolved_at IS NULL) AS comentarios_abiertos
       FROM deliverables
       JOIN clients ON clients.id = deliverables.client_id
       LEFT JOIN projects ON projects.id = deliverables.project_id
       LEFT JOIN deliverable_versions v
              ON v.deliverable_id = deliverables.id AND v.version = deliverables.current_version
       WHERE ${where.join(' AND ')}
       ORDER BY deliverables.created_at DESC
       LIMIT 300`
    ).bind(...params).all();
    return res.results ?? [];
  },

  /** Un entregable con todas sus versiones, comentarios y decisiones. */
  async entregableCompleto(db, scope, id) {
    const scoped = scopeClause(scope, 'deliverables');
    const entregable = await db.prepare(
      `SELECT deliverables.*, clients.name AS client_name, clients.slug AS client_slug,
              projects.name AS project_name
       FROM deliverables
       JOIN clients ON clients.id = deliverables.client_id
       LEFT JOIN projects ON projects.id = deliverables.project_id
       WHERE deliverables.id = ? AND ${scoped.sql}`
    ).bind(id, ...scoped.params).first();
    if (!entregable) return null;

    const versiones = await db.prepare(
      `SELECT v.*, u.name AS autor, a.filename, a.mime_type, a.kind
       FROM deliverable_versions v
       LEFT JOIN users u ON u.id = v.created_by
       LEFT JOIN assets a ON a.id = v.asset_id
       WHERE v.deliverable_id = ?
       ORDER BY v.version DESC`
    ).bind(id).all();

    const comentarios = await views.comentarios(db, scope, 'deliverable_version',
      (versiones.results ?? []).map((v) => v.id));

    const decisiones = await db.prepare(
      `SELECT ap.*, u.name AS decidido_por
       FROM approvals ap LEFT JOIN users u ON u.id = ap.decided_by
       WHERE ap.entity_type = 'deliverable_version' AND ap.client_id = ?
       ORDER BY ap.decided_at DESC`
    ).bind(entregable.client_id).all();

    return {
      entregable,
      versiones: versiones.results ?? [],
      comentarios,
      decisiones: decisiones.results ?? [],
    };
  },

  /**
   * Comentarios de una o varias entidades.
   * Un usuario del portal nunca recibe los marcados como internos.
   */
  async comentarios(db, scope, entityType, entityIds) {
    const ids = Array.isArray(entityIds) ? entityIds : [entityIds];
    if (ids.length === 0) return [];

    const scoped = scopeClause(scope, 'comments');
    const where = [
      scoped.sql,
      'comments.entity_type = ?',
      `comments.entity_id IN (${ids.map(() => '?').join(',')})`,
    ];
    const params = [...scoped.params, entityType, ...ids];

    const res = await db.prepare(
      `SELECT comments.*, u.name AS autor, u.role AS autor_rol
       FROM comments JOIN users u ON u.id = comments.user_id
       WHERE ${where.join(' AND ')}
       ORDER BY comments.created_at ASC`
    ).bind(...params).all();
    return res.results ?? [];
  },

  /** Historial de decisiones de una entidad concreta. */
  async decisionesDe(db, scope, entityType, entityId) {
    const scoped = scopeClause(scope, 'approvals');
    const res = await db.prepare(
      `SELECT ap.*, u.name AS decidido_por, u.email AS decidido_por_email
       FROM approvals ap LEFT JOIN users u ON u.id = ap.decided_by
       WHERE ap.entity_type = ? AND ap.entity_id = ? AND ${scoped.sql}
       ORDER BY ap.decided_at DESC`
    ).bind(entityType, entityId, ...scoped.params).all();
    return res.results ?? [];
  },

  /** Todo lo que espera una decisión del cliente. */
  async pendientesDeAprobacion(db, scope, clientId = null) {
    const ci = scopeClause(scope, 'content_items');
    const de = scopeClause(scope, 'deliverables');

    const filtroCi = clientId ? 'AND content_items.client_id = ?' : '';
    const filtroDe = clientId ? 'AND deliverables.client_id = ?' : '';

    const res = await db.prepare(
      `SELECT id, client_id, title, 'content_item' AS tipo, format AS detalle, updated_at AS fecha
         FROM content_items
        WHERE ${ci.sql} AND approval_status = 'pending' AND visible_to_client = 1 ${filtroCi}
       UNION ALL
       SELECT deliverables.id, deliverables.client_id, deliverables.title,
              'deliverable' AS tipo, deliverables.type AS detalle, deliverables.created_at AS fecha
         FROM deliverables
        WHERE ${de.sql} AND deliverables.status = 'in_review' AND deliverables.visible_to_client = 1 ${filtroDe}
       ORDER BY fecha DESC`
    ).bind(
      ...ci.params, ...(clientId ? [clientId] : []),
      ...de.params, ...(clientId ? [clientId] : [])
    ).all();
    return res.results ?? [];
  },

  /** Panel de inicio del portal: qué necesita atención hoy. */
  async resumenPortal(db, scope, clientId) {
    const pendientes = await views.pendientesDeAprobacion(db, scope, clientId);

    const ci = scopeClause(scope, 'content_items');
    const proximas = await db.prepare(
      `SELECT content_items.id, content_items.title, content_items.scheduled_at,
              content_items.format, content_items.status
       FROM content_items
       WHERE ${ci.sql} AND content_items.client_id = ?
         AND content_items.scheduled_at IS NOT NULL
         AND date(content_items.scheduled_at) >= date('now')
       ORDER BY content_items.scheduled_at ASC LIMIT 5`
    ).bind(...ci.params, clientId).all();

    const de = scopeClause(scope, 'deliverables');
    const entregas = await db.prepare(
      `SELECT COUNT(*) AS n FROM deliverables
       WHERE ${de.sql} AND deliverables.client_id = ? AND deliverables.status = 'approved'`
    ).bind(...de.params, clientId).first();

    return {
      pendientes,
      proximas: proximas.results ?? [],
      entregas_aprobadas: entregas?.n ?? 0,
    };
  },

  /** Notificaciones sin leer de un usuario. */
  async notificaciones(db, userId) {
    const res = await db.prepare(
      `SELECT * FROM notifications WHERE user_id = ? AND read_at IS NULL
       ORDER BY created_at DESC LIMIT 30`
    ).bind(userId).all();
    return res.results ?? [];
  },

  /** Marca de a una o todas. */
  async marcarLeidas(db, userId, id = null) {
    if (id) {
      await db.prepare('UPDATE notifications SET read_at = datetime(\'now\') WHERE id = ? AND user_id = ?')
        .bind(id, userId).run();
    } else {
      await db.prepare('UPDATE notifications SET read_at = datetime(\'now\') WHERE user_id = ? AND read_at IS NULL')
        .bind(userId).run();
    }
  },

  /** Usuarios del portal de un cliente. */
  async usuariosDePortal(db, clientId) {
    const res = await db.prepare(
      `SELECT id, email, name, status, last_login_at FROM users
       WHERE client_id = ? AND role = 'client' ORDER BY name`
    ).bind(clientId).all();
    return res.results ?? [];
  },

  /** A quién avisarle cuando pasa algo con un cliente. */
  async destinatarios(db, { clientId = null, portal = false }) {
    const sql = portal
      ? `SELECT id, email, name FROM users WHERE client_id = ? AND role = 'client' AND status != 'suspended'`
      : `SELECT id, email, name FROM users WHERE client_id IS NULL AND role IN ('owner','admin') AND status = 'active'`;
    const res = await (portal
      ? db.prepare(sql).bind(clientId)
      : db.prepare(sql).bind()).all();
    return res.results ?? [];
  },

  // ---------- Fase 4: sitios, uptime y deploys ----------

  /**
   * Sitios con su estado actual, disponibilidad de los últimos 30 días
   * y días que faltan para cada vencimiento.
   */
  async estadoDeSitios(db, scope, { clientId = null } = {}) {
    const scoped = scopeClause(scope, 'web_properties');
    const where = [scoped.sql];
    const params = [...scoped.params];
    if (clientId) { where.push('web_properties.client_id = ?'); params.push(clientId); }

    const res = await db.prepare(
      `SELECT web_properties.*, clients.name AS client_name,
              -- date() en ambos lados: julianday('now') incluye la hora,
              -- y al truncar a entero "faltan 7 días" daba 6.
              CAST(julianday(date(domain_expires_at)) - julianday(date('now')) AS INTEGER) AS dias_dominio,
              CAST(julianday(date(ssl_expires_at))    - julianday(date('now')) AS INTEGER) AS dias_ssl,
              (SELECT COUNT(*) FROM uptime_checks u
                WHERE u.web_property_id = web_properties.id
                  AND u.checked_at >= datetime('now','-30 days')) AS chequeos_30d,
              (SELECT COUNT(*) FROM uptime_checks u
                WHERE u.web_property_id = web_properties.id AND u.is_up = 1
                  AND u.checked_at >= datetime('now','-30 days')) AS ok_30d,
              (SELECT AVG(u.response_ms) FROM uptime_checks u
                WHERE u.web_property_id = web_properties.id AND u.is_up = 1
                  AND u.checked_at >= datetime('now','-24 hours')) AS ms_promedio,
              (SELECT COUNT(*) FROM deploys d
                WHERE d.web_property_id = web_properties.id) AS deploys_total
       FROM web_properties
       JOIN clients ON clients.id = web_properties.client_id
       WHERE ${where.join(' AND ')}
       ORDER BY clients.name, web_properties.domain
       LIMIT 200`
    ).bind(...params).all();

    return (res.results ?? []).map((s) => ({
      ...s,
      uptime_30d: s.chequeos_30d > 0
        ? Math.round((s.ok_30d / s.chequeos_30d) * 1000) / 10
        : null,
    }));
  },

  /** Historial reciente de un sitio: chequeos y deploys. */
  async detalleDeSitio(db, scope, id) {
    const scoped = scopeClause(scope, 'web_properties');
    const sitio = await db.prepare(
      `SELECT web_properties.*, clients.name AS client_name, projects.name AS project_name
       FROM web_properties
       JOIN clients ON clients.id = web_properties.client_id
       LEFT JOIN projects ON projects.id = web_properties.project_id
       WHERE web_properties.id = ? AND ${scoped.sql}`
    ).bind(id, ...scoped.params).first();
    if (!sitio) return null;

    const chequeos = await db.prepare(
      `SELECT is_up, status_code, response_ms, checked_at FROM uptime_checks
       WHERE web_property_id = ? ORDER BY checked_at DESC LIMIT 100`
    ).bind(id).all();

    const deploysScope = scopeClause(scope, 'deploys');
    const deploys = await db.prepare(
      `SELECT deploys.*, u.name AS autor FROM deploys
       LEFT JOIN users u ON u.id = deploys.deployed_by
       WHERE deploys.web_property_id = ? AND ${deploysScope.sql}
       ORDER BY deploys.deployed_at DESC LIMIT 50`
    ).bind(id, ...deploysScope.params).all();

    return {
      sitio,
      chequeos: chequeos.results ?? [],
      deploys: deploys.results ?? [],
    };
  },

  /** Vencimientos próximos, ordenados por urgencia. */
  async vencimientos(db, scope, dias = 45) {
    const scoped = scopeClause(scope, 'web_properties');
    const res = await db.prepare(
      `SELECT id, client_id, domain, 'dominio' AS tipo, domain_expires_at AS vence,
              CAST(julianday(date(domain_expires_at)) - julianday(date('now')) AS INTEGER) AS dias
         FROM web_properties
        WHERE ${scoped.sql} AND domain_expires_at IS NOT NULL
          AND julianday(date(domain_expires_at)) - julianday(date('now')) <= ?
       UNION ALL
       SELECT id, client_id, domain, 'ssl' AS tipo, ssl_expires_at AS vence,
              CAST(julianday(date(ssl_expires_at)) - julianday(date('now')) AS INTEGER) AS dias
         FROM web_properties
        WHERE ${scoped.sql} AND ssl_expires_at IS NOT NULL
          AND julianday(date(ssl_expires_at)) - julianday(date('now')) <= ?
       ORDER BY dias ASC`
    ).bind(...scoped.params, dias, ...scoped.params, dias).all();
    return res.results ?? [];
  },

  /** Changelog público de un cliente, para el portal. */
  async changelogDeCliente(db, scope, clientId) {
    const scoped = scopeClause(scope, 'deploys');
    const res = await db.prepare(
      `SELECT deploys.id, deploys.version, deploys.changelog, deploys.deployed_at,
              deploys.environment, web_properties.domain
       FROM deploys
       JOIN web_properties ON web_properties.id = deploys.web_property_id
       WHERE ${scoped.sql} AND deploys.client_id = ? AND deploys.environment = 'production'
       ORDER BY deploys.deployed_at DESC LIMIT 30`
    ).bind(...scoped.params, clientId).all();
    return res.results ?? [];
  },

  // ---------- Fase 5: finanzas ----------
  // Toda la plata se guarda en centavos (INTEGER). Nunca float:
  // 0.1 + 0.2 !== 0.3, y en una factura eso es un problema real.

  /** Facturas con cliente y cantidad de líneas. */
  async facturas(db, scope, { clientId = null, status = null, desde = null } = {}) {
    const scoped = scopeClause(scope, 'invoices');
    const where = [scoped.sql];
    const params = [...scoped.params];
    if (clientId) { where.push('invoices.client_id = ?'); params.push(clientId); }
    if (status)   { where.push('invoices.status = ?');    params.push(status); }
    if (desde)    { where.push('invoices.issue_date >= ?'); params.push(desde); }

    const res = await db.prepare(
      `SELECT invoices.*, clients.name AS client_name,
              (SELECT COUNT(*) FROM invoice_items i WHERE i.invoice_id = invoices.id) AS lineas,
              CASE WHEN invoices.status = 'sent' AND invoices.due_date IS NOT NULL
                        AND date(invoices.due_date) < date('now')
                   THEN 1 ELSE 0 END AS vencida
       FROM invoices JOIN clients ON clients.id = invoices.client_id
       WHERE ${where.join(' AND ')}
       ORDER BY invoices.issue_date DESC, invoices.number DESC
       LIMIT 300`
    ).bind(...params).all();
    return res.results ?? [];
  },

  /** Una factura con sus líneas. */
  async facturaCompleta(db, scope, id) {
    const scoped = scopeClause(scope, 'invoices');
    const factura = await db.prepare(
      `SELECT invoices.*, clients.name AS client_name, clients.website,
              projects.name AS project_name
       FROM invoices
       JOIN clients ON clients.id = invoices.client_id
       LEFT JOIN projects ON projects.id = invoices.project_id
       WHERE invoices.id = ? AND ${scoped.sql}`
    ).bind(id, ...scoped.params).first();
    if (!factura) return null;

    const items = await db.prepare(
      'SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY position, rowid'
    ).bind(id).all();

    return { factura, items: items.results ?? [] };
  },

  /**
   * Recalcula los totales de una factura a partir de sus líneas.
   * Se llama después de cada cambio: los totales nunca se escriben a mano.
   */
  async recalcularFactura(db, invoiceId, tasaImpuesto = 0) {
    const fila = await db.prepare(
      `SELECT COALESCE(SUM(CAST(ROUND(quantity * unit_price_cents) AS INTEGER)), 0) AS subtotal
       FROM invoice_items WHERE invoice_id = ?`
    ).bind(invoiceId).first();

    const subtotal = fila?.subtotal ?? 0;
    // Redondeo al centavo, una sola vez y al final.
    const impuesto = Math.round(subtotal * tasaImpuesto);

    await db.prepare(
      'UPDATE invoices SET subtotal_cents = ?, tax_cents = ?, total_cents = ? WHERE id = ?'
    ).bind(subtotal, impuesto, subtotal + impuesto, invoiceId).run();

    return { subtotal_cents: subtotal, tax_cents: impuesto, total_cents: subtotal + impuesto };
  },

  /** Propuestas con cliente. */
  async propuestas(db, scope, { clientId = null, status = null } = {}) {
    const scoped = scopeClause(scope, 'proposals');
    const where = [scoped.sql];
    const params = [...scoped.params];
    if (clientId) { where.push('proposals.client_id = ?'); params.push(clientId); }
    if (status)   { where.push('proposals.status = ?');    params.push(status); }

    const res = await db.prepare(
      `SELECT proposals.*, clients.name AS client_name,
              CASE WHEN proposals.status = 'sent' AND proposals.valid_until IS NOT NULL
                        AND date(proposals.valid_until) < date('now')
                   THEN 1 ELSE 0 END AS expirada
       FROM proposals JOIN clients ON clients.id = proposals.client_id
       WHERE ${where.join(' AND ')}
       ORDER BY proposals.created_at DESC LIMIT 200`
    ).bind(...params).all();
    return res.results ?? [];
  },

  /**
   * Numeración correlativa por año: 2026-0001, 2026-0002…
   * Se calcula sobre el máximo existente para no dejar huecos ni repetir.
   */
  async siguienteNumero(db, tabla) {
    if (!['invoices', 'proposals'].includes(tabla)) {
      throw new Error(`siguienteNumero no opera sobre ${tabla}`);
    }
    const anio = new Date().getUTCFullYear();
    const fila = await db.prepare(
      `SELECT number FROM ${tabla} WHERE number LIKE ? ORDER BY number DESC LIMIT 1`
    ).bind(`${anio}-%`).first();

    const ultimo = fila?.number ? Number(String(fila.number).split('-')[1]) : 0;
    return `${anio}-${String(ultimo + 1).padStart(4, '0')}`;
  },

  /** Horas cargadas en un período, con quién y en qué. */
  async horas(db, scope, { clientId = null, projectId = null, userId = null, desde = null, hasta = null } = {}) {
    const scoped = scopeClause(scope, 'time_entries');
    const where = [scoped.sql];
    const params = [...scoped.params];
    if (clientId)  { where.push('time_entries.client_id = ?');  params.push(clientId); }
    if (projectId) { where.push('time_entries.project_id = ?'); params.push(projectId); }
    if (userId)    { where.push('time_entries.user_id = ?');    params.push(userId); }
    if (desde)     { where.push('time_entries.entry_date >= ?'); params.push(desde); }
    if (hasta)     { where.push('time_entries.entry_date <= ?'); params.push(hasta); }

    const res = await db.prepare(
      `SELECT time_entries.*, u.name AS persona, clients.name AS client_name,
              projects.name AS project_name
       FROM time_entries
       JOIN users u ON u.id = time_entries.user_id
       JOIN clients ON clients.id = time_entries.client_id
       LEFT JOIN projects ON projects.id = time_entries.project_id
       WHERE ${where.join(' AND ')}
       ORDER BY time_entries.entry_date DESC, time_entries.rowid DESC
       LIMIT 500`
    ).bind(...params).all();
    return res.results ?? [];
  },

  /**
   * Rentabilidad real: lo cobrado menos el costo de las horas invertidas.
   *
   * El costo sale de `users.hourly_rate_cents`. Si no cargaste tarifas,
   * el costo da 0 y el margen sale inflado — por eso se devuelve
   * `sin_tarifa` para poder avisarlo en la interfaz.
   */
  async rentabilidad(db, scope, { desde = null, hasta = null } = {}) {
    const cli = scopeClause(scope, 'clients');
    const filtroFecha = desde && hasta ? 'AND te.entry_date BETWEEN ? AND ?' : '';
    const paramsFecha = desde && hasta ? [desde, hasta] : [];

    const res = await db.prepare(
      `SELECT c.id AS client_id, c.name AS client_name, c.status,
              COALESCE((SELECT SUM(i.total_cents) FROM invoices i
                        WHERE i.client_id = c.id AND i.status = 'paid'), 0) AS cobrado_cents,
              COALESCE((SELECT SUM(i.total_cents) FROM invoices i
                        WHERE i.client_id = c.id AND i.status IN ('sent','overdue')), 0) AS pendiente_cents,
              COALESCE((SELECT SUM(te.minutes) FROM time_entries te
                        WHERE te.client_id = c.id ${filtroFecha}), 0) AS minutos,
              COALESCE((SELECT SUM(te.minutes) FROM time_entries te
                        WHERE te.client_id = c.id AND te.is_billable = 1 ${filtroFecha}), 0) AS minutos_facturables,
              COALESCE((SELECT SUM(te.minutes * COALESCE(u.hourly_rate_cents, 0))
                        FROM time_entries te JOIN users u ON u.id = te.user_id
                        WHERE te.client_id = c.id ${filtroFecha}), 0) AS costo_x_minuto,
              COALESCE((SELECT COUNT(*) FROM time_entries te JOIN users u ON u.id = te.user_id
                        WHERE te.client_id = c.id AND COALESCE(u.hourly_rate_cents,0) = 0 ${filtroFecha}), 0) AS sin_tarifa
       FROM clients c
       WHERE ${cli.sql} AND c.archived_at IS NULL
       ORDER BY cobrado_cents DESC`
    ).bind(
      ...cli.params,
      ...paramsFecha, ...paramsFecha, ...paramsFecha, ...paramsFecha
    ).all();

    return (res.results ?? []).map((r) => {
      // costo_x_minuto viene como minutos × tarifa_hora; se divide al final
      // para no arrastrar redondeos intermedios.
      const costo = Math.round(r.costo_x_minuto / 60);
      const margen = r.cobrado_cents - costo;
      const horas = r.minutos / 60;

      return {
        client_id: r.client_id,
        client_name: r.client_name,
        status: r.status,
        cobrado_cents: r.cobrado_cents,
        pendiente_cents: r.pendiente_cents,
        costo_cents: costo,
        margen_cents: margen,
        margen_pct: r.cobrado_cents > 0
          ? Math.round((margen / r.cobrado_cents) * 1000) / 10
          : null,
        horas: Math.round(horas * 10) / 10,
        horas_facturables: Math.round((r.minutos_facturables / 60) * 10) / 10,
        // Cuánto te termina pagando por hora este cliente, en la práctica.
        tarifa_efectiva_cents: horas > 0 ? Math.round(r.cobrado_cents / horas) : null,
        entradas_sin_tarifa: r.sin_tarifa,
      };
    });
  },

  /** Consumo del abono del mes contra las horas contratadas. */
  async consumoDeRetainers(db, scope) {
    const scoped = scopeClause(scope, 'retainers');
    const res = await db.prepare(
      `SELECT r.*, c.name AS client_name,
              COALESCE((SELECT SUM(te.minutes) FROM time_entries te
                        WHERE te.client_id = r.client_id
                          AND strftime('%Y-%m', te.entry_date) = strftime('%Y-%m','now')), 0) AS minutos_mes
       FROM retainers r JOIN clients c ON c.id = r.client_id
       WHERE ${scoped.sql} AND r.is_active = 1
       ORDER BY c.name`
    ).bind(...scoped.params).all();

    return (res.results ?? []).map((r) => {
      const horas = Math.round((r.minutos_mes / 60) * 10) / 10;
      return {
        ...r,
        horas_mes: horas,
        pct_consumido: r.monthly_hours ? Math.round((horas / r.monthly_hours) * 100) : null,
        excedido: r.monthly_hours ? horas > r.monthly_hours : false,
      };
    });
  },

  /** Resumen de caja para el panel. */
  async resumenFinanciero(db, scope) {
    const inv = scopeClause(scope, 'invoices');
    const pro = scopeClause(scope, 'proposals');

    const [cobrado, pendiente, vencido, propuestas] = await Promise.all([
      db.prepare(`SELECT COALESCE(SUM(total_cents),0) AS n FROM invoices
                  WHERE ${inv.sql} AND status = 'paid'
                    AND strftime('%Y', issue_date) = strftime('%Y','now')`).bind(...inv.params).first(),
      db.prepare(`SELECT COALESCE(SUM(total_cents),0) AS n FROM invoices
                  WHERE ${inv.sql} AND status IN ('sent','overdue')`).bind(...inv.params).first(),
      db.prepare(`SELECT COALESCE(SUM(total_cents),0) AS n FROM invoices
                  WHERE ${inv.sql} AND status IN ('sent','overdue')
                    AND due_date IS NOT NULL AND date(due_date) < date('now')`).bind(...inv.params).first(),
      db.prepare(`SELECT COALESCE(SUM(total_cents),0) AS n FROM proposals
                  WHERE ${pro.sql} AND status = 'sent'`).bind(...pro.params).first(),
    ]);

    return {
      cobrado_anio_cents: cobrado?.n ?? 0,
      por_cobrar_cents: pendiente?.n ?? 0,
      vencido_cents: vencido?.n ?? 0,
      propuestas_abiertas_cents: propuestas?.n ?? 0,
    };
  },

  // ---------- Fase 6: automatizaciones ----------

  async automatizaciones(db, scope) {
    const scoped = scopeClause(scope, 'automations');
    const res = await db.prepare(
      `SELECT automations.*, clients.name AS client_name,
              (SELECT COUNT(*) FROM automation_runs r
                WHERE r.automation_id = automations.id
                  AND r.started_at >= datetime('now','-7 days')) AS corridas_7d,
              (SELECT COUNT(*) FROM automation_runs r
                WHERE r.automation_id = automations.id AND r.status = 'error'
                  AND r.started_at >= datetime('now','-7 days')) AS errores_7d
       FROM automations LEFT JOIN clients ON clients.id = automations.client_id
       WHERE ${scoped.sql}
       ORDER BY automations.is_enabled DESC, automations.name`
    ).bind(...scoped.params).all();
    return res.results ?? [];
  },

  async automatizacionCompleta(db, scope, id) {
    const scoped = scopeClause(scope, 'automations');
    const auto = await db.prepare(
      `SELECT automations.*, clients.name AS client_name
       FROM automations LEFT JOIN clients ON clients.id = automations.client_id
       WHERE automations.id = ? AND ${scoped.sql}`
    ).bind(id, ...scoped.params).first();
    if (!auto) return null;

    const corridas = await db.prepare(
      `SELECT id, status, error_message, started_at, finished_at
       FROM automation_runs WHERE automation_id = ?
       ORDER BY started_at DESC LIMIT 50`
    ).bind(id).all();

    return { automatizacion: auto, corridas: corridas.results ?? [] };
  },

  // ---------- Fase 7: analytics ----------

  /**
   * Rendimiento por pieza, usando la última captura de métricas de cada una.
   *
   * El engagement se calcula sobre el alcance, no sobre las impresiones:
   * el alcance son personas distintas, y es la base que usa la industria.
   */
  async rendimientoPorPieza(db, scope, { clientId = null, desde = null, limite = 50 } = {}) {
    const scoped = scopeClause(scope, 'content_items');
    const where = [scoped.sql, "content_items.status = 'published'"];
    const params = [...scoped.params];
    if (clientId) { where.push('content_items.client_id = ?'); params.push(clientId); }
    if (desde)    { where.push('content_items.published_at >= ?'); params.push(desde); }

    const res = await db.prepare(
      `SELECT content_items.id, content_items.title, content_items.format,
              content_items.published_at, content_items.published_url,
              clients.name AS client_name, sa.network, sa.handle,
              m.impressions, m.reach, m.likes, m.comments, m.saves, m.shares,
              m.watch_time_sec, m.captured_at
       FROM content_items
       JOIN clients ON clients.id = content_items.client_id
       LEFT JOIN social_accounts sa ON sa.id = content_items.social_account_id
       LEFT JOIN content_metrics m ON m.id = (
         SELECT m2.id FROM content_metrics m2
         WHERE m2.content_item_id = content_items.id
         ORDER BY m2.captured_at DESC, m2.rowid DESC LIMIT 1
       )
       WHERE ${where.join(' AND ')}
       ORDER BY content_items.published_at DESC
       LIMIT ?`
    ).bind(...params, limite).all();

    return (res.results ?? []).map(conEngagement);
  },

  /** Promedios por formato: qué te funciona mejor. */
  async rendimientoPorFormato(db, scope, { clientId = null } = {}) {
    const scoped = scopeClause(scope, 'content_items');
    const where = [scoped.sql, "content_items.status = 'published'"];
    const params = [...scoped.params];
    if (clientId) { where.push('content_items.client_id = ?'); params.push(clientId); }

    const res = await db.prepare(
      `SELECT content_items.format,
              COUNT(DISTINCT content_items.id) AS piezas,
              AVG(m.reach) AS reach_prom,
              AVG(m.likes + m.comments + COALESCE(m.saves,0) + COALESCE(m.shares,0)) AS interacciones_prom,
              SUM(m.reach) AS reach_total
       FROM content_items
       LEFT JOIN content_metrics m ON m.id = (
         SELECT m2.id FROM content_metrics m2
         WHERE m2.content_item_id = content_items.id
         ORDER BY m2.captured_at DESC, m2.rowid DESC LIMIT 1
       )
       WHERE ${where.join(' AND ')} AND m.id IS NOT NULL
       GROUP BY content_items.format
       ORDER BY interacciones_prom DESC`
    ).bind(...params).all();

    return (res.results ?? []).map((f) => ({
      formato: f.format,
      piezas: f.piezas,
      reach_promedio: Math.round(f.reach_prom ?? 0),
      interacciones_promedio: Math.round(f.interacciones_prom ?? 0),
      reach_total: f.reach_total ?? 0,
      engagement_pct: f.reach_prom > 0
        ? Math.round((f.interacciones_prom / f.reach_prom) * 1000) / 10
        : null,
    }));
  },

  /** Evolución mes a mes, para ver tendencia. */
  async evolucionMensual(db, scope, { clientId = null, meses = 6 } = {}) {
    const scoped = scopeClause(scope, 'content_items');
    const where = [scoped.sql, "content_items.status = 'published'"];
    const params = [...scoped.params];
    if (clientId) { where.push('content_items.client_id = ?'); params.push(clientId); }

    const res = await db.prepare(
      `SELECT strftime('%Y-%m', content_items.published_at) AS mes,
              COUNT(DISTINCT content_items.id) AS piezas,
              SUM(COALESCE(m.reach,0)) AS reach,
              SUM(COALESCE(m.likes,0) + COALESCE(m.comments,0)
                  + COALESCE(m.saves,0) + COALESCE(m.shares,0)) AS interacciones
       FROM content_items
       LEFT JOIN content_metrics m ON m.id = (
         SELECT m2.id FROM content_metrics m2
         WHERE m2.content_item_id = content_items.id
         ORDER BY m2.captured_at DESC, m2.rowid DESC LIMIT 1
       )
       WHERE ${where.join(' AND ')} AND content_items.published_at IS NOT NULL
       GROUP BY mes ORDER BY mes DESC LIMIT ?`
    ).bind(...params, meses).all();

    return (res.results ?? []).reverse();
  },

  /** Resumen de la semana de un cliente, para el reporte automático. */
  async resumenSemanal(db, scope, clientId) {
    const ci = scopeClause(scope, 'content_items');
    const de = scopeClause(scope, 'deliverables');
    const ta = scopeClause(scope, 'tasks');

    const [publicadas, aprobadas, entregas, tareas, alcance] = await Promise.all([
      db.prepare(`SELECT COUNT(*) n FROM content_items WHERE ${ci.sql} AND client_id = ?
                  AND published_at >= datetime('now','-7 days')`).bind(...ci.params, clientId).first(),
      db.prepare(`SELECT COUNT(*) n FROM content_items WHERE ${ci.sql} AND client_id = ?
                  AND approval_status = 'approved' AND updated_at >= datetime('now','-7 days')`)
        .bind(...ci.params, clientId).first(),
      db.prepare(`SELECT COUNT(*) n FROM deliverables WHERE ${de.sql} AND client_id = ?
                  AND status = 'approved'`).bind(...de.params, clientId).first(),
      db.prepare(`SELECT COUNT(*) n FROM tasks WHERE ${ta.sql} AND client_id = ?
                  AND completed_at >= datetime('now','-7 days')`).bind(...ta.params, clientId).first(),
      db.prepare(`SELECT COALESCE(SUM(m.reach),0) n FROM content_metrics m
                  WHERE m.client_id = ? AND m.captured_at >= datetime('now','-7 days')`)
        .bind(clientId).first(),
    ]);

    const pendientes = await views.pendientesDeAprobacion(db, scope, clientId);

    return {
      publicadas: publicadas?.n ?? 0,
      aprobadas: aprobadas?.n ?? 0,
      entregables_aprobados: entregas?.n ?? 0,
      tareas_completadas: tareas?.n ?? 0,
      alcance_semana: alcance?.n ?? 0,
      pendientes: pendientes.length,
    };
  },

  /** Clientes activos, para barrer en el reporte semanal. */
  async clientesActivos(db) {
    const res = await db.prepare(
      "SELECT id, name FROM clients WHERE status = 'active' AND archived_at IS NULL"
    ).all();
    return res.results ?? [];
  },

  /** Espacio ocupado en R2 por cliente. */
  async usoDeAlmacenamiento(db, scope) {
    const scoped = scopeClause(scope, 'assets');
    const res = await db.prepare(
      `SELECT assets.client_id, clients.name AS client_name,
              COUNT(*) AS archivos, COALESCE(SUM(assets.size_bytes),0) AS bytes
       FROM assets JOIN clients ON clients.id = assets.client_id
       WHERE ${scoped.sql} AND assets.deleted_at IS NULL
       GROUP BY assets.client_id ORDER BY bytes DESC`
    ).bind(...scoped.params).all();
    return res.results ?? [];
  },
};

// -------------------------------------------------------------
//  Automatizaciones — el motor corre sin usuario
// -------------------------------------------------------------

export const automationQueries = {
  /**
   * Automatizaciones activas suscriptas a un evento.
   * Las globales (client_id NULL) aplican a todos los clientes.
   */
  async suscriptasA(db, evento, clientId = null) {
    const res = await db.prepare(
      `SELECT * FROM automations
       WHERE is_enabled = 1 AND trigger_type = 'event' AND event_name = ?
         AND (client_id IS NULL OR client_id = ?)`
    ).bind(evento, clientId).all();
    return res.results ?? [];
  },

  async iniciarCorrida(db, automationId, payload) {
    const id = uuid();
    await db.prepare(
      `INSERT INTO automation_runs (id, automation_id, status, payload) VALUES (?,?,?,?)`
    ).bind(id, automationId, 'running', JSON.stringify(payload).slice(0, 4000)).run();
    return id;
  },

  async terminarCorrida(db, runId, status, errorMessage) {
    await db.prepare(
      'UPDATE automation_runs SET status = ?, error_message = ?, finished_at = ? WHERE id = ?'
    ).bind(status, errorMessage, sqlNow(), runId).run();
  },

  async marcarEjecutada(db, automationId, status) {
    await db.prepare(
      'UPDATE automations SET last_run_at = ?, last_status = ? WHERE id = ?'
    ).bind(sqlNow(), status, automationId).run();
  },

  /** Automatizaciones con cron propio, para el barrido programado. */
  async porCron(db, expresion) {
    const res = await db.prepare(
      `SELECT * FROM automations
       WHERE is_enabled = 1 AND trigger_type = 'cron' AND cron_expr = ?`
    ).bind(expresion).all();
    return res.results ?? [];
  },

  /** Purga de historial: sin esto, automation_runs crece sin techo. */
  async purgarCorridas(db, dias = 30) {
    const r = await db.prepare(
      `DELETE FROM automation_runs WHERE started_at < datetime('now', ?)`
    ).bind(`-${dias} days`).run();
    return r?.meta?.changes ?? 0;
  },
};

// -------------------------------------------------------------
//  Consultas del sistema — SOLO para tareas programadas
// -------------------------------------------------------------
//  Los crons no tienen usuario, así que no hay scope que aplicar.
//  Viven acá, agrupadas y evidentes, en vez de sueltas por el código.

export const cronQueries = {
  /**
   * Sitios con monitoreo activo. Con `propertyId` devuelve uno solo,
   * para que el chequeo manual reutilice el mismo camino que el cron.
   */
  async sitiosAMonitorear(db, propertyId = null) {
    const res = await db.prepare(
      `SELECT w.id, w.client_id, w.domain, w.production_url, w.last_status_code,
              c.name AS client_name,
              -- Estado del último chequeo. NO alcanza con last_status_code:
              -- un timeout se guarda como 0, que es "menor a 400" y parecería
              -- que el sitio andaba. is_up es la única fuente confiable.
              (SELECT u.is_up FROM uptime_checks u
                WHERE u.web_property_id = w.id
                ORDER BY u.checked_at DESC, u.rowid DESC LIMIT 1) AS ultimo_estado
       FROM web_properties w JOIN clients c ON c.id = w.client_id
       WHERE w.monitoring_enabled = 1 AND c.archived_at IS NULL
         AND (? IS NULL OR w.id = ?)
       LIMIT 200`
    ).bind(propertyId, propertyId).all();
    return res.results ?? [];
  },

  /** Guarda el resultado de un chequeo y actualiza el estado del sitio. */
  async registrarChequeo(db, { propertyId, isUp, statusCode, responseMs }) {
    await db.prepare(
      `INSERT INTO uptime_checks (id, web_property_id, status_code, response_ms, is_up)
       VALUES (?,?,?,?,?)`
    ).bind(uuid(), propertyId, statusCode ?? null, responseMs ?? null, isUp ? 1 : 0).run();

    await db.prepare(
      `UPDATE web_properties SET last_check_at = ?, last_status_code = ?, last_response_ms = ?
       WHERE id = ?`
    ).bind(sqlNow(), statusCode ?? null, responseMs ?? null, propertyId).run();
  },

  /** Vencimientos dentro de una ventana exacta de días. */
  async vencimientosEn(db, dias) {
    const res = await db.prepare(
      `SELECT id, client_id, domain, 'dominio' AS tipo, domain_expires_at AS vence
         FROM web_properties
        WHERE domain_expires_at IS NOT NULL
          AND CAST(julianday(date(domain_expires_at)) - julianday(date('now')) AS INTEGER) = ?
       UNION ALL
       SELECT id, client_id, domain, 'certificado SSL' AS tipo, ssl_expires_at AS vence
         FROM web_properties
        WHERE ssl_expires_at IS NOT NULL
          AND CAST(julianday(date(ssl_expires_at)) - julianday(date('now')) AS INTEGER) = ?`
    ).bind(dias, dias).all();
    return res.results ?? [];
  },

  /** Purga de historial viejo. Sin esto, uptime_checks crece sin techo. */
  async purgarChequeos(db, dias = 90) {
    const r = await db.prepare(
      `DELETE FROM uptime_checks WHERE checked_at < datetime('now', ?)`
    ).bind(`-${dias} days`).run();
    return r?.meta?.changes ?? 0;
  },

  /** Equipo interno al que avisarle de incidentes. */
  async equipoDeGuardia(db) {
    const res = await db.prepare(
      `SELECT id, email, name FROM users
       WHERE client_id IS NULL AND role IN ('owner','admin') AND status = 'active'`
    ).all();
    return res.results ?? [];
  },
};

// -------------------------------------------------------------
//  Aprobaciones y notificaciones
// -------------------------------------------------------------

/**
 * Registra una decisión. Append-only: nunca se actualiza ni se borra.
 * Este registro es el que te respalda cuando alguien dice "yo no aprobé eso".
 */
export async function registrarDecision(db, { clientId, entityType, entityId, decision, decidedBy, comment, ip }) {
  const id = uuid();
  await db.prepare(
    `INSERT INTO approvals (id, client_id, entity_type, entity_id, decision, decided_by, comment, ip)
     VALUES (?,?,?,?,?,?,?,?)`
  ).bind(id, clientId, entityType, entityId, decision, decidedBy, comment ?? null, ip ?? null).run();
  return { id, decision, decided_at: sqlNow() };
}

/**
 * Aplica el cambio de estado que produce una decisión del portal.
 *
 * Existe aparte de `update` porque el cliente no tiene permiso de escritura
 * sobre content_items ni deliverables — y no queremos dárselo. La decisión la
 * toma él, pero el cambio de estado lo hace el sistema.
 *
 * PRECONDICIÓN: quien llame acá ya validó la entidad con scopedGetOrFail.
 */
export async function aplicarDecisionEnEntidad(db, tabla, id, campos) {
  const permitidas = { content_items: 1, deliverables: 1, proposals: 1 };
  if (!permitidas[tabla]) throw new Error(`aplicarDecisionEnEntidad no opera sobre ${tabla}`);

  const keys = Object.keys(campos);
  if (keys.length === 0) return;
  await db.prepare(`UPDATE ${tabla} SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`)
    .bind(...keys.map((k) => campos[k]), id)
    .run();
}

export async function notificar(db, { userId, type, title, body, entityType, entityId, url }) {
  await db.prepare(
    `INSERT INTO notifications (id, user_id, type, title, body, entity_type, entity_id, url)
     VALUES (?,?,?,?,?,?,?,?)`
  ).bind(uuid(), userId, type, title, body ?? null, entityType ?? null, entityId ?? null, url ?? null).run();
}

// -------------------------------------------------------------
//  Acceso sin scope — SOLO para autenticación
// -------------------------------------------------------------
// Estas funciones existen porque para resolver quién sos todavía no
// hay scope. Son las únicas excepciones permitidas y viven acá,
// donde se pueden auditar de un vistazo.

export const authQueries = {
  userByEmail: (db, email) =>
    db.prepare('SELECT * FROM users WHERE email = ? AND status != ?').bind(email, 'suspended').first(),

  userById: (db, id) => db.prepare('SELECT * FROM users WHERE id = ?').bind(id).first(),

  sessionByHash: (db, hash) =>
    db
      .prepare(
        `SELECT s.id AS session_id, s.expires_at, u.*
         FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ? AND s.expires_at > ?`
      )
      .bind(hash, sqlNow())
      .first(),

  createSession: (db, { id, userId, tokenHash, expiresAt, ip, userAgent }) =>
    db
      .prepare('INSERT INTO sessions (id,user_id,token_hash,expires_at,ip,user_agent) VALUES (?,?,?,?,?,?)')
      .bind(id, userId, tokenHash, expiresAt, ip, userAgent)
      .run(),

  deleteSession: (db, hash) => db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(hash).run(),

  createMagicLink: (db, { id, email, tokenHash, userId, expiresAt }) =>
    db
      .prepare('INSERT INTO magic_links (id,email,token_hash,user_id,expires_at) VALUES (?,?,?,?,?)')
      .bind(id, email, tokenHash, userId, expiresAt)
      .run(),

  magicLinkByHash: (db, hash) =>
    db
      .prepare('SELECT * FROM magic_links WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?')
      .bind(hash, sqlNow())
      .first(),

  consumeMagicLink: (db, id) =>
    db.prepare('UPDATE magic_links SET used_at = ? WHERE id = ?').bind(sqlNow(), id).run(),

  assignedProjectIds: async (db, userId) => {
    const res = await db
      .prepare(
        `SELECT project_id FROM project_members
         WHERE user_id = ? AND (expires_at IS NULL OR expires_at > ?)`
      )
      .bind(userId, sqlNow())
      .all();
    return (res.results ?? []).map((r) => r.project_id);
  },

  touchLogin: (db, userId) =>
    db.prepare('UPDATE users SET last_login_at = ?, status = ? WHERE id = ?').bind(sqlNow(), 'active', userId).run(),

  purgeExpired: async (db) => {
    await db.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(sqlNow()).run();
    await db.prepare('DELETE FROM magic_links WHERE expires_at < ?').bind(sqlNow()).run();
  },
};

// -------------------------------------------------------------

/**
 * Agrega interacciones y engagement a una fila de métricas.
 * El engagement va sobre el alcance (personas distintas), no sobre
 * impresiones, que es como lo mide la industria.
 */
function conEngagement(fila) {
  const interacciones =
    (fila.likes ?? 0) + (fila.comments ?? 0) + (fila.saves ?? 0) + (fila.shares ?? 0);

  return {
    ...fila,
    interacciones,
    engagement_pct: fila.reach > 0
      ? Math.round((interacciones / fila.reach) * 1000) / 10
      : null,
    // Sin métricas cargadas no hay dato: null, no cero.
    tiene_metricas: fila.captured_at != null,
  };
}

function translateDbError(e) {
  const msg = String(e?.message ?? e);
  if (msg.includes('UNIQUE constraint failed')) {
    return new HttpError(409, 'Ya existe un registro con ese valor único');
  }
  if (msg.includes('CHECK constraint failed')) {
    return new HttpError(400, 'Valor inválido para uno de los campos (revisá los estados permitidos)');
  }
  if (msg.includes('FOREIGN KEY constraint failed')) {
    return new HttpError(400, 'Referencia inválida: el registro relacionado no existe');
  }
  return e;
}
