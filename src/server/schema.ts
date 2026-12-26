/**
 * Complete base schema for the TEC Station SQLite database.
 *
 * The schema is grouped by domain. Changes to existing installations are
 * applied through versioned migrations in migrations.ts; this file is the
 * fresh-install baseline. Base tables are created before migrations, and base
 * indexes only after migrations so older tables have every new column first.
 * See DATENBANK.md for the table reference.
 */
export const SCHEMA_TABLES = `
-- Core: application metadata, runtime settings and migration history.
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at INTEGER NOT NULL,
  duration_ms INTEGER NOT NULL
);

-- Identity and access: users, passkeys, 2FA and recovery codes.
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  display_name TEXT NOT NULL,
  email TEXT,
  role TEXT NOT NULL CHECK (role IN ('admin','staff','teacher','student')),
  password_hash TEXT NOT NULL,
  totp_secret TEXT,
  totp_enabled INTEGER DEFAULT 0,
  totp_last_step INTEGER,
  totp_confirmed_at INTEGER,
  totp_failed_attempts INTEGER DEFAULT 0,
  totp_locked_until INTEGER,
  totp_required_until INTEGER,
  must_change_password INTEGER DEFAULT 0,
  active INTEGER DEFAULT 1,
  permissions TEXT DEFAULT '[]',
  denied_permissions TEXT DEFAULT '[]',
  permission_preset_id TEXT,
  auto_logout_exempt INTEGER DEFAULT 0,
  idle_minutes INTEGER,
  subject TEXT,
  class_code TEXT,
  card_code TEXT,
  avatar_color TEXT,
  avatar_file TEXT,
  created_at INTEGER NOT NULL,
  last_login_at INTEGER,
  failed_attempts INTEGER DEFAULT 0,
  locked_until INTEGER,
  anonymized_at INTEGER
);

CREATE TABLE IF NOT EXISTS webauthn_credentials (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  credential_id TEXT UNIQUE NOT NULL,
  public_key TEXT NOT NULL,
  counter INTEGER DEFAULT 0,
  label TEXT,
  transports TEXT,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER
);
CREATE TABLE IF NOT EXISTS webauthn_challenges (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  kind TEXT NOT NULL,
  challenge TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS two_factor_challenges (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  token_hash TEXT UNIQUE NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER DEFAULT 0,
  used INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS user_recovery_codes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  code_hash TEXT UNIQUE NOT NULL,
  created_at INTEGER NOT NULL,
  used_at INTEGER
);

-- Password vault: ciphertext and notes are encrypted at rest (AES-256-GCM).
CREATE TABLE IF NOT EXISTS vault_entries (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'external',
  username TEXT,
  secret_enc TEXT,
  url TEXT,
  notes TEXT,
  notes_enc TEXT,
  created_by TEXT,
  updated_by TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_revealed_at INTEGER,
  last_revealed_by TEXT,
  reveal_count INTEGER DEFAULT 0
);

-- Sessions: server-side login sessions with hashed tokens.
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  token_hash TEXT UNIQUE NOT NULL,
  created_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  ip TEXT,
  user_agent TEXT,
  kind TEXT DEFAULT 'web',
  revoked INTEGER DEFAULT 0
);

-- Inventory core: storage locations, devices and kits.
CREATE TABLE IF NOT EXISTS storages (
  id TEXT PRIMARY KEY,
  building TEXT NOT NULL,
  room TEXT,
  room_id TEXT,
  cabinet TEXT,
  shelf TEXT,
  compartment TEXT,
  code TEXT NOT NULL,
  notes TEXT
);
CREATE TABLE IF NOT EXISTS items (
  id TEXT PRIMARY KEY,
  inv_no TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  manufacturer TEXT,
  model TEXT,
  serial TEXT,
  barcode TEXT,
  nfc_uid TEXT,
  status TEXT NOT NULL DEFAULT 'available',
  condition TEXT DEFAULT 'good',
  audience TEXT DEFAULT 'all',
  storage_id TEXT,
  value_cents INTEGER DEFAULT 0,
  purchase_date TEXT,
  warranty_end TEXT,
  next_maintenance_at INTEGER,
  last_maintenance_at INTEGER,
  maintenance_interval_days INTEGER,
  notes TEXT,
  requires_charge INTEGER DEFAULT 0,
  requires_license INTEGER DEFAULT 0,
  requires_instruction INTEGER DEFAULT 0,
  last_charged_at INTEGER,
  photo TEXT,
  archived INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS kits (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  room_type TEXT,
  active INTEGER DEFAULT 1,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS kit_items (
  id TEXT PRIMARY KEY,
  kit_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  qty INTEGER DEFAULT 1,
  optional INTEGER DEFAULT 0
);

-- Rooms and building network: rooms, measurements and outages.
CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  number TEXT,
  building TEXT,
  floor TEXT,
  plan_x REAL,
  plan_y REAL,
  seats INTEGER,
  photo TEXT,
  tech TEXT DEFAULT '[]',
  connections TEXT DEFAULT '[]',
  status TEXT DEFAULT 'ok',
  notes TEXT,
  gateway_ip TEXT,
  requires_adapter TEXT,
  is_demo INTEGER DEFAULT 0,
  seed_key TEXT,
  archived INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS network_samples (
  id TEXT PRIMARY KEY,
  room_id TEXT,
  ts INTEGER NOT NULL,
  source TEXT,
  kind TEXT,
  latency_ms REAL,
  jitter_ms REAL,
  down_mbps REAL,
  up_mbps REAL,
  loss_pct REAL,
  signal_dbm REAL,
  note TEXT,
  user_id TEXT
);

CREATE TABLE IF NOT EXISTS outages (
  id TEXT PRIMARY KEY,
  room_id TEXT,
  building TEXT,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  severity TEXT DEFAULT 'major',
  cause TEXT,
  auto INTEGER DEFAULT 0
);

-- Lending: loan headers and the individual devices in each loan.
CREATE TABLE IF NOT EXISTS loans (
  id TEXT PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  teacher_id TEXT NOT NULL,
  requested_by TEXT,
  approved_by TEXT,
  issued_by TEXT,
  returned_by TEXT,
  status TEXT NOT NULL,
  purpose TEXT,
  room_id TEXT,
  series_id TEXT,
  starts_at INTEGER NOT NULL,
  due_at INTEGER NOT NULL,
  issued_at INTEGER,
  returned_at INTEGER,
  signature_issue TEXT,
  signature_return TEXT,
  condition_out TEXT,
  condition_in TEXT,
  notes TEXT,
  overrides TEXT DEFAULT '[]',
  cancel_reason TEXT,
  cancelled_by TEXT,
  cancelled_at INTEGER,
  overdue_escalation INTEGER DEFAULT 0,
  last_overdue_notice_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS loan_items (
  id TEXT PRIMARY KEY,
  loan_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  condition_out TEXT,
  condition_in TEXT,
  condition_photos_out TEXT DEFAULT '[]',
  condition_photos_in TEXT DEFAULT '[]',
  returned INTEGER DEFAULT 0,
  note TEXT,
  return_requested_at INTEGER,
  return_requested_by TEXT,
  return_request_note TEXT,
  return_confirmed_at INTEGER,
  return_confirmed_by TEXT
);

-- Recurring reservation series (e.g. weekly class bookings).
CREATE TABLE IF NOT EXISTS loan_series (
  id TEXT PRIMARY KEY,
  teacher_id TEXT NOT NULL,
  requested_by TEXT,
  purpose TEXT,
  room_id TEXT,
  starts_at INTEGER NOT NULL,
  due_at INTEGER NOT NULL,
  weeks INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Recurring inspection and maintenance tasks with completion evidence.
CREATE TABLE IF NOT EXISTS maintenance_tasks (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT,
  interval_days INTEGER NOT NULL,
  due_at INTEGER NOT NULL,
  assignee_id TEXT,
  active INTEGER DEFAULT 1,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS maintenance_evidence (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  completed_by TEXT,
  completed_at INTEGER NOT NULL,
  note TEXT NOT NULL,
  photo TEXT,
  next_due_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

-- Support tickets, categories, shared comments and attachments.
CREATE TABLE IF NOT EXISTS ticket_categories (
  key TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  icon TEXT,
  description TEXT,
  enabled INTEGER DEFAULT 1,
  requires_room INTEGER DEFAULT 0,
  auto_network_test INTEGER DEFAULT 0,
  default_priority TEXT DEFAULT 'normal',
  sort INTEGER DEFAULT 100
);

CREATE TABLE IF NOT EXISTS tickets (
  id TEXT PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  room_id TEXT,
  priority TEXT DEFAULT 'normal',
  status TEXT DEFAULT 'open',
  created_by TEXT NOT NULL,
  assigned_to TEXT,
  escalation_level INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  resolved_at INTEGER,
  closed_at INTEGER,
  first_response_at INTEGER,
  due_at INTEGER,
  network_sample_id TEXT,
  item_id TEXT,
  template_id TEXT,
  source TEXT DEFAULT 'web',
  resolution TEXT
);

CREATE TABLE IF NOT EXISTS comments (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  author_id TEXT NOT NULL,
  body TEXT NOT NULL,
  internal INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS attachments (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  file TEXT NOT NULL,
  name TEXT,
  mime TEXT,
  kind TEXT,
  size INTEGER,
  uploaded_by TEXT,
  created_at INTEGER NOT NULL
);

-- Repairs: damage and repair cases for inventory items.
CREATE TABLE IF NOT EXISTS repairs (
  id TEXT PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  item_id TEXT NOT NULL,
  loan_id TEXT,
  reported_by TEXT,
  created_at INTEGER NOT NULL,
  severity TEXT DEFAULT 'minor',
  issue TEXT NOT NULL,
  status TEXT DEFAULT 'open',
  serial TEXT,
  inv_no TEXT,
  photos TEXT DEFAULT '[]',
  resolved_at INTEGER,
  resolution TEXT,
  cost_cents INTEGER DEFAULT 0,
  vendor TEXT
);

-- 3D printing: printers, filament stock and print jobs with progress events.
CREATE TABLE IF NOT EXISTS printers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  model TEXT,
  status TEXT DEFAULT 'idle',
  nozzle REAL DEFAULT 0.4,
  bed TEXT,
  hours REAL DEFAULT 0,
  api_token TEXT,
  current_job_id TEXT,
  notes TEXT,
  maintenance_interval_hours REAL DEFAULT 200,
  last_maintenance_at INTEGER,
  last_maintenance_hours REAL DEFAULT 0,
  cleaning_interval_hours REAL DEFAULT 50,
  last_cleaned_at INTEGER,
  nozzle_changed_at INTEGER,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER
);

CREATE TABLE IF NOT EXISTS filaments (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  material TEXT NOT NULL,
  color TEXT NOT NULL,
  color_hex TEXT NOT NULL,
  brand TEXT,
  spool_g INTEGER DEFAULT 1000,
  remaining_g REAL DEFAULT 1000,
  low_g REAL DEFAULT 150,
  price_cents INTEGER DEFAULT 2000,
  active INTEGER DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS print_jobs (
  id TEXT PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  teacher_id TEXT NOT NULL,
  title TEXT NOT NULL,
  file TEXT,
  file_name TEXT,
  file_size INTEGER,
  file_format TEXT,
  triangles INTEGER,
  material_id TEXT,
  layer_height REAL,
  infill INTEGER,
  copies INTEGER DEFAULT 1,
  status TEXT DEFAULT 'queued',
  progress REAL DEFAULT 0,
  current_layer INTEGER DEFAULT 0,
  total_layers INTEGER DEFAULT 0,
  grams REAL,
  printer_id TEXT,
  reviewed_by TEXT,
  started_at INTEGER,
  eta_at INTEGER,
  completed_at INTEGER,
  fail_reason TEXT,
  failure_category TEXT,
  actual_grams REAL,
  pickup_code TEXT,
  pickup_location TEXT,
  picked_up_at INTEGER,
  picked_up_by TEXT,
  queue_order INTEGER DEFAULT 0,
  pause_reason TEXT,
  notes TEXT,
  dims TEXT,
  validated INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS print_events (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  ts INTEGER NOT NULL,
  progress REAL,
  layer INTEGER,
  status TEXT,
  message TEXT
);

-- Consumables: stock items and quantity movements.
CREATE TABLE IF NOT EXISTS consumables (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  unit TEXT DEFAULT 'pcs',
  qty REAL DEFAULT 0,
  min_qty REAL DEFAULT 0,
  reorder_qty REAL DEFAULT 0,
  supplier TEXT,
  storage_id TEXT,
  price_cents INTEGER DEFAULT 0,
  last_restocked INTEGER,
  notes TEXT,
  active INTEGER DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS consumable_moves (
  id TEXT PRIMARY KEY,
  consumable_id TEXT NOT NULL,
  ts INTEGER NOT NULL,
  delta REAL,
  reason TEXT,
  user_id TEXT,
  balance REAL
);

-- Operations: audit trail and inventory audit sessions.
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  user_id TEXT,
  action TEXT NOT NULL,
  entity_type TEXT,
  entity_id TEXT,
  details TEXT,
  ip TEXT
);

CREATE TABLE IF NOT EXISTS inventory_audits (
  id TEXT PRIMARY KEY,
  started_by TEXT,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  status TEXT DEFAULT 'running',
  expected_count INTEGER DEFAULT 0,
  found_count INTEGER DEFAULT 0,
  missing_count INTEGER DEFAULT 0,
  unexpected_count INTEGER DEFAULT 0,
  notes TEXT,
  storage_filter TEXT,
  start_note TEXT,
  signature_png TEXT,
  signed_at INTEGER,
  signed_by TEXT
);
CREATE TABLE IF NOT EXISTS audit_entries (
  id TEXT PRIMARY KEY,
  audit_id TEXT NOT NULL,
  item_id TEXT,
  code TEXT,
  found INTEGER DEFAULT 0,
  scanned_at INTEGER,
  expected_storage TEXT
);

-- Notifications: internal alerts for users and roles.
CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  role TEXT,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT,
  level TEXT DEFAULT 'info',
  link TEXT,
  read INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL,
  dedupe_key TEXT
);
CREATE TABLE IF NOT EXISTS notification_reads (
  notification_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  read_at INTEGER NOT NULL,
  PRIMARY KEY (notification_id, user_id)
);

-- Knowledge base: help articles.
CREATE TABLE IF NOT EXISTS knowledge_articles (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  category TEXT,
  body TEXT NOT NULL,
  video_url TEXT,
  tags TEXT,
  item_category TEXT,
  published INTEGER DEFAULT 1,
  author_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  views INTEGER DEFAULT 0
);

-- Events: event planning, tasks, equipment, schedule, crew, budget and logs.
CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT,
  room_id TEXT,
  organizer_id TEXT,
  starts_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL,
  rehearsal_at INTEGER,
  status TEXT DEFAULT 'planning',
  tech_requirements TEXT DEFAULT '[]',
  stage_plan TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS event_tasks (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL,
  title TEXT NOT NULL,
  assignee_id TEXT,
  due_at INTEGER,
  done INTEGER DEFAULT 0,
  category TEXT,
  sort INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS event_equipment (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  qty INTEGER DEFAULT 1,
  notes TEXT
);
CREATE TABLE IF NOT EXISTS event_schedule (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL,
  kind TEXT DEFAULT 'custom',
  label TEXT NOT NULL,
  starts_at INTEGER NOT NULL,
  ends_at INTEGER,
  notes TEXT,
  sort INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS event_materials (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL,
  area TEXT DEFAULT 'sonstiges',
  name TEXT NOT NULL,
  qty REAL DEFAULT 1,
  unit TEXT,
  item_id TEXT,
  notes TEXT,
  sort INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS event_crew (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL,
  user_id TEXT,
  name TEXT NOT NULL,
  role TEXT,
  qualification TEXT,
  phone TEXT,
  email TEXT,
  starts_at INTEGER,
  ends_at INTEGER,
  notes TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS event_budget (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL,
  kind TEXT DEFAULT 'expense',
  label TEXT NOT NULL,
  category TEXT,
  amount_cents INTEGER DEFAULT 0,
  incurred_at INTEGER,
  notes TEXT,
  created_by TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS event_logs (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL,
  kind TEXT DEFAULT 'note',
  title TEXT,
  body TEXT NOT NULL,
  photo TEXT,
  created_by TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS event_templates (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  event_type TEXT,
  description TEXT,
  tasks TEXT DEFAULT '[]',
  materials TEXT DEFAULT '[]',
  schedule TEXT DEFAULT '[]',
  budget_cents INTEGER DEFAULT 0,
  builtin INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL
);

-- Tasks: projects, boards, sprints, labels, tasks and time tracking.
CREATE TABLE IF NOT EXISTS task_projects (
  id TEXT PRIMARY KEY,
  key TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  color TEXT DEFAULT '#1f5c43',
  owner_id TEXT,
  visibility TEXT DEFAULT 'members',
  status TEXT DEFAULT 'active',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS task_members (
  project_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role TEXT DEFAULT 'member',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (project_id, user_id)
);

CREATE TABLE IF NOT EXISTS task_boards (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  name TEXT NOT NULL,
  is_default INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS task_columns (
  id TEXT PRIMARY KEY,
  board_id TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT DEFAULT 'backlog',
  color TEXT DEFAULT '#1f5c43',
  wip_limit INTEGER,
  sort INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS task_sprints (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  name TEXT NOT NULL,
  goal TEXT,
  starts_at INTEGER,
  ends_at INTEGER,
  status TEXT DEFAULT 'planned',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS task_labels (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  name TEXT NOT NULL,
  color TEXT DEFAULT '#1f5c43',
  created_at INTEGER NOT NULL,
  UNIQUE (project_id, name)
);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  project_id TEXT,
  board_id TEXT,
  column_id TEXT,
  sprint_id TEXT,
  parent_id TEXT,
  title TEXT NOT NULL,
  description TEXT,
  status TEXT DEFAULT 'backlog',
  priority TEXT DEFAULT 'normal',
  assignee_id TEXT,
  created_by TEXT,
  due_at INTEGER,
  start_at INTEGER,
  estimate_minutes INTEGER DEFAULT 0,
  spent_minutes INTEGER DEFAULT 0,
  category TEXT,
  tags TEXT DEFAULT '[]',
  event_id TEXT,
  source TEXT DEFAULT 'manual',
  source_id TEXT,
  recurrence TEXT DEFAULT 'none',
  recurrence_until INTEGER,
  recurrence_parent_id TEXT,
  sort INTEGER DEFAULT 0,
  completed_at INTEGER,
  archived INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS task_checklist (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  label TEXT NOT NULL,
  done INTEGER DEFAULT 0,
  sort INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS task_dependencies (
  task_id TEXT NOT NULL,
  depends_on_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (task_id, depends_on_id)
);

CREATE TABLE IF NOT EXISTS task_label_links (
  task_id TEXT NOT NULL,
  label_id TEXT NOT NULL,
  PRIMARY KEY (task_id, label_id)
);

CREATE TABLE IF NOT EXISTS task_time_entries (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  minutes INTEGER,
  note TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS task_activity (
  id TEXT PRIMARY KEY,
  project_id TEXT,
  task_id TEXT,
  user_id TEXT,
  action TEXT NOT NULL,
  details TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS task_templates (
  id TEXT PRIMARY KEY,
  project_id TEXT,
  name TEXT NOT NULL,
  description TEXT,
  tasks TEXT DEFAULT '[]',
  created_at INTEGER NOT NULL
);

-- Saved views: personal filter presets.
CREATE TABLE IF NOT EXISTS saved_views (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  scope TEXT NOT NULL,
  name TEXT NOT NULL,
  query TEXT DEFAULT '',
  created_at INTEGER NOT NULL,
  UNIQUE (user_id, scope, name)
);

-- Ticket templates.
CREATE TABLE IF NOT EXISTS ticket_templates (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT DEFAULT 'request',
  category_key TEXT,
  title TEXT,
  description TEXT,
  reply_body TEXT,
  sort INTEGER DEFAULT 100,
  builtin INTEGER DEFAULT 0,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Inventory item history.
CREATE TABLE IF NOT EXISTS item_events (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT,
  photos TEXT DEFAULT '[]',
  ref_type TEXT,
  ref_id TEXT,
  user_id TEXT,
  created_at INTEGER NOT NULL
);

-- Import history with undo data.
CREATE TABLE IF NOT EXISTS import_batches (
  id TEXT PRIMARY KEY,
  entity TEXT NOT NULL,
  filename TEXT,
  user_id TEXT,
  status TEXT DEFAULT 'done',
  summary TEXT,
  created_at INTEGER NOT NULL,
  undone_at INTEGER,
  undone_by TEXT
);
CREATE TABLE IF NOT EXISTS import_batch_rows (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL,
  table_name TEXT NOT NULL,
  item_id TEXT NOT NULL,
  action TEXT NOT NULL,
  previous TEXT
);

-- Filament stock movements.
CREATE TABLE IF NOT EXISTS filament_transactions (
  id TEXT PRIMARY KEY,
  filament_id TEXT NOT NULL,
  job_id TEXT,
  grams REAL NOT NULL,
  kind TEXT NOT NULL,
  user_id TEXT,
  note TEXT,
  created_at INTEGER NOT NULL
);

-- External notification delivery queue.
CREATE TABLE IF NOT EXISTS external_notifications (
  id TEXT PRIMARY KEY,
  notification_id TEXT,
  channel TEXT NOT NULL,
  target TEXT,
  payload TEXT NOT NULL,
  status TEXT DEFAULT 'pending',
  attempts INTEGER DEFAULT 0,
  error TEXT,
  created_at INTEGER NOT NULL,
  sent_at INTEGER
);

-- Permission presets and personal calendar feed tokens.
CREATE TABLE IF NOT EXISTS permission_presets (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  description TEXT,
  permissions TEXT NOT NULL,
  builtin INTEGER DEFAULT 0,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Multiple permission groups per user; users.permission_preset_id mirrors the first group.
CREATE TABLE IF NOT EXISTS user_permission_presets (
  user_id TEXT NOT NULL,
  preset_id TEXT NOT NULL,
  assigned_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, preset_id)
);

CREATE TABLE IF NOT EXISTS calendar_tokens (
  user_id TEXT PRIMARY KEY,
  token TEXT UNIQUE NOT NULL,
  created_at INTEGER NOT NULL
);

-- System counters and login history.
CREATE TABLE IF NOT EXISTS counters (key TEXT PRIMARY KEY, value INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS logins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  user_id TEXT,
  username TEXT,
  ok INTEGER,
  method TEXT,
  ip TEXT,
  reason TEXT
);
`;

/** Base indexes are applied after migrations so all referenced columns exist. */
export const SCHEMA_INDEXES = `
CREATE INDEX IF NOT EXISTS idx_two_factor_challenges_user ON two_factor_challenges(user_id);
CREATE INDEX IF NOT EXISTS idx_user_recovery_codes_user ON user_recovery_codes(user_id);
CREATE INDEX IF NOT EXISTS idx_vault_entries_category ON vault_entries(category);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_items_status ON items(status);
CREATE INDEX IF NOT EXISTS idx_items_category ON items(category);
CREATE INDEX IF NOT EXISTS idx_items_barcode ON items(barcode);
CREATE INDEX IF NOT EXISTS idx_items_nfc ON items(nfc_uid);
CREATE INDEX IF NOT EXISTS idx_items_storage ON items(storage_id);
CREATE INDEX IF NOT EXISTS idx_items_inv ON items(inv_no);
CREATE INDEX IF NOT EXISTS idx_net_samples_room ON network_samples(room_id, ts);
CREATE INDEX IF NOT EXISTS idx_loans_status ON loans(status);
CREATE INDEX IF NOT EXISTS idx_loans_teacher ON loans(teacher_id);
CREATE INDEX IF NOT EXISTS idx_loans_due ON loans(due_at);
CREATE INDEX IF NOT EXISTS idx_loans_start ON loans(starts_at);
CREATE INDEX IF NOT EXISTS idx_loans_series ON loans(series_id);
CREATE INDEX IF NOT EXISTS idx_loan_items_loan ON loan_items(loan_id);
CREATE INDEX IF NOT EXISTS idx_loan_items_item ON loan_items(item_id);
CREATE INDEX IF NOT EXISTS idx_loan_series_teacher ON loan_series(teacher_id);
CREATE INDEX IF NOT EXISTS idx_maintenance_tasks_due ON maintenance_tasks(active, due_at);
CREATE INDEX IF NOT EXISTS idx_maintenance_evidence_task ON maintenance_evidence(task_id, completed_at);
CREATE INDEX IF NOT EXISTS idx_tickets_status ON tickets(status);
CREATE INDEX IF NOT EXISTS idx_tickets_room ON tickets(room_id);
CREATE INDEX IF NOT EXISTS idx_tickets_created ON tickets(created_at);
CREATE INDEX IF NOT EXISTS idx_comments_entity ON comments(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_attachments_entity ON attachments(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_repairs_item ON repairs(item_id);
CREATE INDEX IF NOT EXISTS idx_prints_status ON print_jobs(status);
CREATE INDEX IF NOT EXISTS idx_print_events_job ON print_events(job_id, ts);
CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit_log(ts);
CREATE INDEX IF NOT EXISTS idx_audit_entries ON audit_entries(audit_id);
CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(user_id, read);
CREATE INDEX IF NOT EXISTS idx_notification_reads_user ON notification_reads(user_id, notification_id);
CREATE INDEX IF NOT EXISTS idx_notif_dedupe ON notifications(dedupe_key);
CREATE INDEX IF NOT EXISTS idx_event_tasks ON event_tasks(event_id);
CREATE INDEX IF NOT EXISTS idx_event_schedule ON event_schedule(event_id, starts_at);
CREATE INDEX IF NOT EXISTS idx_event_materials ON event_materials(event_id, area);
CREATE INDEX IF NOT EXISTS idx_event_crew ON event_crew(event_id, starts_at);
CREATE INDEX IF NOT EXISTS idx_event_budget ON event_budget(event_id);
CREATE INDEX IF NOT EXISTS idx_event_logs ON event_logs(event_id, created_at);
CREATE INDEX IF NOT EXISTS idx_task_projects_status ON task_projects(status);
CREATE INDEX IF NOT EXISTS idx_task_members_user ON task_members(user_id);
CREATE INDEX IF NOT EXISTS idx_task_boards_project ON task_boards(project_id);
CREATE INDEX IF NOT EXISTS idx_task_columns_board ON task_columns(board_id, sort);
CREATE INDEX IF NOT EXISTS idx_task_sprints_project ON task_sprints(project_id, starts_at);
CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(project_id);
CREATE INDEX IF NOT EXISTS idx_tasks_board ON tasks(board_id);
CREATE INDEX IF NOT EXISTS idx_tasks_column ON tasks(column_id);
CREATE INDEX IF NOT EXISTS idx_tasks_sprint ON tasks(sprint_id);
CREATE INDEX IF NOT EXISTS idx_tasks_assignee ON tasks(assignee_id);
CREATE INDEX IF NOT EXISTS idx_tasks_due ON tasks(due_at);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
CREATE INDEX IF NOT EXISTS idx_tasks_event ON tasks(event_id);
CREATE INDEX IF NOT EXISTS idx_task_checklist_task ON task_checklist(task_id, sort);
CREATE INDEX IF NOT EXISTS idx_task_dependencies_dep ON task_dependencies(depends_on_id);
CREATE INDEX IF NOT EXISTS idx_task_label_links_label ON task_label_links(label_id);
CREATE INDEX IF NOT EXISTS idx_task_time_task ON task_time_entries(task_id, started_at);
CREATE INDEX IF NOT EXISTS idx_task_activity_task ON task_activity(task_id, created_at);
CREATE INDEX IF NOT EXISTS idx_task_activity_project ON task_activity(project_id, created_at);
CREATE INDEX IF NOT EXISTS idx_saved_views_user ON saved_views(user_id, scope);
CREATE INDEX IF NOT EXISTS idx_item_events_item ON item_events(item_id, created_at);
CREATE INDEX IF NOT EXISTS idx_import_batch_rows_batch ON import_batch_rows(batch_id);
CREATE INDEX IF NOT EXISTS idx_filament_tx_filament ON filament_transactions(filament_id, created_at);
CREATE INDEX IF NOT EXISTS idx_filament_tx_job ON filament_transactions(job_id);
CREATE INDEX IF NOT EXISTS idx_external_notifications_status ON external_notifications(status, created_at);
CREATE INDEX IF NOT EXISTS idx_user_permission_presets_preset ON user_permission_presets(preset_id);
CREATE INDEX IF NOT EXISTS idx_logins_ts ON logins(ts);
`;

