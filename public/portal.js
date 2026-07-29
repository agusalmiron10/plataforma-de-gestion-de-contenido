// =============================================================
//  Portal del cliente. SPA aparte del panel interno: menos
//  superficie y ningún riesgo de renderizar una vista interna acá.
// =============================================================

const $ = (s) => document.querySelector(s);
const vista = $('#vista');
let USUARIO = null;
let CLIENTE = null;
// El equipo interno puede previsualizar el portal con ?cliente=ID
const PREVIEW = new URLSearchParams(location.search).get('cliente');

// ---------- API ----------

async function api(ruta, opciones = {}) {
  const sep = ruta.includes('?') ? '&' : '?';
  const url = `/api/portal${ruta}${PREVIEW ? `${sep}cliente=${PREVIEW}` : ''}`;

  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...opciones,
    body: opciones.body ? JSON.stringify(opciones.body) : undefined,
  });
  if (res.status === 401) { mostrarLogin(); throw new Error('Sesión expirada'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `Error ${res.status}`);
  return data;
}

// ---------- Utilidades ----------

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (m) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));

function toast(mensaje, esError = false) {
  const t = $('#toast');
  t.textContent = mensaje;
  t.className = `toast ${esError ? 'err' : ''}`;
  setTimeout(() => t.classList.add('oculto'), 2800);
}

const fechaLarga = (f) => f
  ? new Date(f.replace(' ', 'T') + 'Z').toLocaleDateString('es-AR',
      { weekday: 'long', day: 'numeric', month: 'long' })
  : '';

const fechaCorta = (f) => f
  ? new Date(f.replace(' ', 'T') + 'Z').toLocaleDateString('es-AR', { day: 'numeric', month: 'short' })
  : '';

const FORMATOS = {
  reel: 'Reel', post: 'Post', carousel: 'Carrusel', story: 'Story',
  short: 'Short', video: 'Video', article: 'Artículo',
  mockup: 'Mockup', design: 'Diseño', document: 'Documento', website: 'Sitio web',
};
const eti = (k) => FORMATOS[k] ?? k ?? '';

function modal(titulo, html) {
  $('#modal-titulo').textContent = titulo;
  $('#modal-cuerpo').innerHTML = html;
  $('#modal').classList.remove('oculto');
}
window.cerrarModal = () => $('#modal').classList.add('oculto');
$('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') cerrarModal(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') cerrarModal(); });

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
    const res = await fetch('/api/auth/solicitar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    const r = await res.json();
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
  await fetch('/api/auth/salir', { method: 'POST' }).catch(() => {});
  location.href = '/portal';
});

// ---------- Router ----------

const rutas = {
  inicio: vistaInicio,
  contenido: vistaContenido,
  entregables: vistaEntregables,
  entregable: vistaEntregable,
  sitio: vistaSitio,
  resultados: vistaResultados,
  archivos: vistaArchivos,
  facturas: vistaFacturas,
};

async function router() {
  const [ruta, id] = (location.hash.slice(2) || 'inicio').split('/');
  document.querySelectorAll('[data-nav]').forEach((a) =>
    a.classList.toggle('activo', a.dataset.nav === ruta));
  vista.innerHTML = '<div class="p-vacio">Cargando…</div>';
  try {
    await (rutas[ruta] ?? vistaInicio)(id);
  } catch (e) {
    vista.innerHTML = `<div class="p-vacio"><p>${esc(e.message)}</p></div>`;
  }
}

// ---------- Inicio ----------

async function vistaInicio() {
  const { cliente, pendientes, proximas, entregas_aprobadas } = await api('/inicio');
  aplicarMarca(cliente);

  vista.innerHTML = `
    <div class="p-hola">
      <h1>Hola${USUARIO?.name ? ', ' + esc(USUARIO.name.split(' ')[0]) : ''}</h1>
      <p>${pendientes.length > 0
        ? `Tenés ${pendientes.length} ${pendientes.length === 1 ? 'cosa' : 'cosas'} esperando tu respuesta.`
        : 'No hay nada esperando tu respuesta ahora mismo.'}</p>
    </div>

    ${pendientes.length > 0 ? `
      <h2 style="font-size:15px;font-weight:620;margin-bottom:12px">Para revisar</h2>
      ${pendientes.map((p) => `
        <div class="pendiente">
          <h3>${esc(p.title)}</h3>
          <div class="meta">${eti(p.detalle)} · ${fechaCorta(p.fecha)}</div>
          <div class="acciones">
            <button class="btn" onclick="abrirDetalle('${p.tipo}','${p.id}')">Ver</button>
            <button class="btn btn-aprobar" onclick="decidir('${p.tipo}','${p.id}','approved')">Aprobar</button>
            <button class="btn btn-cambios" onclick="decidir('${p.tipo}','${p.id}','changes_requested')">Pedir cambios</button>
          </div>
        </div>`).join('')}
    ` : `
      <div class="p-vacio">
        <span class="emoji">✓</span>
        <p>Todo al día. Cuando tengamos algo listo para vos, te avisamos por mail.</p>
      </div>`}

    ${proximas.length > 0 ? `
      <h2 style="font-size:15px;font-weight:620;margin:32px 0 12px">Próximas publicaciones</h2>
      <div class="p-mes">
        ${proximas.map((p) => `
          <div class="p-dia">
            <div class="fecha">
              <div class="d">${new Date(p.scheduled_at.replace(' ', 'T') + 'Z').getUTCDate()}</div>
              <div class="m">${new Date(p.scheduled_at.replace(' ', 'T') + 'Z')
                .toLocaleDateString('es-AR', { month: 'short', timeZone: 'UTC' })}</div>
            </div>
            <div class="cuerpo">
              <h3>${esc(p.title)}</h3>
              <div class="meta">${eti(p.format)}</div>
            </div>
          </div>`).join('')}
      </div>` : ''}

    ${entregas_aprobadas > 0 ? `
      <p style="margin-top:30px;font-size:13px;color:var(--tenue)">
        ${entregas_aprobadas} entregable${entregas_aprobadas === 1 ? '' : 's'} aprobado${entregas_aprobadas === 1 ? '' : 's'} hasta ahora.
      </p>` : ''}
  `;
}

function aplicarMarca(cliente) {
  CLIENTE = cliente;
  document.body.style.setProperty('--marca', cliente.color_primary || '#1c1917');
  $('#p-cliente').textContent = cliente.name;
  $('#p-logo').textContent = cliente.name.slice(0, 2).toUpperCase();
  document.title = `Portal · ${cliente.name}`;
}

// ---------- Contenido ----------

let MES = new Date().toISOString().slice(0, 7);

async function vistaContenido() {
  const { piezas } = await api(`/contenido?mes=${MES}`);
  const [a, m] = MES.split('-').map(Number);
  const nombreMes = new Date(a, m - 1, 1)
    .toLocaleDateString('es-AR', { month: 'long', year: 'numeric' });

  vista.innerHTML = `
    <div class="head">
      <div><h1 style="font-size:20px">Contenido</h1>
        <p style="text-transform:capitalize;color:var(--suave);font-size:13px">${nombreMes}</p></div>
      <div class="acciones">
        <button class="btn" id="prev">←</button>
        <button class="btn" id="next">→</button>
      </div>
    </div>

    ${piezas.length === 0
      ? `<div class="p-vacio"><span class="emoji">◷</span>
           <p>No hay contenido programado para este mes.</p></div>`
      : `<div class="p-mes">${piezas.map((p) => `
          <div class="p-dia" onclick="abrirDetalle('content_item','${p.id}')" style="cursor:pointer">
            <div class="fecha">
              ${p.scheduled_at ? `
                <div class="d">${new Date(p.scheduled_at.replace(' ', 'T') + 'Z').getUTCDate()}</div>
                <div class="m">${new Date(p.scheduled_at.replace(' ', 'T') + 'Z')
                  .toLocaleDateString('es-AR', { month: 'short', timeZone: 'UTC' })}</div>`
                : '<div class="m">—</div>'}
            </div>
            <div class="cuerpo">
              <h3>${esc(p.title)}</h3>
              <div class="meta">${eti(p.format)}${p.handle ? ' · @' + esc(p.handle) : ''}</div>
            </div>
            ${p.approval_status === 'pending'
              ? '<span class="tag review">Esperando tu respuesta</span>'
              : p.approval_status === 'approved'
                ? '<span class="tag done">Aprobado</span>'
                : p.approval_status === 'changes_requested'
                  ? '<span class="tag urgent">Cambios pedidos</span>' : ''}
          </div>`).join('')}</div>`}
  `;

  $('#prev').onclick = () => { MES = moverMes(MES, -1); vistaContenido(); };
  $('#next').onclick = () => { MES = moverMes(MES, 1); vistaContenido(); };
}

function moverMes(mes, delta) {
  const [a, m] = mes.split('-').map(Number);
  const d = new Date(a, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

// ---------- Entregables ----------

async function vistaEntregables() {
  const { entregables } = await api('/entregables');

  vista.innerHTML = `
    <div class="p-hola"><h1>Entregables</h1>
      <p>Mockups, diseños y documentos del trabajo en curso.</p></div>

    ${entregables.length === 0
      ? `<div class="p-vacio"><span class="emoji">▤</span>
           <p>Todavía no hay entregables compartidos.</p></div>`
      : entregables.map((e) => `
          <div class="pendiente" onclick="location.hash='#/entregable/${e.id}'" style="cursor:pointer">
            <h3>${esc(e.title)}</h3>
            <div class="meta">
              ${eti(e.type)} · versión ${e.current_version}
              ${e.project_name ? ' · ' + esc(e.project_name) : ''}
            </div>
            <div style="margin-top:11px">
              ${e.status === 'in_review' ? '<span class="tag review">Esperando tu respuesta</span>'
                : e.status === 'approved' ? '<span class="tag done">Aprobado</span>'
                : e.status === 'changes_requested' ? '<span class="tag urgent">Cambios pedidos</span>'
                : '<span class="tag">En preparación</span>'}
              ${e.comentarios_abiertos ? `<span class="tag">${e.comentarios_abiertos} comentario(s)</span>` : ''}
            </div>
          </div>`).join('')}
  `;
}

/**
 * Detalle de un entregable: visor con comentarios anclados.
 * Click sobre la imagen = comentario en ese punto exacto.
 */
async function vistaEntregable(id) {
  const { entregable, versiones, comentarios, decisiones } = await api(`/entregables/${id}`);
  const version = versiones[0];

  vista.innerHTML = `
    <p style="margin-bottom:10px">
      <a href="#/entregables" style="color:var(--tenue);text-decoration:none;font-size:13px">← Entregables</a>
    </p>
    <div class="p-hola">
      <h1>${esc(entregable.title)}</h1>
      <p>${eti(entregable.type)} · versión ${entregable.current_version}</p>
    </div>

    ${versiones.length > 1 ? `
      <div class="versiones">
        ${versiones.map((v, i) => `
          <button class="${i === 0 ? 'activa' : ''}" onclick="verVersion('${id}','${v.id}')">
            v${v.version}
          </button>`).join('')}
      </div>` : ''}

    <div id="visor-cont">${renderVisor(version, comentarios)}</div>

    ${version?.changelog ? `
      <p style="font-size:13px;color:var(--suave);margin-top:14px;line-height:1.6">
        <strong style="color:var(--texto)">Cambios en esta versión:</strong><br>
        ${esc(version.changelog)}</p>` : ''}

    ${entregable.status === 'in_review' ? `
      <div class="pendiente" style="margin-top:24px">
        <h3>¿Qué te parece?</h3>
        <div class="meta">Tu respuesta queda registrada con fecha y hora.</div>
        <div class="acciones">
          <button class="btn btn-aprobar" onclick="decidir('deliverable','${id}','approved')">Aprobar</button>
          <button class="btn btn-cambios" onclick="decidir('deliverable','${id}','changes_requested')">Pedir cambios</button>
        </div>
      </div>` : ''}

    <h2 style="font-size:15px;font-weight:620;margin:30px 0 12px">
      Comentarios ${comentarios.length ? `(${comentarios.length})` : ''}
    </h2>
    <div class="hilo" id="hilo">${renderComentarios(comentarios)}</div>

    <form id="f-comentario" style="margin-top:14px">
      <textarea name="body" rows="3" placeholder="Escribí un comentario… o hacé click sobre la imagen para marcar un punto."></textarea>
      <div style="text-align:right;margin-top:8px">
        <button class="btn btn-primary" type="submit">Comentar</button>
      </div>
    </form>

    ${decisiones.length ? `
      <h2 style="font-size:15px;font-weight:620;margin:30px 0 10px">Historial</h2>
      <div style="background:var(--panel);border:1px solid var(--borde);
                  border-radius:var(--radio);padding:4px 16px">
        ${decisiones.map((d) => `
          <div class="decision">
            <span class="punto ${d.decision}"></span>
            <span style="flex:1">
              <strong>${esc(d.decidido_por ?? 'Cliente')}</strong>
              ${d.decision === 'approved' ? 'aprobó' : 'pidió cambios'}
              ${d.comment ? `<br><span style="color:var(--suave);font-size:12.5px">"${esc(d.comment)}"</span>` : ''}
            </span>
            <span style="color:var(--tenue);font-size:12px">${fechaCorta(d.decided_at)}</span>
          </div>`).join('')}
      </div>` : ''}
  `;

  activarAnclas(id, version);

  $('#f-comentario').onsubmit = async (e) => {
    e.preventDefault();
    const body = new FormData(e.target).get('body');
    if (!String(body).trim()) return;
    await enviarComentario({ entity_type: 'deliverable_version', entity_id: version?.id, body });
    vistaEntregable(id);
  };
}

function renderVisor(version, comentarios) {
  if (!version) return '<div class="p-vacio"><p>Todavía no hay una versión cargada.</p></div>';

  const anclados = comentarios.filter((c) => c.anchor_x != null && c.entity_id === version.id);

  if (version.asset_id && ['image', 'mockup', 'logo'].includes(version.kind)) {
    return `
      <div class="visor" id="visor">
        <img src="/api/assets/${version.asset_id}/archivo" alt="${esc(version.filename ?? '')}">
        ${anclados.map((c, i) => `
          <div class="marca-comentario" style="left:${c.anchor_x * 100}%;top:${c.anchor_y * 100}%"
               title="${esc(c.body)}" onclick="verComentario('${c.id}')">${i + 1}</div>`).join('')}
      </div>`;
  }
  if (version.asset_id && version.kind === 'video') {
    return `<video src="/api/assets/${version.asset_id}/archivo" controls
                   style="width:100%;border-radius:8px"></video>`;
  }
  if (version.external_url) {
    return `<div class="p-vacio"><p>Este entregable vive en un enlace externo.</p>
      <a class="btn btn-primary" href="${esc(version.external_url)}"
         target="_blank" rel="noopener noreferrer">Abrir</a></div>`;
  }
  return `<div class="p-vacio"><p>${esc(version.filename ?? 'Archivo')}</p>
    <a class="btn" href="/api/assets/${version.asset_id}/archivo?descargar=1">Descargar</a></div>`;
}

function renderComentarios(comentarios) {
  if (comentarios.length === 0) {
    return '<p style="color:var(--tenue);font-size:13px">Sin comentarios todavía.</p>';
  }
  return comentarios.map((c, i) => `
    <div class="comentario ${c.user_id === USUARIO?.id ? 'mio' : ''}">
      <div class="c-head">
        <span class="c-autor">${esc(c.autor)}</span>
        <span class="c-fecha">${fechaCorta(c.created_at)}</span>
      </div>
      <div class="c-body">${esc(c.body)}</div>
      ${c.anchor_x != null ? `<div class="c-ancla">📍 Punto ${i + 1} de la imagen</div>` : ''}
    </div>`).join('');
}

/** Click sobre la imagen → comentario anclado en coordenadas relativas. */
function activarAnclas(entregableId, version) {
  const visor = $('#visor');
  if (!visor || !version) return;

  visor.querySelector('img')?.addEventListener('click', (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const y = (e.clientY - r.top) / r.height;

    modal('Comentar este punto', `
      <p style="font-size:13px;color:var(--suave);margin-bottom:14px">
        Tu comentario va a quedar marcado exactamente en el punto donde hiciste click.</p>
      <form id="f-ancla">
        <textarea name="body" rows="4" autofocus
          placeholder="Qué cambiarías de esta parte…"></textarea>
        <div class="modal-pie">
          <button type="button" class="btn" onclick="cerrarModal()">Cancelar</button>
          <button type="submit" class="btn btn-primary">Comentar acá</button>
        </div>
      </form>`);

    $('#f-ancla').onsubmit = async (ev) => {
      ev.preventDefault();
      const body = new FormData(ev.target).get('body');
      if (!String(body).trim()) return;
      await enviarComentario({
        entity_type: 'deliverable_version', entity_id: version.id,
        body, anchor_x: x, anchor_y: y,
      });
      cerrarModal();
      vistaEntregable(entregableId);
    };
  });
}

async function enviarComentario(datos) {
  try {
    await api('/comentarios', { method: 'POST', body: datos });
    toast('Comentario enviado');
  } catch (err) {
    toast(err.message, true);
    throw err;
  }
}

window.verComentario = (id) => {
  const el = [...document.querySelectorAll('.comentario')]
    .find((c) => c.textContent && document.getElementById('hilo'));
  el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
};

window.verVersion = async (entregableId) => {
  // Por ahora siempre mostramos la actual; el selector completo
  // de versiones históricas llega con el visor comparativo.
  vistaEntregable(entregableId);
};

// ---------- Resultados ----------

const numero = (n) => n == null ? '—' : n.toLocaleString('es-AR');

async function vistaResultados() {
  const { resumen, formatos, evolucion, mejores } = await api('/resultados');

  vista.innerHTML = `
    <div class="p-hola"><h1>Resultados</h1>
      <p>Cómo viene rindiendo tu contenido.</p></div>

    ${resumen.alcance_total === null
      ? `<div class="p-vacio"><span class="emoji">◔</span>
           <p>Todavía estamos recopilando los datos de tus publicaciones.<br>
              En cuanto tengamos números, los vas a ver acá.</p></div>`
      : `
      <div class="metricas">
        <div class="metrica"><div class="n">${resumen.publicadas}</div>
          <div class="l">Publicaciones</div></div>
        <div class="metrica"><div class="n">${numero(resumen.alcance_total)}</div>
          <div class="l">Personas alcanzadas</div></div>
        <div class="metrica"><div class="n">${numero(resumen.interacciones_totales)}</div>
          <div class="l">Interacciones</div></div>
        <div class="metrica"><div class="n">${resumen.engagement_promedio ?? '—'}%</div>
          <div class="l">Engagement promedio</div></div>
      </div>

      ${evolucion.length > 1 ? `
        <h2 style="font-size:15px;font-weight:620;margin:26px 0 12px">Mes a mes</h2>
        <div class="pendiente" style="border-left-color:var(--marca)">
          <div style="display:flex;align-items:flex-end;gap:8px;height:120px">
            ${(() => {
              const max = Math.max(...evolucion.map((e) => e.reach), 1);
              return evolucion.map((e) => `
                <div style="flex:1;display:flex;flex-direction:column;align-items:center;
                            gap:6px;height:100%">
                  <div style="flex:1;display:flex;align-items:flex-end;width:100%">
                    <div title="${numero(e.reach)} personas"
                         style="width:100%;background:var(--marca);border-radius:4px 4px 0 0;
                                height:${Math.max(3, (e.reach / max) * 100)}%"></div>
                  </div>
                  <span style="font-size:10.5px;color:var(--tenue)">${esc(e.mes.slice(5))}</span>
                </div>`).join('');
            })()}
          </div>
        </div>` : ''}

      ${mejores.length ? `
        <h2 style="font-size:15px;font-weight:620;margin:30px 0 12px">Las que mejor funcionaron</h2>
        <div class="p-mes">
          ${mejores.map((p, i) => `
            <div class="p-dia">
              <div class="fecha"><div class="d">${i + 1}</div></div>
              <div class="cuerpo">
                <h3>${esc(p.title)}</h3>
                <div class="meta">${eti(p.format)} · ${numero(p.reach)} personas · ${p.engagement_pct}% engagement</div>
              </div>
              ${p.published_url
                ? `<a class="btn" href="${esc(p.published_url)}" target="_blank"
                     rel="noopener noreferrer">Ver</a>` : ''}
            </div>`).join('')}
        </div>` : ''}

      ${formatos.length > 1 ? `
        <h2 style="font-size:15px;font-weight:620;margin:30px 0 12px">Por formato</h2>
        <div class="p-mes">
          ${formatos.map((f) => `
            <div class="p-dia">
              <div class="cuerpo">
                <h3>${eti(f.formato)}</h3>
                <div class="meta">${f.piezas} pieza(s) · ${numero(f.reach_promedio)} de alcance promedio</div>
              </div>
              <strong>${f.engagement_pct ?? '—'}%</strong>
            </div>`).join('')}
        </div>` : ''}
      `}
  `;
}

// ---------- Tu sitio ----------

async function vistaSitio() {
  const { sitios, changelog } = await api('/web');

  vista.innerHTML = `
    <div class="p-hola"><h1>Tu sitio</h1>
      <p>Estado en vivo y todo lo que fuimos publicando.</p></div>

    ${sitios.length === 0
      ? `<div class="p-vacio"><span class="emoji">◱</span>
           <p>Todavía no hay un sitio cargado.</p></div>`
      : sitios.map((s) => `
          <div class="pendiente" style="border-left-color:${
            s.esta_arriba === false ? 'var(--error)' : 'var(--ok)'}">
            <h3>${s.esta_arriba === null ? '⚪' : s.esta_arriba ? '🟢' : '🔴'} ${esc(s.domain)}</h3>
            <div class="meta">
              ${s.esta_arriba === null ? 'Sin datos todavía'
                : s.esta_arriba ? 'Funcionando normalmente' : 'No está respondiendo — ya estamos viéndolo'}
            </div>
            <div style="display:flex;gap:22px;margin-top:14px;font-size:13px">
              ${s.uptime_30d !== null ? `
                <div><strong style="font-size:17px">${s.uptime_30d}%</strong>
                  <div style="color:var(--tenue);font-size:11.5px">disponible · 30 días</div></div>` : ''}
              ${s.ms_promedio ? `
                <div><strong style="font-size:17px">${s.ms_promedio} ms</strong>
                  <div style="color:var(--tenue);font-size:11.5px">tiempo de respuesta</div></div>` : ''}
            </div>
            ${s.production_url ? `
              <div style="margin-top:14px">
                <a class="btn" href="${esc(s.production_url)}" target="_blank"
                   rel="noopener noreferrer">Abrir el sitio</a>
              </div>` : ''}
          </div>`).join('')}

    ${changelog.length ? `
      <h2 style="font-size:15px;font-weight:620;margin:30px 0 12px">Qué fuimos publicando</h2>
      <div class="p-mes">
        ${changelog.map((d) => `
          <div class="p-dia">
            <div class="fecha">
              <div class="d">${new Date(d.deployed_at.replace(' ', 'T') + 'Z').getUTCDate()}</div>
              <div class="m">${new Date(d.deployed_at.replace(' ', 'T') + 'Z')
                .toLocaleDateString('es-AR', { month: 'short', timeZone: 'UTC' })}</div>
            </div>
            <div class="cuerpo">
              <h3>${esc(d.version || 'Actualización')}</h3>
              <div class="meta">${esc(d.changelog || 'Mejoras generales')}</div>
            </div>
          </div>`).join('')}
      </div>` : ''}
  `;
}

// ---------- Archivos ----------

async function vistaArchivos() {
  const { archivos } = await api('/archivos');

  vista.innerHTML = `
    <div class="p-hola"><h1>Archivos</h1>
      <p>Todo lo que compartimos con vos, listo para descargar.</p></div>

    ${archivos.length === 0
      ? `<div class="p-vacio"><span class="emoji">▤</span>
           <p>Todavía no hay archivos compartidos.</p></div>`
      : `<div class="galeria">${archivos.map((a) => {
          const url = `/api/assets/${a.id}/archivo`;
          const thumb = ['image', 'logo', 'mockup'].includes(a.kind)
            ? `<img src="${url}" loading="lazy" alt="${esc(a.filename)}">`
            : a.kind === 'video'
              ? `<video src="${url}" preload="metadata" muted></video>`
              : '<span class="icono">▤</span>';
          return `
            <a class="asset" href="${url}?descargar=1" download style="text-decoration:none;color:inherit">
              <div class="thumb">${thumb}</div>
              <div class="info">
                <div class="n">${esc(a.filename)}</div>
                <div class="m">${peso(a.size_bytes)}</div>
              </div>
            </a>`;
        }).join('')}</div>`}
  `;
}

const peso = (b) => {
  if (!b) return '—';
  if (b < 1024 * 1024) return `${Math.round(b / 1024)} KB`;
  return `${Math.round((b / 1024 / 1024) * 10) / 10} MB`;
};

// ---------- Facturación ----------

const plata = (centavos, moneda = 'ARS') =>
  new Intl.NumberFormat('es-AR', { style: 'currency', currency: moneda, maximumFractionDigits: 0 })
    .format((centavos ?? 0) / 100);

const ESTADO_FACTURA = {
  sent: 'Pendiente de pago', paid: 'Pagada', overdue: 'Vencida', void: 'Anulada',
};

async function vistaFacturas() {
  const { facturas, propuestas } = await api('/facturas');
  const aDecidir = propuestas.filter((p) => p.status === 'sent');

  vista.innerHTML = `
    <div class="p-hola"><h1>Facturación</h1>
      <p>Propuestas y facturas, todo en un solo lugar.</p></div>

    ${aDecidir.length ? `
      <h2 style="font-size:15px;font-weight:620;margin-bottom:12px">Esperando tu respuesta</h2>
      ${aDecidir.map((p) => `
        <div class="pendiente">
          <h3>${esc(p.title)}</h3>
          <div class="meta">Propuesta ${esc(p.number)} · ${plata(p.total_cents, p.currency)}${
            p.valid_until ? ` · válida hasta el ${p.valid_until}` : ''}</div>
          ${p.body ? `<div style="margin-top:12px;white-space:pre-wrap;font-size:13px;
                                   line-height:1.6;color:var(--suave)">${esc(p.body)}</div>` : ''}
          <div class="acciones">
            <button class="btn btn-aprobar" onclick="decidir('proposal','${p.id}','approved')">Aceptar propuesta</button>
            <button class="btn btn-cambios" onclick="decidir('proposal','${p.id}','changes_requested')">Pedir ajustes</button>
          </div>
        </div>`).join('')}
    ` : ''}

    ${propuestas.filter((p) => p.status !== 'sent').length ? `
      <h2 style="font-size:15px;font-weight:620;margin:30px 0 12px">Propuestas anteriores</h2>
      <div class="p-mes">
        ${propuestas.filter((p) => p.status !== 'sent').map((p) => `
          <div class="p-dia">
            <div class="cuerpo">
              <h3>${esc(p.title)}</h3>
              <div class="meta">${esc(p.number)} · ${plata(p.total_cents, p.currency)}</div>
            </div>
            <span class="tag ${p.status === 'accepted' ? 'done' : p.status === 'rejected' ? 'urgent' : ''}">
              ${p.status === 'accepted' ? 'Aceptada' : p.status === 'rejected' ? 'No avanzó' : 'Vencida'}
            </span>
          </div>`).join('')}
      </div>` : ''}

    <h2 style="font-size:15px;font-weight:620;margin:30px 0 12px">Facturas</h2>
    ${facturas.length === 0
      ? `<div class="p-vacio"><span class="emoji">▤</span><p>Todavía no hay facturas.</p></div>`
      : `<div class="p-mes">${facturas.map((f) => `
          <div class="p-dia">
            <div class="cuerpo">
              <h3>Factura ${esc(f.number)}</h3>
              <div class="meta">Emitida el ${f.issue_date}${
                f.due_date ? ` · vence el ${f.due_date}` : ''}</div>
            </div>
            <div style="text-align:right">
              <strong style="font-size:15px">${plata(f.total_cents, f.currency)}</strong>
              <div style="margin-top:4px">
                <span class="tag ${f.status === 'paid' ? 'done' : f.status === 'overdue' ? 'urgent' : 'review'}">
                  ${ESTADO_FACTURA[f.status] ?? f.status}</span>
              </div>
            </div>
          </div>`).join('')}</div>`}
  `;
}

// ---------- Decidir ----------

window.decidir = (tipo, id, decision) => {
  const aprobando = decision === 'approved';

  modal(aprobando ? 'Aprobar' : 'Pedir cambios', `
    <p style="font-size:13.5px;line-height:1.6;color:var(--suave);margin-bottom:16px">
      ${aprobando
        ? 'Confirmás que está listo para publicarse. Queda registrado con tu nombre, fecha y hora.'
        : 'Contanos qué querés cambiar. Cuanto más concreto, más rápido lo resolvemos.'}
    </p>
    <form id="f-decidir">
      <textarea name="comment" rows="4" ${aprobando ? '' : 'required'}
        placeholder="${aprobando ? 'Comentario (opcional)' : 'Qué habría que cambiar…'}"></textarea>
      <div class="modal-pie">
        <button type="button" class="btn" onclick="cerrarModal()">Cancelar</button>
        <button type="submit" class="btn ${aprobando ? 'btn-aprobar' : 'btn-cambios'}">
          ${aprobando ? 'Sí, aprobar' : 'Enviar cambios'}
        </button>
      </div>
    </form>`);

  $('#f-decidir').onsubmit = async (e) => {
    e.preventDefault();
    const comment = new FormData(e.target).get('comment');
    try {
      await api('/decidir', {
        method: 'POST',
        body: { entity_type: tipo, entity_id: id, decision, comment },
      });
      cerrarModal();
      toast(aprobando ? 'Aprobado — gracias' : 'Enviamos tus comentarios');
      router();
    } catch (err) { toast(err.message, true); }
  };
};

window.abrirDetalle = async (tipo, id) => {
  if (tipo === 'deliverable') return void (location.hash = `#/entregable/${id}`);

  const { pieza, archivos, comentarios } = await api(`/contenido/${id}`);

  modal(pieza.title, `
    ${archivos.length ? `
      <div style="margin-bottom:18px">
        ${archivos.slice(0, 1).map((a) => ['image', 'mockup'].includes(a.kind)
          ? `<img src="/api/assets/${a.id}/archivo" style="width:100%;border-radius:8px">`
          : a.kind === 'video'
            ? `<video src="/api/assets/${a.id}/archivo" controls style="width:100%;border-radius:8px"></video>`
            : '').join('')}
      </div>` : ''}

    ${pieza.scheduled_at ? `<p style="font-size:12.5px;color:var(--tenue);margin-bottom:14px">
      Programada para el ${fechaLarga(pieza.scheduled_at)}</p>` : ''}

    ${pieza.caption ? `
      <label>Texto de la publicación</label>
      <div style="background:var(--bg);padding:13px 15px;border-radius:8px;
                  white-space:pre-wrap;font-size:13.5px;line-height:1.6;margin-bottom:6px">${esc(pieza.caption)}</div>` : ''}

    ${pieza.hashtags ? `
      <div style="font-size:12.5px;color:var(--suave);margin-bottom:16px">${esc(pieza.hashtags)}</div>` : ''}

    ${comentarios.length ? `
      <label>Comentarios</label>
      <div class="hilo">${renderComentarios(comentarios)}</div>` : ''}

    <form id="f-com-pieza" style="margin-top:12px">
      <textarea name="body" rows="2" placeholder="Dejanos un comentario…"></textarea>
      <div style="text-align:right;margin-top:8px">
        <button class="btn" type="submit">Comentar</button>
      </div>
    </form>

    ${pieza.approval_status === 'pending' ? `
      <div class="modal-pie">
        <button class="btn btn-cambios" onclick="decidir('content_item','${pieza.id}','changes_requested')">Pedir cambios</button>
        <button class="btn btn-aprobar" onclick="decidir('content_item','${pieza.id}','approved')">Aprobar</button>
      </div>` : `
      <div class="modal-pie">
        <button class="btn btn-primary" onclick="cerrarModal()">Cerrar</button>
      </div>`}
  `);

  $('#f-com-pieza').onsubmit = async (e) => {
    e.preventDefault();
    const body = new FormData(e.target).get('body');
    if (!String(body).trim()) return;
    await enviarComentario({ entity_type: 'content_item', entity_id: id, body });
    abrirDetalle(tipo, id);
  };
};

// ---------- Arranque ----------

(async function iniciar() {
  try {
    const res = await fetch('/api/yo');
    if (!res.ok) throw new Error('sin sesión');
    const { usuario } = await res.json();
    USUARIO = usuario;

    $('#login').classList.add('oculto');
    $('#app').classList.remove('oculto');

    addEventListener('hashchange', router);
    router();
  } catch {
    mostrarLogin();
  }
})();
