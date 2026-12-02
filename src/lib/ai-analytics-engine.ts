// ============================================================
// CMOS - Professional Data Analyst Engine (Read-Only)
// Provides deterministic multi-dimensional KPI aggregation,
// bottleneck diagnostics, MoM trend comparisons, rework analysis,
// productivity benchmarks, and operator asset adoption analytics.
// ============================================================

import {
  getAllTasksWithRelations,
  getMotionTasks,
  getUsers,
  getClients,
  getOperatorTaskItems,
  unpackRevisionData,
} from '@/lib/supabase-store';
import { executeTursoQuery } from '@/lib/turso';
import { determineTaskPipeline } from '@/lib/pipeline-router';
import { getDueWeekPartition, isTaskOverdue } from '@/lib/archive-engine';
import {
  calculateTeamProductivity,
} from '@/lib/productivity-engine';
import { fetchGoogleSheetsCampaignData } from '@/lib/google-sheets-adapter';
import {
  isTaskActive,
  isTaskArchived,
  isTaskDone,
  isTaskPostponedOrCancelled,
  isMotionActive,
  isMotionArchived,
  isMotionDone,
  isMotionPostponedOrCancelled,
} from '@/lib/task-status';
import { DIFFICULTY_WEIGHTS, MOTION_DIFFICULTY_WEIGHTS } from '@/lib/constants';
import {
  DesignDifficulty,
  MotionTask,
  OperatorTaskItem,
  TaskWithRelations,
} from '@/lib/types';

export type AnalyticsPipelineScope = 'ALL' | 'STRATEGIC' | 'GD_MOCKUP' | 'GD_NON_MOCKUP' | 'MOTION';
export type AnalyticsGroupBy =
  | 'pipeline'
  | 'campaign'
  | 'client'
  | 'platform'
  | 'content_type'
  | 'week'
  | 'studio'
  | 'pic'
  | 'sla';

export function extractYearMonth(dateStr: string | null | undefined): { year: number; month: number } | null {
  if (!dateStr) return null;
  const clean = String(dateStr).trim();
  const match = clean.match(/^(\d{4})-(\d{2})/);
  if (match) {
    return { year: parseInt(match[1], 10), month: parseInt(match[2], 10) };
  }
  const parsed = new Date(clean);
  if (isNaN(parsed.getTime())) return null;
  return { year: parsed.getFullYear(), month: parsed.getMonth() + 1 };
}

export function matchesYearMonth(
  dateCandidates: (string | null | undefined)[],
  year?: number,
  month?: number
): boolean {
  if (!year && !month) return true;
  const firstValid = dateCandidates.find((d) => Boolean(d && String(d).trim()));
  const ym = extractYearMonth(firstValid);
  if (!ym) return false;
  if (year && ym.year !== Number(year)) return false;
  if (month && ym.month !== Number(month)) return false;
  return true;
}

export function isStandaloneMotionParent(task: TaskWithRelations): boolean {
  return (
    task.pipeline_type === 'MOTION' ||
    String(task.task_code || '').toUpperCase().startsWith('MOT-') ||
    String(task.task_source || '').toUpperCase() === 'EXTERNAL_BRIEF'
  );
}

export function resolveCreativePipeline(task: TaskWithRelations): 'STRATEGIC' | 'GD_MOCKUP' | 'GD_NON_MOCKUP' | 'MOTION' {
  if (isStandaloneMotionParent(task)) return 'MOTION';
  if (task.pipeline_type && ['STRATEGIC', 'GD_MOCKUP', 'GD_NON_MOCKUP'].includes(task.pipeline_type)) {
    return task.pipeline_type;
  }
  return determineTaskPipeline(task);
}

export function resolveMotionDueDate(mt: MotionTask, parentTask?: TaskWithRelations): string | null {
  return mt.due_date || mt.apply_date || mt.period_end || parentTask?.due_date || null;
}

export function resolveDesignWeight(rawDiff?: string | null): number {
  const upper = String(rawDiff || '').toUpperCase();
  if (upper === 'LIGHT') return DIFFICULTY_WEIGHTS.LOW;
  if (upper === 'HARD') return DIFFICULTY_WEIGHTS.HIGH;
  if (upper in DIFFICULTY_WEIGHTS) {
    return DIFFICULTY_WEIGHTS[upper as DesignDifficulty];
  }
  return 2.5;
}

function pct(numerator: number, denominator: number): number {
  if (!denominator || denominator <= 0) return 0;
  return Number(((numerator / denominator) * 100).toFixed(1));
}

function round1(val: number): number {
  return Number(val.toFixed(1));
}

function round2(val: number): number {
  return Number(val.toFixed(2));
}

function daysBetween(olderIso?: string | null, newerDate = new Date()): number | null {
  if (!olderIso) return null;
  const d = new Date(olderIso);
  if (isNaN(d.getTime())) return null;
  return Math.max(0, Math.floor((newerDate.getTime() - d.getTime()) / (1000 * 60 * 60 * 24)));
}

interface UnifiedAnalyticsItem {
  kind: 'CREATIVE' | 'MOTION';
  task_code: string;
  pipeline: 'STRATEGIC' | 'GD_MOCKUP' | 'GD_NON_MOCKUP' | 'MOTION';
  campaign: string;
  client: string;
  platform: string;
  content_type: string;
  studio: string;
  pic: string;
  stage_status: string;
  due_date: string | null;
  week_partition: string;
  req_qty: number;
  output_qty: number;
  is_active: boolean;
  is_done: boolean;
  is_archived: boolean;
  is_cancelled_or_postponed: boolean;
  is_overdue: boolean;
  overdue_days: number;
  age_days: number;
  revisions: number;
  points: number;
  sla: string | null;
  sla_working_days: number | null;
}

function buildUnifiedItems(
  allTasks: TaskWithRelations[],
  allMotions: MotionTask[],
  userMap: Map<string, string>,
  clientMap: Map<string, string>,
  options: {
    year?: number;
    month?: number;
    pipelineScope: AnalyticsPipelineScope;
    includeArchived: boolean;
  }
): UnifiedAnalyticsItem[] {
  const taskMap = new Map(allTasks.map((t) => [t.id, t]));
  const items: UnifiedAnalyticsItem[] = [];
  const today = new Date();
  const todayIso = today.toISOString().split('T')[0];

  // Creative tasks (STRATEGIC, GD_MOCKUP, GD_NON_MOCKUP) — exclude standalone MOT-* parent containers
  if (options.pipelineScope !== 'MOTION') {
    for (const t of allTasks) {
      if (isStandaloneMotionParent(t)) continue;
      const pipeline = resolveCreativePipeline(t);
      if (pipeline === 'MOTION') continue;
      if (options.pipelineScope !== 'ALL' && pipeline !== options.pipelineScope) continue;
      const archived = isTaskArchived(t);
      if (!options.includeArchived && archived) continue;

      if (!matchesYearMonth([t.due_date, t.req_date, t.approved_at, t.created_at], options.year, options.month)) {
        continue;
      }

      const active = isTaskActive(t);
      const done = isTaskDone(t);
      const cancelled = isTaskPostponedOrCancelled(t);
      const overdue = active && isTaskOverdue(t.due_date, t.status_design, todayIso);
      const overdueDays = overdue && t.due_date ? (daysBetween(t.due_date, today) || 0) : 0;
      const ageDays = daysBetween(t.req_date || t.created_at, today) || 0;

      const picName =
        pipeline === 'STRATEGIC'
          ? t.strat_pic_name || 'Unassigned'
          : t.design_pic_name || 'Unassigned';

      const stageStatus = pipeline === 'STRATEGIC' ? `STRAT_${t.status_strat}` : t.status_design;
      const revisions =
        pipeline === 'STRATEGIC'
          ? Number(t.strat_revision_count || 0)
          : Number(t.design_revision_count || 0) + Number(t.strat_revision_count || 0);

      items.push({
        kind: 'CREATIVE',
        task_code: t.task_code,
        pipeline,
        campaign: t.campaign_name || 'BAU',
        client: t.client_name || 'Unknown Brand',
        platform: t.platform || 'OTHER',
        content_type: t.content_type_name || 'Unknown',
        studio: '-',
        pic: picName,
        stage_status: stageStatus,
        due_date: t.due_date || null,
        week_partition: getDueWeekPartition(t.due_date),
        req_qty: Number(t.req_qty || 1),
        output_qty: Number(t.output_qty || 0),
        is_active: active,
        is_done: done,
        is_archived: archived,
        is_cancelled_or_postponed: cancelled,
        is_overdue: overdue,
        overdue_days: overdueDays,
        age_days: ageDays,
        revisions,
        points: resolveDesignWeight(t.design_difficulty),
        sla: t.operational_excellence || null,
        sla_working_days:
          typeof t.sla_working_days === 'number' ? t.sla_working_days : null,
      });
    }
  }

  // Motion tasks
  if (options.pipelineScope === 'ALL' || options.pipelineScope === 'MOTION') {
    for (const m of allMotions) {
      const parent = m.task_id ? taskMap.get(m.task_id) : undefined;
      if (parent && (parent.pipeline_type === 'GD_NON_MOCKUP' || parent.task_source === 'ECOMMERCE')) {
        continue;
      }
      const archived = isMotionArchived(m);
      if (!options.includeArchived && archived) continue;

      const effectiveDue = resolveMotionDueDate(m, parent);
      if (!matchesYearMonth([effectiveDue, m.approved_at, m.created_at], options.year, options.month)) {
        continue;
      }

      const active = isMotionActive(m);
      const done = isMotionDone(m);
      const cancelled = isMotionPostponedOrCancelled(m);
      const overdue = active && isTaskOverdue(effectiveDue, m.status_motion, todayIso);
      const overdueDays = overdue && effectiveDue ? (daysBetween(effectiveDue, today) || 0) : 0;
      const ageDays = daysBetween(m.assigned_at || m.created_at, today) || 0;

      const clientName =
        parent?.client_name ||
        (m.client_id ? clientMap.get(String(m.client_id)) : undefined) ||
        'Unknown Brand';
      const picName = m.motion_pic_id ? userMap.get(m.motion_pic_id) || 'Unknown' : 'Unassigned';
      const taskCode = parent?.task_code || `MOT-${m.id.slice(0, 8).toUpperCase()}`;

      items.push({
        kind: 'MOTION',
        task_code: taskCode,
        pipeline: 'MOTION',
        campaign: m.campaign_type || parent?.campaign_name || 'BAU',
        client: clientName,
        platform: m.platform || parent?.platform || 'OTHER',
        content_type: m.motion_type || parent?.content_type_name || 'Motion Video',
        studio: m.studio || 'Unspecified',
        pic: picName,
        stage_status: `MOTION_${m.status_motion}`,
        due_date: effectiveDue,
        week_partition: getDueWeekPartition(effectiveDue),
        req_qty: 1,
        output_qty: done ? 1 : 0,
        is_active: active,
        is_done: done,
        is_archived: archived,
        is_cancelled_or_postponed: cancelled,
        is_overdue: overdue,
        overdue_days: overdueDays,
        age_days: ageDays,
        revisions: Number(m.motion_revision_count || 0),
        points: MOTION_DIFFICULTY_WEIGHTS[m.motion_difficulty] || 3.0,
        sla: null,
        sla_working_days: null,
      });
    }
  }

  return items;
}

function summarizeItemBucket(items: UnifiedAnalyticsItem[]) {
  const total = items.length;
  const active = items.filter((i) => i.is_active).length;
  const done = items.filter((i) => i.is_done).length;
  const archived = items.filter((i) => i.is_archived).length;
  const postponedOrCancelled = items.filter((i) => i.is_cancelled_or_postponed).length;
  const overdue = items.filter((i) => i.is_overdue).length;

  const nonCancelled = Math.max(0, total - postponedOrCancelled);
  const doneItems = items.filter((i) => i.is_done);
  const firstPassDone = doneItems.filter((i) => i.revisions === 0).length;

  const totalRevisions = items.reduce((s, i) => s + i.revisions, 0);
  const revisedCount = items.filter((i) => i.revisions > 0).length;

  const totalReqQty = items.reduce((s, i) => s + i.req_qty, 0);
  const totalOutQty = items.reduce((s, i) => s + i.output_qty, 0);

  const slaItems = items.filter((i) => Boolean(i.sla));
  const slaExcellence = slaItems.filter((i) => i.sla === 'EXCELLENCE').length;
  const slaGood = slaItems.filter((i) => i.sla === 'GOOD').length;
  const slaBad = slaItems.filter((i) => i.sla === 'BAD').length;
  const slaDaysArr = items
    .map((i) => i.sla_working_days)
    .filter((v): v is number => v !== null && !isNaN(v));

  return {
    total_requests: total,
    active_count: active,
    done_count: done,
    archived_count: archived,
    postponed_or_cancelled_count: postponedOrCancelled,
    completion_rate_pct: pct(done, nonCancelled),
    overdue_count: overdue,
    overdue_rate_pct: pct(overdue, active),
    total_req_qty: totalReqQty,
    total_output_qty: totalOutQty,
    output_fulfillment_pct: pct(totalOutQty, totalReqQty),
    total_points: round1(items.reduce((s, i) => s + i.points, 0)),
    rework_metrics: {
      total_revisions: totalRevisions,
      tasks_with_revisions: revisedCount,
      rework_rate_pct: pct(revisedCount, total),
      avg_revisions_per_task: total > 0 ? round2(totalRevisions / total) : 0,
      first_pass_yield_pct: doneItems.length > 0 ? pct(firstPassDone, doneItems.length) : 0,
    },
    sla_metrics: {
      evaluated_count: slaItems.length,
      EXCELLENCE: slaExcellence,
      GOOD: slaGood,
      BAD: slaBad,
      on_sla_pass_rate_pct: pct(slaExcellence + slaGood, slaItems.length),
      excellence_rate_pct: pct(slaExcellence, slaItems.length),
      avg_sla_working_days:
        slaDaysArr.length > 0
          ? round2(slaDaysArr.reduce((a, b) => a + b, 0) / slaDaysArr.length)
          : null,
    },
  };
}

function getGroupKey(item: UnifiedAnalyticsItem, groupBy: AnalyticsGroupBy): string {
  switch (groupBy) {
    case 'pipeline':
      return item.pipeline;
    case 'campaign':
      return item.campaign;
    case 'client':
      return item.client;
    case 'platform':
      return item.platform;
    case 'content_type':
      return item.content_type;
    case 'week':
      return item.week_partition;
    case 'studio':
      return item.studio;
    case 'pic':
      return item.pic;
    case 'sla':
      return item.sla || 'NOT_EVALUATED';
  }
}

export async function analyzeOperationalKpis(args: {
  year?: number;
  month?: number;
  pipeline_type?: string;
  group_by?: string;
  include_archived?: boolean;
  compare_previous_month?: boolean;
}) {
  const year = args.year ? Number(args.year) : undefined;
  const month = args.month ? Number(args.month) : undefined;
  const rawPipe = String(args.pipeline_type || 'ALL').toUpperCase();
  const pipelineScope: AnalyticsPipelineScope = (
    ['ALL', 'STRATEGIC', 'GD_MOCKUP', 'GD_NON_MOCKUP', 'MOTION'].includes(rawPipe)
      ? rawPipe
      : 'ALL'
  ) as AnalyticsPipelineScope;
  const rawGroup = String(args.group_by || 'pipeline').toLowerCase();
  const groupBy: AnalyticsGroupBy = (
    ['pipeline', 'campaign', 'client', 'platform', 'content_type', 'week', 'studio', 'pic', 'sla'].includes(rawGroup)
      ? rawGroup
      : 'pipeline'
  ) as AnalyticsGroupBy;
  const includeArchived = args.include_archived !== false;

  const [allTasks, allMotions, allUsers, allClients, revRes] = await Promise.all([
    getAllTasksWithRelations(),
    getMotionTasks(),
    getUsers(),
    getClients(),
    executeTursoQuery({
      table: 'task_revisions',
      op: 'select',
      orders: [{ column: 'created_at', ascending: false }],
      limitCount: 500,
    }),
  ]);

  const userMap = new Map(allUsers.map((u) => [u.id, u.full_name]));
  const clientMap = new Map(allClients.map((c) => [String(c.id), c.name]));

  const items = buildUnifiedItems(allTasks, allMotions, userMap, clientMap, {
    year,
    month,
    pipelineScope,
    includeArchived,
  });

  const kpiSummary = summarizeItemBucket(items);

  // Stage bottleneck analysis on active tasks
  const activeItems = items.filter((i) => i.is_active);
  const stageCounts = new Map<string, number>();
  for (const item of activeItems) {
    stageCounts.set(item.stage_status, (stageCounts.get(item.stage_status) || 0) + 1);
  }
  const activeStageDistribution = Array.from(stageCounts.entries())
    .map(([stage, count]) => ({
      stage,
      active_count: count,
      share_of_active_pct: pct(count, activeItems.length),
    }))
    .sort((a, b) => b.active_count - a.active_count);

  const agingBacklogTop = [...activeItems]
    .sort((a, b) => b.overdue_days - a.overdue_days || b.age_days - a.age_days)
    .slice(0, 10)
    .map((i) => ({
      task_code: i.task_code,
      pipeline: i.pipeline,
      client: i.client,
      pic: i.pic,
      stage_status: i.stage_status,
      due_date: i.due_date || '-',
      is_overdue: i.is_overdue,
      overdue_days: i.overdue_days,
      age_days: i.age_days,
      revisions: i.revisions,
    }));

  // Group-by breakdown
  const grouped = new Map<string, UnifiedAnalyticsItem[]>();
  for (const item of items) {
    const key = getGroupKey(item, groupBy);
    const list = grouped.get(key) || [];
    list.push(item);
    grouped.set(key, list);
  }

  const dimensionalBreakdown = Array.from(grouped.entries())
    .map(([dimensionValue, bucket]) => {
      const s = summarizeItemBucket(bucket);
      return {
        [groupBy]: dimensionValue,
        share_of_volume_pct: pct(s.total_requests, items.length),
        ...s,
      };
    })
    .sort((a, b) => b.total_requests - a.total_requests || b.overdue_count - a.overdue_count);

  // Revision reason distribution scoped to matching task codes
  const scopedCodes = new Set(items.map((i) => i.task_code));
  const taskIdToCode = new Map(allTasks.map((t) => [t.id, t.task_code]));
  const reasonCounts = new Map<string, number>();
  for (const r of (revRes.data || []) as Record<string, unknown>[]) {
    const unpacked = unpackRevisionData(r);
    const code = taskIdToCode.get(String(r.task_id || '')) || '';
    if (code && !scopedCodes.has(code)) continue;
    const cat = String(unpacked.reason_category || r.reason_category || 'OTHER').toUpperCase();
    reasonCounts.set(cat, (reasonCounts.get(cat) || 0) + 1);
  }
  const topRevisionReasons = Array.from(reasonCounts.entries())
    .map(([reason_category, count]) => ({ reason_category, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);

  // Productivity KPIs for matching period
  const prodStats = calculateTeamProductivity(
    allTasks.filter((t) => !isStandaloneMotionParent(t)),
    allMotions,
    allClients,
    allUsers,
    {
      year: year ? String(year) : 'all',
      month: month ? String(month).padStart(2, '0') : 'all',
      week: 'all',
      teamType: pipelineScope === 'MOTION' ? 'MOTION' : pipelineScope === 'GD_MOCKUP' || pipelineScope === 'GD_NON_MOCKUP' ? 'GD' : 'ALL',
    }
  );

  // Optional Month-over-Month comparison
  let momComparison: Record<string, unknown> | null = null;
  const shouldCompare = args.compare_previous_month === true && Boolean(month);
  if (shouldCompare && month) {
    const baseYear = year || new Date().getFullYear();
    const prevMonth = month === 1 ? 12 : month - 1;
    const prevYear = month === 1 ? baseYear - 1 : baseYear;
    const prevItems = buildUnifiedItems(allTasks, allMotions, userMap, clientMap, {
      year: prevYear,
      month: prevMonth,
      pipelineScope,
      includeArchived: true,
    });
    const prevSummary = summarizeItemBucket(prevItems);
    momComparison = {
      current_period: `${baseYear}-${String(month).padStart(2, '0')}`,
      previous_period: `${prevYear}-${String(prevMonth).padStart(2, '0')}`,
      current: {
        total_requests: kpiSummary.total_requests,
        done_count: kpiSummary.done_count,
        completion_rate_pct: kpiSummary.completion_rate_pct,
        rework_rate_pct: kpiSummary.rework_metrics.rework_rate_pct,
        on_sla_pass_rate_pct: kpiSummary.sla_metrics.on_sla_pass_rate_pct,
      },
      previous: {
        total_requests: prevSummary.total_requests,
        done_count: prevSummary.done_count,
        completion_rate_pct: prevSummary.completion_rate_pct,
        rework_rate_pct: prevSummary.rework_metrics.rework_rate_pct,
        on_sla_pass_rate_pct: prevSummary.sla_metrics.on_sla_pass_rate_pct,
      },
      deltas: {
        volume_delta: kpiSummary.total_requests - prevSummary.total_requests,
        volume_change_pct:
          prevSummary.total_requests > 0
            ? round1(((kpiSummary.total_requests - prevSummary.total_requests) / prevSummary.total_requests) * 100)
            : null,
        completion_rate_pp_delta: round1(kpiSummary.completion_rate_pct - prevSummary.completion_rate_pct),
        rework_rate_pp_delta: round1(kpiSummary.rework_metrics.rework_rate_pct - prevSummary.rework_metrics.rework_rate_pct),
        sla_pass_rate_pp_delta: round1(
          kpiSummary.sla_metrics.on_sla_pass_rate_pct - prevSummary.sla_metrics.on_sla_pass_rate_pct
        ),
      },
    };
  }

  return {
    scope: {
      year: year ?? 'ALL',
      month: month ?? 'ALL',
      pipeline_type: pipelineScope,
      group_by: groupBy,
      include_archived: includeArchived,
      sample_size: items.length,
    },
    kpi_summary: kpiSummary,
    productivity_summary_kpis: prodStats.summaryKPIs,
    bottleneck_analysis: {
      top_bottleneck_stage: activeStageDistribution[0] || null,
      active_stage_distribution: activeStageDistribution,
      aging_and_overdue_top10: agingBacklogTop,
      top_revision_reasons: topRevisionReasons,
    },
    dimensional_breakdown: dimensionalBreakdown,
    mom_comparison: momComparison,
  };
}

export async function analyzeTeamProductivityMetrics(args: {
  year?: number;
  month?: number;
  week?: string;
  team_type?: string;
  member_name?: string;
}) {
  const [allTasks, allMotions, allClients, allUsers] = await Promise.all([
    getAllTasksWithRelations(),
    getMotionTasks(),
    getClients(),
    getUsers(),
  ]);

  const yearStr = args.year ? String(args.year) : 'all';
  const monthStr = args.month ? String(Number(args.month)).padStart(2, '0') : 'all';
  const rawWeek = String(args.week || 'all').toUpperCase();
  const weekStr = ['ALL', 'W1', 'W2', 'W3', 'W4', 'LAST_7_DAYS'].includes(rawWeek)
    ? rawWeek === 'ALL'
      ? 'all'
      : rawWeek
    : 'all';
  const rawTeam = String(args.team_type || 'ALL').toUpperCase();
  const teamType = (['ALL', 'GD', 'MOTION'].includes(rawTeam) ? rawTeam : 'ALL') as
    | 'ALL'
    | 'GD'
    | 'MOTION';

  const result = calculateTeamProductivity(
    allTasks.filter((t) => !isStandaloneMotionParent(t)),
    allMotions,
    allClients,
    allUsers,
    {
      year: yearStr,
      month: monthStr,
      week: weekStr,
      teamType,
      searchQuery: args.member_name ? String(args.member_name) : undefined,
    }
  );

  const ratingDist: Record<string, number> = {
    OPTIMAL: 0,
    BALANCED: 0,
    AVAILABLE: 0,
    OVERLOAD: 0,
  };
  for (const m of result.designerMetrics) {
    ratingDist[m.efficiency_rating] = (ratingDist[m.efficiency_rating] || 0) + 1;
  }

  return {
    scope: {
      year: yearStr,
      month: monthStr,
      week: weekStr,
      team_type: teamType,
      member_filter: args.member_name || null,
    },
    summary_kpis: result.summaryKPIs,
    efficiency_rating_distribution: ratingDist,
    members_count: result.designerMetrics.length,
    leaderboard: result.designerMetrics.map((m) => ({
      rank: m.rank,
      name: m.user_name,
      role: m.role_name,
      team_type: m.team_type,
      efficiency_rating: m.efficiency_rating,
      completed_tasks: m.total_completed_tasks,
      in_progress_tasks: m.total_in_progress_tasks,
      total_points: m.total_points,
      target_points: m.target_points,
      points_achievement_rate_pct: m.points_achievement_rate,
      avg_design_duration: m.avg_design_duration_formatted,
      on_time_submission_rate_pct: m.on_time_submission_rate,
      first_time_approval_rate_pct: m.first_time_approval_rate,
      total_revision_count: m.total_revision_count,
      effective_working_hours: m.total_effective_hours,
      active_design_hours: m.active_design_hours,
      review_wait_hours: m.review_wait_hours,
      wasted_hours: m.wasted_hours,
      idle_hours: m.idle_hours,
      time_utilization_rate_pct: m.time_utilization_rate,
      points_per_working_hour: m.points_per_working_hour,
    })),
  };
}

function isGenuineOperatorDeliverable(item: OperatorTaskItem): boolean {
  if (item.source_type === 'MOTION') {
    const st = String(item.raw_motion?.status_motion || '').toUpperCase();
    return (
      st === 'APPROVED' ||
      st === 'COMPLETED' ||
      Boolean(item.operator_id) ||
      Boolean(item.used_at) ||
      item.operator_status === 'IN_USE' ||
      item.operator_status === 'USED'
    );
  }
  const st = String(item.raw_task?.status_design || '').toUpperCase();
  return (
    st === 'DESIGN_APPROVED' ||
    st === 'TASK_CLOSED' ||
    Boolean(item.operator_id) ||
    Boolean(item.used_at) ||
    item.operator_status === 'IN_USE' ||
    item.operator_status === 'USED'
  );
}

export async function analyzeOperatorAndCampaignUsage(args: {
  source_type?: string;
  operator_status?: string;
  include_sheets_summary?: boolean;
}) {
  const allItems = await getOperatorTaskItems();
  const genuineItems = allItems.filter(isGenuineOperatorDeliverable);

  const srcFilter = String(args.source_type || 'ALL').toUpperCase();
  const statusFilter = String(args.operator_status || 'ALL').toUpperCase();

  const filtered = genuineItems.filter((item) => {
    if (srcFilter !== 'ALL' && item.source_type !== srcFilter) return false;
    if (statusFilter !== 'ALL' && item.operator_status !== statusFilter) return false;
    return true;
  });

  const readyCount = filtered.filter((i) => i.operator_status === 'READY').length;
  const inUseCount = filtered.filter((i) => i.operator_status === 'IN_USE').length;
  const usedCount = filtered.filter((i) => i.operator_status === 'USED').length;

  // Approval -> Used turnaround hours
  const turnaroundHours: number[] = [];
  for (const item of filtered) {
    if (item.approved_at && item.used_at) {
      const diff = (new Date(item.used_at).getTime() - new Date(item.approved_at).getTime()) / (1000 * 60 * 60);
      if (!isNaN(diff) && diff >= 0) turnaroundHours.push(diff);
    }
  }
  const avgAdoptionHours =
    turnaroundHours.length > 0
      ? round1(turnaroundHours.reduce((a, b) => a + b, 0) / turnaroundHours.length)
      : null;

  // Group by client and platform
  const byClient = new Map<string, { total: number; ready: number; in_use: number; used: number }>();
  for (const item of filtered) {
    const cur = byClient.get(item.client_name) || { total: 0, ready: 0, in_use: 0, used: 0 };
    cur.total++;
    if (item.operator_status === 'READY') cur.ready++;
    else if (item.operator_status === 'IN_USE') cur.in_use++;
    else if (item.operator_status === 'USED') cur.used++;
    byClient.set(item.client_name, cur);
  }

  let sheetsSummary: Record<string, unknown> | null = null;
  if (args.include_sheets_summary !== false) {
    try {
      const sheets = await fetchGoogleSheetsCampaignData({ forceRefresh: false });
      sheetsSummary = {
        connected: sheets.success,
        source: sheets.source,
        last_synced_at: sheets.lastSyncedAt,
        design_rows_count: sheets.totalRecordsDesign ?? (sheets.designRecords?.length || 0),
        motion_rows_count: sheets.totalRecordsMotion ?? (sheets.motionRecords?.length || 0),
        sheets_sla_summary: sheets.summary,
      };
    } catch (err: unknown) {
      sheetsSummary = {
        connected: false,
        note: err instanceof Error ? err.message : 'Google Sheets unavailable in current context',
      };
    }
  }

  return {
    scope: {
      source_type: srcFilter,
      operator_status: statusFilter,
      total_deliverables: filtered.length,
    },
    adoption_summary: {
      READY: readyCount,
      IN_USE: inUseCount,
      USED: usedCount,
      adoption_used_rate_pct: pct(usedCount, filtered.length),
      in_use_or_used_rate_pct: pct(inUseCount + usedCount, filtered.length),
      avg_approval_to_used_hours: avgAdoptionHours,
    },
    by_source_type: {
      GRAPHIC_DESIGN: filtered.filter((i) => i.source_type === 'GRAPHIC_DESIGN').length,
      MOTION: filtered.filter((i) => i.source_type === 'MOTION').length,
    },
    by_client: Array.from(byClient.entries())
      .map(([client, stats]) => ({
        client,
        ...stats,
        adoption_rate_pct: pct(stats.used, stats.total),
      }))
      .sort((a, b) => b.total - a.total),
    items: filtered.slice(0, 40).map((i) => ({
      task_code: i.task_code,
      source_type: i.source_type,
      client: i.client_name,
      campaign: i.campaign_name,
      platform: i.platform,
      operator_status: i.operator_status,
      operator_name: i.operator_name || '-',
      used_at: i.used_at ? i.used_at.split('T')[0] : '-',
      usage_notes: i.usage_notes || '-',
    })),
    google_sheets_campaign_usage: sheetsSummary,
  };
}
