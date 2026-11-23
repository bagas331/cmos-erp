-- ==============================================================================
-- CMOS ERP - Turso (libSQL / SQLite) Complete Database Schema
-- Matches 100% of Supabase + Extended CMOMS columns
-- ==============================================================================

CREATE TABLE IF NOT EXISTS roles (
  id INTEGER PRIMARY KEY,
  name TEXT UNIQUE NOT NULL,
  label TEXT,
  description TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  full_name TEXT NOT NULL,
  avatar_initials TEXT,
  role_id INTEGER NOT NULL,
  role_name TEXT NOT NULL,
  daily_capacity_points INTEGER DEFAULT 10,
  is_active INTEGER DEFAULT 1,
  is_registered INTEGER DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS clients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT UNIQUE NOT NULL,
  client_type TEXT NOT NULL DEFAULT 'EXTERNAL',
  industry TEXT,
  is_active INTEGER DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS content_types (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT UNIQUE NOT NULL,
  category TEXT,
  base_points INTEGER DEFAULT 2,
  default_difficulty TEXT DEFAULT 'MEDIUM',
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS holidays (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  holiday_date TEXT UNIQUE,
  date TEXT,
  description TEXT NOT NULL,
  is_cuti_bersama INTEGER DEFAULT 0,
  is_official INTEGER DEFAULT 1,
  year INTEGER
);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  task_code TEXT UNIQUE NOT NULL,
  client_id INTEGER NOT NULL,
  campaign_name TEXT NOT NULL,
  content_type_id INTEGER NOT NULL,
  task_source TEXT NOT NULL DEFAULT 'ORCA',
  platform TEXT NOT NULL DEFAULT 'TIKTOK',
  req_qty INTEGER NOT NULL DEFAULT 1,
  output_qty INTEGER NOT NULL DEFAULT 0,
  req_date TEXT NOT NULL,
  due_date TEXT,
  submission_date TEXT,
  sla_working_days INTEGER,
  operational_excellence TEXT,
  requires_strategic_concept INTEGER DEFAULT 0,
  strat_pic_id TEXT,
  strat_pic_ids TEXT DEFAULT '[]',
  status_strat TEXT NOT NULL DEFAULT 'NOT_REQUIRED',
  strat_revision_count INTEGER DEFAULT 0,
  strat_concept_name TEXT,
  strat_concept_link TEXT,
  strat_submitted_at TEXT,
  design_pic_id TEXT,
  assigned_at TEXT,
  design_difficulty TEXT,
  design_revision_count INTEGER DEFAULT 0,
  status_design TEXT NOT NULL DEFAULT 'DESIGN_UNASSIGNED',
  motion_readiness TEXT DEFAULT 'NOT_APPLICABLE',
  final_asset_name TEXT,
  final_asset_link TEXT,
  operator_id TEXT,
  operator_status TEXT DEFAULT 'READY',
  used_at TEXT,
  used_by TEXT,
  usage_notes TEXT,
  approved_at TEXT,
  submitted_at TEXT,
  priority TEXT DEFAULT 'MEDIUM',
  pipeline_type TEXT,
  is_mockup INTEGER,
  notes TEXT DEFAULT '',
  attachments TEXT DEFAULT '[]',
  is_archived INTEGER DEFAULT 0,
  archived_at TEXT,
  archived_by TEXT,
  archive_period TEXT,
  archive_reason TEXT,
  restored_at TEXT,
  restored_by TEXT,
  spawned_design_task_id TEXT,
  source_strategic_task_id TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS motion_tasks (
  id TEXT PRIMARY KEY,
  task_id TEXT,
  client_id INTEGER,
  platform TEXT,
  motion_type TEXT,
  campaign_type TEXT,
  production_date TEXT,
  period_start TEXT,
  period_end TEXT,
  studio TEXT,
  operator_id TEXT,
  operator_status TEXT DEFAULT 'READY',
  used_at TEXT,
  used_by TEXT,
  usage_notes TEXT,
  motion_pic_id TEXT,
  assigned_at TEXT,
  motion_difficulty TEXT DEFAULT 'LVL_2_MEDIUM',
  motion_revision_count INTEGER DEFAULT 0,
  status_motion TEXT NOT NULL DEFAULT 'QUEUED',
  apply_date TEXT,
  due_date TEXT,
  submission_date TEXT,
  link_motion TEXT,
  final_video_link TEXT,
  approved_at TEXT,
  notes TEXT DEFAULT '',
  attachments TEXT DEFAULT '[]',
  is_archived INTEGER DEFAULT 0,
  archived_at TEXT,
  archived_by TEXT,
  archive_period TEXT,
  archive_reason TEXT,
  restored_at TEXT,
  restored_by TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS task_revisions (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  stage TEXT NOT NULL,
  revision_number INTEGER DEFAULT 1,
  requested_by TEXT NOT NULL,
  reason_category TEXT,
  revision_notes TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  status TEXT DEFAULT 'PENDING',
  asset_link TEXT,
  asset_name TEXT,
  submitted_by TEXT,
  submitted_at TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS task_comments (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  user_name TEXT,
  user_avatar TEXT,
  user_role TEXT,
  content TEXT NOT NULL DEFAULT '',
  message TEXT,
  mentions TEXT DEFAULT '[]',
  attachment_url TEXT,
  attachment_type TEXT,
  attachment_name TEXT,
  file_url TEXT,
  file_type TEXT,
  file_name TEXT,
  file_size INTEGER,
  is_edited INTEGER DEFAULT 0,
  edited_at TEXT,
  is_deleted INTEGER DEFAULT 0,
  deleted_at TEXT,
  deleted_by TEXT,
  read_by TEXT DEFAULT '[]',
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS comments (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  user_name TEXT,
  content TEXT NOT NULL DEFAULT '',
  mentions TEXT DEFAULT '[]',
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  recipient_user_id TEXT,
  actor_user_id TEXT,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  type TEXT DEFAULT 'info',
  notification_type TEXT,
  old_status TEXT,
  new_status TEXT,
  metadata TEXT,
  link TEXT,
  task_id TEXT,
  request_id TEXT,
  sender_id TEXT,
  sender_name TEXT,
  read INTEGER DEFAULT 0,
  is_read INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  task_id TEXT,
  entity_name TEXT,
  entity_id TEXT,
  action TEXT NOT NULL,
  performed_by TEXT NOT NULL,
  performer_name TEXT,
  performed_by_name TEXT,
  before_state TEXT,
  after_state TEXT,
  details TEXT,
  timestamp TEXT DEFAULT (datetime('now')),
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS weekly_issues (
  id TEXT PRIMARY KEY,
  year INTEGER NOT NULL,
  month INTEGER NOT NULL,
  week TEXT NOT NULL,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'MEDIUM',
  status TEXT NOT NULL DEFAULT 'OPEN',
  description TEXT NOT NULL,
  affected_pipeline TEXT NOT NULL DEFAULT 'ALL',
  related_task_code TEXT,
  reported_by TEXT,
  reported_by_name TEXT,
  resolution_notes TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS google_sheets_sync_outbox (
  id TEXT PRIMARY KEY,
  idempotency_key TEXT UNIQUE NOT NULL,
  event_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  task_code TEXT NOT NULL,
  target_tab TEXT NOT NULL,
  payload TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'PENDING',
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  last_attempt_at TEXT,
  synced_at TEXT,
  error_message TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS ai_chat_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  title TEXT NOT NULL,
  messages_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Performance Indexes
CREATE INDEX IF NOT EXISTS idx_tasks_code ON tasks (task_code);
CREATE INDEX IF NOT EXISTS idx_tasks_client ON tasks (client_id);
CREATE INDEX IF NOT EXISTS idx_tasks_status_design ON tasks (status_design);
CREATE INDEX IF NOT EXISTS idx_motion_task_id ON motion_tasks (task_id);
CREATE INDEX IF NOT EXISTS idx_motion_status ON motion_tasks (status_motion);
CREATE INDEX IF NOT EXISTS idx_task_revisions_task_created ON task_revisions (task_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_task_comments_task_created ON task_comments (task_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_user_created ON notifications (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_ts ON audit_logs (timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_weekly_issues_ym ON weekly_issues (year, month);
CREATE INDEX IF NOT EXISTS idx_sync_outbox_status ON google_sheets_sync_outbox (status, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_ai_chat_user_updated ON ai_chat_sessions (user_id, updated_at DESC);
