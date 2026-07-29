// Autenticación por cookie de sesión + construcción del scope de tenant.

import { getCookie } from 'hono/cookie';
import { authQueries } from '../db/query.js';
import { sha256, unauthorized, forbidden } from '../lib/util.js';

export const COOKIE_NAME = 'sac_session';

/**
 * Resuelve el usuario a partir de la cookie y arma el `scope`.
 *
 * El scope es el objeto que la capa de datos usa para filtrar. Se calcula
 * UNA vez, acá, y de ahí en más nadie decide permisos por su cuenta.
 */
export function requireAuth() {
  return async (c, next) => {
    const token = getCookie(c, COOKIE_NAME);
    if (!token) throw unauthorized();

    const hash = await sha256(token);
    const row = await authQueries.sessionByHash(c.env.DB, hash);
    if (!row) throw unauthorized('Sesión expirada o inválida');

    const user = {
      id: row.id,
      email: row.email,
      name: row.name,
      role: row.role,
      client_id: row.client_id,
    };

    // Freelancer: se le precargan los proyectos asignados vigentes.
    const projectIds =
      user.role === 'freelancer' ? await authQueries.assignedProjectIds(c.env.DB, user.id) : null;

    c.set('user', user);
    c.set('scope', {
      userId: user.id,
      role: user.role,
      // clientId != null encierra al usuario en un solo cliente.
      clientId: user.role === 'client' ? user.client_id : null,
      // onlyVisible oculta todo lo que el equipo no publicó al portal.
      onlyVisible: user.role === 'client',
      // projectIds != null limita a esos proyectos.
      projectIds,
    });
    c.set('ip', c.req.header('cf-connecting-ip') ?? null);

    await next();
  };
}

/** Restringe una ruta a ciertos roles. */
export function requireRole(...roles) {
  return async (c, next) => {
    const user = c.get('user');
    if (!user || !roles.includes(user.role)) {
      throw forbidden(`Esta acción requiere rol: ${roles.join(' o ')}`);
    }
    await next();
  };
}

/** Solo equipo interno (bloquea usuarios del portal). */
export const requireStaff = () => requireRole('owner', 'admin', 'member', 'freelancer');

/** Jerarquía de roles, para comparaciones tipo "al menos admin". */
const RANK = { owner: 4, admin: 3, member: 2, freelancer: 1, client: 0 };
export const atLeast = (user, role) => (RANK[user?.role] ?? -1) >= (RANK[role] ?? 99);
