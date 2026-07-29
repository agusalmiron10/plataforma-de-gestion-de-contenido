// =============================================================
//  TESTS FASE 5 — finanzas
// =============================================================
//  Acá lo que se rompe cuesta plata. Los tests cubren tres cosas:
//  que los números cierren al centavo, que la rentabilidad la vea
//  solo el owner, y que un borrador nunca llegue al cliente.
// =============================================================

import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

import { crearD1, crearR2 } from './helpers/d1.mjs';
import worker from '../src/index.js';

const RAIZ = new URL('..', import.meta.url).pathname;

let env, db;
const cookies = {};
let quien = 'owner';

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

before(() => {
  db = crearD1(join(RAIZ, 'schema.sql'));

  db.prepare("INSERT INTO clients (id,name,slug) VALUES ('cli-A','Café Bernal','cafe')").bind().run();
  db.prepare("INSERT INTO clients (id,name,slug) VALUES ('cli-B','Estudio Vértice','vertice')").bind().run();

  // Tarifas: 8.000 y 4.000 por hora (en centavos).
  db.prepare("INSERT INTO users (id,email,name,role,hourly_rate_cents) VALUES ('u-own','o@ag.com','Agus','owner',800000)").bind().run();
  db.prepare("INSERT INTO users (id,email,name,role,hourly_rate_cents) VALUES ('u-adm','a@ag.com','Admin','admin',600000)").bind().run();
  db.prepare("INSERT INTO users (id,email,name,role,hourly_rate_cents) VALUES ('u-mem','m@ag.com','Equipo','member',400000)").bind().run();
  db.prepare("INSERT INTO users (id,email,name,role) VALUES ('u-sin','s@ag.com','Sin tarifa','member')").bind().run();
  db.prepare("INSERT INTO users (id,email,name,role,client_id) VALUES ('u-cli','m@cafe.com','Marina','client','cli-A')").bind().run();

  cookies.owner = abrirSesion('u-own', 'tok-own');
  cookies.admin = abrirSesion('u-adm', 'tok-adm');
  cookies.miembro = abrirSesion('u-mem', 'tok-mem');
  cookies.cliente = abrirSesion('u-cli', 'tok-cli');

  env = { DB: db, MEDIA: crearR2(), APP_URL: 'http://localhost', DEV_MODE: 'true',
          ASSETS: { fetch: async () => new Response('<html></html>') } };
});

// -------------------------------------------------------------

describe('Numeración correlativa', () => {
  test('la primera factura del año arranca en 0001', async () => {
    const r = await pedir('/api/finanzas/facturas', {
      method: 'POST', body: { client_id: 'cli-A' },
    });
    assert.equal(r.status, 201);
    const anio = new Date().getUTCFullYear();
    assert.equal(r.json.factura.number, `${anio}-0001`);
    globalThis.__fac = r.json.factura.id;
  });

  test('la segunda sigue la serie', async () => {
    const r = await pedir('/api/finanzas/facturas', { method: 'POST', body: { client_id: 'cli-B' } });
    const anio = new Date().getUTCFullYear();
    assert.equal(r.json.factura.number, `${anio}-0002`);
  });

  test('las propuestas llevan su propia serie', async () => {
    const r = await pedir('/api/finanzas/propuestas', {
      method: 'POST',
      body: { client_id: 'cli-A', title: 'Rediseño de marca', total_cents: 45000000 },
    });
    const anio = new Date().getUTCFullYear();
    assert.equal(r.json.propuesta.number, `${anio}-0001`, 'la serie de propuestas es independiente');
    globalThis.__prop = r.json.propuesta.id;
  });
});

describe('Cálculo de totales — al centavo', () => {
  test('una línea simple suma bien', async () => {
    const r = await pedir(`/api/finanzas/facturas/${globalThis.__fac}/items`, {
      method: 'POST',
      body: { description: 'Producción de 12 piezas', quantity: 12, unit_price_cents: 2500000 },
    });
    assert.equal(r.status, 201);
    assert.equal(r.json.totales.subtotal_cents, 30000000, '12 × $25.000 = $300.000');
  });

  test('cantidades decimales se redondean al centavo', async () => {
    const r = await pedir(`/api/finanzas/facturas/${globalThis.__fac}/items`, {
      method: 'POST',
      body: { description: 'Horas extra', quantity: 2.5, unit_price_cents: 833333 },
    });
    // 2.5 × 833333 = 2083332.5 → 2083333 (redondeo al centavo)
    assert.equal(r.json.totales.subtotal_cents, 30000000 + 2083333);
  });

  test('el impuesto se calcula sobre el subtotal y redondea una sola vez', async () => {
    const r = await pedir(`/api/finanzas/facturas/${globalThis.__fac}/items`, {
      method: 'POST',
      body: { description: 'Ajuste', quantity: 1, unit_price_cents: 1, tasa_impuesto: 0.21 },
    });
    const sub = 30000000 + 2083333 + 1;
    assert.equal(r.json.totales.subtotal_cents, sub);
    assert.equal(r.json.totales.tax_cents, Math.round(sub * 0.21));
    assert.equal(r.json.totales.total_cents, sub + Math.round(sub * 0.21));
  });

  test('los totales no son float: nunca aparece un decimal', async () => {
    const r = await pedir(`/api/finanzas/facturas/${globalThis.__fac}`);
    for (const campo of ['subtotal_cents', 'tax_cents', 'total_cents']) {
      assert.ok(Number.isInteger(r.json.factura[campo]),
        `${campo} salió con decimales: ${r.json.factura[campo]}`);
    }
  });

  test('un monto con decimales se rechaza en el ingreso', async () => {
    const r = await pedir(`/api/finanzas/facturas/${globalThis.__fac}/items`, {
      method: 'POST', body: { description: 'Mal', quantity: 1, unit_price_cents: 1500.5 },
    });
    assert.equal(r.status, 400, 'los centavos tienen que ser enteros');
  });

  test('una cantidad negativa o cero se rechaza', async () => {
    for (const q of [0, -3]) {
      const r = await pedir(`/api/finanzas/facturas/${globalThis.__fac}/items`, {
        method: 'POST', body: { description: 'Mal', quantity: q, unit_price_cents: 100 },
      });
      assert.equal(r.status, 400);
    }
  });

  test('una línea sin descripción se rechaza', async () => {
    const r = await pedir(`/api/finanzas/facturas/${globalThis.__fac}/items`, {
      method: 'POST', body: { quantity: 1, unit_price_cents: 100 },
    });
    assert.equal(r.status, 400);
  });
});

describe('Ciclo de vida de una factura', () => {
  test('no se puede enviar una factura sin líneas', async () => {
    const vacia = await pedir('/api/finanzas/facturas', { method: 'POST', body: { client_id: 'cli-B' } });
    const r = await pedir(`/api/finanzas/facturas/${vacia.json.factura.id}/enviar`, { method: 'POST' });
    assert.equal(r.status, 400);
  });

  test('enviarla la saca de borrador', async () => {
    const r = await pedir(`/api/finanzas/facturas/${globalThis.__fac}/enviar`, { method: 'POST' });
    assert.equal(r.status, 200);
    const f = await pedir(`/api/finanzas/facturas/${globalThis.__fac}`);
    assert.equal(f.json.factura.status, 'sent');
  });

  test('no se puede enviar dos veces', async () => {
    const r = await pedir(`/api/finanzas/facturas/${globalThis.__fac}/enviar`, { method: 'POST' });
    assert.equal(r.status, 400);
  });

  test('marcarla cobrada sella la fecha de pago', async () => {
    const r = await pedir(`/api/finanzas/facturas/${globalThis.__fac}`, {
      method: 'PATCH', body: { status: 'paid' },
    });
    assert.ok(r.json.factura.paid_at, 'debería registrar paid_at');
  });

  test('una factura cobrada ya no admite líneas nuevas', async () => {
    const r = await pedir(`/api/finanzas/facturas/${globalThis.__fac}/items`, {
      method: 'POST', body: { description: 'Colado', quantity: 1, unit_price_cents: 999999 },
    });
    assert.equal(r.status, 400);
  });

  test('una factura vencida se marca sola en el listado', async () => {
    const vieja = await pedir('/api/finanzas/facturas', {
      method: 'POST',
      body: { client_id: 'cli-B', issue_date: '2026-01-01', due_date: '2026-02-01' },
    });
    await pedir(`/api/finanzas/facturas/${vieja.json.factura.id}/items`, {
      method: 'POST', body: { description: 'Servicio', quantity: 1, unit_price_cents: 5000000 },
    });
    await pedir(`/api/finanzas/facturas/${vieja.json.factura.id}/enviar`, { method: 'POST' });

    const lista = await pedir('/api/finanzas/facturas');
    const f = lista.json.facturas.find((x) => x.id === vieja.json.factura.id);
    assert.equal(f.vencida, 1, 'con vencimiento pasado debería marcarse como vencida');
  });
});

describe('Registro de horas', () => {
  test('cargar horas en decimal las convierte a minutos', async () => {
    const r = await pedir('/api/finanzas/horas', {
      method: 'POST',
      body: { client_id: 'cli-A', horas: 2.5, description: 'Edición de reels' },
    });
    assert.equal(r.status, 201);
    assert.equal(r.json.entrada.minutes, 150);
  });

  test('también acepta minutos directos', async () => {
    const r = await pedir('/api/finanzas/horas', {
      method: 'POST', body: { client_id: 'cli-A', minutes: 90, is_billable: false },
    });
    assert.equal(r.json.entrada.minutes, 90);
    assert.equal(r.json.entrada.is_billable, 0);
  });

  test('más de 24 horas en un día se rechaza', async () => {
    const r = await pedir('/api/finanzas/horas', {
      method: 'POST', body: { client_id: 'cli-A', horas: 25 },
    });
    assert.equal(r.status, 400);
  });

  test('cero o negativo se rechaza', async () => {
    for (const h of [0, -2]) {
      const r = await pedir('/api/finanzas/horas', { method: 'POST', body: { client_id: 'cli-A', horas: h } });
      assert.equal(r.status, 400);
    }
  });

  test('las horas se imputan siempre a quien las carga', async () => {
    const r = await como('miembro', () => pedir('/api/finanzas/horas', {
      method: 'POST',
      // Intenta imputárselas al owner.
      body: { client_id: 'cli-A', horas: 3, user_id: 'u-own' },
    }));
    assert.equal(r.json.entrada.user_id, 'u-mem',
      'no se pueden cargar horas a nombre de otra persona');
  });

  test('el total y los facturables se calculan aparte', async () => {
    const r = await pedir('/api/finanzas/horas?cliente=cli-A');
    assert.equal(r.json.total_horas, 7, '2.5 + 1.5 + 3 horas');
    assert.equal(r.json.total_facturables, 5.5, 'las 1.5 no facturables no cuentan');
  });

  test('nadie puede borrar las horas de otro (salvo el owner)', async () => {
    const mias = await como('miembro', () => pedir('/api/finanzas/horas', {
      method: 'POST', body: { client_id: 'cli-A', horas: 1 },
    }));
    const r = await como('admin', () =>
      pedir(`/api/finanzas/horas/${mias.json.entrada.id}`, { method: 'DELETE' }));
    assert.equal(r.status, 403);

    const propio = await como('miembro', () =>
      pedir(`/api/finanzas/horas/${mias.json.entrada.id}`, { method: 'DELETE' }));
    assert.equal(propio.status, 200, 'sí debería poder borrar las suyas');
  });
});

describe('Rentabilidad', () => {
  test('solo el owner puede verla', async () => {
    assert.equal((await como('admin',   () => pedir('/api/finanzas/rentabilidad'))).status, 403);
    assert.equal((await como('miembro', () => pedir('/api/finanzas/rentabilidad'))).status, 403);
    assert.equal((await pedir('/api/finanzas/rentabilidad')).status, 200);
  });

  test('el margen es lo cobrado menos el costo real de las horas', async () => {
    const r = await pedir('/api/finanzas/rentabilidad');
    const a = r.json.rentabilidad.find((x) => x.client_id === 'cli-A');

    // Cobrado: la factura que marcamos como pagada.
    const cobradoEsperado = 30000000 + 2083333 + 1 + Math.round((30000000 + 2083333 + 1) * 0.21);
    assert.equal(a.cobrado_cents, cobradoEsperado);

    // Horas: 2.5h + 1.5h del owner (8.000/h) + 3h del miembro (4.000/h)
    // = 4h × 800000 + 3h × 400000 = 3.200.000 + 1.200.000 = 4.400.000
    assert.equal(a.costo_cents, 4400000);
    assert.equal(a.margen_cents, cobradoEsperado - 4400000);
  });

  test('la tarifa efectiva dice cuánto te paga por hora en la práctica', async () => {
    const r = await pedir('/api/finanzas/rentabilidad');
    const a = r.json.rentabilidad.find((x) => x.client_id === 'cli-A');
    assert.equal(a.horas, 7);
    assert.ok(a.tarifa_efectiva_cents > 0);
  });

  test('avisa si hay horas de gente sin tarifa cargada', async () => {
    db.prepare(
      `INSERT INTO time_entries (id,user_id,client_id,minutes,entry_date)
       VALUES ('te-sin','u-sin','cli-A',120,date('now'))`
    ).bind().run();

    const r = await pedir('/api/finanzas/rentabilidad');
    assert.ok(r.json.advertencia, 'sin este aviso el margen se lee inflado');
    const a = r.json.rentabilidad.find((x) => x.client_id === 'cli-A');
    assert.ok(a.entradas_sin_tarifa > 0);
  });

  test('un cliente sin facturas no rompe el cálculo', async () => {
    const r = await pedir('/api/finanzas/rentabilidad');
    const b = r.json.rentabilidad.find((x) => x.client_id === 'cli-B');
    assert.equal(b.margen_pct, null, 'sin nada cobrado el porcentaje no existe, no es 0');
  });
});

describe('Retainers', () => {
  test('crear un abono mensual', async () => {
    const r = await pedir('/api/finanzas/retainers', {
      method: 'POST',
      body: { client_id: 'cli-A', name: 'Contenido mensual', monthly_hours: 20, monthly_amount_cents: 60000000 },
    });
    assert.equal(r.status, 201);
  });

  test('el consumo del mes se calcula contra las horas contratadas', async () => {
    const r = await pedir('/api/finanzas/retainers');
    const ret = r.json.retainers[0];
    assert.equal(ret.horas_mes, 9, '7h + 2h de la entrada sin tarifa');
    assert.equal(ret.pct_consumido, 45, '9 de 20 horas');
    assert.equal(ret.excedido, false);
  });

  test('marca cuando se pasó de las horas del abono', async () => {
    db.prepare(
      `INSERT INTO time_entries (id,user_id,client_id,minutes,entry_date)
       VALUES ('te-mucho','u-own','cli-A',900,date('now'))`
    ).bind().run();

    const r = await pedir('/api/finanzas/retainers');
    assert.equal(r.json.retainers[0].excedido, true, '24h sobre un abono de 20 debería marcar exceso');
  });
});

describe('Propuestas y el portal', () => {
  test('un borrador NO llega al cliente', async () => {
    const r = await como('cliente', () => pedir('/api/portal/facturas'));
    assert.ok(!r.json.propuestas.some((p) => p.id === globalThis.__prop),
      'FUGA: se expuso una propuesta en borrador');
  });

  test('enviarla la publica al portal', async () => {
    const r = await pedir(`/api/finanzas/propuestas/${globalThis.__prop}/enviar`, { method: 'POST' });
    assert.equal(r.status, 200);
    assert.equal(r.json.avisados, 1);

    const portal = await como('cliente', () => pedir('/api/portal/facturas'));
    assert.equal(portal.json.propuestas.length, 1);
  });

  test('el cliente acepta la propuesta y queda registrado', async () => {
    const r = await como('cliente', () => pedir('/api/portal/decidir', {
      method: 'POST',
      body: { entity_type: 'proposal', entity_id: globalThis.__prop, decision: 'approved' },
    }));
    assert.equal(r.status, 200);

    const fila = db.prepare("SELECT * FROM proposals WHERE id = ?").bind(globalThis.__prop).first();
    assert.equal(fila.status, 'accepted');
    assert.ok(fila.decided_at);

    const registro = db.prepare(
      "SELECT * FROM approvals WHERE entity_id = ? AND entity_type = 'proposal'"
    ).bind(globalThis.__prop).first();
    assert.equal(registro.decided_by, 'u-cli');
  });

  test('rechazar exige explicar por qué', async () => {
    const otra = await pedir('/api/finanzas/propuestas', {
      method: 'POST', body: { client_id: 'cli-A', title: 'Otra', total_cents: 100000 },
    });
    await pedir(`/api/finanzas/propuestas/${otra.json.propuesta.id}/enviar`, { method: 'POST' });

    const sinMotivo = await como('cliente', () => pedir('/api/portal/decidir', {
      method: 'POST',
      body: { entity_type: 'proposal', entity_id: otra.json.propuesta.id, decision: 'changes_requested' },
    }));
    assert.equal(sinMotivo.status, 400);

    const conMotivo = await como('cliente', () => pedir('/api/portal/decidir', {
      method: 'POST',
      body: {
        entity_type: 'proposal', entity_id: otra.json.propuesta.id,
        decision: 'changes_requested', comment: 'Se nos va de presupuesto',
      },
    }));
    assert.equal(conMotivo.status, 200);
  });

  test('el cliente ve sus facturas enviadas, no los borradores', async () => {
    const r = await como('cliente', () => pedir('/api/portal/facturas'));
    assert.ok(r.json.facturas.every((f) => f.status !== 'draft'),
      'FUGA: se expuso una factura en borrador');
    assert.ok(r.json.facturas.every((f) => f.client_id === 'cli-A'),
      'FUGA GRAVE: se expuso una factura de otro cliente');
  });

  test('un cliente NO puede entrar al módulo de finanzas', async () => {
    for (const ruta of ['/api/finanzas/facturas', '/api/finanzas/rentabilidad', '/api/finanzas/horas']) {
      const r = await como('cliente', () => pedir(ruta));
      assert.equal(r.status, 403, `FUGA: el portal accedió a ${ruta}`);
    }
  });

  test('un cliente NO puede crear facturas', async () => {
    const r = await como('cliente', () => pedir('/api/finanzas/facturas', {
      method: 'POST', body: { client_id: 'cli-A' },
    }));
    assert.equal(r.status, 403);
  });
});
