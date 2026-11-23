// ============================================================
// CMOS - Supabase-Compatible Fluent Query Client for Turso
// Works both on Server (direct Turso HTTP) and Browser (via /api/db).
// ============================================================

import type {
  DbQueryPayload,
  DbQueryResponse,
  FilterOp,
  OrderSpec,
  QueryOperation,
} from './turso';

export type TursoExecutor = (payload: DbQueryPayload) => Promise<DbQueryResponse>;

class TursoTableQueryBuilder<T = unknown> implements PromiseLike<DbQueryResponse<T>> {
  private payload: DbQueryPayload;
  private executor: TursoExecutor;

  constructor(table: string, executor: TursoExecutor) {
    this.executor = executor;
    this.payload = {
      table,
      op: 'select',
      columns: '*',
      filters: [],
      orders: [],
      returning: false,
      singleMode: 'none',
    };
  }

  select(columns = '*', options?: { count?: 'exact'; head?: boolean }): this {
    if (this.payload.op === 'select') {
      this.payload.columns = columns;
      if (options) this.payload.selectOptions = options;
    } else {
      // Chained after insert / update / upsert / delete -> RETURNING ...
      this.payload.returning = true;
      this.payload.columns = columns;
    }
    return this;
  }

  insert(values: Record<string, unknown> | Record<string, unknown>[]): this {
    this.payload.op = 'insert';
    this.payload.values = values;
    return this;
  }

  update(values: Record<string, unknown>): this {
    this.payload.op = 'update';
    this.payload.values = values;
    return this;
  }

  upsert(
    values: Record<string, unknown> | Record<string, unknown>[],
    options?: { onConflict?: string }
  ): this {
    this.payload.op = 'upsert';
    this.payload.values = values;
    if (options) this.payload.upsertOptions = options;
    return this;
  }

  delete(): this {
    this.payload.op = 'delete';
    return this;
  }

  private pushFilter(filter: FilterOp): this {
    this.payload.filters = this.payload.filters || [];
    this.payload.filters.push(filter);
    return this;
  }

  eq(column: string, value: unknown): this {
    return this.pushFilter({ type: 'eq', column, value });
  }

  neq(column: string, value: unknown): this {
    return this.pushFilter({ type: 'neq', column, value });
  }

  in(column: string, values: unknown[]): this {
    return this.pushFilter({ type: 'in', column, values });
  }

  ilike(column: string, pattern: string): this {
    return this.pushFilter({ type: 'ilike', column, pattern });
  }

  like(column: string, pattern: string): this {
    return this.pushFilter({ type: 'like', column, pattern });
  }

  or(expr: string): this {
    return this.pushFilter({ type: 'or', expr });
  }

  order(column: string, options?: { ascending?: boolean }): this {
    this.payload.orders = this.payload.orders || [];
    this.payload.orders.push({
      column,
      ascending: options?.ascending !== false,
    });
    return this;
  }

  limit(count: number): this {
    this.payload.limitCount = count;
    return this;
  }

  single(): PromiseLike<DbQueryResponse<T>> {
    this.payload.singleMode = 'single';
    return this;
  }

  maybeSingle(): PromiseLike<DbQueryResponse<T>> {
    this.payload.singleMode = 'maybeSingle';
    return this;
  }

  then<TResult1 = DbQueryResponse<T>, TResult2 = never>(
    onfulfilled?: ((value: DbQueryResponse<T>) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
  ): Promise<TResult1 | TResult2> {
    return this.executor(this.payload).then(
      onfulfilled as ((value: DbQueryResponse<unknown>) => TResult1 | PromiseLike<TResult1>) | null,
      onrejected
    );
  }
}

export interface TursoCompatClient {
  from: <T = unknown>(table: string) => TursoTableQueryBuilder<T>;
  __isTursoAdapter: true;
}

export function createTursoCompatClient(executor: TursoExecutor): TursoCompatClient {
  return {
    __isTursoAdapter: true,
    from: <T = unknown>(table: string) => new TursoTableQueryBuilder<T>(table, executor),
  };
}

export function createBrowserTursoExecutor(): TursoExecutor {
  return async (payload: DbQueryPayload): Promise<DbQueryResponse> => {
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };

      if (process.env.NODE_ENV !== 'production' && typeof window !== 'undefined') {
        try {
          const rawUser = localStorage.getItem('cmoms_current_user');
          if (rawUser) {
            const parsed = JSON.parse(rawUser);
            if (parsed?.id) {
              headers['x-user-id'] = String(parsed.id);
            }
          }
        } catch {
          // Ignore storage read error
        }
      }

      const res = await fetch('/api/db', {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });

      if (res.status === 401 && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('cmoms:auth-expired'));
      }

      const json = (await res.json().catch(() => null)) as DbQueryResponse | null;
      if (!json) {
        return { data: null, error: { message: `HTTP ${res.status} dari /api/db` } };
      }
      return json;
    } catch (err: unknown) {
      return {
        data: null,
        error: { message: err instanceof Error ? err.message : 'Network error calling /api/db' },
      };
    }
  };
}

export type { DbQueryPayload, DbQueryResponse, FilterOp, OrderSpec, QueryOperation };
