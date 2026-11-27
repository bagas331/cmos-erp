import { getUsers, setStore, STORE_KEYS } from '../../lib/store';
import type { User } from '../../lib/types';

/** Test roles must not depend on the production demo roster. Call after resetStore(). */
export function ensureWorkflowUsers(): void {
  const users = getUsers();
  if (!users.some(user => user.role_name === 'TEAM_LEAD')) {
    const lead: User = {
      id: '00000000-0000-4000-8000-000000000002',
      email: 'workflow-lead@example.invalid', full_name: 'Workflow Test Lead',
      avatar_initials: 'TL', password_hash: '', role_id: 2, role_name: 'TEAM_LEAD',
      daily_capacity_points: 0, is_active: true,
      created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
    };
    setStore(STORE_KEYS.users, [...users, lead]);
  }
}
