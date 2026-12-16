import { NextResponse } from 'next/server';
import {
  ALLOWED_DB_TABLES,
  DbQueryPayload,
  executeTursoQuery,
  isTursoConfigured,
} from '@/lib/turso';
import { resolveAuthenticatedUser } from '@/lib/server-auth';
import { hashPassword } from '@/lib/password';

const PUBLIC_READ_TABLES = new Set(['users', 'roles']);
const ADMIN_LEAD_MUTATION_TABLES = new Set([
  'users',
  'clients',
  'content_types',
  'holidays',
]);

function stripSensitiveUserFields(data: unknown): unknown {
  if (!data) return data;
  if (Array.isArray(data)) {
    return data.map((row) => {
      if (row && typeof row === 'object') {
        const { password_hash: _pw, ...safe } = row as Record<string, unknown>;
        return safe;
      }
      return row;
    });
  }
  if (typeof data === 'object') {
    const { password_hash: _pw, ...safe } = data as Record<string, unknown>;
    return safe;
  }
  return data;
}

/**
 * POST /api/db
 * Authenticated server RPC bridge for browser queries to Turso.
 * Enforces table allowlist, server-side RBAC, append-only audit logs,
 * filter requirements on destructive mutations, and strips password_hash.
 * TURSO_AUTH_TOKEN never leaves the server.
 */
export async function POST(req: Request) {
  try {
    if (!isTursoConfigured()) {
      return NextResponse.json(
        { data: null, error: { message: 'Turso database belum terkonfigurasi.' } },
        { status: 503 }
      );
    }

    const payload = (await req.json().catch(() => null)) as DbQueryPayload | null;
    if (!payload || typeof payload !== 'object' || typeof payload.table !== 'string') {
      return NextResponse.json(
        { data: null, error: { message: 'Payload query tidak valid.' } },
        { status: 400 }
      );
    }

    if (!ALLOWED_DB_TABLES.has(payload.table)) {
      return NextResponse.json(
        { data: null, error: { message: `Tabel '${payload.table}' tidak diizinkan.` } },
        { status: 403 }
      );
    }

    const user = await resolveAuthenticatedUser(req);

    // 1. Require authentication for all write operations
    if (payload.op !== 'select' && !user) {
      return NextResponse.json(
        { data: null, error: { message: 'Autentikasi diperlukan untuk mengubah data.' } },
        { status: 401 }
      );
    }

    // 2. Require authentication for private operational tables
    if (!user && !PUBLIC_READ_TABLES.has(payload.table)) {
      return NextResponse.json(
        { data: null, error: { message: 'Autentikasi diperlukan untuk membaca data.' } },
        { status: 401 }
      );
    }

    // 3. Enforce Role-Based Access Control (RBAC) for mutations
    if (user && payload.op !== 'select') {
      const isAdmin = user.role_name === 'ADMIN';
      const isAdminOrLead = isAdmin || user.role_name === 'TEAM_LEAD';

      // Append-only audit logs: also reject upserts that can replace existing rows.
      if (payload.table === 'audit_logs' && payload.op !== 'insert') {
        return NextResponse.json(
          { data: null, error: { message: 'Forbidden: Audit log bersifat append-only dan tidak dapat diubah atau dihapus.' } },
          { status: 403 }
        );
      }

      // Roles table: only ADMIN can mutate
      if (payload.table === 'roles' && !isAdmin) {
        return NextResponse.json(
          { data: null, error: { message: 'Forbidden: Hanya Admin yang dapat mengubah data role.' } },
          { status: 403 }
        );
      }

      // Admin/Lead master tables (users, clients, content_types, holidays)
      if (ADMIN_LEAD_MUTATION_TABLES.has(payload.table) && !isAdminOrLead) {
        return NextResponse.json(
          { data: null, error: { message: `Forbidden: Role ${user.role_name} tidak memiliki izin mengubah tabel ${payload.table}.` } },
          { status: 403 }
        );
      }

      // Extra privilege escalation guard on `users` table:
      // Only ADMIN can delete users or grant/modify ADMIN role
      if (payload.table === 'users' && !isAdmin) {
        if (payload.op === 'delete' || payload.op === 'upsert') {
          return NextResponse.json(
            { data: null, error: { message: 'Forbidden: Hanya Admin yang dapat menghapus atau melakukan upsert akun pengguna.' } },
            { status: 403 }
          );
        }
        const vals = Array.isArray(payload.values) ? payload.values : [payload.values || {}];
        const triesAdminRole = vals.some(
          (v) =>
            v &&
            (String(v.role_name || '').toUpperCase() === 'ADMIN' || Number(v.role_id) === 1)
        );
        if (triesAdminRole) {
          return NextResponse.json(
            { data: null, error: { message: 'Forbidden: Hanya Admin yang dapat menetapkan role ADMIN.' } },
            { status: 403 }
          );
        }
        if (payload.op === 'update') {
          if (!Array.isArray(payload.filters) || payload.filters.length === 0) {
            return NextResponse.json({ data: null, error: { message: 'Filter akun wajib disertakan.' } }, { status: 400 });
          }
          const targets = await executeTursoQuery({ table: 'users', op: 'select', columns: 'id,role_name,role_id', filters: payload.filters });
          if (targets.error) return NextResponse.json({ data: null, error: { message: 'Gagal memeriksa akun tujuan.' } }, { status: 503 });
          if ((targets.data as Array<{ role_name: string; role_id: number }> || []).some(target => target.role_name === 'ADMIN' || target.role_id === 1)) {
            return NextResponse.json({ data: null, error: { message: 'Hanya Admin yang dapat mengubah akun Admin.' } }, { status: 403 });
          }
          // Keep the protection effective if a target is promoted after the read.
          payload.filters = [...(payload.filters || []), { type: 'neq', column: 'role_name', value: 'ADMIN' }, { type: 'neq', column: 'role_id', value: 1 }];
        }
      }

      // Operator asset usage ("USE" / USED) guard: only OPERATOR or ADMIN may mark tasks/motion_tasks as USED/IN_USE
      if (
        (payload.table === 'tasks' || payload.table === 'motion_tasks') &&
        (payload.op === 'update' || payload.op === 'upsert') &&
        payload.values
      ) {
        const isOperatorOrAdmin = user.role_name === 'OPERATOR' || user.role_name === 'ADMIN';
        if (!isOperatorOrAdmin) {
          const rows = Array.isArray(payload.values) ? payload.values : [payload.values];
          const triesMarkUsed = rows.some((row) => {
            if (!row || typeof row !== 'object') return false;
            const opStatus = String(row.operator_status || '').toUpperCase();
            if (opStatus === 'USED' || opStatus === 'IN_USE') return true;
            if (typeof row.used_at === 'string' && row.used_at.trim() !== '') return true;
            if (typeof row.used_by === 'string' && row.used_by.trim() !== '') return true;
            return false;
          });
          if (triesMarkUsed) {
            return NextResponse.json(
              { data: null, error: { message: 'Forbidden: Hanya Operator atau Admin yang dapat menandai aset sebagai USED (USE).' } },
              { status: 403 }
            );
          }
        }
      }

      // Prevent unguarded full-table UPDATE/DELETE for non-ADMIN users
      if (
        (payload.op === 'update' || payload.op === 'delete') &&
        (!payload.filters || payload.filters.length === 0) &&
        !isAdmin
      ) {
        return NextResponse.json(
          { data: null, error: { message: 'Filter WHERE wajib disertakan untuk operasi update/delete.' } },
          { status: 400 }
        );
      }
    }

    // 4. IDOR guard on notifications SELECT for non-ADMIN users
    if (user && payload.table === 'notifications' && payload.op === 'select' && user.role_name !== 'ADMIN') {
      const userIdFilter = (payload.filters || []).find(
        (f) => f.type === 'eq' && f.column === 'user_id'
      );
      if (!userIdFilter || (userIdFilter.type === 'eq' && userIdFilter.value !== user.id)) {
        return NextResponse.json(
          { data: null, error: { message: 'Forbidden: Anda hanya dapat membaca notifikasi milik sendiri.' } },
          { status: 403 }
        );
      }
    }

    if (payload.table === 'users' && payload.op !== 'select' && payload.values) {
      const rows = Array.isArray(payload.values) ? payload.values : [payload.values];
      for (const row of rows) {
        if (Object.hasOwn(row, 'password_hash')) {
          const password = row.password_hash;
          const pendingInvite = payload.op === 'insert' && password === '' && row.is_active === false && row.is_registered === false;
          if (!pendingInvite) {
            if (typeof password !== 'string' || password.length < 6 || password.length > 256) {
              return NextResponse.json({ data: null, error: { message: 'Kata sandi harus antara 6 hingga 256 karakter.' } }, { status: 400 });
            }
            row.password_hash = await hashPassword(password);
          }
        }
      }
    }
    const result = await executeTursoQuery(payload);

    // 5. ALWAYS strip password_hash on browser /api/db responses for `users`
    if (payload.table === 'users' && result.data) {
      result.data = stripSensitiveUserFields(result.data);
    }

    return NextResponse.json(result);
  } catch (err: unknown) {
    console.error('[POST /api/db] Error:', err);
    return NextResponse.json(
      {
        data: null,
        error: { message: err instanceof Error ? err.message : 'Database bridge error' },
      },
      { status: 500 }
    );
  }
}
