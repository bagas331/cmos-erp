'use client';

import { useEffect, useState, useCallback } from 'react';

import { useAuth } from '@/lib/auth';
import { usePersistedState } from '@/lib/use-persistent-state';
import { getDashboardStats, getAllTasksWithRelations, getDesignerWorkloads, getUsers, getMotionTasks } from '@/lib/supabase-store';
import { isTaskArchived, isTaskDone, matchesPeriod } from '@/lib/task-status';
import { DESIGN_STATUS_COLORS, DESIGN_STATUS_LABELS, EXCELLENCE_COLORS, EXCELLENCE_LABELS } from '@/lib/constants';
import { formatDisplayDate, getMonthName, getInitials, getPriorityDetails, getDueDateSemanticStatus } from '@/lib/utils';
import { DashboardStats, TaskWithRelations, DesignerWorkload, OperationalExcellence } from '@/lib/types';
import Link from 'next/link';
import {
  ClipboardList, AlertTriangle, CheckCircle2, Clock, Film,
  TrendingUp, Users, Zap, ArrowRight, Target, Plus,
  AlertCircle, Activity, ChevronRight, Calendar
} from 'lucide-react';

export default function DashboardPage() {
  const { user } = useAuth();
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [workloads, setWorkloads] = useState<DesignerWorkload[]>([]);
  const [recentTasks, setRecentTasks] = useState<TaskWithRelations[]>([]);
  const [slaBreakdown, setSlaBreakdown] = useState<Record<OperationalExcellence, number>>({ EXCELLENCE: 0, GOOD: 0, BAD: 0 });
  const [allTasksRaw, setAllTasksRaw] = useState<TaskWithRelations[]>([]);

  const [filterMonth, setFilterMonth] = usePersistedState<string>('cmos_overview_filter_month', 'all');
  const [filterYear, setFilterYear] = usePersistedState<string>('cmos_overview_filter_year', 'all');
  const [filterWeek, setFilterWeek] = usePersistedState<string>('cmos_overview_filter_week', 'all');

  const loadData = useCallback(async () => {
    try {
      const [allTasks, allUsers, motionTasks] = await Promise.all([
        getAllTasksWithRelations(),
        getUsers(),
        getMotionTasks(),
      ]);
      const [s, w] = await Promise.all([
        getDashboardStats(
          { filterMonth, filterYear, filterWeek },
          undefined,
          undefined,
          undefined,
          undefined,
          { tasks: allTasks, motionTasks }
        ),
        getDesignerWorkloads(filterMonth, filterYear, filterWeek, {
          users: allUsers,
          tasks: allTasks,
        }),
      ]);
      setStats(s);
      setWorkloads(w);
      setAllTasksRaw(allTasks);

      // Filter tasks by period (including completed tasks even if archived) for recent tasks and SLA breakdown
      const periodTasks = allTasks.filter(t => {
        if (isTaskArchived(t) && !isTaskDone(t)) return false;
        return matchesPeriod(t.req_date || t.created_at, {
          year: filterYear,
          month: filterMonth,
          week: filterWeek
        });
      });

      setRecentTasks(periodTasks.sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime()).slice(0, 8));

      const withExcellence = periodTasks.filter(t => t.operational_excellence);
      const breakdown: Record<OperationalExcellence, number> = { EXCELLENCE: 0, GOOD: 0, BAD: 0 };
      withExcellence.forEach(t => {
        if (t.operational_excellence) breakdown[t.operational_excellence]++;
      });
      setSlaBreakdown(breakdown);
    } catch (err) {
      console.error('Failed to load dashboard data:', err);
    }
  }, [filterMonth, filterYear, filterWeek]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const availableYears = Array.from(new Set([
    ...allTasksRaw.map(t => (t.req_date || t.created_at || '').substring(0, 4)).filter(Boolean),
    String(new Date().getFullYear())
  ])).sort().reverse();

  const getPeriodLabel = () => {
    let base = '';
    if (filterMonth === 'all' && filterYear === 'all') base = 'Semua Periode';
    else if (filterMonth === 'all') base = `Tahun ${filterYear}`;
    else if (filterYear === 'all') base = `${getMonthName(Number(filterMonth))} (Semua Tahun)`;
    else base = `${getMonthName(Number(filterMonth))} ${filterYear}`;

    if (filterWeek !== 'all') {
      base += ` • ${filterWeek}`;
    }
    return base;
  };

  if (!user) return null;
  if (!stats) {
    return (
      <div className="flex items-center justify-center p-20 min-h-[60vh]">
        <div className="flex flex-col items-center gap-3">
          <div className="w-7 h-7 border-2 border-[var(--brand-primary)] border-t-transparent rounded-full animate-spin" />
          <p className="text-xs text-[var(--text-muted)]">Memuat data ringkasan operasional...</p>
        </div>
      </div>
    );
  }

  const statCards = [
    {
      label: 'Active Tasks',
      value: stats.active_tasks,
      delta: `${stats.in_progress_tasks} sedang dikerjakan`,
      deltaColor: 'var(--text-secondary)',
      icon: ClipboardList
    },
    {
      label: 'Unassigned',
      value: stats.unassigned_tasks,
      delta: stats.unassigned_tasks > 0 ? 'Perlu penugasan PIC' : 'Semua telah ditugaskan',
      deltaColor: stats.unassigned_tasks > 0 ? 'var(--sem-warning-text)' : 'var(--sem-success-text)',
      icon: AlertTriangle
    },
    {
      label: 'In Progress',
      value: stats.in_progress_tasks,
      delta: 'Produksi aktif',
      deltaColor: 'var(--text-secondary)',
      icon: Activity
    },
    {
      label: 'Completed',
      value: stats.completed_tasks,
      delta: 'Selesai & disetujui',
      deltaColor: 'var(--sem-success-text)',
      icon: CheckCircle2
    },
    {
      label: 'Motion Queue',
      value: stats.motion_queue,
      delta: 'Antrean animasi & video',
      deltaColor: 'var(--text-secondary)',
      icon: Film
    },
    {
      label: 'This Period',
      value: stats.total_tasks_this_month,
      delta: getPeriodLabel(),
      deltaColor: 'var(--text-muted)',
      icon: Target
    },
  ];

  const totalSla = slaBreakdown.EXCELLENCE + slaBreakdown.GOOD + slaBreakdown.BAD;
  const excellencePct = totalSla > 0 ? (slaBreakdown.EXCELLENCE / totalSla) * 100 : 0;
  const goodPct = totalSla > 0 ? (slaBreakdown.GOOD / totalSla) * 100 : 0;
  const badPct = totalSla > 0 ? (slaBreakdown.BAD / totalSla) * 100 : 0;
  const complianceRate = totalSla > 0 ? (((slaBreakdown.EXCELLENCE + slaBreakdown.GOOD) / totalSla) * 100).toFixed(1) : '0.0';

  return (
    <div className="space-y-5">
      {/* Header & Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 style={{ fontSize: '20px', fontWeight: 700, letterSpacing: '-0.02em', color: 'var(--text-primary)', margin: 0, lineHeight: 1.3 }}>
            Ringkasan Operasional
          </h1>
          <p style={{ fontSize: '13px', color: 'var(--text-secondary)', margin: '2px 0 0' }}>
            Selamat datang, <strong style={{ color: 'var(--text-primary)' }}>{user.full_name}</strong> — Status produksi kreatif periode <strong style={{ color: 'var(--text-primary)' }}>{getPeriodLabel()}</strong>
          </p>
        </div>

        {/* Period Filter & Quick Action */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5">
            <Calendar className="w-4 h-4 text-[var(--text-muted)] shrink-0 hidden sm:inline" />
            <select 
              className="select" 
              style={{ width: 'auto', height: '32px', padding: '0 28px 0 10px', fontSize: '12px' }}
              value={filterMonth} 
              onChange={(e) => setFilterMonth(e.target.value)}
            >
              <option value="all">Semua Bulan</option>
              {Array.from({ length: 12 }, (_, i) => i + 1).map(m => (
                <option key={m} value={String(m).padStart(2, '0')}>{getMonthName(m)}</option>
              ))}
            </select>
            <select 
              className="select" 
              style={{ width: 'auto', height: '32px', padding: '0 28px 0 10px', fontSize: '12px' }}
              value={filterYear} 
              onChange={(e) => setFilterYear(e.target.value)}
            >
              <option value="all">Semua Tahun</option>
              {availableYears.map(y => (
                <option key={y} value={y}>{y}</option>
              ))}
            </select>
            <select 
              className="select" 
              style={{ width: 'auto', height: '32px', padding: '0 28px 0 10px', fontSize: '12px' }}
              value={filterWeek} 
              onChange={(e) => setFilterWeek(e.target.value)}
            >
              <option value="all">Semua Minggu</option>
              <option value="W1">Week 1 (1 - 7)</option>
              <option value="W2">Week 2 (8 - 14)</option>
              <option value="W3">Week 3 (15 - 21)</option>
              <option value="W4">Week 4 (22 - Akhir)</option>
            </select>
          </div>

          <Link href="/dashboard/tasks?pipeline=GD_MOCKUP" className="btn-primary">
            <Plus className="w-3.5 h-3.5" />
            <span>Buka Pipeline</span>
          </Link>
        </div>
      </div>

      {/* 6 KPI Stat Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3.5">
        {statCards.map((s, i) => (
          <div key={i} className="stat-card">
            <div className="kpi-label">
              <span>{s.label}</span>
              <s.icon className="w-3.5 h-3.5 text-[var(--text-muted)]" />
            </div>
            <div className="kpi-value">{s.value}</div>
            <div className="kpi-delta" style={{ color: s.deltaColor }}>
              {s.delta}
            </div>
          </div>
        ))}
      </div>

      {/* Middle Analytical Row: SLA Compliance + Team Workload + Alerts & Actions */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* 1. SLA Compliance & Operational Excellence */}
        <div className="surface-card flex flex-col justify-between">
          <div className="surface-card-header">
            <span className="surface-card-title">
              <Zap className="w-4 h-4 text-[var(--text-secondary)]" />
              Kepatuhan SLA &amp; Ketepatan Waktu
            </span>
            <span className="badge status-approved">
              <span className="badge-dot" />
              {complianceRate}% On-Time
            </span>
          </div>

          <div className="surface-card-body flex-1 flex flex-col justify-between gap-4">
            <div>
              <div className="flex items-baseline justify-between mb-2">
                <span className="text-xs font-medium text-[var(--text-secondary)]">
                  Distribusi penyelesaian terhadap target SLA ({totalSla} task dinilai)
                </span>
                <span className="text-xs font-mono font-semibold text-[var(--text-primary)]">
                  {complianceRate}%
                </span>
              </div>

              {/* Segmented Linear Progress Bar */}
              <div className="segmented-bar">
                <div
                  className="segmented-bar-piece"
                  style={{
                    width: `${totalSla > 0 ? excellencePct : 33.3}%`,
                    background: 'var(--status-approved-dot)',
                    opacity: totalSla > 0 ? 1 : 0.25,
                  }}
                  title={`Excellence: ${slaBreakdown.EXCELLENCE} (${excellencePct.toFixed(1)}%)`}
                />
                <div
                  className="segmented-bar-piece"
                  style={{
                    width: `${totalSla > 0 ? goodPct : 33.3}%`,
                    background: 'var(--status-assigned-dot)',
                    opacity: totalSla > 0 ? 1 : 0.25,
                  }}
                  title={`Good: ${slaBreakdown.GOOD} (${goodPct.toFixed(1)}%)`}
                />
                <div
                  className="segmented-bar-piece"
                  style={{
                    width: `${totalSla > 0 ? badPct : 33.4}%`,
                    background: 'var(--status-overdue-dot)',
                    opacity: totalSla > 0 ? 1 : 0.25,
                  }}
                  title={`Bad / Overdue: ${slaBreakdown.BAD} (${badPct.toFixed(1)}%)`}
                />
              </div>
            </div>

            {/* 3-Column SLA Breakdown */}
            <div className="grid grid-cols-3 gap-2.5">
              <div className="p-2.5 rounded-md bg-[var(--bg-subtle)] border border-[var(--border-subtle)]">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text-secondary)]">
                  <span className="w-2 h-2 rounded-full" style={{ background: 'var(--status-approved-dot)' }} />
                  <span>Excellence</span>
                </div>
                <div className="text-lg font-bold font-mono text-[var(--text-primary)] mt-1">
                  {excellencePct.toFixed(0)}%
                </div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  {slaBreakdown.EXCELLENCE} tugas
                </div>
              </div>

              <div className="p-2.5 rounded-md bg-[var(--bg-subtle)] border border-[var(--border-subtle)]">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text-secondary)]">
                  <span className="w-2 h-2 rounded-full" style={{ background: 'var(--status-assigned-dot)' }} />
                  <span>Good</span>
                </div>
                <div className="text-lg font-bold font-mono text-[var(--text-primary)] mt-1">
                  {goodPct.toFixed(0)}%
                </div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  {slaBreakdown.GOOD} tugas
                </div>
              </div>

              <div className="p-2.5 rounded-md bg-[var(--bg-subtle)] border border-[var(--border-subtle)]">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text-secondary)]">
                  <span className="w-2 h-2 rounded-full" style={{ background: 'var(--status-overdue-dot)' }} />
                  <span>Overdue</span>
                </div>
                <div className="text-lg font-bold font-mono mt-1" style={{ color: 'var(--sem-danger-text)' }}>
                  {badPct.toFixed(0)}%
                </div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  {slaBreakdown.BAD} tugas
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* 2. Team Workload */}
        <div className="surface-card flex flex-col">
          <div className="surface-card-header">
            <span className="surface-card-title">
              <Users className="w-4 h-4 text-[var(--text-secondary)]" />
              Beban Kerja Tim (Workload)
            </span>
            <Link
              href="/dashboard/capacity"
              className="text-xs font-medium flex items-center gap-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
            >
              <span>Detail</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          <div className="surface-card-body space-y-3 max-h-[260px] overflow-y-auto custom-scrollbar">
            {workloads.length === 0 ? (
              <div className="empty-state py-6">
                <p className="text-xs text-[var(--text-muted)]">Belum ada data beban kerja desainer.</p>
              </div>
            ) : (
              workloads.map(w => {
                const occupancy = w.daily_capacity > 0 ? (w.accumulated_points / (w.daily_capacity * 20)) * 100 : 0;
                const isOver = occupancy > 100;
                const isHigh = occupancy > 80;
                return (
                  <div key={w.designer_id}>
                    <div className="flex items-center justify-between mb-1.5">
                      <div className="flex items-center gap-2 min-w-0">
                        <div className="avatar-circle" style={{ width: '24px', height: '24px', fontSize: '10px' }}>
                          {w.designer_name.split(' ').map(n => n[0]).join('').slice(0, 2)}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-[var(--text-primary)] truncate leading-tight">
                            {w.designer_name}
                          </p>
                          <p className="text-[11px] text-[var(--text-muted)] leading-tight">
                            {w.active_tasks_count} aktif • {w.accumulated_points.toFixed(1)} pts
                          </p>
                        </div>
                      </div>
                      <span
                        className="text-xs font-mono font-semibold shrink-0"
                        style={{
                          color: isOver
                            ? 'var(--sem-danger-text)'
                            : isHigh
                            ? 'var(--sem-warning-text)'
                            : 'var(--sem-success-text)'
                        }}
                      >
                        {occupancy.toFixed(0)}%
                      </span>
                    </div>
                    <div className="progress-bar">
                      <div
                        className="progress-fill"
                        style={{
                          width: `${Math.min(occupancy, 100)}%`,
                          background: isOver
                            ? 'var(--status-overdue-dot)'
                            : isHigh
                            ? 'var(--status-progress-dot)'
                            : 'var(--status-approved-dot)'
                        }}
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* 3. Actionable Alerts & Bottlenecks */}
        <div className="surface-card flex flex-col">
          <div className="surface-card-header">
            <span className="surface-card-title">
              <AlertCircle className="w-4 h-4 text-[var(--text-secondary)]" />
              Peringatan &amp; Tindak Lanjut
            </span>
          </div>

          <div className="surface-card-body flex-1 flex flex-col justify-center">
            {stats.approaching_deadline.length === 0 && stats.overdue_tasks.length === 0 && stats.unassigned_tasks === 0 ? (
              <div className="empty-state py-6">
                <CheckCircle2 className="w-6 h-6" style={{ color: 'var(--status-approved-dot)' }} />
                <p className="text-xs font-semibold text-[var(--text-primary)]">Semua Terkendali</p>
                <p className="text-[11px] text-[var(--text-muted)]">Tidak ada antrean kritis atau melewati tenggat</p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {stats.overdue_tasks.length > 0 && (
                  <Link href="/dashboard/tasks?pipeline=GD_MOCKUP&status=overdue" className="alert-row">
                    <div className="flex gap-2.5 items-start min-w-0">
                      <span className="w-2 h-2 rounded-full mt-1.5 shrink-0" style={{ background: 'var(--status-overdue-dot)' }} />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[var(--text-primary)]">
                          {stats.overdue_tasks.length} Tugas Melewati Tenggat (Overdue)
                        </div>
                        <div className="text-[11px] text-[var(--text-secondary)] mt-0.5 truncate">
                          {stats.overdue_tasks.slice(0, 2).map(t => `${t.task_code} (${t.client_name})`).join(', ')}
                        </div>
                      </div>
                    </div>
                    <span className="btn-secondary shrink-0" style={{ height: '26px', fontSize: '11px', padding: '0 8px' }}>
                      Tinjau
                    </span>
                  </Link>
                )}

                {stats.approaching_deadline.length > 0 && (
                  <Link href="/dashboard/tasks?pipeline=GD_MOCKUP" className="alert-row">
                    <div className="flex gap-2.5 items-start min-w-0">
                      <span className="w-2 h-2 rounded-full mt-1.5 shrink-0" style={{ background: 'var(--status-progress-dot)' }} />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[var(--text-primary)]">
                          {stats.approaching_deadline.length} Mendekati Deadline
                        </div>
                        <div className="text-[11px] text-[var(--text-secondary)] mt-0.5 truncate">
                          {stats.approaching_deadline.slice(0, 2).map(t => `${t.task_code} (${t.client_name})`).join(', ')}
                        </div>
                      </div>
                    </div>
                    <span className="btn-secondary shrink-0" style={{ height: '26px', fontSize: '11px', padding: '0 8px' }}>
                      Buka
                    </span>
                  </Link>
                )}

                {stats.unassigned_tasks > 0 && (
                  <Link href="/dashboard/tasks?pipeline=GD_MOCKUP" className="alert-row">
                    <div className="flex gap-2.5 items-start min-w-0">
                      <span className="w-2 h-2 rounded-full mt-1.5 shrink-0" style={{ background: 'var(--status-assigned-dot)' }} />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[var(--text-primary)]">
                          {stats.unassigned_tasks} Request Belum Memiliki PIC
                        </div>
                        <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                          Segera tetapkan desainer untuk memulai perhitungan SLA
                        </div>
                      </div>
                    </div>
                    <span className="btn-secondary shrink-0" style={{ height: '26px', fontSize: '11px', padding: '0 8px' }}>
                      Assign
                    </span>
                  </Link>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Recent / Priority Tasks Table */}
      <div className="surface-card overflow-hidden">
        <div className="surface-card-header">
          <div className="surface-card-title">
            <TrendingUp className="w-4 h-4 text-[var(--text-secondary)]" />
            <span>Daftar Tugas Terbaru &amp; Prioritas</span>
          </div>
          <Link href="/dashboard/tasks" className="btn-secondary" style={{ height: '28px', fontSize: '11px', padding: '0 10px' }}>
            <span>Lihat Semua Tugas</span>
            <ArrowRight className="w-3 h-3" />
          </Link>
        </div>

        {/* Mobile View (Cards) */}
        <div className="md:hidden flex flex-col">
          {recentTasks.length === 0 ? (
            <div className="p-8 text-center text-xs text-[var(--text-muted)]">
              Tidak ada aktivitas tugas pada periode ini.
            </div>
          ) : (
            recentTasks.map(task => {
              const isFinished = task.status_design === 'DESIGN_APPROVED' || task.status_design === 'TASK_CLOSED';
              const dueInfo = getDueDateSemanticStatus(task.due_date, isFinished);
              const prioInfo = getPriorityDetails(task.priority, task.design_difficulty, dueInfo.isOverdue);
              return (
                <Link
                  key={task.id}
                  href={`/dashboard/tasks?pipeline=${task.pipeline_type || 'GD_MOCKUP'}&taskId=${task.id}`}
                  className="p-3.5 px-4 border-b border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] transition-colors block no-underline"
                >
                  <div className="flex justify-between items-start mb-1.5">
                    <div>
                      <span className="font-mono text-xs font-semibold text-[var(--text-primary)]">{task.task_code}</span>
                      <p className="font-semibold text-[var(--text-primary)] text-xs mt-0.5">{task.client_name}</p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className={`badge ${prioInfo.badgeClass}`}>{prioInfo.label}</span>
                      <span className={`badge ${DESIGN_STATUS_COLORS[task.status_design]}`}>
                        <span className="badge-dot" />
                        {DESIGN_STATUS_LABELS[task.status_design]}
                      </span>
                    </div>
                  </div>
                  <p className="text-[11px] text-[var(--text-secondary)] mb-2">{task.campaign_name} • {task.content_type_name}</p>
                  <div className="flex items-center justify-between text-[11px]">
                    <div className="flex items-center gap-1.5">
                      <div className="avatar-circle" style={{ width: '18px', height: '18px', fontSize: '8px' }}>
                        {getInitials(task.design_pic_name || '?')}
                      </div>
                      <span className="text-[var(--text-secondary)] font-medium">
                        {task.design_pic_name || 'Unassigned'}
                      </span>
                    </div>
                    <span className="font-mono text-[var(--text-secondary)]">{formatDisplayDate(task.due_date)}</span>
                  </div>
                </Link>
              );
            })
          )}
        </div>

        {/* Desktop View (Table) */}
        <div className="hidden md:block overflow-x-auto">
          <table className="data-table">
            <thead>
              <tr>
                <th>Kode Tugas</th>
                <th>Brand &amp; Kampanye</th>
                <th>Tipe Konten</th>
                <th>Prioritas</th>
                <th>PIC</th>
                <th>Tenggat</th>
                <th>Status</th>
                <th>SLA</th>
              </tr>
            </thead>
            <tbody>
              {recentTasks.length === 0 ? (
                <tr>
                  <td colSpan={8} className="text-center py-8 text-xs text-[var(--text-muted)]">
                    Tidak ada aktivitas tugas pada periode ini.
                  </td>
                </tr>
              ) : (
                recentTasks.map(task => {
                  const isFinished = task.status_design === 'DESIGN_APPROVED' || task.status_design === 'TASK_CLOSED';
                  const dueInfo = getDueDateSemanticStatus(task.due_date, isFinished);
                  const prioInfo = getPriorityDetails(task.priority, task.design_difficulty, dueInfo.isOverdue);
                  return (
                    <tr key={task.id}>
                      <td className="font-mono text-xs font-semibold">
                        <Link
                          href={`/dashboard/tasks?pipeline=${task.pipeline_type || 'GD_MOCKUP'}&taskId=${task.id}`}
                          className="text-[var(--text-primary)] hover:underline"
                        >
                          {task.task_code}
                        </Link>
                      </td>
                      <td>
                        <div className="font-semibold text-xs text-[var(--text-primary)]">{task.client_name}</div>
                        <div className="text-[11px] text-[var(--text-secondary)]">{task.campaign_name}</div>
                      </td>
                      <td className="text-xs text-[var(--text-secondary)]">{task.content_type_name}</td>
                      <td>
                        <span className={`badge ${prioInfo.badgeClass}`}>{prioInfo.label}</span>
                      </td>
                      <td>
                        {task.design_pic_name ? (
                          <div className="flex items-center gap-2">
                            <span className="avatar-circle" style={{ width: '20px', height: '20px', fontSize: '9px' }}>
                              {getInitials(task.design_pic_name)}
                            </span>
                            <span className="text-xs text-[var(--text-primary)]">{task.design_pic_name}</span>
                          </div>
                        ) : (
                          <span className="text-xs text-[var(--text-muted)] italic">Belum ditugaskan</span>
                        )}
                      </td>
                      <td className="font-mono text-xs" style={{ color: dueInfo.isOverdue ? 'var(--sem-danger-text)' : 'var(--text-secondary)', fontWeight: dueInfo.isOverdue ? 600 : 400 }}>
                        {formatDisplayDate(task.due_date)}
                      </td>
                      <td>
                        <span className={`badge ${DESIGN_STATUS_COLORS[task.status_design]}`}>
                          <span className="badge-dot" />
                          {DESIGN_STATUS_LABELS[task.status_design]}
                        </span>
                      </td>
                      <td>
                        {task.operational_excellence ? (
                          <span className={`badge ${EXCELLENCE_COLORS[task.operational_excellence]}`}>
                            {EXCELLENCE_LABELS[task.operational_excellence]}
                          </span>
                        ) : (
                          <span className="text-xs text-[var(--text-muted)]">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

