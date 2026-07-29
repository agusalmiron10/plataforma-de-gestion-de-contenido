// Reporte semanal automático. Corre los lunes a la mañana.

import { views, notificar, automationQueries } from '../db/query.js';
import { sendEmail } from './email.js';
import { emitir } from './eventos.js';

// Scope del sistema: sin usuario, ve todo. Solo lo usan los crons.
const SCOPE_SISTEMA = {
  userId: null, role: 'owner', clientId: null, onlyVisible: false, projectIds: null,
};

/**
 * Arma y envía el resumen de la semana de cada cliente activo.
 *
 * Un cliente sin nada que contar no recibe mail: mandar "esta semana
 * no hicimos nada" todas las semanas es peor que no mandar nada.
 */
export async function enviarReportesSemanales(env) {
  const clientes = await views.clientesActivos(env.DB);
  const enviados = [];

  for (const cliente of clientes) {
    const datos = await views.resumenSemanal(env.DB, SCOPE_SISTEMA, cliente.id);

    const hayNovedades =
      datos.publicadas > 0 || datos.aprobadas > 0 ||
      datos.tareas_completadas > 0 || datos.pendientes > 0;
    if (!hayNovedades) continue;

    const destinatarios = await views.destinatarios(env.DB, { clientId: cliente.id, portal: true });
    const html = plantillaReporte(cliente, datos, env.APP_URL);

    for (const u of destinatarios) {
      await notificar(env.DB, {
        userId: u.id, type: 'reporte_semanal',
        title: `Resumen de la semana — ${cliente.name}`,
        body: `${datos.publicadas} publicaciones · ${datos.tareas_completadas} tareas completadas`,
        url: '/portal',
      });
      await sendEmail(env, {
        to: u.email,
        subject: `Resumen de la semana — ${cliente.name}`,
        html,
      }).catch(() => {});
    }

    // Que n8n también pueda hacer algo con esto (mandarlo a Slack, por ejemplo).
    await emitir(env, 'cliente.creado', { client_id: cliente.id, reporte: datos })
      .catch(() => {});

    enviados.push({ cliente: cliente.name, destinatarios: destinatarios.length, ...datos });
  }

  return enviados;
}

/** Dispara las automatizaciones que tienen su propio cron. */
export async function correrAutomatizacionesCron(env, expresion) {
  const autos = await automationQueries.porCron(env.DB, expresion);
  let disparadas = 0;

  for (const auto of autos) {
    if (!auto.webhook_url) continue;
    const runId = await automationQueries.iniciarCorrida(env.DB, auto.id, { cron: expresion });
    try {
      const res = await fetch(auto.webhook_url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-SAC-Evento': 'cron' },
        body: JSON.stringify({ evento: 'cron', cron: expresion, automatizacion: auto.name }),
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) throw new Error(`respondió ${res.status}`);
      await automationQueries.terminarCorrida(env.DB, runId, 'success', null);
      await automationQueries.marcarEjecutada(env.DB, auto.id, 'success');
      disparadas++;
    } catch (e) {
      await automationQueries.terminarCorrida(env.DB, runId, 'error', String(e?.message ?? e).slice(0, 400));
      await automationQueries.marcarEjecutada(env.DB, auto.id, 'error');
    }
  }

  return disparadas;
}

function plantillaReporte(cliente, d, appUrl) {
  const fila = (n, etiqueta) => n > 0 ? `
    <tr>
      <td style="padding:7px 0;font-size:22px;font-weight:600;width:56px">${n}</td>
      <td style="padding:7px 0;font-size:14px;color:#555">${etiqueta}</td>
    </tr>` : '';

  return `
  <div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:520px;
              margin:0 auto;padding:32px 24px;color:#1a1a1a">
    <h1 style="font-size:19px;font-weight:650;margin-bottom:4px">Tu semana en ${cliente.name}</h1>
    <p style="font-size:13.5px;color:#777;margin-bottom:22px">Resumen de los últimos 7 días</p>

    <table style="width:100%;border-collapse:collapse">
      ${fila(d.publicadas, 'publicaciones salieron al aire')}
      ${fila(d.aprobadas, 'piezas aprobaste')}
      ${fila(d.tareas_completadas, 'tareas completamos')}
      ${fila(d.entregables_aprobados, 'entregables aprobados en total')}
      ${d.alcance_semana > 0 ? `
        <tr>
          <td style="padding:7px 0;font-size:22px;font-weight:600">
            ${d.alcance_semana.toLocaleString('es-AR')}</td>
          <td style="padding:7px 0;font-size:14px;color:#555">personas alcanzadas</td>
        </tr>` : ''}
    </table>

    ${d.pendientes > 0 ? `
      <div style="background:#fffbeb;border:1px solid #fde68a;border-radius:9px;
                  padding:15px 17px;margin:22px 0">
        <strong style="font-size:14px;color:#b45309">
          ${d.pendientes} ${d.pendientes === 1 ? 'cosa espera' : 'cosas esperan'} tu respuesta</strong>
        <p style="font-size:13px;color:#92400e;margin-top:5px;line-height:1.5">
          Entrá al portal cuando puedas para que sigamos avanzando.</p>
      </div>` : ''}

    <p style="margin:26px 0">
      <a href="${appUrl}/portal" style="background:#111;color:#fff;padding:13px 26px;
         border-radius:8px;text-decoration:none;font-size:15px;font-weight:500;
         display:inline-block">Ver el portal</a>
    </p>

    <hr style="border:none;border-top:1px solid #e5e5e5;margin:26px 0">
    <p style="font-size:12px;color:#999">Somos al Cuadrado</p>
  </div>`;
}
