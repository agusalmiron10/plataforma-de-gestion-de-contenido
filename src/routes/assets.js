// Biblioteca de archivos sobre R2.
//
// Regla clave: la clave de R2 NUNCA se expone al front. Los archivos se
// piden por el id del asset y el Worker valida el scope antes de servir.
// Si expusiéramos la URL de R2, cualquiera con el link vería el archivo
// de cualquier cliente — que es exactamente lo que estamos evitando.

import { Hono } from 'hono';
import { scopedGetOrFail, insert, update, audit, views } from '../db/query.js';
import { requireRole } from '../middleware/auth.js';
import { badRequest, assertEnum, pick, uuid, sqlNow, HttpError } from '../lib/util.js';

const assets = new Hono();

const TIPOS = ['video', 'image', 'audio', 'document', 'logo', 'mockup', 'other'];

// 100 MB es el techo del body de un Worker. Para videos más pesados
// hace falta subida directa a R2 con URL firmada (queda para Fase 2.5).
const MAX_BYTES = 100 * 1024 * 1024;

const MIME_PERMITIDOS = [
  'image/', 'video/', 'audio/',
  'application/pdf', 'application/zip',
  'application/vnd.openxmlformats', 'application/msword',
  'text/',
];

/** GET /api/assets?cliente=&tipo=&pieza=&proyecto= */
assets.get('/', async (c) => {
  const archivos = await views.biblioteca(c.env.DB, c.get('scope'), {
    clientId: c.req.query('cliente') ?? null,
    kind: c.req.query('tipo') ?? null,
    contentItemId: c.req.query('pieza') ?? null,
    projectId: c.req.query('proyecto') ?? null,
  });
  return c.json({ archivos });
});

/** GET /api/assets/uso — cuánto ocupa cada cliente en R2. */
assets.get('/uso', async (c) => {
  const uso = await views.usoDeAlmacenamiento(c.env.DB, c.get('scope'));
  return c.json({ uso });
});

/**
 * POST /api/assets  (multipart/form-data)
 *   file          el archivo
 *   client_id     obligatorio
 *   project_id / content_item_id / kind   opcionales
 */
assets.post('/', requireRole('owner', 'admin', 'member', 'freelancer'), async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');

  if (!c.env.MEDIA) {
    throw new HttpError(500, 'Falta configurar el bucket R2 (binding MEDIA en wrangler.jsonc)');
  }

  let form;
  try {
    form = await c.req.formData();
  } catch {
    throw badRequest('Se esperaba multipart/form-data con un campo "file"');
  }

  const file = form.get('file');
  if (!file || typeof file === 'string') throw badRequest('Falta el archivo');

  const clientId = form.get('client_id');
  if (!clientId) throw badRequest('Falta el cliente');
  await scopedGetOrFail(db, scope, 'clients', clientId);

  const projectId = form.get('project_id') || null;
  const contentItemId = form.get('content_item_id') || null;
  if (projectId) await scopedGetOrFail(db, scope, 'projects', projectId);
  if (contentItemId) await scopedGetOrFail(db, scope, 'content_items', contentItemId);

  if (file.size > MAX_BYTES) {
    throw badRequest(`El archivo pesa ${mb(file.size)} MB. El máximo por subida es ${mb(MAX_BYTES)} MB.`);
  }
  if (file.size === 0) throw badRequest('El archivo está vacío');

  const mime = file.type || 'application/octet-stream';
  if (!MIME_PERMITIDOS.some((p) => mime.startsWith(p))) {
    throw badRequest(`Tipo de archivo no permitido: ${mime}`);
  }

  const kind = form.get('kind') || inferirTipo(mime);
  assertEnum(kind, TIPOS, 'kind');

  // La clave incluye el client_id: hace evidente a quién pertenece cada
  // objeto en R2 y permite borrar por prefijo si se va un cliente.
  const id = uuid();
  const extension = (file.name?.split('.').pop() ?? '').toLowerCase().slice(0, 8);
  const r2Key = `clients/${clientId}/${id}${extension ? '.' + extension : ''}`;

  await c.env.MEDIA.put(r2Key, file.stream(), {
    httpMetadata: { contentType: mime },
    customMetadata: { client_id: clientId, subido_por: scope.userId },
  });

  let row;
  try {
    row = await insert(db, scope, 'assets', {
      id,
      client_id: clientId,
      project_id: projectId,
      content_item_id: contentItemId,
      r2_key: r2Key,
      filename: (file.name ?? 'archivo').slice(0, 200),
      mime_type: mime,
      size_bytes: file.size,
      kind,
      uploaded_by: scope.userId,
      visible_to_client: 0,
    });
  } catch (e) {
    // Si falla la fila, no dejamos el objeto huérfano en R2.
    await c.env.MEDIA.delete(r2Key).catch(() => {});
    throw e;
  }

  await audit(db, { user: c.get('user'), ip: c.get('ip') }, 'asset.subido', {
    type: 'asset', id: row.id, clientId,
    metadata: { filename: row.filename, size: row.size_bytes },
  });

  return c.json({ archivo: row }, 201);
});

/**
 * GET /api/assets/:id/archivo
 * Sirve el binario desde R2 — solo si el scope del usuario lo alcanza.
 */
assets.get('/:id/archivo', async (c) => {
  const db = c.env.DB;
  const asset = await scopedGetOrFail(db, c.get('scope'), 'assets', c.req.param('id'));
  if (asset.deleted_at) throw new HttpError(404, 'El archivo fue borrado');

  const objeto = await c.env.MEDIA.get(asset.r2_key);
  if (!objeto) throw new HttpError(404, 'El archivo no está en el almacenamiento');

  const headers = new Headers();
  objeto.writeHttpMetadata(headers);
  headers.set('etag', objeto.httpEtag);
  // Privado: nunca cachear en proxies compartidos, son archivos de clientes.
  headers.set('Cache-Control', 'private, max-age=3600');
  headers.set('Content-Disposition',
    `${c.req.query('descargar') ? 'attachment' : 'inline'}; filename="${encodeURIComponent(asset.filename)}"`);

  return new Response(objeto.body, { headers });
});

/** PATCH /api/assets/:id — renombrar, reasignar o publicar al portal. */
assets.patch('/:id', requireRole('owner', 'admin', 'member'), async (c) => {
  const db = c.env.DB;
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));

  assertEnum(body.kind, TIPOS, 'kind');
  const data = pick(body, ['filename', 'kind', 'content_item_id', 'project_id', 'transcript']);
  if (body.visible_to_client !== undefined) data.visible_to_client = body.visible_to_client ? 1 : 0;
  if (Object.keys(data).length === 0) throw badRequest('No hay campos para actualizar');

  const row = await update(db, c.get('scope'), 'assets', id, data);
  return c.json({ archivo: row });
});

/** DELETE /api/assets/:id — borra de R2 y marca la fila. */
assets.delete('/:id', requireRole('owner', 'admin'), async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const asset = await scopedGetOrFail(db, scope, 'assets', c.req.param('id'));

  await c.env.MEDIA.delete(asset.r2_key).catch(() => {});
  await update(db, scope, 'assets', asset.id, { deleted_at: sqlNow() });

  await audit(db, { user: c.get('user'), ip: c.get('ip') }, 'asset.borrado', {
    type: 'asset', id: asset.id, clientId: asset.client_id,
    metadata: { filename: asset.filename },
  });
  return c.json({ ok: true });
});

// ---- helpers ----

function inferirTipo(mime) {
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('application/pdf') || mime.startsWith('text/')) return 'document';
  return 'other';
}

const mb = (b) => Math.round((b / 1024 / 1024) * 10) / 10;

export default assets;
