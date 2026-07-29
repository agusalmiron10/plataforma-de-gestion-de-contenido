// =============================================================
//  MONITOREO — lo que corre en los Cron Triggers
// =============================================================

import { cronQueries, notificar, audit } from '../db/query.js';
import { sendEmail } from './email.js';

const TIMEOUT_MS = 10_000;

/**
 * Chequea todos los sitios con monitoreo activo.
 *
 * Solo avisa en la TRANSICIÓN de estado (andaba → se cayó, o al revés).
 * Si avisara en cada chequeo fallido, con un sitio caído recibirías
 * un mail cada 5 minutos y terminarías silenciando las alertas —
 * que es exactamente cuando dejan de servir.
 */
export async function chequearSitios(env, { propertyId = null } = {}) {
  const sitios = await cronQueries.sitiosAMonitorear(env.DB, propertyId);
  const resultados = [];

  for (const sitio of sitios) {
    const url = sitio.production_url || `https://${sitio.domain}`;
    // `ultimo_estado` viene del último uptime_check, no del status code:
    // un timeout se registra con código 0 y parecería "menor a 400".
    const primerChequeo = sitio.ultimo_estado === null || sitio.ultimo_estado === undefined;
    const estabaCaido = sitio.ultimo_estado === 0;

    const inicio = Date.now();
    let statusCode = null;
    let isUp = false;

    try {
      const res = await fetch(url, {
        method: 'GET',
        redirect: 'follow',
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { 'User-Agent': 'SAC-OS-Monitor/1.0' },
      });
      statusCode = res.status;
      isUp = res.status < 400;
      // No leemos el body: no nos importa el contenido y ahorra tiempo.
      res.body?.cancel?.();
    } catch (e) {
      // Timeout, DNS caído, TLS roto: todo cuenta como caída.
      statusCode = 0;
      isUp = false;
    }

    const responseMs = Date.now() - inicio;
    await cronQueries.registrarChequeo(env.DB, {
      propertyId: sitio.id, isUp, statusCode, responseMs,
    });

    resultados.push({ domain: sitio.domain, isUp, statusCode, responseMs });

    // Aviso solo si cambió el estado.
    if (!primerChequeo && !isUp && !estabaCaido) {
      await avisarIncidente(env, sitio, { caido: true, statusCode });
    } else if (!primerChequeo && isUp && estabaCaido) {
      await avisarIncidente(env, sitio, { caido: false, statusCode, responseMs });
    }
  }

  return resultados;
}

async function avisarIncidente(env, sitio, { caido, statusCode, responseMs }) {
  const equipo = await cronQueries.equipoDeGuardia(env.DB);

  const titulo = caido
    ? `🔴 ${sitio.domain} no responde`
    : `🟢 ${sitio.domain} volvió a andar`;

  const cuerpo = caido
    ? `El sitio de ${sitio.client_name} dejó de responder${statusCode ? ` (código ${statusCode})` : ''}.`
    : `El sitio de ${sitio.client_name} volvió a responder normalmente${responseMs ? ` en ${responseMs} ms` : ''}.`;

  for (const u of equipo) {
    await notificar(env.DB, {
      userId: u.id,
      type: caido ? 'sitio_caido' : 'sitio_recuperado',
      title: titulo, body: cuerpo,
      entityType: 'web_property', entityId: sitio.id, url: '/app#/web',
    });
    await sendEmail(env, { to: u.email, subject: titulo, html: mailSimple(titulo, cuerpo) })
      .catch(() => {});
  }

  await audit(env.DB, { user: null, ip: null },
    caido ? 'sitio.caido' : 'sitio.recuperado',
    { type: 'web_property', id: sitio.id, clientId: sitio.client_id,
      metadata: { statusCode, responseMs } });
}

/**
 * Avisos de vencimiento a 30, 14, 7 y 1 día.
 *
 * Ventanas exactas y no "menor o igual": con "<= 30" recibirías el mismo
 * aviso todos los días durante un mes.
 */
export async function avisarVencimientos(env) {
  const equipo = await cronQueries.equipoDeGuardia(env.DB);
  const avisos = [];

  for (const dias of [30, 14, 7, 1]) {
    const vencen = await cronQueries.vencimientosEn(env.DB, dias);

    for (const v of vencen) {
      const titulo = dias === 1
        ? `⚠️ ${v.domain}: el ${v.tipo} vence MAÑANA`
        : `${v.domain}: el ${v.tipo} vence en ${dias} días`;
      const cuerpo = `Vencimiento: ${v.vence}. Renovalo antes de que el sitio deje de funcionar.`;

      for (const u of equipo) {
        await notificar(env.DB, {
          userId: u.id, type: 'vencimiento', title: titulo, body: cuerpo,
          entityType: 'web_property', entityId: v.id, url: '/app#/web',
        });
        await sendEmail(env, { to: u.email, subject: titulo, html: mailSimple(titulo, cuerpo) })
          .catch(() => {});
      }
      avisos.push({ domain: v.domain, tipo: v.tipo, dias });
    }
  }

  return avisos;
}

/** Limpieza diaria: historial viejo y tokens vencidos. */
export async function limpiar(env) {
  const { authQueries } = await import('../db/query.js');
  const borrados = await cronQueries.purgarChequeos(env.DB, 90);
  await authQueries.purgeExpired(env.DB);
  return { chequeos_borrados: borrados };
}

const mailSimple = (titulo, cuerpo) => `
  <div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:480px;
              margin:0 auto;padding:32px 24px;color:#1a1a1a">
    <h1 style="font-size:18px;font-weight:600;margin-bottom:10px">${titulo}</h1>
    <p style="font-size:15px;line-height:1.6;color:#444">${cuerpo}</p>
    <hr style="border:none;border-top:1px solid #e5e5e5;margin:26px 0">
    <p style="font-size:12px;color:#999">OS Agencia · Somos al Cuadrado</p>
  </div>`;
