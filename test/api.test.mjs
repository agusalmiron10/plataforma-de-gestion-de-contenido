// =============================================================
//  TESTS DE INTEGRACIÓN — el Worker completo, vía HTTP
// =============================================================
//  Levanta la app real (Hono + rutas + middleware) contra una D1
//  simulada en memoria y recorre el flujo entero: pedir magic link,
//  entrar, crear cliente, proyecto, tarea, mover en el kanban y buscar.
// =============================================================

import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';

import { crearD1 } from './helpers/d1.mjs';
import worker from '../src/index.js';

const RAIZ = new URL('..', import.meta.url).pathname;

let env;
let cookie = '';

/** Cliente HTTP contra el Worker, con manejo de cookie de sesión. */
async function pedir(ruta, opciones = {}) {
  const res = await worker.fetch(
    new Request(`http://localhost${ruta}`, {
      method: opciones.method ?? 'GET',
      headers: {
        'Content-Type': 'application/json',
        ...(cookie ? { Cookie: cookie } : {}),
        ...(opciones.headers ?? {}),
      },
      body: opciones.body ? JSON.stringify(opciones.body) : undefined,
      redirect: 'manual',
    }),
    env,
    { waitUntil: () => {} }
  );

  const setCookie = res.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];

  const texto = await res.text();
  let json = null;
  try { json = JSON.parse(texto); } catch { /* redirect o HTML */ }
  return { status: res.status, json, texto, headers: res.headers };
}

before(() => {
  const db = crearD1(join(RAIZ, 'schema.sql'));
  db.prepare(
    "INSERT INTO users (id,email,name,role) VALUES ('usr-owner','agus@sac.com','Agustín','owner')"
  ).bind().run();

  env = {
    DB: db,
    APP_URL: 'http://localhost',
    DEV_MODE: 'true',
    ASSETS: { fetch: async () => new Response('<html>app</html>', { headers: { 'content-type': 'text/html' } }) },
  };
});

// -------------------------------------------------------------

describe('Salud y rutas públicas', () => {
  test('GET /api/salud responde sin sesión', async () => {
    const r = await pedir('/api/salud');
    assert.equal(r.status, 200);
    assert.equal(r.json.ok, true);
  });

  test('las rutas privadas rechazan sin sesión', async () => {
    const r = await pedir('/api/clientes');
    assert.equal(r.status, 401);
  });
});

describe('Flujo de acceso con magic link', () => {
  test('pedir el enlace con un email inexistente no delata que no existe', async () => {
    const r = await pedir('/api/auth/solicitar', { method: 'POST', body: { email: 'nadie@ejemplo.com' } });
    assert.equal(r.status, 200);
    assert.equal(r.json.ok, true);
    assert.equal(r.json.dev_url, undefined, 'FUGA: se puede enumerar qué emails existen');
  });

  test('un email inválido se rechaza', async () => {
    const r = await pedir('/api/auth/solicitar', { method: 'POST', body: { email: 'no-es-un-mail' } });
    assert.equal(r.status, 400);
  });

  test('con un email real devuelve el enlace en modo desarrollo', async () => {
    const r = await pedir('/api/auth/solicitar', { method: 'POST', body: { email: 'agus@sac.com' } });
    assert.equal(r.status, 200);
    assert.match(r.json.dev_url, /\/entrar\?t=/);
    globalThis.__url = r.json.dev_url;
  });

  test('el enlace crea la sesión y redirige al panel', async () => {
    const ruta = new URL(globalThis.__url).pathname + new URL(globalThis.__url).search;
    const r = await pedir(ruta);
    assert.equal(r.status, 302);
    assert.equal(r.headers.get('location'), '/app');
    assert.match(cookie, /sac_session=/);
  });

  test('el mismo enlace no se puede usar dos veces', async () => {
    const guardada = cookie;
    cookie = '';
    const ruta = new URL(globalThis.__url).pathname + new URL(globalThis.__url).search;
    const r = await pedir(ruta);
    assert.equal(r.headers.get('location'), '/?error=link_vencido', 'FUGA: el magic link es reutilizable');
    cookie = guardada;
  });

  test('ya con sesión, /api/yo devuelve el usuario', async () => {
    const r = await pedir('/api/yo');
    assert.equal(r.status, 200);
    assert.equal(r.json.usuario.email, 'agus@sac.com');
    assert.equal(r.json.usuario.role, 'owner');
    assert.equal(r.json.scope.clientId, null, 'el equipo interno no debe estar limitado a un cliente');
  });
});

describe('CRUD completo', () => {
  let clienteId, proyectoId, tareaId;

  test('crear un cliente genera slug automático', async () => {
    const r = await pedir('/api/clientes', {
      method: 'POST',
      body: { name: 'Café Bernal', industry: 'Gastronomía', status: 'active' },
    });
    assert.equal(r.status, 201);
    assert.equal(r.json.cliente.slug, 'cafe-bernal');
    clienteId = r.json.cliente.id;
  });

  test('un segundo cliente con el mismo nombre no rompe el slug único', async () => {
    const r = await pedir('/api/clientes', { method: 'POST', body: { name: 'Café Bernal' } });
    assert.equal(r.status, 201);
    assert.equal(r.json.cliente.slug, 'cafe-bernal-2');
  });

  test('un estado inválido se rechaza con 400', async () => {
    const r = await pedir('/api/clientes', { method: 'POST', body: { name: 'X', status: 'inventado' } });
    assert.equal(r.status, 400);
  });

  test('crear un cliente sin nombre falla', async () => {
    const r = await pedir('/api/clientes', { method: 'POST', body: {} });
    assert.equal(r.status, 400);
  });

  test('crear un proyecto para ese cliente', async () => {
    const r = await pedir('/api/proyectos', {
      method: 'POST',
      body: { client_id: clienteId, name: 'Contenido Agosto', type: 'content', status: 'active' },
    });
    assert.equal(r.status, 201);
    proyectoId = r.json.proyecto.id;
    assert.equal(r.json.proyecto.visible_to_client, 0, 'un proyecto nuevo no debe estar publicado al portal');
  });

  test('un proyecto con cliente inexistente da 404', async () => {
    const r = await pedir('/api/proyectos', {
      method: 'POST',
      body: { client_id: 'no-existe', name: 'Fantasma', type: 'web' },
    });
    assert.equal(r.status, 404);
  });

  test('crear una tarea', async () => {
    const r = await pedir('/api/tareas', {
      method: 'POST',
      body: { client_id: clienteId, project_id: proyectoId, title: 'Guionar reels', priority: 'high' },
    });
    assert.equal(r.status, 201);
    tareaId = r.json.tarea.id;
    assert.equal(r.json.tarea.status, 'todo');
    assert.equal(r.json.tarea.position, 1000);
  });

  test('el detalle del proyecto agrupa las tareas por columna', async () => {
    const r = await pedir(`/api/proyectos/${proyectoId}`);
    assert.equal(r.status, 200);
    assert.equal(r.json.columnas.todo.length, 1);
    assert.equal(r.json.columnas.done.length, 0);
  });

  test('mover una tarea a "done" sella la fecha de cierre', async () => {
    const r = await pedir(`/api/tareas/${tareaId}/mover`, { method: 'POST', body: { status: 'done' } });
    assert.equal(r.status, 200);
    assert.equal(r.json.tarea.status, 'done');
    assert.ok(r.json.tarea.completed_at, 'debería registrar completed_at');
  });

  test('sacarla de "done" limpia la fecha de cierre', async () => {
    const r = await pedir(`/api/tareas/${tareaId}`, { method: 'PATCH', body: { status: 'doing' } });
    assert.equal(r.json.tarea.completed_at, null);
  });

  test('el índice fraccional ubica la tarea entre dos posiciones', async () => {
    const r = await pedir(`/api/tareas/${tareaId}/mover`, {
      method: 'POST', body: { status: 'doing', antes: 1000, despues: 2000 },
    });
    assert.equal(r.json.tarea.position, 1500);
  });

  test('publicar el proyecto al portal', async () => {
    const r = await pedir(`/api/proyectos/${proyectoId}`, {
      method: 'PATCH', body: { visible_to_client: true },
    });
    assert.equal(r.json.proyecto.visible_to_client, 1);
  });

  test('la ficha del cliente trae proyectos y contadores', async () => {
    const r = await pedir(`/api/clientes/${clienteId}`);
    assert.equal(r.status, 200);
    assert.equal(r.json.proyectos.length, 1);
    assert.equal(r.json.resumen.tareas_abiertas, 1);
  });

  test('un id inexistente devuelve 404, no 500', async () => {
    const r = await pedir('/api/clientes/no-existe-nada');
    assert.equal(r.status, 404);
  });
});

describe('Notas y búsqueda', () => {
  test('crear una nota interna', async () => {
    const r = await pedir('/api/notas', {
      method: 'POST',
      body: { title: 'Kickoff', body: 'Marina prefiere un tono cercano y sin tecnicismos' },
    });
    assert.equal(r.status, 201);
    assert.equal(r.json.nota.is_internal, 1, 'las notas deben ser internas por defecto');
  });

  test('la búsqueda full-text encuentra por contenido', async () => {
    const r = await pedir('/api/notas?q=tecnicismos');
    assert.equal(r.json.modo, 'busqueda');
    assert.equal(r.json.notas.length, 1);
    assert.match(r.json.notas[0].extracto, /<mark>/);
  });

  test('la búsqueda funciona por prefijo parcial', async () => {
    const r = await pedir('/api/notas?q=cerca');
    assert.equal(r.json.notas.length, 1);
  });

  test('caracteres especiales no rompen FTS5', async () => {
    for (const q of ['"', '*', 'AND OR', '((', 'a"b*c:d']) {
      const r = await pedir(`/api/notas?q=${encodeURIComponent(q)}`);
      assert.equal(r.status, 200, `la consulta ${JSON.stringify(q)} tiró error`);
    }
  });
});

describe('Dashboard y cierre de sesión', () => {
  test('el dashboard devuelve métricas coherentes', async () => {
    const r = await pedir('/api/dashboard');
    assert.equal(r.status, 200);
    assert.equal(typeof r.json.metricas.clientes_activos, 'number');
    assert.ok(Array.isArray(r.json.mis_tareas));
  });

  test('una ruta de API inexistente devuelve 404 en JSON', async () => {
    const r = await pedir('/api/inventada');
    assert.equal(r.status, 404);
    assert.ok(r.json.error);
  });

  test('una ruta del front devuelve el HTML de la SPA', async () => {
    const r = await pedir('/app/clientes');
    assert.equal(r.status, 200);
    assert.match(r.texto, /html/);
  });

  test('las cabeceras de seguridad están presentes', async () => {
    const r = await pedir('/api/salud');
    assert.equal(r.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.equal(r.headers.get('X-Frame-Options'), 'DENY');
  });

  test('al salir, la sesión deja de servir', async () => {
    await pedir('/api/auth/salir', { method: 'POST' });
    const r = await pedir('/api/clientes');
    assert.equal(r.status, 401, 'FUGA: la sesión sigue viva después de salir');
  });
});
