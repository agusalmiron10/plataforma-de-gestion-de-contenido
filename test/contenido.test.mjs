// =============================================================
//  TESTS FASE 2 — contenido, assets y aislamiento de archivos
// =============================================================
//  El test crítico acá es el de archivos: si un cliente puede
//  descargar el video de otro, todo lo demás da igual.
// =============================================================

import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';

import { crearD1, crearR2 } from './helpers/d1.mjs';
import worker from '../src/index.js';

const RAIZ = new URL('..', import.meta.url).pathname;

let env, db, r2;
let cookieOwner = '';
let cookieCliente = '';
let cookieActual = () => cookieOwner;

async function pedir(ruta, opciones = {}) {
  const esForm = opciones.form instanceof FormData;
  const res = await worker.fetch(
    new Request(`http://localhost${ruta}`, {
      method: opciones.method ?? 'GET',
      headers: {
        ...(esForm ? {} : { 'Content-Type': 'application/json' }),
        ...(cookieActual() ? { Cookie: cookieActual() } : {}),
      },
      body: esForm ? opciones.form : opciones.body ? JSON.stringify(opciones.body) : undefined,
      redirect: 'manual',
    }),
    env,
    { waitUntil: () => {} }
  );

  const ct = res.headers.get('content-type') ?? '';
  let json = null, buffer = null;
  if (ct.includes('json')) json = await res.json().catch(() => null);
  else buffer = new Uint8Array(await res.arrayBuffer());

  return { status: res.status, json, buffer, headers: res.headers };
}

/** Crea una sesión válida directamente en la base, sin pasar por el mail. */
function abrirSesion(userId, token) {
  const hash = hashSync(token);
  db.prepare(
    "INSERT INTO sessions (id,user_id,token_hash,expires_at) VALUES (?,?,?,datetime('now','+1 day'))"
  ).bind(`ses-${userId}`, userId, hash).run();
  return `sac_session=${token}`;
}

// SHA-256 sincrónico usando node:crypto (la app usa Web Crypto async, mismo algoritmo).
import { createHash } from 'node:crypto';
const hashSync = (t) => createHash('sha256').update(t).digest('hex');

before(() => {
  db = crearD1(join(RAIZ, 'schema.sql'));
  r2 = crearR2();

  db.prepare("INSERT INTO clients (id,name,slug) VALUES ('cli-A','Cliente A','cli-a')").bind().run();
  db.prepare("INSERT INTO clients (id,name,slug) VALUES ('cli-B','Cliente B','cli-b')").bind().run();
  db.prepare("INSERT INTO users (id,email,name,role) VALUES ('u-own','o@ag.com','Dueño','owner')").bind().run();
  db.prepare(
    "INSERT INTO users (id,email,name,role,client_id) VALUES ('u-cliB','b@b.com','Beto','client','cli-B')"
  ).bind().run();

  cookieOwner = abrirSesion('u-own', 'token-owner-secreto');
  cookieCliente = abrirSesion('u-cliB', 'token-cliente-secreto');

  env = {
    DB: db,
    MEDIA: r2,
    APP_URL: 'http://localhost',
    DEV_MODE: 'true',
    ASSETS: { fetch: async () => new Response('<html>app</html>') },
  };
});

// -------------------------------------------------------------

describe('Cuentas de redes', () => {
  test('crear una cuenta de Instagram', async () => {
    const r = await pedir('/api/cuentas', {
      method: 'POST',
      body: { client_id: 'cli-A', network: 'instagram', handle: '@cafebernal' },
    });
    assert.equal(r.status, 201);
    assert.equal(r.json.cuenta.handle, 'cafebernal', 'debería sacar la arroba');
    globalThis.__cuenta = r.json.cuenta.id;
  });

  test('una red inexistente se rechaza', async () => {
    const r = await pedir('/api/cuentas', {
      method: 'POST',
      body: { client_id: 'cli-A', network: 'myspace', handle: 'x' },
    });
    assert.equal(r.status, 400);
  });
});

describe('Piezas de contenido', () => {
  test('crear una pieza', async () => {
    const r = await pedir('/api/contenido', {
      method: 'POST',
      body: {
        client_id: 'cli-A', title: 'Reel: cómo elegimos el grano',
        format: 'reel', social_account_id: globalThis.__cuenta,
        hook: 'Nadie te cuenta esto del café',
        scheduled_at: '2026-08-14 10:00:00',
      },
    });
    assert.equal(r.status, 201);
    assert.equal(r.json.pieza.status, 'idea');
    assert.equal(r.json.pieza.visible_to_client, 0, 'no debe nacer publicada al portal');
    globalThis.__pieza = r.json.pieza.id;
  });

  test('un formato inválido se rechaza', async () => {
    const r = await pedir('/api/contenido', {
      method: 'POST', body: { client_id: 'cli-A', title: 'X', format: 'tiktokazo' },
    });
    assert.equal(r.status, 400);
  });

  test('el calendario filtra por mes', async () => {
    const agosto = await pedir('/api/contenido?mes=2026-08');
    assert.equal(agosto.json.piezas.length, 1);

    const septiembre = await pedir('/api/contenido?mes=2026-09');
    assert.equal(septiembre.json.piezas.length, 0);
  });

  test('un mes mal formado da 400', async () => {
    const r = await pedir('/api/contenido?mes=agosto');
    assert.equal(r.status, 400);
  });

  test('el pipeline agrupa por estado', async () => {
    const r = await pedir('/api/contenido/pipeline');
    assert.equal(r.json.columnas.idea.length, 1);
    assert.equal(r.json.columnas.published.length, 0);
  });

  test('pasar a "published" sella la fecha sola', async () => {
    const r = await pedir(`/api/contenido/${globalThis.__pieza}`, {
      method: 'PATCH', body: { status: 'published' },
    });
    assert.ok(r.json.pieza.published_at, 'debería registrar published_at');
    await pedir(`/api/contenido/${globalThis.__pieza}`, { method: 'PATCH', body: { status: 'idea' } });
  });

  test('la pieza trae el nombre de la cuenta y la red', async () => {
    const r = await pedir(`/api/contenido/${globalThis.__pieza}`);
    assert.equal(r.json.pieza.network, 'instagram');
    assert.equal(r.json.pieza.handle, 'cafebernal');
  });
});

describe('Repurposing', () => {
  test('derivar crea una hija vinculada al padre', async () => {
    const r = await pedir(`/api/contenido/${globalThis.__pieza}/derivar`, {
      method: 'POST', body: { format: 'carousel' },
    });
    assert.equal(r.status, 201);
    assert.equal(r.json.pieza.parent_id, globalThis.__pieza);
    assert.equal(r.json.pieza.format, 'carousel');
    assert.equal(r.json.pieza.status, 'idea', 'la derivada arranca su propio ciclo');
    assert.equal(r.json.pieza.hook, 'Nadie te cuenta esto del café', 'hereda el material de origen');
  });

  test('el padre muestra sus derivadas', async () => {
    const r = await pedir(`/api/contenido/${globalThis.__pieza}`);
    assert.equal(r.json.derivadas.length, 1);
    assert.equal(r.json.derivadas[0].format, 'carousel');
  });
});

describe('Subida de archivos a R2', () => {
  test('subir una imagen', async () => {
    const form = new FormData();
    form.append('file', new File([new Uint8Array([137, 80, 78, 71, 1, 2, 3])], 'foto.png', { type: 'image/png' }));
    form.append('client_id', 'cli-A');
    form.append('content_item_id', globalThis.__pieza);

    const r = await pedir('/api/assets', { method: 'POST', form });
    assert.equal(r.status, 201);
    assert.equal(r.json.archivo.kind, 'image', 'debería inferir el tipo del mime');
    assert.equal(r.json.archivo.size_bytes, 7);
    assert.match(r.json.archivo.r2_key, /^clients\/cli-A\//, 'la clave debe incluir el cliente');
    globalThis.__asset = r.json.archivo.id;
  });

  test('el objeto quedó realmente en R2', () => {
    assert.equal(r2._objetos.size, 1);
  });

  test('un tipo de archivo no permitido se rechaza', async () => {
    const form = new FormData();
    form.append('file', new File(['#!/bin/sh'], 'malo.sh', { type: 'application/x-sh' }));
    form.append('client_id', 'cli-A');
    const r = await pedir('/api/assets', { method: 'POST', form });
    assert.equal(r.status, 400);
    assert.match(r.json.error, /no permitido/);
  });

  test('un archivo vacío se rechaza', async () => {
    const form = new FormData();
    form.append('file', new File([], 'vacio.png', { type: 'image/png' }));
    form.append('client_id', 'cli-A');
    const r = await pedir('/api/assets', { method: 'POST', form });
    assert.equal(r.status, 400);
  });

  test('no se puede subir a un cliente inexistente', async () => {
    const form = new FormData();
    form.append('file', new File(['x'], 'a.png', { type: 'image/png' }));
    form.append('client_id', 'no-existe');
    const r = await pedir('/api/assets', { method: 'POST', form });
    assert.equal(r.status, 404);
  });

  test('el archivo se sirve con su content-type', async () => {
    const r = await pedir(`/api/assets/${globalThis.__asset}/archivo`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'image/png');
    assert.match(r.headers.get('cache-control'), /private/, 'nunca cachear archivos de clientes en proxies');
    assert.equal(r.buffer.length, 7);
  });

  test('?descargar=1 lo devuelve como adjunto', async () => {
    const r = await pedir(`/api/assets/${globalThis.__asset}/archivo?descargar=1`);
    assert.match(r.headers.get('content-disposition'), /^attachment/);
  });

  test('la pieza lista sus archivos', async () => {
    const r = await pedir(`/api/contenido/${globalThis.__pieza}`);
    assert.equal(r.json.archivos.length, 1);
    assert.equal(r.json.archivos[0].filename, 'foto.png');
  });

  test('el uso de almacenamiento se calcula por cliente', async () => {
    const r = await pedir('/api/assets/uso');
    const a = r.json.uso.find((u) => u.client_id === 'cli-A');
    assert.equal(a.archivos, 1);
    assert.equal(a.bytes, 7);
  });
});

describe('AISLAMIENTO DE ARCHIVOS — lo crítico', () => {
  test('un cliente NO puede descargar el archivo de otro cliente', async () => {
    cookieActual = () => cookieCliente;          // ahora somos Beto, del Cliente B
    const r = await pedir(`/api/assets/${globalThis.__asset}/archivo`);
    cookieActual = () => cookieOwner;

    // 403 = lo frena el guard de rol; 404 = lo frena el scope de datos.
    // Cualquiera de los dos sirve: lo que NO puede pasar es un 200.
    assert.ok(r.status === 403 || r.status === 404,
      `FUGA GRAVE: un cliente descargó el archivo de otro (status ${r.status})`);
    assert.equal(r.buffer, null, 'FUGA GRAVE: se devolvió contenido binario');
  });

  test('defensa en profundidad: el scope de datos bloquea aunque el guard de rol no esté', async () => {
    // Prueba la capa de datos directo, sin pasar por las rutas. Si mañana
    // alguien abre /api/assets al portal (Fase 3), esto tiene que seguir frenando.
    const { scopedGet } = await import('../src/db/query.js');
    const scopeDeBeto = {
      userId: 'u-cliB', role: 'client', clientId: 'cli-B',
      onlyVisible: true, projectIds: null,
    };
    const fila = await scopedGet(db, scopeDeBeto, 'assets', globalThis.__asset);
    assert.equal(fila, null, 'FUGA GRAVE: la capa de datos expuso un archivo ajeno');
  });

  test('un cliente NO ve archivos ajenos en la biblioteca', async () => {
    cookieActual = () => cookieCliente;
    const r = await pedir('/api/assets');
    cookieActual = () => cookieOwner;

    // El portal ni siquiera tiene acceso a estas rutas todavía (requireStaff).
    assert.ok(r.status === 403 || (r.json?.archivos ?? []).length === 0,
      'FUGA: la biblioteca expuso archivos de otro cliente');
  });

  test('un cliente NO puede ver contenido de otro cliente', async () => {
    cookieActual = () => cookieCliente;
    const r = await pedir(`/api/contenido/${globalThis.__pieza}`);
    cookieActual = () => cookieOwner;

    assert.ok(r.status === 403 || r.status === 404,
      'FUGA: se expuso una pieza de contenido ajena');
  });

  test('sin sesión no se accede a ningún archivo', async () => {
    cookieActual = () => '';
    const r = await pedir(`/api/assets/${globalThis.__asset}/archivo`);
    cookieActual = () => cookieOwner;
    assert.equal(r.status, 401);
  });
});

describe('Borrado de archivos', () => {
  test('borrar quita el objeto de R2 y marca la fila', async () => {
    const antes = r2._objetos.size;
    const r = await pedir(`/api/assets/${globalThis.__asset}`, { method: 'DELETE' });
    assert.equal(r.status, 200);
    assert.equal(r2._objetos.size, antes - 1, 'el objeto debería salir de R2');
  });

  test('el archivo borrado ya no aparece en la biblioteca', async () => {
    const r = await pedir('/api/assets');
    assert.equal(r.json.archivos.length, 0);
  });

  test('pedir un archivo borrado da 404', async () => {
    const r = await pedir(`/api/assets/${globalThis.__asset}/archivo`);
    assert.equal(r.status, 404);
  });
});
