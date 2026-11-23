// ============================================================
// CMOS - AI Assistant Persistent Chat History Store
// Priority:
//   1. Turso (libSQL HTTP /v2/pipeline) when valid credentials are configured
//   2. Supabase (`ai_chat_sessions` table) when available
//   3. Local filesystem store (`.data/ai-chat-history.json`) for local dev persistence
// ============================================================

import fs from 'fs';
import path from 'path';
import { AiChatSession } from '@/lib/ai-assistant-types';

const LOCAL_DATA_DIR = path.join(process.cwd(), '.data');
const LOCAL_HISTORY_FILE = path.join(LOCAL_DATA_DIR, 'ai-chat-history.json');
const MAX_SESSIONS_PER_USER = 50;

let tursoSchemaReady = false;

function getTursoCredentials(): { httpUrl: string; token: string } | null {
  const rawUrl = (process.env.TURSO_DATABASE_URL || '').trim();
  const token = (process.env.TURSO_AUTH_TOKEN || '').trim();
  if (!rawUrl || !token) return null;
  if (rawUrl.includes('-xxx.') || rawUrl.includes('your_') || token.includes('your_')) {
    return null;
  }
  const httpUrl = rawUrl.replace(/^libsql:\/\//i, 'https://').replace(/\/+$/, '');
  if (!httpUrl.startsWith('https://') && !httpUrl.startsWith('http://')) {
    return null;
  }
  return { httpUrl, token };
}

type TursoArg = { type: 'text'; value: string } | { type: 'integer'; value: string } | { type: 'null' };

function toTursoArg(val: string | number | null | undefined): TursoArg {
  if (val === null || val === undefined) return { type: 'null' };
  if (typeof val === 'number' && Number.isInteger(val)) {
    return { type: 'integer', value: String(val) };
  }
  return { type: 'text', value: String(val) };
}

async function executeTursoPipeline(
  creds: { httpUrl: string; token: string },
  statements: Array<{ sql: string; args?: TursoArg[] }>
): Promise<Array<{ cols: string[]; rows: Record<string, string | null>[] }> | null> {
  try {
    const res = await fetch(`${creds.httpUrl}/v2/pipeline`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${creds.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        requests: [
          ...statements.map((s) => ({
            type: 'execute',
            stmt: { sql: s.sql, args: s.args || [] },
          })),
          { type: 'close' },
        ],
      }),
      signal: AbortSignal.timeout(8000),
    });

    if (!res.ok) return null;
    const json = (await res.json().catch(() => null)) as {
      results?: Array<{
        type?: string;
        response?: {
          result?: {
            cols?: Array<{ name: string }>;
            rows?: Array<Array<{ type: string; value?: string | null }>>;
          };
        };
      }>;
    } | null;

    if (!json?.results) return null;
    if (json.results.some((r) => r.type === 'error')) return null;

    return json.results
      .filter((r) => r.type === 'ok' && r.response?.result)
      .map((r) => {
        const result = r.response!.result!;
        const cols = (result.cols || []).map((c) => c.name);
        const rows = (result.rows || []).map((cells) => {
          const obj: Record<string, string | null> = {};
          cols.forEach((col, i) => {
            const cell = cells[i];
            obj[col] = cell && cell.type !== 'null' ? (cell.value ?? null) : null;
          });
          return obj;
        });
        return { cols, rows };
      });
  } catch {
    return null;
  }
}

async function ensureTursoSchema(creds: { httpUrl: string; token: string }): Promise<boolean> {
  if (tursoSchemaReady) return true;
  const res = await executeTursoPipeline(creds, [
    {
      sql: `CREATE TABLE IF NOT EXISTS ai_chat_sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        title TEXT NOT NULL,
        messages_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
    },
    {
      sql: `CREATE INDEX IF NOT EXISTS idx_ai_chat_sessions_user_updated
        ON ai_chat_sessions (user_id, updated_at DESC)`,
    },
  ]);
  if (res) {
    tursoSchemaReady = true;
    return true;
  }
  return false;
}

function readLocalStore(): Record<string, AiChatSession[]> {
  try {
    if (!fs.existsSync(LOCAL_HISTORY_FILE)) return {};
    const raw = fs.readFileSync(LOCAL_HISTORY_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeLocalStore(data: Record<string, AiChatSession[]>): boolean {
  try {
    if (!fs.existsSync(LOCAL_DATA_DIR)) {
      fs.mkdirSync(LOCAL_DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(LOCAL_HISTORY_FILE, JSON.stringify(data, null, 2), 'utf8');
    return true;
  } catch {
    return false;
  }
}

function parseSessionRow(row: {
  id?: string | null;
  title?: string | null;
  messages_json?: string | null;
  messages?: unknown;
  created_at?: string | null;
  updated_at?: string | null;
}): AiChatSession | null {
  if (!row.id) return null;
  let messages: AiChatSession['messages'] = [];
  try {
    if (Array.isArray(row.messages)) {
      messages = row.messages as AiChatSession['messages'];
    } else if (typeof row.messages_json === 'string') {
      const parsed = JSON.parse(row.messages_json);
      if (Array.isArray(parsed)) messages = parsed;
    }
  } catch {
    messages = [];
  }
  return {
    id: String(row.id),
    title: String(row.title || 'Chat'),
    createdAt: String(row.created_at || new Date().toISOString()),
    updatedAt: String(row.updated_at || row.created_at || new Date().toISOString()),
    messages,
  };
}

export async function listAiChatSessions(userId: string): Promise<AiChatSession[]> {
  // 1. Turso
  const tursoCreds = getTursoCredentials();
  if (tursoCreds && (await ensureTursoSchema(tursoCreds))) {
    const res = await executeTursoPipeline(tursoCreds, [
      {
        sql: `SELECT id, title, messages_json, created_at, updated_at
              FROM ai_chat_sessions
              WHERE user_id = ?
              ORDER BY updated_at DESC
              LIMIT ?`,
        args: [toTursoArg(userId), toTursoArg(MAX_SESSIONS_PER_USER)],
      },
    ]);
    if (res && res[0]) {
      return res[0].rows
        .map((r) => parseSessionRow(r))
        .filter((s): s is AiChatSession => Boolean(s));
    }
  }

  // 2. Local JSON store fallback (when Turso is unavailable)
  const store = readLocalStore();
  const list = Array.isArray(store[userId]) ? store[userId] : [];
  return [...list]
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
    .slice(0, MAX_SESSIONS_PER_USER);
}

export async function upsertAiChatSession(
  userId: string,
  session: AiChatSession
): Promise<boolean> {
  const messagesJson = JSON.stringify(session.messages || []);

  // 1. Turso
  const tursoCreds = getTursoCredentials();
  if (tursoCreds && (await ensureTursoSchema(tursoCreds))) {
    const res = await executeTursoPipeline(tursoCreds, [
      {
        sql: `INSERT INTO ai_chat_sessions (id, user_id, title, messages_json, created_at, updated_at)
              VALUES (?, ?, ?, ?, ?, ?)
              ON CONFLICT(id) DO UPDATE SET
                title = excluded.title,
                messages_json = excluded.messages_json,
                updated_at = excluded.updated_at
              WHERE ai_chat_sessions.user_id = excluded.user_id`,
        args: [
          toTursoArg(session.id),
          toTursoArg(userId),
          toTursoArg(session.title),
          toTursoArg(messagesJson),
          toTursoArg(session.createdAt),
          toTursoArg(session.updatedAt),
        ],
      },
    ]);
    if (res) return true;
  }

  // 2. Local JSON store fallback
  const store = readLocalStore();
  const existing = Array.isArray(store[userId]) ? store[userId] : [];
  const filtered = existing.filter((s) => s.id !== session.id);
  store[userId] = [session, ...filtered]
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
    .slice(0, MAX_SESSIONS_PER_USER);
  return writeLocalStore(store);
}

export async function deleteAiChatSession(
  userId: string,
  sessionId?: string | null
): Promise<boolean> {
  // 1. Turso
  const tursoCreds = getTursoCredentials();
  if (tursoCreds && (await ensureTursoSchema(tursoCreds))) {
    const res = sessionId
      ? await executeTursoPipeline(tursoCreds, [
          {
            sql: `DELETE FROM ai_chat_sessions WHERE id = ? AND user_id = ?`,
            args: [toTursoArg(sessionId), toTursoArg(userId)],
          },
        ])
      : await executeTursoPipeline(tursoCreds, [
          {
            sql: `DELETE FROM ai_chat_sessions WHERE user_id = ?`,
            args: [toTursoArg(userId)],
          },
        ]);
    if (res) return true;
  }

  // 2. Local JSON store fallback
  const store = readLocalStore();
  if (sessionId) {
    const existing = Array.isArray(store[userId]) ? store[userId] : [];
    store[userId] = existing.filter((s) => s.id !== sessionId);
  } else {
    store[userId] = [];
  }
  return writeLocalStore(store);
}
