import type { SupabaseClient } from '@supabase/supabase-js';
import {
  createBrowserTursoExecutor,
  createTursoCompatClient,
  TursoCompatClient,
} from './turso-client-adapter';

export type DatabaseClient = SupabaseClient | TursoCompatClient;

function createDatabaseClients(): {
  dbClient: DatabaseClient | null;
  dbAdminClient: DatabaseClient | null;
  usingTurso: boolean;
} {
  if (typeof window === 'undefined') {
    // Server-side: always use Turso when configured
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { isTursoConfigured, executeTursoQuery } = require('./turso') as typeof import('./turso');
    if (isTursoConfigured()) {
      const tursoServer = createTursoCompatClient(executeTursoQuery);
      return {
        dbClient: tursoServer,
        dbAdminClient: tursoServer,
        usingTurso: true,
      };
    }
    return { dbClient: null, dbAdminClient: null, usingTurso: false };
  }

  // Browser-side: route queries through authenticated /api/db bridge
  if (process.env.NEXT_PUBLIC_TURSO_ENABLED === 'true') {
    const tursoBrowser = createTursoCompatClient(createBrowserTursoExecutor());
    return {
      dbClient: tursoBrowser,
      dbAdminClient: tursoBrowser,
      usingTurso: true,
    };
  }

  return { dbClient: null, dbAdminClient: null, usingTurso: false };
}

const clients = createDatabaseClients();

/**
 * Active Turso database client (with Supabase-compatible query interface).
 */
export const supabase = clients.dbClient as SupabaseClient | null;

/**
 * Active Turso admin database client.
 */
export const supabaseAdmin = clients.dbAdminClient as SupabaseClient | null;

export const isUsingTurso = clients.usingTurso;

/**
 * Check if the Turso database backend is configured and available.
 */
export function isSupabaseConfigured(): boolean {
  return !!supabase;
}
