// ============================================================
// CMOS - AI Assistant Read-Only Database Tool Engine
// Strictly read-only queries against CMOMS data store for Gemini Function Calling.
// ============================================================

import {
  getAllTasksWithRelations,
  getMotionTasks,
  getUsers,
  getClients,
  getContentTypes,
  getHolidays,
  getWeeklyIssues,
} from '@/lib/supabase-store';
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
import { isTaskOverdue } from '@/lib/archive-engine';
import { DIFFICULTY_WEIGHTS, MOTION_DIFFICULTY_WEIGHTS, ROLE_LABELS } from '@/lib/constants';
import { AiQueryTrace } from '@/lib/ai-assistant-types';
import { MotionTask, TaskWithRelations, User } from '@/lib/types';

export interface GeminiFunctionDeclaration {
  name: string;
  description: string;
  parameters: {
    type: 'OBJECT';
    properties: Record<
      string,
      {
        type: 'STRING' | 'NUMBER' | 'BOOLEAN';
        description: string;
        enum?: string[];
      }
    >;
    required?: string[];
  };
}

export const AI_TOOL_DECLARATIONS: GeminiFunctionDeclaration[] = [
  {
    name: 'get_overview_summary',
    description:
      'Get a high-level executive summary of CMOMS ERP: counts of creative tasks per pipeline (STRATEGIC, GD_MOCKUP, GD_NON_MOCKUP), motion tasks, active vs done vs archived, overdue items, SLA performance, active clients, and active team members. Use this for general summary questions.',
    parameters: {
      type: 'OBJECT',
      properties: {
        year: {
          type: 'NUMBER',
          description: 'Optional filter year (e.g., 2026). Omit for all years.',
        },
        month: {
          type: 'NUMBER',
          description: 'Optional filter month 1-12 (e.g., 11 for November). Omit for all months.',
        },
      },
    },
  },
  {
    name: 'query_creative_tasks',
    description:
      'Query creative tasks across Strategic, GD Mockup, and GD E-Commerce pipelines (read-only). Supports filtering by pipeline, status, client/brand, PIC designer/strategic/requester, platform, campaign, priority, overdue status, archive scope, year, month, and keyword search.',
    parameters: {
      type: 'OBJECT',
      properties: {
        pipeline_type: {
          type: 'STRING',
          description: 'Filter by pipeline: STRATEGIC, GD_MOCKUP, or GD_NON_MOCKUP.',
          enum: ['STRATEGIC', 'GD_MOCKUP', 'GD_NON_MOCKUP'],
        },
        status_design: {
          type: 'STRING',
          description:
            'Filter by design status (e.g. DESIGN_UNASSIGNED, DESIGN_ASSIGNED, DESIGN_IN_PROGRESS, DESIGN_SUBMITTED, DESIGN_REVISION, DESIGN_APPROVED, TASK_CLOSED, DESIGN_POSTPONE, DESIGN_CANCEL).',
        },
        status_strat: {
          type: 'STRING',
          description: 'Filter by strategic status (PENDING, IN_PROGRESS, REVIEW, REVISION, APPROVED).',
        },
        client_name: {
          type: 'STRING',
          description: 'Partial case-insensitive client/brand name match.',
        },
        pic_name: {
          type: 'STRING',
          description: 'Partial case-insensitive match for Design PIC, Strategic PIC, or Requester name.',
        },
        platform: {
          type: 'STRING',
          description: 'Platform filter: TIKTOK, SHOPEE, TOKOPEDIA, LAZADA, OTHER.',
        },
        campaign_name: {
          type: 'STRING',
          description: 'Partial case-insensitive campaign name match (e.g. BAU, PAYDAY, DD, SPECIAL).',
        },
        priority: {
          type: 'STRING',
          description: 'Priority filter: HIGH, MEDIUM, LOW.',
        },
        archived_scope: {
          type: 'STRING',
          description: 'Filter archive state: active (non-archived), archived (archived only), or all (default: all).',
          enum: ['active', 'archived', 'all'],
        },
        overdue_only: {
          type: 'BOOLEAN',
          description: 'If true, only return active tasks whose due_date has passed.',
        },
        year: {
          type: 'NUMBER',
          description: 'Optional year filter (e.g., 2026).',
        },
        month: {
          type: 'NUMBER',
          description: 'Optional month filter 1-12.',
        },
        search: {
          type: 'STRING',
          description: 'General keyword search across task_code, campaign_name, client_name, notes, and content_type.',
        },
        limit: {
          type: 'NUMBER',
          description: 'Maximum rows to return (default 50, max 100).',
        },
      },
    },
  },
  {
    name: 'query_motion_tasks',
    description:
      'Query Motion Pipeline tasks (read-only), including both linked and standalone motion tasks. Supports filtering by status_motion, client/brand, motion PIC, studio (Jakarta/Bandung), platform, campaign_type, overdue_only, archived_scope, year, month, and search.',
    parameters: {
      type: 'OBJECT',
      properties: {
        status_motion: {
          type: 'STRING',
          description: 'Motion status filter: QUEUED, IN_PROGRESS, SUBMITTED, REVISION, APPROVED, COMPLETED.',
          enum: ['QUEUED', 'IN_PROGRESS', 'SUBMITTED', 'REVISION', 'APPROVED', 'COMPLETED'],
        },
        client_name: {
          type: 'STRING',
          description: 'Partial case-insensitive client/brand name match.',
        },
        pic_name: {
          type: 'STRING',
          description: 'Partial case-insensitive Motion PIC name match.',
        },
        studio: {
          type: 'STRING',
          description: 'Studio filter: Jakarta or Bandung.',
        },
        platform: {
          type: 'STRING',
          description: 'Platform filter: TIKTOK, SHOPEE, TOKOPEDIA, LAZADA, OTHER.',
        },
        campaign_type: {
          type: 'STRING',
          description: 'Partial case-insensitive campaign type match.',
        },
        archived_scope: {
          type: 'STRING',
          description: 'Filter archive state: active, archived, or all (default: all).',
          enum: ['active', 'archived', 'all'],
        },
        overdue_only: {
          type: 'BOOLEAN',
          description: 'If true, only return active motion tasks whose due_date has passed.',
        },
        year: {
          type: 'NUMBER',
          description: 'Optional year filter (e.g., 2026).',
        },
        month: {
          type: 'NUMBER',
          description: 'Optional month filter 1-12.',
        },
        search: {
          type: 'STRING',
          description: 'Keyword search across task_code, notes, motion_type, client_name, and campaign.',
        },
        limit: {
          type: 'NUMBER',
          description: 'Maximum rows to return (default 50, max 100).',
        },
      },
    },
  },
  {
    name: 'get_team_workload_and_productivity',
    description:
      'Get read-only workload, capacity utilization, active task counts, completed task counts, points, and average revisions per team member (Designers, Motion PICs, Strategic PICs, etc.). Great for "siapa paling produktif", "beban kerja", "overload", or "kapasitas tim" questions.',
    parameters: {
      type: 'OBJECT',
      properties: {
        role: {
          type: 'STRING',
          description: 'Optional role filter: DESIGNER, MOTION_PIC, STRATEGIC_PIC, REQUESTER, TEAM_LEAD, ADMIN.',
        },
        member_name: {
          type: 'STRING',
          description: 'Optional partial case-insensitive team member name.',
        },
        year: {
          type: 'NUMBER',
          description: 'Optional year filter for completed tasks count (e.g., 2026).',
        },
        month: {
          type: 'NUMBER',
          description: 'Optional month filter 1-12 for completed tasks count.',
        },
      },
    },
  },
  {
    name: 'get_clients_and_content_types',
    description:
      'Get the list of clients/brands with their active, completed, overdue creative task counts and motion task counts, plus the list of content types.',
    parameters: {
      type: 'OBJECT',
      properties: {
        client_type: {
          type: 'STRING',
          description: 'Optional filter: INTERNAL or EXTERNAL.',
          enum: ['INTERNAL', 'EXTERNAL'],
        },
        search: {
          type: 'STRING',
          description: 'Optional case-insensitive client/brand name filter.',
        },
        include_content_types: {
          type: 'BOOLEAN',
          description: 'Whether to include the content_types master catalog (default false).',
        },
      },
    },
  },
  {
    name: 'get_holidays_and_issues',
    description:
      'Get official holidays calendar and weekly operational issues/blockers logged in CMOMS (read-only).',
    parameters: {
      type: 'OBJECT',
      properties: {
        year: {
          type: 'NUMBER',
          description: 'Optional year filter (e.g., 2026).',
        },
        month: {
          type: 'NUMBER',
          description: 'Optional month filter 1-12.',
        },
      },
    },
  },
];

function extractYearMonth(dateStr: string | null | undefined): { year: number; month: number } | null {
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

function matchesYearMonth(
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

function inferPipeline(task: TaskWithRelations): string {
  if (task.pipeline_type) return task.pipeline_type;
  if (task.requires_strategic_concept && task.status_strat !== 'NOT_REQUIRED') return 'STRATEGIC';
  if (task.task_source === 'ECOMMERCE' || task.is_mockup === false) return 'GD_NON_MOCKUP';
  return 'GD_MOCKUP';
}

function getMotionEffectiveDueDate(mt: MotionTask, parentTask?: TaskWithRelations): string | null {
  return mt.due_date || mt.apply_date || mt.period_end || parentTask?.due_date || null;
}

function sanitizeParams(args: Record<string, unknown>): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args || {})) {
    if (v !== undefined && v !== null && v !== '') {
      clean[k] = v;
    }
  }
  return clean;
}

export interface ToolExecutionResult {
  result: Record<string, unknown>;
  trace: AiQueryTrace;
}

export async function executeAiTool(
  toolName: string,
  rawArgs: Record<string, unknown> = {}
): Promise<ToolExecutionResult> {
  const startedAt = Date.now();
  const args = sanitizeParams(rawArgs);

  try {
    if (toolName === 'get_overview_summary') {
      const year = args.year ? Number(args.year) : undefined;
      const month = args.month ? Number(args.month) : undefined;

      const [allTasks, allMotions, allUsers, allClients] = await Promise.all([
        getAllTasksWithRelations(),
        getMotionTasks(),
        getUsers(),
        getClients(),
      ]);

      const taskMap = new Map(allTasks.map((t) => [t.id, t]));

      const filteredTasks = allTasks.filter((t) =>
        matchesYearMonth([t.due_date, t.req_date, t.approved_at, t.created_at], year, month)
      );
      const filteredMotions = allMotions.filter((m) => {
        const parent = m.task_id ? taskMap.get(m.task_id) : undefined;
        return matchesYearMonth(
          [getMotionEffectiveDueDate(m, parent), m.approved_at, m.created_at],
          year,
          month
        );
      });

      const pipelines = ['STRATEGIC', 'GD_MOCKUP', 'GD_NON_MOCKUP'] as const;
      const pipelineBreakdown = pipelines.map((p) => {
        const items = filteredTasks.filter((t) => inferPipeline(t) === p);
        const active = items.filter((t) => isTaskActive(t));
        const done = items.filter((t) => isTaskDone(t));
        const archived = items.filter((t) => isTaskArchived(t));
        const overdue = active.filter((t) => isTaskOverdue(t.due_date, t.status_design));
        return {
          pipeline: p,
          total: items.length,
          active: active.length,
          done: done.length,
          archived: archived.length,
          overdue: overdue.length,
        };
      });

      const motionActive = filteredMotions.filter((m) => isMotionActive(m));
      const motionDone = filteredMotions.filter((m) => isMotionDone(m));
      const motionArchived = filteredMotions.filter((m) => isMotionArchived(m));
      const motionOverdue = motionActive.filter((m) => {
        const parent = m.task_id ? taskMap.get(m.task_id) : undefined;
        return isTaskOverdue(getMotionEffectiveDueDate(m, parent), m.status_motion);
      });

      const slaEvaluated = filteredTasks.filter((t) => Boolean(t.operational_excellence));
      const slaCounts = {
        EXCELLENCE: slaEvaluated.filter((t) => t.operational_excellence === 'EXCELLENCE').length,
        GOOD: slaEvaluated.filter((t) => t.operational_excellence === 'GOOD').length,
        BAD: slaEvaluated.filter((t) => t.operational_excellence === 'BAD').length,
      };

      const activeUsers = allUsers.filter((u) => u.is_active !== false);
      const activeClients = allClients.filter((c) => c.is_active !== false);

      const data = {
        scope: { year: year ?? 'ALL', month: month ?? 'ALL' },
        pipelines: [
          ...pipelineBreakdown,
          {
            pipeline: 'MOTION',
            total: filteredMotions.length,
            active: motionActive.length,
            done: motionDone.length,
            archived: motionArchived.length,
            overdue: motionOverdue.length,
          },
        ],
        totals: {
          creative_tasks: filteredTasks.length,
          motion_tasks: filteredMotions.length,
          active_creative_tasks: filteredTasks.filter((t) => isTaskActive(t)).length,
          active_motion_tasks: motionActive.length,
          completed_creative_tasks: filteredTasks.filter((t) => isTaskDone(t)).length,
          completed_motion_tasks: motionDone.length,
          overdue_total:
            pipelineBreakdown.reduce((acc, p) => acc + p.overdue, 0) + motionOverdue.length,
          active_clients: activeClients.length,
          active_users: activeUsers.length,
        },
        sla_summary: slaCounts,
      };

      return {
        result: data,
        trace: {
          tool: toolName,
          label: 'Ringkasan Eksekutif & Pipeline CMOMS',
          params: args,
          rowCount: data.pipelines.length,
          durationMs: Date.now() - startedAt,
        },
      };
    }

    if (toolName === 'query_creative_tasks') {
      const allTasks = await getAllTasksWithRelations();
      const limit = Math.min(100, Math.max(1, Number(args.limit) || 50));
      const year = args.year ? Number(args.year) : undefined;
      const month = args.month ? Number(args.month) : undefined;
      const archivedScope = String(args.archived_scope || 'all').toLowerCase();

      let filtered = allTasks.filter((t) => {
        if (archivedScope === 'active' && isTaskArchived(t)) return false;
        if (archivedScope === 'archived' && !isTaskArchived(t)) return false;

        if (args.pipeline_type && inferPipeline(t) !== String(args.pipeline_type).toUpperCase()) {
          return false;
        }
        if (args.status_design && t.status_design !== String(args.status_design).toUpperCase()) {
          return false;
        }
        if (args.status_strat && t.status_strat !== String(args.status_strat).toUpperCase()) {
          return false;
        }
        if (args.platform && String(t.platform || '').toUpperCase() !== String(args.platform).toUpperCase()) {
          return false;
        }
        if (args.priority && String(t.priority || '').toUpperCase() !== String(args.priority).toUpperCase()) {
          return false;
        }
        if (args.client_name) {
          const needle = String(args.client_name).toLowerCase();
          if (!(t.client_name || '').toLowerCase().includes(needle)) return false;
        }
        if (args.campaign_name) {
          const needle = String(args.campaign_name).toLowerCase();
          if (!(t.campaign_name || '').toLowerCase().includes(needle)) return false;
        }
        if (args.pic_name) {
          const needle = String(args.pic_name).toLowerCase();
          const haystack = [
            t.design_pic_name,
            t.strat_pic_name,
            t.created_by_name,
            ...(t.strat_pic_names || []),
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          if (!haystack.includes(needle)) return false;
        }
        if (args.overdue_only === true) {
          if (!isTaskActive(t) || !isTaskOverdue(t.due_date, t.status_design)) return false;
        }
        if (!matchesYearMonth([t.due_date, t.req_date, t.approved_at, t.created_at], year, month)) {
          return false;
        }
        if (args.search) {
          const q = String(args.search).toLowerCase();
          const haystack = [
            t.task_code,
            t.campaign_name,
            t.client_name,
            t.content_type_name,
            t.design_pic_name,
            t.strat_pic_name,
            t.created_by_name,
            t.notes,
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          if (!haystack.includes(q)) return false;
        }
        return true;
      });

      const totalMatched = filtered.length;
      filtered = filtered
        .sort((a, b) => String(b.updated_at || b.created_at).localeCompare(String(a.updated_at || a.created_at)))
        .slice(0, limit);

      const rows = filtered.map((t) => ({
        task_code: t.task_code,
        pipeline: inferPipeline(t),
        client: t.client_name || '-',
        campaign: t.campaign_name || '-',
        content_type: t.content_type_name || '-',
        platform: t.platform || '-',
        status_design: t.status_design,
        status_strat: t.status_strat,
        priority: t.priority || '-',
        difficulty: t.design_difficulty || '-',
        design_pic: t.design_pic_name || 'Unassigned',
        strat_pic: t.strat_pic_name || '-',
        requester: t.created_by_name || '-',
        req_date: t.req_date || '-',
        due_date: t.due_date || '-',
        approved_at: t.approved_at ? t.approved_at.split('T')[0] : '-',
        is_overdue: isTaskActive(t) && isTaskOverdue(t.due_date, t.status_design),
        is_archived: isTaskArchived(t),
        revisions: (t.design_revision_count || 0) + (t.strat_revision_count || 0),
        sla: t.operational_excellence || '-',
      }));

      return {
        result: { total_matched: totalMatched, returned_count: rows.length, tasks: rows },
        trace: {
          tool: toolName,
          label: 'Query Creative Tasks (Strategic / GD Mockup / GD E-Commerce)',
          params: args,
          rowCount: totalMatched,
          durationMs: Date.now() - startedAt,
        },
      };
    }

    if (toolName === 'query_motion_tasks') {
      const [allMotions, allTasks, allUsers, allClients] = await Promise.all([
        getMotionTasks(),
        getAllTasksWithRelations(),
        getUsers(),
        getClients(),
      ]);

      const taskMap = new Map(allTasks.map((t) => [t.id, t]));
      const userMap = new Map(allUsers.map((u) => [u.id, u.full_name]));
      const clientMap = new Map(allClients.map((c) => [c.id, c.name]));

      const limit = Math.min(100, Math.max(1, Number(args.limit) || 50));
      const year = args.year ? Number(args.year) : undefined;
      const month = args.month ? Number(args.month) : undefined;
      const archivedScope = String(args.archived_scope || 'all').toLowerCase();

      const enriched = allMotions.map((m) => {
        const parent = m.task_id ? taskMap.get(m.task_id) : undefined;
        const clientName =
          parent?.client_name || (m.client_id ? clientMap.get(m.client_id) : undefined) || 'Unknown';
        const picName = m.motion_pic_id ? userMap.get(m.motion_pic_id) || 'Unknown' : 'Unassigned';
        const dueDate = getMotionEffectiveDueDate(m, parent);
        const taskCode = parent?.task_code || `MOT-${m.id.slice(0, 8).toUpperCase()}`;
        const campaign = m.campaign_type || parent?.campaign_name || '-';
        const platform = m.platform || parent?.platform || '-';
        return {
          raw: m,
          task_code: taskCode,
          client: clientName,
          campaign,
          motion_type: m.motion_type || parent?.content_type_name || '-',
          studio: m.studio || '-',
          platform,
          status_motion: m.status_motion,
          difficulty: m.motion_difficulty,
          motion_pic: picName,
          due_date: dueDate || '-',
          approved_at: m.approved_at ? m.approved_at.split('T')[0] : '-',
          revisions: m.motion_revision_count || 0,
          is_overdue: isMotionActive(m) && isTaskOverdue(dueDate, m.status_motion),
          is_archived: isMotionArchived(m),
          notes: m.notes || '',
        };
      });

      let filtered = enriched.filter((item) => {
        if (archivedScope === 'active' && item.is_archived) return false;
        if (archivedScope === 'archived' && !item.is_archived) return false;
        if (args.status_motion && item.status_motion !== String(args.status_motion).toUpperCase()) {
          return false;
        }
        if (args.client_name && !item.client.toLowerCase().includes(String(args.client_name).toLowerCase())) {
          return false;
        }
        if (args.pic_name && !item.motion_pic.toLowerCase().includes(String(args.pic_name).toLowerCase())) {
          return false;
        }
        if (args.studio && item.studio.toLowerCase() !== String(args.studio).toLowerCase()) {
          return false;
        }
        if (args.platform && String(item.platform).toUpperCase() !== String(args.platform).toUpperCase()) {
          return false;
        }
        if (args.campaign_type && !item.campaign.toLowerCase().includes(String(args.campaign_type).toLowerCase())) {
          return false;
        }
        if (args.overdue_only === true && !item.is_overdue) return false;
        if (
          !matchesYearMonth(
            [item.due_date === '-' ? null : item.due_date, item.raw.approved_at, item.raw.created_at],
            year,
            month
          )
        ) {
          return false;
        }
        if (args.search) {
          const q = String(args.search).toLowerCase();
          const haystack = [
            item.task_code,
            item.client,
            item.campaign,
            item.motion_type,
            item.motion_pic,
            item.studio,
            item.notes,
          ]
            .join(' ')
            .toLowerCase();
          if (!haystack.includes(q)) return false;
        }
        return true;
      });

      const totalMatched = filtered.length;
      filtered = filtered
        .sort((a, b) =>
          String(b.raw.updated_at || b.raw.created_at).localeCompare(
            String(a.raw.updated_at || a.raw.created_at)
          )
        )
        .slice(0, limit);

      const rows = filtered.map(({ raw: _raw, ...rest }) => rest);

      return {
        result: { total_matched: totalMatched, returned_count: rows.length, motion_tasks: rows },
        trace: {
          tool: toolName,
          label: 'Query Motion Pipeline Tasks',
          params: args,
          rowCount: totalMatched,
          durationMs: Date.now() - startedAt,
        },
      };
    }

    if (toolName === 'get_team_workload_and_productivity') {
      const [allUsers, allTasks, allMotions] = await Promise.all([
        getUsers(),
        getAllTasksWithRelations(),
        getMotionTasks(),
      ]);

      const year = args.year ? Number(args.year) : undefined;
      const month = args.month ? Number(args.month) : undefined;
      const roleFilter = args.role ? String(args.role).toUpperCase() : undefined;
      const nameFilter = args.member_name ? String(args.member_name).toLowerCase() : undefined;

      // Never include password_hash or inactive accounts
      const members = allUsers
        .filter((u: User) => u.is_active !== false)
        .filter((u) => (!roleFilter ? true : u.role_name === roleFilter))
        .filter((u) => (!nameFilter ? true : u.full_name.toLowerCase().includes(nameFilter)));

      const rows = members.map((u) => {
        const assignedCreative = allTasks.filter((t) => {
          if (u.role_name === 'STRATEGIC_PIC') {
            return t.strat_pic_id === u.id || (t.strat_pic_ids || []).includes(u.id);
          }
          if (u.role_name === 'REQUESTER') {
            return t.created_by === u.id;
          }
          return t.design_pic_id === u.id;
        });

        const assignedMotion = allMotions.filter((m) => m.motion_pic_id === u.id);

        const activeCreative = assignedCreative.filter((t) => isTaskActive(t));
        const activeMotion = assignedMotion.filter((m) => isMotionActive(m));

        const doneCreative = assignedCreative.filter(
          (t) =>
            isTaskDone(t) &&
            matchesYearMonth([t.approved_at, t.submission_date, t.updated_at, t.created_at], year, month)
        );
        const doneMotion = assignedMotion.filter(
          (m) =>
            isMotionDone(m) &&
            matchesYearMonth([m.approved_at, m.updated_at, m.created_at], year, month)
        );

        const activePoints =
          activeCreative.reduce(
            (sum, t) => sum + (t.design_difficulty ? DIFFICULTY_WEIGHTS[t.design_difficulty] || 2 : 2),
            0
          ) +
          activeMotion.reduce(
            (sum, m) => sum + (MOTION_DIFFICULTY_WEIGHTS[m.motion_difficulty] || 2),
            0
          );

        const completedPoints =
          doneCreative.reduce(
            (sum, t) => sum + (t.design_difficulty ? DIFFICULTY_WEIGHTS[t.design_difficulty] || 2 : 2),
            0
          ) +
          doneMotion.reduce(
            (sum, m) => sum + (MOTION_DIFFICULTY_WEIGHTS[m.motion_difficulty] || 2),
            0
          );

        const capacity = u.daily_capacity_points || 10;
        const utilizationPct = capacity > 0 ? Math.round((activePoints / capacity) * 100) : 0;

        const totalRevisions =
          doneCreative.reduce((sum, t) => sum + (t.design_revision_count || 0), 0) +
          doneMotion.reduce((sum, m) => sum + (m.motion_revision_count || 0), 0);

        const totalDone = doneCreative.length + doneMotion.length;

        return {
          name: u.full_name,
          role: ROLE_LABELS[u.role_name] || u.role_name,
          role_code: u.role_name,
          daily_capacity_points: capacity,
          active_tasks: activeCreative.length + activeMotion.length,
          active_points: activePoints,
          utilization_percent: utilizationPct,
          completed_tasks: totalDone,
          completed_creative: doneCreative.length,
          completed_motion: doneMotion.length,
          completed_points: completedPoints,
          avg_revisions: totalDone > 0 ? Number((totalRevisions / totalDone).toFixed(2)) : 0,
        };
      });

      rows.sort((a, b) => b.completed_tasks - a.completed_tasks || b.active_tasks - a.active_tasks);

      return {
        result: {
          scope: { year: year ?? 'ALL', month: month ?? 'ALL', role: roleFilter ?? 'ALL' },
          total_members: rows.length,
          members: rows,
        },
        trace: {
          tool: toolName,
          label: 'Analisis Workload, Kapasitas & Produktivitas Tim',
          params: args,
          rowCount: rows.length,
          durationMs: Date.now() - startedAt,
        },
      };
    }

    if (toolName === 'get_clients_and_content_types') {
      const [allClients, allTasks, allMotions, allContentTypes] = await Promise.all([
        getClients(),
        getAllTasksWithRelations(),
        getMotionTasks(),
        args.include_content_types ? getContentTypes() : Promise.resolve([]),
      ]);

      const taskMap = new Map(allTasks.map((t) => [t.id, t]));
      let filteredClients = allClients.filter((c) => c.is_active !== false);

      if (args.client_type) {
        filteredClients = filteredClients.filter(
          (c) => c.client_type === String(args.client_type).toUpperCase()
        );
      }
      if (args.search) {
        const q = String(args.search).toLowerCase();
        filteredClients = filteredClients.filter((c) => c.name.toLowerCase().includes(q));
      }

      const clientSummary = filteredClients.map((c) => {
        const cTasks = allTasks.filter((t) => t.client_id === c.id && !isTaskPostponedOrCancelled(t));
        const cMotions = allMotions.filter((m) => {
          if (isMotionPostponedOrCancelled(m)) return false;
          const parent = m.task_id ? taskMap.get(m.task_id) : undefined;
          return (parent?.client_id ?? m.client_id) === c.id;
        });

        return {
          id: c.id,
          name: c.name,
          client_type: c.client_type,
          total_creative_tasks: cTasks.length,
          active_creative_tasks: cTasks.filter((t) => isTaskActive(t)).length,
          completed_creative_tasks: cTasks.filter((t) => isTaskDone(t)).length,
          overdue_creative_tasks: cTasks.filter(
            (t) => isTaskActive(t) && isTaskOverdue(t.due_date, t.status_design)
          ).length,
          total_motion_tasks: cMotions.length,
          active_motion_tasks: cMotions.filter((m) => isMotionActive(m)).length,
        };
      });

      clientSummary.sort(
        (a, b) =>
          b.total_creative_tasks +
          b.total_motion_tasks -
          (a.total_creative_tasks + a.total_motion_tasks)
      );

      return {
        result: {
          total_clients: clientSummary.length,
          clients: clientSummary,
          ...(args.include_content_types
            ? {
                content_types: allContentTypes.map((ct) => ({
                  id: ct.id,
                  name: ct.name,
                  default_difficulty: ct.default_difficulty,
                })),
              }
            : {}),
        },
        trace: {
          tool: toolName,
          label: 'Data Clients/Brands & Statistik Request',
          params: args,
          rowCount: clientSummary.length,
          durationMs: Date.now() - startedAt,
        },
      };
    }

    if (toolName === 'get_holidays_and_issues') {
      const year = args.year ? Number(args.year) : undefined;
      const month = args.month ? Number(args.month) : undefined;

      const [holidays, issues] = await Promise.all([
        getHolidays(),
        getWeeklyIssues(year, month),
      ]);

      const filteredHolidays = holidays
        .filter((h) => matchesYearMonth([h.holiday_date], year, month))
        .sort((a, b) => a.holiday_date.localeCompare(b.holiday_date))
        .map((h) => ({
          date: h.holiday_date,
          description: h.description,
          is_cuti_bersama: Boolean(h.is_cuti_bersama),
        }));

      const formattedIssues = issues.map((i) => ({
        year: i.year,
        month: i.month,
        week: i.week,
        title: i.title,
        category: i.category,
        severity: i.severity,
        status: i.status,
        affected_pipeline: i.affected_pipeline,
        related_task_code: i.related_task_code || '-',
        description: i.description,
        resolution_notes: i.resolution_notes || '-',
      }));

      return {
        result: {
          holidays_count: filteredHolidays.length,
          holidays: filteredHolidays,
          issues_count: formattedIssues.length,
          weekly_issues: formattedIssues,
        },
        trace: {
          tool: toolName,
          label: 'Kalender Hari Libur & Weekly Issues',
          params: args,
          rowCount: filteredHolidays.length + formattedIssues.length,
          durationMs: Date.now() - startedAt,
        },
      };
    }

    return {
      result: { error: `Unknown tool: ${toolName}` },
      trace: {
        tool: toolName,
        label: `Tool tidak dikenal: ${toolName}`,
        params: args,
        rowCount: 0,
        durationMs: Date.now() - startedAt,
      },
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Database query failed';
    return {
      result: { error: message },
      trace: {
        tool: toolName,
        label: `Error pada ${toolName}`,
        params: args,
        rowCount: 0,
        durationMs: Date.now() - startedAt,
      },
    };
  }
}
