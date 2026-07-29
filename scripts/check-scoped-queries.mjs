#!/usr/bin/env node
// =============================================================
//  GUARD DE SEGURIDAD MULTI-TENANT
// =============================================================
//
//  Falla si algún archivo fuera de src/db/query.js consulta D1 directo.
//
//  Por qué existe: el aislamiento entre clientes depende de que TODA
//  consulta pase por scopedSelect/scopedGet, donde se aplica el filtro
//  por client_id. Una sola consulta suelta en un endpoint y un cliente
//  puede terminar viendo datos de otro.
//
//  Correlo en cada commit: `npm run check`
// =============================================================

import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';

const RAIZ = new URL('..', import.meta.url).pathname;
const SRC = join(RAIZ, 'src');

// El único archivo autorizado a hablar con la base.
const PERMITIDOS = new Set(['db/query.js']);

// Patrones que indican acceso directo a D1.
const PATRONES = [
  { re: /\.prepare\s*\(/g,  desc: 'db.prepare() directo' },
  { re: /\.exec\s*\(/g,     desc: 'db.exec() directo' },
  { re: /\.batch\s*\(/g,    desc: 'db.batch() directo' },
  { re: /env\.DB\b/g,       desc: 'uso de env.DB fuera de la capa de datos' },
];

// env.DB sí puede pasarse como argumento; lo que no puede es consultarse.
const EXCEPCION_ENV_DB = /(?:c\.env\.DB|env\.DB)\s*(?:,|\)|\.prepare)?/;

async function archivosJs(dir) {
  const salida = [];
  for (const entrada of await readdir(dir, { withFileTypes: true })) {
    const ruta = join(dir, entrada.name);
    if (entrada.isDirectory()) salida.push(...(await archivosJs(ruta)));
    else if (entrada.name.endsWith('.js')) salida.push(ruta);
  }
  return salida;
}

const violaciones = [];

for (const ruta of await archivosJs(SRC)) {
  const rel = relative(SRC, ruta).replaceAll('\\', '/');
  if (PERMITIDOS.has(rel)) continue;

  const contenido = await readFile(ruta, 'utf8');
  const lineas = contenido.split('\n');

  lineas.forEach((linea, i) => {
    // Ignora comentarios.
    const limpia = linea.trim();
    if (limpia.startsWith('//') || limpia.startsWith('*')) return;

    for (const { re, desc } of PATRONES) {
      re.lastIndex = 0;
      if (!re.test(linea)) continue;

      // env.DB pasado como argumento a la capa de datos es correcto.
      if (desc.includes('env.DB')) {
        const soloArgumento = /env\.DB\s*[,)]/.test(linea) || /=\s*c?\.?env\.DB\s*;?$/.test(linea.trim());
        if (soloArgumento && !/env\.DB\s*\.\s*(prepare|exec|batch)/.test(linea)) continue;
      }

      violaciones.push({ archivo: rel, linea: i + 1, texto: limpia, desc });
    }
  });
}

if (violaciones.length > 0) {
  console.error('\n❌ VIOLACIÓN DEL AISLAMIENTO MULTI-TENANT\n');
  console.error('   Estas líneas consultan la base fuera de src/db/query.js.');
  console.error('   Toda consulta debe pasar por scopedSelect/scopedGet para que');
  console.error('   se aplique el filtro por client_id.\n');
  for (const v of violaciones) {
    console.error(`   ${v.archivo}:${v.linea}  — ${v.desc}`);
    console.error(`      ${v.texto.slice(0, 100)}\n`);
  }
  console.error(`   ${violaciones.length} violación(es).\n`);
  process.exit(1);
}

console.log('✅ Aislamiento OK — toda consulta a D1 pasa por src/db/query.js');
