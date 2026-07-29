// =============================================================
//  TESTS FASE 4 — sitios, uptime, vencimientos y deploys
// =============================================================
//  Lo más delicado acá no es que el chequeo funcione, sino que
//  avise SOLO cuando el estado cambia. Un aviso cada 5 minutos con
//  un sitio caído hace que silencies las alertas — y ahí dejaron de servir.
// =============================================================

import { test, describe, before, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

import { crearD1, crearR2 } from './helpers/d1.mjs';
import worker, { ejecutarCron } from '../src/index.js';

const RAIZ = new URL('..', import.meta.url).pathname;

let env, db;
const cookies = {};
let quien = 'equipo';

// Reemplazamos fetch para simular sitios que responden o se caen.
const fetchOriginal = globalThis.fetch;
let RESPUESTAS = {};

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
    { waitUntil: () => {} }
  );
  const ct = res.headers.get('content-type') ?? '';
  return { status: res.status, json: ct.includes('json') ? await res.json().catch(() => null) : null };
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

const notificaciones = (tipo) => db
  .prepare('SELECT COUNT(*) AS n FROM notifications WHERE type = ?').bind(tipo).first().n;

before(() => {
  db = crearD1(join(RAIZ, 'schema.sql'));

  db.prepare("INSERT INTO clients (id,name,slug) VALUES ('cli-A','Estudio Vértice','vertice')").bind().run();
  db.prepare("INSERT INTO clients (id,name,slug) VALUES ('cli-B','Café Bernal','cafe')").bind().run();
  db.prepare("INSERT INTO users (id,email,name,role) VALUES ('u-own','o@ag.com','Agus','owner')").bind().run();
  db.prepare("INSERT INTO users (id,email,name,role,client_id) VALUES ('u-A','t@v.com','Tomás','client','cli-A')").bind().run();
  db.prepare("INSERT INTO users (id,email,name,role,client_id) VALUES ('u-B','m@c.com','Marina','client','cli-B')").bind().run();

  cookies.equipo = abrirSesion('u-own', 'tok-equipo');
  cookies.clienteA = abrirSesion('u-A', 'tok-a');
  cookies.clienteB = abrirSesion('u-B', 'tok-b');

  env = { DB: db, MEDIA: crearR2(), APP_URL: 'http://localhost', DEV_MODE: 'true',
          ASSETS: { fetch: async () => new Response('<html></html>') } };
});

beforeEach(() => {
  globalThis.fetch = async (url) => {
    const host = new URL(String(url)).hostname;
    const r = RESPUESTAS[host];
    if (r === 'timeout') throw new Error('network timeout');
    return new Response('ok', { status: r ?? 200 });
  };
});

afterEach(() => { globalThis.fetch = fetchOriginal; });

// -------------------------------------------------------------

describe('Alta de sitios', () => {
  test('crear un sitio normaliza el dominio', async () => {
    const r = await pedir('/api/web', {
      method: 'POST',
      body: {
        client_id: 'cli-A', domain: 'https://www.EstudioVertice.com/inicio',
        registrar: 'NIC.ar', hosting_provider: 'Cloudflare Pages', stack: 'Astro + Tailwind',
      },
    });
    assert.equal(r.status, 201);
    assert.equal(r.json.sitio.domain, 'estudiovertice.com',
      'debería sacar protocolo, www y path');
    assert.equal(r.json.sitio.monitoring_enabled, 1, 'el monitoreo arranca encendido');
    globalThis.__sitio = r.json.sitio.id;
  });

  test('un dominio inválido se rechaza', async () => {
    for (const malo of ['no-es-dominio', 'http://', 'espacios .com', '']) {
      const r = await pedir('/api/web', { method: 'POST', body: { client_id: 'cli-A', domain: malo } });
      assert.equal(r.status, 400, `debería rechazar ${JSON.stringify(malo)}`);
    }
  });

  test('no se puede crear un sitio para un cliente inexistente', async () => {
    const r = await pedir('/api/web', {
      method: 'POST', body: { client_id: 'no-existe', domain: 'x.com' },
    });
    assert.equal(r.status, 404);
  });
});

describe('Monitoreo y transiciones de estado', () => {
  test('el primer chequeo registra pero NO avisa', async () => {
    RESPUESTAS['estudiovertice.com'] = 200;
    const antes = notificaciones('sitio_caido');

    const r = await ejecutarCron('*/5 * * * *', env);
    assert.equal(r.chequeados, 1);
    assert.equal(r.caidos, 0);
    assert.equal(notificaciones('sitio_caido'), antes, 'no debería avisar en el primer chequeo');
  });

  test('el chequeo quedó guardado en el historial', () => {
    const n = db.prepare('SELECT COUNT(*) AS n FROM uptime_checks').bind().first().n;
    assert.equal(n, 1);
  });

  test('cuando el sitio se cae, avisa una vez', async () => {
    RESPUESTAS['estudiovertice.com'] = 503;
    const r = await ejecutarCron('*/5 * * * *', env);

    assert.equal(r.caidos, 1);
    assert.equal(notificaciones('sitio_caido'), 1, 'debería avisar al caerse');
  });

  test('si sigue caído NO vuelve a avisar', async () => {
    RESPUESTAS['estudiovertice.com'] = 503;
    await ejecutarCron('*/5 * * * *', env);
    await ejecutarCron('*/5 * * * *', env);

    assert.equal(notificaciones('sitio_caido'), 1,
      'FALLA DE DISEÑO: avisar en cada chequeo hace que silencies las alertas');
  });

  test('un timeout también cuenta como caída', async () => {
    RESPUESTAS['estudiovertice.com'] = 'timeout';
    await ejecutarCron('*/5 * * * *', env);

    const ultimo = db.prepare(
      'SELECT * FROM uptime_checks ORDER BY rowid DESC LIMIT 1'
    ).bind().first();
    assert.equal(ultimo.is_up, 0);
    assert.equal(ultimo.status_code, 0, 'un fallo de red se registra como código 0');
  });

  test('cuando vuelve a andar, avisa la recuperación', async () => {
    RESPUESTAS['estudiovertice.com'] = 200;
    await ejecutarCron('*/5 * * * *', env);

    assert.equal(notificaciones('sitio_recuperado'), 1);
  });

  test('el porcentaje de disponibilidad se calcula sobre el historial', async () => {
    const r = await pedir('/api/web');
    const sitio = r.json.sitios[0];
    assert.ok(sitio.uptime_30d !== null);
    assert.ok(sitio.uptime_30d > 0 && sitio.uptime_30d < 100,
      `con caídas y recuperaciones debería estar entre 0 y 100, dio ${sitio.uptime_30d}`);
  });

  test('un sitio con monitoreo apagado no se chequea', async () => {
    await pedir(`/api/web/${globalThis.__sitio}`, { method: 'PATCH', body: { monitoring_enabled: false } });
    const r = await ejecutarCron('*/5 * * * *', env);
    assert.equal(r.chequeados, 0);

    await pedir(`/api/web/${globalThis.__sitio}`, { method: 'PATCH', body: { monitoring_enabled: true } });
  });

  test('el chequeo manual usa el mismo camino que el cron', async () => {
    RESPUESTAS['estudiovertice.com'] = 200;
    const r = await pedir(`/api/web/${globalThis.__sitio}/chequear`, { method: 'POST' });
    assert.equal(r.status, 200);
    assert.equal(r.json.resultado.isUp, true);
  });
});

describe('Vencimientos', () => {
  before(() => {
    // Vencen exactamente en 30 y en 7 días.
    db.prepare(
      `UPDATE web_properties SET domain_expires_at = date('now','+30 days'),
                                 ssl_expires_at   = date('now','+7 days') WHERE id = ?`
    ).bind(globalThis.__sitio).run();
  });

  test('aparecen en la lista de próximos vencimientos', async () => {
    const r = await pedir('/api/web');
    assert.equal(r.json.vencimientos.length, 2);
    const ssl = r.json.vencimientos.find((v) => v.tipo === 'ssl');
    assert.equal(ssl.dias, 7);
  });

  test('el cron diario avisa en las ventanas exactas', async () => {
    const r = await ejecutarCron('0 12 * * *', env);
    assert.equal(r.avisos.length, 2, 'debería avisar del dominio (30d) y del SSL (7d)');
    assert.equal(notificaciones('vencimiento'), 2);
  });

  test('al día siguiente ya no repite los mismos avisos', async () => {
    // Corrido de nuevo sin que cambien las fechas, las ventanas exactas
    // (30/14/7/1) hacen que solo vuelva a coincidir en el próximo hito.
    const antes = notificaciones('vencimiento');
    db.prepare(
      `UPDATE web_properties SET domain_expires_at = date('now','+29 days'),
                                 ssl_expires_at   = date('now','+6 days') WHERE id = ?`
    ).bind(globalThis.__sitio).run();

    await ejecutarCron('0 12 * * *', env);
    assert.equal(notificaciones('vencimiento'), antes,
      'con 29 y 6 días no toca ninguna ventana: no debería avisar');
  });
});

describe('Deploys y changelog', () => {
  test('registrar un deploy a producción lo hace visible al cliente', async () => {
    const r = await pedir(`/api/web/${globalThis.__sitio}/deploys`, {
      method: 'POST',
      body: { environment: 'production', version: 'v1.2.0', changelog: 'Nueva sección de obras' },
    });
    assert.equal(r.status, 201);
    assert.equal(r.json.deploy.visible_to_client, 1);
  });

  test('un deploy a staging NO se le muestra al cliente', async () => {
    const r = await pedir(`/api/web/${globalThis.__sitio}/deploys`, {
      method: 'POST',
      body: { environment: 'staging', version: 'v1.3.0-rc1', changelog: 'Pruebas internas' },
    });
    assert.equal(r.json.deploy.visible_to_client, 0);

    const portal = await como('clienteA', () => pedir('/api/portal/web'));
    assert.equal(portal.json.changelog.length, 1, 'FUGA: el cliente vio un deploy de staging');
    assert.equal(portal.json.changelog[0].version, 'v1.2.0');
  });

  test('un ambiente inválido se rechaza', async () => {
    const r = await pedir(`/api/web/${globalThis.__sitio}/deploys`, {
      method: 'POST', body: { environment: 'produccion-real' },
    });
    assert.equal(r.status, 400);
  });
});

describe('El portal ve el estado, no las tripas', () => {
  test('el cliente ve si su sitio anda y su disponibilidad', async () => {
    const r = await como('clienteA', () => pedir('/api/portal/web'));
    assert.equal(r.status, 200);
    assert.equal(r.json.sitios.length, 1);
    assert.equal(r.json.sitios[0].esta_arriba, true);
    assert.ok(r.json.sitios[0].uptime_30d !== undefined);
  });

  test('el cliente NO ve registrar, repo ni staging', async () => {
    const r = await como('clienteA', () => pedir('/api/portal/web'));
    const sitio = r.json.sitios[0];

    for (const campo of ['registrar', 'repo_url', 'staging_url', 'hosting_provider', 'stack']) {
      assert.equal(sitio[campo], undefined,
        `FUGA: el portal expuso "${campo}", que es información interna`);
    }
  });

  test('el cliente B NO ve el sitio del cliente A', async () => {
    const r = await como('clienteB', () => pedir('/api/portal/web'));
    assert.equal(r.json.sitios.length, 0, 'FUGA GRAVE: un cliente vio el sitio de otro');
    assert.equal(r.json.changelog.length, 0);
  });

  test('un cliente NO puede entrar al módulo web interno', async () => {
    const r = await como('clienteA', () => pedir('/api/web'));
    assert.equal(r.status, 403);
  });

  test('un cliente NO puede registrar deploys', async () => {
    const r = await como('clienteA', () => pedir(`/api/web/${globalThis.__sitio}/deploys`, {
      method: 'POST', body: { environment: 'production', changelog: 'hackeado' },
    }));
    assert.equal(r.status, 403);
  });
});

describe('Robustez del cron', () => {
  test('la purga borra el historial viejo y deja el reciente', async () => {
    db.prepare(
      `INSERT INTO uptime_checks (id, web_property_id, is_up, checked_at)
       VALUES ('viejo', ?, 1, datetime('now','-100 days'))`
    ).bind(globalThis.__sitio).run();

    const r = await ejecutarCron('0 12 * * *', env);
    assert.ok(r.chequeos_borrados >= 1);

    const sigue = db.prepare("SELECT COUNT(*) AS n FROM uptime_checks WHERE id = 'viejo'")
      .bind().first().n;
    assert.equal(sigue, 0);

    const recientes = db.prepare('SELECT COUNT(*) AS n FROM uptime_checks').bind().first().n;
    assert.ok(recientes > 0, 'no debería borrar el historial reciente');
  });

  test('un cron desconocido no rompe: hace la limpieza básica', async () => {
    const r = await ejecutarCron('0 3 * * 1', env);
    assert.equal(r.tarea, 'limpieza');
  });

  test('si un sitio explota, el cron sigue con los demás', async () => {
    await pedir('/api/web', {
      method: 'POST', body: { client_id: 'cli-B', domain: 'cafebernal.com' },
    });
    RESPUESTAS['estudiovertice.com'] = 'timeout';
    RESPUESTAS['cafebernal.com'] = 200;

    const r = await ejecutarCron('*/5 * * * *', env);
    assert.equal(r.chequeados, 2, 'un sitio caído no debe abortar el resto del barrido');
  });
});
