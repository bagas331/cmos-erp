// ============================================================
// CMOS - Productivity & Time Tracker Engine
// Evaluates turnaround times, points accumulation, and time utilization
// Standard Capacity: 8 hours/day, 5 working days/week (40 hours/week)
// ============================================================

import {
  CreativeTask,
  TaskWithRelations,
  MotionTask,
  User,
  Client,
  TaskRevision,
  ProductivityTaskRecord,
  DesignerProductivityMetrics,
  ProductivitySummaryKPIs,
  ProductivityTeamType,
  DesignDifficulty,
  MotionDifficulty,
  TaskSpeedStatus,
} from './types';
import {
  DIFFICULTY_WEIGHTS,
  MOTION_DIFFICULTY_WEIGHTS,
  MONTH_NAMES_ID,
  GD_TARGET_DURATIONS,
} from './constants';
import { getDueWeekPartition } from './archive-engine';
import { getInitials } from './utils';
import {
  isTaskDone,
  isTaskPostponedOrCancelled,
  isTaskArchived,
  isMotionDone,
  isMotionPostponedOrCancelled,
  isMotionArchived,
} from './task-status';

// Standard weekly work capacity (8 hours/day * 5 days = 40 hours)
export const STANDARD_WEEKLY_HOURS = 40;
export const STANDARD_DAILY_HOURS = 8;

// Weekly Target Points Benchmark (based on 40 working hours/week)
export const STANDARD_GD_WEEKLY_POINTS = 35; // ~7 pts/day * 5 days
export const STANDARD_MOTION_WEEKLY_POINTS = 30; // ~6 pts/day * 5 days

// Target Ideal Working Hours per Difficulty Level (Benchmark)
// Mockup & Ecommerce: Low: 30 menit (0.5j), Medium: 1 jam (1.0j), High: 2 jam (2.0j)
export const GD_TARGET_HOURS_BY_DIFFICULTY: Record<DesignDifficulty, number> = {
  LOW: 0.5,
  MEDIUM: 1.0,
  HIGH: 2.0,
};

/**
 * Formats a duration given in minutes into friendly string like "25m", "1j", or "1j 30m".
 */
export function formatFriendlyMinutes(minutes: number): string {
  if (minutes <= 0) return '0m';
  const hours = Math.floor(minutes / 60);
  const remainingMins = Math.round(minutes % 60);
  if (hours === 0) {
    return `${remainingMins}m`;
  }
  if (remainingMins === 0) {
    return `${hours}j`;
  }
  return `${hours}j ${remainingMins}m`;
}

export const MOTION_TARGET_HOURS_BY_DIFFICULTY: Record<MotionDifficulty, number> = {
  LVL_1_SIMPLE: 2.0,
  LVL_2_MEDIUM: 3.5,
  LVL_3_ADVANCED: 5.0,
  LVL_4_PERIOD: 7.0,
};

export interface ProductivityFilterOptions {
  year: string; // 'all' or '2026'
  month: string; // 'all' or '01'..'12'
  week: string; // 'all', 'LAST_7_DAYS', or 'W1'..'W4'
  teamType: ProductivityTeamType; // 'ALL' | 'GD' | 'MOTION'
  searchQuery?: string;
}

/**
 * Calculates raw calendar duration in hours between two ISO date-time strings.
 * Returns 0 if either date is invalid.
 */
export function calculateElapsedHours(startDateStr?: string | null, endDateStr?: string | null): number {
  if (!startDateStr || !endDateStr) return 0;
  const start = new Date(startDateStr).getTime();
  const end = new Date(endDateStr).getTime();
  if (isNaN(start) || isNaN(end) || end < start) return 0;
  const diffHours = (end - start) / (1000 * 60 * 60);
  return Number(diffHours.toFixed(1));
}

/**
 * Calculates Effective Working Hours based on an 8-hour workday (09:00 - 18:00, max 8h/day).
 * Off-duty night hours and intermediate weekend days are excluded so 8h/day capacity is accurate.
 */
export function calculateEffectiveWorkingHours(
  startDateStr?: string | null,
  endDateStr?: string | null,
  fallbackHours = 2.0
): number {
  if (!startDateStr || !endDateStr) return 0;
  const startObj = new Date(startDateStr);
  const endObj = new Date(endDateStr);
  const startMs = startObj.getTime();
  const endMs = endObj.getTime();
  if (isNaN(startMs) || isNaN(endMs) || endMs < startMs) return 0;

  const rawHours = (endMs - startMs) / (1000 * 60 * 60);

  // Same calendar day check (UTC date string comparison)
  const startDayKey = startObj.toISOString().split('T')[0];
  const endDayKey = endObj.toISOString().split('T')[0];

  if (startDayKey === endDayKey) {
    if (rawHours <= 0.1) {
      return Number(Math.min(STANDARD_DAILY_HOURS, fallbackHours).toFixed(1));
    }
    return Number(Math.min(STANDARD_DAILY_HOURS, rawHours).toFixed(1));
  }

  // Multi-day calculation: step day by day (capped at 60 days for safety)
  const startDayMidnight = new Date(`${startDayKey}T00:00:00Z`).getTime();
  const endDayMidnight = new Date(`${endDayKey}T00:00:00Z`).getTime();
  const totalCalendarDays = Math.min(
    60,
    Math.round((endDayMidnight - startDayMidnight) / (1000 * 60 * 60 * 24))
  );

  const WORK_START_HOUR = 9;
  const WORK_END_HOUR = 18;

  // Start day contribution
  const startHourFrac = startObj.getUTCHours() + startObj.getUTCMinutes() / 60;
  const firstDayHours = Math.min(
    STANDARD_DAILY_HOURS,
    Math.max(1.5, WORK_END_HOUR - Math.max(WORK_START_HOUR, startHourFrac))
  );

  // End day contribution
  const endHourFrac = endObj.getUTCHours() + endObj.getUTCMinutes() / 60;
  const lastDayHours = Math.min(
    STANDARD_DAILY_HOURS,
    Math.max(1.5, Math.min(WORK_END_HOUR, endHourFrac) - WORK_START_HOUR)
  );

  // Intermediate full days contribution (Mon-Fri = 8h, Sat-Sun = 0h)
  let middleDaysHours = 0;
  for (let d = 1; d < totalCalendarDays; d++) {
    const curDate = new Date(startDayMidnight + d * 24 * 60 * 60 * 1000);
    const dayOfWeek = curDate.getUTCDay(); // 0 = Sun, 6 = Sat
    if (dayOfWeek !== 0 && dayOfWeek !== 6) {
      middleDaysHours += STANDARD_DAILY_HOURS;
    }
  }

  const totalEffective = Math.min(rawHours, firstDayHours + middleDaysHours + lastDayHours);
  return Number(Math.max(1.0, totalEffective).toFixed(1));
}

/**
 * Formats calendar hours into a human-friendly duration string.
 * Example: 28 hours -> "1h 4j" or "28 jam" (1 hari = 24 jam kalender).
 */
export function formatFriendlyDuration(hours: number): string {
  if (hours <= 0) return '0 jam';
  if (hours < 1) {
    const mins = Math.round(hours * 60);
    return `${mins} menit`;
  }
  if (hours < 24) {
    return `${hours.toFixed(1).replace('.0', '')} jam`;
  }
  const days = Math.floor(hours / 24);
  const remainingHours = Math.round(hours % 24);
  if (remainingHours === 0) {
    return `${days} hari`;
  }
  return `${days}h ${remainingHours}j`;
}

/**
 * Formats effective working hours (basis 8 jam kerja / hari).
 * Example: 12 hours -> "12j kerja (1.5 hk)"
 */
export function formatWorkingHours(hours: number): string {
  if (hours <= 0) return '0j kerja';
  if (hours < 1) {
    const mins = Math.round(hours * 60);
    return `${mins}m kerja`;
  }
  const cleanHours = hours.toFixed(1).replace('.0', '');
  if (hours <= STANDARD_DAILY_HOURS) {
    return `${cleanHours} jam kerja`;
  }
  const workDays = (hours / STANDARD_DAILY_HOURS).toFixed(1).replace('.0', '');
  return `${cleanHours}j (${workDays} hari kerja)`;
}

/**
 * Calculates total revision duration from an array of TaskRevisions.
 * If revision has submitted_at, uses (submitted_at - created_at).
 * Fallback: estimated 2.5 hours per revision cycle if timestamps are identical.
 */
export function calculateRevisionHours(revisions?: TaskRevision[]): number {
  if (!revisions || revisions.length === 0) return 0;
  let totalHours = 0;
  for (const rev of revisions) {
    if (rev.created_at && rev.submitted_at) {
      const h = calculateElapsedHours(rev.created_at, rev.submitted_at);
      totalHours += h > 0 ? Math.min(STANDARD_DAILY_HOURS, h) : 2.5;
    } else {
      totalHours += 2.5; // Baseline turnaround per revision cycle
    }
  }
  return Number(totalHours.toFixed(1));
}

/**
 * Determines whether a date falls within a specific year, month, and week.
 * Supports week === 'LAST_7_DAYS' for rolling 1-week (40 work hours) evaluation.
 */
export function matchesPeriodFilter(
  dateStr: string | null | undefined,
  year: string,
  month: string,
  week: string,
  referenceDateMs?: number
): boolean {
  if (!dateStr) return true;
  const clean = dateStr.includes('T') ? dateStr.split('T')[0] : dateStr;
  const parts = clean.split('-');
  if (parts.length < 3) return true;

  if (week === 'LAST_7_DAYS') {
    const itemMs = new Date(`${clean}T12:00:00Z`).getTime();
    if (isNaN(itemMs)) return false;
    const anchorMs = referenceDateMs ?? Date.now();
    const diffDays = (anchorMs - itemMs) / (1000 * 60 * 60 * 24);
    return diffDays >= -1 && diffDays <= 7.5;
  }

  const y = parts[0];
  const m = parts[1];
  if (year !== 'all' && y !== year) return false;
  if (month !== 'all' && m !== month) return false;
  if (week !== 'all') {
    const w = getDueWeekPartition(clean);
    if (w !== week) return false;
  }
  return true;
}

/**
 * Helper tracking structure for design production (Assigned -> Submit)
 */
export interface DesignProductionTrackingInfo {
  is_assigned: boolean;
  is_submitted: boolean;
  assigned_at: string | null;
  submitted_at: string | null;
  difficulty: DesignDifficulty;
  target_hours: number;
  target_minutes: number;
  target_label: string;
  duration_minutes: number;
  duration_hours: number;
  duration_formatted: string;
  is_over_target: boolean;
  over_minutes: number;
  speed_status: TaskSpeedStatus;
  status_badge_text: string;
}

/**
 * Tracks the design production process from assignment to submission for GD Mockup and Ecommerce.
 * Low: 30 menit, Medium: 1 jam, High: 2 jam.
 */
export function getDesignProductionTracking(
  task: CreativeTask | TaskWithRelations
): DesignProductionTrackingInfo {
  const diffKey = ((task.design_difficulty || 'LOW').toUpperCase()) as DesignDifficulty;
  const targetInfo = GD_TARGET_DURATIONS[diffKey] || { hours: 0.5, minutes: 30, label: '30 menit' };

  const isAssigned = Boolean(task.design_pic_id || task.assigned_at);
  const assignedAt = task.assigned_at || (isAssigned ? task.created_at : null);

  const isSubmitted =
    task.status_design === 'DESIGN_SUBMITTED' ||
    task.status_design === 'DESIGN_REVISION' ||
    task.status_design === 'DESIGN_APPROVED' ||
    task.status_design === 'TASK_CLOSED' ||
    Boolean(task.submitted_at || task.submission_date || task.approved_at);

  const submittedAt =
    task.submitted_at ||
    task.submission_date ||
    (isSubmitted ? task.approved_at || task.updated_at : null);

  if (!isAssigned || !assignedAt) {
    return {
      is_assigned: false,
      is_submitted: false,
      assigned_at: null,
      submitted_at: null,
      difficulty: diffKey,
      target_hours: targetInfo.hours,
      target_minutes: targetInfo.minutes,
      target_label: targetInfo.label,
      duration_minutes: 0,
      duration_hours: 0,
      duration_formatted: '0m',
      is_over_target: false,
      over_minutes: 0,
      speed_status: 'ON_TARGET',
      status_badge_text: `Target: ${targetInfo.label}`,
    };
  }

  const endTimestamp = submittedAt || new Date().toISOString();
  const durationHours = calculateEffectiveWorkingHours(assignedAt, endTimestamp, targetInfo.hours);
  const durationMinutes = Math.max(1, Math.round(durationHours * 60));
  const isOver = durationMinutes > targetInfo.minutes;
  const overMinutes = isOver ? durationMinutes - targetInfo.minutes : 0;

  let speedStatus: TaskSpeedStatus = 'ON_TARGET';
  if (durationMinutes <= targetInfo.minutes) {
    speedStatus = 'FAST';
  } else if (durationMinutes <= Math.round(targetInfo.minutes * 1.35)) {
    speedStatus = 'ON_TARGET';
  } else {
    speedStatus = 'SLOW';
  }

  const durationFormatted = formatFriendlyMinutes(durationMinutes);

  let statusBadgeText = '';
  if (isSubmitted) {
    if (isOver) {
      statusBadgeText = `Submit: ${durationFormatted} (+${formatFriendlyMinutes(overMinutes)})`;
    } else {
      statusBadgeText = `Submit: ${durationFormatted} / ${targetInfo.label}`;
    }
  } else {
    if (isOver) {
      statusBadgeText = `Desain: ${durationFormatted} (+${formatFriendlyMinutes(overMinutes)})`;
    } else {
      statusBadgeText = `Desain: ${durationFormatted} / ${targetInfo.label}`;
    }
  }

  return {
    is_assigned: true,
    is_submitted: isSubmitted,
    assigned_at: assignedAt,
    submitted_at: submittedAt,
    difficulty: diffKey,
    target_hours: targetInfo.hours,
    target_minutes: targetInfo.minutes,
    target_label: targetInfo.label,
    duration_minutes: durationMinutes,
    duration_hours: durationHours,
    duration_formatted: durationFormatted,
    is_over_target: isOver,
    over_minutes: overMinutes,
    speed_status: speedStatus,
    status_badge_text: statusBadgeText,
  };
}

/**
 * Transforms a CreativeTask (GD Mockup / GD Non-Mockup) into a ProductivityTaskRecord.
 * Waktu pengerjaan GD dihitung dari assignment sampai submit (bukan approval).
 */
export function transformCreativeTaskToProductivityRecord(
  task: TaskWithRelations
): ProductivityTaskRecord {
  const diffKey = (task.design_difficulty || 'LOW').toUpperCase() as DesignDifficulty;
  const diffPoints = DIFFICULTY_WEIGHTS[diffKey] ?? 2.5;
  const tracking = getDesignProductionTracking(task);
  const targetHours = tracking.target_hours;

  const isApproved =
    task.status_design === 'DESIGN_APPROVED' ||
    task.status_design === 'TASK_CLOSED' ||
    Boolean(task.approved_at);
  const isSubmitted = tracking.is_submitted || isApproved;

  const assignedAt = tracking.assigned_at || task.created_at;
  const submittedAt = tracking.submitted_at;
  const approvedAt = task.approved_at || (isApproved ? task.submission_date || task.updated_at : null);

  // Waktu pengerjaan GD dihitung dari Assignment sampai Submit (bukan sampai approval)
  const endRef = isSubmitted ? (submittedAt || approvedAt || task.updated_at || new Date().toISOString()) : new Date().toISOString();

  const turnaroundHours = calculateElapsedHours(assignedAt, endRef);
  const effectiveWorkingHours = calculateEffectiveWorkingHours(assignedAt, endRef, targetHours);

  const revisionCount = task.design_revision_count || (task.revisions ? task.revisions.length : 0);
  const revisionHours = calculateRevisionHours(task.revisions);

  // Pengerjaan murni GD sampai submit (approval dilakukan setelah submit oleh client/lead)
  const activeProductionHours = effectiveWorkingHours;
  const reviewWaitHours = 0;

  const overTargetHours = Number(Math.max(0, activeProductionHours - targetHours).toFixed(1));
  const speedStatus: TaskSpeedStatus = tracking.speed_status;

  return {
    id: task.id,
    task_code: task.task_code,
    title: task.campaign_name || task.content_type_name || task.task_code,
    pipeline: task.active_pipeline || task.pipeline_type || 'GD_MOCKUP',
    team_type: 'GD',
    pic_id: task.design_pic_id || 'unassigned',
    pic_name: task.design_pic_name || 'Belum Ditugaskan',
    pic_role: 'DESIGNER',
    client_name: task.client_name || 'Internal',
    campaign_name: task.campaign_name || 'BAU',
    difficulty_label: `GD ${diffKey}`,
    difficulty_points: diffPoints,
    target_hours: targetHours,
    target_label: tracking.target_label,
    status: task.status_design,
    assigned_at: assignedAt,
    submitted_at: tracking.submitted_at,
    approved_at: approvedAt,
    submission_date: task.submission_date,
    design_duration_hours: tracking.duration_hours,
    design_duration_minutes: tracking.duration_minutes,
    design_duration_formatted: tracking.duration_formatted,
    design_speed_status: tracking.speed_status,
    design_over_minutes: tracking.over_minutes,
    is_submitted: isSubmitted,
    turnaround_hours: turnaroundHours,
    effective_working_hours: effectiveWorkingHours,
    active_production_hours: activeProductionHours,
    review_wait_hours: reviewWaitHours,
    over_target_hours: overTargetHours,
    speed_status: speedStatus,
    working_days: Number((turnaroundHours / 24).toFixed(1)),
    effective_working_days: Number((effectiveWorkingHours / STANDARD_DAILY_HOURS).toFixed(1)),
    is_completed: isSubmitted,
    revision_count: revisionCount,
    revision_hours: revisionHours,
    final_asset_link: task.final_asset_link,
  };
}

/**
 * Transforms a MotionTask into a ProductivityTaskRecord.
 */
export function transformMotionTaskToProductivityRecord(
  motion: MotionTask,
  clients: Client[],
  users: User[]
): ProductivityTaskRecord {
  const isCompleted =
    motion.status_motion === 'APPROVED' ||
    motion.status_motion === 'COMPLETED' ||
    Boolean(motion.approved_at);

  const diffKey = (motion.motion_difficulty || 'LVL_1_SIMPLE').toUpperCase() as MotionDifficulty;
  const diffPoints = MOTION_DIFFICULTY_WEIGHTS[diffKey] ?? 2.0;
  const targetHours = MOTION_TARGET_HOURS_BY_DIFFICULTY[diffKey] ?? 2.0;
  const targetMinutes = Math.round(targetHours * 60);
  const targetLabel = `${targetHours} jam`;

  const assignedAt = motion.assigned_at || (motion.motion_pic_id ? motion.created_at : motion.created_at);
  const isSubmitted =
    motion.status_motion === 'SUBMITTED' ||
    motion.status_motion === 'APPROVED' ||
    motion.status_motion === 'COMPLETED' ||
    Boolean(motion.approved_at);
  const submittedAt = motion.approved_at || (isSubmitted ? motion.due_date || motion.updated_at : null);
  const approvedAt = motion.approved_at || (isCompleted ? motion.due_date || motion.updated_at : null);
  const endRef = isCompleted ? approvedAt : new Date().toISOString();

  const turnaroundHours = calculateElapsedHours(assignedAt, endRef);
  const effectiveWorkingHours = calculateEffectiveWorkingHours(assignedAt, endRef, targetHours);

  const submitEndRef = submittedAt || new Date().toISOString();
  const designDurationHours = calculateEffectiveWorkingHours(assignedAt, submitEndRef, targetHours);
  const designDurationMinutes = Math.max(1, Math.round(designDurationHours * 60));
  const isOver = designDurationMinutes > targetMinutes;
  const designOverMinutes = isOver ? designDurationMinutes - targetMinutes : 0;

  let designSpeedStatus: TaskSpeedStatus = 'ON_TARGET';
  if (designDurationMinutes <= targetMinutes) {
    designSpeedStatus = 'FAST';
  } else if (designDurationMinutes <= Math.round(targetMinutes * 1.35)) {
    designSpeedStatus = 'ON_TARGET';
  } else {
    designSpeedStatus = 'SLOW';
  }

  const client = motion.client_id ? clients.find((c) => c.id === motion.client_id) : null;
  const pic = motion.motion_pic_id ? users.find((u) => u.id === motion.motion_pic_id) : null;

  const diffLabel =
    diffKey === 'LVL_1_SIMPLE'
      ? 'Motion Simple (L1)'
      : diffKey === 'LVL_2_MEDIUM'
      ? 'Motion Medium (L2)'
      : diffKey === 'LVL_3_ADVANCED'
      ? 'Motion Advanced (L3)'
      : 'Motion Period (L4)';

  const revisionCount = motion.motion_revision_count || 0;
  const revisionHours = Number((revisionCount * 3.0).toFixed(1));

  let reviewWaitHours = 0;
  if (isCompleted && effectiveWorkingHours > 1.5) {
    reviewWaitHours = Number(Math.min(2.0, effectiveWorkingHours * 0.15).toFixed(1));
  } else if (motion.status_motion === 'SUBMITTED') {
    reviewWaitHours = Number(Math.min(2.0, effectiveWorkingHours * 0.25).toFixed(1));
  }

  const activeProductionHours = Number(
    Math.max(0.5, effectiveWorkingHours - reviewWaitHours).toFixed(1)
  );
  const overTargetHours = Number(Math.max(0, activeProductionHours - targetHours).toFixed(1));

  return {
    id: motion.id,
    task_code: motion.motion_type || `MOT-${motion.id.substring(0, 6)}`,
    title: motion.motion_type || motion.campaign_type || 'Motion Graphic',
    pipeline: 'MOTION',
    team_type: 'MOTION',
    pic_id: motion.motion_pic_id || 'unassigned',
    pic_name: pic?.full_name || 'Belum Ditugaskan',
    pic_role: 'MOTION_PIC',
    client_name: client?.name || 'Live Operations',
    campaign_name: motion.campaign_type || 'BAU',
    difficulty_label: diffLabel,
    difficulty_points: diffPoints,
    target_hours: targetHours,
    target_label: targetLabel,
    status: motion.status_motion,
    assigned_at: assignedAt,
    submitted_at: submittedAt,
    approved_at: approvedAt,
    design_duration_hours: designDurationHours,
    design_duration_minutes: designDurationMinutes,
    design_duration_formatted: formatFriendlyMinutes(designDurationMinutes),
    design_speed_status: designSpeedStatus,
    design_over_minutes: designOverMinutes,
    is_submitted: isSubmitted,
    turnaround_hours: turnaroundHours,
    effective_working_hours: effectiveWorkingHours,
    active_production_hours: activeProductionHours,
    review_wait_hours: reviewWaitHours,
    over_target_hours: overTargetHours,
    speed_status: designSpeedStatus,
    working_days: Number((turnaroundHours / 24).toFixed(1)),
    effective_working_days: Number((effectiveWorkingHours / STANDARD_DAILY_HOURS).toFixed(1)),
    is_completed: isCompleted,
    revision_count: revisionCount,
    revision_hours: revisionHours,
    link_motion: motion.link_motion,
  };
}

/**
 * Computes all designer metrics and overall team KPIs for the Productivity Tracker.
 */
export function calculateTeamProductivity(
  tasks: TaskWithRelations[],
  motionTasks: MotionTask[],
  clients: Client[],
  users: User[],
  options: ProductivityFilterOptions
): {
  designerMetrics: DesignerProductivityMetrics[];
  summaryKPIs: ProductivitySummaryKPIs;
  allTaskRecords: ProductivityTaskRecord[];
} {
  const { year, month, week, teamType, searchQuery } = options;

  // Determine latest activity anchor date for 'LAST_7_DAYS' so rolling 7-day filter is accurate
  let latestTimestampMs = Date.now();
  if (week === 'LAST_7_DAYS') {
    const allDates: number[] = [];
    tasks.forEach((t) => {
      if (isTaskPostponedOrCancelled(t)) return;
      const d = t.approved_at || t.submission_date || t.req_date || t.created_at;
      if (d) {
        const ms = new Date(d).getTime();
        if (!isNaN(ms)) allDates.push(ms);
      }
    });
    motionTasks.forEach((m) => {
      if (isMotionPostponedOrCancelled(m)) return;
      const d = m.approved_at || m.apply_date || m.created_at;
      if (d) {
        const ms = new Date(d).getTime();
        if (!isNaN(ms)) allDates.push(ms);
      }
    });
    if (allDates.length > 0) {
      latestTimestampMs = Math.max(...allDates);
    }
  }

  // 1. Transform Creative Tasks (GD)
  const gdRecords: ProductivityTaskRecord[] = [];
  if (teamType === 'ALL' || teamType === 'GD') {
    tasks.forEach((t) => {
      if (isTaskPostponedOrCancelled(t)) return;
      const isCompleted = isTaskDone(t);
      if (!isCompleted && isTaskArchived(t)) return;
      if (t.pipeline_type === 'STRATEGIC' && !t.design_pic_id) return;
      if (!t.design_pic_id) return;

      const dateToCheck = isCompleted
        ? t.approved_at || t.submission_date || t.req_date || t.created_at
        : t.req_date || t.created_at;
      if (!matchesPeriodFilter(dateToCheck, year, month, week, latestTimestampMs)) return;

      gdRecords.push(transformCreativeTaskToProductivityRecord(t));
    });
  }

  // 2. Transform Motion Tasks
  const motionRecords: ProductivityTaskRecord[] = [];
  if (teamType === 'ALL' || teamType === 'MOTION') {
    motionTasks.forEach((m) => {
      if (isMotionPostponedOrCancelled(m)) return;
      const isCompleted = isMotionDone(m);
      if (!isCompleted && isMotionArchived(m)) return;
      if (!m.motion_pic_id) return;

      const dateToCheck = isCompleted
        ? m.approved_at || m.apply_date || m.created_at
        : m.apply_date || m.created_at;
      if (!matchesPeriodFilter(dateToCheck, year, month, week, latestTimestampMs)) return;

      motionRecords.push(transformMotionTaskToProductivityRecord(m, clients, users));
    });
  }

  const combinedRecords = [...gdRecords, ...motionRecords];

  // Apply optional search filter
  const q = (searchQuery || '').trim().toLowerCase();
  const filteredRecords = q
    ? combinedRecords.filter(
        (r) =>
          r.task_code.toLowerCase().includes(q) ||
          r.title.toLowerCase().includes(q) ||
          r.pic_name.toLowerCase().includes(q) ||
          r.client_name.toLowerCase().includes(q) ||
          r.campaign_name.toLowerCase().includes(q)
      )
    : combinedRecords;

  // 3. Group by Designer / PIC
  const picMap = new Map<string, ProductivityTaskRecord[]>();

  // Pre-seed active GD & Motion personnel so idle (0-task) designers are also monitored
  users.forEach((u) => {
    if (!u.is_active) return;
    const isGD = u.role_name === 'DESIGNER';
    const isMotion = u.role_name === 'MOTION_PIC';
    if (!isGD && !isMotion) return;
    if (teamType === 'GD' && !isGD) return;
    if (teamType === 'MOTION' && !isMotion) return;
    if (q && !u.full_name.toLowerCase().includes(q)) return;
    picMap.set(u.id, []);
  });

  filteredRecords.forEach((r) => {
    if (!picMap.has(r.pic_id)) {
      picMap.set(r.pic_id, []);
    }
    picMap.get(r.pic_id)!.push(r);
  });

  // Determine standard capacity hours & weekly multiplier for the selected period
  // Single week ('W1'..'W4' or 'LAST_7_DAYS'): 40 hours (8h/day * 5 days)
  // Full month ('all'): 160 hours (40h * 4 weeks)
  const isSingleWeekPeriod = week !== 'all';
  const periodMultiplier = isSingleWeekPeriod ? 1 : 4;
  const baselineCapacityHours = STANDARD_WEEKLY_HOURS * periodMultiplier;

  const designerMetrics: DesignerProductivityMetrics[] = [];

  picMap.forEach((pRecords, picId) => {
    const userObj = users.find((u) => u.id === picId);
    const userName = userObj?.full_name || pRecords[0]?.pic_name || 'Desainer';
    const roleName = userObj?.role_name || pRecords[0]?.pic_role || 'DESIGNER';
    const initials = userObj?.avatar_initials || getInitials(userName);
    const tType = pRecords[0]?.team_type || (roleName === 'MOTION_PIC' ? 'MOTION' : 'GD');

    const completed = pRecords.filter((r) => r.is_completed);
    const inProgress = pRecords.filter((r) => !r.is_completed);

    const totalPoints = Number(
      completed.reduce((acc, r) => acc + r.difficulty_points, 0).toFixed(1)
    );

    const baseWeeklyTargetPts =
      tType === 'MOTION' ? STANDARD_MOTION_WEEKLY_POINTS : STANDARD_GD_WEEKLY_POINTS;
    const targetPoints = baseWeeklyTargetPts * periodMultiplier;
    const pointsAchievementRate =
      targetPoints > 0 ? Number(Math.min(150, (totalPoints / targetPoints) * 100).toFixed(1)) : 0;

    // Calendar turnaround hours (kept for compatibility)
    const totalTurnaroundHours = Number(
      completed.reduce((acc, r) => acc + r.turnaround_hours, 0).toFixed(1)
    );
    const avgTurnaroundHours =
      completed.length > 0 ? Number((totalTurnaroundHours / completed.length).toFixed(1)) : 0;

    // Effective working hours (8h/day basis across all tasks worked on in the period)
    const totalEffectiveHours = Number(
      pRecords.reduce((acc, r) => acc + r.effective_working_hours, 0).toFixed(1)
    );
    const completedEffectiveHours = Number(
      completed.reduce((acc, r) => acc + r.effective_working_hours, 0).toFixed(1)
    );
    const avgEffectiveHours =
      completed.length > 0 ? Number((completedEffectiveHours / completed.length).toFixed(1)) : 0;

    const totalRevisionCount = pRecords.reduce((acc, r) => acc + r.revision_count, 0);
    const totalRevisionHours = Number(
      pRecords.reduce((acc, r) => acc + r.revision_hours, 0).toFixed(1)
    );

    const reviewWaitHours = Number(
      pRecords.reduce((acc, r) => acc + r.review_wait_hours, 0).toFixed(1)
    );

    const activeDesignHours = Number(
      Math.max(0, totalEffectiveHours - totalRevisionHours - reviewWaitHours).toFixed(1)
    );

    const overTargetHours = Number(
      pRecords.reduce((acc, r) => acc + r.over_target_hours, 0).toFixed(1)
    );

    // Idle hours out of 40h/week (or 160h/month) standard capacity
    const idleHours = Number(Math.max(0, baselineCapacityHours - totalEffectiveHours).toFixed(1));

    // Wasted hours = hours spent on revisions + hours exceeding task target benchmark
    const wastedHours = Number((totalRevisionHours + overTargetHours).toFixed(1));

    // First-time approval rate (% of completed tasks with 0 revisions)
    const zeroRevisionCompleted = completed.filter((r) => r.revision_count === 0).length;
    const firstTimeApprovalRate =
      completed.length > 0 ? Math.round((zeroRevisionCompleted / completed.length) * 100) : 100;

    // Points per Working Hour (based on effective working hours)
    const denominatorHours = completedEffectiveHours > 0 ? completedEffectiveHours : totalTurnaroundHours;
    const pointsPerWorkingHour =
      denominatorHours > 0
        ? Number((totalPoints / denominatorHours).toFixed(2))
        : totalPoints > 0
        ? totalPoints
        : 0;

    const hoursPerPoint =
      totalPoints > 0 ? Number((denominatorHours / totalPoints).toFixed(1)) : 0;

    // Time Utilization Rate relative to 40h standard week (using effective working hours)
    const timeUtilizationRate = Number(
      Math.min(150, (totalEffectiveHours / baselineCapacityHours) * 100).toFixed(1)
    );

    // Monitoring Waktu Pengerjaan Desain (Assigned -> Submit)
    const submittedTasks = pRecords.filter((r) => r.is_submitted || r.is_completed);
    const totalDesignDurationMinutes = submittedTasks.reduce(
      (acc, r) => acc + (r.design_duration_minutes || 0),
      0
    );
    const avgDesignDurationMinutes =
      submittedTasks.length > 0
        ? Math.round(totalDesignDurationMinutes / submittedTasks.length)
        : 0;
    const avgDesignDurationFormatted = formatFriendlyMinutes(avgDesignDurationMinutes);

    const onTimeSubmissions = submittedTasks.filter(
      (r) => !r.design_over_minutes || r.design_over_minutes <= 0
    ).length;
    const onTimeSubmissionRate =
      submittedTasks.length > 0
        ? Math.round((onTimeSubmissions / submittedTasks.length) * 100)
        : 100;

    // Efficiency Rating based on points & utilization
    let efficiencyRating: DesignerProductivityMetrics['efficiency_rating'] = 'AVAILABLE';
    if (timeUtilizationRate > 105) {
      efficiencyRating = 'OVERLOAD';
    } else if (timeUtilizationRate >= 70 && pointsAchievementRate >= 65) {
      efficiencyRating = 'OPTIMAL';
    } else if (timeUtilizationRate >= 45 || totalPoints >= 5) {
      efficiencyRating = 'BALANCED';
    } else {
      efficiencyRating = 'AVAILABLE';
    }

    designerMetrics.push({
      user_id: picId,
      user_name: userName,
      user_initials: initials,
      role_name: roleName,
      team_type: tType,
      total_completed_tasks: completed.length,
      total_in_progress_tasks: inProgress.length,
      total_points: totalPoints,
      target_points: targetPoints,
      points_achievement_rate: pointsAchievementRate,
      capacity_hours: baselineCapacityHours,
      total_turnaround_hours: totalTurnaroundHours,
      avg_turnaround_hours: avgTurnaroundHours,
      total_effective_hours: totalEffectiveHours,
      avg_effective_hours: avgEffectiveHours,
      avg_design_duration_minutes: avgDesignDurationMinutes,
      avg_design_duration_formatted: avgDesignDurationFormatted,
      on_time_submission_rate: onTimeSubmissionRate,
      active_design_hours: activeDesignHours,
      review_wait_hours: reviewWaitHours,
      idle_hours: idleHours,
      wasted_hours: wastedHours,
      total_revision_count: totalRevisionCount,
      total_revision_hours: totalRevisionHours,
      first_time_approval_rate: firstTimeApprovalRate,
      points_per_working_hour: pointsPerWorkingHour,
      hours_per_point: hoursPerPoint,
      time_utilization_rate: timeUtilizationRate,
      efficiency_rating: efficiencyRating,
      rank: 0,
      tasks: pRecords.sort(
        (a, b) => new Date(b.assigned_at).getTime() - new Date(a.assigned_at).getTime()
      ),
    });
  });

  // Sort by total points descending, then by points per hour
  designerMetrics.sort((a, b) => {
    if (b.total_points !== a.total_points) return b.total_points - a.total_points;
    return b.points_per_working_hour - a.points_per_working_hour;
  });

  // Assign ranks
  designerMetrics.forEach((d, idx) => {
    d.rank = idx + 1;
  });

  // 4. Calculate Summary KPIs
  const totalTeamPoints = Number(
    designerMetrics.reduce((acc, d) => acc + d.total_points, 0).toFixed(1)
  );
  const targetTeamPoints = Number(
    designerMetrics.reduce((acc, d) => acc + d.target_points, 0).toFixed(1)
  );
  const totalCompletedTasks = designerMetrics.reduce((acc, d) => acc + d.total_completed_tasks, 0);
  const totalActiveTasks = designerMetrics.reduce((acc, d) => acc + d.total_in_progress_tasks, 0);
  const totalTurnaroundAll = designerMetrics.reduce((acc, d) => acc + d.total_turnaround_hours, 0);
  const totalEffectiveAll = Number(
    designerMetrics.reduce((acc, d) => acc + d.total_effective_hours, 0).toFixed(1)
  );
  const totalRevisionAll = Number(
    designerMetrics.reduce((acc, d) => acc + d.total_revision_hours, 0).toFixed(1)
  );
  const totalIdleAll = Number(
    designerMetrics.reduce((acc, d) => acc + d.idle_hours, 0).toFixed(1)
  );
  const totalWastedAll = Number(
    designerMetrics.reduce((acc, d) => acc + d.wasted_hours, 0).toFixed(1)
  );
  const totalCapacityAll = designerMetrics.length * baselineCapacityHours;

  const completedTaskRecords = filteredRecords.filter((r) => r.is_completed);
  const avgTurnaroundHours =
    totalCompletedTasks > 0 ? Number((totalTurnaroundAll / totalCompletedTasks).toFixed(1)) : 0;

  const avgEffectiveHours =
    completedTaskRecords.length > 0
      ? Number(
          (
            completedTaskRecords.reduce((acc, r) => acc + r.effective_working_hours, 0) /
            completedTaskRecords.length
          ).toFixed(1)
        )
      : 0;

  const avgActiveProductionHours =
    completedTaskRecords.length > 0
      ? Number(
          (
            completedTaskRecords.reduce((acc, r) => acc + r.active_production_hours, 0) /
            completedTaskRecords.length
          ).toFixed(1)
        )
      : 0;

  const avgReviewWaitHours =
    completedTaskRecords.length > 0
      ? Number(
          (
            completedTaskRecords.reduce((acc, r) => acc + r.review_wait_hours, 0) /
            completedTaskRecords.length
          ).toFixed(1)
        )
      : 0;

  const avgRevisionHours =
    totalCompletedTasks > 0 ? Number((totalRevisionAll / totalCompletedTasks).toFixed(1)) : 0;

  const zeroRevTasksCount = completedTaskRecords.filter((r) => r.revision_count === 0).length;
  const firstTimeRightRate =
    completedTaskRecords.length > 0
      ? Math.round((zeroRevTasksCount / completedTaskRecords.length) * 100)
      : 100;

  const overallPointsPerHour =
    totalEffectiveAll > 0 ? Number((totalTeamPoints / totalEffectiveAll).toFixed(2)) : 0;

  const avgTimeUtilizationRate =
    designerMetrics.length > 0
      ? Number(
          (
            designerMetrics.reduce((acc, d) => acc + d.time_utilization_rate, 0) /
            designerMetrics.length
          ).toFixed(1)
        )
      : 0;

  const allSubmittedTasks = filteredRecords.filter((r) => r.is_submitted || r.is_completed);
  const overallDesignDurationMinutes = allSubmittedTasks.reduce(
    (acc, r) => acc + (r.design_duration_minutes || 0),
    0
  );
  const summaryAvgDesignMinutes =
    allSubmittedTasks.length > 0
      ? Math.round(overallDesignDurationMinutes / allSubmittedTasks.length)
      : 0;
  const summaryAvgDesignFormatted = formatFriendlyMinutes(summaryAvgDesignMinutes);

  const overallOnTimeSubmissions = allSubmittedTasks.filter(
    (r) => !r.design_over_minutes || r.design_over_minutes <= 0
  ).length;
  const overallOnTimeRate =
    allSubmittedTasks.length > 0
      ? Math.round((overallOnTimeSubmissions / allSubmittedTasks.length) * 100)
      : 100;

  const periodLabel =
    week === 'LAST_7_DAYS'
      ? '1 Minggu Terakhir (Basis 40 Jam Kerja / 8j×5h)'
      : month !== 'all'
      ? `${MONTH_NAMES_ID[Number(month) - 1] || 'Bulan'} ${year !== 'all' ? year : ''} ${
          week !== 'all' ? `(${week} - Basis 40 Jam)` : '(1 Bulan - Basis 160 Jam)'
        }`
      : `Semua Periode ${year !== 'all' ? year : ''}`;

  const summaryKPIs: ProductivitySummaryKPIs = {
    period_label: periodLabel.trim(),
    team_type: teamType,
    total_team_points: totalTeamPoints,
    target_team_points: targetTeamPoints,
    total_completed_tasks: totalCompletedTasks,
    total_active_tasks: totalActiveTasks,
    avg_design_duration_minutes: summaryAvgDesignMinutes,
    avg_design_duration_formatted: summaryAvgDesignFormatted,
    overall_on_time_submission_rate: overallOnTimeRate,
    avg_turnaround_hours: avgTurnaroundHours,
    avg_effective_hours: avgEffectiveHours,
    avg_active_production_hours: avgActiveProductionHours,
    avg_review_wait_hours: avgReviewWaitHours,
    avg_revision_hours: avgRevisionHours,
    total_capacity_hours: totalCapacityAll,
    total_effective_hours: totalEffectiveAll,
    total_idle_hours: totalIdleAll,
    total_wasted_hours: totalWastedAll,
    first_time_right_rate: firstTimeRightRate,
    overall_points_per_hour: overallPointsPerHour,
    avg_time_utilization_rate: avgTimeUtilizationRate,
    active_designers_count: designerMetrics.length,
  };

  return {
    designerMetrics,
    summaryKPIs,
    allTaskRecords: filteredRecords,
  };
}

/**
 * Generates CSV content from productivity metrics for download.
 */
export function generateProductivityCSV(
  designers: DesignerProductivityMetrics[],
  tasks: ProductivityTaskRecord[],
  summary: ProductivitySummaryKPIs
): string {
  const lines: string[] = [];

  // Title & Header
  lines.push(`"LAPORAN PRODUCTIVITY & TIME TRACKER TIM GD & MOTION"`);
  lines.push(`"Periode","${summary.period_label}"`);
  lines.push(`"Filter Tim","${summary.team_type}"`);
  lines.push(`"Total Poin Selesai","${summary.total_team_points}"`);
  lines.push(`"Target Poin Tim","${summary.target_team_points}"`);
  lines.push(`"Total Task Selesai","${summary.total_completed_tasks}"`);
  lines.push(`"Rata-rata Jam Kerja Efektif / Task (Basis 8j/hari)","${summary.avg_effective_hours}"`);
  lines.push(`"Rata-rata Turnaround Kalender (Jam)","${summary.avg_turnaround_hours}"`);
  lines.push(`"Total Jam Kerja Efektif Terpakai","${summary.total_effective_hours}"`);
  lines.push(`"Total Jam Kosong / Idle","${summary.total_idle_hours}"`);
  lines.push(`"Rata-rata Poin per Jam Kerja","${summary.overall_points_per_hour}"`);
  lines.push(`"Rata-rata Utilisasi Waktu","${summary.avg_time_utilization_rate}%"`);
  lines.push('');

  // Section 1: Leaderboard Ringkasan Desainer
  lines.push(`"RINGKASAN PERFORMA & AUDIT JAM KERJA ANGGOTA TIM"`);
  lines.push(
    [
      '"Peringkat"',
      '"Nama Anggota"',
      '"Peran"',
      '"Tim"',
      '"Total Poin (Pts)"',
      '"Target Poin"',
      '"Pencapaian Poin (%)"',
      '"Task Selesai"',
      '"Task Berjalan"',
      '"Kapasitas Jam Kerja"',
      '"Jam Kerja Efektif (8j/hari)"',
      '"Jam Produksi Murni"',
      '"Jam Revisi"',
      '"Jam Tunggu Review"',
      '"Jam Kosong / Idle"',
      '"Poin / Jam Kerja"',
      '"Utilisasi Waktu (%)"',
      '"Status Efisiensi"',
    ].join(',')
  );

  designers.forEach((d) => {
    lines.push(
      [
        d.rank,
        `"${d.user_name}"`,
        `"${d.role_name}"`,
        `"${d.team_type}"`,
        d.total_points,
        d.target_points,
        `"${d.points_achievement_rate}%"`,
        d.total_completed_tasks,
        d.total_in_progress_tasks,
        d.capacity_hours,
        d.total_effective_hours,
        d.active_design_hours,
        d.total_revision_hours,
        d.review_wait_hours,
        d.idle_hours,
        d.points_per_working_hour,
        `"${d.time_utilization_rate}%"`,
        `"${d.efficiency_rating}"`,
      ].join(',')
    );
  });

  lines.push('');

  // Section 2: Log Rincian Task
  lines.push(`"RINCIAN LOG WAKTU TASK (DITUGASKAN S/D APPROVED)"`);
  lines.push(
    [
      '"Kode Task"',
      '"Judul / Konten"',
      '"Pipeline"',
      '"Tim"',
      '"PIC"',
      '"Klien"',
      '"Kampanye"',
      '"Tingkat Kesulitan"',
      '"Poin (Pts)"',
      '"Target Jam Ideal"',
      '"Status"',
      '"Waktu Ditugaskan"',
      '"Waktu Disetujui"',
      '"Jam Kerja Efektif (8j/hari)"',
      '"Jam Produksi PIC"',
      '"Jam Tunggu Review"',
      '"Durasi Kalender (Jam)"',
      '"Jumlah Revisi"',
      '"Jam Revisi"',
      '"Evaluasi Kecepatan"',
      '"Link Aset Final"',
    ].join(',')
  );

  tasks.forEach((t) => {
    lines.push(
      [
        `"${t.task_code}"`,
        `"${(t.title || '').replace(/"/g, '""')}"`,
        `"${t.pipeline}"`,
        `"${t.team_type}"`,
        `"${t.pic_name}"`,
        `"${t.client_name}"`,
        `"${t.campaign_name}"`,
        `"${t.difficulty_label}"`,
        t.difficulty_points,
        t.target_hours,
        `"${t.status}"`,
        `"${t.assigned_at || '-'}"`,
        `"${t.approved_at || '-'}"`,
        t.effective_working_hours,
        t.active_production_hours,
        t.review_wait_hours,
        t.turnaround_hours,
        t.revision_count,
        t.revision_hours,
        `"${t.speed_status}"`,
        `"${t.final_asset_link || t.link_motion || '-'}"`,
      ].join(',')
    );
  });

  return lines.join('\n');
}
