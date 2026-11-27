// ============================================================
// CMOS - Turso (libSQL HTTP /v2/pipeline) Client & Query Builder
// Server-only module: provides a Supabase-compatible query API
// backed by parameterized SQLite queries over Turso HTTPS.
// ============================================================

import crypto from 'crypto';

export const ALLOWED_DB_TABLES = new Set([
  'roles',
  'users',
  'clients',
  'content_types',
  'holidays',
  'tasks',
  'motion_tasks',
  'task_revisions',
  'task_comments',
  'comments',
  'notifications',
  'audit_logs',
  'weekly_issues',
  'google_sheets_sync_outbox',
]);

const TEXT_UUID_PK_TABLES = new Set([
  'users',
  'tasks',
  'motion_tasks',
  'task_revisions',
  'task_comments',
  'comments',
  'notifications',
  'audit_logs',
  'weekly_issues',
  'google_sheets_sync_outbox',
]);

const JSON_COLUMNS: Record<string, Set<string>> = {
  tasks: new Set(['strat_pic_ids', 'attachments']),
  motion_tasks: new Set(['attachments']),
  task_comments: new Set(['mentions', 'read_by']),
  comments: new Set(['mentions']),
  notifications: new Set(['metadata']),
  audit_logs: new Set(['before_state', 'after_state']),
  google_sheets_sync_outbox: new Set(['payload']),
};

const BOOLEAN_COLUMNS: Record<string, Set<string>> = {
  users: new Set(['is_active', 'is_registered']),
  clients: new Set(['is_active']),
  holidays: new Set(['is_cuti_bersama', 'is_official']),
  tasks: new Set(['requires_strategic_concept', 'is_mockup', 'is_archived']),
  motion_tasks: new Set(['is_archived']),
  task_comments: new Set(['is_edited', 'is_deleted']),
  notifications: new Set(['read', 'is_read']),
};

const NUMBER_COLUMNS: Record<string, Set<string>> = {
  roles: new Set(['id']),
  users: new Set(['role_id', 'daily_capacity_points']),
  clients: new Set(['id']),
  content_types: new Set(['id', 'base_points']),
  holidays: new Set(['id', 'year']),
  tasks: new Set([
    'client_id',
    'content_type_id',
    'req_qty',
    'output_qty',
    'sla_working_days',
    'strat_revision_count',
    'design_revision_count',
  ]),
  motion_tasks: new Set(['client_id', 'motion_revision_count']),
  task_revisions: new Set(['revision_number']),
  task_comments: new Set(['file_size']),
  weekly_issues: new Set(['year', 'month']),
  google_sheets_sync_outbox: new Set(['attempts', 'max_attempts']),
};

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS roles (
    id INTEGER PRIMARY KEY,
    name TEXT UNIQUE NOT NULL,
    label TEXT,
    description TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS users (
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
  )`,
  `CREATE TABLE IF NOT EXISTS clients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT UNIQUE NOT NULL,
    client_type TEXT NOT NULL DEFAULT 'EXTERNAL',
    industry TEXT,
    is_active INTEGER DEFAULT 1,
    created_at TEXT DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS content_types (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT UNIQUE NOT NULL,
    category TEXT,
    base_points INTEGER DEFAULT 2,
    default_difficulty TEXT DEFAULT 'MEDIUM',
    created_at TEXT DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS holidays (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    holiday_date TEXT UNIQUE,
    date TEXT,
    description TEXT NOT NULL,
    is_cuti_bersama INTEGER DEFAULT 0,
    is_official INTEGER DEFAULT 1,
    year INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS tasks (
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
  )`,
  `CREATE TABLE IF NOT EXISTS motion_tasks (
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
  )`,
  `CREATE TABLE IF NOT EXISTS task_revisions (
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
  )`,
  `CREATE TABLE IF NOT EXISTS task_comments (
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
  )`,
  `CREATE TABLE IF NOT EXISTS comments (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    user_name TEXT,
    content TEXT NOT NULL DEFAULT '',
    mentions TEXT DEFAULT '[]',
    created_at TEXT DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS notifications (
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
  )`,
  `CREATE TABLE IF NOT EXISTS audit_logs (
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
  )`,
  `CREATE TABLE IF NOT EXISTS weekly_issues (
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
  )`,
  `CREATE TABLE IF NOT EXISTS google_sheets_sync_outbox (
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
  )`,
  `CREATE INDEX IF NOT EXISTS idx_tasks_code ON tasks (task_code)`,
  `CREATE INDEX IF NOT EXISTS idx_tasks_client ON tasks (client_id)`,
  `CREATE INDEX IF NOT EXISTS idx_tasks_status_design ON tasks (status_design)`,
  `CREATE INDEX IF NOT EXISTS idx_motion_task_id ON motion_tasks (task_id)`,
  `CREATE INDEX IF NOT EXISTS idx_task_revisions_task_created ON task_revisions (task_id, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_task_comments_task_created ON task_comments (task_id, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_notifications_user_created ON notifications (user_id, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_audit_logs_ts ON audit_logs (timestamp DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_weekly_issues_ym ON weekly_issues (year, month)`,
];

let schemaInitPromise: Promise<boolean> | null = null;

export function getTursoConfig(): { httpUrl: string; token: string } | null {
  if (typeof process === 'undefined' || !process.env) return null;
  const rawUrl = (process.env.TURSO_DATABASE_URL || '').trim();
  const token = (process.env.TURSO_AUTH_TOKEN || '').trim();

  if (!rawUrl || !token) return null;
  if (
    rawUrl.includes('-xxx.') ||
    rawUrl.includes('your_') ||
    token.includes('your_') ||
    token.length < 16
  ) {
    return null;
  }

  const httpUrl = rawUrl.replace(/^libsql:\/\//i, 'https://').replace(/\/+$/, '');
  if (!httpUrl.startsWith('https://') && !httpUrl.startsWith('http://')) {
    return null;
  }
  return { httpUrl, token };
}

export function isTursoConfigured(): boolean {
  return Boolean(getTursoConfig());
}

type TursoArg =
  | { type: 'null' }
  | { type: 'integer'; value: string }
  | { type: 'float'; value: number }
  | { type: 'text'; value: string };

function toTursoArg(val: unknown): TursoArg {
  if (val === null || val === undefined) return { type: 'null' };
  if (typeof val === 'boolean') return { type: 'integer', value: val ? '1' : '0' };
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { type: 'null' };
    return Number.isInteger(val)
      ? { type: 'integer', value: String(val) }
      : { type: 'float', value: val };
  }
  if (typeof val === 'object') {
    return { type: 'text', value: JSON.stringify(val) };
  }
  return { type: 'text', value: String(val) };
}

function validateIdentifier(ident: string): string {
  const clean = ident.trim();
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(clean)) {
    throw new Error(`Invalid SQL identifier: ${ident}`);
  }
  return clean;
}

function serializeValueForTable(table: string, col: string, val: unknown): unknown {
  if (val === undefined) return null;
  if (val === null) return null;
  if (JSON_COLUMNS[table]?.has(col)) {
    return typeof val === 'string' ? val : JSON.stringify(val);
  }
  if (BOOLEAN_COLUMNS[table]?.has(col)) {
    if (typeof val === 'boolean') return val ? 1 : 0;
    if (typeof val === 'number') return val ? 1 : 0;
    if (typeof val === 'string') return val === 'true' || val === '1' ? 1 : 0;
  }
  return val;
}

export function deserializeRowForTable(table: string, rawRow: Record<string, string | null>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const jsonCols = JSON_COLUMNS[table];
  const boolCols = BOOLEAN_COLUMNS[table];
  const numCols = NUMBER_COLUMNS[table];

  for (const [col, val] of Object.entries(rawRow)) {
    if (val === null || val === undefined) {
      out[col] = jsonCols?.has(col) ? (col === 'payload' ? {} : []) : null;
      continue;
    }

    if (jsonCols?.has(col)) {
      try {
        out[col] = JSON.parse(val);
      } catch {
        out[col] = col === 'payload' ? {} : [];
      }
      continue;
    }

    if (boolCols?.has(col)) {
      out[col] = val === '1' || val.toLowerCase() === 'true';
      continue;
    }

    if (numCols?.has(col)) {
      const n = Number(val);
      out[col] = Number.isNaN(n) ? val : n;
      continue;
    }

    out[col] = val;
  }
  return out;
}

export interface TursoRawStatement {
  sql: string;
  args?: unknown[];
}

interface TursoPipelineStepResult {
  cols: string[];
  rows: Record<string, string | null>[];
  affectedRowCount: number;
  lastInsertRowid: string | null;
}

export async function executeTursoStatements(
  statements: TursoRawStatement[]
): Promise<{ results: TursoPipelineStepResult[]; error: { message: string; code?: string } | null }> {
  const cfg = getTursoConfig();
  if (!cfg) {
    return { results: [], error: { message: 'Turso database is not configured' } };
  }

  try {
    const res = await fetch(`${cfg.httpUrl}/v2/pipeline`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        requests: [
          ...statements.map((s) => ({
            type: 'execute',
            stmt: {
              sql: s.sql,
              args: (s.args || []).map(toTursoArg),
            },
          })),
          { type: 'close' },
        ],
      }),
      signal: AbortSignal.timeout(12000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return {
        results: [],
        error: { message: `Turso HTTP ${res.status}: ${errText.slice(0, 200)}` },
      };
    }

    const json = (await res.json().catch(() => null)) as {
      results?: Array<{
        type?: string;
        error?: { message?: string; code?: string };
        response?: {
          result?: {
            cols?: Array<{ name: string }>;
            rows?: Array<Array<{ type: string; value?: string | null }>>;
            affected_row_count?: number;
            last_insert_rowid?: string | null;
          };
        };
      }>;
    } | null;

    if (!json?.results) {
      return { results: [], error: { message: 'Empty response from Turso pipeline' } };
    }

    const firstError = json.results.find((r) => r.type === 'error');
    if (firstError?.error) {
      const msg = firstError.error.message || 'Turso SQL error';
      const isUnique = /UNIQUE constraint failed/i.test(msg);
      return {
        results: [],
        error: {
          message: msg,
          code: isUnique ? '23505' : firstError.error.code,
        },
      };
    }

    const parsed: TursoPipelineStepResult[] = json.results
      .filter((r) => r.type === 'ok' && r.response?.result)
      .map((r) => {
        const result = r.response!.result!;
        const cols = (result.cols || []).map((c) => c.name);
        const rows = (result.rows || []).map((cells) => {
          const obj: Record<string, string | null> = {};
          cols.forEach((col, idx) => {
            const cell = cells[idx];
            obj[col] = cell && cell.type !== 'null' ? String(cell.value ?? '') : null;
          });
          return obj;
        });
        return {
          cols,
          rows,
          affectedRowCount: result.affected_row_count ?? 0,
          lastInsertRowid: result.last_insert_rowid ?? null,
        };
      });

    return { results: parsed, error: null };
  } catch (err: unknown) {
    return {
      results: [],
      error: { message: err instanceof Error ? err.message : 'Turso connection error' },
    };
  }
}

export async function ensureTursoSchema(): Promise<boolean> {
  if (!isTursoConfigured()) return false;
  if (!schemaInitPromise) {
    schemaInitPromise = executeTursoStatements(
      SCHEMA_STATEMENTS.map((sql) => ({ sql }))
    )
      .then(({ error }) => {
        if (error) {
          console.error('[Turso] Schema initialization error:', error.message);
          schemaInitPromise = null;
          return false;
        }
        return true;
      })
      .catch(() => {
        schemaInitPromise = null;
        return false;
      });
  }
  return schemaInitPromise;
}

/** Hrana conditional batch: commit only if every statement succeeds. */
export async function executeTursoTransaction(statements: TursoRawStatement[]): Promise<TursoPipelineStepResult[]> {
  const cfg = getTursoConfig();
  if (!cfg || !await ensureTursoSchema()) throw new Error('Database belum tersedia.');
  const steps = [
    { stmt: { sql: 'BEGIN IMMEDIATE', args: [] as unknown[] }, condition: undefined as unknown },
    ...statements.map((statement, index) => ({
      stmt: { sql: statement.sql, args: (statement.args || []).map(toTursoArg) },
      condition: { type: 'ok', step: index },
    })),
  ];
  const commitIndex = steps.length;
  steps.push({ stmt: { sql: 'COMMIT', args: [] }, condition: { type: 'ok', step: commitIndex - 1 } });
  steps.push({ stmt: { sql: 'ROLLBACK', args: [] }, condition: { type: 'and', conds: [
    { type: 'ok', step: 0 }, { type: 'not', cond: { type: 'ok', step: commitIndex } },
  ] } });
  const response = await fetch(`${cfg.httpUrl}/v2/pipeline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ requests: [{ type: 'batch', batch: { steps } }, { type: 'close' }] }),
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error('Transaksi database gagal. Silakan coba lagi.');
  type StatementResult = { cols: { name: string }[]; rows: { type: string; value?: string }[][]; affected_row_count: number; last_insert_rowid?: string };
  const json = await response.json() as { results?: { type: string; response?: { result?: { step_results: (StatementResult | null)[]; step_errors: ({ message: string } | null)[] } } }[] };
  const result = json.results?.[0]?.response?.result;
  if (!result || result.step_errors.some(Boolean) || !result.step_results[commitIndex]) {
    throw new Error('Transaksi database gagal atau belum dapat dikonfirmasi. Silakan muat ulang.');
  }
  return result.step_results.slice(1, commitIndex).map(step => {
    if (!step) throw new Error('Hasil transaksi tidak lengkap.');
    const cols = step.cols.map(column => column.name);
    return {
      cols,
      rows: step.rows.map(cells => Object.fromEntries(cols.map((col, index) => [col, cells[index]?.type === 'null' ? null : String(cells[index]?.value ?? '')]))),
      affectedRowCount: step.affected_row_count,
      lastInsertRowid: step.last_insert_rowid || null,
    };
  });
}

// ============================================================
// STRUCTURED QUERY AST (Used both directly on Server & via /api/db)
// ============================================================

export type QueryOperation = 'select' | 'insert' | 'update' | 'upsert' | 'delete';

export type FilterOp =
  | { type: 'eq'; column: string; value: unknown }
  | { type: 'neq'; column: string; value: unknown }
  | { type: 'in'; column: string; values: unknown[] }
  | { type: 'ilike'; column: string; pattern: string }
  | { type: 'like'; column: string; pattern: string }
  | { type: 'or'; expr: string };

export interface OrderSpec {
  column: string;
  ascending: boolean;
}

export interface DbQueryPayload {
  table: string;
  op: QueryOperation;
  columns?: string;
  selectOptions?: { count?: 'exact'; head?: boolean };
  values?: Record<string, unknown> | Record<string, unknown>[];
  upsertOptions?: { onConflict?: string };
  filters?: FilterOp[];
  orders?: OrderSpec[];
  limitCount?: number | null;
  returning?: boolean;
  singleMode?: 'none' | 'single' | 'maybeSingle';
}

export interface DbQueryResponse<T = unknown> {
  data: T | null;
  error: { message: string; code?: string; details?: string } | null;
  count?: number | null;
}

function parseOrExpression(table: string, expr: string): { clause: string; args: unknown[] } {
  // Supports expressions like: "id.eq.123,task_code.eq.REQ-2026-0001"
  const parts = expr.split(',').map((p) => p.trim()).filter(Boolean);
  const subClauses: string[] = [];
  const args: unknown[] = [];

  for (const part of parts) {
    const firstDot = part.indexOf('.');
    const secondDot = firstDot >= 0 ? part.indexOf('.', firstDot + 1) : -1;
    if (firstDot <= 0 || secondDot <= firstDot) continue;

    const col = validateIdentifier(part.slice(0, firstDot));
    const operator = part.slice(firstDot + 1, secondDot).toLowerCase();
    const rawVal = part.slice(secondDot + 1);

    if (operator === 'eq') {
      subClauses.push(`"${col}" = ?`);
      args.push(serializeValueForTable(table, col, rawVal));
    } else if (operator === 'neq') {
      subClauses.push(`"${col}" != ?`);
      args.push(serializeValueForTable(table, col, rawVal));
    } else if (operator === 'ilike') {
      subClauses.push(`LOWER("${col}") LIKE LOWER(?)`);
      args.push(rawVal);
    } else if (operator === 'like') {
      subClauses.push(`"${col}" LIKE ?`);
      args.push(rawVal);
    } else if (operator === 'is' && rawVal.toLowerCase() === 'null') {
      subClauses.push(`"${col}" IS NULL`);
    }
  }

  if (subClauses.length === 0) {
    return { clause: '1 = 1', args: [] };
  }
  return { clause: `(${subClauses.join(' OR ')})`, args };
}

function buildWhereClause(table: string, filters: FilterOp[] = []): { sql: string; args: unknown[] } {
  if (!filters || filters.length === 0) return { sql: '', args: [] };
  const clauses: string[] = [];
  const args: unknown[] = [];

  for (const f of filters) {
    if (f.type === 'eq') {
      const col = validateIdentifier(f.column);
      if (f.value === null) {
        clauses.push(`"${col}" IS NULL`);
      } else {
        clauses.push(`"${col}" = ?`);
        args.push(serializeValueForTable(table, col, f.value));
      }
    } else if (f.type === 'neq') {
      const col = validateIdentifier(f.column);
      if (f.value === null) {
        clauses.push(`"${col}" IS NOT NULL`);
      } else {
        clauses.push(`COALESCE("${col}", '') != ?`);
        args.push(serializeValueForTable(table, col, f.value));
      }
    } else if (f.type === 'in') {
      const col = validateIdentifier(f.column);
      if (!f.values || f.values.length === 0) {
        clauses.push('1 = 0');
      } else {
        const placeholders = f.values.map(() => '?').join(', ');
        clauses.push(`"${col}" IN (${placeholders})`);
        for (const v of f.values) {
          args.push(serializeValueForTable(table, col, v));
        }
      }
    } else if (f.type === 'ilike') {
      const col = validateIdentifier(f.column);
      clauses.push(`LOWER("${col}") LIKE LOWER(?)`);
      args.push(f.pattern);
    } else if (f.type === 'like') {
      const col = validateIdentifier(f.column);
      clauses.push(`"${col}" LIKE ?`);
      args.push(f.pattern);
    } else if (f.type === 'or') {
      const parsed = parseOrExpression(table, f.expr);
      clauses.push(parsed.clause);
      args.push(...parsed.args);
    }
  }

  return clauses.length > 0 ? { sql: ` WHERE ${clauses.join(' AND ')}`, args } : { sql: '', args: [] };
}

function buildSelectList(columns?: string): string {
  if (!columns || columns.trim() === '*') return '*';
  const parts = columns
    .split(',')
    .map((c) => c.trim())
    .filter(Boolean);
  if (parts.length === 0) return '*';
  return parts.map((c) => `"${validateIdentifier(c)}"`).join(', ');
}

export async function executeTursoQuery(payload: DbQueryPayload): Promise<DbQueryResponse> {
  if (!ALLOWED_DB_TABLES.has(payload.table)) {
    return { data: null, error: { message: `Table '${payload.table}' is not allowed` } };
  }

  const ready = await ensureTursoSchema();
  if (!ready) {
    return { data: null, error: { message: 'Gagal menginisialisasi koneksi/skema Turso' } };
  }

  const table = payload.table;
  const returningList = buildSelectList(payload.columns);

  if (payload.op === 'select') {
    const isCountHead =
      payload.selectOptions?.count === 'exact' && payload.selectOptions?.head === true;
    const where = buildWhereClause(table, payload.filters);

    if (isCountHead) {
      const { results, error } = await executeTursoStatements([
        { sql: `SELECT COUNT(*) AS total_count FROM "${table}"${where.sql}`, args: where.args },
      ]);
      if (error) return { data: null, error, count: 0 };
      const cnt = Number(results[0]?.rows?.[0]?.total_count || 0);
      return { data: null, error: null, count: cnt };
    }

    let sql = `SELECT ${returningList} FROM "${table}"${where.sql}`;
    if (payload.orders && payload.orders.length > 0) {
      const orderClauses = payload.orders.map(
        (o) => `"${validateIdentifier(o.column)}" ${o.ascending ? 'ASC' : 'DESC'}`
      );
      sql += ` ORDER BY ${orderClauses.join(', ')}`;
    }
    if (typeof payload.limitCount === 'number' && payload.limitCount > 0) {
      sql += ` LIMIT ${Math.floor(payload.limitCount)}`;
    } else if (payload.singleMode === 'single' || payload.singleMode === 'maybeSingle') {
      sql += ' LIMIT 2';
    }

    const { results, error } = await executeTursoStatements([{ sql, args: where.args }]);
    if (error) return { data: null, error };

    const deserialized = (results[0]?.rows || []).map((r) => deserializeRowForTable(table, r));

    if (payload.singleMode === 'single') {
      if (deserialized.length === 0) {
        return { data: null, error: { message: 'JSON object requested, multiple (or no) rows returned', code: 'PGRST116' } };
      }
      return { data: deserialized[0], error: null };
    }
    if (payload.singleMode === 'maybeSingle') {
      return { data: deserialized[0] ?? null, error: null };
    }

    return {
      data: deserialized,
      error: null,
      count: payload.selectOptions?.count === 'exact' ? deserialized.length : undefined,
    };
  }

  if (payload.op === 'insert' || payload.op === 'upsert') {
    const rowList = Array.isArray(payload.values)
      ? payload.values
      : payload.values
        ? [payload.values]
        : [];
    if (rowList.length === 0) {
      return { data: [], error: null };
    }

    const stmts: TursoRawStatement[] = [];
    for (const rawRow of rowList) {
      const row =
        TEXT_UUID_PK_TABLES.has(table) && !rawRow.id
          ? { ...rawRow, id: crypto.randomUUID() }
          : rawRow;
      const cols = Object.keys(row).filter((k) => row[k] !== undefined).map(validateIdentifier);
      if (cols.length === 0) continue;

      const placeholders = cols.map(() => '?').join(', ');
      const args = cols.map((c) => serializeValueForTable(table, c, row[c]));
      const colNamesSql = cols.map((c) => `"${c}"`).join(', ');

      let sql = `INSERT INTO "${table}" (${colNamesSql}) VALUES (${placeholders})`;
      if (payload.op === 'upsert') {
        const conflictCol = payload.upsertOptions?.onConflict
          ? validateIdentifier(payload.upsertOptions.onConflict)
          : 'id';
        const updateCols = cols.filter((c) => c !== conflictCol);
        if (updateCols.length > 0) {
          const setClause = updateCols.map((c) => `"${c}" = excluded."${c}"`).join(', ');
          sql += ` ON CONFLICT("${conflictCol}") DO UPDATE SET ${setClause}`;
        } else {
          sql += ` ON CONFLICT("${conflictCol}") DO NOTHING`;
        }
      }

      if (payload.returning) {
        sql += ` RETURNING ${returningList}`;
      }
      stmts.push({ sql, args });
    }

    const { results, error } = await executeTursoStatements(stmts);
    if (error) return { data: null, error };

    if (!payload.returning) {
      return { data: null, error: null };
    }

    const allRows = results.flatMap((r) =>
      (r.rows || []).map((row) => deserializeRowForTable(table, row))
    );
    if (payload.singleMode === 'single' || payload.singleMode === 'maybeSingle') {
      return { data: allRows[0] ?? null, error: null };
    }
    return { data: allRows, error: null };
  }

  if (payload.op === 'update') {
    const patch = (Array.isArray(payload.values) ? payload.values[0] : payload.values) || {};
    const cols = Object.keys(patch).filter((k) => patch[k] !== undefined).map(validateIdentifier);
    if (cols.length === 0) {
      return { data: payload.returning ? [] : null, error: null };
    }

    const where = buildWhereClause(table, payload.filters);
    const setSql = cols.map((c) => `"${c}" = ?`).join(', ');
    const setArgs = cols.map((c) => serializeValueForTable(table, c, patch[c]));

    let sql = `UPDATE "${table}" SET ${setSql}${where.sql}`;
    if (payload.returning) {
      sql += ` RETURNING ${returningList}`;
    }

    const { results, error } = await executeTursoStatements([
      { sql, args: [...setArgs, ...where.args] },
    ]);
    if (error) return { data: null, error };

    if (!payload.returning) {
      return { data: null, error: null };
    }

    const rows = (results[0]?.rows || []).map((r) => deserializeRowForTable(table, r));
    if (payload.singleMode === 'single' || payload.singleMode === 'maybeSingle') {
      return { data: rows[0] ?? null, error: null };
    }
    return { data: rows, error: null };
  }

  if (payload.op === 'delete') {
    const where = buildWhereClause(table, payload.filters);
    let sql = `DELETE FROM "${table}"${where.sql}`;
    if (payload.returning) {
      sql += ` RETURNING ${returningList}`;
    }

    const { results, error } = await executeTursoStatements([{ sql, args: where.args }]);
    if (error) return { data: null, error };

    if (!payload.returning) {
      return { data: null, error: null };
    }

    const rows = (results[0]?.rows || []).map((r) => deserializeRowForTable(table, r));
    return { data: rows, error: null };
  }

  return { data: null, error: { message: `Unsupported op: ${payload.op}` } };
}
