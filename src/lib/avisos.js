// Notificaciones: fila en la base + mail. Un solo lugar para no
// duplicar el HTML de los mails ni olvidarse de avisar.

import { views, notificar } from '../db/query.js';
import { sendEmail } from './email.js';

const BASE = `font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:480px;
  margin:0 auto;padding:32px 24px;color:#1a1a1a`;

function plantilla({ titulo, cuerpo, url, textoBoton = 'Ver en el portal', pie }) {
  return `
  <div style="${BASE}">
    <h1 style="font-size:18px;font-weight:600;margin-bottom:12px">${titulo}</h1>
    <p style="font-size:15px;line-height:1.6;color:#444">${cuerpo}</p>
    ${url ? `<p style="margin:26px 0">
      <a href="${url}" style="background:#111;color:#fff;padding:13px 26px;border-radius:8px;
         text-decoration:none;font-size:15px;font-weight:500;display:inline-block">${textoBoton}</a>
    </p>` : ''}
    ${pie ? `<p style="font-size:13px;color:#666;line-height:1.6">${pie}</p>` : ''}
    <hr style="border:none;border-top:1px solid #e5e5e5;margin:28px 0">
    <p style="font-size:12px;color:#999">Somos al Cuadrado</p>
  </div>`;
}

/**
 * Avisa a los usuarios del portal de un cliente que hay algo para revisar.
 * No falla la operación si el mail no sale: la notificación en la base queda igual.
 */
export async function avisarAlCliente(env, { clientId, titulo, cuerpo, entityType, entityId }) {
  const destinatarios = await views.destinatarios(env.DB, { clientId, portal: true });
  const url = `${env.APP_URL}/portal`;

  for (const u of destinatarios) {
    await notificar(env.DB, {
      userId: u.id, type: 'aprobacion_pendiente', title: titulo, body: cuerpo,
      entityType, entityId, url: '/portal',
    });
    await sendEmail(env, {
      to: u.email,
      subject: titulo,
      html: plantilla({
        titulo,
        cuerpo: `${cuerpo}<br><br>Entrá al portal para revisarlo y dejarnos tu respuesta.`,
        url,
        pie: 'Si el enlace te pide identificarte, ingresá tu email y te llega un acceso directo.',
      }),
    }).catch(() => {});
  }
  return destinatarios.length;
}

/** Avisa al equipo interno que el cliente decidió algo. */
export async function avisarAlEquipo(env, { clientId, titulo, cuerpo, entityType, entityId, url }) {
  const destinatarios = await views.destinatarios(env.DB, { portal: false });

  for (const u of destinatarios) {
    await notificar(env.DB, {
      userId: u.id, type: 'decision_cliente', title: titulo, body: cuerpo,
      entityType, entityId, url: url ?? '/app',
    });
    await sendEmail(env, {
      to: u.email,
      subject: titulo,
      html: plantilla({
        titulo, cuerpo,
        url: `${env.APP_URL}${url ?? '/app'}`,
        textoBoton: 'Ver en el panel',
      }),
    }).catch(() => {});
  }
  return destinatarios.length;
}

/** Invitación de un usuario nuevo del portal. */
export function invitacionPortal({ url, nombreCliente, nombreUsuario }) {
  return plantilla({
    titulo: `Tu portal de ${nombreCliente}`,
    cuerpo: `${nombreUsuario ? nombreUsuario + ', te' : 'Te'} damos acceso al portal donde vas a ver
             el calendario de contenido, los entregables y todo lo que necesite tu aprobación.`,
    url,
    textoBoton: 'Entrar al portal',
    pie: 'No hace falta crear contraseña. El enlace vence en 15 minutos; después podés pedir otro desde la misma pantalla.',
  });
}
