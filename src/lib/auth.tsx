'use client';
// ============================================================
// CMOS - Authentication Context
// ============================================================

import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { User } from './types';
import { safeJsonParse } from './utils';
import { clearPersistedFilterState } from './use-persistent-state';

interface AuthContextType {
  user: User | null;
  login: (email: string, password: string) => Promise<boolean>;
  logout: () => void;
  updateCurrentUser: (updatedUser: User) => void;
  isAuthenticated: boolean;
  isLoading: boolean;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  login: async () => false,
  logout: () => {},
  updateCurrentUser: () => {},
  isAuthenticated: false,
  isLoading: true,
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let active = true;

    const handleAuthExpired = () => {
      if (!active) return;
      clearPersistedFilterState();
      localStorage.removeItem('cmoms_current_user');
      localStorage.removeItem('cmoms_last_user_id');
      setUser(null);
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('cmoms:auth-expired', handleAuthExpired);
    }

    const initSession = async () => {
      try {
        const storedUser = localStorage.getItem('cmoms_current_user');
        const lastUserId = localStorage.getItem('cmoms_last_user_id');
        if (storedUser) {
          const parsed = safeJsonParse<User | null>(storedUser, null);
          if (parsed && parsed.id && parsed.email) {
            if (lastUserId && lastUserId !== parsed.id) {
              clearPersistedFilterState();
            }
            localStorage.setItem('cmoms_last_user_id', parsed.id);
            setUser(parsed);

            // Verify server session cookie when running against Turso backend
            if (process.env.NEXT_PUBLIC_TURSO_ENABLED === 'true') {
              try {
                const res = await fetch('/api/auth/login', { method: 'GET', cache: 'no-store' });
                if (res.status === 401) {
                  // Stale localStorage session without a valid server cmoms_session cookie
                  if (active) {
                    handleAuthExpired();
                  }
                } else if (res.ok) {
                  const data = await res.json().catch(() => null);
                  if (active && data?.authenticated && data?.user) {
                    setUser(data.user as User);
                    localStorage.setItem('cmoms_current_user', JSON.stringify(data.user));
                  }
                }
              } catch {
                // Keep cached localStorage user on transient network failure
              }
            }
          } else {
            handleAuthExpired();
          }
        } else {
          clearPersistedFilterState();
          localStorage.removeItem('cmoms_last_user_id');
        }
      } catch {
        // ignore
      } finally {
        if (active) {
          setIsLoading(false);
        }
      }
    };

    initSession();

    return () => {
      active = false;
      if (typeof window !== 'undefined') {
        window.removeEventListener('cmoms:auth-expired', handleAuthExpired);
      }
    };
  }, []);

  const login = useCallback(async (email: string, password: string): Promise<boolean> => {
    const cleanEmail = email.trim().toLowerCase();
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanEmail, password }),
      });
      if (res.ok) {
        const result = await res.json();
        if (result.success && result.user) {
          clearPersistedFilterState();
          setUser(result.user);
          localStorage.setItem('cmoms_current_user', JSON.stringify(result.user));
          localStorage.setItem('cmoms_last_user_id', result.user.id);
          return true;
        }
      }
      // If server explicitly rejected credentials or account status, do NOT fall through to local fallback
      if (res.status === 400 || res.status === 401 || res.status === 403) {
        return false;
      }
    } catch (err) {
      console.warn("API login unreachable, attempting local offline store:", err);
    }

    if (process.env.NEXT_PUBLIC_TURSO_ENABLED === 'true' || process.env.NODE_ENV === 'production') return false;

    // Offline demo fallback is available only without a configured backend in development.
    try {
      const { getUsers } = await import('./supabase-store');
      const allUsers = await getUsers();
      const matched = allUsers.find(
        (u) =>
          u.email.toLowerCase() === cleanEmail &&
          u.is_active !== false &&
          Boolean(u.password_hash) &&
          u.password_hash === password
      );
      if (matched) {
        const { password_hash, ...safeUser } = matched;
        clearPersistedFilterState();
        setUser(safeUser as User);
        localStorage.setItem('cmoms_current_user', JSON.stringify(safeUser));
        localStorage.setItem('cmoms_last_user_id', safeUser.id);
        return true;
      }
    } catch (fallbackErr) {
      console.error("Local fallback login failed:", fallbackErr);
    }
    return false;
  }, []);

  const logout = useCallback(() => {
    try {
      fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    } catch {
      // ignore
    }
    clearPersistedFilterState();
    setUser(null);
    localStorage.removeItem('cmoms_current_user');
    localStorage.removeItem('cmoms_last_user_id');
  }, []);

  const updateCurrentUser = useCallback((updatedUser: User) => {
    setUser(updatedUser);
    try {
      localStorage.setItem('cmoms_current_user', JSON.stringify(updatedUser));
      localStorage.setItem('cmoms_last_user_id', updatedUser.id);
    } catch (err) {
      console.error("Failed to update stored user:", err);
    }
  }, []);

  return (
    <AuthContext.Provider value={{ user, login, logout, updateCurrentUser, isAuthenticated: !!user, isLoading }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}

// Permission checker
export function hasPermission(
  roleName: string,
  action: string
): boolean {
  const permissions: Record<string, string[]> = {
    ADMIN: ['*'],
    TEAM_LEAD: ['view_all', 'create_task', 'assign_task', 'approve', 'revision', 'view_reports', 'manage_master', 'manage_users'],
    STRATEGIC_PIC: ['view_all', 'create_task', 'edit_brief', 'view_capacity'],
    DESIGNER: ['view_own', 'update_status', 'submit_task', 'view_own_capacity'],
    MOTION_PIC: ['view_own', 'update_motion', 'view_own_capacity'],
    REQUESTER: ['create_task', 'view_own', 'request_revision'],
    OPERATOR: ['view_all', 'update_motion'],
  };

  const rolePerms = permissions[roleName] || [];
  return rolePerms.includes('*') || rolePerms.includes(action);
}
