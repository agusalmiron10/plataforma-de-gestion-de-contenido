// =============================================================
//  Frontend del panel. Vanilla JS, sin build step.
//  Router por hash, render directo a innerHTML.
// =============================================================

const $ = (s) => document.querySelector(s);
const vista = $('#vista');
let USUARIO = null;
let CLIENTES_CACHE = [];
// Cliente cuya ficha estás mirando: lo usan los modales para volver a ella.
let CLIENTE_ACTUAL = null;

// ---------- API ----------

async function api(ruta, opciones = {}) {
  const res = await fetch(`/api${ruta}`, {
    headers: { 'Content-Type': 'application/json' },
    ...opciones,
    body: opciones.body ? JSON.stringify(opciones.body) : undefined,
  });
  if (res.status === 401) { mostrarLogin(); throw new Error('Sesión expirada'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `Error ${res.status}`);
  return data;
}

// ---------- Utilidades de UI ----------

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (m) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));

function toast(mensaje, esError = false) {
  const t = $('#toast');
  t.textContent = mensaje;
  t.className = `toast ${esError ? 'err' : ''}`;
  setTimeout(() => t.classList.add('oculto'), 2800);
}

function iniciales(nombre) {
  return String(nombre ?? '?').split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase()).join('');
}

const fecha = (f) => (f ? new Date(f.replace(' ', 'T') + 'Z').toLocaleDateString('es-AR',
  { day: 'numeric', month: 'short' }) : '');

const estaVencida = (f) => f && new Date(f) < new Date(new Date().toDateString());

const ETIQUETAS = {
  lead: 'Prospecto', onboarding: 'Onboarding', active: 'Activo', paused: 'Pausado', churned: 'Perdido',
  planning: 'Planificación', review: 'Revisión', on_hold: 'En espera', done: 'Terminado', cancelled: 'Cancelado',
  content: 'Contenido', web: 'Web', mockup: 'Mockup', branding: 'Branding', ads: 'Ads', other: 'Otro',
  backlog: 'Backlog', todo: 'Por hacer', doing: 'Haciendo',
  low: 'Baja', normal: 'Normal', high: 'Alta', urgent: 'Urgente',
  owner: 'Dueño', admin: 'Admin', member: 'Equipo', freelancer: 'Freelance', client: 'Cliente',
  reel: 'Reel', post: 'Post', carousel: 'Carrusel', story: 'Story',
  short: 'Short', video: 'Video', article: 'Artículo',
  image: 'Imagen', audio: 'Audio', document: 'Documento', logo: 'Logo',
};
const eti = (k) => ETIQUETAS[k] ?? k ?? '';

function modal(titulo, html) {
  $('#modal-titulo').textContent = titulo;
  $('#modal-cuerpo').innerHTML = html;
  $('#modal').classList.remove('oculto');
}
window.cerrarModal = () => $('#modal').classList.add('oculto');
$('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') cerrarModal(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') cerrarModal(); });

function opcionesClientes(seleccionado) {
  return CLIENTES_CACHE.map(
    (c) => `<option value="${c.id}" ${c.id === seleccionado ? 'selected' : ''}>${esc(c.name)}</option>`
  ).join('');
}

// ---------- Login ----------

function mostrarLogin() {
  $('#app').classList.add('oculto');
  $('#login').classList.remove('oculto');
}

$('#form-login').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('#login-email').value.trim();
  const msg = $('#login-msg');
  const btn = e.target.querySelector('button');
  btn.disabled = true;
  btn.textContent = 'Enviando…';

  try {
    const r = await api('/auth/solicitar', { method: 'POST', body: { email } });
    msg.className = 'msg ok';
    msg.innerHTML = r.dev_url
      ? `Modo desarrollo — entrá con este enlace:<br><a href="${esc(r.dev_url)}">${esc(r.dev_url)}</a>`
      : esc(r.mensaje);
  } catch (err) {
    msg.className = 'msg err';
    msg.textContent = err.message;
  }
  msg.classList.remove('oculto');
  btn.disabled = false;
  btn.textContent = 'Enviar enlace';
});

$('#btn-salir').addEventListener('click', async () => {
  await api('/auth/salir', { method: 'POST' }).catch(() => {});
  location.href = '/';
});

// ---------- Vistas ----------

const rutas = {
  inicio: vistaInicio,
  clientes: vistaClientes,
  cliente: vistaCliente,
  proyectos: vistaProyectos,
  proyecto: vistaProyecto,
  tareas: vistaTareas,
  contenido: vistaContenido,
  entregables: vistaEntregables,
  entregable: vistaEntregable,
  web: vistaWeb,
  sitio: vistaSitio,
  finanzas: vistaFinanzas,
  factura: vistaFactura,
  analytics: vistaAnalytics,
  automatizaciones: vistaAutomatizaciones,
  biblioteca: vistaBiblioteca,
  notas: vistaNotas,
};

async function router() {
  const [ruta, id] = (location.hash.slice(2) || 'inicio').split('/');
  document.querySelectorAll('[data-nav]').forEach((a) =>
    a.classList.toggle('activo', a.dataset.nav === ruta));
  vista.innerHTML = '<div class="vacio">Cargando…</div>';
  try {
    await (rutas[ruta] ?? vistaInicio)(id);
  } catch (e) {
    vista.innerHTML = `<div class="vacio"><p>${esc(e.message)}</p></div>`;
  }
}

// ----- Inicio -----

async function vistaInicio() {
  const { metricas, mis_tareas } = await api('/dashboard');

  vista.innerHTML = `
    <div class="head">
      <div>
        <h1>Hola, ${esc(USUARIO.name.split(' ')[0])}</h1>
        <p>Esto es lo que tenés en curso hoy.</p>
      </div>
    </div>

    <div class="metricas">
      <div class="metrica"><div class="n">${metricas.clientes_activos}</div><div class="l">Clientes activos</div></div>
      <div class="metrica"><div class="n">${metricas.proyectos_activos}</div><div class="l">Proyectos activos</div></div>
      <div class="metrica"><div class="n">${metricas.tareas_abiertas}</div><div class="l">Tareas abiertas</div></div>
      <div class="metrica ${metricas.tareas_vencidas > 0 ? 'alerta' : ''}">
        <div class="n">${metricas.tareas_vencidas}</div><div class="l">Vencidas</div>
      </div>
    </div>

    <div class="head"><h1 style="font-size:16px">Mis tareas</h1></div>
    ${mis_tareas.length === 0
      ? '<div class="vacio"><p>Nada asignado. Disfrutalo.</p></div>'
      : `<div class="lista">${mis_tareas.map((t) => `
          <div class="fila" onclick="location.hash='#/proyecto/${t.project_id ?? ''}'">
            <div class="principal">
              <strong>${esc(t.title)}</strong>
              <div class="sub">${esc(t.client_name)}${t.project_name ? ' · ' + esc(t.project_name) : ''}</div>
            </div>
            ${t.due_date ? `<span class="${estaVencida(t.due_date) ? 'vencida' : ''}"
              style="font-size:12px;color:var(--tenue)">${fecha(t.due_date)}</span>` : ''}
            <span class="tag ${t.status}">${eti(t.status)}</span>
          </div>`).join('')}</div>`}
  `;
}

// ----- Clientes -----

async function vistaClientes() {
  const { clientes } = await api('/clientes');
  CLIENTES_CACHE = clientes;

  vista.innerHTML = `
    <div class="head">
      <div><h1>Clientes</h1><p>${clientes.length} en cartera</p></div>
      <div class="acciones"><button class="btn btn-primary" id="nuevo">+ Nuevo cliente</button></div>
    </div>
    ${clientes.length === 0
      ? '<div class="vacio"><p>Todavía no hay clientes cargados.</p></div>'
      : `<div class="grid">${clientes.map((c) => `
          <div class="card" onclick="location.hash='#/cliente/${c.id}'">
            <h3>${esc(c.name)}</h3>
            <div class="meta">${esc(c.industry || 'Sin rubro')}</div>
            <div class="pie">
              <span class="tag ${c.status}">${eti(c.status)}</span>
              ${c.color_primary ? `<span style="width:13px;height:13px;border-radius:3px;
                background:${esc(c.color_primary)};display:inline-block;border:1px solid var(--borde)"></span>` : ''}
            </div>
          </div>`).join('')}</div>`}
  `;

  $('#nuevo').onclick = () => modalNuevoCliente();
}

function modalNuevoCliente() {
  modal('Nuevo cliente', `
    <form id="f">
      <label>Nombre *</label>
      <input name="name" required autofocus placeholder="Nombre de la marca">
      <div class="fila-campos">
        <div>
          <label>Rubro</label>
          <input name="industry" placeholder="Gastronomía, retail…">
        </div>
        <div>
          <label>Estado</label>
          <select name="status">
            <option value="lead">Prospecto</option>
            <option value="onboarding">Onboarding</option>
            <option value="active" selected>Activo</option>
          </select>
        </div>
      </div>
      <label>Sitio web</label>
      <input name="website" placeholder="https://">
      <div class="fila-campos">
        <div><label>Color primario</label><input name="color_primary" type="color" value="#1c1917"></div>
        <div><label>Color secundario</label><input name="color_secondary" type="color" value="#78716c"></div>
      </div>
      <label>Tono de voz</label>
      <textarea name="tone_of_voice" placeholder="Cercano pero profesional. Sin tecnicismos."></textarea>
      <div class="modal-pie">
        <button type="button" class="btn" onclick="cerrarModal()">Cancelar</button>
        <button type="submit" class="btn btn-primary">Crear cliente</button>
      </div>
    </form>`);

  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.target));
    try {
      await api('/clientes', { method: 'POST', body });
      cerrarModal();
      toast('Cliente creado');
      vistaClientes();
    } catch (err) { toast(err.message, true); }
  };
}

async function vistaCliente(id) {
  const [{ cliente, contactos, proyectos, resumen }, { usuarios }, { archivos }, { notas }] =
    await Promise.all([
      api(`/clientes/${id}`),
      api(`/clientes/${id}/usuarios`).catch(() => ({ usuarios: [] })),
      api(`/assets?cliente=${id}`).catch(() => ({ archivos: [] })),
      api(`/notas?cliente=${id}`).catch(() => ({ notas: [] })),
    ]);
  CLIENTE_ACTUAL = id;

  vista.innerHTML = `
    <div class="head">
      <div>
        <p style="margin-bottom:2px"><a href="#/clientes" style="color:var(--tenue);text-decoration:none">← Clientes</a></p>
        <h1>${esc(cliente.name)}</h1>
        <p>${esc(cliente.industry || 'Sin rubro')} · <span class="tag ${cliente.status}">${eti(cliente.status)}</span></p>
      </div>
      <div class="acciones">
        <a class="btn" href="/portal?cliente=${cliente.id}" target="_blank">Ver su portal</a>
        <button class="btn" id="nuevo-proy">+ Proyecto</button>
      </div>
    </div>

    <div class="metricas">
      <div class="metrica"><div class="n">${resumen.proyectos_activos}</div><div class="l">Proyectos activos</div></div>
      <div class="metrica"><div class="n">${resumen.tareas_abiertas}</div><div class="l">Tareas abiertas</div></div>
      <div class="metrica"><div class="n">${resumen.notas}</div><div class="l">Notas</div></div>
    </div>

    ${cliente.tone_of_voice || cliente.color_primary ? `
      <div class="head"><h1 style="font-size:16px">Brand kit</h1></div>
      <div class="card" style="cursor:default;margin-bottom:26px">
        <div style="display:flex;gap:8px;margin-bottom:10px">
          ${['color_primary', 'color_secondary'].filter((k) => cliente[k]).map((k) =>
            `<span style="width:34px;height:34px;border-radius:7px;background:${esc(cliente[k])};
              border:1px solid var(--borde)" title="${esc(cliente[k])}"></span>`).join('')}
        </div>
        ${cliente.tone_of_voice ? `<div class="meta">${esc(cliente.tone_of_voice)}</div>` : ''}
      </div>` : ''}

    <div class="head"><h1 style="font-size:16px">Proyectos</h1></div>
    ${proyectos.length === 0
      ? '<div class="vacio"><p>Sin proyectos todavía.</p></div>'
      : `<div class="grid" style="margin-bottom:26px">${proyectos.map((p) => `
          <div class="card" onclick="location.hash='#/proyecto/${p.id}'">
            <h3>${esc(p.name)}</h3>
            <div class="meta">${eti(p.type)}</div>
            <div class="pie">
              <span class="tag ${p.status}">${eti(p.status)}</span>
              ${p.due_date ? `<span>vence ${fecha(p.due_date)}</span>` : ''}
            </div>
          </div>`).join('')}</div>`}

    <div class="head"><h1 style="font-size:16px">Contactos</h1></div>
    ${contactos.length === 0
      ? '<div class="vacio"><p>Sin contactos cargados.</p></div>'
      : `<div class="lista">${contactos.map((c) => `
          <div class="fila" style="cursor:default">
            <div class="principal">
              <strong>${esc(c.name)}</strong>
              <div class="sub">${esc(c.role || '')} ${c.email ? '· ' + esc(c.email) : ''}</div>
            </div>
            ${c.is_primary ? '<span class="tag">Principal</span>' : ''}
          </div>`).join('')}</div>`}

    <div class="head" style="margin-top:30px">
      <h1 style="font-size:16px">Archivos de ${esc(cliente.name)}</h1>
      <span style="font-size:12.5px;color:var(--tenue)">
        ${archivos.length} archivo(s) · ${peso(archivos.reduce((s, a) => s + (a.size_bytes ?? 0), 0))}</span>
    </div>

    <div class="zona-drop" id="zona-cliente">
      <strong>Arrastrá videos, fotos o documentos</strong>
      o hacé click — se guardan directo en la carpeta de este cliente
      <input type="file" id="input-cliente" multiple style="display:none">
    </div>
    <div id="subidas-cliente"></div>

    ${archivos.length === 0
      ? '<div class="vacio"><p>Todavía no hay archivos de este cliente.</p></div>'
      : `<div class="galeria" style="margin-bottom:26px">
           ${archivos.slice(0, 12).map(assetCard).join('')}
         </div>
         ${archivos.length > 12 ? `
           <p style="margin:-14px 0 26px">
             <a href="#/biblioteca" style="font-size:13px;color:var(--suave)">
               Ver los ${archivos.length} archivos en la biblioteca →</a></p>` : ''}`}

    <div class="head" style="margin-top:8px">
      <h1 style="font-size:16px">Notas de ${esc(cliente.name)}</h1>
      <button class="btn" id="nueva-nota-cli">+ Nota</button>
    </div>
    ${notas.length === 0
      ? '<div class="vacio"><p>Sin notas de este cliente todavía.</p></div>'
      : `<div class="lista">${notas.map((n) => `
          <div class="fila" onclick="abrirNota('${n.id}')">
            <div class="principal">
              <strong>${n.is_pinned ? '📌 ' : ''}${esc(n.title)}</strong>
              <div class="sub">${esc((n.body ?? '').slice(0, 110))}${(n.body ?? '').length > 110 ? '…' : ''}</div>
            </div>
            <span style="font-size:12px;color:var(--tenue)">${fecha(n.updated_at)}</span>
          </div>`).join('')}</div>`}

    <div class="head" style="margin-top:30px">
      <h1 style="font-size:16px">Acceso al portal</h1>
      <button class="btn" id="invitar">+ Invitar</button>
    </div>
    ${usuarios.length === 0
      ? `<div class="vacio"><p>Nadie de este cliente tiene acceso al portal todavía.<br>
           Sin usuarios cargados, los envíos a aprobación no le llegan a nadie.</p></div>`
      : `<div class="lista">${usuarios.map((u) => `
          <div class="fila" style="cursor:default">
            <div class="principal">
              <strong>${esc(u.name)}</strong>
              <div class="sub">${esc(u.email)}</div>
            </div>
            <span class="tag ${u.status === 'active' ? 'done' : ''}">
              ${u.status === 'active' ? 'Activo' : 'Invitado'}
            </span>
            <button class="btn" onclick="reinvitar('${id}','${u.id}')">Reenviar acceso</button>
          </div>`).join('')}</div>`}
  `;

  $('#nuevo-proy').onclick = () => modalNuevoProyecto(id);
  $('#invitar').onclick = () => modalInvitar(id);
  $('#nueva-nota-cli').onclick = () => modalNuevaNota(id);

  // Subida directa a la carpeta de este cliente: sin elegirlo de nuevo.
  const zona = $('#zona-cliente');
  const input = $('#input-cliente');
  zona.onclick = () => input.click();
  input.onchange = (e) => subirACliente(id, [...e.target.files]);

  zona.addEventListener('dragover', (e) => { e.preventDefault(); zona.classList.add('sobre'); });
  zona.addEventListener('dragleave', () => zona.classList.remove('sobre'));
  zona.addEventListener('drop', (e) => {
    e.preventDefault();
    zona.classList.remove('sobre');
    subirACliente(id, [...e.dataTransfer.files]);
  });
}

async function subirACliente(clienteId, files) {
  if (files.length === 0) return;
  const cont = $('#subidas-cliente');

  for (const file of files) {
    const idFila = 'up-' + Math.random().toString(36).slice(2);
    cont.insertAdjacentHTML('beforeend', `
      <div class="card" id="${idFila}" style="cursor:default;margin-bottom:8px">
        <div style="font-size:13px">${esc(file.name)}
          <span style="color:var(--tenue)">${peso(file.size)}</span></div>
        <div class="barra-progreso"><span style="width:0%"></span></div>
      </div>`);

    try {
      await subirUno(file, clienteId, (pct) => {
        const barra = document.querySelector(`#${idFila} .barra-progreso span`);
        if (barra) barra.style.width = `${pct}%`;
      });
      document.getElementById(idFila)?.remove();
    } catch (err) {
      const el = document.getElementById(idFila);
      if (el) el.innerHTML = `<div style="font-size:13px;color:var(--error)">
        ${esc(file.name)} — ${esc(err.message)}</div>`;
    }
  }

  toast('Subida completa');
  vistaCliente(clienteId);
}

function modalInvitar(clienteId) {
  modal('Invitar al portal', `
    <p style="font-size:13px;color:var(--suave);margin-bottom:16px">
      Le mandamos un enlace de acceso. No necesita crear contraseña.</p>
    <form id="f">
      <label>Nombre *</label>
      <input name="name" required autofocus placeholder="Marina Duarte">
      <label>Email *</label>
      <input name="email" type="email" required placeholder="marina@cliente.com">
      <div class="modal-pie">
        <button type="button" class="btn" onclick="cerrarModal()">Cancelar</button>
        <button type="submit" class="btn btn-primary">Invitar</button>
      </div>
    </form>`);

  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.target));
    try {
      const r = await api(`/clientes/${clienteId}/usuarios`, { method: 'POST', body });
      cerrarModal();
      if (r.dev_url) mostrarEnlaceDev(r.dev_url);
      else toast('Invitación enviada');
      vistaCliente(clienteId);
    } catch (err) { toast(err.message, true); }
  };
}

window.reinvitar = async (clienteId, userId) => {
  try {
    const r = await api(`/clientes/${clienteId}/usuarios/${userId}/reinvitar`, { method: 'POST' });
    if (r.dev_url) mostrarEnlaceDev(r.dev_url);
    else toast('Acceso reenviado');
  } catch (err) { toast(err.message, true); }
};

/** En desarrollo no hay mail configurado: mostramos el enlace para copiarlo. */
function mostrarEnlaceDev(url) {
  modal('Enlace de acceso (modo desarrollo)', `
    <p style="font-size:13px;color:var(--suave);margin-bottom:14px">
      No hay servicio de mail configurado, así que te dejamos el enlace acá.
      En producción esto le llega directo al cliente.</p>
    <div style="background:var(--bg);padding:12px;border-radius:8px;
                word-break:break-all;font-size:12px;font-family:ui-monospace,monospace">${esc(url)}</div>
    <div class="modal-pie">
      <button class="btn" onclick="navigator.clipboard.writeText('${esc(url)}');toast('Copiado')">Copiar</button>
      <a class="btn btn-primary" href="${esc(url)}" target="_blank">Abrir el portal</a>
    </div>`);
}

// ----- Proyectos -----

async function vistaProyectos() {
  const [{ proyectos }, { clientes }] = await Promise.all([api('/proyectos'), api('/clientes')]);
  CLIENTES_CACHE = clientes;

  vista.innerHTML = `
    <div class="head">
      <div><h1>Proyectos</h1><p>${proyectos.length} en curso</p></div>
      <div class="acciones"><button class="btn btn-primary" id="nuevo">+ Nuevo proyecto</button></div>
    </div>
    ${proyectos.length === 0
      ? '<div class="vacio"><p>Sin proyectos. Creá el primero.</p></div>'
      : `<div class="grid">${proyectos.map((p) => {
          const pct = p.tareas_total ? Math.round((p.tareas_hechas / p.tareas_total) * 100) : 0;
          return `
          <div class="card" onclick="location.hash='#/proyecto/${p.id}'">
            <h3>${esc(p.name)}</h3>
            <div class="meta">${esc(p.client_name)} · ${eti(p.type)}</div>
            <div class="pie">
              <span class="tag ${p.status}">${eti(p.status)}</span>
              <span>${p.tareas_hechas}/${p.tareas_total} tareas${p.tareas_total ? ` · ${pct}%` : ''}</span>
              ${p.due_date ? `<span class="${estaVencida(p.due_date) ? 'vencida' : ''}">${fecha(p.due_date)}</span>` : ''}
            </div>
          </div>`;
        }).join('')}</div>`}
  `;

  $('#nuevo').onclick = () => modalNuevoProyecto();
}

function modalNuevoProyecto(clienteId) {
  modal('Nuevo proyecto', `
    <form id="f">
      <label>Cliente *</label>
      <select name="client_id" required>
        <option value="">Elegí un cliente…</option>
        ${opcionesClientes(clienteId)}
      </select>
      <label>Nombre *</label>
      <input name="name" required placeholder="Contenido Agosto, Rediseño web…">
      <div class="fila-campos">
        <div>
          <label>Tipo</label>
          <select name="type">
            <option value="content">Contenido</option>
            <option value="web">Desarrollo web</option>
            <option value="mockup">Mockups</option>
            <option value="branding">Branding</option>
            <option value="ads">Ads</option>
            <option value="other">Otro</option>
          </select>
        </div>
        <div>
          <label>Estado</label>
          <select name="status">
            <option value="planning">Planificación</option>
            <option value="active" selected>Activo</option>
          </select>
        </div>
      </div>
      <div class="fila-campos">
        <div><label>Inicio</label><input name="start_date" type="date"></div>
        <div><label>Entrega</label><input name="due_date" type="date"></div>
      </div>
      <label>Descripción</label>
      <textarea name="description" placeholder="Alcance, entregables, condiciones…"></textarea>
      <div class="modal-pie">
        <button type="button" class="btn" onclick="cerrarModal()">Cancelar</button>
        <button type="submit" class="btn btn-primary">Crear proyecto</button>
      </div>
    </form>`);

  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.target));
    Object.keys(body).forEach((k) => { if (body[k] === '') delete body[k]; });
    try {
      const { proyecto } = await api('/proyectos', { method: 'POST', body });
      cerrarModal();
      toast('Proyecto creado');
      location.hash = `#/proyecto/${proyecto.id}`;
    } catch (err) { toast(err.message, true); }
  };
}

const COLUMNAS = [
  ['backlog', 'Backlog'], ['todo', 'Por hacer'], ['doing', 'Haciendo'],
  ['review', 'Revisión'], ['done', 'Hecho'],
];

async function vistaProyecto(id) {
  const { proyecto, cliente, columnas } = await api(`/proyectos/${id}`);

  vista.innerHTML = `
    <div class="head">
      <div>
        <p style="margin-bottom:2px">
          <a href="#/cliente/${cliente.id}" style="color:var(--tenue);text-decoration:none">← ${esc(cliente.name)}</a>
        </p>
        <h1>${esc(proyecto.name)}</h1>
        <p>${eti(proyecto.type)} · <span class="tag ${proyecto.status}">${eti(proyecto.status)}</span>
           ${proyecto.due_date ? ` · entrega ${fecha(proyecto.due_date)}` : ''}</p>
      </div>
      <div class="acciones">
        <button class="btn" id="publicar">${proyecto.visible_to_client ? '👁 Visible al cliente' : '🔒 Solo interno'}</button>
        <button class="btn btn-primary" id="nueva-tarea">+ Tarea</button>
      </div>
    </div>

    <div class="kanban">
      ${COLUMNAS.map(([k, label]) => `
        <div class="columna" data-estado="${k}">
          <h4>${label} <span>${(columnas[k] ?? []).length}</span></h4>
          ${(columnas[k] ?? []).map((t) => `
            <div class="tarjeta" draggable="true" data-id="${t.id}" data-pos="${t.position}">
              <div class="t">${esc(t.title)}</div>
              <div class="m">
                ${t.priority !== 'normal' ? `<span class="tag ${t.priority}">${eti(t.priority)}</span>` : ''}
                ${t.assignee_name ? `<span>${esc(t.assignee_name.split(' ')[0])}</span>` : ''}
                ${t.due_date ? `<span class="${estaVencida(t.due_date) ? 'vencida' : ''}">${fecha(t.due_date)}</span>` : ''}
              </div>
            </div>`).join('')}
        </div>`).join('')}
    </div>
  `;

  $('#nueva-tarea').onclick = () => modalNuevaTarea(proyecto.client_id, id);
  $('#publicar').onclick = async () => {
    await api(`/proyectos/${id}`, {
      method: 'PATCH',
      body: { visible_to_client: !proyecto.visible_to_client },
    });
    toast(proyecto.visible_to_client ? 'Oculto del portal' : 'Publicado al portal');
    vistaProyecto(id);
  };

  activarDragAndDrop(id);
}

/** Drag & drop del kanban con índice fraccional. */
function activarDragAndDrop(proyectoId) {
  let arrastrada = null;

  document.querySelectorAll('.tarjeta').forEach((el) => {
    el.addEventListener('dragstart', () => {
      arrastrada = el;
      el.classList.add('arrastrando');
    });
    el.addEventListener('dragend', () => {
      el.classList.remove('arrastrando');
      arrastrada = null;
    });
  });

  document.querySelectorAll('.columna').forEach((col) => {
    col.addEventListener('dragover', (e) => { e.preventDefault(); col.classList.add('sobre'); });
    col.addEventListener('dragleave', () => col.classList.remove('sobre'));

    col.addEventListener('drop', async (e) => {
      e.preventDefault();
      col.classList.remove('sobre');
      if (!arrastrada) return;

      const estado = col.dataset.estado;
      const tarjetas = [...col.querySelectorAll('.tarjeta')].filter((t) => t !== arrastrada);
      const y = e.clientY;
      const siguiente = tarjetas.find((t) => y < t.getBoundingClientRect().top + t.offsetHeight / 2);

      const antes = siguiente
        ? Number(tarjetas[tarjetas.indexOf(siguiente) - 1]?.dataset.pos ?? 0)
        : Number(tarjetas.at(-1)?.dataset.pos ?? 0);
      const despues = siguiente ? Number(siguiente.dataset.pos) : null;

      try {
        await api(`/tareas/${arrastrada.dataset.id}/mover`, {
          method: 'POST',
          body: { status: estado, antes: antes || null, despues },
        });
        vistaProyecto(proyectoId);
      } catch (err) { toast(err.message, true); }
    });
  });
}

// ----- Tareas -----

async function vistaTareas() {
  const [{ tareas }, { clientes }] = await Promise.all([api('/tareas'), api('/clientes')]);
  CLIENTES_CACHE = clientes;
  const abiertas = tareas.filter((t) => t.status !== 'done');

  vista.innerHTML = `
    <div class="head">
      <div><h1>Tareas</h1><p>${abiertas.length} abiertas de ${tareas.length}</p></div>
      <div class="acciones">
        <button class="btn" id="filtro-mias">Solo mías</button>
        <button class="btn btn-primary" id="nueva">+ Nueva tarea</button>
      </div>
    </div>
    <div id="lista-tareas">${renderListaTareas(tareas)}</div>
  `;

  $('#nueva').onclick = () => modalNuevaTarea();
  $('#filtro-mias').onclick = async () => {
    const { tareas: mias } = await api('/tareas?mias=1');
    $('#lista-tareas').innerHTML = renderListaTareas(mias);
  };
}

function renderListaTareas(tareas) {
  if (tareas.length === 0) return '<div class="vacio"><p>Sin tareas.</p></div>';
  return `<div class="lista">${tareas.map((t) => `
    <div class="fila" onclick="location.hash='#/proyecto/${t.project_id ?? ''}'">
      <div class="principal">
        <strong>${esc(t.title)}</strong>
        <div class="sub">${esc(t.client_name)}${t.project_name ? ' · ' + esc(t.project_name) : ''}</div>
      </div>
      ${t.assignee_name ? `<span style="font-size:12px;color:var(--tenue)">${esc(t.assignee_name.split(' ')[0])}</span>` : ''}
      ${t.due_date ? `<span style="font-size:12px" class="${estaVencida(t.due_date) ? 'vencida' : ''}">${fecha(t.due_date)}</span>` : ''}
      <span class="tag ${t.status}">${eti(t.status)}</span>
    </div>`).join('')}</div>`;
}

function modalNuevaTarea(clienteId, proyectoId) {
  modal('Nueva tarea', `
    <form id="f">
      <label>Título *</label>
      <input name="title" required autofocus placeholder="Qué hay que hacer">
      <label>Cliente *</label>
      <select name="client_id" required>
        <option value="">Elegí un cliente…</option>
        ${opcionesClientes(clienteId)}
      </select>
      ${proyectoId ? `<input type="hidden" name="project_id" value="${esc(proyectoId)}">` : ''}
      <div class="fila-campos">
        <div>
          <label>Estado</label>
          <select name="status">
            <option value="backlog">Backlog</option>
            <option value="todo" selected>Por hacer</option>
            <option value="doing">Haciendo</option>
          </select>
        </div>
        <div>
          <label>Prioridad</label>
          <select name="priority">
            <option value="low">Baja</option>
            <option value="normal" selected>Normal</option>
            <option value="high">Alta</option>
            <option value="urgent">Urgente</option>
          </select>
        </div>
      </div>
      <label>Vencimiento</label>
      <input name="due_date" type="date">
      <label>Descripción</label>
      <textarea name="description"></textarea>
      <div class="modal-pie">
        <button type="button" class="btn" onclick="cerrarModal()">Cancelar</button>
        <button type="submit" class="btn btn-primary">Crear tarea</button>
      </div>
    </form>`);

  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.target));
    Object.keys(body).forEach((k) => { if (body[k] === '') delete body[k]; });
    try {
      await api('/tareas', { method: 'POST', body });
      cerrarModal();
      toast('Tarea creada');
      router();
    } catch (err) { toast(err.message, true); }
  };
}

// =============================================================
//  CONTENIDO — calendario editorial y pipeline
// =============================================================

const ESTADOS_CONTENIDO = [
  ['idea', 'Idea'], ['scripted', 'Guionado'], ['recorded', 'Grabado'],
  ['editing', 'Editando'], ['ready', 'Listo'], ['scheduled', 'Programado'],
  ['published', 'Publicado'], ['archived', 'Archivado'],
];

const ICONO_RED = {
  instagram: '◍', tiktok: '♪', linkedin: 'in', youtube: '▶',
  facebook: 'f', x: '✕', other: '·',
};

let CAL_MES = new Date().toISOString().slice(0, 7);  // AAAA-MM
let CAL_CLIENTE = '';
let CAL_VISTA = 'calendario';

async function vistaContenido() {
  const { clientes } = await api('/clientes');
  CLIENTES_CACHE = clientes;

  vista.innerHTML = `
    <div class="head">
      <div><h1>Contenido</h1><p>Calendario editorial y pipeline de producción</p></div>
      <div class="acciones">
        <select id="f-cliente" style="width:auto">
          <option value="">Todos los clientes</option>
          ${opcionesClientes(CAL_CLIENTE)}
        </select>
        <button class="btn btn-primary" id="nueva">+ Nueva pieza</button>
      </div>
    </div>

    <div class="tabs">
      <button data-tab="calendario" class="${CAL_VISTA === 'calendario' ? 'activo' : ''}">Calendario</button>
      <button data-tab="pipeline" class="${CAL_VISTA === 'pipeline' ? 'activo' : ''}">Pipeline</button>
    </div>

    <div id="contenido-cuerpo"></div>
  `;

  $('#f-cliente').value = CAL_CLIENTE;
  $('#f-cliente').onchange = (e) => { CAL_CLIENTE = e.target.value; renderContenido(); };
  $('#nueva').onclick = () => modalNuevaPieza(CAL_CLIENTE);
  document.querySelectorAll('.tabs button').forEach((b) => {
    b.onclick = () => { CAL_VISTA = b.dataset.tab; vistaContenido(); };
  });

  renderContenido();
}

async function renderContenido() {
  const cuerpo = $('#contenido-cuerpo');
  if (!cuerpo) return;
  cuerpo.innerHTML = '<div class="vacio">Cargando…</div>';
  if (CAL_VISTA === 'calendario') await renderCalendario(cuerpo);
  else await renderPipeline(cuerpo);
}

async function renderCalendario(cuerpo) {
  const q = new URLSearchParams({ mes: CAL_MES });
  if (CAL_CLIENTE) q.set('cliente', CAL_CLIENTE);
  const { piezas } = await api(`/contenido?${q}`);

  const [anio, mes] = CAL_MES.split('-').map(Number);
  const primero = new Date(anio, mes - 1, 1);
  const dias = new Date(anio, mes, 0).getDate();
  // Lunes = 0
  const offset = (primero.getDay() + 6) % 7;
  const hoy = new Date().toISOString().slice(0, 10);

  // Agrupa las piezas por día
  const porDia = {};
  for (const p of piezas) {
    if (!p.scheduled_at) continue;
    (porDia[p.scheduled_at.slice(0, 10)] ??= []).push(p);
  }
  const sinFecha = piezas.filter((p) => !p.scheduled_at);

  const nombreMes = primero.toLocaleDateString('es-AR', { month: 'long', year: 'numeric' });

  let celdas = '';
  for (let i = 0; i < offset; i++) celdas += '<div class="cal-celda otro-mes"></div>';
  for (let d = 1; d <= dias; d++) {
    const iso = `${CAL_MES}-${String(d).padStart(2, '0')}`;
    const delDia = porDia[iso] ?? [];
    celdas += `
      <div class="cal-celda ${iso === hoy ? 'hoy' : ''}" data-fecha="${iso}">
        <span class="cal-num">${d}</span>
        ${delDia.map(piezaChip).join('')}
      </div>`;
  }
  const resto = (7 - ((offset + dias) % 7)) % 7;
  for (let i = 0; i < resto; i++) celdas += '<div class="cal-celda otro-mes"></div>';

  cuerpo.innerHTML = `
    <div class="head" style="margin-bottom:14px">
      <div class="cal-nav">
        <button class="btn" id="mes-prev">←</button>
        <span class="mes">${nombreMes}</span>
        <button class="btn" id="mes-next">→</button>
        <button class="btn" id="mes-hoy">Hoy</button>
      </div>
      <span style="font-size:12.5px;color:var(--tenue)">
        ${piezas.length} pieza${piezas.length === 1 ? '' : 's'} · arrastrá para reprogramar
      </span>
    </div>

    <div class="calendario">
      ${['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom']
        .map((d) => `<div class="cal-dia-nombre">${d}</div>`).join('')}
      ${celdas}
    </div>

    ${sinFecha.length ? `
      <div class="head" style="margin:26px 0 12px">
        <h1 style="font-size:15px">Sin programar (${sinFecha.length})</h1>
      </div>
      <div class="grid">
        ${sinFecha.map((p) => `
          <div class="card" onclick="abrirPieza('${p.id}')">
            <h3>${esc(p.title)}</h3>
            <div class="meta">${esc(p.client_name)}${p.format ? ' · ' + eti(p.format) : ''}</div>
            <div class="pie">
              <span class="tag ${p.status}">${etiContenido(p.status)}</span>
              ${p.archivos ? `<span>${p.archivos} archivo${p.archivos === 1 ? '' : 's'}</span>` : ''}
            </div>
          </div>`).join('')}
      </div>` : ''}
  `;

  $('#mes-prev').onclick = () => { CAL_MES = moverMes(CAL_MES, -1); renderContenido(); };
  $('#mes-next').onclick = () => { CAL_MES = moverMes(CAL_MES, 1); renderContenido(); };
  $('#mes-hoy').onclick = () => { CAL_MES = new Date().toISOString().slice(0, 7); renderContenido(); };

  activarDragCalendario();
}

function piezaChip(p) {
  const color = p.client_color || 'var(--tenue)';
  return `
    <div class="pieza" draggable="true" data-id="${p.id}"
         style="border-left-color:${esc(color)}" onclick="abrirPieza('${p.id}')">
      <span class="p-t">${esc(p.title)}</span>
      <span class="p-m">${p.network ? ICONO_RED[p.network] + ' ' : ''}${etiContenido(p.status)}</span>
    </div>`;
}

const etiContenido = (k) =>
  (ESTADOS_CONTENIDO.find(([v]) => v === k) ?? [k, k])[1];

function moverMes(mes, delta) {
  const [a, m] = mes.split('-').map(Number);
  const d = new Date(a, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** Arrastrar una pieza a otro día la reprograma. */
function activarDragCalendario() {
  let arrastrada = null;

  document.querySelectorAll('.pieza[draggable]').forEach((el) => {
    el.addEventListener('dragstart', (e) => {
      arrastrada = el;
      e.stopPropagation();
    });
    el.addEventListener('dragend', () => { arrastrada = null; });
  });

  document.querySelectorAll('.cal-celda[data-fecha]').forEach((celda) => {
    celda.addEventListener('dragover', (e) => { e.preventDefault(); celda.classList.add('sobre'); });
    celda.addEventListener('dragleave', () => celda.classList.remove('sobre'));
    celda.addEventListener('drop', async (e) => {
      e.preventDefault();
      celda.classList.remove('sobre');
      if (!arrastrada) return;
      try {
        await api(`/contenido/${arrastrada.dataset.id}`, {
          method: 'PATCH',
          body: { scheduled_at: `${celda.dataset.fecha} 10:00:00` },
        });
        toast('Reprogramado');
        renderContenido();
      } catch (err) { toast(err.message, true); }
    });
  });
}

async function renderPipeline(cuerpo) {
  const q = CAL_CLIENTE ? `?cliente=${CAL_CLIENTE}` : '';
  const { columnas } = await api(`/contenido/pipeline${q}`);

  cuerpo.innerHTML = `
    <div class="pipeline">
      ${ESTADOS_CONTENIDO.map(([k, label]) => `
        <div class="columna" data-estado="${k}">
          <h4>${label} <span>${(columnas[k] ?? []).length}</span></h4>
          ${(columnas[k] ?? []).map((p) => `
            <div class="tarjeta" draggable="true" data-id="${p.id}" onclick="abrirPieza('${p.id}')">
              <div class="t">${esc(p.title)}</div>
              <div class="m">
                <span>${esc(p.client_name)}</span>
                ${p.format ? `<span class="tag">${eti(p.format)}</span>` : ''}
                ${p.archivos ? `<span>📎 ${p.archivos}</span>` : ''}
                ${p.derivadas ? `<span>⑂ ${p.derivadas}</span>` : ''}
              </div>
            </div>`).join('')}
        </div>`).join('')}
    </div>`;

  // Arrastrar entre columnas cambia el estado de producción.
  let arrastrada = null;
  document.querySelectorAll('.tarjeta[draggable]').forEach((el) => {
    el.addEventListener('dragstart', () => { arrastrada = el; el.classList.add('arrastrando'); });
    el.addEventListener('dragend', () => { el.classList.remove('arrastrando'); arrastrada = null; });
  });
  document.querySelectorAll('.pipeline .columna').forEach((col) => {
    col.addEventListener('dragover', (e) => { e.preventDefault(); col.classList.add('sobre'); });
    col.addEventListener('dragleave', () => col.classList.remove('sobre'));
    col.addEventListener('drop', async (e) => {
      e.preventDefault();
      col.classList.remove('sobre');
      if (!arrastrada) return;
      try {
        await api(`/contenido/${arrastrada.dataset.id}`, {
          method: 'PATCH', body: { status: col.dataset.estado },
        });
        renderContenido();
      } catch (err) { toast(err.message, true); }
    });
  });
}

// ----- Detalle de una pieza -----

window.abrirPieza = async (id) => {
  const { pieza, archivos, derivadas } = await api(`/contenido/${id}`);

  modal(pieza.title, `
    ${pieza.parent_title ? `<p style="font-size:12px;color:var(--tenue);margin-bottom:14px">
      ⑂ Derivada de: ${esc(pieza.parent_title)}</p>` : ''}

    <form id="f">
      <div class="fila-campos">
        <div>
          <label>Estado</label>
          <select name="status">
            ${ESTADOS_CONTENIDO.map(([k, l]) =>
              `<option value="${k}" ${pieza.status === k ? 'selected' : ''}>${l}</option>`).join('')}
          </select>
        </div>
        <div>
          <label>Programada</label>
          <input name="scheduled_at" type="date" value="${(pieza.scheduled_at ?? '').slice(0, 10)}">
        </div>
      </div>

      <label>Gancho (primeros 3 segundos)</label>
      <input name="hook" value="${esc(pieza.hook ?? '')}" placeholder="Lo que hace que no sigan de largo">

      <label>Guión</label>
      <textarea name="script" rows="5">${esc(pieza.script ?? '')}</textarea>

      <div class="campo-copiable">
        <label>Caption</label>
        <button type="button" class="btn-copiar" data-copiar="caption">Copiar</button>
        <textarea name="caption" rows="4">${esc(pieza.caption ?? '')}</textarea>
        <button type="button" class="btn" style="font-size:12px;padding:5px 10px;margin-top:6px"
                onclick="sugerirCaption('${pieza.id}')">✦ Sugerir con IA</button>
      </div>

      <div class="campo-copiable">
        <label>Hashtags</label>
        <button type="button" class="btn-copiar" data-copiar="hashtags">Copiar</button>
        <textarea name="hashtags" rows="2">${esc(pieza.hashtags ?? '')}</textarea>
        <button type="button" class="btn" style="font-size:12px;padding:5px 10px;margin-top:6px"
                onclick="sugerirHashtags('${pieza.id}')">✦ Sugerir con IA</button>
      </div>

      <label>CTA</label>
      <input name="cta" value="${esc(pieza.cta ?? '')}" placeholder="Reservá por DM">

      <div class="modal-pie">
        <button type="button" class="btn" onclick="derivarPieza('${pieza.id}')">⑂ Derivar</button>
        ${pieza.approval_status === 'pending'
          ? '<span class="tag review" style="align-self:center">Esperando al cliente</span>'
          : pieza.approval_status === 'approved'
            ? '<span class="tag done" style="align-self:center">Aprobado por el cliente</span>'
            : `<button type="button" class="btn" onclick="enviarAAprobacion('${pieza.id}')">
                 Enviar a aprobación</button>`}
        <button type="submit" class="btn btn-primary">Guardar</button>
      </div>
    </form>

    ${pieza.approval_status === 'changes_requested' ? `
      <div class="msg err" style="margin-top:16px">
        El cliente pidió cambios. Revisá los comentarios y volvé a enviarlo cuando esté.
      </div>` : ''}

    ${archivos.length ? `
      <div style="margin-top:22px;padding-top:18px;border-top:1px solid var(--borde)">
        <label style="margin-bottom:10px">Archivos (${archivos.length})</label>
        <div class="galeria">${archivos.map(assetCard).join('')}</div>
      </div>` : ''}

    ${derivadas.length ? `
      <div style="margin-top:20px;padding-top:18px;border-top:1px solid var(--borde)">
        <label style="margin-bottom:10px">Derivadas (${derivadas.length})</label>
        <div class="lista">${derivadas.map((d) => `
          <div class="fila" onclick="abrirPieza('${d.id}')">
            <div class="principal"><strong>${esc(d.title)}</strong>
              <div class="sub">${eti(d.format)}</div></div>
            <span class="tag ${d.status}">${etiContenido(d.status)}</span>
          </div>`).join('')}</div>
      </div>` : ''}
  `);

  document.querySelectorAll('.btn-copiar').forEach((b) => {
    b.onclick = () => {
      const campo = $('#f').elements[b.dataset.copiar];
      navigator.clipboard.writeText(campo.value);
      b.textContent = '✓ Copiado';
      setTimeout(() => { b.textContent = 'Copiar'; }, 1500);
    };
  });

  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.target));
    body.scheduled_at = body.scheduled_at ? `${body.scheduled_at} 10:00:00` : null;
    try {
      await api(`/contenido/${id}`, { method: 'PATCH', body });
      cerrarModal();
      toast('Guardado');
      renderContenido();
    } catch (err) { toast(err.message, true); }
  };
};

/**
 * La IA propone, vos elegís. Nunca escribe directo en el campo:
 * el texto que sale con tu marca lo decidís vos.
 */
window.sugerirCaption = async (piezaId) => {
  toast('Pensando…');
  try {
    const r = await api('/ia/caption', { method: 'POST', body: { content_item_id: piezaId } });
    if (r.disponible === false) return toast(r.motivo, true);

    const campo = $('#f').elements.caption;
    const contenedor = document.createElement('div');
    contenedor.style.cssText = 'margin-top:10px;display:flex;flex-direction:column;gap:6px';
    contenedor.innerHTML = r.opciones.map((o, i) => `
      <button type="button" class="btn" data-op="${i}"
              style="text-align:left;font-weight:400;line-height:1.5;white-space:normal;padding:10px 12px">
        ${esc(o)}
      </button>`).join('');

    campo.parentElement.appendChild(contenedor);
    contenedor.querySelectorAll('button').forEach((b, i) => {
      b.onclick = () => {
        campo.value = r.opciones[i];
        contenedor.remove();
        toast('Listo — editalo a gusto');
      };
    });
  } catch (err) { toast(err.message, true); }
};

window.sugerirHashtags = async (piezaId) => {
  toast('Pensando…');
  try {
    const r = await api('/ia/hashtags', { method: 'POST', body: { content_item_id: piezaId } });
    if (r.disponible === false) return toast(r.motivo, true);

    const campo = $('#f').elements.hashtags;
    campo.value = r.hashtags.join(' ');
    toast('Hashtags sugeridos — revisalos antes de usar');
  } catch (err) { toast(err.message, true); }
};

window.enviarAAprobacion = async (id) => {
  if (!confirm('Se publica al portal del cliente y le avisamos por mail. ¿Seguimos?')) return;
  try {
    const r = await api(`/contenido/${id}/enviar`, { method: 'POST' });
    cerrarModal();
    toast(r.avisados > 0
      ? `Enviado — avisamos a ${r.avisados} persona(s)`
      : 'Enviado, pero este cliente no tiene usuarios de portal cargados');
    renderContenido();
  } catch (err) { toast(err.message, true); }
};

window.derivarPieza = async (id) => {
  const formato = prompt('¿Qué formato? (reel, post, carousel, story, short, article)', 'post');
  if (!formato) return;
  try {
    const { pieza } = await api(`/contenido/${id}/derivar`, { method: 'POST', body: { format: formato } });
    toast('Pieza derivada');
    abrirPieza(pieza.id);
  } catch (err) { toast(err.message, true); }
};

function modalNuevaPieza(clienteId) {
  modal('Nueva pieza', `
    <form id="f">
      <label>Título *</label>
      <input name="title" required autofocus placeholder="Reel: cómo elegimos el grano">
      <label>Cliente *</label>
      <select name="client_id" required>
        <option value="">Elegí un cliente…</option>
        ${opcionesClientes(clienteId)}
      </select>
      <div class="fila-campos">
        <div>
          <label>Formato</label>
          <select name="format">
            <option value="reel">Reel</option>
            <option value="post">Post</option>
            <option value="carousel">Carrusel</option>
            <option value="story">Story</option>
            <option value="short">Short</option>
            <option value="video">Video</option>
            <option value="article">Artículo</option>
          </select>
        </div>
        <div>
          <label>Programada</label>
          <input name="scheduled_at" type="date">
        </div>
      </div>
      <label>Gancho</label>
      <input name="hook" placeholder="Lo que hace que no sigan de largo">
      <div class="modal-pie">
        <button type="button" class="btn" onclick="cerrarModal()">Cancelar</button>
        <button type="submit" class="btn btn-primary">Crear pieza</button>
      </div>
    </form>`);

  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.target));
    Object.keys(body).forEach((k) => { if (body[k] === '') delete body[k]; });
    if (body.scheduled_at) body.scheduled_at = `${body.scheduled_at} 10:00:00`;
    try {
      await api('/contenido', { method: 'POST', body });
      cerrarModal();
      toast('Pieza creada');
      renderContenido();
    } catch (err) { toast(err.message, true); }
  };
}

// =============================================================
//  ENTREGABLES — versionado y envío a aprobación
// =============================================================

const ESTADO_ENTREGABLE = {
  draft: 'Borrador', in_review: 'Esperando al cliente', approved: 'Aprobado',
  changes_requested: 'Cambios pedidos', delivered: 'Entregado',
};

async function vistaEntregables() {
  const [{ entregables }, { clientes }] = await Promise.all([
    api('/entregables'), api('/clientes'),
  ]);
  CLIENTES_CACHE = clientes;

  vista.innerHTML = `
    <div class="head">
      <div><h1>Entregables</h1><p>Mockups, diseños y documentos con versionado</p></div>
      <div class="acciones"><button class="btn btn-primary" id="nuevo">+ Nuevo entregable</button></div>
    </div>

    ${entregables.length === 0
      ? '<div class="vacio"><p>Sin entregables todavía.</p></div>'
      : `<div class="grid">${entregables.map((e) => `
          <div class="card" onclick="location.hash='#/entregable/${e.id}'">
            <h3>${esc(e.title)}</h3>
            <div class="meta">${esc(e.client_name)} · ${eti(e.type)}</div>
            <div class="pie">
              <span class="tag ${e.status}">${ESTADO_ENTREGABLE[e.status] ?? e.status}</span>
              <span>v${e.current_version}</span>
              ${e.comentarios_abiertos ? `<span>💬 ${e.comentarios_abiertos}</span>` : ''}
            </div>
          </div>`).join('')}</div>`}
  `;

  $('#nuevo').onclick = () => modalNuevoEntregable();
}

async function vistaEntregable(id) {
  const { entregable, versiones, comentarios, decisiones } = await api(`/entregables/${id}`);
  const actual = versiones[0];

  vista.innerHTML = `
    <div class="head">
      <div>
        <p style="margin-bottom:2px">
          <a href="#/entregables" style="color:var(--tenue);text-decoration:none">← Entregables</a>
        </p>
        <h1>${esc(entregable.title)}</h1>
        <p>${esc(entregable.client_name)} · ${eti(entregable.type)} ·
           <span class="tag ${entregable.status}">${ESTADO_ENTREGABLE[entregable.status]}</span></p>
      </div>
      <div class="acciones">
        <button class="btn" id="nueva-version">+ Versión</button>
        ${entregable.status === 'draft' && entregable.current_version > 0
          ? '<button class="btn btn-primary" id="enviar">Enviar a aprobación</button>' : ''}
      </div>
    </div>

    ${versiones.length === 0
      ? '<div class="vacio"><p>Cargá la primera versión para empezar.</p></div>'
      : `
      <div class="lista" style="margin-bottom:24px">
        ${versiones.map((v) => `
          <div class="fila" style="cursor:default">
            <div class="principal">
              <strong>Versión ${v.version}</strong>
              <div class="sub">
                ${esc(v.changelog || 'Sin descripción de cambios')} ·
                ${esc(v.autor ?? '')} · ${fecha(v.created_at)}
              </div>
            </div>
            ${v.asset_id
              ? `<a class="btn" href="/api/assets/${v.asset_id}/archivo" target="_blank">Ver</a>`
              : v.external_url
                ? `<a class="btn" href="${esc(v.external_url)}" target="_blank" rel="noopener noreferrer">Abrir</a>`
                : ''}
          </div>`).join('')}
      </div>`}

    ${decisiones.length ? `
      <div class="head"><h1 style="font-size:15px">Decisiones del cliente</h1></div>
      <div class="lista" style="margin-bottom:24px">
        ${decisiones.map((d) => `
          <div class="fila" style="cursor:default">
            <div class="principal">
              <strong>${d.decision === 'approved' ? '✓ Aprobado' : '↻ Cambios pedidos'}</strong>
              <div class="sub">${esc(d.decidido_por ?? '')}${d.comment ? ' — "' + esc(d.comment) + '"' : ''}</div>
            </div>
            <span style="font-size:12px;color:var(--tenue)">${fecha(d.decided_at)}</span>
          </div>`).join('')}
      </div>` : ''}

    ${comentarios.length ? `
      <div class="head"><h1 style="font-size:15px">Comentarios</h1></div>
      <div class="lista">
        ${comentarios.map((c) => `
          <div class="fila" style="cursor:default">
            <div class="principal">
              <strong>${esc(c.autor)}${c.is_internal ? ' 🔒' : ''}</strong>
              <div class="sub">${esc(c.body)}${c.anchor_x != null ? ' 📍' : ''}</div>
            </div>
            <span style="font-size:12px;color:var(--tenue)">${fecha(c.created_at)}</span>
          </div>`).join('')}
      </div>` : ''}
  `;

  $('#nueva-version').onclick = () => modalNuevaVersion(id);
  const btnEnviar = $('#enviar');
  if (btnEnviar) btnEnviar.onclick = async () => {
    if (!confirm('Se publica al portal y le avisamos al cliente por mail. ¿Seguimos?')) return;
    try {
      const r = await api(`/entregables/${id}/enviar`, { method: 'POST' });
      toast(r.avisados > 0
        ? `Enviado — avisamos a ${r.avisados} persona(s)`
        : 'Enviado, pero este cliente no tiene usuarios de portal cargados');
      vistaEntregable(id);
    } catch (err) { toast(err.message, true); }
  };
}

function modalNuevoEntregable(clienteId) {
  modal('Nuevo entregable', `
    <form id="f">
      <label>Título *</label>
      <input name="title" required autofocus placeholder="Mockup home, Manual de marca…">
      <label>Cliente *</label>
      <select name="client_id" required>
        <option value="">Elegí un cliente…</option>
        ${opcionesClientes(clienteId)}
      </select>
      <label>Tipo</label>
      <select name="type">
        <option value="mockup">Mockup</option>
        <option value="design">Diseño</option>
        <option value="video">Video</option>
        <option value="document">Documento</option>
        <option value="website">Sitio web</option>
        <option value="other">Otro</option>
      </select>
      <div class="modal-pie">
        <button type="button" class="btn" onclick="cerrarModal()">Cancelar</button>
        <button type="submit" class="btn btn-primary">Crear</button>
      </div>
    </form>`);

  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.target));
    try {
      const { entregable } = await api('/entregables', { method: 'POST', body });
      cerrarModal();
      location.hash = `#/entregable/${entregable.id}`;
    } catch (err) { toast(err.message, true); }
  };
}

function modalNuevaVersion(entregableId) {
  modal('Nueva versión', `
    <p style="font-size:13px;color:var(--suave);margin-bottom:16px">
      Podés apuntar a un archivo de la biblioteca o a un enlace externo (Figma, staging).</p>
    <form id="f">
      <label>Enlace externo</label>
      <input name="external_url" placeholder="https://figma.com/file/…">
      <label>O id de un archivo de la biblioteca</label>
      <input name="asset_id" placeholder="Dejá vacío si usás el enlace">
      <label>Qué cambió</label>
      <textarea name="changelog" placeholder="Ajustes de tipografía y espaciado en el header"></textarea>
      <div class="modal-pie">
        <button type="button" class="btn" onclick="cerrarModal()">Cancelar</button>
        <button type="submit" class="btn btn-primary">Cargar versión</button>
      </div>
    </form>`);

  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.target));
    Object.keys(body).forEach((k) => { if (body[k] === '') delete body[k]; });
    try {
      await api(`/entregables/${entregableId}/versiones`, { method: 'POST', body });
      cerrarModal();
      toast('Versión cargada');
      vistaEntregable(entregableId);
    } catch (err) { toast(err.message, true); }
  };
}

// =============================================================
//  RESULTADOS — analytics
// =============================================================

let ANA_CLIENTE = '';

const numero = (n) => n == null ? '—' : n.toLocaleString('es-AR');

async function vistaAnalytics() {
  const { clientes } = await api('/clientes');
  CLIENTES_CACHE = clientes;

  const q = ANA_CLIENTE ? `?cliente=${ANA_CLIENTE}` : '';
  const { piezas, formatos, evolucion, resumen, mejores } = await api(`/analytics${q}`);

  vista.innerHTML = `
    <div class="head">
      <div><h1>Resultados</h1><p>Rendimiento del contenido publicado</p></div>
      <div class="acciones">
        <select id="f-cliente" style="width:auto">
          <option value="">Todos los clientes</option>
          ${opcionesClientes(ANA_CLIENTE)}
        </select>
      </div>
    </div>

    <div class="metricas">
      <div class="metrica"><div class="n">${resumen.publicadas}</div>
        <div class="l">Piezas publicadas</div></div>
      <div class="metrica"><div class="n">${numero(resumen.alcance_total)}</div>
        <div class="l">Alcance total</div></div>
      <div class="metrica"><div class="n">${numero(resumen.interacciones_totales)}</div>
        <div class="l">Interacciones</div></div>
      <div class="metrica"><div class="n">${resumen.engagement_promedio ?? '—'}${
        resumen.engagement_promedio ? '%' : ''}</div>
        <div class="l">Engagement promedio</div></div>
    </div>

    ${resumen.con_metricas === 0 ? `
      <div class="msg err" style="margin-bottom:22px">
        Todavía no cargaste métricas de ninguna pieza. Sin datos no hay resultados que mostrar —
        cargalas desde cada pieza publicada, o dejá que n8n las empuje desde la API de Instagram.
      </div>` : ''}

    ${evolucion.length > 1 ? `
      <div class="head"><h1 style="font-size:15px">Evolución mensual</h1></div>
      <div class="card" style="cursor:default;margin-bottom:26px">
        ${barras(evolucion.map((e) => ({ etiqueta: e.mes.slice(5), valor: e.reach })))}
      </div>` : ''}

    ${formatos.length ? `
      <div class="head"><h1 style="font-size:15px">Qué formato funciona mejor</h1></div>
      <div class="lista" style="margin-bottom:26px">
        ${formatos.map((f) => `
          <div class="fila" style="cursor:default">
            <div class="principal">
              <strong>${eti(f.formato)}</strong>
              <div class="sub">${f.piezas} pieza(s) · ${numero(f.reach_promedio)} de alcance promedio</div>
            </div>
            <strong>${f.engagement_pct ?? '—'}${f.engagement_pct ? '%' : ''}</strong>
          </div>`).join('')}
      </div>` : ''}

    ${mejores.length ? `
      <div class="head"><h1 style="font-size:15px">Las que mejor rindieron</h1></div>
      <div class="lista" style="margin-bottom:26px">
        ${mejores.map((p, i) => `
          <div class="fila" onclick="cargarMetricas('${p.id}')">
            <strong style="width:22px;color:var(--tenue)">${i + 1}</strong>
            <div class="principal">
              <strong>${esc(p.title)}</strong>
              <div class="sub">${eti(p.format)} · ${numero(p.reach)} de alcance</div>
            </div>
            <strong>${p.engagement_pct}%</strong>
          </div>`).join('')}
      </div>` : ''}

    <div class="head"><h1 style="font-size:15px">Todas las publicadas</h1></div>
    ${piezas.length === 0
      ? '<div class="vacio"><p>Todavía no hay piezas publicadas.</p></div>'
      : `<div class="lista">${piezas.map((p) => `
          <div class="fila" onclick="cargarMetricas('${p.id}')">
            <div class="principal">
              <strong>${esc(p.title)}</strong>
              <div class="sub">${esc(p.client_name)} · ${eti(p.format)}${
                p.published_at ? ' · ' + fecha(p.published_at) : ''}</div>
            </div>
            ${p.tiene_metricas
              ? `<span style="font-size:12.5px;color:var(--suave)">${numero(p.reach)} alcance</span>
                 <strong>${p.engagement_pct ?? '—'}%</strong>`
              : '<span class="tag">Sin métricas</span>'}
          </div>`).join('')}</div>`}
  `;

  $('#f-cliente').onchange = (e) => { ANA_CLIENTE = e.target.value; vistaAnalytics(); };
}

/** Gráfico de barras en SVG, sin librerías. */
function barras(datos) {
  if (datos.length === 0) return '';
  const max = Math.max(...datos.map((d) => d.valor), 1);
  const ancho = 100 / datos.length;

  return `
    <div style="display:flex;align-items:flex-end;gap:6px;height:130px">
      ${datos.map((d) => `
        <div style="flex:1;display:flex;flex-direction:column;align-items:center;gap:5px;height:100%">
          <div style="flex:1;display:flex;align-items:flex-end;width:100%">
            <div title="${numero(d.valor)}"
                 style="width:100%;background:var(--acento);border-radius:4px 4px 0 0;
                        height:${Math.max(3, (d.valor / max) * 100)}%"></div>
          </div>
          <span style="font-size:10.5px;color:var(--tenue)">${esc(d.etiqueta)}</span>
        </div>`).join('')}
    </div>`;
}

window.cargarMetricas = async (piezaId) => {
  const { pieza, historial } = await api(`/analytics/pieza/${piezaId}`);
  const ultima = historial[historial.length - 1] ?? {};

  modal(`Métricas · ${pieza.title}`, `
    ${historial.length ? `
      <p style="font-size:12.5px;color:var(--tenue);margin-bottom:14px">
        ${historial.length} captura(s). La última del ${fecha(ultima.captured_at)}.</p>` : ''}

    <form id="f">
      <div class="fila-campos">
        <div><label>Impresiones</label><input name="impressions" value="${ultima.impressions ?? ''}"></div>
        <div><label>Alcance</label><input name="reach" value="${ultima.reach ?? ''}"></div>
      </div>
      <div class="fila-campos">
        <div><label>Me gusta</label><input name="likes" value="${ultima.likes ?? ''}"></div>
        <div><label>Comentarios</label><input name="comments" value="${ultima.comments ?? ''}"></div>
      </div>
      <div class="fila-campos">
        <div><label>Guardados</label><input name="saves" value="${ultima.saves ?? ''}"></div>
        <div><label>Compartidos</label><input name="shares" value="${ultima.shares ?? ''}"></div>
      </div>
      <div class="modal-pie">
        <button type="button" class="btn" onclick="cerrarModal()">Cancelar</button>
        <button type="submit" class="btn btn-primary">Guardar captura</button>
      </div>
    </form>`);

  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.target));
    const body = { content_item_id: piezaId };
    for (const [k, v] of Object.entries(d)) {
      if (String(v).trim() !== '') body[k] = Math.round(Number(v));
    }
    try {
      await api('/analytics/metricas', { method: 'POST', body });
      cerrarModal();
      toast('Métricas guardadas');
      vistaAnalytics();
    } catch (err) { toast(err.message, true); }
  };
};

// =============================================================
//  AUTOMATIZACIONES
// =============================================================

async function vistaAutomatizaciones() {
  const [{ automatizaciones, eventos_disponibles }, { clientes }] = await Promise.all([
    api('/automatizaciones'), api('/clientes'),
  ]);
  CLIENTES_CACHE = clientes;
  window.__EVENTOS = eventos_disponibles;

  vista.innerHTML = `
    <div class="head">
      <div>
        <h1>Automatizaciones</h1>
        <p>La app anuncia lo que pasa; n8n decide qué hacer con eso</p>
      </div>
      <div class="acciones"><button class="btn btn-primary" id="nueva">+ Nueva</button></div>
    </div>

    ${automatizaciones.length === 0
      ? `<div class="vacio">
           <p>Sin automatizaciones. Creá la primera apuntando a un webhook de n8n:<br>
              por ejemplo, avisar a Slack cuando un cliente aprueba contenido.</p>
         </div>`
      : `<div class="lista">${automatizaciones.map((a) => `
          <div class="fila" onclick="verAutomatizacion('${a.id}')">
            <div class="principal">
              <strong>${a.is_enabled ? '' : '⏸ '}${esc(a.name)}</strong>
              <div class="sub">
                ${a.trigger_type === 'event' ? `al ocurrir <code>${esc(a.event_name)}</code>`
                  : a.trigger_type === 'cron' ? `según cron <code>${esc(a.cron_expr)}</code>`
                  : 'manual'}
                ${a.client_name ? ` · solo ${esc(a.client_name)}` : ' · todos los clientes'}
              </div>
            </div>
            ${a.errores_7d > 0
              ? `<span class="tag urgent">${a.errores_7d} error(es)</span>`
              : a.corridas_7d > 0 ? `<span class="tag done">${a.corridas_7d} corridas</span>` : ''}
            ${a.last_status ? `<span class="tag ${a.last_status === 'success' ? 'done' : 'urgent'}">
              ${a.last_status === 'success' ? 'OK' : 'Error'}</span>` : ''}
          </div>`).join('')}</div>`}
  `;

  $('#nueva').onclick = () => modalNuevaAutomatizacion();
}

window.verAutomatizacion = async (id) => {
  const { automatizacion: a, corridas } = await api(`/automatizaciones/${id}`);

  modal(a.name, `
    <div class="lista" style="margin-bottom:16px">
      <div class="fila" style="cursor:default">
        <div class="principal"><strong>Se dispara</strong></div>
        <span>${a.trigger_type === 'event' ? a.event_name : a.cron_expr ?? 'manual'}</span></div>
      <div class="fila" style="cursor:default">
        <div class="principal"><strong>Webhook</strong></div>
        <span style="font-size:11.5px;color:var(--tenue);word-break:break-all">${esc(a.webhook_url)}</span></div>
      <div class="fila" style="cursor:default">
        <div class="principal"><strong>Estado</strong></div>
        <span class="tag ${a.is_enabled ? 'done' : ''}">${a.is_enabled ? 'Activa' : 'Pausada'}</span></div>
    </div>

    <label>Últimas corridas</label>
    ${corridas.length === 0
      ? '<p style="font-size:13px;color:var(--tenue)">Todavía no se ejecutó.</p>'
      : `<div class="lista">${corridas.slice(0, 10).map((c) => `
          <div class="fila" style="cursor:default">
            <div class="principal">
              <strong style="color:${c.status === 'success' ? 'var(--ok)' : 'var(--error)'}">
                ${c.status === 'success' ? '✓ OK' : '✕ Error'}</strong>
              ${c.error_message ? `<div class="sub">${esc(c.error_message)}</div>` : ''}
            </div>
            <span style="font-size:11.5px;color:var(--tenue)">${fecha(c.started_at)}</span>
          </div>`).join('')}</div>`}

    <div class="modal-pie">
      <button class="btn" onclick="alternarAutomatizacion('${a.id}', ${a.is_enabled ? 'false' : 'true'})">
        ${a.is_enabled ? 'Pausar' : 'Activar'}</button>
      <button class="btn" onclick="probarAutomatizacion('${a.id}')">Probar ahora</button>
      <button class="btn btn-primary" onclick="cerrarModal()">Cerrar</button>
    </div>`);
};

window.probarAutomatizacion = async (id) => {
  try {
    const r = await api(`/automatizaciones/${id}/probar`, { method: 'POST' });
    const ok = r.ultima_corrida?.status === 'success';
    toast(ok ? 'El webhook respondió bien' : `Falló: ${r.ultima_corrida?.error_message ?? 'sin respuesta'}`, !ok);
    verAutomatizacion(id);
  } catch (err) { toast(err.message, true); }
};

window.alternarAutomatizacion = async (id, activar) => {
  await api(`/automatizaciones/${id}`, { method: 'PATCH', body: { is_enabled: activar } });
  cerrarModal();
  toast(activar ? 'Activada' : 'Pausada');
  vistaAutomatizaciones();
};

function modalNuevaAutomatizacion() {
  modal('Nueva automatización', `
    <p style="font-size:13px;color:var(--suave);margin-bottom:16px">
      Cuando ocurra el evento elegido, mandamos un POST firmado al webhook de n8n.</p>
    <form id="f">
      <label>Nombre *</label>
      <input name="name" required autofocus placeholder="Avisar a Slack cuando aprueban contenido">
      <label>Evento *</label>
      <select name="event_name" required>
        ${(window.__EVENTOS ?? []).map((e) => `<option value="${e}">${e}</option>`).join('')}
      </select>
      <label>Webhook de n8n *</label>
      <input name="webhook_url" required placeholder="https://n8n.tu-dominio.com/webhook/...">
      <label>Cliente</label>
      <select name="client_id">
        <option value="">Todos los clientes</option>
        ${opcionesClientes()}
      </select>
      <div class="modal-pie">
        <button type="button" class="btn" onclick="cerrarModal()">Cancelar</button>
        <button type="submit" class="btn btn-primary">Crear</button>
      </div>
    </form>`);

  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.target));
    body.trigger_type = 'event';
    if (!body.client_id) delete body.client_id;
    try {
      await api('/automatizaciones', { method: 'POST', body });
      cerrarModal();
      toast('Automatización creada');
      vistaAutomatizaciones();
    } catch (err) { toast(err.message, true); }
  };
}

// =============================================================
//  FINANZAS
// =============================================================

/** Los montos viven en centavos. Se dividen solo para mostrarse. */
const plata = (centavos, moneda = 'ARS') =>
  new Intl.NumberFormat('es-AR', { style: 'currency', currency: moneda, maximumFractionDigits: 0 })
    .format((centavos ?? 0) / 100);

const ESTADO_FACTURA = {
  draft: 'Borrador', sent: 'Enviada', paid: 'Cobrada', overdue: 'Vencida', void: 'Anulada',
};
const ESTADO_PROPUESTA = {
  draft: 'Borrador', sent: 'Enviada', accepted: 'Aceptada', rejected: 'Rechazada', expired: 'Vencida',
};

let FIN_TAB = 'facturas';

async function vistaFinanzas() {
  const [{ resumen, retainers }, { clientes }] = await Promise.all([
    api('/finanzas/resumen'), api('/clientes'),
  ]);
  CLIENTES_CACHE = clientes;

  const esOwner = USUARIO.role === 'owner';

  vista.innerHTML = `
    <div class="head">
      <div><h1>Finanzas</h1><p>Propuestas, facturación y horas</p></div>
    </div>

    <div class="metricas">
      <div class="metrica"><div class="n">${plata(resumen.cobrado_anio_cents)}</div>
        <div class="l">Cobrado este año</div></div>
      <div class="metrica"><div class="n">${plata(resumen.por_cobrar_cents)}</div>
        <div class="l">Por cobrar</div></div>
      <div class="metrica ${resumen.vencido_cents > 0 ? 'alerta' : ''}">
        <div class="n">${plata(resumen.vencido_cents)}</div>
        <div class="l">Vencido</div></div>
      <div class="metrica"><div class="n">${plata(resumen.propuestas_abiertas_cents)}</div>
        <div class="l">En propuestas abiertas</div></div>
    </div>

    ${retainers.length ? `
      <div class="head"><h1 style="font-size:15px">Abonos del mes</h1></div>
      <div class="lista" style="margin-bottom:26px">
        ${retainers.map((r) => `
          <div class="fila" style="cursor:default">
            <div class="principal">
              <strong>${esc(r.client_name)} — ${esc(r.name)}</strong>
              <div class="sub">${r.horas_mes} de ${r.monthly_hours ?? '—'} horas · ${plata(r.monthly_amount_cents, r.currency)}/mes</div>
            </div>
            ${r.pct_consumido !== null ? `
              <div style="width:110px">
                <div class="barra-progreso">
                  <span style="width:${Math.min(100, r.pct_consumido)}%;
                        background:${r.excedido ? 'var(--error)' : 'var(--acento)'}"></span>
                </div>
                <div style="font-size:11px;color:var(--tenue);text-align:right;margin-top:3px">
                  ${r.pct_consumido}%</div>
              </div>` : ''}
            ${r.excedido ? '<span class="tag urgent">Excedido</span>' : ''}
          </div>`).join('')}
      </div>` : ''}

    <div class="tabs">
      <button data-tab="facturas"   class="${FIN_TAB === 'facturas' ? 'activo' : ''}">Facturas</button>
      <button data-tab="propuestas" class="${FIN_TAB === 'propuestas' ? 'activo' : ''}">Propuestas</button>
      <button data-tab="horas"      class="${FIN_TAB === 'horas' ? 'activo' : ''}">Horas</button>
      ${esOwner ? `<button data-tab="rentabilidad" class="${FIN_TAB === 'rentabilidad' ? 'activo' : ''}">Rentabilidad</button>` : ''}
    </div>

    <div id="fin-cuerpo"></div>
  `;

  document.querySelectorAll('.tabs button').forEach((b) => {
    b.onclick = () => { FIN_TAB = b.dataset.tab; vistaFinanzas(); };
  });

  renderTabFinanzas();
}

async function renderTabFinanzas() {
  const cuerpo = $('#fin-cuerpo');
  cuerpo.innerHTML = '<div class="vacio">Cargando…</div>';

  if (FIN_TAB === 'facturas') return renderFacturas(cuerpo);
  if (FIN_TAB === 'propuestas') return renderPropuestas(cuerpo);
  if (FIN_TAB === 'horas') return renderHoras(cuerpo);
  return renderRentabilidad(cuerpo);
}

async function renderFacturas(cuerpo) {
  const { facturas } = await api('/finanzas/facturas');

  cuerpo.innerHTML = `
    <div class="head" style="margin-bottom:14px">
      <span style="font-size:13px;color:var(--tenue)">${facturas.length} factura(s)</span>
      <button class="btn btn-primary" id="nueva">+ Nueva factura</button>
    </div>
    ${facturas.length === 0
      ? '<div class="vacio"><p>Sin facturas todavía.</p></div>'
      : `<div class="lista">${facturas.map((f) => `
          <div class="fila" onclick="location.hash='#/factura/${f.id}'">
            <div class="principal">
              <strong>${esc(f.number)} · ${esc(f.client_name)}</strong>
              <div class="sub">${f.lineas} línea(s) · emitida ${f.issue_date}${
                f.due_date ? ` · vence ${f.due_date}` : ''}</div>
            </div>
            <strong style="font-size:14px">${plata(f.total_cents, f.currency)}</strong>
            <span class="tag ${f.vencida ? 'urgent' : f.status === 'paid' ? 'done' : f.status}">
              ${f.vencida ? 'Vencida' : ESTADO_FACTURA[f.status]}
            </span>
          </div>`).join('')}</div>`}
  `;
  $('#nueva').onclick = () => modalNuevaFactura();
}

async function renderPropuestas(cuerpo) {
  const { propuestas } = await api('/finanzas/propuestas');

  cuerpo.innerHTML = `
    <div class="head" style="margin-bottom:14px">
      <span style="font-size:13px;color:var(--tenue)">${propuestas.length} propuesta(s)</span>
      <button class="btn btn-primary" id="nueva">+ Nueva propuesta</button>
    </div>
    ${propuestas.length === 0
      ? '<div class="vacio"><p>Sin propuestas todavía.</p></div>'
      : `<div class="lista">${propuestas.map((p) => `
          <div class="fila" onclick="abrirPropuesta('${p.id}')">
            <div class="principal">
              <strong>${esc(p.number)} · ${esc(p.title)}</strong>
              <div class="sub">${esc(p.client_name)}${p.valid_until ? ` · válida hasta ${p.valid_until}` : ''}</div>
            </div>
            <strong style="font-size:14px">${plata(p.total_cents, p.currency)}</strong>
            <span class="tag ${p.status === 'accepted' ? 'done' : p.status === 'rejected' ? 'urgent' : p.status}">
              ${ESTADO_PROPUESTA[p.status]}
            </span>
          </div>`).join('')}</div>`}
  `;
  $('#nueva').onclick = () => modalNuevaPropuesta();
}

async function renderHoras(cuerpo) {
  const { horas, total_horas, total_facturables } = await api('/finanzas/horas');

  cuerpo.innerHTML = `
    <div class="head" style="margin-bottom:14px">
      <span style="font-size:13px;color:var(--tenue)">
        ${total_horas} h cargadas · ${total_facturables} h facturables</span>
      <button class="btn btn-primary" id="cargar">+ Cargar horas</button>
    </div>
    ${horas.length === 0
      ? '<div class="vacio"><p>Sin horas cargadas.</p></div>'
      : `<div class="lista">${horas.map((h) => `
          <div class="fila" style="cursor:default">
            <div class="principal">
              <strong>${esc(h.description || 'Sin descripción')}</strong>
              <div class="sub">${esc(h.client_name)}${h.project_name ? ' · ' + esc(h.project_name) : ''} · ${esc(h.persona)}</div>
            </div>
            <span style="font-size:12px;color:var(--tenue)">${h.entry_date}</span>
            <strong>${Math.round((h.minutes / 60) * 10) / 10} h</strong>
            ${h.is_billable ? '' : '<span class="tag">No facturable</span>'}
          </div>`).join('')}</div>`}
  `;
  $('#cargar').onclick = () => modalCargarHoras();
}

async function renderRentabilidad(cuerpo) {
  const { rentabilidad, advertencia } = await api('/finanzas/rentabilidad');

  cuerpo.innerHTML = `
    ${advertencia ? `<div class="msg err" style="margin-bottom:16px">${esc(advertencia)}</div>` : ''}
    <p style="font-size:12.5px;color:var(--tenue);margin-bottom:14px">
      El costo sale de la tarifa por hora de cada persona. Sin tarifas cargadas, el margen se lee inflado.</p>

    ${rentabilidad.length === 0
      ? '<div class="vacio"><p>Sin datos todavía.</p></div>'
      : `<div class="lista">${rentabilidad.map((r) => `
          <div class="fila" style="cursor:default">
            <div class="principal">
              <strong>${esc(r.client_name)}</strong>
              <div class="sub">
                ${r.horas} h invertidas · costo ${plata(r.costo_cents)}
                ${r.tarifa_efectiva_cents ? ` · ${plata(r.tarifa_efectiva_cents)}/hora efectiva` : ''}
              </div>
            </div>
            <div style="text-align:right">
              <strong style="font-size:14px">${plata(r.cobrado_cents)}</strong>
              <div style="font-size:11px;color:var(--tenue)">cobrado</div>
            </div>
            <div style="text-align:right;min-width:92px">
              <strong style="font-size:14px;color:${
                r.margen_cents >= 0 ? 'var(--ok)' : 'var(--error)'}">${plata(r.margen_cents)}</strong>
              <div style="font-size:11px;color:var(--tenue)">
                ${r.margen_pct !== null ? r.margen_pct + '% margen' : 'sin facturar'}</div>
            </div>
          </div>`).join('')}</div>`}
  `;
}

// ----- Detalle de factura -----

async function vistaFactura(id) {
  const { factura, items } = await api(`/finanzas/facturas/${id}`);

  vista.innerHTML = `
    <div class="head">
      <div>
        <p style="margin-bottom:2px">
          <a href="#/finanzas" style="color:var(--tenue);text-decoration:none">← Finanzas</a></p>
        <h1>Factura ${esc(factura.number)}</h1>
        <p>${esc(factura.client_name)} ·
           <span class="tag ${factura.status === 'paid' ? 'done' : factura.status}">
             ${ESTADO_FACTURA[factura.status]}</span></p>
      </div>
      <div class="acciones">
        ${factura.status === 'draft' ? `
          <button class="btn" id="linea">+ Línea</button>
          <button class="btn btn-primary" id="enviar">Enviar al cliente</button>` : ''}
        ${factura.status === 'sent' ? '<button class="btn btn-primary" id="cobrada">Marcar cobrada</button>' : ''}
      </div>
    </div>

    ${items.length === 0
      ? '<div class="vacio"><p>Sin líneas. Agregá la primera.</p></div>'
      : `<div class="lista" style="margin-bottom:18px">
          ${items.map((i) => `
            <div class="fila" style="cursor:default">
              <div class="principal">
                <strong>${esc(i.description)}</strong>
                <div class="sub">${i.quantity} × ${plata(i.unit_price_cents, factura.currency)}</div>
              </div>
              <strong>${plata(Math.round(i.quantity * i.unit_price_cents), factura.currency)}</strong>
            </div>`).join('')}
        </div>

        <div class="card" style="cursor:default;max-width:320px;margin-left:auto">
          <div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:6px">
            <span style="color:var(--suave)">Subtotal</span>
            <span>${plata(factura.subtotal_cents, factura.currency)}</span></div>
          ${factura.tax_cents ? `
            <div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:6px">
              <span style="color:var(--suave)">Impuestos</span>
              <span>${plata(factura.tax_cents, factura.currency)}</span></div>` : ''}
          <div style="display:flex;justify-content:space-between;font-size:16px;font-weight:650;
                      padding-top:9px;border-top:1px solid var(--borde)">
            <span>Total</span>
            <span>${plata(factura.total_cents, factura.currency)}</span></div>
        </div>`}
  `;

  const btnLinea = $('#linea');
  if (btnLinea) btnLinea.onclick = () => modalLinea(id);

  const btnEnviar = $('#enviar');
  if (btnEnviar) btnEnviar.onclick = async () => {
    try {
      const r = await api(`/finanzas/facturas/${id}/enviar`, { method: 'POST' });
      toast(r.avisados > 0 ? `Enviada — avisamos a ${r.avisados} persona(s)` : 'Enviada');
      vistaFactura(id);
    } catch (err) { toast(err.message, true); }
  };

  const btnCobrada = $('#cobrada');
  if (btnCobrada) btnCobrada.onclick = async () => {
    await api(`/finanzas/facturas/${id}`, { method: 'PATCH', body: { status: 'paid' } });
    toast('Marcada como cobrada');
    vistaFactura(id);
  };
}

// ----- Modales -----

/** Convierte pesos escritos por una persona a centavos enteros. */
function aCentavos(valor) {
  const n = Number(String(valor).replace(/[^\d.,-]/g, '').replace(',', '.'));
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100);
}

function modalNuevaFactura(clienteId) {
  modal('Nueva factura', `
    <form id="f">
      <label>Cliente *</label>
      <select name="client_id" required>
        <option value="">Elegí un cliente…</option>
        ${opcionesClientes(clienteId)}
      </select>
      <div class="fila-campos">
        <div><label>Fecha de emisión</label><input name="issue_date" type="date"></div>
        <div><label>Vencimiento</label><input name="due_date" type="date"></div>
      </div>
      <div class="modal-pie">
        <button type="button" class="btn" onclick="cerrarModal()">Cancelar</button>
        <button type="submit" class="btn btn-primary">Crear</button>
      </div>
    </form>`);

  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.target));
    Object.keys(body).forEach((k) => { if (body[k] === '') delete body[k]; });
    try {
      const { factura } = await api('/finanzas/facturas', { method: 'POST', body });
      cerrarModal();
      location.hash = `#/factura/${factura.id}`;
    } catch (err) { toast(err.message, true); }
  };
}

function modalLinea(facturaId) {
  modal('Agregar línea', `
    <form id="f">
      <label>Descripción *</label>
      <input name="description" required autofocus placeholder="Producción de 12 piezas">
      <div class="fila-campos">
        <div><label>Cantidad</label><input name="quantity" value="1"></div>
        <div><label>Precio unitario ($)</label><input name="precio" placeholder="25000" required></div>
      </div>
      <label>Impuesto (%)</label>
      <input name="impuesto" placeholder="21 — dejá vacío si no corresponde">
      <div class="modal-pie">
        <button type="button" class="btn" onclick="cerrarModal()">Cancelar</button>
        <button type="submit" class="btn btn-primary">Agregar</button>
      </div>
    </form>`);

  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.target));
    const centavos = aCentavos(d.precio);
    if (centavos === null) return toast('Precio inválido', true);

    try {
      await api(`/finanzas/facturas/${facturaId}/items`, {
        method: 'POST',
        body: {
          description: d.description,
          quantity: Number(String(d.quantity).replace(',', '.')) || 1,
          unit_price_cents: centavos,
          tasa_impuesto: d.impuesto ? Number(d.impuesto) / 100 : 0,
        },
      });
      cerrarModal();
      vistaFactura(facturaId);
    } catch (err) { toast(err.message, true); }
  };
}

function modalNuevaPropuesta(clienteId) {
  modal('Nueva propuesta', `
    <form id="f">
      <label>Cliente *</label>
      <select name="client_id" required>
        <option value="">Elegí un cliente…</option>
        ${opcionesClientes(clienteId)}
      </select>
      <label>Título *</label>
      <input name="title" required placeholder="Rediseño de marca">
      <div class="fila-campos">
        <div><label>Monto ($) *</label><input name="monto" required placeholder="450000"></div>
        <div><label>Válida hasta</label><input name="valid_until" type="date"></div>
      </div>
      <label>Detalle</label>
      <textarea name="body" rows="6" placeholder="Alcance, entregables, plazos y condiciones…"></textarea>
      <div class="modal-pie">
        <button type="button" class="btn" onclick="cerrarModal()">Cancelar</button>
        <button type="submit" class="btn btn-primary">Crear</button>
      </div>
    </form>`);

  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.target));
    const centavos = aCentavos(d.monto);
    if (centavos === null) return toast('Monto inválido', true);

    try {
      await api('/finanzas/propuestas', {
        method: 'POST',
        body: {
          client_id: d.client_id, title: d.title, body: d.body,
          total_cents: centavos, valid_until: d.valid_until || null,
        },
      });
      cerrarModal();
      toast('Propuesta creada');
      renderTabFinanzas();
    } catch (err) { toast(err.message, true); }
  };
}

window.abrirPropuesta = async (id) => {
  const { propuestas } = await api('/finanzas/propuestas');
  const p = propuestas.find((x) => x.id === id);
  if (!p) return;

  modal(`${p.number} · ${p.title}`, `
    <div class="lista" style="margin-bottom:16px">
      <div class="fila" style="cursor:default">
        <div class="principal"><strong>Cliente</strong></div><span>${esc(p.client_name)}</span></div>
      <div class="fila" style="cursor:default">
        <div class="principal"><strong>Monto</strong></div>
        <span>${plata(p.total_cents, p.currency)}</span></div>
      <div class="fila" style="cursor:default">
        <div class="principal"><strong>Estado</strong></div>
        <span class="tag ${p.status === 'accepted' ? 'done' : p.status}">${ESTADO_PROPUESTA[p.status]}</span></div>
    </div>
    ${p.body ? `<div style="white-space:pre-wrap;font-size:13.5px;line-height:1.6;
                            background:var(--bg);padding:14px;border-radius:8px">${esc(p.body)}</div>` : ''}
    <div class="modal-pie">
      ${p.status === 'draft'
        ? `<button class="btn btn-primary" onclick="enviarPropuesta('${p.id}')">Enviar al cliente</button>`
        : '<button class="btn btn-primary" onclick="cerrarModal()">Cerrar</button>'}
    </div>`);
};

window.enviarPropuesta = async (id) => {
  try {
    const r = await api(`/finanzas/propuestas/${id}/enviar`, { method: 'POST' });
    cerrarModal();
    toast(r.avisados > 0 ? `Enviada — avisamos a ${r.avisados} persona(s)` : 'Enviada');
    renderTabFinanzas();
  } catch (err) { toast(err.message, true); }
};

function modalCargarHoras(clienteId) {
  modal('Cargar horas', `
    <form id="f">
      <label>Cliente *</label>
      <select name="client_id" required>
        <option value="">Elegí un cliente…</option>
        ${opcionesClientes(clienteId)}
      </select>
      <div class="fila-campos">
        <div><label>Horas *</label><input name="horas" required placeholder="2.5" autofocus></div>
        <div><label>Fecha</label><input name="entry_date" type="date"
             value="${new Date().toISOString().slice(0, 10)}"></div>
      </div>
      <label>En qué trabajaste</label>
      <input name="description" placeholder="Edición de los reels de agosto">
      <label style="display:flex;align-items:center;gap:8px;margin-top:14px">
        <input type="checkbox" name="no_facturable" style="width:auto">
        <span style="font-weight:500;color:var(--texto)">No facturable</span>
      </label>
      <div class="modal-pie">
        <button type="button" class="btn" onclick="cerrarModal()">Cancelar</button>
        <button type="submit" class="btn btn-primary">Cargar</button>
      </div>
    </form>`);

  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.target));
    try {
      await api('/finanzas/horas', {
        method: 'POST',
        body: {
          client_id: d.client_id,
          horas: Number(String(d.horas).replace(',', '.')),
          description: d.description,
          entry_date: d.entry_date,
          is_billable: !d.no_facturable,
        },
      });
      cerrarModal();
      toast('Horas cargadas');
      renderTabFinanzas();
    } catch (err) { toast(err.message, true); }
  };
}

// =============================================================
//  WEB — sitios, uptime, vencimientos y deploys
// =============================================================

async function vistaWeb() {
  const [{ sitios, vencimientos }, { clientes }] = await Promise.all([
    api('/web'), api('/clientes'),
  ]);
  CLIENTES_CACHE = clientes;

  const criticos = vencimientos.filter((v) => v.dias <= 14);

  vista.innerHTML = `
    <div class="head">
      <div><h1>Web</h1><p>${sitios.length} sitio${sitios.length === 1 ? '' : 's'} bajo monitoreo</p></div>
      <div class="acciones"><button class="btn btn-primary" id="nuevo">+ Nuevo sitio</button></div>
    </div>

    ${criticos.length ? `
      <div class="msg err" style="margin-bottom:20px">
        <strong>Vencimientos urgentes</strong><br>
        ${criticos.map((v) => `${esc(v.domain)} — el ${v.tipo} vence en ${v.dias} día${v.dias === 1 ? '' : 's'}`).join('<br>')}
      </div>` : ''}

    ${sitios.length === 0
      ? '<div class="vacio"><p>Sin sitios cargados. Agregá el primero para empezar a monitorearlo.</p></div>'
      : `<div class="grid">${sitios.map(tarjetaSitio).join('')}</div>`}

    ${vencimientos.length > criticos.length ? `
      <div class="head" style="margin-top:30px"><h1 style="font-size:15px">Próximos vencimientos</h1></div>
      <div class="lista">
        ${vencimientos.filter((v) => v.dias > 14).map((v) => `
          <div class="fila" style="cursor:default">
            <div class="principal">
              <strong>${esc(v.domain)}</strong>
              <div class="sub">${v.tipo === 'ssl' ? 'Certificado SSL' : 'Dominio'}</div>
            </div>
            <span style="font-size:12.5px;color:var(--suave)">en ${v.dias} días</span>
          </div>`).join('')}
      </div>` : ''}
  `;

  $('#nuevo').onclick = () => modalNuevoSitio();
}

function tarjetaSitio(s) {
  const arriba = s.last_status_code === null ? null : s.last_status_code < 400;
  const punto = arriba === null ? '⚪' : arriba ? '🟢' : '🔴';
  const estado = arriba === null ? 'Sin chequear aún' : arriba ? 'En línea' : 'No responde';

  return `
    <div class="card" onclick="location.hash='#/sitio/${s.id}'">
      <h3>${punto} ${esc(s.domain)}</h3>
      <div class="meta">${esc(s.client_name)}${s.stack ? ' · ' + esc(s.stack) : ''}</div>
      <div class="pie">
        <span class="tag ${arriba === false ? 'urgent' : arriba ? 'done' : ''}">${estado}</span>
        ${s.uptime_30d !== null ? `<span>${s.uptime_30d}% · 30d</span>` : ''}
        ${s.ms_promedio ? `<span>${Math.round(s.ms_promedio)} ms</span>` : ''}
      </div>
    </div>`;
}

async function vistaSitio(id) {
  const { sitio, chequeos, deploys } = await api(`/web/${id}`);
  const caidas = chequeos.filter((c) => !c.is_up).length;

  vista.innerHTML = `
    <div class="head">
      <div>
        <p style="margin-bottom:2px"><a href="#/web" style="color:var(--tenue);text-decoration:none">← Web</a></p>
        <h1>${esc(sitio.domain)}</h1>
        <p>${esc(sitio.client_name)}${sitio.stack ? ' · ' + esc(sitio.stack) : ''}</p>
      </div>
      <div class="acciones">
        <button class="btn" id="chequear">Chequear ahora</button>
        <button class="btn" id="deploy">+ Deploy</button>
        <button class="btn" id="editar">Editar</button>
      </div>
    </div>

    <div class="metricas">
      <div class="metrica">
        <div class="n">${sitio.last_status_code ?? '—'}</div>
        <div class="l">Último código</div>
      </div>
      <div class="metrica">
        <div class="n">${sitio.last_response_ms ? sitio.last_response_ms + ' ms' : '—'}</div>
        <div class="l">Respuesta</div>
      </div>
      <div class="metrica ${caidas > 0 ? 'alerta' : ''}">
        <div class="n">${caidas}</div>
        <div class="l">Caídas recientes</div>
      </div>
      <div class="metrica ${diasCriticos(sitio.dias_dominio)}">
        <div class="n">${sitio.dias_dominio ?? '—'}</div>
        <div class="l">Días de dominio</div>
      </div>
      <div class="metrica ${diasCriticos(sitio.dias_ssl)}">
        <div class="n">${sitio.dias_ssl ?? '—'}</div>
        <div class="l">Días de SSL</div>
      </div>
    </div>

    <div class="head"><h1 style="font-size:15px">Datos técnicos</h1></div>
    <div class="lista" style="margin-bottom:26px">
      ${[
        ['Registrar', sitio.registrar],
        ['Hosting', sitio.hosting_provider],
        ['Stack', sitio.stack],
        ['Repositorio', sitio.repo_url],
        ['Staging', sitio.staging_url],
        ['Producción', sitio.production_url || `https://${sitio.domain}`],
      ].filter(([, v]) => v).map(([k, v]) => `
        <div class="fila" style="cursor:default">
          <div class="principal"><strong>${k}</strong></div>
          ${String(v).startsWith('http')
            ? `<a href="${esc(v)}" target="_blank" rel="noopener noreferrer"
                 style="font-size:12.5px;color:var(--suave)">${esc(v)}</a>`
            : `<span style="font-size:12.5px;color:var(--suave)">${esc(v)}</span>`}
        </div>`).join('')}
    </div>

    <div class="head"><h1 style="font-size:15px">Deploys</h1></div>
    ${deploys.length === 0
      ? '<div class="vacio"><p>Sin deploys registrados.</p></div>'
      : `<div class="lista" style="margin-bottom:26px">${deploys.map((d) => `
          <div class="fila" style="cursor:default">
            <div class="principal">
              <strong>${esc(d.version || 'Sin versión')}
                ${d.environment === 'staging' ? '<span class="tag">staging</span>' : ''}</strong>
              <div class="sub">${esc(d.changelog || 'Sin descripción')} · ${esc(d.autor ?? '')}</div>
            </div>
            ${d.visible_to_client ? '<span class="tag done">Visible al cliente</span>' : ''}
            <span style="font-size:12px;color:var(--tenue)">${fecha(d.deployed_at)}</span>
          </div>`).join('')}</div>`}

    <div class="head"><h1 style="font-size:15px">Últimos chequeos</h1></div>
    ${chequeos.length === 0
      ? '<div class="vacio"><p>Todavía no se chequeó. El cron corre cada 5 minutos.</p></div>'
      : `<div style="display:flex;gap:2px;flex-wrap:wrap;background:var(--panel);
                     border:1px solid var(--borde);border-radius:var(--radio);padding:14px">
          ${chequeos.slice().reverse().map((c) => `
            <span title="${esc(c.checked_at)} — ${c.status_code || 'sin respuesta'} (${c.response_ms ?? '?'} ms)"
                  style="width:7px;height:24px;border-radius:2px;
                         background:${c.is_up ? 'var(--ok)' : 'var(--error)'}"></span>`).join('')}
        </div>`}
  `;

  $('#chequear').onclick = async () => {
    toast('Chequeando…');
    try {
      const r = await api(`/web/${id}/chequear`, { method: 'POST' });
      toast(r.resultado?.isUp
        ? `En línea (${r.resultado.statusCode}, ${r.resultado.responseMs} ms)`
        : 'El sitio no responde', !r.resultado?.isUp);
      vistaSitio(id);
    } catch (err) { toast(err.message, true); }
  };
  $('#deploy').onclick = () => modalDeploy(id);
  $('#editar').onclick = () => modalEditarSitio(sitio);
}

const diasCriticos = (d) => (d !== null && d !== undefined && d <= 14 ? 'alerta' : '');

function modalNuevoSitio(clienteId) {
  modal('Nuevo sitio', `
    <form id="f">
      <label>Cliente *</label>
      <select name="client_id" required>
        <option value="">Elegí un cliente…</option>
        ${opcionesClientes(clienteId)}
      </select>
      <label>Dominio *</label>
      <input name="domain" required placeholder="cliente.com" autofocus>
      <div class="fila-campos">
        <div><label>Registrar</label><input name="registrar" placeholder="NIC.ar, Namecheap…"></div>
        <div><label>Hosting</label><input name="hosting_provider" placeholder="Cloudflare Pages"></div>
      </div>
      <div class="fila-campos">
        <div><label>Vence el dominio</label><input name="domain_expires_at" type="date"></div>
        <div><label>Vence el SSL</label><input name="ssl_expires_at" type="date"></div>
      </div>
      <label>Stack</label>
      <input name="stack" placeholder="Astro + Tailwind">
      <label>Repositorio</label>
      <input name="repo_url" placeholder="https://github.com/…">
      <div class="modal-pie">
        <button type="button" class="btn" onclick="cerrarModal()">Cancelar</button>
        <button type="submit" class="btn btn-primary">Crear</button>
      </div>
    </form>`);

  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.target));
    Object.keys(body).forEach((k) => { if (body[k] === '') delete body[k]; });
    try {
      await api('/web', { method: 'POST', body });
      cerrarModal();
      toast('Sitio agregado — el monitoreo arranca en el próximo chequeo');
      vistaWeb();
    } catch (err) { toast(err.message, true); }
  };
}

function modalEditarSitio(sitio) {
  modal('Editar sitio', `
    <form id="f">
      <div class="fila-campos">
        <div><label>Vence el dominio</label>
          <input name="domain_expires_at" type="date" value="${(sitio.domain_expires_at ?? '').slice(0, 10)}"></div>
        <div><label>Vence el SSL</label>
          <input name="ssl_expires_at" type="date" value="${(sitio.ssl_expires_at ?? '').slice(0, 10)}"></div>
      </div>
      <label>Registrar</label><input name="registrar" value="${esc(sitio.registrar ?? '')}">
      <label>Hosting</label><input name="hosting_provider" value="${esc(sitio.hosting_provider ?? '')}">
      <label>Stack</label><input name="stack" value="${esc(sitio.stack ?? '')}">
      <label>Repositorio</label><input name="repo_url" value="${esc(sitio.repo_url ?? '')}">
      <label>Staging</label><input name="staging_url" value="${esc(sitio.staging_url ?? '')}">
      <label>Producción</label><input name="production_url" value="${esc(sitio.production_url ?? '')}">
      <div class="modal-pie">
        <button type="button" class="btn" onclick="cerrarModal()">Cancelar</button>
        <button type="submit" class="btn btn-primary">Guardar</button>
      </div>
    </form>`);

  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.target));
    try {
      await api(`/web/${sitio.id}`, { method: 'PATCH', body });
      cerrarModal();
      toast('Guardado');
      vistaSitio(sitio.id);
    } catch (err) { toast(err.message, true); }
  };
}

function modalDeploy(sitioId) {
  modal('Registrar deploy', `
    <p style="font-size:13px;color:var(--suave);margin-bottom:16px">
      Los deploys a producción se muestran en el portal del cliente.</p>
    <form id="f">
      <div class="fila-campos">
        <div>
          <label>Ambiente</label>
          <select name="environment">
            <option value="production">Producción</option>
            <option value="staging">Staging</option>
          </select>
        </div>
        <div><label>Versión</label><input name="version" placeholder="v1.2.0"></div>
      </div>
      <label>Qué cambió</label>
      <textarea name="changelog" placeholder="Nueva sección de obras y formulario de contacto"></textarea>
      <div class="modal-pie">
        <button type="button" class="btn" onclick="cerrarModal()">Cancelar</button>
        <button type="submit" class="btn btn-primary">Registrar</button>
      </div>
    </form>`);

  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.target));
    try {
      await api(`/web/${sitioId}/deploys`, { method: 'POST', body });
      cerrarModal();
      toast('Deploy registrado');
      vistaSitio(sitioId);
    } catch (err) { toast(err.message, true); }
  };
}

// =============================================================
//  BIBLIOTECA — archivos en R2
// =============================================================

let BIB_CLIENTE = '';
let BIB_TIPO = '';

async function vistaBiblioteca() {
  const { clientes } = await api('/clientes');
  CLIENTES_CACHE = clientes;

  vista.innerHTML = `
    <div class="head">
      <div><h1>Biblioteca</h1><p>Videos, imágenes y documentos de todos los clientes</p></div>
    </div>

    <div class="filtros">
      <select id="f-cliente">
        <option value="">Todos los clientes</option>
        ${opcionesClientes(BIB_CLIENTE)}
      </select>
      <select id="f-tipo">
        <option value="">Todos los tipos</option>
        <option value="video">Videos</option>
        <option value="image">Imágenes</option>
        <option value="document">Documentos</option>
        <option value="audio">Audio</option>
        <option value="logo">Logos</option>
        <option value="mockup">Mockups</option>
      </select>
    </div>

    <div class="zona-drop" id="zona">
      <strong>Arrastrá archivos acá</strong>
      o hacé click para elegirlos · máximo 100 MB por archivo
      <input type="file" id="input-file" multiple style="display:none">
    </div>

    <div id="subidas"></div>
    <div id="galeria"></div>
  `;

  $('#f-cliente').value = BIB_CLIENTE;
  $('#f-tipo').value = BIB_TIPO;
  $('#f-cliente').onchange = (e) => { BIB_CLIENTE = e.target.value; cargarGaleria(); };
  $('#f-tipo').onchange = (e) => { BIB_TIPO = e.target.value; cargarGaleria(); };

  const zona = $('#zona');
  const input = $('#input-file');
  zona.onclick = () => input.click();
  input.onchange = (e) => subirArchivos([...e.target.files]);

  zona.addEventListener('dragover', (e) => { e.preventDefault(); zona.classList.add('sobre'); });
  zona.addEventListener('dragleave', () => zona.classList.remove('sobre'));
  zona.addEventListener('drop', (e) => {
    e.preventDefault();
    zona.classList.remove('sobre');
    subirArchivos([...e.dataTransfer.files]);
  });

  cargarGaleria();
}

async function cargarGaleria() {
  const q = new URLSearchParams();
  if (BIB_CLIENTE) q.set('cliente', BIB_CLIENTE);
  if (BIB_TIPO) q.set('tipo', BIB_TIPO);

  const { archivos } = await api(`/assets?${q}`);
  $('#galeria').innerHTML = archivos.length === 0
    ? '<div class="vacio"><p>Todavía no hay archivos. Subí el primero arrastrándolo arriba.</p></div>'
    : `<div class="galeria">${archivos.map(assetCard).join('')}</div>`;
}

function assetCard(a) {
  const url = `/api/assets/${a.id}/archivo`;
  let thumb;
  if (a.kind === 'image' || a.kind === 'logo' || a.kind === 'mockup') {
    thumb = `<img src="${url}" loading="lazy" alt="${esc(a.filename)}">`;
  } else if (a.kind === 'video') {
    thumb = `<video src="${url}" preload="metadata" muted></video>`;
  } else {
    thumb = `<span class="icono">${a.kind === 'audio' ? '♪' : '▤'}</span>`;
  }

  return `
    <div class="asset" onclick="abrirAsset('${a.id}')">
      <div class="thumb">${thumb}</div>
      <div class="info">
        <div class="n">${esc(a.filename)}</div>
        <div class="m">${esc(a.client_name ?? '')} · ${peso(a.size_bytes)}</div>
      </div>
    </div>`;
}

const peso = (b) => {
  if (!b) return '—';
  if (b < 1024 * 1024) return `${Math.round(b / 1024)} KB`;
  return `${Math.round((b / 1024 / 1024) * 10) / 10} MB`;
};

/** Sube archivos de a uno, con barra de progreso por archivo. */
async function subirArchivos(files) {
  if (files.length === 0) return;

  let clienteId = BIB_CLIENTE;
  if (!clienteId) {
    clienteId = await elegirCliente();
    if (!clienteId) return;
  }

  const cont = $('#subidas');
  for (const file of files) {
    const id = 'up-' + Math.random().toString(36).slice(2);
    cont.insertAdjacentHTML('beforeend', `
      <div class="card" id="${id}" style="cursor:default;margin-bottom:8px">
        <div style="font-size:13px">${esc(file.name)} <span style="color:var(--tenue)">${peso(file.size)}</span></div>
        <div class="barra-progreso"><span style="width:0%"></span></div>
      </div>`);

    try {
      await subirUno(file, clienteId, (pct) => {
        const barra = document.querySelector(`#${id} .barra-progreso span`);
        if (barra) barra.style.width = `${pct}%`;
      });
      document.getElementById(id)?.remove();
    } catch (err) {
      const el = document.getElementById(id);
      if (el) el.innerHTML = `<div style="font-size:13px;color:var(--error)">
        ${esc(file.name)} — ${esc(err.message)}</div>`;
    }
  }

  toast('Subida completa');
  cargarGaleria();
}

/** XHR en vez de fetch: es la única forma de tener progreso real de subida. */
function subirUno(file, clientId, onProgreso) {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    form.append('file', file);
    form.append('client_id', clientId);

    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/assets');
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgreso(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve(JSON.parse(xhr.responseText));
      let msg = `Error ${xhr.status}`;
      try { msg = JSON.parse(xhr.responseText).error ?? msg; } catch { /* respuesta no JSON */ }
      reject(new Error(msg));
    };
    xhr.onerror = () => reject(new Error('Falló la conexión'));
    xhr.send(form);
  });
}

function elegirCliente() {
  return new Promise((resolve) => {
    modal('¿A qué cliente pertenecen?', `
      <select id="sel-cli">
        <option value="">Elegí un cliente…</option>
        ${opcionesClientes()}
      </select>
      <div class="modal-pie">
        <button class="btn" id="cancelar">Cancelar</button>
        <button class="btn btn-primary" id="ok">Continuar</button>
      </div>`);
    $('#cancelar').onclick = () => { cerrarModal(); resolve(null); };
    $('#ok').onclick = () => {
      const v = $('#sel-cli').value;
      if (!v) return;
      BIB_CLIENTE = v;
      const filtro = $('#f-cliente');
      if (filtro) filtro.value = v;
      cerrarModal();
      resolve(v);
    };
  });
}

window.abrirAsset = async (id) => {
  const { archivos } = await api(`/assets?`);
  const a = archivos.find((x) => x.id === id);
  if (!a) return toast('No se encontró el archivo', true);

  const url = `/api/assets/${a.id}/archivo`;
  const preview =
    ['image', 'logo', 'mockup'].includes(a.kind)
      ? `<img src="${url}" style="width:100%;border-radius:8px;margin-bottom:16px">`
      : a.kind === 'video'
        ? `<video src="${url}" controls style="width:100%;border-radius:8px;margin-bottom:16px"></video>`
        : a.kind === 'audio'
          ? `<audio src="${url}" controls style="width:100%;margin-bottom:16px"></audio>`
          : '';

  modal(a.filename, `
    ${preview}
    <div class="lista" style="margin-bottom:16px">
      <div class="fila" style="cursor:default">
        <div class="principal"><strong>Cliente</strong></div>
        <span>${esc(a.client_name ?? '—')}</span>
      </div>
      <div class="fila" style="cursor:default">
        <div class="principal"><strong>Tipo y peso</strong></div>
        <span>${eti(a.kind)} · ${peso(a.size_bytes)}</span>
      </div>
      ${a.content_title ? `<div class="fila" style="cursor:default">
        <div class="principal"><strong>Pieza</strong></div>
        <span>${esc(a.content_title)}</span></div>` : ''}
    </div>
    <div class="modal-pie">
      <button class="btn" onclick="borrarAsset('${a.id}')">Borrar</button>
      <a class="btn" href="${url}?descargar=1" download>Descargar</a>
      <button class="btn btn-primary" onclick="cerrarModal()">Cerrar</button>
    </div>`);
};

window.borrarAsset = async (id) => {
  if (!confirm('¿Borrar este archivo? Se elimina también del almacenamiento.')) return;
  try {
    await api(`/assets/${id}`, { method: 'DELETE' });
    cerrarModal();
    toast('Archivo borrado');
    cargarGaleria();
  } catch (err) { toast(err.message, true); }
};

// ----- Notas -----

async function vistaNotas() {
  const [{ notas }, { clientes }] = await Promise.all([api('/notas'), api('/clientes')]);
  CLIENTES_CACHE = clientes;

  vista.innerHTML = `
    <div class="head">
      <div><h1>Notas</h1><p>Wiki interna y notas por cliente</p></div>
      <div class="acciones"><button class="btn btn-primary" id="nueva">+ Nueva nota</button></div>
    </div>
    <div class="filtros">
      <input id="buscar" placeholder="Buscar en todas las notas…" autocomplete="off">
    </div>
    <div id="res">${renderNotas(notas)}</div>
  `;

  $('#nueva').onclick = () => modalNuevaNota();

  // Búsqueda full-text con debounce.
  let timer;
  $('#buscar').oninput = (e) => {
    clearTimeout(timer);
    const q = e.target.value.trim();
    timer = setTimeout(async () => {
      const r = await api(`/notas${q ? `?q=${encodeURIComponent(q)}` : ''}`);
      $('#res').innerHTML = renderNotas(r.notas, r.modo === 'busqueda');
    }, 220);
  };
}

function renderNotas(notas, esBusqueda = false) {
  if (notas.length === 0) {
    return `<div class="vacio"><p>${esBusqueda ? 'Sin resultados.' : 'Todavía no hay notas.'}</p></div>`;
  }
  return `<div class="lista">${notas.map((n) => `
    <div class="fila" onclick="abrirNota('${n.id}')">
      <div class="principal">
        <strong>${esc(n.title)}</strong>
        <div class="sub">${n.extracto ?? esc(n.client_name ?? 'Nota interna')}</div>
      </div>
      <span style="font-size:12px;color:var(--tenue)">${fecha(n.updated_at)}</span>
    </div>`).join('')}</div>`;
}

window.abrirNota = async (id) => {
  const { nota } = await api(`/notas/${id}`);
  modal(nota.title, `
    <div style="white-space:pre-wrap;line-height:1.7;font-size:13.5px">${esc(nota.body || 'Sin contenido.')}</div>
    <div class="modal-pie">
      <button class="btn" onclick="borrarNota('${nota.id}')">Borrar</button>
      <button class="btn btn-primary" onclick="cerrarModal()">Cerrar</button>
    </div>`);
};

window.borrarNota = async (id) => {
  if (!confirm('¿Borrar esta nota? No se puede deshacer.')) return;
  try {
    await api(`/notas/${id}`, { method: 'DELETE' });
    cerrarModal();
    toast('Nota borrada');
    router();
  } catch (err) { toast(err.message, true); }
};

function modalNuevaNota(clienteId) {
  modal('Nueva nota', `
    <form id="f">
      <label>Título *</label>
      <input name="title" required autofocus placeholder="Kickoff, proceso de onboarding…">
      <label>Cliente</label>
      <select name="client_id">
        <option value="">Nota interna (sin cliente)</option>
        ${opcionesClientes(clienteId)}
      </select>
      <label>Contenido</label>
      <textarea name="body" rows="12" placeholder="Markdown libre…"></textarea>
      <div class="modal-pie">
        <button type="button" class="btn" onclick="cerrarModal()">Cancelar</button>
        <button type="submit" class="btn btn-primary">Guardar nota</button>
      </div>
    </form>`);

  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.target));
    if (!body.client_id) delete body.client_id;
    try {
      await api('/notas', { method: 'POST', body });
      cerrarModal();
      toast('Nota guardada');
      // Vuelve a donde estabas: la ficha del cliente o el listado general.
      if (clienteId) vistaCliente(clienteId); else vistaNotas();
    } catch (err) { toast(err.message, true); }
  };
}

// ---------- Arranque ----------

(async function iniciar() {
  try {
    const { usuario } = await api('/yo');
    USUARIO = usuario;

    $('#u-nombre').textContent = usuario.name;
    $('#u-rol').textContent = eti(usuario.role);
    $('#u-avatar').textContent = iniciales(usuario.name);

    $('#login').classList.add('oculto');
    $('#app').classList.remove('oculto');

    addEventListener('hashchange', router);
    router();
  } catch {
    mostrarLogin();
  }
})();
