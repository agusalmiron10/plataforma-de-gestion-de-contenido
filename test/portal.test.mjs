// =============================================================
//  TESTS FASE 3 — portal del cliente
// =============================================================
//  El portal es la superficie más peligrosa del sistema: es la única
//  parte a la que entra alguien de afuera. Cada test de acá cubre una
//  vía por la que un cliente podría ver o tocar algo que no es suyo.
// =============================================================

import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

import { crearD1, crearR2 } from './helpers/d1.mjs';
import worker from '../src/index.js';

const RAIZ = new URL('..', import.meta.url).pathname;

let env, db, r2;
const cookies = {};
let quien = 'equipo';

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
  return {
    status: res.status,
    json: ct.includes('json') ? await res.json().catch(() => null) : null,
    headers: res.headers,
  };
}

/** Corre algo haciéndose pasar por otro usuario. */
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
  r2 = crearR2();

  db.prepare("INSERT INTO clients (id,name,slug,color_primary) VALUES ('cli-A','Café Bernal','cafe','#6F4E37')").bind().run();
  db.prepare("INSERT INTO clients (id,name,slug) VALUES ('cli-B','Estudio Vértice','vertice')").bind().run();

  db.prepare("INSERT INTO users (id,email,name,role) VALUES ('u-own','o@ag.com','Agus','owner')").bind().run();
  db.prepare("INSERT INTO users (id,email,name,role,client_id) VALUES ('u-A','marina@cafe.com','Marina','client','cli-A')").bind().run();
  db.prepare("INSERT INTO users (id,email,name,role,client_id) VALUES ('u-B','tomas@vertice.com','Tomás','client','cli-B')").bind().run();

  cookies.equipo = abrirSesion('u-own', 'tok-equipo');
  cookies.clienteA = abrirSesion('u-A', 'tok-cliente-a');
  cookies.clienteB = abrirSesion('u-B', 'tok-cliente-b');

  env = {
    DB: db, MEDIA: r2,
    APP_URL: 'http://localhost', DEV_MODE: 'true',
    ASSETS: { fetch: async () => new Response('<html>portal</html>') },
  };
});

// -------------------------------------------------------------

describe('El portal no da acceso al panel interno', () => {
  test('un cliente NO puede listar clientes', async () => {
    const r = await como('clienteA', () => pedir('/api/clientes'));
    assert.equal(r.status, 403, 'FUGA: el portal accedió al listado de clientes');
  });

  test('un cliente NO puede ver la biblioteca completa', async () => {
    const r = await como('clienteA', () => pedir('/api/assets'));
    assert.equal(r.status, 403);
  });

  test('un cliente NO puede ver el pipeline interno de contenido', async () => {
    const r = await como('clienteA', () => pedir('/api/contenido/pipeline'));
    assert.equal(r.status, 403);
  });

  test('un cliente NO puede ver las notas internas', async () => {
    const r = await como('clienteA', () => pedir('/api/notas'));
    assert.equal(r.status, 403);
  });

  test('un cliente NO puede crear entregables', async () => {
    const r = await como('clienteA', () => pedir('/api/entregables', {
      method: 'POST', body: { client_id: 'cli-A', title: 'Mío' },
    }));
    assert.equal(r.status, 403);
  });
});

describe('Flujo de aprobación de contenido', () => {
  test('el equipo crea una pieza', async () => {
    const r = await pedir('/api/contenido', {
      method: 'POST',
      body: { client_id: 'cli-A', title: 'Reel del grano', format: 'reel', caption: 'Cuarenta muestras.' },
    });
    assert.equal(r.status, 201);
    globalThis.__pieza = r.json.pieza.id;
  });

  test('antes de enviarla, el cliente NO la ve', async () => {
    const r = await como('clienteA', () => pedir('/api/portal/contenido'));
    assert.equal(r.json.piezas.length, 0,
      'FUGA: se expuso contenido que todavía no fue publicado al portal');
  });

  test('el cliente NO puede decidir sobre algo que no se le envió', async () => {
    const r = await como('clienteA', () => pedir('/api/portal/decidir', {
      method: 'POST',
      body: { entity_type: 'content_item', entity_id: globalThis.__pieza, decision: 'approved' },
    }));
    assert.ok(r.status === 400 || r.status === 404,
      'FUGA: se aprobó algo que nunca se envió a aprobación');
  });

  test('no se puede enviar una pieza sin guión ni caption', async () => {
    const vacia = await pedir('/api/contenido', {
      method: 'POST', body: { client_id: 'cli-A', title: 'Sin nada' },
    });
    const r = await pedir(`/api/contenido/${vacia.json.pieza.id}/enviar`, { method: 'POST' });
    assert.equal(r.status, 400);
  });

  test('el equipo la envía a aprobación', async () => {
    const r = await pedir(`/api/contenido/${globalThis.__pieza}/enviar`, { method: 'POST' });
    assert.equal(r.status, 200);
    assert.equal(r.json.avisados, 1, 'debería avisarle a Marina');
  });

  test('ahora sí el cliente la ve', async () => {
    const r = await como('clienteA', () => pedir('/api/portal/contenido'));
    assert.equal(r.json.piezas.length, 1);
    assert.equal(r.json.piezas[0].title, 'Reel del grano');
  });

  test('aparece en su lista de pendientes', async () => {
    const r = await como('clienteA', () => pedir('/api/portal/inicio'));
    assert.equal(r.json.pendientes.length, 1);
    assert.equal(r.json.cliente.name, 'Café Bernal');
    assert.equal(r.json.cliente.color_primary, '#6F4E37', 'el portal se pinta con la marca del cliente');
  });

  test('pedir cambios exige explicar qué cambiar', async () => {
    const r = await como('clienteA', () => pedir('/api/portal/decidir', {
      method: 'POST',
      body: { entity_type: 'content_item', entity_id: globalThis.__pieza, decision: 'changes_requested' },
    }));
    assert.equal(r.status, 400);
  });

  test('el cliente aprueba y queda registrado', async () => {
    const r = await como('clienteA', () => pedir('/api/portal/decidir', {
      method: 'POST',
      body: {
        entity_type: 'content_item', entity_id: globalThis.__pieza,
        decision: 'approved', comment: 'Me encanta, dale.',
      },
    }));
    assert.equal(r.status, 200);
    assert.equal(r.json.decision.decision, 'approved');
  });

  test('la decisión quedó en el registro inmutable con autor y fecha', () => {
    const fila = db.prepare(
      "SELECT * FROM approvals WHERE entity_id = ?"
    ).bind(globalThis.__pieza).first();

    assert.ok(fila, 'no se registró la aprobación');
    assert.equal(fila.decided_by, 'u-A');
    assert.equal(fila.decision, 'approved');
    assert.equal(fila.comment, 'Me encanta, dale.');
    assert.ok(fila.decided_at, 'sin timestamp no sirve como respaldo');
  });

  test('el equipo recibió la notificación', () => {
    const n = db.prepare(
      "SELECT * FROM notifications WHERE user_id = 'u-own' AND type = 'decision_cliente'"
    ).bind().first();
    assert.ok(n, 'el equipo no se enteró de la decisión');
    assert.match(n.title, /aprobó/);
  });

  test('no se puede decidir dos veces sobre lo mismo', async () => {
    const r = await como('clienteA', () => pedir('/api/portal/decidir', {
      method: 'POST',
      body: { entity_type: 'content_item', entity_id: globalThis.__pieza, decision: 'approved' },
    }));
    assert.equal(r.status, 400, 'debería rechazar: ya no está esperando decisión');
  });
});

describe('AISLAMIENTO ENTRE CLIENTES EN EL PORTAL', () => {
  test('el cliente B NO ve el contenido del cliente A', async () => {
    const r = await como('clienteB', () => pedir('/api/portal/contenido'));
    assert.equal(r.json.piezas.length, 0,
      'FUGA GRAVE: un cliente vio el contenido de otro');
  });

  test('el cliente B NO puede abrir la pieza de A por id directa', async () => {
    const r = await como('clienteB', () => pedir(`/api/portal/contenido/${globalThis.__pieza}`));
    assert.equal(r.status, 404, 'FUGA GRAVE: acceso directo por id salteó el aislamiento');
  });

  test('el cliente B NO puede aprobar lo de A', async () => {
    const r = await como('clienteB', () => pedir('/api/portal/decidir', {
      method: 'POST',
      body: { entity_type: 'content_item', entity_id: globalThis.__pieza, decision: 'approved' },
    }));
    assert.equal(r.status, 404, 'FUGA GRAVE: un cliente decidió sobre el trabajo de otro');
  });

  test('el cliente B NO puede forzar el cliente por query string', async () => {
    const r = await como('clienteB', () => pedir('/api/portal/inicio?cliente=cli-A'));
    assert.equal(r.json.cliente.id, 'cli-B',
      'FUGA GRAVE: se pudo cambiar de cliente pasando ?cliente=');
  });

  test('el cliente B NO ve los archivos de A', async () => {
    const r = await como('clienteB', () => pedir('/api/portal/archivos'));
    assert.equal(r.json.archivos.length, 0);
  });
});

describe('Entregables y comentarios anclados', () => {
  test('el equipo crea un entregable', async () => {
    const r = await pedir('/api/entregables', {
      method: 'POST', body: { client_id: 'cli-A', title: 'Mockup home', type: 'mockup' },
    });
    assert.equal(r.status, 201);
    assert.equal(r.json.entregable.current_version, 0);
    globalThis.__entregable = r.json.entregable.id;
  });

  test('no se puede enviar sin una versión cargada', async () => {
    const r = await pedir(`/api/entregables/${globalThis.__entregable}/enviar`, { method: 'POST' });
    assert.equal(r.status, 400);
  });

  test('cargar la v1', async () => {
    const r = await pedir(`/api/entregables/${globalThis.__entregable}/versiones`, {
      method: 'POST', body: { external_url: 'https://figma.com/file/abc', changelog: 'Primera propuesta' },
    });
    assert.equal(r.status, 201);
    assert.equal(r.json.version.version, 1);
  });

  test('cargar la v2 incrementa el número', async () => {
    const r = await pedir(`/api/entregables/${globalThis.__entregable}/versiones`, {
      method: 'POST', body: { external_url: 'https://figma.com/file/def', changelog: 'Ajustes de tipografía' },
    });
    assert.equal(r.json.version.version, 2);
  });

  test('enviar a aprobación lo publica al portal', async () => {
    const r = await pedir(`/api/entregables/${globalThis.__entregable}/enviar`, { method: 'POST' });
    assert.equal(r.status, 200);

    const visto = await como('clienteA', () => pedir('/api/portal/entregables'));
    assert.equal(visto.json.entregables.length, 1);
    assert.equal(visto.json.entregables[0].current_version, 2);
  });

  test('el cliente deja un comentario anclado a un punto de la imagen', async () => {
    const detalle = await como('clienteA', () =>
      pedir(`/api/portal/entregables/${globalThis.__entregable}`));
    const versionId = detalle.json.versiones[0].id;

    const r = await como('clienteA', () => pedir('/api/portal/comentarios', {
      method: 'POST',
      body: {
        entity_type: 'deliverable_version', entity_id: versionId,
        body: 'Este botón me queda muy chico', anchor_x: 0.42, anchor_y: 0.71,
      },
    }));
    assert.equal(r.status, 201);
    assert.equal(r.json.comentario.anchor_x, 0.42);
    assert.equal(r.json.comentario.is_internal, 0,
      'un comentario del portal nunca puede nacer interno');
  });

  test('las coordenadas fuera de rango se recortan a 0..1', async () => {
    const detalle = await como('clienteA', () =>
      pedir(`/api/portal/entregables/${globalThis.__entregable}`));
    const versionId = detalle.json.versiones[0].id;

    const r = await como('clienteA', () => pedir('/api/portal/comentarios', {
      method: 'POST',
      body: { entity_type: 'deliverable_version', entity_id: versionId,
              body: 'fuera de rango', anchor_x: 5, anchor_y: -3 },
    }));
    assert.equal(r.json.comentario.anchor_x, 1);
    assert.equal(r.json.comentario.anchor_y, 0);
  });

  test('un cliente NO puede marcar su comentario como interno', async () => {
    const detalle = await como('clienteA', () =>
      pedir(`/api/portal/entregables/${globalThis.__entregable}`));
    const versionId = detalle.json.versiones[0].id;

    const r = await como('clienteA', () => pedir('/api/portal/comentarios', {
      method: 'POST',
      body: { entity_type: 'deliverable_version', entity_id: versionId,
              body: 'intento interno', is_internal: true },
    }));
    assert.equal(r.json.comentario.is_internal, 0, 'FUGA: el portal creó un comentario interno');
  });

  test('los comentarios internos del equipo NO llegan al portal', async () => {
    const detalle = await pedir(`/api/entregables/${globalThis.__entregable}`);
    const versionId = detalle.json.versiones[0].id;

    // El equipo anota algo que el cliente no debe leer.
    db.prepare(
      `INSERT INTO comments (id,client_id,entity_type,entity_id,user_id,body,is_internal)
       VALUES ('com-int','cli-A','deliverable_version',?, 'u-own','Ojo que este cliente paga tarde',1)`
    ).bind(versionId).run();

    const delEquipo = await pedir(`/api/entregables/${globalThis.__entregable}`);
    assert.ok(delEquipo.json.comentarios.some((c) => c.id === 'com-int'),
      'el equipo sí debería ver su comentario interno');

    const delCliente = await como('clienteA', () =>
      pedir(`/api/portal/entregables/${globalThis.__entregable}`));
    assert.ok(!delCliente.json.comentarios.some((c) => c.id === 'com-int'),
      'FUGA GRAVE: el cliente leyó un comentario interno del equipo');
  });

  test('el cliente aprueba el entregable', async () => {
    const r = await como('clienteA', () => pedir('/api/portal/decidir', {
      method: 'POST',
      body: { entity_type: 'deliverable', entity_id: globalThis.__entregable, decision: 'approved' },
    }));
    assert.equal(r.status, 200);

    const estado = await pedir(`/api/entregables/${globalThis.__entregable}`);
    assert.equal(estado.json.entregable.status, 'approved');
  });

  test('una versión nueva reabre el ciclo', async () => {
    await pedir(`/api/entregables/${globalThis.__entregable}/versiones`, {
      method: 'POST', body: { external_url: 'https://figma.com/file/ghi' },
    });
    const estado = await pedir(`/api/entregables/${globalThis.__entregable}`);
    assert.equal(estado.json.entregable.status, 'draft',
      'una v3 debería volver a borrador hasta reenviarse');
  });
});

describe('Invitación de usuarios del portal', () => {
  test('el equipo invita a un contacto del cliente', async () => {
    const r = await pedir('/api/clientes/cli-B/usuarios', {
      method: 'POST', body: { email: 'nuevo@vertice.com', name: 'Sofía Riera' },
    });
    assert.equal(r.status, 201);
    assert.equal(r.json.usuario.role, 'client');
    assert.equal(r.json.usuario.client_id, 'cli-B');
    assert.match(r.json.dev_url, /\/entrar\?t=/);
  });

  test('un email inválido se rechaza', async () => {
    const r = await pedir('/api/clientes/cli-B/usuarios', {
      method: 'POST', body: { email: 'no-es-mail', name: 'X' },
    });
    assert.equal(r.status, 400);
  });

  test('un cliente NO puede invitar usuarios', async () => {
    const r = await como('clienteA', () => pedir('/api/clientes/cli-A/usuarios', {
      method: 'POST', body: { email: 'amigo@gmail.com', name: 'Amigo' },
    }));
    assert.equal(r.status, 403, 'FUGA: el portal pudo dar de alta usuarios');
  });
});

describe('Previsualización del portal por el equipo', () => {
  test('el equipo puede ver el portal de cualquier cliente con ?cliente=', async () => {
    const r = await pedir('/api/portal/inicio?cliente=cli-A');
    assert.equal(r.status, 200);
    assert.equal(r.json.cliente.name, 'Café Bernal');
  });

  test('sin ?cliente= el equipo recibe un error claro', async () => {
    const r = await pedir('/api/portal/inicio');
    assert.equal(r.status, 400);
  });
});

describe('El portal se sirve como SPA propia', () => {
  test('/portal devuelve HTML', async () => {
    const r = await como('clienteA', () => pedir('/portal'));
    assert.equal(r.status, 200);
  });
});
