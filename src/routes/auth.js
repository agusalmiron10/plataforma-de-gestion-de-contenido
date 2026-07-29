// Autenticación sin contraseñas: magic links.
//
// El mismo flujo sirve para el equipo y para los clientes. Nunca se guarda
// una contraseña, así que no hay contraseñas que filtrar.

import { Hono } from 'hono';
import { setCookie, deleteCookie, getCookie } from 'hono/cookie';
import { authQueries, audit } from '../db/query.js';
import { sendEmail, magicLinkEmail } from '../lib/email.js';
import { COOKIE_NAME } from '../middleware/auth.js';
import {
  uuid, sha256, randomToken, sqlMinutesFromNow, sqlDaysFromNow, badRequest,
} from '../lib/util.js';

const auth = new Hono();

const SESSION_DAYS = 30;
const LINK_MINUTES = 15;

/**
 * POST /api/auth/solicitar { email }
 *
 * Responde SIEMPRE lo mismo exista o no el usuario. Si respondiera distinto,
 * cualquiera podría averiguar quiénes son tus clientes probando mails.
 */
auth.post('/solicitar', async (c) => {
  const { email } = await c.req.json().catch(() => ({}));
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    throw badRequest('Ingresá un email válido');
  }

  const normalized = email.trim().toLowerCase();
  const user = await authQueries.userByEmail(c.env.DB, normalized);

  const respuestaGenerica = {
    ok: true,
    mensaje: 'Si el email está registrado, te llega un enlace de acceso en unos segundos.',
  };

  if (!user) {
    await audit(c.env.DB, { user: null, ip: c.req.header('cf-connecting-ip') }, 'auth.link_rechazado', {
      metadata: { email: normalized },
    });
    return c.json(respuestaGenerica);
  }

  const token = randomToken();
  await authQueries.createMagicLink(c.env.DB, {
    id: uuid(),
    email: normalized,
    tokenHash: await sha256(token),
    userId: user.id,
    expiresAt: sqlMinutesFromNow(LINK_MINUTES),
  });

  const url = `${c.env.APP_URL}/entrar?t=${token}`;
  await sendEmail(c.env, {
    to: normalized,
    subject: 'Tu enlace de acceso',
    html: magicLinkEmail({ url, name: user.name, isClient: user.role === 'client' }),
  });

  await audit(c.env.DB, { user, ip: c.req.header('cf-connecting-ip') }, 'auth.link_enviado', {
    type: 'user', id: user.id, clientId: user.client_id,
  });

  // En desarrollo el link vuelve en la respuesta para no depender del mail.
  if (c.env.DEV_MODE === 'true') return c.json({ ...respuestaGenerica, dev_url: url });
  return c.json(respuestaGenerica);
});

/**
 * GET /entrar?t=TOKEN  (se monta en la raíz desde index.js)
 * Valida el token, lo quema (un solo uso) y crea la sesión.
 */
export async function entrarHandler(c) {
  const token = c.req.query('t');
  if (!token) return c.redirect('/?error=link_invalido');

  const hash = await sha256(token);
  const link = await authQueries.magicLinkByHash(c.env.DB, hash);
  if (!link) return c.redirect('/?error=link_vencido');

  // Un solo uso: se marca antes de crear la sesión.
  await authQueries.consumeMagicLink(c.env.DB, link.id);

  const user = await authQueries.userById(c.env.DB, link.user_id);
  if (!user || user.status === 'suspended') return c.redirect('/?error=usuario_inactivo');

  const sessionToken = randomToken();
  await authQueries.createSession(c.env.DB, {
    id: uuid(),
    userId: user.id,
    tokenHash: await sha256(sessionToken),
    expiresAt: sqlDaysFromNow(SESSION_DAYS),
    ip: c.req.header('cf-connecting-ip') ?? null,
    userAgent: c.req.header('user-agent') ?? null,
  });
  await authQueries.touchLogin(c.env.DB, user.id);

  setCookie(c, COOKIE_NAME, sessionToken, {
    httpOnly: true,
    secure: c.env.APP_URL?.startsWith('https'),
    sameSite: 'Lax',
    path: '/',
    maxAge: SESSION_DAYS * 86400,
  });

  await audit(c.env.DB, { user, ip: c.req.header('cf-connecting-ip') }, 'auth.ingreso', {
    type: 'user', id: user.id, clientId: user.client_id,
  });

  // Limpieza oportunista de tokens vencidos.
  c.executionCtx?.waitUntil(authQueries.purgeExpired(c.env.DB));

  return c.redirect(user.role === 'client' ? '/portal' : '/app');
}

/** POST /api/auth/salir */
auth.post('/salir', async (c) => {
  const token = getCookie(c, COOKIE_NAME);
  if (token) await authQueries.deleteSession(c.env.DB, await sha256(token));
  deleteCookie(c, COOKIE_NAME, { path: '/' });
  return c.json({ ok: true });
});

export default auth;
