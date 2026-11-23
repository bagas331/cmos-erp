import { TaskWithRelations, CreativeTask } from './types';

export function getInvolvedUserIds(
  task?: {
    created_by?: string | null;
    design_pic_id?: string | null;
    strat_pic_id?: string | null;
    strat_pic_ids?: string[] | null;
    operator_id?: string | null;
    notes?: string | null;
    motion_task?: { motion_pic_id?: string | null } | null;
    motion_tasks?: Array<{ motion_pic_id?: string | null }>;
  } | null,
  excludeUserId?: string
): string[] {
  if (!task) return [];
  const ids = new Set<string>();

  if (task.created_by) ids.add(task.created_by);
  if (task.design_pic_id) ids.add(task.design_pic_id);
  if (task.strat_pic_id) ids.add(task.strat_pic_id);
  if (task.strat_pic_ids && Array.isArray(task.strat_pic_ids)) {
    task.strat_pic_ids.forEach((id) => {
      if (id && typeof id === 'string' && id.trim()) ids.add(id.trim());
    });
  }
  if (task.notes && task.notes.includes('[STRAT_PICS:')) {
    const match = task.notes.match(/\[STRAT_PICS:(\[[\s\S]*?\])\]/);
    if (match) {
      try {
        const parsed = JSON.parse(match[1]) as string[];
        if (Array.isArray(parsed)) {
          parsed.forEach((id) => {
            if (id && typeof id === 'string' && id.trim()) ids.add(id.trim());
          });
        }
      } catch {
        // ignore parse error
      }
    }
  }
  if (task.operator_id) ids.add(task.operator_id);
  if (task.motion_task?.motion_pic_id) {
    ids.add(task.motion_task.motion_pic_id);
  }
  if (task.motion_tasks && Array.isArray(task.motion_tasks)) {
    task.motion_tasks.forEach((m) => {
      if (m?.motion_pic_id) ids.add(m.motion_pic_id);
    });
  }

  if (excludeUserId) {
    ids.delete(excludeUserId);
  }

  return Array.from(ids).filter((id) => Boolean(id && id.trim()));
}

/**
 * Determine if a user is authorized to view and participate in a task's discussion.
 * Prevents Insecure Direct Object Reference (IDOR) attacks.
 */
export function canUserAccessTaskChat(
  task: TaskWithRelations | CreativeTask | any,
  user: { id: string; role_name?: string } | null | undefined
): boolean {
  if (!task || !user || !user.id) return false;

  const role = user.role_name || '';

  // 1. Organizational supervisors have read/write access
  if (role === 'ADMIN' || role === 'TEAM_LEAD') {
    return true;
  }

  // 2. Requester check
  if (task.created_by === user.id) {
    return true;
  }

  // 3. Assigned PIC & Participants check
  const involvedIds = getInvolvedUserIds(task);
  if (involvedIds.includes(user.id)) {
    return true;
  }

  // 4. Standalone motion PIC check
  if (task.motion_pic_id === user.id) {
    return true;
  }

  // 5. Operator check for handed-over / approved / completed assets
  if (
    role === 'OPERATOR' &&
    (task.operator_id === user.id ||
      task.status_design === 'DESIGN_APPROVED' ||
      task.status_design === 'TASK_CLOSED' ||
      task.status_motion === 'APPROVED' ||
      task.status_motion === 'COMPLETED' ||
      Boolean(task.operator_status))
  ) {
    return true;
  }

  return false;
}

/**
 * Determine if a user can edit a specific message.
 * Rule: Only the author of the message can edit it.
 */
export function canUserEditComment(
  commentUserId: string,
  currentUserId: string | null | undefined
): boolean {
  if (!commentUserId || !currentUserId) return false;
  return commentUserId === currentUserId;
}

/**
 * Determine if a user can delete a specific message.
 * Rule: The author of the message OR an Admin / Team Lead can delete it.
 */
export function canUserDeleteComment(
  commentUserId: string,
  user: { id: string; role_name?: string } | null | undefined
): boolean {
  if (!commentUserId || !user || !user.id) return false;
  if (commentUserId === user.id) return true;
  if (user.role_name === 'ADMIN' || user.role_name === 'TEAM_LEAD') return true;
  return false;
}
