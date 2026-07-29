// Clientes — la entidad central. Todo lo demás cuelga de acá.

import { Hono } from 'hono';
import {
  scopedSelect, scopedGetOrFail, scopedCount, insert, update, archive, audit, views,
} from '../db/query.js';
import { requireRole } from '../middleware/auth.js';
import { slugify, badRequest, assertEnum, pick, uuid } from '../lib/util.js';

const clientes = new Hono();

const ESTADOS = ['lead', 'onboarding', 'active', 'paused', 'churned'];

const CAMPOS = [
  'name', 'status', 'industry', 'website', 'logo_r2_key',
  'color_primary', 'color_secondary', 'fonts', 'tone_of_voice',
  'brand_notes', 'owner_user_id', 'onboarded_at',
];

/** GET /api/clientes?estado=active&q=texto */
clientes.get('/', async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const estado = c.req.query('estado');
  const q = c.req.query('q');

  const where = ['archived_at IS NULL'];
  const params = [];
  if (estado) {
    assertEnum(estado, ESTADOS, 'estado');
    where.push('status = ?');
    params.push(estado);
  }
  if (q) {
    where.push('(name LIKE ? OR industry LIKE ?)');
    params.push(`%${q}%`, `%${q}%`);
  }

  const rows = await scopedSelect(db, scope, 'clients', {
    where: where.join(' AND '),
    params,
    orderBy: 'name COLLATE NOCASE ASC',
  });

  return c.json({ clientes: rows, total: rows.length });
});

/** GET /api/clientes/:id — ficha 360° con contadores. */
clientes.get('/:id', async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const id = c.req.param('id');

  const cliente = await scopedGetOrFail(db, scope, 'clients', id);

  const [contactos, proyectos, tareasAbiertas, notas] = await Promise.all([
    scopedSelect(db, scope, 'client_contacts', {
      where: 'client_id = ?', params: [id], orderBy: 'is_primary DESC, name ASC',
    }),
    scopedSelect(db, scope, 'projects', {
      where: 'client_id = ? AND archived_at IS NULL', params: [id], orderBy: 'created_at DESC',
    }),
    scopedCount(db, scope, 'tasks', {
      where: 'client_id = ? AND status != ?', params: [id, 'done'],
    }),
    scopedCount(db, scope, 'notes', { where: 'client_id = ?', params: [id] }),
  ]);

  return c.json({
    cliente,
    contactos,
    proyectos,
    resumen: {
      proyectos_activos: proyectos.filter((p) => p.status === 'active').length,
      tareas_abiertas: tareasAbiertas,
      notas,
    },
  });
});

/** POST /api/clientes */
clientes.post('/', requireRole('owner', 'admin'), async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const body = await c.req.json().catch(() => ({}));

  if (!body.name?.trim()) throw badRequest('El nombre del cliente es obligatorio');
  assertEnum(body.status, ESTADOS, 'status');

  const data = pick(body, CAMPOS);
  data.id = uuid();
  data.name = body.name.trim();
  data.slug = await slugUnico(db, body.slug || slugify(body.name));
  if (Array.isArray(data.fonts)) data.fonts = JSON.stringify(data.fonts);

  const row = await insert(db, scope, 'clients', data);
  await audit(db, { user: c.get('user'), ip: c.get('ip') }, 'cliente.creado', {
    type: 'client', id: row.id, clientId: row.id, metadata: { name: row.name },
  });

  return c.json({ cliente: row }, 201);
});

/** PATCH /api/clientes/:id */
clientes.patch('/:id', requireRole('owner', 'admin'), async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));

  assertEnum(body.status, ESTADOS, 'status');
  const data = pick(body, CAMPOS);
  if (Array.isArray(data.fonts)) data.fonts = JSON.stringify(data.fonts);
  if (Object.keys(data).length === 0) throw badRequest('No hay campos para actualizar');

  const row = await update(db, scope, 'clients', id, data);
  await audit(db, { user: c.get('user'), ip: c.get('ip') }, 'cliente.actualizado', {
    type: 'client', id, clientId: id, metadata: { campos: Object.keys(data) },
  });

  return c.json({ cliente: row });
});

/** DELETE /api/clientes/:id — archiva, no borra. */
clientes.delete('/:id', requireRole('owner', 'admin'), async (c) => {
  const db = c.env.DB;
  const id = c.req.param('id');
  await archive(db, c.get('scope'), 'clients', id);
  await audit(db, { user: c.get('user'), ip: c.get('ip') }, 'cliente.archivado', {
    type: 'client', id, clientId: id,
  });
  return c.json({ ok: true });
});

// ---- Contactos ----

clientes.post('/:id/contactos', requireRole('owner', 'admin', 'member'), async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const clientId = c.req.param('id');
  await scopedGetOrFail(db, scope, 'clients', clientId);

  const body = await c.req.json().catch(() => ({}));
  if (!body.name?.trim()) throw badRequest('El nombre del contacto es obligatorio');

  const row = await insert(db, scope, 'client_contacts', {
    client_id: clientId,
    ...pick(body, ['name', 'email', 'phone', 'role']),
    is_primary: body.is_primary ? 1 : 0,
  });
  return c.json({ contacto: row }, 201);
});

// ---- Usuarios del portal ----

/** GET /api/clientes/:id/usuarios */
clientes.get('/:id/usuarios', requireRole('owner', 'admin'), async (c) => {
  const db = c.env.DB;
  await scopedGetOrFail(db, c.get('scope'), 'clients', c.req.param('id'));
  const usuarios = await views.usuariosDePortal(db, c.req.param('id'));
  return c.json({ usuarios });
});

/**
 * POST /api/clientes/:id/usuarios { email, name }
 * Da de alta un usuario del portal y le manda la invitación.
 */
clientes.post('/:id/usuarios', requireRole('owner', 'admin'), async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  const clientId = c.req.param('id');
  const cliente = await scopedGetOrFail(db, scope, 'clients', clientId);

  const body = await c.req.json().catch(() => ({}));
  const email = String(body.email ?? '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw badRequest('Email inválido');
  if (!body.name?.trim()) throw badRequest('Falta el nombre');

  const usuario = await insert(db, scope, 'users', {
    id: uuid(),
    email,
    name: body.name.trim(),
    role: 'client',
    client_id: clientId,
    status: 'invited',
  });

  // Invitación inmediata: el cliente entra sin crear contraseña.
  const { url } = await crearInvitacion(c, usuario);

  await audit(db, { user: c.get('user'), ip: c.get('ip') }, 'portal.usuario_invitado', {
    type: 'user', id: usuario.id, clientId, metadata: { email },
  });

  return c.json({
    usuario,
    // En desarrollo devolvemos el enlace para poder probar sin mail configurado.
    ...(c.env.DEV_MODE === 'true' ? { dev_url: url } : {}),
  }, 201);
});

/** POST /api/clientes/:id/usuarios/:userId/reinvitar */
clientes.post('/:id/usuarios/:userId/reinvitar', requireRole('owner', 'admin'), async (c) => {
  const db = c.env.DB;
  const scope = c.get('scope');
  await scopedGetOrFail(db, scope, 'clients', c.req.param('id'));

  const usuarios = await views.usuariosDePortal(db, c.req.param('id'));
  const usuario = usuarios.find((u) => u.id === c.req.param('userId'));
  if (!usuario) throw badRequest('Ese usuario no pertenece a este cliente');

  const { url } = await crearInvitacion(c, usuario);
  return c.json({ ok: true, ...(c.env.DEV_MODE === 'true' ? { dev_url: url } : {}) });
});

// ---- helpers ----

/** Genera el magic link de invitación y lo manda por mail. */
async function crearInvitacion(c, usuario) {
  const { authQueries } = await import('../db/query.js');
  const { randomToken, sha256, sqlMinutesFromNow } = await import('../lib/util.js');
  const { invitacionPortal } = await import('../lib/avisos.js');
  const { sendEmail } = await import('../lib/email.js');

  const cliente = await scopedGetOrFail(c.env.DB, c.get('scope'), 'clients', usuario.client_id);
  const token = randomToken();

  await authQueries.createMagicLink(c.env.DB, {
    id: uuid(),
    email: usuario.email,
    tokenHash: await sha256(token),
    userId: usuario.id,
    expiresAt: sqlMinutesFromNow(15),
  });

  const url = `${c.env.APP_URL}/entrar?t=${token}`;
  await sendEmail(c.env, {
    to: usuario.email,
    subject: `Tu portal de ${cliente.name}`,
    html: invitacionPortal({ url, nombreCliente: cliente.name, nombreUsuario: usuario.name }),
  }).catch(() => {});

  return { url };
}

async function slugUnico(db, base) {
  const raiz = base || 'cliente';
  let slug = raiz;
  let intento = 1;
  // Mira también los archivados: el slug es único a nivel tabla.
  while (await views.slugTaken(db, slug)) {
    slug = `${raiz}-${++intento}`;
  }
  return slug;
}

export default clientes;
