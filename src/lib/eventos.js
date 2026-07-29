// =============================================================
//  MOTOR DE EVENTOS → WEBHOOKS
// =============================================================
//  La app no sabe qué hacer cuando pasa algo: solo lo anuncia.
//  Quien decide es n8n, del otro lado del webhook.
//
//  Así cambiás una automatización sin tocar ni deployar la app,
//  que es justamente el punto de tener n8n.
// =============================================================

import { automationQueries } from '../db/query.js';

/** Eventos que emite la app. Cambiar uno rompe automatizaciones ya armadas. */
export const EVENTOS = [
  'contenido.aprobado',
  'contenido.cambios_pedidos',
  'contenido.publicado',
  'entregable.aprobado',
  'propuesta.aceptada',
  'propuesta.rechazada',
  'factura.cobrada',
  'factura.vencida',
  'proyecto.terminado',
  'sitio.caido',
  'sitio.recuperado',
  'cliente.creado',
  'tarea.completada',
];

const TIMEOUT_MS = 8_000;

/**
 * Emite un evento a todas las automatizaciones suscriptas.
 *
 * Nunca lanza: si un webhook falla, queda registrado en `automation_runs`
 * pero la operación del usuario sigue adelante. Que se caiga n8n no puede
 * impedir que alguien apruebe un reel.
 */
export async function emitir(env, evento, payload = {}) {
  if (!EVENTOS.includes(evento)) {
    console.warn(`[eventos] evento desconocido: ${evento}`);
  }

  let automatizaciones = [];
  try {
    automatizaciones = await automationQueries.suscriptasA(env.DB, evento, payload.client_id ?? null);
  } catch (e) {
    console.error('[eventos] no se pudieron leer las automatizaciones', e);
    return { disparadas: 0 };
  }

  const cuerpo = {
    evento,
    ocurrido_en: new Date().toISOString(),
    origen: 'sac-os',
    datos: payload,
  };

  let disparadas = 0;
  for (const auto of automatizaciones) {
    if (!auto.webhook_url) continue;
    await dispararUna(env, auto, cuerpo).catch(() => {});
    disparadas++;
  }

  return { disparadas };
}

async function dispararUna(env, auto, cuerpo) {
  const runId = await automationQueries.iniciarCorrida(env.DB, auto.id, cuerpo);
  const json = JSON.stringify(cuerpo);

  try {
    const firma = await firmar(json, env.WEBHOOK_SECRET);
    const res = await fetch(auto.webhook_url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'SAC-OS/1.0',
        'X-SAC-Evento': cuerpo.evento,
        // n8n verifica esta firma para saber que el pedido salió de acá
        // y no de cualquiera que haya adivinado la URL del webhook.
        ...(firma ? { 'X-SAC-Firma': firma } : {}),
      },
      body: json,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    if (!res.ok) {
      throw new Error(`El webhook respondió ${res.status}`);
    }
    await automationQueries.terminarCorrida(env.DB, runId, 'success', null);
    await automationQueries.marcarEjecutada(env.DB, auto.id, 'success');
  } catch (e) {
    const mensaje = String(e?.message ?? e).slice(0, 400);
    await automationQueries.terminarCorrida(env.DB, runId, 'error', mensaje);
    await automationQueries.marcarEjecutada(env.DB, auto.id, 'error');
    console.error(`[eventos] falló ${auto.name}:`, mensaje);
  }
}

/** HMAC-SHA256 en hex sobre el cuerpo, con el secreto compartido. */
export async function firmar(texto, secreto) {
  if (!secreto) return null;

  const clave = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secreto),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const firma = await crypto.subtle.sign('HMAC', clave, new TextEncoder().encode(texto));
  return [...new Uint8Array(firma)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Emisión que no bloquea la respuesta al usuario.
 * Se pasa el ctx del Worker para que el trabajo siga después de responder.
 */
export function emitirEnSegundoPlano(c, evento, payload) {
  const promesa = emitir(c.env, evento, payload).catch((e) =>
    console.error('[eventos] error en segundo plano', e));

  if (c.executionCtx?.waitUntil) c.executionCtx.waitUntil(promesa);
  return promesa;
}
