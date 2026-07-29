# OS Agencia — Somos al Cuadrado

**Las 7 fases implementadas:** fundaciones · clientes, proyectos, tareas y notas · contenido, calendario editorial y biblioteca · portal del cliente con aprobaciones · desarrollo web con monitoreo · finanzas y rentabilidad · automatizaciones, IA y resultados.

Autenticación, roles y aislamiento multi-tenant desde el día uno. Corre entero sobre Cloudflare Workers + D1 + R2. Sin servidor, sin build step en el front.

**Dos caras, un solo sistema:** `/app` es el panel del equipo, `/portal` es lo que ve cada cliente — con su logo, sus colores y solo lo suyo.

---

## Arrancar

Dos comandos. No hace falta cuenta de Cloudflare para probarlo.

```bash
./setup.sh
npm start
```

Abrí `http://localhost:8877`, ingresá **agustin.almiron@unab.edu.ar** (o el email que hayas puesto en `seed.sql`) y hacé click en el enlace que aparece en pantalla.

Ya vas a tener 3 clientes de ejemplo, 3 proyectos, 8 tareas y 4 notas para navegar.

> `setup.sh` instala dependencias, crea la base local, carga schema y datos de ejemplo, y corre la verificación completa. Si preferís los pasos sueltos: `npm install && npm run db:init && npm run db:seed && npm start`.

> En modo desarrollo (`DEV_MODE: "true"`) el magic link se muestra en pantalla, así no dependés del mail para probar.

---

## Publicar en producción

```bash
./setup.sh --remoto
```

Crea la base real en Cloudflare, escribe el `database_id` en `wrangler.jsonc` y carga el schema. Después, antes del deploy, cambiá en `wrangler.jsonc`:

- `DEV_MODE` → `"false"` — **crítico**, si queda en `true` cualquiera puede pedir un magic link y verlo en pantalla
- `APP_URL` → tu dominio real (`https://app.somosalcuadrado.com`)
- `MAIL_FROM` → un remitente de un dominio verificado en Resend

Y publicá:

```bash
npx wrangler secret put RESEND_API_KEY
npm run deploy
```

---

## Verificar antes de cada commit

```bash
npm run verify
```

Corre dos cosas:

**`npm run check` — guard de aislamiento.** Falla el build si algún archivo fuera de `src/db/query.js` consulta D1 directo. Está probado: si alguien escribe un `db.prepare()` suelto en una ruta, el script lo encuentra y corta.

**`npm test` — 217 tests.** Aislamiento multi-tenant, integración HTTP sobre el Worker real, contenido, archivos, portal, monitoreo, finanzas, automatizaciones y analytics. Entre otras cosas verifican que:

- un cliente no puede leer los datos de otro, ni listando ni pidiendo el id directo
- **un cliente no puede descargar el archivo de otro** — probado por ruta y por capa de datos
- **un cliente no puede aprobar el trabajo de otro**, ni forzando `?cliente=` en la URL
- **los comentarios internos del equipo no llegan nunca al portal**
- un usuario del portal no puede marcar un comentario como interno
- no se puede decidir sobre algo que no fue enviado a aprobación, ni decidir dos veces
- lo no publicado (`visible_to_client = 0`) no llega al portal
- el portal no tiene acceso a ninguna ruta del panel interno
- un freelance solo ve los proyectos donde está asignado
- el magic link sirve una sola vez
- pedir un enlace para un email inexistente no revela que no existe
- la búsqueda full-text no se rompe con `"`, `*`, `((` ni operadores sueltos
- el upload rechaza tipos peligrosos, archivos vacíos y clientes inexistentes
- borrar un asset lo saca de R2, no solo de la base
- **el monitoreo avisa una sola vez al caerse un sitio**, no en cada chequeo
- un timeout de red se registra como caída (no como "respondió con código 0")
- un deploy a staging no aparece en el portal del cliente
- el portal muestra el estado del sitio pero no el registrar, el repo ni staging
- si un sitio explota, el barrido del cron sigue con los demás
- **los totales de una factura cierran al centavo**, incluso con cantidades decimales
- un monto con decimales de centavo se rechaza en el ingreso
- **solo el owner ve la rentabilidad** (admin y equipo reciben 403)
- nadie puede cargar horas a nombre de otra persona
- una factura o propuesta en borrador nunca aparece en el portal
- una factura ya cobrada no admite líneas nuevas
- **un webhook que devuelve 500 o hace timeout no impide que el cliente apruebe**
- la firma HMAC del webhook coincide exactamente con el cuerpo enviado
- solo se disparan las automatizaciones suscriptas a ese evento
- **sin el binding de IA, la API responde 200 con `disponible: false`**, no un error
- el repurposing extrae el JSON aunque el modelo lo envuelva en explicaciones
- el engagement se calcula sobre el alcance y da 10,3% donde corresponde
- sin métricas cargadas devuelve `null`, nunca `0`
- un cliente sin novedades no recibe el reporte semanal

Si alguno de estos falla, hay una vía de fuga entre clientes. **No mergear en rojo.**

---

## Estructura

```
src/
  index.js                 Worker principal, rutas y manejo de errores
  db/query.js              ← EL ÚNICO archivo que habla con D1
  middleware/auth.js       sesión, roles y construcción del scope
  lib/util.js              helpers (hash, tokens, fechas, validación)
  lib/email.js             envío vía Resend
  routes/
    auth.js                magic links y sesiones
    clientes.js            CRUD + ficha 360° + contactos
    proyectos.js           CRUD + miembros + publicar al portal
    tareas.js              CRUD + kanban con índice fraccional
    notas.js               CRUD + búsqueda full-text
    contenido.js           piezas, pipeline, calendario, repurposing, cuentas
    assets.js              subida a R2 y servido con scope aplicado
    entregables.js         versionado y envío a aprobación
    portal.js              todo lo que ve y hace el cliente
    web.js                 sitios, uptime, vencimientos, deploys
    finanzas.js            propuestas, facturas, horas, rentabilidad
    automatizaciones.js    webhooks a n8n + endpoints de IA
    analytics.js           métricas y rendimiento
  lib/
    eventos.js             emisión firmada de eventos
    monitoreo.js           lo que corre en los Cron Triggers
    reportes.js            reporte semanal automático
    ia.js                  Workers AI, con degradación elegante
    avisos.js              notificaciones + mails
public/
  index.html · app.js · styles.css     SPA sin build step
scripts/check-scoped-queries.mjs       guard de aislamiento
test/                                  tests de tenant e integración
schema.sql · seed.sql
```

---

## Las tres reglas que sostienen todo

**1. Toda consulta pasa por `src/db/query.js`.** Ahí se aplica el filtro por `client_id`. Ningún otro archivo llama a `db.prepare()`. El guard lo hace cumplir automáticamente.

**2. Toda tabla nueva se registra en `TABLES`.** Si no está declarada, `scopedSelect` la rechaza en vez de consultarla sin filtro. Es a propósito: preferimos un error ruidoso a una fuga silenciosa.

**3. `visible_to_client` arranca siempre en 0.** Lo que el equipo no publica explícitamente, el cliente no ve.

---

## Roles

| Rol | Alcance |
|---|---|
| `owner` | Todo, incluido borrar definitivamente |
| `admin` | Clientes, proyectos, tareas, notas |
| `member` | Proyectos y tareas; no crea ni edita clientes |
| `freelancer` | Solo los proyectos asignados, con vencimiento opcional |
| `client` | Solo su cliente y solo lo publicado (portal — Fase 3) |

El schema fuerza el invariante con un `CHECK`: un usuario interno no puede tener `client_id`, y uno del portal debe tenerlo. La base no te deja equivocarte.

---

## API

| Método | Ruta | Qué hace |
|---|---|---|
| `POST` | `/api/auth/solicitar` | Pide el magic link |
| `GET` | `/entrar?t=TOKEN` | Valida, quema el token y abre sesión |
| `POST` | `/api/auth/salir` | Cierra sesión |
| `GET` | `/api/yo` | Usuario actual y su scope |
| `GET` | `/api/dashboard` | Métricas + mis tareas |
| `GET/POST` | `/api/clientes` | Listar / crear |
| `GET/PATCH/DELETE` | `/api/clientes/:id` | Ficha 360° / editar / archivar |
| `POST` | `/api/clientes/:id/contactos` | Agregar contacto |
| `GET/POST` | `/api/proyectos` | Listar / crear |
| `GET/PATCH/DELETE` | `/api/proyectos/:id` | Kanban / editar / archivar |
| `POST` | `/api/proyectos/:id/miembros` | Asignar equipo o freelance |
| `GET/POST` | `/api/tareas` | Listar (`?mias=1`) / crear |
| `PATCH/DELETE` | `/api/tareas/:id` | Editar / borrar |
| `POST` | `/api/tareas/:id/mover` | Mover en el kanban |
| `GET/POST` | `/api/notas` | Listar o buscar (`?q=`) / crear |
| `GET/PATCH/DELETE` | `/api/notas/:id` | Ver / editar / borrar |
| `GET/POST` | `/api/contenido` | Calendario (`?mes=2026-08`) / crear pieza |
| `GET` | `/api/contenido/pipeline` | Piezas agrupadas por estado |
| `GET/PATCH/DELETE` | `/api/contenido/:id` | Pieza + archivos + derivadas |
| `POST` | `/api/contenido/:id/derivar` | Repurposing: crea una pieza hija |
| `GET/POST` | `/api/assets` | Biblioteca / subir archivo (multipart) |
| `GET` | `/api/assets/:id/archivo` | Descargar (valida scope antes de servir) |
| `GET` | `/api/assets/uso` | Espacio ocupado por cliente |
| `GET/POST` | `/api/cuentas` | Cuentas de redes por cliente |
| `POST` | `/api/contenido/:id/enviar` | Publica al portal y avisa al cliente |
| `GET/POST` | `/api/entregables` | Listar / crear |
| `POST` | `/api/entregables/:id/versiones` | Cargar v1, v2, v3… |
| `POST` | `/api/entregables/:id/enviar` | Enviar a aprobación |
| `POST` | `/api/clientes/:id/usuarios` | Invitar a alguien al portal |
| **Portal** | | *única rama abierta al rol `client`* |
| `GET` | `/api/portal/inicio` | Qué necesita su atención hoy |
| `GET` | `/api/portal/contenido` | Su calendario (solo lo publicado) |
| `GET` | `/api/portal/entregables/:id` | Versiones, comentarios, decisiones |
| `POST` | `/api/portal/decidir` | Aprobar o pedir cambios |
| `POST` | `/api/portal/comentarios` | Comentar, opcionalmente anclado |
| `GET` | `/api/portal/web` | Estado del sitio y changelog |
| `GET/POST` | `/api/web` | Sitios con uptime y vencimientos |
| `GET` | `/api/web/:id` | Historial de chequeos y deploys |
| `POST` | `/api/web/:id/chequear` | Chequeo manual inmediato |
| `POST` | `/api/web/:id/deploys` | Registrar un despliegue |
| `GET` | `/api/finanzas/resumen` | Caja del año y abonos del mes |
| `GET` | `/api/finanzas/rentabilidad` | **Solo owner** — margen por cliente |
| `GET/POST` | `/api/finanzas/facturas` | Listar / crear |
| `POST` | `/api/finanzas/facturas/:id/items` | Agregar línea y recalcular |
| `POST` | `/api/finanzas/facturas/:id/enviar` | Publicar al portal |
| `GET/POST` | `/api/finanzas/propuestas` | Listar / crear |
| `POST` | `/api/finanzas/propuestas/:id/enviar` | Mandarla a aceptación |
| `GET/POST` | `/api/finanzas/horas` | Registro de horas |
| `GET/POST` | `/api/finanzas/retainers` | Abonos y consumo mensual |
| `GET/POST` | `/api/automatizaciones` | Webhooks a n8n |
| `POST` | `/api/automatizaciones/:id/probar` | Disparo de prueba |
| `POST` | `/api/ia/caption` | Sugerencias de texto con el tono del cliente |
| `POST` | `/api/ia/hashtags` | Hashtags sugeridos |
| `POST` | `/api/ia/repurposing` | En qué otros formatos reutilizarlo |
| `POST` | `/api/ia/transcribir` | Whisper sobre un video de la biblioteca |
| `GET` | `/api/analytics` | Rendimiento, formatos y evolución |
| `POST` | `/api/analytics/metricas` | Cargar una captura de métricas |
| `GET` | `/api/portal/resultados` | Lo mismo, del lado del cliente |

---

## Notas sobre archivos (Fase 2)

**Las claves de R2 nunca se exponen.** Los archivos se piden por el id del asset y el Worker valida el scope antes de servir el binario. Si expusiéramos la URL directa de R2, cualquiera con el link vería el archivo de cualquier cliente.

**Límite de 100 MB por subida.** Es el techo del body de un Worker. Para videos más pesados hace falta subida directa a R2 con URL firmada — queda pendiente para cuando aparezca el primer archivo que no entre.

**Las claves incluyen el `client_id`** (`clients/{client_id}/{uuid}.mp4`). Hace evidente a quién pertenece cada objeto y permite borrar por prefijo si se va un cliente.

---

## El portal (Fase 3)

**Cómo probarlo:** entrá a un cliente en el panel → *Ver su portal*. Abre `/portal?cliente=ID` y ves exactamente lo que ve él. También podés entrar como cliente real: `marina@cafebernal.com` o `tomas@estudiovertice.com` (están en el seed).

**El flujo completo:**

1. El equipo prepara una pieza o carga una versión de un entregable — todo interno, `visible_to_client = 0`
2. Botón **Enviar a aprobación** → se publica al portal y le llega un mail al cliente
3. El cliente entra con magic link, ve el trabajo, y **aprueba** o **pide cambios** con comentario
4. La decisión queda en `approvals`: quién, qué, cuándo y desde qué IP. Append-only, nunca se edita
5. Al equipo le llega la notificación y el mail

**Comentarios anclados:** en un mockup, el cliente hace click sobre un punto de la imagen y comenta ahí. Se guardan coordenadas relativas (0 a 1), así que el marcador cae en el lugar correcto en cualquier pantalla.

**Comentarios internos:** el equipo puede anotar con `is_internal = 1`. Esos no salen al portal jamás — hay un test dedicado a eso.

**El portal es una SPA aparte** (`portal.html` / `portal.js`), no una vista del panel. Menos superficie, y ningún riesgo de que una pantalla interna se renderice del lado del cliente por error.

### Dos detalles operativos

Un cliente sin usuarios de portal cargados **no recibe nada** al enviar a aprobación. La respuesta te devuelve `avisados: 0` y la interfaz te lo avisa. Cargá los usuarios desde la ficha del cliente → *Acceso al portal* → *Invitar*.

Sin `RESEND_API_KEY` configurada no salen mails. En desarrollo la app te muestra el enlace de invitación en pantalla para que puedas probar igual.

---

## Desarrollo web (Fase 4)

Sitios de clientes con dominio, hosting, stack, repo, staging y producción. Más monitoreo automático.

**Uptime cada 5 minutos.** Un Cron Trigger golpea cada sitio con monitoreo activo y guarda código de respuesta y latencia en `uptime_checks`. La vista muestra el porcentaje de disponibilidad de los últimos 30 días y una barra con los últimos 100 chequeos.

**Los avisos se mandan solo en la transición.** Cuando un sitio pasa de andar a no andar, llega un mail. Mientras siga caído, no se repite. Si avisara en cada chequeo, con un sitio caído recibirías un mail cada 5 minutos y terminarías silenciando las alertas — justo cuando dejan de servir. Lo mismo al recuperarse: un solo aviso.

**Vencimientos a 30, 14, 7 y 1 día.** Ventanas exactas, no "menor o igual": con `<= 30` recibirías el mismo aviso todos los días durante un mes.

**Changelog visible al cliente.** Los deploys a producción se muestran en su portal por defecto; los de staging no. El cliente ve que trabajás sin que tengas que escribirle.

### Dos limitaciones honestas

**Los vencimientos se cargan a mano.** Un Worker no puede leer el certificado TLS de un sitio externo ni consultar WHOIS. Los cargás al dar de alta el sitio y el sistema te avisa a tiempo — que es el 90% del valor.

**El cron corre en Cloudflare, no en local.** Con `wrangler dev` podés dispararlo a mano:

```bash
curl "http://localhost:8877/cdn-cgi/handler/scheduled?cron=*/5+*+*+*+*"
curl "http://localhost:8877/cdn-cgi/handler/scheduled?cron=0+12+*+*+*"
```

O usar el botón **Chequear ahora** en la ficha de un sitio, que corre exactamente el mismo código.

---

## Finanzas (Fase 5)

Propuestas → aceptación en el portal → factura → cobrado. Más registro de horas, abonos mensuales y rentabilidad real.

**Toda la plata en centavos enteros.** Nunca float: `0.1 + 0.2 !== 0.3`, y en una factura eso es un problema real. Si mandás `1500.5` centavos a la API, la rechaza — en algún lado hay una cuenta mal hecha y es mejor que explote ahí.

**Los totales nunca se escriben a mano.** Se recalculan desde las líneas después de cada cambio. El impuesto se aplica sobre el subtotal y se redondea una sola vez, al final.

**Numeración correlativa por año:** `2026-0001`, `2026-0002`. Facturas y propuestas llevan series independientes.

**Las horas se imputan siempre a quien las carga.** No se pueden cargar a nombre de otro, ni siquiera mandando `user_id` en el body. Y cada uno borra solo las suyas (el owner puede borrar cualquiera).

### Rentabilidad — el número que duele

`Finanzas → Rentabilidad`, **visible solo para el owner**. Por cada cliente:

- **Cobrado**: facturas efectivamente pagadas
- **Costo**: horas invertidas × tarifa de cada persona (`users.hourly_rate_cents`)
- **Margen** en plata y en porcentaje
- **Tarifa efectiva**: cuánto te termina pagando por hora ese cliente, en la práctica

Si no cargaste tarifas por persona, el costo da bajo y el margen se lee inflado. La API detecta ese caso y devuelve una advertencia que la interfaz muestra arriba de todo.

### Abonos

Un retainer tiene horas mensuales contratadas. La vista compara contra las horas cargadas ese mes y marca **Excedido** cuando te pasaste. Ese es el dato que te dice si un abono está mal cotizado.

---

## Automatizaciones e IA (Fase 6)

**La app no decide qué hacer cuando pasa algo: solo lo anuncia.** Emite eventos (`contenido.aprobado`, `factura.cobrada`, `sitio.caido`, y unos cuantos más) y n8n decide qué hacer con cada uno. Así cambiás una automatización sin tocar ni deployar la app.

**Cada webhook viaja firmado** con HMAC-SHA256 en la cabecera `X-SAC-Firma`. Del lado de n8n verificás con el mismo secreto: si no coincide, descartás el pedido. Sin eso, cualquiera que adivine la URL puede hacerse pasar por tu sistema. El endpoint `/api/automatizaciones/firma/ejemplo` te muestra cómo configurarlo.

Configurá el secreto con `npx wrangler secret put WEBHOOK_SECRET`.

**Un webhook caído no puede romper la app.** Si n8n devuelve 500 o no responde, el error queda registrado en `automation_runs` pero la operación del usuario sigue. Hay tres tests dedicados a esto: que se caiga tu automatización no puede impedir que un cliente apruebe un reel.

**IA con Workers AI:** sugerencia de captions usando el tono de voz del cliente, hashtags, propuestas de repurposing, transcripción de video y resumen de notas.

Dos decisiones sobre la IA que vale la pena conocer:

*Nunca escribe directo en el campo.* Te muestra opciones y elegís. El texto que sale con la marca del cliente lo decidís vos.

*Degrada con elegancia.* Si el binding `AI` no está o el modelo falla, la API responde `200` con `disponible: false` y el motivo — no un error 500. Es una función opcional, no parte del núcleo.

---

## Resultados (Fase 7)

Métricas por pieza, engagement, comparación entre formatos y evolución mensual. El cliente ve lo suyo en su portal.

**El engagement se calcula sobre el alcance**, no sobre las impresiones. El alcance son personas distintas, y es la base que usa la industria.

**Sin métricas cargadas devuelve `null`, no `0`.** Un cero haría creer que se midió y dio cero. Es distinto de "todavía no medimos".

**Cada carga es una fila nueva**, no un update. Así ves cómo evolucionó una pieza en el tiempo, no solo su último estado.

**Las métricas entran de dos formas:** a mano desde el panel, o empujadas por n8n desde la API de Instagram. La app no habla con Meta directamente — esa integración vive afuera, donde puede cambiar sin tocar el código de acá.

**Reporte semanal automático** los lunes a las 9. Un cliente sin novedades no recibe mail: mandar "esta semana no hicimos nada" todas las semanas es peor que no mandar nada.

---

## Estado del proyecto

Las 7 fases del plan original están implementadas. Lo que sigue depende de lo que encuentres usándolo con clientes reales.

Candidatos naturales:

- Subida directa a R2 con URL firmada, para videos de más de 100 MB
- Credenciales: el índice hacia Bitwarden (tabla `credentials` ya está en el schema)
- Vectorize para búsqueda semántica sobre notas e historial
- PDF de facturas y propuestas
- App móvil o PWA para cargar horas y aprobar desde el celular
