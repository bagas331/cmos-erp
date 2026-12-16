// ============================================================
// CMOS - Operator Monitoring Business Logic (Pure Helpers)
// Centralized classification, AE-date week mapping, filtering,
// and summary statistics for Operator & Admin Asset Monitoring.
// ============================================================

import { OperatorTaskItem, RoleName, TaskWithRelations } from './types';
import {
  canUserMarkAssetUsed,
  getCalendarWeekKey,
  getCreativeTaskAeDate,
  getMotionTaskAeDate,
  isAssetMarkedUsed,
} from './archive-engine';
import { determineTaskPipeline } from './pipeline-router';

export type OperatorMonitoringPipeline = 'GD_MOCKUP' | 'GD_NON_MOCKUP' | 'MOTION';
export type OperatorMonitoringPipelineFilter = 'ALL' | OperatorMonitoringPipeline;
export type OperatorUsageFilter = 'ALL' | 'UNUSED' | 'USED';
export type OperatorWeekFilter = 'ALL' | 'W1' | 'W2' | 'W3' | 'W4';

export interface OperatorMonitoringFilters {
  pipeline?: OperatorMonitoringPipelineFilter;
  usage?: OperatorUsageFilter;
  brand?: string;
  week?: OperatorWeekFilter;
  includeArchived?: boolean;
  search?: string;
}

export interface PipelineBreakdownCounts {
  total: number;
  unused: number;
  used: number;
}

export interface OperatorMonitoringStats {
  total: number;
  unused: number;
  used: number;
  adoptionPct: number;
  archivedCount: number;
  byPipeline: Record<OperatorMonitoringPipeline, PipelineBreakdownCounts>;
}

/**
 * Only OPERATOR and ADMIN may access Operator Monitoring and toggle USED status.
 */
export function canAccessOperatorMonitoring(roleName?: RoleName | string | null): boolean {
  return canUserMarkAssetUsed(roleName);
}

/**
 * Normalizes an OperatorTaskItem into one of the three monitored pipelines:
 * GD_MOCKUP, GD_NON_MOCKUP (E-Commerce), or MOTION.
 */
export function getOperatorItemPipeline(item: OperatorTaskItem): OperatorMonitoringPipeline {
  if (item.source_type === 'MOTION' || item.pipeline_type === 'MOTION') {
    return 'MOTION';
  }
  if (item.pipeline_type === 'GD_NON_MOCKUP') {
    return 'GD_NON_MOCKUP';
  }
  if (item.pipeline_type === 'GD_MOCKUP') {
    return 'GD_MOCKUP';
  }
  if (item.raw_task) {
    const resolved = determineTaskPipeline(item.raw_task);
    if (resolved === 'GD_NON_MOCKUP') return 'GD_NON_MOCKUP';
  }
  return 'GD_MOCKUP';
}

export function getOperatorItemPipelineLabel(pipeline: OperatorMonitoringPipeline): string {
  switch (pipeline) {
    case 'GD_MOCKUP':
      return 'GD Mockup';
    case 'GD_NON_MOCKUP':
      return 'GD E-Commerce';
    case 'MOTION':
      return 'Motion';
  }
}

export function getOperatorItemPipelineHref(pipeline: OperatorMonitoringPipeline): string {
  switch (pipeline) {
    case 'GD_MOCKUP':
      return '/dashboard/tasks?pipeline=GD_MOCKUP';
    case 'GD_NON_MOCKUP':
      return '/dashboard/tasks?pipeline=GD_NON_MOCKUP';
    case 'MOTION':
      return '/dashboard/motion';
  }
}

export function isOperatorItemUsed(item: OperatorTaskItem): boolean {
  return isAssetMarkedUsed({
    operator_status: item.operator_status,
    used_at: item.used_at,
  });
}

export function isOperatorItemArchived(item: OperatorTaskItem): boolean {
  if (item.source_type === 'MOTION') {
    return Boolean(item.raw_motion?.is_archived);
  }
  return Boolean(item.raw_task?.is_archived);
}

export function getOperatorItemAeName(item: OperatorTaskItem): string {
  const rel = item.raw_task as TaskWithRelations | undefined;
  return rel?.created_by_name || (item.source_type === 'MOTION' && !item.raw_task ? 'Standalone' : 'AE');
}

export function getOperatorItemAeDateAndWeek(item: OperatorTaskItem): {
  aeDate: string | null;
  weekKey: 'W1' | 'W2' | 'W3' | 'W4';
  weekLabel: string;
} {
  let aeDate: string | null = null;
  if (item.source_type === 'MOTION') {
    if (item.raw_motion) {
      aeDate = getMotionTaskAeDate({
        ...item.raw_motion,
        parentTask: item.raw_task,
      });
    } else {
      aeDate = item.raw_task?.req_date || item.raw_task?.created_at || item.due_date || item.approved_at || null;
    }
  } else if (item.raw_task) {
    aeDate = getCreativeTaskAeDate(item.raw_task);
  } else {
    aeDate = item.due_date || item.approved_at || null;
  }

  const weekKey = getCalendarWeekKey(aeDate);
  const weekLabel = weekKey.replace('W', 'Week ');
  return { aeDate, weekKey, weekLabel };
}

/**
 * Filters and sorts approved Operator monitoring items (newest approved/updated first).
 */
export function filterOperatorMonitoringItems(
  items: OperatorTaskItem[],
  filters: OperatorMonitoringFilters
): OperatorTaskItem[] {
  const {
    pipeline = 'ALL',
    usage = 'ALL',
    brand = 'ALL',
    week = 'ALL',
    includeArchived = false,
    search = '',
  } = filters;

  const q = search.trim().toLowerCase();

  return items
    .filter((item) => {
      if (!includeArchived && isOperatorItemArchived(item)) {
        return false;
      }

      const itemPipeline = getOperatorItemPipeline(item);
      if (pipeline !== 'ALL' && itemPipeline !== pipeline) {
        return false;
      }

      const used = isOperatorItemUsed(item);
      if (usage === 'USED' && !used) return false;
      if (usage === 'UNUSED' && used) return false;

      if (brand !== 'ALL' && item.client_name !== brand) {
        return false;
      }

      if (week !== 'ALL') {
        const { weekKey } = getOperatorItemAeDateAndWeek(item);
        if (weekKey !== week) return false;
      }

      if (q) {
        const aeName = getOperatorItemAeName(item).toLowerCase();
        const haystack = [
          item.task_code,
          item.client_name,
          item.campaign_name,
          item.title,
          item.platform,
          item.content_type_name || '',
          item.designer_or_motion_pic_name || '',
          item.used_by_name || '',
          item.usage_notes || '',
          aeName,
          getOperatorItemPipelineLabel(itemPipeline),
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }

      return true;
    })
    .sort((a, b) => {
      const timeA = new Date(a.used_at || a.approved_at || 0).getTime();
      const timeB = new Date(b.used_at || b.approved_at || 0).getTime();
      return timeB - timeA;
    });
}

/**
 * Computes summary KPI and per-pipeline breakdown statistics for Operator Monitoring.
 */
export function computeOperatorMonitoringStats(
  items: OperatorTaskItem[],
  includeArchived = false
): OperatorMonitoringStats {
  const archivedCount = items.filter((item) => isOperatorItemArchived(item)).length;
  const scoped = includeArchived ? items : items.filter((item) => !isOperatorItemArchived(item));

  const byPipeline: Record<OperatorMonitoringPipeline, PipelineBreakdownCounts> = {
    GD_MOCKUP: { total: 0, unused: 0, used: 0 },
    GD_NON_MOCKUP: { total: 0, unused: 0, used: 0 },
    MOTION: { total: 0, unused: 0, used: 0 },
  };

  let used = 0;
  let unused = 0;

  for (const item of scoped) {
    const pipeline = getOperatorItemPipeline(item);
    const isUsed = isOperatorItemUsed(item);
    byPipeline[pipeline].total += 1;
    if (isUsed) {
      byPipeline[pipeline].used += 1;
      used += 1;
    } else {
      byPipeline[pipeline].unused += 1;
      unused += 1;
    }
  }

  const total = scoped.length;
  const adoptionPct = total > 0 ? Math.round((used / total) * 100) : 0;

  return {
    total,
    unused,
    used,
    adoptionPct,
    archivedCount,
    byPipeline,
  };
}
