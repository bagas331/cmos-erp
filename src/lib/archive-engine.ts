// ============================================================
// CMOS - Centralized Archive & Weekly Partition Engine
// Features:
// 1. Weekly Partition: W1 (1-7), W2 (8-14), W3 (15-21), W4 (22-end), No Due Date
// 2. Monthly Auto-Archive: Completed tasks from previous months
// 3. Revert / Restore: Role-based task restoration
// ============================================================

import {
  CreativeTask,
  MotionTask,
  PipelineType,
  RoleName,
  WeekPartitionInfo,
  WeekPartitionKey,
  User,
  DesignStatus,
  MotionStatus,
  OperatorTaskStatus
} from './types';
import { MONTH_NAMES_SHORT, MONTH_NAMES_ID, isSameUserId } from './constants';
import { now, today } from './utils';

// ------------------------------------------------------------
// 1. WEEKLY PARTITION LOGIC
// ------------------------------------------------------------

/**
 * Categorize a task's due date into standard Weekly Partitions:
 * - W1: Day 1 - 7 of the month
 * - W2: Day 8 - 14 of the month
 * - W3: Day 15 - 21 of the month
 * - W4: Day 22 - last day of the month
 * - NO_DUE_DATE: Missing or invalid due date
 */
export function getDueWeekPartition(dueDateStr: string | null | undefined): WeekPartitionKey {
  if (!dueDateStr || typeof dueDateStr !== 'string' || dueDateStr.trim() === '') {
    return 'NO_DUE_DATE';
  }

  // Parse YYYY-MM-DD
  const cleanDate = dueDateStr.split('T')[0];
  const parts = cleanDate.split('-');
  if (parts.length < 3) return 'NO_DUE_DATE';

  const day = parseInt(parts[2], 10);
  if (isNaN(day) || day < 1 || day > 31) return 'NO_DUE_DATE';

  if (day >= 1 && day <= 7) return 'W1';
  if (day >= 8 && day <= 14) return 'W2';
  if (day >= 15 && day <= 21) return 'W3';
  return 'W4'; // 22 through end of month (28, 29, 30, 31)
}

/**
 * Returns partition definitions for a specific year and month.
 */
export function getWeeklyPartitionsForMonth(year: number, month: number): WeekPartitionInfo[] {
  const safeYear = year || new Date().getFullYear();
  const safeMonth = month >= 1 && month <= 12 ? month : (new Date().getMonth() + 1);
  const daysInMonth = new Date(safeYear, safeMonth, 0).getDate();
  const monthShort = MONTH_NAMES_SHORT[safeMonth - 1] || '';

  return [
    {
      key: 'W1',
      label: 'W1',
      title: `W1 (1 - 7 ${monthShort})`,
      startDay: 1,
      endDay: 7,
      dateRange: `1 - 7 ${monthShort}`
    },
    {
      key: 'W2',
      label: 'W2',
      title: `W2 (8 - 14 ${monthShort})`,
      startDay: 8,
      endDay: 14,
      dateRange: `8 - 14 ${monthShort}`
    },
    {
      key: 'W3',
      label: 'W3',
      title: `W3 (15 - 21 ${monthShort})`,
      startDay: 15,
      endDay: 21,
      dateRange: `15 - 21 ${monthShort}`
    },
    {
      key: 'W4',
      label: 'W4',
      title: `W4 (22 - ${daysInMonth} ${monthShort})`,
      startDay: 22,
      endDay: daysInMonth,
      dateRange: `22 - ${daysInMonth} ${monthShort}`
    },
    {
      key: 'NO_DUE_DATE',
      label: 'No Due Date',
      title: 'Tanpa Tenggat Waktu',
      dateRange: 'Tidak Ditentukan'
    }
  ];
}

/**
 * Groups a collection of tasks into Weekly Partition buckets based on their `due_date`.
 */
export function groupTasksByWeeklyPartition<T extends { due_date?: string | null }>(
  tasks: T[]
): Record<WeekPartitionKey, T[]> {
  const result: Record<WeekPartitionKey, T[]> = {
    W1: [],
    W2: [],
    W3: [],
    W4: [],
    NO_DUE_DATE: []
  };

  for (const t of tasks) {
    const partition = getDueWeekPartition(t.due_date);
    result[partition].push(t);
  }

  return result;
}

/**
 * Determines if a task is overdue relative to a reference date (default today).
 */
export function isTaskOverdue(
  dueDateStr: string | null | undefined,
  status: string,
  referenceDateStr?: string
): boolean {
  if (!dueDateStr) return false;
  // Final completed states are not overdue
  if (['TASK_CLOSED', 'COMPLETED', 'DESIGN_APPROVED'].includes(status)) return false;

  const ref = referenceDateStr || today();
  const due = dueDateStr.split('T')[0];
  return due < ref;
}

/**
 * Determines whether an approved task (in GD E-Commerce or Motion pipeline)
 * has rolled over from the "Approve" / "Approved" column into its Weekly
 * Partition column (W1 - W4).
 *
 * Business Rule:
 * - While the calendar is still in the SAME week (W1/W2/W3/W4 of the same month & year)
 *   as when the task was approved, it stays in the "Approve" / "Approved" column
 *   (`returns false`).
 * - Once the week changes to a different week (`returns true`), it disappears
 *   from the "Approve" / "Approved" column and appears in the W1-W4 column
 *   corresponding to its date.
 */
export function hasApprovedTaskRolledOverToWeekly(
  approvalDateStr: string | null | undefined,
  referenceDate?: Date
): boolean {
  if (!approvalDateStr) return false;
  const appDate = new Date(approvalDateStr);
  if (isNaN(appDate.getTime())) return false;

  const ref = referenceDate || new Date();
  const appYear = appDate.getFullYear();
  const appMonth = appDate.getMonth() + 1;
  const refYear = ref.getFullYear();
  const refMonth = ref.getMonth() + 1;

  if (appYear !== refYear || appMonth !== refMonth) {
    return true;
  }

  const getWeekBucket = (day: number): WeekPartitionKey => {
    if (day >= 1 && day <= 7) return 'W1';
    if (day >= 8 && day <= 14) return 'W2';
    if (day >= 15 && day <= 21) return 'W3';
    return 'W4';
  };

  const appWeek = getWeekBucket(appDate.getDate());
  const refWeek = getWeekBucket(ref.getDate());

  return appWeek !== refWeek;
}

/**
 * Only OPERATOR and ADMIN are permitted to mark an approved asset as USED ("Pakai")
 * or revert its operator usage state.
 */
export function canUserMarkAssetUsed(roleName?: RoleName | string | null): boolean {
  if (!roleName) return false;
  const normalized = String(roleName).toUpperCase();
  return normalized === 'OPERATOR' || normalized === 'ADMIN';
}

/**
 * Determines whether a creative or motion task has been marked USED by an Operator/Admin.
 */
export function isAssetMarkedUsed(item?: {
  operator_status?: OperatorTaskStatus | string | null;
  used_at?: string | null;
} | null): boolean {
  if (!item) return false;
  const status = String(item.operator_status || '').toUpperCase();
  if (status === 'USED') return true;
  if (status === 'READY' || status === 'IN_USE') return false;
  return Boolean(item.used_at);
}

/**
 * Maps any date string (YYYY-MM-DD or ISO timestamp) to a weekly column key (W1-W4).
 * Pure YYYY-MM-DD strings are parsed directly without timezone drift.
 */
export function getCalendarWeekKey(dateStr: string | null | undefined): 'W1' | 'W2' | 'W3' | 'W4' {
  if (!dateStr || typeof dateStr !== 'string' || dateStr.trim() === '') {
    return 'W1';
  }
  const trimmed = dateStr.trim();
  let day: number;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    day = parseInt(trimmed.split('-')[2], 10);
  } else {
    const parsed = new Date(trimmed);
    if (!isNaN(parsed.getTime())) {
      day = parsed.getDate();
    } else {
      const fallback = getDueWeekPartition(trimmed);
      return fallback === 'NO_DUE_DATE' ? 'W1' : fallback;
    }
  }
  if (isNaN(day) || day < 1) return 'W1';
  if (day <= 7) return 'W1';
  if (day <= 14) return 'W2';
  if (day <= 21) return 'W3';
  return 'W4';
}

/**
 * Resolves the AE request creation date for a Creative Task (Mockup / E-Commerce).
 */
export function getCreativeTaskAeDate(
  task: Pick<CreativeTask, 'req_date' | 'created_at' | 'due_date'>
): string | null {
  return task.req_date || task.created_at || task.due_date || null;
}

/**
 * Resolves the AE request creation date for a Motion Task (inherited from parent AE task when forwarded,
 * or from the standalone motion task's production/created date).
 */
export function getMotionTaskAeDate(
  mt: Pick<MotionTask, 'production_date' | 'created_at' | 'due_date' | 'apply_date'> & {
    parentTask?: Pick<CreativeTask, 'req_date' | 'created_at' | 'due_date'>;
  }
): string | null {
  return (
    mt.parentTask?.req_date ||
    mt.parentTask?.created_at ||
    mt.production_date ||
    mt.created_at ||
    mt.due_date ||
    mt.apply_date ||
    null
  );
}

/**
 * Single source of truth for placing an approved/closed card into either the
 * Approve/Approved column or a Weekly column (W1-W4) across GD Mockup,
 * GD E-Commerce, and Motion pipelines.
 *
 * Rules:
 * - Once marked USED by Operator/Admin, the card immediately moves to W1-W4
 *   corresponding to the AE creation/request date.
 * - While approved and NOT yet USED:
 *   - GD_MOCKUP stays in Approve (so Operator can click "Pakai" and team can forward to Motion).
 *   - GD_NON_MOCKUP and MOTION stay in Approve/Approved during the approval week and
 *     roll over to W1-W4 once the calendar week changes.
 */
export function getApprovedCardKanbanBucket(
  pipeline: 'GD_MOCKUP' | 'GD_NON_MOCKUP' | 'MOTION',
  item: {
    status_design?: DesignStatus;
    status_motion?: MotionStatus;
    operator_status?: OperatorTaskStatus | string | null;
    used_at?: string | null;
    req_date?: string | null;
    due_date?: string | null;
    production_date?: string | null;
    period_end?: string | null;
    apply_date?: string | null;
    approved_at?: string | null;
    submission_date?: string | null;
    restored_at?: string | null;
    updated_at?: string | null;
    created_at?: string | null;
    parentTask?: {
      req_date?: string | null;
      due_date?: string | null;
      created_at?: string | null;
    };
  },
  referenceDate?: Date
): 'APPROVED' | 'W1' | 'W2' | 'W3' | 'W4' | null {
  const used = isAssetMarkedUsed(item);

  if (pipeline === 'MOTION') {
    if (item.status_motion !== 'APPROVED' && item.status_motion !== 'COMPLETED') {
      return null;
    }
    if (used) {
      return getCalendarWeekKey(getMotionTaskAeDate(item as any));
    }
    const approvalDateStr = item.restored_at || item.approved_at || item.apply_date || item.updated_at || item.created_at;
    if (!hasApprovedTaskRolledOverToWeekly(approvalDateStr, referenceDate)) {
      return 'APPROVED';
    }
    const rolloverDateStr =
      item.due_date ||
      item.parentTask?.due_date ||
      item.production_date ||
      item.period_end ||
      item.apply_date ||
      item.approved_at ||
      item.updated_at ||
      item.created_at;
    return getCalendarWeekKey(rolloverDateStr);
  }

  if (pipeline === 'GD_MOCKUP') {
    if (used && (item.status_design === 'DESIGN_APPROVED' || item.status_design === 'TASK_CLOSED')) {
      return getCalendarWeekKey(getCreativeTaskAeDate(item as any));
    }
    if (item.status_design === 'DESIGN_APPROVED' || (item.status_design === 'TASK_CLOSED' && Boolean(item.restored_at))) {
      return 'APPROVED';
    }
    return null;
  }

  // GD_NON_MOCKUP (E-Commerce)
  if (item.status_design !== 'DESIGN_APPROVED' && item.status_design !== 'TASK_CLOSED') {
    return null;
  }
  if (used) {
    return getCalendarWeekKey(getCreativeTaskAeDate(item as any));
  }
  const approvalDateStr = item.restored_at || item.approved_at || item.submission_date || item.updated_at || item.created_at;
  if (!hasApprovedTaskRolledOverToWeekly(approvalDateStr, referenceDate)) {
    return 'APPROVED';
  }
  const rolloverDateStr = item.due_date || item.approved_at || item.updated_at || item.created_at;
  return getCalendarWeekKey(rolloverDateStr);
}

// ------------------------------------------------------------
// 2. MONTHLY AUTO-ARCHIVE LOGIC
// ------------------------------------------------------------

/**
 * Extracts the actual completion date of a creative or motion task.
 */
export function getTaskCompletionDate(
  task: CreativeTask | MotionTask
): string | null {
  if ('status_design' in task) {
    // CreativeTask
    return task.approved_at || task.submission_date || task.due_date || task.updated_at || task.created_at || null;
  }
  // MotionTask
  return task.approved_at || task.apply_date || task.due_date || task.production_date || task.updated_at || task.created_at || null;
}

/**
 * Check if the completion date falls in a PREVIOUS month relative to reference date.
 */
export function isCompletedInPreviousMonth(
  completionDateStr: string | null | undefined,
  referenceDate?: Date
): boolean {
  if (!completionDateStr) return false;

  const compDate = new Date(completionDateStr);
  if (isNaN(compDate.getTime())) return false;

  const ref = referenceDate || new Date();
  const refYear = ref.getFullYear();
  const refMonth = ref.getMonth() + 1; // 1-12

  const compYear = compDate.getFullYear();
  const compMonth = compDate.getMonth() + 1;

  if (compYear < refYear) return true;
  if (compYear === refYear && compMonth < refMonth) return true;
  return false;
}

/**
 * Checks if a task is in a final completed state.
 * - CreativeTask: TASK_CLOSED, DESIGN_APPROVED, or STRATEGIC APPROVED
 * - MotionTask: COMPLETED or APPROVED
 */
export function isTaskInFinalState(task: CreativeTask | MotionTask): boolean {
  if ('status_design' in task) {
    const isStratTask = task.pipeline_type === 'STRATEGIC' || Boolean(task.requires_strategic_concept);
    return (
      task.status_design === 'TASK_CLOSED' ||
      task.status_design === 'DESIGN_APPROVED' ||
      (isStratTask && task.status_strat === 'APPROVED')
    );
  }
  if ('status_motion' in task) {
    return task.status_motion === 'COMPLETED' || task.status_motion === 'APPROVED';
  }
  return false;
}

/**
 * Validates whether a task qualifies for Monthly Auto-Archive:
 * 1. Must not already be archived (`!task.is_archived`).
 * 2. Must be in final state (`TASK_CLOSED` or `COMPLETED`).
 * 3. Must NOT be an active/in-progress/revision/postpone/cancel task.
 * 4. Completion date must belong to a PREVIOUS month relative to reference date.
 */
export function qualifiesForAutoArchive(
  task: CreativeTask | MotionTask,
  referenceDate?: Date
): boolean {
  if (task.is_archived === true) return false;
  if (!isTaskInFinalState(task)) return false;

  // If the task was explicitly recovered/restored from Archive during the current month,
  // keep it on the active board until the next month rollover after restored_at.
  if (task.restored_at && !isCompletedInPreviousMonth(task.restored_at, referenceDate)) {
    return false;
  }

  const completionDate = getTaskCompletionDate(task);
  if (!completionDate) return false;

  return isCompletedInPreviousMonth(completionDate, referenceDate);
}

/**
 * Computes the archive period string ('YYYY-MM') for a given completion date.
 */
export function computeArchivePeriod(dateStr: string | null | undefined): string {
  if (!dateStr) return `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

// ------------------------------------------------------------
// 3. REVERT / RESTORE AUTHORIZATION & RULES
// ------------------------------------------------------------

/**
 * Validates whether a user role is permitted to restore an archived task.
 * Rules:
 * - ADMIN & TEAM_LEAD: Full restore rights across all pipelines.
 * - DESIGNER: Can restore creative tasks assigned to them (`design_pic_id === user.id`).
 * - STRATEGIC_PIC: Can restore strategic creative tasks assigned to them (`strat_pic_id === user.id` or in `strat_pic_ids`).
 * - REQUESTER: Can restore creative tasks created by them (`created_by === user.id`) and motion tasks linked to their creative tasks.
 * - MOTION_PIC: Can restore motion tasks assigned to them (`motion_pic_id === user.id`).
 * - Others / Read-Only / Operators: Denied.
 */
export function canUserRestoreTask(
  userRole: RoleName,
  userId: string,
  task: CreativeTask | MotionTask
): boolean {
  if (['ADMIN', 'TEAM_LEAD', 'OPERATOR'].includes(userRole)) return true;

  if ('status_design' in task) {
    // CreativeTask
    if (userRole === 'DESIGNER' && isSameUserId(task.design_pic_id, userId)) return true;
    if (userRole === 'STRATEGIC_PIC' && (isSameUserId(task.strat_pic_id, userId) || (task.strat_pic_ids && task.strat_pic_ids.some(id => isSameUserId(id, userId))))) return true;
    if (userRole === 'REQUESTER' && isSameUserId(task.created_by, userId)) return true;
    return false;
  }

  if ('status_motion' in task) {
    // MotionTask
    if (userRole === 'MOTION_PIC' && isSameUserId(task.motion_pic_id, userId)) return true;
    const parentTask = (task as any).parentTask as CreativeTask | undefined;
    if (userRole === 'REQUESTER' && (isSameUserId(parentTask?.created_by, userId) || isSameUserId((task as any).created_by, userId))) return true;
    if (userRole === 'STRATEGIC_PIC' && (isSameUserId(parentTask?.strat_pic_id, userId) || (parentTask?.strat_pic_ids && parentTask.strat_pic_ids.some(id => isSameUserId(id, userId))))) return true;
    if (userRole === 'DESIGNER' && isSameUserId(parentTask?.design_pic_id, userId)) return true;
    return false;
  }

  return false;
}


