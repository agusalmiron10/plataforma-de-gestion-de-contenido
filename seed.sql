-- Datos de ejemplo para probar la app.
-- IMPORTANTE: cambiá los emails por los reales del equipo antes de usarlo.
-- En producción, cargá solo los usuarios y borrá el resto.

-- ---------- Equipo ----------
INSERT INTO users (id, email, name, role, status, hourly_rate_cents) VALUES
  ('usr-owner', 'agustin.almiron@unab.edu.ar', 'Agustín Almirón', 'owner',  'active', 800000),
  ('usr-admin', 'admin@somosalcuadrado.com',   'Cuenta Admin',   'admin',  'active', 600000),
  ('usr-team',  'equipo@somosalcuadrado.com',  'Equipo Creativo','member', 'active', 400000);

-- ---------- Clientes ----------
INSERT INTO clients (id, name, slug, status, industry, website, color_primary, color_secondary, tone_of_voice, owner_user_id) VALUES
  ('cli-1', 'Café Bernal',      'cafe-bernal',      'active',     'Gastronomía', 'https://cafebernal.com',
   '#6F4E37', '#D9C3A5', 'Cálido y cercano. Hablamos de oficio y de barrio, sin solemnidad.', 'usr-owner'),
  ('cli-2', 'Estudio Vértice',  'estudio-vertice',  'active',     'Arquitectura', 'https://estudiovertice.com',
   '#1B1B1B', '#E8E4DC', 'Sobrio y preciso. Cero adjetivos de más.', 'usr-owner'),
  ('cli-3', 'Kinesio Norte',    'kinesio-norte',    'onboarding', 'Salud', NULL,
   '#0E7490', '#CFFAFE', 'Claro y tranquilizador. Explicamos sin asustar.', 'usr-admin');

INSERT INTO client_contacts (id, client_id, name, email, role, is_primary) VALUES
  ('con-1', 'cli-1', 'Marina Duarte', 'marina@cafebernal.com',     'Dueña', 1),
  ('con-2', 'cli-2', 'Tomás Riera',   'tomas@estudiovertice.com',  'Socio', 1),
  ('con-3', 'cli-3', 'Lucía Ferrer',  'lucia@kinesionorte.com',    'Directora', 1);

-- ---------- Proyectos ----------
INSERT INTO projects (id, client_id, name, type, status, description, start_date, due_date, owner_user_id, visible_to_client) VALUES
  ('pro-1', 'cli-1', 'Contenido Agosto',   'content', 'active',   '12 piezas: 6 reels, 4 carruseles, 2 stories destacadas.', '2026-08-01', '2026-08-31', 'usr-team',  1),
  ('pro-2', 'cli-2', 'Rediseño web',       'web',     'active',   'Sitio nuevo con portfolio de obras y formulario de contacto.', '2026-07-15', '2026-09-30', 'usr-owner', 1),
  ('pro-3', 'cli-3', 'Identidad visual',   'branding','planning', 'Logo, paleta, tipografías y manual de marca.', '2026-08-10', '2026-09-15', 'usr-admin', 0);

-- ---------- Tareas ----------
INSERT INTO tasks (id, client_id, project_id, title, status, priority, assignee_user_id, due_date, position, created_by) VALUES
  ('tsk-1', 'cli-1', 'pro-1', 'Guionar los 6 reels',                'done',   'normal', 'usr-team',  '2026-08-05', 1000, 'usr-owner'),
  ('tsk-2', 'cli-1', 'pro-1', 'Jornada de grabación en el local',   'doing',  'high',   'usr-team',  '2026-08-08', 1000, 'usr-owner'),
  ('tsk-3', 'cli-1', 'pro-1', 'Editar reels 1 a 3',                 'todo',   'normal', 'usr-team',  '2026-08-12', 1000, 'usr-owner'),
  ('tsk-4', 'cli-1', 'pro-1', 'Escribir captions y hashtags',       'todo',   'normal', 'usr-owner', '2026-08-14', 2000, 'usr-owner'),
  ('tsk-5', 'cli-2', 'pro-2', 'Wireframes de home y portfolio',     'review', 'high',   'usr-owner', '2026-07-25', 1000, 'usr-owner'),
  ('tsk-6', 'cli-2', 'pro-2', 'Migrar fotos de obras a R2',         'todo',   'low',    'usr-team',  '2026-08-20', 1000, 'usr-owner'),
  ('tsk-7', 'cli-2', 'pro-2', 'Configurar dominio y SSL',           'backlog','normal', NULL,        NULL,         1000, 'usr-owner'),
  ('tsk-8', 'cli-3', 'pro-3', 'Moodboard y referencias',            'todo',   'urgent', 'usr-admin', '2026-08-12', 1000, 'usr-admin');

-- ---------- Usuarios del portal ----------
-- Con estos podés entrar al portal y ver exactamente lo que ve un cliente.
INSERT INTO users (id, email, name, role, client_id, status) VALUES
  ('usr-cli1', 'marina@cafebernal.com',    'Marina Duarte', 'client', 'cli-1', 'active'),
  ('usr-cli2', 'tomas@estudiovertice.com', 'Tomás Riera',   'client', 'cli-2', 'active');

-- ---------- Entregables ----------
INSERT INTO deliverables (id, client_id, project_id, title, type, status, current_version, visible_to_client) VALUES
  ('ent-1', 'cli-2', 'pro-2', 'Wireframes home y portfolio', 'mockup', 'in_review', 2, 1),
  ('ent-2', 'cli-1', 'pro-1', 'Plantillas de stories',       'design', 'draft',     1, 0);

INSERT INTO deliverable_versions (id, deliverable_id, version, external_url, changelog, created_by) VALUES
  ('ver-1', 'ent-1', 1, 'https://figma.com/file/ejemplo-v1', 'Primera propuesta de estructura.', 'usr-owner'),
  ('ver-2', 'ent-1', 2, 'https://figma.com/file/ejemplo-v2', 'Portfolio en grilla de 3 columnas y menú fijo.', 'usr-owner'),
  ('ver-3', 'ent-2', 1, 'https://figma.com/file/stories-v1', 'Seis plantillas base con la paleta del cliente.', 'usr-team');

-- ---------- Cuentas de redes ----------
-- Ojo: acá NO van contraseñas. Solo el handle. Las credenciales viven
-- en Bitwarden y se referencian desde la tabla `credentials` (Fase 5).
INSERT INTO social_accounts (id, client_id, network, handle, display_name) VALUES
  ('soc-1', 'cli-1', 'instagram', 'cafebernal',       'Café Bernal'),
  ('soc-2', 'cli-1', 'tiktok',    'cafebernal',       'Café Bernal'),
  ('soc-3', 'cli-2', 'instagram', 'estudiovertice',   'Estudio Vértice'),
  ('soc-4', 'cli-2', 'linkedin',  'estudio-vertice',  'Estudio Vértice');

-- ---------- Contenido ----------
INSERT INTO content_items
  (id, client_id, project_id, social_account_id, parent_id, title, hook, script, caption, hashtags, cta,
   format, status, scheduled_at, visible_to_client, created_by) VALUES

  ('cnt-1', 'cli-1', 'pro-1', 'soc-1', NULL,
   'Cómo elegimos el grano',
   'Probamos 40 cafés antes de elegir este.',
   'Plano del grano cayendo en el molinillo. Marina explica el criterio de selección: origen, tueste y frescura. Cierre con la taza servida.',
   'Cuarenta muestras. Tres meses. Un solo grano.

Elegir el café de la casa no fue una decisión de menú, fue una decisión de identidad.',
   '#cafedeespecialidad #bernal #tostaduria #cafeargentino',
   'Vení a probarlo esta semana.',
   'reel', 'editing', '2026-07-30 10:00:00', 0, 'usr-team'),

  ('cnt-2', 'cli-1', 'pro-1', 'soc-1', NULL,
   'El local a las 6 de la mañana',
   'Nadie ve esto, pero pasa todos los días.',
   'Timelapse de la apertura: luces, molinillo, primeras tazas. Sin voz en off, solo sonido ambiente.',
   'A las 6 el barrio todavía duerme. Nosotros ya estamos moliendo.',
   '#bernal #cafedebarrio #detrasdeescena',
   NULL,
   'reel', 'recorded', '2026-08-04 10:00:00', 0, 'usr-team'),

  ('cnt-3', 'cli-1', 'pro-1', 'soc-1', NULL,
   'Carrusel: los 4 métodos que usamos',
   NULL,
   'Una placa por método: espresso, V60, prensa francesa, aeropress. Foto cenital de cada uno.',
   'Cuatro métodos, cuatro cafés distintos del mismo grano. ¿Cuál probaste?',
   '#metodosdefiltrado #v60 #aeropress #cafedeespecialidad',
   'Contanos cuál es tu favorito.',
   'carousel', 'idea', '2026-08-07 10:00:00', 0, 'usr-owner'),

  ('cnt-4', 'cli-1', 'pro-1', 'soc-2', 'cnt-1',
   'Cómo elegimos el grano — versión TikTok',
   'Probamos 40 cafés antes de elegir este.',
   'Plano del grano cayendo en el molinillo. Marina explica el criterio de selección: origen, tueste y frescura. Cierre con la taza servida.',
   NULL, NULL, NULL,
   'short', 'idea', '2026-08-11 10:00:00', 0, 'usr-team'),

  ('cnt-5', 'cli-1', 'pro-1', 'soc-1', NULL,
   'Historia del local (archivo familiar)',
   'Esta foto tiene 40 años.',
   NULL, NULL, NULL, NULL,
   'post', 'idea', NULL, 0, 'usr-owner'),

  ('cnt-6', 'cli-2', 'pro-2', 'soc-4', NULL,
   'Obra terminada: casa en Escobar',
   NULL,
   'Recorrido en 5 fotos: fachada, living, patio interno, escalera, detalle de carpintería.',
   'Doscientos metros cuadrados resueltos alrededor de un patio central. Entrega julio 2026.',
   '#arquitectura #obraterminada #escobar',
   NULL,
   'carousel', 'ready', '2026-08-06 10:00:00', 0, 'usr-owner');

-- ---------- Sitios web ----------
-- Las fechas de vencimiento son relativas a hoy para que veas las alertas
-- funcionando: el dominio vence en 40 días y el SSL en 12.
INSERT INTO web_properties
  (id, client_id, project_id, domain, registrar, domain_expires_at, ssl_expires_at,
   hosting_provider, stack, repo_url, staging_url, production_url, monitoring_enabled) VALUES
  ('web-1', 'cli-2', 'pro-2', 'estudiovertice.com', 'NIC.ar',
   date('now','+40 days'), date('now','+12 days'),
   'Cloudflare Pages', 'Astro + Tailwind',
   'https://github.com/somosalcuadrado/vertice',
   'https://staging.estudiovertice.com', 'https://estudiovertice.com', 1),

  ('web-2', 'cli-1', NULL, 'cafebernal.com', 'Namecheap',
   date('now','+200 days'), date('now','+60 days'),
   'Vercel', 'WordPress', NULL, NULL, 'https://cafebernal.com', 1);

INSERT INTO deploys (id, web_property_id, client_id, environment, version, changelog, deployed_by, visible_to_client, deployed_at) VALUES
  ('dep-1', 'web-1', 'cli-2', 'production', 'v1.0.0',
   'Primera versión en línea: home, portfolio y contacto.', 'usr-owner', 1, datetime('now','-14 days')),
  ('dep-2', 'web-1', 'cli-2', 'production', 'v1.1.0',
   'Galería de obras con carga diferida de imágenes.', 'usr-owner', 1, datetime('now','-5 days')),
  ('dep-3', 'web-1', 'cli-2', 'staging', 'v1.2.0-rc1',
   'Prueba del nuevo formulario. No visible al cliente.', 'usr-team', 0, datetime('now','-1 days'));

-- ---------- Finanzas ----------
-- Montos en centavos: 45000000 = $450.000
INSERT INTO proposals (id, client_id, project_id, number, title, status, total_cents, currency, body, valid_until, sent_at) VALUES
  ('pro-p1', 'cli-3', NULL, '2026-0001', 'Identidad visual completa', 'sent', 45000000, 'ARS',
   'Incluye: research y moodboard, tres propuestas de logo, paleta y tipografías, y manual de marca en PDF.

Plazo estimado: 5 semanas desde la aprobación.
Forma de pago: 50% al inicio, 50% contra entrega.',
   date('now','+15 days'), datetime('now','-3 days')),

  ('pro-p2', 'cli-1', 'pro-1', '2026-0002', 'Contenido mensual — septiembre', 'draft', 60000000, 'ARS',
   '12 piezas mensuales: 6 reels, 4 carruseles y 2 stories destacadas. Incluye guión, edición y calendario.',
   date('now','+30 days'), NULL);

INSERT INTO invoices (id, client_id, project_id, number, status, issue_date, due_date,
                      subtotal_cents, tax_cents, total_cents, currency, paid_at) VALUES
  ('inv-1', 'cli-1', 'pro-1', '2026-0001', 'paid',
   date('now','-40 days'), date('now','-25 days'), 60000000, 12600000, 72600000, 'ARS', datetime('now','-22 days')),
  ('inv-2', 'cli-2', 'pro-2', '2026-0002', 'sent',
   date('now','-20 days'), date('now','-5 days'), 90000000, 18900000, 108900000, 'ARS', NULL),
  ('inv-3', 'cli-1', 'pro-1', '2026-0003', 'draft',
   date('now'), date('now','+15 days'), 60000000, 12600000, 72600000, 'ARS', NULL);

INSERT INTO invoice_items (id, invoice_id, description, quantity, unit_price_cents, position) VALUES
  ('it-1', 'inv-1', 'Contenido mensual — agosto (12 piezas)', 1, 60000000, 0),
  ('it-2', 'inv-2', 'Desarrollo del sitio — primera etapa',    1, 70000000, 0),
  ('it-3', 'inv-2', 'Migración de contenidos',                 1, 20000000, 1),
  ('it-4', 'inv-3', 'Contenido mensual — septiembre',          1, 60000000, 0);

INSERT INTO retainers (id, client_id, name, monthly_hours, monthly_amount_cents, currency, billing_day, started_at) VALUES
  ('ret-1', 'cli-1', 'Contenido mensual', 20, 60000000, 'ARS', 1, date('now','-90 days'));

-- Horas del mes en curso, para que la rentabilidad muestre algo real.
INSERT INTO time_entries (id, user_id, client_id, project_id, minutes, description, entry_date, is_billable) VALUES
  ('th-1', 'usr-team',  'cli-1', 'pro-1', 300, 'Grabación en el local',        date('now','-6 days'), 1),
  ('th-2', 'usr-team',  'cli-1', 'pro-1', 480, 'Edición de reels',             date('now','-5 days'), 1),
  ('th-3', 'usr-owner', 'cli-1', 'pro-1', 120, 'Reunión y guionado',           date('now','-4 days'), 1),
  ('th-4', 'usr-owner', 'cli-1', NULL,     60, 'Coordinación interna',         date('now','-3 days'), 0),
  ('th-5', 'usr-owner', 'cli-2', 'pro-2', 600, 'Maquetado de home',            date('now','-7 days'), 1),
  ('th-6', 'usr-owner', 'cli-2', 'pro-2', 420, 'Portfolio y galería',          date('now','-2 days'), 1),
  ('th-7', 'usr-admin', 'cli-3', 'pro-3', 180, 'Moodboard inicial',            date('now','-1 days'), 1);

-- ---------- Automatizaciones ----------
-- Apuntan a URLs de ejemplo: cambialas por tus webhooks reales de n8n.
INSERT INTO automations (id, client_id, name, trigger_type, event_name, webhook_url, is_enabled) VALUES
  ('aut-1', NULL, 'Avisar a Slack cuando aprueban contenido', 'event', 'contenido.aprobado',
   'https://n8n.ejemplo.com/webhook/contenido-aprobado', 0),
  ('aut-2', NULL, 'Registrar cobros en la planilla',          'event', 'factura.cobrada',
   'https://n8n.ejemplo.com/webhook/factura-cobrada', 0),
  ('aut-3', 'cli-1', 'Publicar en Instagram al aprobarse',    'event', 'contenido.aprobado',
   'https://n8n.ejemplo.com/webhook/publicar-ig', 0);

-- ---------- Métricas de ejemplo ----------
-- Dos capturas de la misma pieza, para ver la evolución.
INSERT INTO content_metrics (id, content_item_id, client_id, captured_at,
                             impressions, reach, likes, comments, saves, shares, watch_time_sec) VALUES
  ('met-1', 'cnt-1', 'cli-1', datetime('now','-5 days'),  8400,  6200, 410, 28,  95, 14, 9200),
  ('met-2', 'cnt-1', 'cli-1', datetime('now','-1 days'), 14800, 10300, 690, 52, 174, 31, 16400),
  ('met-3', 'cnt-2', 'cli-1', datetime('now','-2 days'),  5100,  3900, 210, 11,  38,  6, 4100);

-- Para que aparezcan en analytics tienen que estar publicadas.
UPDATE content_items
   SET status = 'published',
       published_at = datetime('now','-6 days'),
       visible_to_client = 1,
       approval_status = 'approved'
 WHERE id IN ('cnt-1','cnt-2');

-- ---------- Notas ----------
INSERT INTO notes (id, client_id, project_id, title, body, is_internal, is_pinned, created_by) VALUES
  ('not-1', 'cli-1', 'pro-1', 'Kickoff Café Bernal',
   'Reunión del 28/07 con Marina.

Quiere bajar el tono publicitario: menos "promo" y más historia del oficio.
Prefiere que no aparezcan personas de frente en cámara.
El local cierra los lunes, así que grabamos ese día.

Pendiente: pedirle las fotos viejas del archivo familiar.',
   1, 1, 'usr-owner'),

  ('not-2', 'cli-2', 'pro-2', 'Requerimientos técnicos del sitio',
   'Stack: Astro + Tailwind, deploy en Cloudflare Pages.
El portfolio se carga desde un CMS headless para que puedan editar sin nosotros.
Necesitan formulario de contacto con notificación por mail.

Ojo: las fotos de obras pesan muchísimo, hay que optimizar antes de subir.',
   1, 0, 'usr-owner'),

  ('not-3', NULL, NULL, 'Proceso de onboarding de clientes',
   'Checklist interno para todo cliente nuevo:

1. Contrato firmado y seña cobrada
2. Reunión de kickoff (1 hora, grabada)
3. Cargar brand kit en el sistema
4. Pedir accesos y guardarlos en Bitwarden
5. Crear la referencia de credenciales en el panel
6. Armar el primer proyecto y compartir el portal
7. Definir día fijo de reporte semanal',
   1, 1, 'usr-owner'),

  ('not-4', NULL, NULL, 'Precios de referencia 2026',
   'Reel editado suelto: consultar tabla vigente.
Retainer de contenido mensual: mínimo 12 piezas.
Landing simple: 3 a 4 semanas.
Sitio con CMS: 6 a 8 semanas.

Regla: nunca cotizar por debajo del costo de horas del equipo más 40%.',
   1, 0, 'usr-owner');
