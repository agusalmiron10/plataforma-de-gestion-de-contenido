-- =============================================================
-- SOMOS AL CUADRADO — OS de Agencia
-- Schema para Cloudflare D1 (SQLite)
-- =============================================================
-- Convenciones:
--   * ids: TEXT (UUID v4 generado con crypto.randomUUID())
--   * timestamps: TEXT en ISO-8601 UTC ("2026-07-28T14:03:00Z")
--   * booleanos: INTEGER 0/1
--   * dinero: INTEGER en centavos (NUNCA float)
--   * client_id: presente en TODA tabla con datos de cliente.
--     Es la columna que sostiene el aislamiento multi-tenant.
-- =============================================================

PRAGMA foreign_keys = ON;

-- =============================================================
-- 1. CLIENTES Y USUARIOS
-- =============================================================

CREATE TABLE clients (
  id                TEXT PRIMARY KEY,
  name              TEXT NOT NULL,
  slug              TEXT NOT NULL UNIQUE,          -- para URLs del portal
  status            TEXT NOT NULL DEFAULT 'active'
                    CHECK (status IN ('lead','onboarding','active','paused','churned')),
  industry          TEXT,
  website           TEXT,
  -- Brand kit
  logo_r2_key       TEXT,
  color_primary     TEXT,
  color_secondary   TEXT,
  fonts             TEXT,                          -- JSON: ["Inter","Playfair"]
  tone_of_voice     TEXT,
  brand_notes       TEXT,
  -- Comercial
  onboarded_at      TEXT,
  owner_user_id     TEXT,                          -- account manager
  created_at        TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at        TEXT NOT NULL DEFAULT (datetime('now')),
  archived_at       TEXT
);

CREATE TABLE client_contacts (
  id          TEXT PRIMARY KEY,
  client_id   TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  email       TEXT,
  phone       TEXT,
  role        TEXT,
  is_primary  INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_contacts_client ON client_contacts(client_id);

-- users: si client_id IS NULL -> equipo interno. Si tiene valor -> usuario del portal.
CREATE TABLE users (
  id             TEXT PRIMARY KEY,
  email          TEXT NOT NULL UNIQUE,
  name           TEXT NOT NULL,
  role           TEXT NOT NULL
                 CHECK (role IN ('owner','admin','member','freelancer','client')),
  client_id      TEXT REFERENCES clients(id) ON DELETE CASCADE,
  avatar_r2_key  TEXT,
  status         TEXT NOT NULL DEFAULT 'active'
                 CHECK (status IN ('invited','active','suspended')),
  hourly_rate_cents INTEGER,                       -- para calcular rentabilidad
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  last_login_at  TEXT,
  -- Invariante: los roles internos NO tienen client_id; el rol 'client' SÍ.
  CHECK (
    (role = 'client' AND client_id IS NOT NULL) OR
    (role <> 'client' AND client_id IS NULL)
  )
);
CREATE INDEX idx_users_client ON users(client_id);

CREATE TABLE sessions (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  TEXT NOT NULL UNIQUE,                -- SHA-256 del token, nunca el token
  expires_at  TEXT NOT NULL,
  ip          TEXT,
  user_agent  TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

-- Acceso sin contraseña para clientes y freelancers
CREATE TABLE magic_links (
  id          TEXT PRIMARY KEY,
  email       TEXT NOT NULL,
  token_hash  TEXT NOT NULL UNIQUE,
  user_id     TEXT REFERENCES users(id) ON DELETE CASCADE,
  expires_at  TEXT NOT NULL,                       -- 15 minutos
  used_at     TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_magic_email ON magic_links(email);

-- =============================================================
-- 2. PROYECTOS Y TAREAS
-- =============================================================

CREATE TABLE projects (
  id                TEXT PRIMARY KEY,
  client_id         TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  name              TEXT NOT NULL,
  type              TEXT NOT NULL
                    CHECK (type IN ('content','web','mockup','branding','ads','other')),
  status            TEXT NOT NULL DEFAULT 'planning'
                    CHECK (status IN ('planning','active','review','on_hold','done','cancelled')),
  description       TEXT,
  start_date        TEXT,
  due_date          TEXT,
  budget_cents      INTEGER,
  currency          TEXT NOT NULL DEFAULT 'ARS',
  owner_user_id     TEXT REFERENCES users(id),
  visible_to_client INTEGER NOT NULL DEFAULT 0,
  created_at        TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at        TEXT NOT NULL DEFAULT (datetime('now')),
  archived_at       TEXT
);
CREATE INDEX idx_projects_client ON projects(client_id, status);

-- Para freelancers con acceso acotado a proyectos puntuales
CREATE TABLE project_members (
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role        TEXT NOT NULL DEFAULT 'collaborator'
              CHECK (role IN ('lead','collaborator','reviewer')),
  expires_at  TEXT,                                -- acceso temporal para externos
  added_at    TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (project_id, user_id)
);
CREATE INDEX idx_pm_user ON project_members(user_id);

CREATE TABLE tasks (
  id                TEXT PRIMARY KEY,
  client_id         TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  project_id        TEXT REFERENCES projects(id) ON DELETE CASCADE,
  title             TEXT NOT NULL,
  description       TEXT,
  status            TEXT NOT NULL DEFAULT 'todo'
                    CHECK (status IN ('backlog','todo','doing','review','done')),
  priority          TEXT NOT NULL DEFAULT 'normal'
                    CHECK (priority IN ('low','normal','high','urgent')),
  assignee_user_id  TEXT REFERENCES users(id),
  due_date          TEXT,
  position          REAL NOT NULL DEFAULT 1000,    -- orden en el kanban (fractional indexing)
  visible_to_client INTEGER NOT NULL DEFAULT 0,
  created_by        TEXT REFERENCES users(id),
  created_at        TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at      TEXT
);
CREATE INDEX idx_tasks_project ON tasks(project_id, status);
CREATE INDEX idx_tasks_assignee ON tasks(assignee_user_id, status);

-- =============================================================
-- 3. CONTENT CREATION
-- =============================================================

CREATE TABLE social_accounts (
  id             TEXT PRIMARY KEY,
  client_id      TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  network        TEXT NOT NULL
                 CHECK (network IN ('instagram','tiktok','linkedin','youtube','facebook','x','other')),
  handle         TEXT NOT NULL,
  display_name   TEXT,
  credential_id  TEXT,                             -- FK lógica a credentials
  is_active      INTEGER NOT NULL DEFAULT 1,
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_social_client ON social_accounts(client_id);

CREATE TABLE content_items (
  id                TEXT PRIMARY KEY,
  client_id         TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  project_id        TEXT REFERENCES projects(id) ON DELETE SET NULL,
  social_account_id TEXT REFERENCES social_accounts(id) ON DELETE SET NULL,
  parent_id         TEXT REFERENCES content_items(id) ON DELETE SET NULL, -- repurposing
  title             TEXT NOT NULL,
  hook              TEXT,                          -- primeros 3 segundos / gancho
  script            TEXT,
  caption           TEXT,
  hashtags          TEXT,
  cta               TEXT,
  format            TEXT
                    CHECK (format IN ('reel','post','carousel','story','short','video','article')),
  status            TEXT NOT NULL DEFAULT 'idea'
                    CHECK (status IN ('idea','scripted','recorded','editing','ready','scheduled','published','archived')),
  approval_status   TEXT NOT NULL DEFAULT 'not_sent'
                    CHECK (approval_status IN ('not_sent','pending','approved','changes_requested')),
  scheduled_at      TEXT,
  published_at      TEXT,
  published_url     TEXT,
  visible_to_client INTEGER NOT NULL DEFAULT 0,
  created_by        TEXT REFERENCES users(id),
  created_at        TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at        TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_content_client_date ON content_items(client_id, scheduled_at);
CREATE INDEX idx_content_status ON content_items(client_id, status);
CREATE INDEX idx_content_parent ON content_items(parent_id);

-- Métricas post-publicación (una fila por snapshot para ver evolución)
CREATE TABLE content_metrics (
  id               TEXT PRIMARY KEY,
  content_item_id  TEXT NOT NULL REFERENCES content_items(id) ON DELETE CASCADE,
  client_id        TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  captured_at      TEXT NOT NULL DEFAULT (datetime('now')),
  impressions      INTEGER,
  reach            INTEGER,
  likes            INTEGER,
  comments         INTEGER,
  saves            INTEGER,
  shares           INTEGER,
  watch_time_sec   INTEGER
);
CREATE INDEX idx_metrics_item ON content_metrics(content_item_id, captured_at);

-- =============================================================
-- 4. ASSETS (R2)
-- =============================================================

CREATE TABLE assets (
  id                TEXT PRIMARY KEY,
  client_id         TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  project_id        TEXT REFERENCES projects(id) ON DELETE SET NULL,
  content_item_id   TEXT REFERENCES content_items(id) ON DELETE SET NULL,
  r2_key            TEXT NOT NULL UNIQUE,          -- "clients/{client_id}/{uuid}.mp4"
  thumb_r2_key      TEXT,
  filename          TEXT NOT NULL,
  mime_type         TEXT,
  size_bytes        INTEGER,
  width             INTEGER,
  height            INTEGER,
  duration_seconds  REAL,
  kind              TEXT NOT NULL DEFAULT 'other'
                    CHECK (kind IN ('video','image','audio','document','logo','mockup','other')),
  transcript        TEXT,                          -- Workers AI (Whisper)
  uploaded_by       TEXT REFERENCES users(id),
  visible_to_client INTEGER NOT NULL DEFAULT 0,
  created_at        TEXT NOT NULL DEFAULT (datetime('now')),
  deleted_at        TEXT
);
CREATE INDEX idx_assets_client ON assets(client_id, kind);
CREATE INDEX idx_assets_content ON assets(content_item_id);

-- =============================================================
-- 5. ENTREGABLES, MOCKUPS Y APROBACIONES
-- =============================================================

CREATE TABLE deliverables (
  id                TEXT PRIMARY KEY,
  client_id         TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  project_id        TEXT REFERENCES projects(id) ON DELETE CASCADE,
  title             TEXT NOT NULL,
  type              TEXT NOT NULL DEFAULT 'mockup'
                    CHECK (type IN ('mockup','design','video','document','website','other')),
  status            TEXT NOT NULL DEFAULT 'draft'
                    CHECK (status IN ('draft','in_review','approved','changes_requested','delivered')),
  current_version   INTEGER NOT NULL DEFAULT 1,
  visible_to_client INTEGER NOT NULL DEFAULT 0,
  created_at        TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_deliv_project ON deliverables(project_id, status);

CREATE TABLE deliverable_versions (
  id              TEXT PRIMARY KEY,
  deliverable_id  TEXT NOT NULL REFERENCES deliverables(id) ON DELETE CASCADE,
  version         INTEGER NOT NULL,
  asset_id        TEXT REFERENCES assets(id) ON DELETE SET NULL,
  external_url    TEXT,                            -- Figma, staging, etc.
  changelog       TEXT,
  created_by      TEXT REFERENCES users(id),
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (deliverable_id, version)
);

-- Comentarios polimórficos, con ancla opcional sobre la imagen (0..1 relativo)
CREATE TABLE comments (
  id                 TEXT PRIMARY KEY,
  client_id          TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  entity_type        TEXT NOT NULL
                     CHECK (entity_type IN ('content_item','deliverable_version','task','project','note','asset')),
  entity_id          TEXT NOT NULL,
  parent_comment_id  TEXT REFERENCES comments(id) ON DELETE CASCADE,
  user_id            TEXT NOT NULL REFERENCES users(id),
  body               TEXT NOT NULL,
  anchor_x           REAL,
  anchor_y           REAL,
  is_internal        INTEGER NOT NULL DEFAULT 0,   -- 1 = el cliente NUNCA lo ve
  resolved_at        TEXT,
  created_at         TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_comments_entity ON comments(entity_type, entity_id);

-- Registro inmutable de decisiones. Esto te salva de "yo no aprobé eso".
CREATE TABLE approvals (
  id           TEXT PRIMARY KEY,
  client_id    TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  entity_type  TEXT NOT NULL
               CHECK (entity_type IN ('content_item','deliverable_version','proposal','project')),
  entity_id    TEXT NOT NULL,
  decision     TEXT NOT NULL CHECK (decision IN ('approved','changes_requested')),
  decided_by   TEXT NOT NULL REFERENCES users(id),
  comment      TEXT,
  ip           TEXT,
  decided_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_approvals_entity ON approvals(entity_type, entity_id);

-- =============================================================
-- 6. DESARROLLO WEB
-- =============================================================

CREATE TABLE web_properties (
  id                  TEXT PRIMARY KEY,
  client_id           TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  project_id          TEXT REFERENCES projects(id) ON DELETE SET NULL,
  domain              TEXT NOT NULL,
  registrar           TEXT,
  domain_expires_at   TEXT,
  ssl_expires_at      TEXT,
  hosting_provider    TEXT,
  stack               TEXT,
  repo_url            TEXT,
  staging_url         TEXT,
  production_url      TEXT,
  monitoring_enabled  INTEGER NOT NULL DEFAULT 1,
  last_check_at       TEXT,
  last_status_code    INTEGER,
  last_response_ms    INTEGER,
  created_at          TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_web_client ON web_properties(client_id);

CREATE TABLE deploys (
  id                TEXT PRIMARY KEY,
  web_property_id   TEXT NOT NULL REFERENCES web_properties(id) ON DELETE CASCADE,
  client_id         TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  environment       TEXT NOT NULL DEFAULT 'production'
                    CHECK (environment IN ('staging','production')),
  version           TEXT,
  changelog         TEXT,
  deployed_by       TEXT REFERENCES users(id),
  visible_to_client INTEGER NOT NULL DEFAULT 1,
  deployed_at       TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_deploys_prop ON deploys(web_property_id, deployed_at);

-- Historial de uptime (retención sugerida: 90 días, purga por cron)
CREATE TABLE uptime_checks (
  id               TEXT PRIMARY KEY,
  web_property_id  TEXT NOT NULL REFERENCES web_properties(id) ON DELETE CASCADE,
  status_code      INTEGER,
  response_ms      INTEGER,
  is_up            INTEGER NOT NULL,
  checked_at       TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_uptime_prop ON uptime_checks(web_property_id, checked_at);

-- =============================================================
-- 7. NOTAS Y WIKI
-- =============================================================

CREATE TABLE notes (
  id          TEXT PRIMARY KEY,
  client_id   TEXT REFERENCES clients(id) ON DELETE CASCADE,  -- NULL = nota interna general
  project_id  TEXT REFERENCES projects(id) ON DELETE SET NULL,
  title       TEXT NOT NULL,
  body        TEXT,                                -- Markdown
  is_internal INTEGER NOT NULL DEFAULT 1,
  is_pinned   INTEGER NOT NULL DEFAULT 0,
  created_by  TEXT REFERENCES users(id),
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_notes_client ON notes(client_id, updated_at);

CREATE TABLE note_links (
  note_id         TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  linked_note_id  TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  PRIMARY KEY (note_id, linked_note_id)
);

-- Búsqueda full-text sobre notas (FTS5 está disponible en D1)
CREATE VIRTUAL TABLE notes_fts USING fts5(
  title, body, content='notes', content_rowid='rowid'
);

CREATE TABLE tags (
  id     TEXT PRIMARY KEY,
  name   TEXT NOT NULL UNIQUE,
  color  TEXT
);

CREATE TABLE taggables (
  tag_id       TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  entity_type  TEXT NOT NULL,
  entity_id    TEXT NOT NULL,
  PRIMARY KEY (tag_id, entity_type, entity_id)
);
CREATE INDEX idx_taggables_entity ON taggables(entity_type, entity_id);

-- =============================================================
-- 8. CREDENCIALES — SOLO REFERENCIAS AL VAULT
-- =============================================================
-- IMPORTANTE: acá NO se guardan contraseñas. Se guarda dónde está
-- la credencial dentro de Bitwarden/1Password. Custodiar secretos
-- de clientes en tu propia DB es un riesgo legal y operativo que
-- no compensa el ahorro.

CREATE TABLE credentials (
  id              TEXT PRIMARY KEY,
  client_id       TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  label           TEXT NOT NULL,                   -- "Instagram @cliente"
  category        TEXT NOT NULL DEFAULT 'other'
                  CHECK (category IN ('social','hosting','domain','email','analytics','ads','cms','other')),
  vault_provider  TEXT NOT NULL DEFAULT 'bitwarden'
                  CHECK (vault_provider IN ('bitwarden','1password','other')),
  vault_item_url  TEXT NOT NULL,                   -- deep link al item del vault
  username_hint   TEXT,                            -- "admi***@cliente.com"
  min_role        TEXT NOT NULL DEFAULT 'admin'
                  CHECK (min_role IN ('owner','admin','member')),
  notes           TEXT,
  rotated_at      TEXT,
  created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_cred_client ON credentials(client_id, category);

-- =============================================================
-- 9. FINANZAS
-- =============================================================

CREATE TABLE proposals (
  id           TEXT PRIMARY KEY,
  client_id    TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  project_id   TEXT REFERENCES projects(id) ON DELETE SET NULL,
  number       TEXT NOT NULL UNIQUE,
  title        TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'draft'
               CHECK (status IN ('draft','sent','accepted','rejected','expired')),
  total_cents  INTEGER NOT NULL DEFAULT 0,
  currency     TEXT NOT NULL DEFAULT 'ARS',
  body         TEXT,
  valid_until  TEXT,
  sent_at      TEXT,
  decided_at   TEXT,
  pdf_r2_key   TEXT,
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_proposals_client ON proposals(client_id, status);

CREATE TABLE invoices (
  id           TEXT PRIMARY KEY,
  client_id    TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  project_id   TEXT REFERENCES projects(id) ON DELETE SET NULL,
  number       TEXT NOT NULL UNIQUE,
  status       TEXT NOT NULL DEFAULT 'draft'
               CHECK (status IN ('draft','sent','paid','overdue','void')),
  issue_date   TEXT NOT NULL,
  due_date     TEXT,
  subtotal_cents INTEGER NOT NULL DEFAULT 0,
  tax_cents      INTEGER NOT NULL DEFAULT 0,
  total_cents    INTEGER NOT NULL DEFAULT 0,
  currency     TEXT NOT NULL DEFAULT 'ARS',
  paid_at      TEXT,
  pdf_r2_key   TEXT,
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_invoices_client ON invoices(client_id, status);

CREATE TABLE invoice_items (
  id                TEXT PRIMARY KEY,
  invoice_id        TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  description       TEXT NOT NULL,
  quantity          REAL NOT NULL DEFAULT 1,
  unit_price_cents  INTEGER NOT NULL DEFAULT 0,
  position          INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_items_invoice ON invoice_items(invoice_id);

CREATE TABLE retainers (
  id                   TEXT PRIMARY KEY,
  client_id            TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  name                 TEXT NOT NULL,
  monthly_hours        REAL,
  monthly_amount_cents INTEGER NOT NULL,
  currency             TEXT NOT NULL DEFAULT 'ARS',
  billing_day          INTEGER NOT NULL DEFAULT 1,
  started_at           TEXT NOT NULL,
  ended_at             TEXT,
  is_active            INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX idx_retainers_client ON retainers(client_id, is_active);

CREATE TABLE time_entries (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_id   TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  project_id  TEXT REFERENCES projects(id) ON DELETE SET NULL,
  task_id     TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  minutes     INTEGER NOT NULL,
  description TEXT,
  entry_date  TEXT NOT NULL,
  is_billable INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_time_client_date ON time_entries(client_id, entry_date);
CREATE INDEX idx_time_user_date ON time_entries(user_id, entry_date);

-- =============================================================
-- 10. AUTOMATIZACIONES, NOTIFICACIONES Y AUDITORÍA
-- =============================================================

CREATE TABLE automations (
  id            TEXT PRIMARY KEY,
  client_id     TEXT REFERENCES clients(id) ON DELETE CASCADE,  -- NULL = global
  name          TEXT NOT NULL,
  trigger_type  TEXT NOT NULL
                CHECK (trigger_type IN ('cron','event','manual')),
  cron_expr     TEXT,
  event_name    TEXT,                              -- "content.approved"
  webhook_url   TEXT,                              -- endpoint de n8n
  config        TEXT,                              -- JSON
  is_enabled    INTEGER NOT NULL DEFAULT 1,
  last_run_at   TEXT,
  last_status   TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE automation_runs (
  id             TEXT PRIMARY KEY,
  automation_id  TEXT NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
  status         TEXT NOT NULL CHECK (status IN ('running','success','error')),
  error_message  TEXT,
  payload        TEXT,
  started_at     TEXT NOT NULL DEFAULT (datetime('now')),
  finished_at    TEXT
);
CREATE INDEX idx_runs_automation ON automation_runs(automation_id, started_at);

CREATE TABLE notifications (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type         TEXT NOT NULL,
  title        TEXT NOT NULL,
  body         TEXT,
  entity_type  TEXT,
  entity_id    TEXT,
  url          TEXT,
  read_at      TEXT,
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_notif_user ON notifications(user_id, read_at);

-- Append-only. Nunca se hace UPDATE ni DELETE sobre esta tabla.
CREATE TABLE audit_log (
  id           TEXT PRIMARY KEY,
  actor_user_id TEXT,
  actor_email  TEXT NOT NULL,
  action       TEXT NOT NULL,                      -- "content.approved", "credential.viewed"
  entity_type  TEXT,
  entity_id    TEXT,
  client_id    TEXT,
  ip           TEXT,
  metadata     TEXT,                               -- JSON
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_audit_client ON audit_log(client_id, created_at);
CREATE INDEX idx_audit_actor ON audit_log(actor_user_id, created_at);

-- =============================================================
-- 11. TRIGGERS DE MANTENIMIENTO
-- =============================================================

CREATE TRIGGER trg_notes_ai AFTER INSERT ON notes BEGIN
  INSERT INTO notes_fts(rowid, title, body) VALUES (new.rowid, new.title, new.body);
END;

CREATE TRIGGER trg_notes_ad AFTER DELETE ON notes BEGIN
  INSERT INTO notes_fts(notes_fts, rowid, title, body)
  VALUES ('delete', old.rowid, old.title, old.body);
END;

CREATE TRIGGER trg_notes_au AFTER UPDATE ON notes BEGIN
  INSERT INTO notes_fts(notes_fts, rowid, title, body)
  VALUES ('delete', old.rowid, old.title, old.body);
  INSERT INTO notes_fts(rowid, title, body) VALUES (new.rowid, new.title, new.body);
END;

CREATE TRIGGER trg_clients_updated AFTER UPDATE ON clients BEGIN
  UPDATE clients SET updated_at = datetime('now') WHERE id = old.id;
END;

CREATE TRIGGER trg_content_updated AFTER UPDATE ON content_items BEGIN
  UPDATE content_items SET updated_at = datetime('now') WHERE id = old.id;
END;

-- =============================================================
-- 12. VISTAS ÚTILES
-- =============================================================

-- Rentabilidad por cliente: facturado vs. costo de horas invertidas
CREATE VIEW v_client_profitability AS
SELECT
  c.id  AS client_id,
  c.name,
  COALESCE((SELECT SUM(i.total_cents) FROM invoices i
            WHERE i.client_id = c.id AND i.status = 'paid'), 0) AS billed_cents,
  COALESCE((SELECT SUM(te.minutes) FROM time_entries te
            WHERE te.client_id = c.id), 0) AS total_minutes,
  COALESCE((SELECT SUM(te.minutes * COALESCE(u.hourly_rate_cents, 0) / 60)
            FROM time_entries te JOIN users u ON u.id = te.user_id
            WHERE te.client_id = c.id), 0) AS labor_cost_cents
FROM clients c
WHERE c.archived_at IS NULL;

-- Cola de aprobaciones pendientes del cliente
CREATE VIEW v_pending_approvals AS
SELECT id, client_id, title, 'content_item' AS entity_type, updated_at
FROM content_items
WHERE approval_status = 'pending' AND visible_to_client = 1
UNION ALL
SELECT id, client_id, title, 'deliverable' AS entity_type, created_at
FROM deliverables
WHERE status = 'in_review' AND visible_to_client = 1;

-- Vencimientos próximos (dominios y SSL) para el cron de alertas
CREATE VIEW v_expiring_soon AS
SELECT id, client_id, domain, 'domain' AS kind, domain_expires_at AS expires_at
FROM web_properties
WHERE domain_expires_at IS NOT NULL
  AND date(domain_expires_at) <= date('now', '+30 days')
UNION ALL
SELECT id, client_id, domain, 'ssl' AS kind, ssl_expires_at AS expires_at
FROM web_properties
WHERE ssl_expires_at IS NOT NULL
  AND date(ssl_expires_at) <= date('now', '+30 days');
