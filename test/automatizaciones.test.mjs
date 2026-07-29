// =============================================================
//  TESTS FASES 6 y 7 — automatizaciones, IA y analytics
// =============================================================
//  Lo crítico acá: que un webhook caído o una IA que no responde
//  NUNCA rompan una operación del usuario. Son funciones auxiliares;
//  si fallan, la app tiene que seguir andando igual.
// =============================================================

import { test, describe, before, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { createHash, createHmac } from 'node:crypto';

import { crearD1, crearR2 } from './helpers/d1.mjs';
import worker, { ejecutarCron } from '../src/index.js';

const RAIZ = new URL('..', import.meta.url).pathname;

let env, db;
const cookies = {};
let quien = 'owner';

// Webhooks recibidos por el "n8n" simulado.
let RECIBIDOS = [];
let RESPUESTA_WEBHOOK = 200;
const fetchOriginal = globalThis.fetch;

// Trabajo diferido con waitUntil. En Cloudflare corre después de responder;
// acá lo esperamos para poder afirmar sobre su resultado.
const ENSEGUNDOPLANO = [];

async function pedir(ruta, opciones = {}) {
  const res = await worker.fetch(
    new Request(`http://localhost${ruta}`, {
      method: opciones.method ?? 'GET',
      headers: {
        'Content-Type': 'application/json',
        ...(cookies[quien] ? { Cookie: cookies[quien] } : {}),
      },
      body: opciones.body ? JSON.stringify(opciones.body) : undefined,
      redirect: 'manual',
    }),
    env,
    { waitUntil: (p) => { ENSEGUNDOPLANO.push(p); return p; } }
  );

  const ct = res.headers.get('content-type') ?? '';
  const salida = {
    status: res.status,
    json: ct.includes('json') ? await res.json().catch(() => null) : null,
  };

  await Promise.allSettled(ENSEGUNDOPLANO.splice(0));
  return salida;
}

async function como(rol, fn) {
  const previo = quien;
  quien = rol;
  try { return await fn(); } finally { quien = previo; }
}

function abrirSesion(userId, token) {
  db.prepare(
    "INSERT INTO sessions (id,user_id,token_hash,expires_at) VALUES (?,?,?,datetime('now','+1 day'))"
  ).bind(`ses-${userId}`, userId, createHash('sha256').update(token).digest('hex')).run();
  return `sac_session=${token}`;
}

before(() => {
  db = crearD1(join(RAIZ, 'schema.sql'));

  db.prepare("INSERT INTO clients (id,name,slug,tone_of_voice,industry) VALUES ('cli-A','Café Bernal','cafe','Cálido y cercano','Gastronomía')").bind().run();
  db.prepare("INSERT INTO clients (id,name,slug) VALUES ('cli-B','Estudio Vértice','vertice')").bind().run();
  db.prepare("INSERT INTO users (id,email,name,role) VALUES ('u-own','o@ag.com','Agus','owner')").bind().run();
  db.prepare("INSERT INTO users (id,email,name,role,client_id) VALUES ('u-cli','m@cafe.com','Marina','client','cli-A')").bind().run();

  cookies.owner = abrirSesion('u-own', 'tok-own');
  cookies.cliente = abrirSesion('u-cli', 'tok-cli');

  env = {
    DB: db, MEDIA: crearR2(),
    APP_URL: 'http://localhost', DEV_MODE: 'true',
    WEBHOOK_SECRET: 'secreto-compartido-con-n8n',
    ASSETS: { fetch: async () => new Response('<html></html>') },
    // Sin binding AI: probamos justamente la degradación.
  };
});

beforeEach(() => {
  RECIBIDOS = [];
  globalThis.fetch = async (url, opciones = {}) => {
    RECIBIDOS.push({
      url: String(url),
      cuerpo: opciones.body ? JSON.parse(opciones.body) : null,
      firma: opciones.headers?.['X-SAC-Firma'] ?? null,
      evento: opciones.headers?.['X-SAC-Evento'] ?? null,
      crudo: opciones.body,
    });
    if (RESPUESTA_WEBHOOK === 'timeout') throw new Error('network timeout');
    return new Response('ok', { status: RESPUESTA_WEBHOOK });
  };
});

afterEach(() => { globalThis.fetch = fetchOriginal; RESPUESTA_WEBHOOK = 200; });

// -------------------------------------------------------------

describe('Alta de automatizaciones', () => {
  test('crear una suscripta a un evento', async () => {
    const r = await pedir('/api/automatizaciones', {
      method: 'POST',
      body: {
        name: 'Avisar a Slack cuando aprueban contenido',
        trigger_type: 'event',
        event_name: 'contenido.aprobado',
        webhook_url: 'https://n8n.ejemplo.com/webhook/abc',
      },
    });
    assert.equal(r.status, 201);
    assert.equal(r.json.automatizacion.is_enabled, 1);
    globalThis.__auto = r.json.automatizacion.id;
  });

  test('un evento inexistente se rechaza', async () => {
    const r = await pedir('/api/automatizaciones', {
      method: 'POST',
      body: { name: 'X', trigger_type: 'event', event_name: 'cualquier.cosa',
              webhook_url: 'https://n8n.ejemplo.com/x' },
    });
    assert.equal(r.status, 400);
    assert.match(r.json.error, /Evento desconocido/);
  });

  test('un webhook por HTTP plano se rechaza', async () => {
    const r = await pedir('/api/automatizaciones', {
      method: 'POST',
      body: { name: 'Inseguro', trigger_type: 'event', event_name: 'contenido.aprobado',
              webhook_url: 'http://n8n.ejemplo.com/x' },
    });
    assert.equal(r.status, 400);
    assert.match(r.json.error, /HTTPS/);
  });

  test('un cliente NO puede ver ni crear automatizaciones', async () => {
    assert.equal((await como('cliente', () => pedir('/api/automatizaciones'))).status, 403);
  });
});

describe('Emisión de eventos y firma', () => {
  test('aprobar contenido dispara el webhook', async () => {
    const pieza = await pedir('/api/contenido', {
      method: 'POST',
      body: { client_id: 'cli-A', title: 'Reel del grano', format: 'reel', caption: 'Texto' },
    });
    await pedir(`/api/contenido/${pieza.json.pieza.id}/enviar`, { method: 'POST' });
    RECIBIDOS = [];

    await como('cliente', () => pedir('/api/portal/decidir', {
      method: 'POST',
      body: { entity_type: 'content_item', entity_id: pieza.json.pieza.id, decision: 'approved' },
    }));

    const webhook = RECIBIDOS.find((r) => r.url.includes('n8n.ejemplo.com'));
    assert.ok(webhook, 'debería haber disparado el webhook');
    assert.equal(webhook.cuerpo.evento, 'contenido.aprobado');
    assert.equal(webhook.cuerpo.datos.client_id, 'cli-A');
    assert.equal(webhook.cuerpo.datos.decidido_por, 'Marina');

    // beforeEach limpia RECIBIDOS: lo guardamos para el test de firma.
    globalThis.__webhook = webhook;
  });

  test('el cuerpo viaja firmado con HMAC-SHA256', () => {
    const webhook = globalThis.__webhook;
    assert.ok(webhook.firma, 'sin firma, cualquiera que adivine la URL puede hacerse pasar por la app');

    const esperada = createHmac('sha256', 'secreto-compartido-con-n8n')
      .update(webhook.crudo).digest('hex');
    assert.equal(webhook.firma, esperada, 'la firma no coincide con el cuerpo enviado');
  });

  test('la corrida quedó registrada como exitosa', async () => {
    const r = await pedir(`/api/automatizaciones/${globalThis.__auto}`);
    assert.ok(r.json.corridas.length > 0);
    assert.equal(r.json.corridas[0].status, 'success');
  });

  test('solo se disparan las automatizaciones del evento correcto', async () => {
    RECIBIDOS = [];
    const factura = await pedir('/api/finanzas/facturas', { method: 'POST', body: { client_id: 'cli-A' } });
    await pedir(`/api/finanzas/facturas/${factura.json.factura.id}/items`, {
      method: 'POST', body: { description: 'Servicio', quantity: 1, unit_price_cents: 100000 },
    });
    await pedir(`/api/finanzas/facturas/${factura.json.factura.id}`, {
      method: 'PATCH', body: { status: 'paid' },
    });

    const aSlack = RECIBIDOS.filter((r) => r.url.includes('n8n.ejemplo.com'));
    assert.equal(aSlack.length, 0,
      'la automatización de contenido no debería reaccionar a una factura');
  });
});

describe('UN WEBHOOK CAÍDO NO PUEDE ROMPER LA APP', () => {
  test('si el webhook devuelve 500, la aprobación funciona igual', async () => {
    RESPUESTA_WEBHOOK = 500;

    const pieza = await pedir('/api/contenido', {
      method: 'POST',
      body: { client_id: 'cli-A', title: 'Otra pieza', format: 'post', caption: 'Texto' },
    });
    await pedir(`/api/contenido/${pieza.json.pieza.id}/enviar`, { method: 'POST' });

    const r = await como('cliente', () => pedir('/api/portal/decidir', {
      method: 'POST',
      body: { entity_type: 'content_item', entity_id: pieza.json.pieza.id, decision: 'approved' },
    }));

    assert.equal(r.status, 200, 'un webhook caído no puede impedir que el cliente apruebe');

    const fila = db.prepare('SELECT approval_status FROM content_items WHERE id = ?')
      .bind(pieza.json.pieza.id).first();
    assert.equal(fila.approval_status, 'approved');
  });

  test('el error del webhook queda registrado', async () => {
    const r = await pedir(`/api/automatizaciones/${globalThis.__auto}`);
    const conError = r.json.corridas.find((c) => c.status === 'error');
    assert.ok(conError, 'el fallo tiene que quedar en el historial');
    assert.match(conError.error_message, /500/);
  });

  test('si el webhook hace timeout, tampoco rompe', async () => {
    RESPUESTA_WEBHOOK = 'timeout';

    const pieza = await pedir('/api/contenido', {
      method: 'POST',
      body: { client_id: 'cli-A', title: 'Tercera', format: 'post', caption: 'Texto' },
    });
    await pedir(`/api/contenido/${pieza.json.pieza.id}/enviar`, { method: 'POST' });

    const r = await como('cliente', () => pedir('/api/portal/decidir', {
      method: 'POST',
      body: { entity_type: 'content_item', entity_id: pieza.json.pieza.id, decision: 'approved' },
    }));
    assert.equal(r.status, 200);
  });

  test('el disparo de prueba informa el resultado', async () => {
    RESPUESTA_WEBHOOK = 200;
    const r = await pedir(`/api/automatizaciones/${globalThis.__auto}/probar`, { method: 'POST' });
    assert.equal(r.status, 200);
    assert.equal(r.json.disparadas, 1);
    assert.equal(r.json.ultima_corrida.status, 'success');
  });
});

describe('IA — degradación cuando no está disponible', () => {
  test('sin binding AI responde 200 con disponible:false, no un error', async () => {
    const pieza = await pedir('/api/contenido', {
      method: 'POST', body: { client_id: 'cli-A', title: 'Para caption', format: 'reel' },
    });

    const r = await pedir('/api/ia/caption', {
      method: 'POST', body: { content_item_id: pieza.json.pieza.id },
    });

    assert.equal(r.status, 200, 'que falte la IA no es un error del sistema');
    assert.equal(r.json.disponible, false);
    assert.match(r.json.sugerencia, /binding/);
    globalThis.__piezaIA = pieza.json.pieza.id;
  });

  test('lo mismo para hashtags y repurposing', async () => {
    for (const ruta of ['/api/ia/hashtags', '/api/ia/repurposing']) {
      const r = await pedir(ruta, { method: 'POST', body: { content_item_id: globalThis.__piezaIA } });
      assert.equal(r.status, 200);
      assert.equal(r.json.disponible, false);
    }
  });

  test('con IA simulada devuelve las opciones parseadas', async () => {
    env.AI = {
      run: async () => ({
        response: 'Primera opción de texto.\n---\nSegunda opción.\n---\nTercera opción.',
      }),
    };

    const r = await pedir('/api/ia/caption', {
      method: 'POST', body: { content_item_id: globalThis.__piezaIA, cantidad: 3 },
    });
    assert.equal(r.json.opciones.length, 3);
    assert.equal(r.json.opciones[0], 'Primera opción de texto.');

    delete env.AI;
  });

  test('si el modelo devuelve basura, se informa sin romper', async () => {
    env.AI = { run: async () => ({ response: '' }) };

    const r = await pedir('/api/ia/caption', {
      method: 'POST', body: { content_item_id: globalThis.__piezaIA },
    });
    assert.equal(r.status, 200);
    assert.equal(r.json.disponible, false);

    delete env.AI;
  });

  test('el repurposing extrae el JSON aunque venga envuelto en texto', async () => {
    env.AI = {
      run: async () => ({
        response: 'Claro, acá van mis propuestas:\n```json\n' +
          '[{"formato":"carousel","titulo":"Los 4 métodos","idea":"Una placa por método"},' +
          '{"formato":"inventado","titulo":"No válido","idea":"x"}]\n```\nEspero que sirvan.',
      }),
    };

    const r = await pedir('/api/ia/repurposing', {
      method: 'POST', body: { content_item_id: globalThis.__piezaIA },
    });
    assert.equal(r.json.propuestas.length, 1, 'debería descartar el formato inválido');
    assert.equal(r.json.propuestas[0].formato, 'carousel');

    delete env.AI;
  });

  test('un cliente NO puede usar la IA', async () => {
    const r = await como('cliente', () => pedir('/api/ia/caption', {
      method: 'POST', body: { content_item_id: globalThis.__piezaIA },
    }));
    assert.equal(r.status, 403);
  });
});

describe('Analytics', () => {
  before(async () => {
    const pieza = await pedir('/api/contenido', {
      method: 'POST', body: { client_id: 'cli-A', title: 'Reel medido', format: 'reel' },
    });
    globalThis.__medida = pieza.json.pieza.id;
    await pedir(`/api/contenido/${globalThis.__medida}`, {
      method: 'PATCH', body: { status: 'published' },
    });
  });

  test('cargar métricas de una pieza', async () => {
    const r = await pedir('/api/analytics/metricas', {
      method: 'POST',
      body: {
        content_item_id: globalThis.__medida,
        impressions: 12000, reach: 8000, likes: 620, comments: 45, saves: 130, shares: 25,
      },
    });
    assert.equal(r.status, 201);
  });

  test('el engagement se calcula sobre el alcance', async () => {
    const r = await pedir('/api/analytics');
    const p = r.json.piezas.find((x) => x.id === globalThis.__medida);

    assert.equal(p.interacciones, 820, '620 + 45 + 130 + 25');
    assert.equal(p.engagement_pct, 10.3, '820 / 8000 = 10.25% → 10.3');
  });

  test('el alcance no puede superar las impresiones', async () => {
    const r = await pedir('/api/analytics/metricas', {
      method: 'POST',
      body: { content_item_id: globalThis.__medida, impressions: 100, reach: 500 },
    });
    assert.equal(r.status, 400);
  });

  test('métricas negativas o decimales se rechazan', async () => {
    for (const valor of [-5, 12.5]) {
      const r = await pedir('/api/analytics/metricas', {
        method: 'POST', body: { content_item_id: globalThis.__medida, reach: valor },
      });
      assert.equal(r.status, 400);
    }
  });

  test('cada carga es una fila nueva: queda el historial', async () => {
    await pedir('/api/analytics/metricas', {
      method: 'POST',
      body: { content_item_id: globalThis.__medida, impressions: 15000, reach: 9500, likes: 700 },
    });

    const r = await pedir(`/api/analytics/pieza/${globalThis.__medida}`);
    assert.equal(r.json.historial.length, 2, 'debería guardar snapshots, no pisar el anterior');
  });

  test('el resumen usa la última captura de cada pieza', async () => {
    const r = await pedir('/api/analytics');
    const p = r.json.piezas.find((x) => x.id === globalThis.__medida);
    assert.equal(p.reach, 9500, 'debería tomar la captura más reciente');
  });

  test('sin métricas cargadas devuelve null, no cero', async () => {
    const r = await pedir('/api/analytics?cliente=cli-B');
    assert.equal(r.json.resumen.alcance_total, null,
      'un cero haría creer que midieron y dio cero');
  });

  test('el rendimiento por formato agrupa bien', async () => {
    const r = await pedir('/api/analytics/formatos?cliente=cli-A');
    const reel = r.json.formatos.find((f) => f.formato === 'reel');
    assert.ok(reel);
    assert.equal(reel.piezas, 1);
  });
});

describe('Resultados en el portal', () => {
  test('el cliente ve sus propios números', async () => {
    const r = await como('cliente', () => pedir('/api/portal/resultados'));
    assert.equal(r.status, 200);
    assert.ok(r.json.resumen.alcance_total > 0);
    assert.ok(r.json.mejores.length > 0);
  });

  test('el cliente B no ve nada del cliente A', async () => {
    db.prepare("INSERT INTO users (id,email,name,role,client_id) VALUES ('u-cliB','t@v.com','Tomás','client','cli-B')").bind().run();
    cookies.clienteB = abrirSesion('u-cliB', 'tok-cli-b');

    const r = await como('clienteB', () => pedir('/api/portal/resultados'));
    assert.equal(r.json.resumen.publicadas, 0, 'FUGA GRAVE: vio contenido de otro cliente');
    assert.equal(r.json.mejores.length, 0);
  });

  test('un cliente NO puede entrar a analytics interno', async () => {
    const r = await como('cliente', () => pedir('/api/analytics'));
    assert.equal(r.status, 403);
  });
});

describe('Reporte semanal', () => {
  test('el cron de los lunes arma y envía el resumen', async () => {
    const r = await ejecutarCron('0 9 * * 1', env);
    assert.equal(r.tarea, 'reporte_semanal');

    const cafe = r.enviados.find((e) => e.cliente === 'Café Bernal');
    assert.ok(cafe, 'Café Bernal tuvo actividad: debería recibir reporte');
    assert.equal(cafe.destinatarios, 1);
  });

  test('un cliente sin novedades no recibe mail', async () => {
    const r = await ejecutarCron('0 9 * * 1', env);
    assert.ok(!r.enviados.some((e) => e.cliente === 'Estudio Vértice'),
      'mandar "esta semana no hicimos nada" es peor que no mandar nada');
  });

  test('la notificación queda en el portal del cliente', () => {
    const n = db.prepare(
      "SELECT COUNT(*) AS n FROM notifications WHERE type = 'reporte_semanal'"
    ).bind().first().n;
    assert.ok(n > 0);
  });

  test('el mantenimiento diario purga corridas viejas', async () => {
    db.prepare(
      `INSERT INTO automation_runs (id, automation_id, status, started_at)
       VALUES ('run-viejo', ?, 'success', datetime('now','-60 days'))`
    ).bind(globalThis.__auto).run();

    await ejecutarCron('0 12 * * *', env);

    const sigue = db.prepare("SELECT COUNT(*) AS n FROM automation_runs WHERE id = 'run-viejo'")
      .bind().first().n;
    assert.equal(sigue, 0, 'sin purga, automation_runs crece sin techo');
  });
});
