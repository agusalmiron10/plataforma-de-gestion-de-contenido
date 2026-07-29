// =============================================================
//  TESTS DE AISLAMIENTO MULTI-TENANT
// =============================================================
//  Estos tests son el seguro de vida de la app. Si alguno falla,
//  hay una vía por la que un cliente puede ver datos de otro.
//  No mergear nunca con estos en rojo.
// =============================================================

import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';

import { crearD1, scopeStaff, scopeCliente, scopeFreelance } from './helpers/d1.mjs';
import {
  scopedSelect, scopedGet, scopedCount, scopeClause,
  insert, update, views,
} from '../src/db/query.js';

const RAIZ = new URL('..', import.meta.url).pathname;
let db;

before(() => {
  db = crearD1(join(RAIZ, 'schema.sql'));

  // Dos clientes distintos, cada uno con su proyecto, tarea y nota.
  db.prepare("INSERT INTO clients (id,name,slug) VALUES ('cli-A','Cliente A','cliente-a')").bind().run();
  db.prepare("INSERT INTO clients (id,name,slug) VALUES ('cli-B','Cliente B','cliente-b')").bind().run();

  db.prepare("INSERT INTO users (id,email,name,role) VALUES ('usr-owner','o@ag.com','Dueño','owner')").bind().run();
  db.prepare("INSERT INTO users (id,email,name,role) VALUES ('usr-free','f@ag.com','Free','freelancer')").bind().run();
  db.prepare("INSERT INTO users (id,email,name,role,client_id) VALUES ('usr-cliA','a@a.com','Ana','client','cli-A')").bind().run();

  // pro-A1 publicado al portal, pro-A2 interno.
  db.prepare(`INSERT INTO projects (id,client_id,name,type,status,visible_to_client)
              VALUES ('pro-A1','cli-A','Contenido A','content','active',1)`).bind().run();
  db.prepare(`INSERT INTO projects (id,client_id,name,type,status,visible_to_client)
              VALUES ('pro-A2','cli-A','Interno A','web','active',0)`).bind().run();
  db.prepare(`INSERT INTO projects (id,client_id,name,type,status,visible_to_client)
              VALUES ('pro-B1','cli-B','Contenido B','content','active',1)`).bind().run();

  db.prepare(`INSERT INTO tasks (id,client_id,project_id,title,status,visible_to_client)
              VALUES ('tsk-A1','cli-A','pro-A1','Tarea visible A','todo',1)`).bind().run();
  db.prepare(`INSERT INTO tasks (id,client_id,project_id,title,status,visible_to_client)
              VALUES ('tsk-A2','cli-A','pro-A2','Tarea interna A','todo',0)`).bind().run();
  db.prepare(`INSERT INTO tasks (id,client_id,project_id,title,status,visible_to_client)
              VALUES ('tsk-B1','cli-B','pro-B1','Tarea de B','todo',1)`).bind().run();

  db.prepare(`INSERT INTO notes (id,client_id,title,body,is_internal)
              VALUES ('not-A1','cli-A','Nota compartida','Presupuesto aprobado para agosto',0)`).bind().run();
  db.prepare(`INSERT INTO notes (id,client_id,title,body,is_internal)
              VALUES ('not-A2','cli-A','Nota interna','Este cliente paga tarde siempre',1)`).bind().run();
  db.prepare(`INSERT INTO notes (id,client_id,title,body,is_internal)
              VALUES ('not-B1','cli-B','Nota de B','Presupuesto de otro cliente',0)`).bind().run();

  db.prepare("INSERT INTO project_members (project_id,user_id) VALUES ('pro-A1','usr-free')").bind().run();
});

// -------------------------------------------------------------

describe('Aislamiento entre clientes', () => {
  test('el equipo interno ve todos los clientes', async () => {
    const filas = await scopedSelect(db, scopeStaff(), 'clients');
    assert.equal(filas.length, 2);
  });

  test('un usuario del portal solo ve SU cliente', async () => {
    const filas = await scopedSelect(db, scopeCliente('cli-A'), 'clients');
    assert.equal(filas.length, 1);
    assert.equal(filas[0].id, 'cli-A');
  });

  test('un usuario del portal NO puede leer el cliente de otro por id', async () => {
    const fila = await scopedGet(db, scopeCliente('cli-A'), 'clients', 'cli-B');
    assert.equal(fila, null, 'FUGA: un cliente accedió a los datos de otro');
  });

  test('un usuario del portal NO ve proyectos de otro cliente', async () => {
    const filas = await scopedSelect(db, scopeCliente('cli-A'), 'projects');
    assert.ok(filas.every((p) => p.client_id === 'cli-A'), 'FUGA: se filtró un proyecto ajeno');
  });

  test('un usuario del portal NO puede abrir un proyecto ajeno por id directa', async () => {
    const fila = await scopedGet(db, scopeCliente('cli-A'), 'projects', 'pro-B1');
    assert.equal(fila, null, 'FUGA: acceso directo por id salteó el aislamiento');
  });

  test('los contadores tampoco filtran información de otros clientes', async () => {
    const n = await scopedCount(db, scopeCliente('cli-A'), 'tasks');
    assert.equal(n, 1, 'FUGA: el contador incluyó tareas de otro cliente');
  });
});

describe('Flag visible_to_client', () => {
  test('el portal solo ve lo publicado', async () => {
    const filas = await scopedSelect(db, scopeCliente('cli-A'), 'projects');
    assert.equal(filas.length, 1);
    assert.equal(filas[0].id, 'pro-A1');
  });

  test('el equipo interno ve también lo no publicado', async () => {
    const filas = await scopedSelect(db, scopeStaff(), 'projects', {
      where: 'client_id = ?', params: ['cli-A'],
    });
    assert.equal(filas.length, 2);
  });

  test('una tarea interna no llega al portal ni por id', async () => {
    const fila = await scopedGet(db, scopeCliente('cli-A'), 'tasks', 'tsk-A2');
    assert.equal(fila, null, 'FUGA: se expuso una tarea marcada como interna');
  });
});

describe('Notas internas', () => {
  test('el portal no ve notas marcadas como internas', async () => {
    const filas = await scopedSelect(db, scopeCliente('cli-A'), 'notes');
    assert.equal(filas.length, 1);
    assert.equal(filas[0].id, 'not-A1');
  });

  test('la búsqueda full-text respeta el aislamiento', async () => {
    const staff = await views.searchNotes(db, scopeStaff(), '"presupuesto"*');
    assert.equal(staff.length, 2, 'el equipo debería ver las dos notas con esa palabra');

    const cliente = await views.searchNotes(db, scopeCliente('cli-A'), '"presupuesto"*');
    assert.equal(cliente.length, 1, 'FUGA: la búsqueda devolvió una nota de otro cliente');
    assert.equal(cliente[0].client_id, 'cli-A');
  });
});

describe('Freelancers acotados a sus proyectos', () => {
  test('solo ve tareas de los proyectos donde está asignado', async () => {
    const filas = await scopedSelect(db, scopeFreelance(['pro-A1']), 'tasks');
    assert.equal(filas.length, 1);
    assert.equal(filas[0].id, 'tsk-A1');
  });

  test('sin proyectos asignados no ve nada', async () => {
    const filas = await scopedSelect(db, scopeFreelance([]), 'tasks');
    assert.equal(filas.length, 0, 'FUGA: un freelance sin asignaciones vio tareas');
  });
});

describe('Escrituras', () => {
  test('un usuario del portal no puede crear registros', async () => {
    await assert.rejects(
      () => insert(db, scopeCliente('cli-A'), 'projects', {
        client_id: 'cli-A', name: 'Hackeado', type: 'web',
      }),
      /portal no pueden modificar/
    );
  });

  test('un usuario del portal no puede modificar registros', async () => {
    await assert.rejects(
      () => update(db, scopeCliente('cli-A'), 'projects', 'pro-A1', { name: 'Cambiado' }),
      /portal no pueden modificar/
    );
  });

  test('no se puede modificar un registro fuera del scope', async () => {
    await assert.rejects(
      () => update(db, scopeFreelance(['pro-A1']), 'tasks', 'tsk-B1', { title: 'Ajeno' }),
      /No se encontró/
    );
  });

  test('el equipo interno sí puede crear y modificar', async () => {
    const creado = await insert(db, scopeStaff(), 'tasks', {
      client_id: 'cli-A', project_id: 'pro-A1', title: 'Nueva tarea', status: 'todo',
    });
    assert.ok(creado.id);
    const editado = await update(db, scopeStaff(), 'tasks', creado.id, { status: 'doing' });
    assert.equal(editado.status, 'doing');
  });
});

describe('Defensas del scopeClause', () => {
  test('una tabla sin registrar se rechaza en vez de consultarse sin filtro', () => {
    assert.throws(() => scopeClause(scopeStaff(), 'tabla_inventada'), /no registrada/);
  });

  test('un cliente no puede leer tablas sin columna client_id', () => {
    const { sql } = scopeClause(scopeCliente('cli-A'), 'notifications');
    assert.equal(sql, '1 = 0', 'FUGA: tabla global accesible desde el portal');
  });

  test('el scope del equipo interno no agrega filtros', () => {
    const { sql, params } = scopeClause(scopeStaff(), 'projects');
    assert.equal(sql, '1 = 1');
    assert.equal(params.length, 0);
  });
});

describe('Dashboard', () => {
  test('las métricas del portal solo cuentan lo del propio cliente', async () => {
    const m = await views.dashboard(db, scopeCliente('cli-A'));
    assert.equal(m.clientes_activos, 1, 'FUGA: el portal contó clientes ajenos');
  });

  test('las métricas del equipo cuentan todo', async () => {
    const m = await views.dashboard(db, scopeStaff());
    assert.equal(m.clientes_activos, 2);
  });
});
