// =============================================================
//  OS de Agencia — Somos al Cuadrado
//  Worker principal. Fase 0 (fundaciones) + Fase 1 (columna vertebral).
// =============================================================

import { Hono } from 'hono';
import { requireAuth, requireStaff } from './middleware/auth.js';
import { views, audit } from './db/query.js';
import { HttpError } from './lib/util.js';

import auth, { entrarHandler } from './routes/auth.js';
import clientes from './routes/clientes.js';
import proyectos from './routes/proyectos.js';
import tareas from './routes/tareas.js';
import notas from './routes/notas.js';
import assets from './routes/assets.js';
import contenido, { cuentas } from './routes/contenido.js';
import entregables from './routes/entregables.js';
import web from './routes/web.js';
import finanzas from './routes/finanzas.js';
import automatizaciones, { inteligencia } from './routes/automatizaciones.js';
import analytics from './routes/analytics.js';
import portalRoutes from './routes/portal.js';

const app = new Hono();

// ---- Errores: un solo lugar, respuesta consistente ----
app.onError((err, c) => {
  if (err instanceof HttpError) {
    return c.json({ error: err.message }, err.status);
  }
  console.error('[error]', err?.stack ?? err);
  return c.json({ error: 'Error interno del servidor' }, 500);
});

// ---- Cabeceras de seguridad ----
app.use('*', async (c, next) => {
  await next();
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('X-Frame-Options', 'DENY');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
});

// ---- Rutas públicas ----
app.route('/api/auth', auth);   // POST /api/auth/solicitar, POST /api/auth/salir
app.get('/entrar', entrarHandler);

app.get('/api/salud', (c) => c.json({ ok: true, servicio: 'sac-os', version: '0.1.0' }));

// ---- A partir de acá, todo exige sesión ----
app.use('/api/*', requireAuth());

app.get('/api/yo', (c) => c.json({ usuario: c.get('user'), scope: c.get('scope') }));

app.get('/api/dashboard', async (c) => {
  const metricas = await views.dashboard(c.env.DB, c.get('scope'));
  const misTareas = await views.tasksWithContext(c.env.DB, c.get('scope'), {
    assignee: c.get('scope').userId,
  });
  return c.json({
    metricas,
    mis_tareas: misTareas.filter((t) => t.status !== 'done').slice(0, 10),
  });
});

// El portal es la única rama abierta a usuarios con rol 'client'.
// Todo lo demás es exclusivo del equipo interno.
app.route('/api/portal', portalRoutes);

app.use('/api/clientes/*', requireStaff());
app.use('/api/proyectos/*', requireStaff());
app.use('/api/tareas/*', requireStaff());
app.use('/api/notas/*', requireStaff());
app.use('/api/contenido/*', requireStaff());
app.use('/api/assets/*', requireStaff());
app.use('/api/cuentas/*', requireStaff());
app.use('/api/entregables/*', requireStaff());
app.use('/api/web/*', requireStaff());
app.use('/api/finanzas/*', requireStaff());
app.use('/api/automatizaciones/*', requireStaff());
app.use('/api/ia/*', requireStaff());
app.use('/api/analytics/*', requireStaff());

app.route('/api/clientes', clientes);
app.route('/api/proyectos', proyectos);
app.route('/api/tareas', tareas);
app.route('/api/notas', notas);
app.route('/api/contenido', contenido);
app.route('/api/assets', assets);
app.route('/api/cuentas', cuentas);
app.route('/api/entregables', entregables);
app.route('/api/web', web);
app.route('/api/finanzas', finanzas);
app.route('/api/automatizaciones', automatizaciones);
app.route('/api/ia', inteligencia);
app.route('/api/analytics', analytics);

// ---- Frontend (SPA) ----
// Cualquier ruta que no sea /api sirve el index.html y el router del
// cliente decide qué mostrar.
app.get('*', async (c) => {
  const url = new URL(c.req.url);
  if (url.pathname.startsWith('/api/')) return c.json({ error: 'Ruta no encontrada' }, 404);

  // El portal es una SPA aparte: menos superficie, y ningún riesgo de que
  // una vista interna termine renderizándose del lado del cliente.
  const archivo = url.pathname.startsWith('/portal') ? '/portal.html' : '/index.html';
  return c.env.ASSETS.fetch(new Request(new URL(archivo, url), c.req.raw));
});

export default {
  fetch: app.fetch,

  /**
   * Cron Triggers (configurados en wrangler.jsonc):
   *   *\/5 * * * *   uptime de todos los sitios monitoreados
   *   0 12 * * *    vencimientos de dominio y SSL, más limpieza
   */
  async scheduled(event, env, ctx) {
    ctx.waitUntil(ejecutarCron(event.cron, env));
  },
};

export async function ejecutarCron(expresion, env) {
  const { chequearSitios, avisarVencimientos, limpiar } = await import('./lib/monitoreo.js');
  const { enviarReportesSemanales, correrAutomatizacionesCron } = await import('./lib/reportes.js');
  const { automationQueries } = await import('./db/query.js');

  try {
    if (expresion === '*/5 * * * *') {
      const resultados = await chequearSitios(env);
      const caidos = resultados.filter((r) => !r.isUp).length;
      return { tarea: 'uptime', chequeados: resultados.length, caidos };
    }

    if (expresion === '0 12 * * *') {
      const avisos = await avisarVencimientos(env);
      const limpieza = await limpiar(env);
      await automationQueries.purgarCorridas(env.DB, 30);
      await correrAutomatizacionesCron(env, expresion);
      await audit(env.DB, { user: null, ip: null }, 'sistema.mantenimiento_diario', {
        metadata: { avisos: avisos.length, ...limpieza },
      });
      return { tarea: 'diario', avisos, ...limpieza };
    }

    // Lunes 9:00 — reporte semanal a cada cliente activo.
    if (expresion === '0 9 * * 1') {
      const enviados = await enviarReportesSemanales(env);
      const disparadas = await correrAutomatizacionesCron(env, expresion);
      await audit(env.DB, { user: null, ip: null }, 'sistema.reporte_semanal', {
        metadata: { clientes: enviados.length, automatizaciones: disparadas },
      });
      return { tarea: 'reporte_semanal', enviados, automatizaciones: disparadas };
    }

    // Cron desconocido: hacemos la limpieza básica y lo dejamos anotado.
    const limpieza = await limpiar(env);
    return { tarea: 'limpieza', ...limpieza };
  } catch (e) {
    console.error('[cron]', expresion, e?.stack ?? e);
    await audit(env.DB, { user: null, ip: null }, 'sistema.cron_fallido', {
      metadata: { cron: expresion, error: String(e?.message ?? e) },
    }).catch(() => {});
    throw e;
  }
}
