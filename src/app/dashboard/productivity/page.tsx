'use client';

import React, { useEffect, useState, useMemo, useCallback } from 'react';
import { useAuth } from '@/lib/auth';
import { usePersistedState } from '@/lib/use-persistent-state';
import {
  getAllTasksWithRelations,
  getMotionTasks,
  getClients,
  getUsers,
} from '@/lib/supabase-store';
import {
  TaskWithRelations,
  MotionTask,
  Client,
  User,
  ProductivityTeamType,
  DesignerProductivityMetrics,
  ProductivityTaskRecord,
} from '@/lib/types';
import {
  calculateTeamProductivity,
  formatFriendlyDuration,
  formatFriendlyMinutes,
  formatWorkingHours,
  generateProductivityCSV,
  STANDARD_WEEKLY_HOURS,
  STANDARD_DAILY_HOURS,
  STANDARD_GD_WEEKLY_POINTS,
  STANDARD_MOTION_WEEKLY_POINTS,
} from '@/lib/productivity-engine';
import {
  formatDisplayDateTime,
  sanitizeUrl,
} from '@/lib/utils';
import { downloadRawCSV } from '@/lib/export';
import { ModalPortal } from '@/components/modal-portal';
import {
  MONTH_NAMES_ID,
} from '@/lib/constants';
import {
  Timer,
  Award,
  Users,
  Clock,
  RotateCcw,
  Download,
  Search,
  Layers,
  Film,
  ExternalLink,
  AlertTriangle,
  Info,
  Briefcase,
  X,
  FileText,
  Target,
  Eye,
  Gauge,
  Calendar,
} from 'lucide-react';

const thStyle: React.CSSProperties = {
  padding: '11px 14px',
};

const thCenterStyle: React.CSSProperties = {
  padding: '11px 14px',
  textAlign: 'center',
};

const tdStyle: React.CSSProperties = {
  padding: '12px 14px',
};

const tdCenterStyle: React.CSSProperties = {
  padding: '12px 14px',
  textAlign: 'center',
};

export default function ProductivityTrackerPage() {
  useAuth();

  // Data states
  const [tasks, setTasks] = useState<TaskWithRelations[]>([]);
  const [motionTasks, setMotionTasks] = useState<MotionTask[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);

  // Filter states
  const currentDate = new Date();
  const currentYearStr = String(currentDate.getFullYear());
  const currentMonthStr = String(currentDate.getMonth() + 1).padStart(2, '0');

  const [filterYear, setFilterYear] = usePersistedState<string>('cmos_prod_filter_year', currentYearStr);
  const [filterMonth, setFilterMonth] = usePersistedState<string>('cmos_prod_filter_month', currentMonthStr);
  const [filterWeek, setFilterWeek] = usePersistedState<string>('cmos_prod_filter_week', 'LAST_7_DAYS');
  const [teamType, setTeamType] = usePersistedState<ProductivityTeamType>('cmos_prod_team_type', 'ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [showFormulaGuide, setShowFormulaGuide] = useState(false);

  // View state
  const [activeViewTab, setActiveViewTab] = usePersistedState<'LEADERBOARD' | 'TASK_LOG'>('cmos_prod_view_tab', 'LEADERBOARD');

  // Task log status filter
  const [taskLogStatus, setTaskLogStatus] = useState<'ALL' | 'COMPLETED' | 'IN_PROGRESS' | 'SLOW'>('ALL');

  // Selected designer for task drill-down modal
  const [selectedDesigner, setSelectedDesigner] = useState<DesignerProductivityMetrics | null>(null);

  // Selected task for detailed monitoring card inspection
  const [selectedTaskInModal, setSelectedTaskInModal] = useState<ProductivityTaskRecord | null>(null);
  const [selectedTaskInLog, setSelectedTaskInLog] = useState<ProductivityTaskRecord | null>(null);

  // Load raw data from Supabase / localStore
  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      const [t, m, c, u] = await Promise.all([
        getAllTasksWithRelations(),
        getMotionTasks(),
        getClients(),
        getUsers(),
      ]);
      setTasks(t);
      setMotionTasks(m);
      setClients(c);
      setUsers(u);
    } catch (err) {
      console.error('Failed to load productivity data:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Close modal on ESC key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedDesigner(null);
        setSelectedTaskInModal(null);
        setSelectedTaskInLog(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Compute available years
  const availableYears = useMemo(() => {
    const rawYears = [
      ...tasks.map((t) => (t.req_date || t.created_at || '').substring(0, 4)).filter(Boolean),
      ...motionTasks.map((m) => (m.created_at || '').substring(0, 4)).filter(Boolean),
      currentYearStr,
    ];
    return Array.from(new Set(rawYears)).sort().reverse();
  }, [tasks, motionTasks, currentYearStr]);

  // Compute productivity calculations via engine
  const { designerMetrics, summaryKPIs, allTaskRecords } = useMemo(() => {
    return calculateTeamProductivity(tasks, motionTasks, clients, users, {
      year: filterYear,
      month: filterMonth,
      week: filterWeek,
      teamType,
      searchQuery,
    });
  }, [tasks, motionTasks, clients, users, filterYear, filterMonth, filterWeek, teamType, searchQuery]);

  // Keep selectedDesigner synced if data refreshes
  const activeModalDesigner = useMemo(() => {
    if (!selectedDesigner) return null;
    return designerMetrics.find((d) => d.user_id === selectedDesigner.user_id) || selectedDesigner;
  }, [selectedDesigner, designerMetrics]);

  // Filtered task log records
  const filteredTaskRecords = useMemo(() => {
    if (taskLogStatus === 'COMPLETED') {
      return allTaskRecords.filter((t) => t.is_completed);
    }
    if (taskLogStatus === 'IN_PROGRESS') {
      return allTaskRecords.filter((t) => !t.is_completed);
    }
    if (taskLogStatus === 'SLOW') {
      return allTaskRecords.filter((t) => t.speed_status === 'SLOW' || t.revision_count > 0);
    }
    return allTaskRecords;
  }, [allTaskRecords, taskLogStatus]);

  // Export CSV handler
  const handleExportCSV = () => {
    if (!designerMetrics.length) return;
    const csvContent = generateProductivityCSV(designerMetrics, allTaskRecords, summaryKPIs);
    const cleanPeriod = summaryKPIs.period_label.replace(/[^a-zA-Z0-9_-]/g, '_');
    const filename = `Productivity_Tracker_${teamType}_${cleanPeriod}.csv`;
    downloadRawCSV(filename, csvContent);
  };

  // Reset filters to 1 Minggu Terakhir (40 Jam)
  const handleResetFilters = () => {
    setFilterYear(currentYearStr);
    setFilterMonth(currentMonthStr);
    setFilterWeek('LAST_7_DAYS');
    setTeamType('ALL');
    setSearchQuery('');
  };

  // Render Monitoring Waktu Desain (Assigned -> Submit) card
  const renderMonitoringCard = (t: ProductivityTaskRecord, onClose?: () => void) => {
    const isOverTarget = t.speed_status === 'SLOW' || (t.design_over_minutes && t.design_over_minutes > 0);
    const targetMins = Math.max(1, Math.round(t.target_hours * 60));
    const durMins = t.design_duration_minutes || Math.round(t.effective_working_hours * 60);
    const usagePct = Math.round((durMins / targetMins) * 100);

    const isLow = t.difficulty_label.includes('LOW') || t.difficulty_label.includes('L1');
    const isMed = t.difficulty_label.includes('MEDIUM') || t.difficulty_label.includes('L2');

    const badgeColor = isLow
      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
      : isMed
      ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
      : 'bg-rose-500/15 text-rose-300 border-rose-500/30';

    const pipelineLabel =
      t.pipeline === 'GD_MOCKUP'
        ? 'Mockup Pipeline'
        : t.pipeline === 'GD_NON_MOCKUP'
        ? 'Ecommerce / Non-Mockup'
        : 'Motion Pipeline';

    return (
      <div className="p-3.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-primary)] space-y-2.5 shadow-xs">
        {/* Header Row */}
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2.5">
            <div className="p-1.5 rounded-lg bg-[var(--accent-blue)]/10 text-[var(--accent-blue)] border border-[var(--accent-blue)]/20">
              <Clock className="w-4 h-4" />
            </div>
            <div>
              <span className="text-xs font-bold text-[var(--text-primary)] block">
                Monitoring Waktu Desain (Assigned &rarr; Submit)
              </span>
              <span className="text-[11px] text-[var(--text-muted)]">
                {t.task_code} &bull; {t.title} &bull; {pipelineLabel} &bull; Evaluasi performa {t.team_type === 'MOTION' ? 'Motion PIC' : 'GD'} dari penugasan hingga disubmit
              </span>
            </div>
          </div>

          {/* Target Duration Chip & Optional Close */}
          <div className="flex items-center gap-2">
            <span className={`px-2.5 py-1 rounded-lg text-xs font-bold border ${badgeColor}`}>
              Target ({t.difficulty_label}): {t.target_label || `${t.target_hours} jam`}
            </span>
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] transition-colors cursor-pointer"
                title="Tutup Panel Monitoring"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* 4-Item Timestamp & Duration Metric Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
          {/* 1. Ditugaskan (Start) */}
          <div className="p-2 rounded-lg bg-[var(--bg-primary)] border border-[var(--border-primary)] space-y-0.5">
            <span className="text-[10px] font-semibold text-[var(--text-muted)] uppercase tracking-wider block">
              Ditugaskan (Start)
            </span>
            <span className="font-semibold text-xs text-[var(--text-primary)] block">
              {t.assigned_at ? formatDisplayDateTime(t.assigned_at) : 'Belum Ditugaskan'}
            </span>
            <span className="text-[10px] text-cyan-400 block truncate">
              PIC: {t.pic_name || '—'}
            </span>
          </div>

          {/* 2. Disubmit (End) */}
          <div className="p-2 rounded-lg bg-[var(--bg-primary)] border border-[var(--border-primary)] space-y-0.5">
            <span className="text-[10px] font-semibold text-[var(--text-muted)] uppercase tracking-wider block">
              Disubmit (End)
            </span>
            <span className="font-semibold text-xs text-[var(--text-primary)] block">
              {t.submitted_at || (t.is_completed && t.approved_at) ? (
                formatDisplayDateTime(t.submitted_at || t.approved_at || '')
              ) : (
                <span className="text-amber-400 italic">Sedang Dikerjakan</span>
              )}
            </span>
            <span className="text-[10px] text-[var(--text-muted)] block">
              {t.is_submitted || t.is_completed ? 'Siap Di-review / Approved' : 'Menunggu Submit GD'}
            </span>
          </div>

          {/* 3. Durasi Terhitung */}
          <div className="p-2 rounded-lg bg-[var(--bg-primary)] border border-[var(--border-primary)] space-y-0.5">
            <span className="text-[10px] font-semibold text-[var(--text-muted)] uppercase tracking-wider block">
              Durasi Terhitung
            </span>
            <span className="font-extrabold text-sm text-[var(--text-primary)] block">
              {t.design_duration_formatted || `${t.effective_working_hours}j`}
            </span>
            <span className="text-[10px] text-[var(--text-muted)] block">
              Jam kerja efektif (8j/hari)
            </span>
          </div>

          {/* 4. Evaluasi Target */}
          <div className="p-2 rounded-lg bg-[var(--bg-primary)] border border-[var(--border-primary)] space-y-0.5">
            <span className="text-[10px] font-semibold text-[var(--text-muted)] uppercase tracking-wider block">
              Evaluasi Target
            </span>
            <span
              className={`font-bold text-xs block ${
                isOverTarget ? 'text-rose-400' : 'text-emerald-400'
              }`}
            >
              {isOverTarget
                ? `Terlambat +${formatFriendlyMinutes(t.design_over_minutes || Math.round(t.over_target_hours * 60))}`
                : t.is_completed || t.is_submitted
                ? 'Tepat Waktu'
                : 'Sesuai Target'}
            </span>
            <span className="text-[10px] text-[var(--text-muted)] block">
              Batas: {t.target_label || `${t.target_hours} jam`}
            </span>
          </div>
        </div>

        {/* Progress Bar (Visualizing Elapsed vs Target Duration) */}
        <div className="space-y-1 pt-0.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-[var(--text-secondary)] font-medium">
              Pemakaian Waktu: <strong>{t.design_duration_formatted}</strong> / {t.target_label || `${t.target_hours} jam`}
            </span>
            <span className={`font-bold ${isOverTarget ? 'text-rose-400' : 'text-emerald-400'}`}>
              {usagePct}%
            </span>
          </div>
          <div className="w-full h-2 rounded-full bg-[var(--bg-primary)] overflow-hidden border border-[var(--border-primary)] flex">
            <div
              className={`h-full transition-all rounded-full ${
                isOverTarget ? 'bg-rose-500' : 'bg-emerald-500'
              }`}
              style={{
                width: `${Math.min(100, usagePct)}%`,
              }}
            />
          </div>
          <div className="flex items-center justify-between text-[10px] text-[var(--text-muted)]">
            <span>0m (Mulai Ditugaskan)</span>
            <span>Target: {t.target_label || `${t.target_hours} jam`}</span>
            <span>
              {isOverTarget
                ? `Over +${formatFriendlyMinutes(t.design_over_minutes || Math.round(t.over_target_hours * 60))}`
                : 'Batas Aman'}
            </span>
          </div>
        </div>
      </div>
    );
  };

  const capacityPerPerson = filterWeek !== 'all' ? STANDARD_WEEKLY_HOURS : STANDARD_WEEKLY_HOURS * 4;
  const teamPointsAchievementPct =
    summaryKPIs.target_team_points > 0
      ? Math.min(100, Math.round((summaryKPIs.total_team_points / summaryKPIs.target_team_points) * 100))
      : 0;

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '16px',
        paddingBottom: '40px',
      }}
      className="animate-in fade-in duration-300"
    >
      {/* 1. PAGE HEADER */}
      <div
        style={{ paddingBottom: '14px', gap: '12px' }}
        className="flex flex-col md:flex-row md:items-center justify-between border-b border-[var(--border-primary)]"
      >
        <div style={{ gap: '12px' }} className="flex items-center">
          <div
            style={{ padding: '9px' }}
            className="rounded-xl bg-[var(--accent-blue)]/10 text-[var(--accent-blue)] border border-[var(--accent-blue)]/20 shrink-0"
          >
            <Timer className="w-5 h-5" />
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
            <div style={{ gap: '8px' }} className="flex items-center flex-wrap">
              <h1 className="text-lg sm:text-xl font-bold text-[var(--text-primary)] tracking-tight">
                Productivity &amp; Time-Leak Tracker
              </h1>
              <span
                style={{ padding: '2px 8px' }}
                className="text-[11px] font-semibold rounded-md bg-[var(--accent-blue)]/10 text-[var(--accent-blue)] border border-[var(--accent-blue)]/20"
              >
                Standar {STANDARD_DAILY_HOURS} Jam/Hari &bull; {STANDARD_WEEKLY_HOURS} Jam/Minggu
              </span>
            </div>
            <p className="text-xs text-[var(--text-secondary)]">
              Monitoring poin (Pts), utilisasi 40 jam/minggu, deteksi waktu kosong (Idle), dan durasi Ditugaskan s/d Approved.
            </p>
          </div>
        </div>

        <div style={{ gap: '8px' }} className="flex items-center self-start md:self-auto flex-wrap">
          <button
            type="button"
            onClick={() => setShowFormulaGuide((prev) => !prev)}
            style={{ height: '34px', padding: '0 12px', gap: '6px' }}
            className={`inline-flex items-center text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
              showFormulaGuide
                ? 'bg-[var(--accent-blue)]/15 text-[var(--accent-blue)] border-[var(--accent-blue)]/40'
                : 'bg-[var(--bg-secondary)] hover:bg-[var(--bg-tertiary)] text-[var(--text-primary)] border-[var(--border-primary)]'
            }`}
          >
            <Info className="w-3.5 h-3.5" />
            <span>Acuan Poin &amp; Jam</span>
          </button>

          <button
            type="button"
            onClick={loadData}
            disabled={loading}
            style={{ height: '34px', padding: '0 12px', gap: '6px' }}
            className="inline-flex items-center text-xs font-semibold rounded-lg bg-[var(--bg-secondary)] hover:bg-[var(--bg-tertiary)] text-[var(--text-primary)] border border-[var(--border-primary)] transition-colors disabled:opacity-50 cursor-pointer"
            title="Refresh Data"
          >
            <RotateCcw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            onClick={handleExportCSV}
            disabled={loading || designerMetrics.length === 0}
            style={{ height: '34px', padding: '0 14px', gap: '6px' }}
            className="inline-flex items-center text-xs font-semibold rounded-lg bg-[var(--accent-blue)] hover:bg-[var(--accent-blue)]/90 text-white transition-all disabled:opacity-50 cursor-pointer"
            title="Ekspor Laporan CSV"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Ekspor CSV</span>
          </button>
        </div>
      </div>

      {/* COLLAPSIBLE BENCHMARK & FORMULA GUIDE */}
      {showFormulaGuide && (
        <div
          style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: '10px' }}
          className="rounded-xl bg-[var(--bg-secondary)] border border-[var(--accent-blue)]/30 text-xs animate-in fade-in duration-200"
        >
          <div className="flex items-center justify-between">
            <span style={{ gap: '6px' }} className="font-bold text-[var(--text-primary)] uppercase tracking-wider flex items-center">
              <Gauge className="w-4 h-4 text-[var(--accent-blue)]" />
              Standar Poin (Pts) &amp; Jam Kerja (8 Jam/Hari = 40 Jam/Minggu)
            </span>
            <button
              type="button"
              onClick={() => setShowFormulaGuide(false)}
              className="text-[var(--text-tertiary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div style={{ gap: '12px' }} className="grid grid-cols-1 md:grid-cols-3">
            <div
              style={{ padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: '4px' }}
              className="rounded-lg bg-[var(--bg-primary)] border border-[var(--border-primary)]"
            >
              <span className="font-bold text-[var(--text-primary)]">
                1. GD Mockup &amp; Ecommerce (Assigned &rarr; Submit)
              </span>
              <span className="text-[var(--text-secondary)]">
                Low: <strong>30m</strong> (2.5 pts) &bull; Medium: <strong>1j</strong> (3.5 pts) &bull; High: <strong>2j</strong> (4.5 pts). Dihitung dari assignment sampai submit.
              </span>
            </div>
            <div
              style={{ padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: '4px' }}
              className="rounded-lg bg-[var(--bg-primary)] border border-[var(--border-primary)]"
            >
              <span className="font-bold text-[var(--text-primary)]">
                2. Motion (Target {STANDARD_MOTION_WEEKLY_POINTS} Pts / 40 Jam Kerja)
              </span>
              <span className="text-[var(--text-secondary)]">
                L1: <strong>2 pts</strong> (&le;2j) &bull; L2: <strong>3 pts</strong> (&le;3.5j) &bull; L3: <strong>4 pts</strong> (&le;5j) &bull; L4: <strong>5 pts</strong> (&le;7j)
              </span>
            </div>
            <div
              style={{ padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: '4px' }}
              className="rounded-lg bg-[var(--bg-primary)] border border-[var(--border-primary)]"
            >
              <span className="font-bold text-[var(--text-primary)]">
                3. Rumus Alokasi 40 Jam/Minggu
              </span>
              <span className="text-[var(--text-secondary)]">
                40 Jam = Jam Desain + Jam Revisi + Jam Review + <strong>Jam Kosong (Idle)</strong>
              </span>
            </div>
          </div>
        </div>
      )}

      {/* 2. FILTER BAR (BALANCED 2-TIER COMPACT BAR) */}
      <div
        style={{ padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: '10px' }}
        className="rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-primary)] shadow-xs"
      >
        {/* Row 1: Team Selector Pills & Date Range Selectors */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 flex-wrap">
          {/* Team Selector Pills */}
          <div
            style={{ padding: '3px', gap: '3px' }}
            className="inline-flex items-center rounded-lg bg-[var(--bg-primary)] border border-[var(--border-primary)] shrink-0 self-start"
          >
            <button
              type="button"
              onClick={() => setTeamType('ALL')}
              style={{ padding: '5px 12px' }}
              className={`text-xs font-semibold rounded-md transition-all cursor-pointer ${
                teamType === 'ALL'
                  ? 'bg-[var(--accent-blue)] text-white shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Semua ({designerMetrics.length})
            </button>
            <button
              type="button"
              onClick={() => setTeamType('GD')}
              style={{ padding: '5px 12px', gap: '5px' }}
              className={`inline-flex items-center text-xs font-semibold rounded-md transition-all cursor-pointer ${
                teamType === 'GD'
                  ? 'bg-[var(--accent-blue)] text-white shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>GD</span>
            </button>
            <button
              type="button"
              onClick={() => setTeamType('MOTION')}
              style={{ padding: '5px 12px', gap: '5px' }}
              className={`inline-flex items-center text-xs font-semibold rounded-md transition-all cursor-pointer ${
                teamType === 'MOTION'
                  ? 'bg-[var(--accent-blue)] text-white shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Film className="w-3.5 h-3.5" />
              <span>Motion</span>
            </button>
          </div>

          {/* Selectors Group: Periode, Bulan, Tahun, Reset */}
          <div className="flex items-center gap-2.5 flex-wrap">
            {/* Period / Week Selector */}
            <div className="flex items-center gap-1.5 shrink-0">
              <label className="text-[11px] font-semibold text-[var(--text-secondary)] uppercase tracking-wider">
                Periode:
              </label>
              <select
                value={filterWeek}
                onChange={(e) => setFilterWeek(e.target.value)}
                style={{ height: '34px', width: 'auto', paddingLeft: '10px', paddingRight: '28px' }}
                className="select text-xs"
              >
                <option value="LAST_7_DAYS">1 Minggu Terakhir (40 Jam)</option>
                <option value="W1">Minggu 1 / Tgl 1-7 (40 Jam)</option>
                <option value="W2">Minggu 2 / Tgl 8-14 (40 Jam)</option>
                <option value="W3">Minggu 3 / Tgl 15-21 (40 Jam)</option>
                <option value="W4">Minggu 4 / Tgl 22-Akhir (40 Jam)</option>
                <option value="all">1 Bulan Penuh (160 Jam)</option>
              </select>
            </div>

            {/* Month Selector */}
            <div className="flex items-center gap-1.5 shrink-0">
              <label className="text-[11px] font-semibold text-[var(--text-secondary)] uppercase tracking-wider">
                Bulan:
              </label>
              <select
                value={filterMonth}
                disabled={filterWeek === 'LAST_7_DAYS'}
                onChange={(e) => setFilterMonth(e.target.value)}
                style={{ height: '34px', width: 'auto', paddingLeft: '10px', paddingRight: '28px' }}
                className="select text-xs disabled:opacity-50"
              >
                <option value="all">Semua Bulan</option>
                {MONTH_NAMES_ID.map((name, idx) => {
                  const val = String(idx + 1).padStart(2, '0');
                  return (
                    <option key={val} value={val}>
                      {name}
                    </option>
                  );
                })}
              </select>
            </div>

            {/* Year Selector */}
            <div className="flex items-center gap-1.5 shrink-0">
              <label className="text-[11px] font-semibold text-[var(--text-secondary)] uppercase tracking-wider">
                Tahun:
              </label>
              <select
                value={filterYear}
                disabled={filterWeek === 'LAST_7_DAYS'}
                onChange={(e) => setFilterYear(e.target.value)}
                style={{ height: '34px', width: 'auto', paddingLeft: '10px', paddingRight: '26px' }}
                className="select text-xs disabled:opacity-50"
              >
                <option value="all">Semua</option>
                {availableYears.map((yr) => (
                  <option key={yr} value={yr}>
                    {yr}
                  </option>
                ))}
              </select>
            </div>

            {/* Reset Button */}
            <button
              type="button"
              onClick={handleResetFilters}
              style={{ height: '34px', padding: '0 12px', gap: '5px' }}
              className="inline-flex items-center text-xs font-semibold rounded-lg bg-[var(--bg-primary)] hover:bg-[var(--bg-tertiary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-primary)] transition-colors cursor-pointer shrink-0"
              title="Reset Semua Filter"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset</span>
            </button>
          </div>
        </div>

        {/* Row 2: Search Input & Period Context Badge */}
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
          {/* Search Input */}
          <div className="relative flex items-center flex-1">
            <Search
              className="w-4 h-4 text-[var(--text-muted)] pointer-events-none"
              style={{ position: 'absolute', left: '12px' }}
            />
            <input
              type="text"
              aria-label="Cari Anggota / Task"
              placeholder="Cari nama desainer, kode task, klien..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{
                height: '34px',
                paddingLeft: '38px',
                paddingRight: searchQuery ? '30px' : '12px',
              }}
              className="w-full text-xs rounded-lg bg-[var(--bg-primary)] border border-[var(--border-primary)] text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-blue)]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                style={{ position: 'absolute', right: '9px' }}
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                title="Hapus pencarian"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Active Period Info Chip */}
          <div
            style={{ height: '34px', padding: '0 12px', gap: '6px' }}
            className="hidden sm:inline-flex items-center rounded-lg bg-[var(--bg-primary)] border border-[var(--border-primary)] text-xs text-[var(--text-secondary)] shrink-0"
          >
            <Calendar className="w-3.5 h-3.5 text-[var(--accent-blue)]" />
            <span>Basis: <strong className="text-[var(--text-primary)]">{summaryKPIs.period_label}</strong> ({capacityPerPerson}j/PIC)</span>
          </div>
        </div>
      </div>

      {/* 3. 4 KPI CARDS (BREATHABLE SPACING) */}
      <div
        style={{ gap: '14px' }}
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4"
      >
        {/* Card 1: Poin (Pts) */}
        <div
          style={{
            padding: '14px 16px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            gap: '10px',
          }}
          className="rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-primary)] shadow-xs"
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                1. Perolehan Poin (Pts)
              </span>
              <Award className="w-4 h-4 text-emerald-400 shrink-0" />
            </div>
            <div style={{ gap: '6px' }} className="flex items-baseline">
              <span className="text-2xl font-extrabold text-[var(--text-primary)] leading-none">
                {summaryKPIs.total_team_points}
              </span>
              <span className="text-xs font-semibold text-[var(--text-muted)]">
                / {summaryKPIs.target_team_points} Pts Target
              </span>
            </div>
            <div
              style={{ height: '6px', marginTop: '2px' }}
              className="w-full rounded-full bg-[var(--bg-primary)] overflow-hidden border border-[var(--border-primary)]"
            >
              <div
                className="h-full rounded-full bg-emerald-500 transition-all duration-300"
                style={{ width: `${teamPointsAchievementPct}%` }}
              />
            </div>
          </div>
          <div
            style={{ paddingTop: '8px' }}
            className="flex items-center justify-between text-xs text-[var(--text-secondary)] border-t border-[var(--border-secondary)]"
          >
            <span>
              Selesai: <strong className="text-[var(--text-primary)]">{summaryKPIs.total_completed_tasks} task</strong>
            </span>
            <span>
              Berjalan: <strong className="text-amber-400">{summaryKPIs.total_active_tasks} task</strong>
            </span>
          </div>
        </div>

        {/* Card 2: Utilisasi Jam Kerja */}
        <div
          style={{
            padding: '14px 16px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            gap: '10px',
          }}
          className="rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-primary)] shadow-xs"
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                2. Jam Kerja ({capacityPerPerson}j/PIC)
              </span>
              <Target className="w-4 h-4 text-[var(--accent-blue)] shrink-0" />
            </div>
            <div style={{ gap: '6px' }} className="flex items-baseline">
              <span className="text-2xl font-extrabold text-[var(--text-primary)] leading-none">
                {summaryKPIs.total_effective_hours}j
              </span>
              <span className="text-xs font-semibold text-[var(--accent-blue)]">
                ({summaryKPIs.avg_time_utilization_rate}% dari {summaryKPIs.total_capacity_hours}j)
              </span>
            </div>
            <span className="text-[11px] text-[var(--text-muted)]">
              Basis 8 jam/hari &times; 5 hari kerja = 40 jam/minggu
            </span>
          </div>
          <div
            style={{ paddingTop: '8px' }}
            className="flex items-center justify-between text-xs text-[var(--text-secondary)] border-t border-[var(--border-secondary)]"
          >
            <span>
              Kosong (Idle): <strong className="text-amber-400">{summaryKPIs.total_idle_hours}j</strong>
            </span>
            <span>
              Rasio: <strong className="text-[var(--text-primary)]">{summaryKPIs.overall_points_per_hour} pts/j</strong>
            </span>
          </div>
        </div>

        {/* Card 3: Ditugaskan -> Submit */}
        <div
          style={{
            padding: '14px 16px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            gap: '10px',
          }}
          className="rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-primary)] shadow-xs"
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                3. Ditugaskan &rarr; Submit
              </span>
              <Clock className="w-4 h-4 text-cyan-400 shrink-0" />
            </div>
            <div style={{ gap: '6px' }} className="flex items-baseline">
              <span className="text-2xl font-extrabold text-[var(--text-primary)] leading-none">
                {summaryKPIs.avg_design_duration_formatted}
              </span>
              <span className="text-xs font-semibold text-cyan-400">
                Rata-rata Submit
              </span>
            </div>
            <span className="text-[11px] text-[var(--text-muted)]">
              Jam Efektif: <strong>{summaryKPIs.avg_effective_hours}j</strong> &bull; Kalender: <strong>{formatFriendlyDuration(summaryKPIs.avg_turnaround_hours)}</strong>
            </span>
          </div>
          <div
            style={{ paddingTop: '8px' }}
            className="flex items-center justify-between text-xs text-[var(--text-secondary)] border-t border-[var(--border-secondary)]"
          >
            <span>
              Tepat Target: <strong className="text-emerald-400">{summaryKPIs.overall_on_time_submission_rate}%</strong>
            </span>
            <span>
              Target: <strong className="text-cyan-400">Low 30m / Med 1j / High 2j</strong>
            </span>
          </div>
        </div>

        {/* Card 4: Audit Waktu Terbuang */}
        <div
          style={{
            padding: '14px 16px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            gap: '10px',
          }}
          className="rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-primary)] shadow-xs"
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                4. Waktu Revisi &amp; Lambat
              </span>
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
            </div>
            <div style={{ gap: '6px' }} className="flex items-baseline">
              <span className="text-2xl font-extrabold text-[var(--text-primary)] leading-none">
                {summaryKPIs.total_wasted_hours}j
              </span>
              <span className="text-xs font-semibold text-amber-400">
                Revisi &amp; Over-Target
              </span>
            </div>
            <span className="text-[11px] text-[var(--text-muted)]">
              Rata-rata waktu revisi: <strong>{formatFriendlyDuration(summaryKPIs.avg_revision_hours)}</strong> / task
            </span>
          </div>
          <div
            style={{ paddingTop: '8px' }}
            className="flex items-center justify-between text-xs text-[var(--text-secondary)] border-t border-[var(--border-secondary)]"
          >
            <span>
              Sekali Jadi: <strong className="text-emerald-400">{summaryKPIs.first_time_right_rate}%</strong>
            </span>
            <span>
              Total PIC: <strong className="text-[var(--text-primary)]">{summaryKPIs.active_designers_count} orang</strong>
            </span>
          </div>
        </div>
      </div>

      {/* 4. VIEW TABS SELECTOR */}
      <div
        style={{ paddingBottom: '10px', gap: '12px' }}
        className="flex items-center justify-between border-b border-[var(--border-primary)] flex-wrap"
      >
        <div style={{ gap: '8px' }} className="flex items-center flex-wrap">
          <button
            type="button"
            onClick={() => setActiveViewTab('LEADERBOARD')}
            style={{ height: '34px', padding: '0 14px', gap: '8px' }}
            className={`inline-flex items-center text-xs font-semibold rounded-lg border transition-all cursor-pointer ${
              activeViewTab === 'LEADERBOARD'
                ? 'bg-[var(--accent-blue)] text-white border-[var(--accent-blue)] shadow-xs'
                : 'bg-[var(--bg-secondary)] text-[var(--text-secondary)] border-[var(--border-primary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>Tracker Performa &amp; Alokasi {capacityPerPerson} Jam</span>
            <span
              style={{ padding: '1px 7px' }}
              className={`text-[10px] rounded-full font-bold ${
                activeViewTab === 'LEADERBOARD'
                  ? 'bg-white/20 text-white'
                  : 'bg-[var(--bg-tertiary)] text-[var(--text-secondary)]'
              }`}
            >
              {designerMetrics.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveViewTab('TASK_LOG')}
            style={{ height: '34px', padding: '0 14px', gap: '8px' }}
            className={`inline-flex items-center text-xs font-semibold rounded-lg border transition-all cursor-pointer ${
              activeViewTab === 'TASK_LOG'
                ? 'bg-[var(--accent-blue)] text-white border-[var(--accent-blue)] shadow-xs'
                : 'bg-[var(--bg-secondary)] text-[var(--text-secondary)] border-[var(--border-primary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Log Waktu Ditugaskan &rarr; Submit</span>
            <span
              style={{ padding: '1px 7px' }}
              className={`text-[10px] rounded-full font-bold ${
                activeViewTab === 'TASK_LOG'
                  ? 'bg-white/20 text-white'
                  : 'bg-[var(--bg-tertiary)] text-[var(--text-secondary)]'
              }`}
            >
              {allTaskRecords.length}
            </span>
          </button>
        </div>

        {/* Legend or Sub-filter */}
        {activeViewTab === 'LEADERBOARD' ? (
          <div style={{ gap: '14px' }} className="flex items-center text-xs text-[var(--text-secondary)] flex-wrap">
            <span style={{ gap: '6px' }} className="inline-flex items-center">
              <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500 inline-block" />
              Produksi Murni
            </span>
            <span style={{ gap: '6px' }} className="inline-flex items-center">
              <span className="w-2.5 h-2.5 rounded-xs bg-amber-500 inline-block" />
              Revisi
            </span>
            <span style={{ gap: '6px' }} className="inline-flex items-center">
              <span className="w-2.5 h-2.5 rounded-xs bg-cyan-500 inline-block" />
              Review
            </span>
            <span style={{ gap: '6px' }} className="inline-flex items-center">
              <span className="w-2.5 h-2.5 rounded-xs bg-[var(--bg-tertiary)] border border-[var(--border-primary)] inline-block" />
              Sisa Jam Kosong (Idle)
            </span>
          </div>
        ) : (
          <div style={{ gap: '8px' }} className="flex items-center text-xs">
            <span className="text-[11px] text-[var(--text-secondary)] font-semibold uppercase">Filter Log:</span>
            <select
              value={taskLogStatus}
              onChange={(e) => setTaskLogStatus(e.target.value as any)}
              style={{ height: '32px', width: 'auto', paddingLeft: '10px', paddingRight: '26px' }}
              className="select text-xs"
            >
              <option value="ALL">Semua Task ({allTaskRecords.length})</option>
              <option value="COMPLETED">
                Selesai / Approved ({allTaskRecords.filter((t) => t.is_completed).length})
              </option>
              <option value="IN_PROGRESS">
                Sedang Dikerjakan ({allTaskRecords.filter((t) => !t.is_completed).length})
              </option>
              <option value="SLOW">
                Perlu Evaluasi / Over-Target ({allTaskRecords.filter((t) => t.speed_status === 'SLOW' || t.revision_count > 0).length})
              </option>
            </select>
          </div>
        )}
      </div>

      {/* 5. MAIN CONTENT */}
      {loading ? (
        <div
          style={{ padding: '48px' }}
          className="flex items-center justify-center bg-[var(--bg-secondary)] rounded-xl border border-[var(--border-primary)]"
        >
          <div style={{ gap: '8px' }} className="flex flex-col items-center">
            <div className="w-7 h-7 border-2 border-[var(--accent-blue)] border-t-transparent rounded-full animate-spin" />
            <span className="text-xs text-[var(--text-secondary)]">Memuat data tracker produktivitas...</span>
          </div>
        </div>
      ) : activeViewTab === 'LEADERBOARD' ? (
        /* TAB 1: GD & MOTION WEEKLY 40-HOUR TRACKER TABLE */
        designerMetrics.length === 0 ? (
          <div
            style={{ padding: '32px', display: 'flex', flexDirection: 'column', gap: '8px' }}
            className="text-center bg-[var(--bg-secondary)] rounded-xl border border-[var(--border-primary)]"
          >
            <Briefcase className="w-8 h-8 text-[var(--text-muted)] mx-auto" />
            <p className="text-sm font-semibold text-[var(--text-primary)]">
              Tidak ada personel GD / Motion yang ditemukan untuk filter ini
            </p>
            <p className="text-xs text-[var(--text-secondary)] max-w-md mx-auto">
              Coba pilih periode &ldquo;1 Minggu Terakhir (40 Jam)&rdquo; atau klik tombol Reset.
            </p>
          </div>
        ) : (
          <div className="rounded-xl border border-[var(--border-primary)] bg-[var(--bg-secondary)] overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-[var(--text-secondary)]">
                <thead className="bg-[var(--bg-tertiary)] text-[var(--text-primary)] text-[11px] uppercase font-bold border-b border-[var(--border-primary)]">
                  <tr>
                    <th style={{ ...thCenterStyle, width: '52px' }}>Rank</th>
                    <th style={thStyle}>Personel GD / Motion</th>
                    <th style={thCenterStyle}>Poin (Pts) vs Target</th>
                    <th style={thCenterStyle}>Output Task</th>
                    <th style={{ ...thStyle, minWidth: '260px' }}>
                      Alokasi Jam Kerja (Basis {capacityPerPerson} Jam)
                    </th>
                    <th style={thCenterStyle}>
                      Rata-rata Ditugaskan &rarr; Submit
                    </th>
                    <th style={thCenterStyle}>Sisa Jam Kosong</th>
                    <th style={thCenterStyle}>Status Kinerja</th>
                    <th style={thCenterStyle}>Detail</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-primary)]">
                  {designerMetrics.map((designer) => {
                    const cap = designer.capacity_hours || capacityPerPerson;
                    const activePct = Math.min(100, (designer.active_design_hours / cap) * 100);
                    const revPct = Math.min(100 - activePct, (designer.total_revision_hours / cap) * 100);
                    const waitPct = Math.min(
                      100 - activePct - revPct,
                      (designer.review_wait_hours / cap) * 100
                    );

                    const ptsPct = Math.min(100, designer.points_achievement_rate);

                    const ratingConfig = {
                      OPTIMAL: {
                        label: 'Optimal / Produktif',
                        bg: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
                      },
                      BALANCED: {
                        label: 'Sesuai Standar',
                        bg: 'bg-blue-500/15 text-blue-400 border-blue-500/30',
                      },
                      AVAILABLE: {
                        label: 'Banyak Jam Kosong',
                        bg: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
                      },
                      OVERLOAD: {
                        label: 'Overload (>40j)',
                        bg: 'bg-rose-500/15 text-rose-400 border-rose-500/30',
                      },
                    }[designer.efficiency_rating];

                    return (
                      <tr
                        key={designer.user_id}
                        onClick={() => setSelectedDesigner(designer)}
                        className="hover:bg-[var(--bg-tertiary)]/40 transition-colors cursor-pointer group"
                      >
                        {/* Rank */}
                        <td style={tdCenterStyle}>
                          <span
                            className={`inline-flex items-center justify-center w-6 h-6 rounded-md font-bold text-xs ${
                              designer.rank === 1
                                ? 'bg-amber-500/20 text-amber-400 border border-amber-500/40'
                                : designer.rank === 2
                                ? 'bg-slate-400/20 text-slate-300 border border-slate-400/40'
                                : designer.rank === 3
                                ? 'bg-amber-700/20 text-amber-600 border border-amber-700/40'
                                : 'text-[var(--text-muted)]'
                            }`}
                          >
                            #{designer.rank}
                          </span>
                        </td>

                        {/* Personel GD / Motion */}
                        <td style={tdStyle}>
                          <div style={{ gap: '10px' }} className="flex items-center">
                            <div className="w-8 h-8 rounded-full bg-[var(--accent-blue)]/15 text-[var(--accent-blue)] font-bold flex items-center justify-center border border-[var(--accent-blue)]/30 text-xs shrink-0">
                              {designer.user_initials}
                            </div>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                              <div className="font-bold text-[var(--text-primary)] group-hover:text-[var(--accent-blue)] transition-colors">
                                {designer.user_name}
                              </div>
                              <span
                                style={{ padding: '1px 6px', width: 'fit-content' }}
                                className={`inline-block text-[10px] rounded font-semibold border ${
                                  designer.team_type === 'MOTION'
                                    ? 'bg-purple-500/10 text-purple-300 border-purple-500/20'
                                    : 'bg-cyan-500/10 text-cyan-300 border-cyan-500/20'
                                }`}
                              >
                                {designer.team_type === 'MOTION' ? 'Motion PIC' : 'Graphic Designer'}
                              </span>
                            </div>
                          </div>
                        </td>

                        {/* Poin (Pts) vs Target */}
                        <td style={tdCenterStyle} className="whitespace-nowrap">
                          <div
                            style={{ display: 'inline-flex', flexDirection: 'column', gap: '4px', width: '115px' }}
                            className="items-center"
                          >
                            <div style={{ gap: '4px' }} className="flex items-baseline">
                              <span className="text-sm font-extrabold text-emerald-400">
                                {designer.total_points}
                              </span>
                              <span className="text-[10px] text-[var(--text-muted)]">
                                / {designer.target_points} pts
                              </span>
                            </div>
                            <div className="w-full h-1.5 rounded-full bg-[var(--bg-primary)] overflow-hidden border border-[var(--border-primary)]">
                              <div
                                className="h-full rounded-full bg-emerald-500 transition-all"
                                style={{ width: `${ptsPct}%` }}
                              />
                            </div>
                            <span className="text-[10px] text-[var(--text-muted)]">
                              {designer.points_per_working_hour} pts/jam
                            </span>
                          </div>
                        </td>

                        {/* Output Task */}
                        <td style={tdCenterStyle} className="whitespace-nowrap">
                          <span className="font-bold text-[var(--text-primary)] block">
                            {designer.total_completed_tasks} Approved
                          </span>
                          {designer.total_in_progress_tasks > 0 ? (
                            <span style={{ marginTop: '3px' }} className="block text-[10px] text-amber-400 font-semibold">
                              +{designer.total_in_progress_tasks} sedang dikerjakan
                            </span>
                          ) : (
                            <span style={{ marginTop: '3px' }} className="block text-[10px] text-[var(--text-muted)]">
                              0 task aktif
                            </span>
                          )}
                        </td>

                        {/* Stacked 40-Hour Time Bar */}
                        <td style={tdStyle}>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                            <div className="flex items-center justify-between text-[11px]">
                              <span className="font-bold text-[var(--text-primary)]">
                                Terpakai: {designer.total_effective_hours}j / {cap}j
                              </span>
                              <span className="font-bold text-[var(--accent-blue)]">
                                {designer.time_utilization_rate}%
                              </span>
                            </div>
                            <div className="w-full h-2.5 rounded-full bg-[var(--bg-primary)] overflow-hidden border border-[var(--border-primary)] flex">
                              {activePct > 0 && (
                                <div
                                  className="h-full bg-emerald-500 transition-all"
                                  style={{ width: `${activePct}%` }}
                                  title={`Produksi Murni: ${designer.active_design_hours} jam`}
                                />
                              )}
                              {revPct > 0 && (
                                <div
                                  className="h-full bg-amber-500 transition-all"
                                  style={{ width: `${revPct}%` }}
                                  title={`Revisi: ${designer.total_revision_hours} jam`}
                                />
                              )}
                              {waitPct > 0 && (
                                <div
                                  className="h-full bg-cyan-500 transition-all"
                                  style={{ width: `${waitPct}%` }}
                                  title={`Tunggu Review: ${designer.review_wait_hours} jam`}
                                />
                              )}
                            </div>
                            <div className="flex items-center justify-between text-[10px] text-[var(--text-muted)]">
                              <span>Desain: <strong className="text-emerald-400">{designer.active_design_hours}j</strong></span>
                              <span>Revisi: <strong className="text-amber-400">{designer.total_revision_hours}j</strong></span>
                              <span>Review: <strong className="text-cyan-400">{designer.review_wait_hours}j</strong></span>
                            </div>
                          </div>
                        </td>

                        {/* Rata-rata Ditugaskan -> Submit */}
                        <td style={tdCenterStyle} className="whitespace-nowrap">
                          {designer.total_completed_tasks > 0 ? (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                              <span className="font-bold text-[var(--text-primary)]">
                                Submit: {designer.avg_design_duration_formatted}
                              </span>
                              <span className="text-[10px] text-emerald-400 font-semibold">
                                Tepat: {designer.on_time_submission_rate}%
                              </span>
                              <span className="text-[10px] text-[var(--text-muted)]">
                                Jam Kerja: {formatWorkingHours(designer.avg_effective_hours)}
                              </span>
                            </div>
                          ) : (
                            <span className="text-[11px] text-[var(--text-muted)] italic">
                              Belum ada submit
                            </span>
                          )}
                        </td>

                        {/* Sisa Jam Kosong (Idle) */}
                        <td style={tdCenterStyle} className="whitespace-nowrap">
                          {designer.idle_hours > 0 ? (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                              <span
                                className={`text-xs font-extrabold ${
                                  designer.idle_hours >= cap * 0.4
                                    ? 'text-amber-400'
                                    : 'text-[var(--text-primary)]'
                                }`}
                              >
                                {designer.idle_hours} jam
                              </span>
                              <span className="text-[10px] text-[var(--text-muted)]">
                                belum terpakai
                              </span>
                            </div>
                          ) : (
                            <span className="text-[11px] font-semibold text-emerald-400">
                              Penuh (0j kosong)
                            </span>
                          )}
                        </td>

                        {/* Status Kinerja */}
                        <td style={tdCenterStyle} className="whitespace-nowrap">
                          <span
                            style={{ padding: '3px 9px' }}
                            className={`inline-block text-[10px] rounded-full font-semibold border ${ratingConfig.bg}`}
                          >
                            {ratingConfig.label}
                          </span>
                        </td>

                        {/* Detail Button */}
                        <td style={tdCenterStyle} className="whitespace-nowrap">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedDesigner(designer);
                            }}
                            style={{ padding: '5px 10px', gap: '5px' }}
                            className="inline-flex items-center text-[11px] font-semibold rounded-md bg-[var(--bg-tertiary)] hover:bg-[var(--accent-blue)] hover:text-white text-[var(--text-primary)] border border-[var(--border-primary)] transition-all shadow-xs cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Rincian</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )
      ) : (
        /* TAB 2: LOG WAKTU DITUGASKAN -> SUBMIT PER TASK */
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {selectedTaskInLog && (
            <div className="animate-in fade-in duration-200">
              {renderMonitoringCard(selectedTaskInLog, () => setSelectedTaskInLog(null))}
            </div>
          )}

          {filteredTaskRecords.length === 0 ? (
            <div
              style={{ padding: '32px', display: 'flex', flexDirection: 'column', gap: '8px' }}
              className="text-center bg-[var(--bg-secondary)] rounded-xl border border-[var(--border-primary)]"
            >
              <FileText className="w-8 h-8 text-[var(--text-muted)] mx-auto" />
              <p className="text-sm font-semibold text-[var(--text-primary)]">
                Tidak ada task yang cocok dengan filter log ini
              </p>
            </div>
          ) : (
            <div className="rounded-xl border border-[var(--border-primary)] bg-[var(--bg-secondary)] overflow-hidden shadow-xs">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs text-[var(--text-secondary)]">
                  <thead className="bg-[var(--bg-tertiary)] text-[var(--text-primary)] text-[11px] uppercase font-bold border-b border-[var(--border-primary)]">
                    <tr>
                      <th style={thStyle}>Kode Task</th>
                      <th style={thStyle}>Kampanye &amp; Brand</th>
                      <th style={thStyle}>PIC (GD / Motion)</th>
                      <th style={thCenterStyle}>Poin &amp; Target Ideal</th>
                      <th style={thCenterStyle}>Alur Waktu (Ditugaskan &rarr; Submit)</th>
                      <th style={thCenterStyle}>Waktu Pengerjaan Desain</th>
                      <th style={thCenterStyle}>Breakdown Durasi</th>
                      <th style={thCenterStyle}>Evaluasi Kecepatan</th>
                      <th style={thCenterStyle}>Aset</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-primary)]">
                    {filteredTaskRecords.map((t) => {
                      const speedBadge = {
                        FAST: {
                          label: 'Cepat / Tepat Target',
                          cls: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
                        },
                        ON_TARGET: {
                          label: 'Sesuai Standar',
                          cls: 'bg-blue-500/10 text-blue-400 border-blue-500/20',
                        },
                        SLOW: {
                          label: t.design_over_minutes > 0 ? `Over (+${formatFriendlyMinutes(t.design_over_minutes)})` : `Over (+${t.over_target_hours}j)`,
                          cls: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
                        },
                      }[t.speed_status];

                      const isSelected = selectedTaskInLog?.id === t.id;

                      return (
                        <tr
                          key={t.id}
                          onClick={() => setSelectedTaskInLog(t)}
                          className={`cursor-pointer transition-colors ${
                            isSelected
                              ? 'bg-[var(--accent-blue)]/15 border-l-2 border-l-[var(--accent-blue)]'
                              : 'hover:bg-[var(--bg-tertiary)]/30'
                          }`}
                        >
                        <td style={tdStyle} className="font-mono font-bold text-[var(--text-primary)] whitespace-nowrap">
                          {t.task_code}
                        </td>
                        <td style={{ ...tdStyle, maxWidth: '210px' }}>
                          <div className="font-semibold text-[var(--text-primary)] truncate" title={t.title}>
                            {t.title}
                          </div>
                          <div style={{ marginTop: '2px' }} className="text-[10px] text-[var(--text-muted)] truncate">
                            {t.client_name} &bull; {t.campaign_name}
                          </div>
                        </td>
                        <td style={tdStyle} className="whitespace-nowrap">
                          <span className="font-semibold text-[var(--text-primary)] block">{t.pic_name}</span>
                          <span style={{ marginTop: '2px' }} className="block text-[10px] text-[var(--text-muted)]">{t.team_type}</span>
                        </td>
                        <td style={tdCenterStyle} className="whitespace-nowrap">
                          <span
                            style={{ padding: '2px 7px' }}
                            className="inline-block rounded font-bold text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 text-[11px]"
                          >
                            {t.difficulty_points} pts
                          </span>
                          <span style={{ marginTop: '3px' }} className="block text-[10px] text-[var(--text-muted)] font-medium">
                            Target: {t.target_label || `${t.target_hours}j`}
                          </span>
                        </td>
                        <td style={tdCenterStyle} className="whitespace-nowrap text-[11px]">
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }} className="items-center">
                            <span className="text-[var(--text-secondary)]">
                              Ditugaskan: <strong className="text-[var(--text-primary)]">{formatDisplayDateTime(t.assigned_at)}</strong>
                            </span>
                            {t.submitted_at || t.submission_date ? (
                              <span className="text-emerald-400 font-semibold">
                                Submit: <strong>{formatDisplayDateTime(t.submitted_at || t.submission_date)}</strong>
                              </span>
                            ) : (
                              <span className="text-amber-400 italic font-semibold">
                                Status: {t.status}
                              </span>
                            )}
                          </div>
                        </td>
                        <td style={tdCenterStyle} className="whitespace-nowrap">
                          <span className="font-extrabold text-[var(--text-primary)] text-xs block">
                            {t.design_duration_formatted}
                          </span>
                          <span style={{ marginTop: '3px' }} className="text-[10px] text-[var(--text-muted)] block">
                            Jam Kerja: {formatWorkingHours(t.effective_working_hours)}
                          </span>
                        </td>
                        <td style={tdCenterStyle} className="whitespace-nowrap text-[10px]">
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                            <div>
                              Kerja PIC: <strong className="text-emerald-400">{t.active_production_hours}j</strong>
                              {' '}&bull;{' '}
                              Review: <strong className="text-cyan-400">{t.review_wait_hours}j</strong>
                            </div>
                            <div>
                              {t.revision_count > 0 ? (
                                <span className="text-amber-400 font-semibold">
                                  Revisi {t.revision_count}x ({t.revision_hours}j)
                                </span>
                              ) : (
                                <span className="text-emerald-400">0 Revisi (Sekali Jadi)</span>
                              )}
                            </div>
                          </div>
                        </td>
                        <td style={tdCenterStyle} className="whitespace-nowrap">
                          <span
                            style={{ padding: '3px 9px' }}
                            className={`inline-block text-[10px] rounded-full font-semibold border ${speedBadge.cls}`}
                          >
                            {speedBadge.label}
                          </span>
                        </td>
                        <td style={tdCenterStyle} className="whitespace-nowrap">
                          {t.final_asset_link || t.link_motion ? (
                            <a
                              href={sanitizeUrl(t.final_asset_link || t.link_motion || '')}
                              target="_blank"
                              rel="noopener noreferrer"
                              style={{ gap: '4px' }}
                              className="inline-flex items-center text-[var(--accent-blue)] hover:underline text-[11px] font-semibold"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                              <span>Buka</span>
                            </a>
                          ) : (
                            <span className="text-[10px] text-[var(--text-muted)]">-</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    )}

      {/* 6. MODAL RINCIAN AUDIT WAKTU & TASK PER DESAINER / MOTION */}
      {activeModalDesigner && (() => {
        const modalCap = activeModalDesigner.capacity_hours || capacityPerPerson;
        const modalActivePct = Math.min(100, Number(((activeModalDesigner.active_design_hours / modalCap) * 100).toFixed(1)));
        const modalRevPct = Math.min(
          Number((100 - modalActivePct).toFixed(1)),
          Number(((activeModalDesigner.total_revision_hours / modalCap) * 100).toFixed(1))
        );
        const modalWaitPct = Math.min(
          Number((100 - modalActivePct - modalRevPct).toFixed(1)),
          Number(((activeModalDesigner.review_wait_hours / modalCap) * 100).toFixed(1))
        );
        const modalIdlePct = Number(Math.max(0, 100 - modalActivePct - modalRevPct - modalWaitPct).toFixed(1));
        const modalPtsPct = Math.min(100, activeModalDesigner.points_achievement_rate);

        return (
          <ModalPortal>
            <div
              style={{ padding: '16px' }}
              className="modal-overlay"
              onClick={() => {
                setSelectedDesigner(null);
                setSelectedTaskInModal(null);
              }}
            >
              <div
                className="w-full max-w-5xl max-h-[92vh] flex flex-col rounded-2xl bg-[var(--bg-secondary)] border border-[var(--border-primary)] shadow-2xl overflow-hidden"
                onClick={(e) => e.stopPropagation()}
              >
              {/* Modal Header */}
              <div
                style={{ padding: '14px 20px' }}
                className="border-b border-[var(--border-primary)] bg-[var(--bg-tertiary)]/40 flex items-center justify-between"
              >
                <div style={{ gap: '12px' }} className="flex items-center">
                  <div className="w-10 h-10 rounded-full bg-[var(--accent-blue)]/15 text-[var(--accent-blue)] font-bold flex items-center justify-center border border-[var(--accent-blue)]/30 text-sm shrink-0">
                    {activeModalDesigner.user_initials}
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                    <div style={{ gap: '8px' }} className="flex items-center flex-wrap">
                      <h2 className="text-base sm:text-lg font-bold text-[var(--text-primary)]">
                        {activeModalDesigner.user_name}
                      </h2>
                      <span
                        style={{ padding: '2px 8px' }}
                        className="text-[10px] rounded-full font-semibold border bg-cyan-500/10 text-cyan-300 border-cyan-500/20"
                      >
                        {activeModalDesigner.team_type === 'MOTION' ? 'Motion PIC' : 'Graphic Designer'}
                      </span>
                      <span
                        style={{ padding: '2px 8px' }}
                        className="text-[10px] rounded-full font-semibold border bg-[var(--bg-primary)] text-[var(--text-secondary)] border-[var(--border-primary)]"
                      >
                        Peringkat #{activeModalDesigner.rank}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--text-secondary)]">
                      Periode: <strong>{summaryKPIs.period_label}</strong> &bull; {activeModalDesigner.total_completed_tasks} task selesai &bull; {activeModalDesigner.total_in_progress_tasks} task berjalan
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                setSelectedDesigner(null);
                setSelectedTaskInModal(null);
              }}
                  style={{ padding: '6px' }}
                  className="rounded-lg bg-[var(--bg-primary)] border border-[var(--border-primary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                  title="Tutup (ESC)"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Scrollable Modal Body */}
              <div
                style={{ padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: '16px' }}
                className="flex-1 overflow-y-auto"
              >
                {/* SECTION A: DETAILED VISUAL TIME-ALLOCATION CHART & POINTS PROGRESS */}
                <div
                  style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: '14px' }}
                  className="rounded-xl bg-[var(--bg-primary)] border border-[var(--border-primary)] shadow-xs"
                >
                  {/* Chart Header Row */}
                  <div
                    style={{ gap: '12px' }}
                    className="flex flex-col sm:flex-row sm:items-center justify-between"
                  >
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                      <div style={{ gap: '8px' }} className="flex items-center">
                        <Gauge className="w-4 h-4 text-[var(--accent-blue)]" />
                        <span className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)]">
                          Chart Alokasi Jam Kerja ({modalCap} Jam / {modalCap / STANDARD_DAILY_HOURS} Hari Kerja)
                        </span>
                      </div>
                      <span className="text-[11px] text-[var(--text-muted)]">
                        Rincian pemanfaatan jam kerja efektif (8 jam/hari): Desain Murni vs Revisi vs Tunggu Review vs Jam Kosong
                      </span>
                    </div>

                    <div style={{ gap: '10px' }} className="flex items-center flex-wrap">
                      <div
                        style={{ padding: '5px 10px' }}
                        className="rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-primary)] text-xs"
                      >
                        <span className="text-[var(--text-secondary)]">Terpakai: </span>
                        <strong className="text-[var(--text-primary)] font-extrabold">
                          {activeModalDesigner.total_effective_hours}j / {modalCap}j
                        </strong>
                      </div>
                      <div
                        style={{ padding: '5px 10px' }}
                        className="rounded-lg bg-[var(--accent-blue)]/15 border border-[var(--accent-blue)]/30 text-xs font-extrabold text-[var(--accent-blue)]"
                      >
                        {activeModalDesigner.time_utilization_rate}% Utilisasi
                      </div>
                    </div>
                  </div>

                  {/* Large Detailed Multi-Segment Bar */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    <div
                      style={{ height: '24px' }}
                      className="w-full rounded-lg bg-[var(--bg-secondary)] overflow-hidden border border-[var(--border-primary)] flex relative shadow-inner"
                    >
                      {/* Segment 1: Active Design (Emerald) */}
                      {modalActivePct > 0 && (
                        <div
                          className="h-full bg-emerald-500 transition-all flex items-center justify-center overflow-hidden text-[10px] font-bold text-white whitespace-nowrap"
                          style={{ width: `${modalActivePct}%` }}
                          title={`Desain / Produksi Murni: ${activeModalDesigner.active_design_hours} jam (${modalActivePct}%)`}
                        >
                          {modalActivePct >= 9 ? `Desain ${activeModalDesigner.active_design_hours}j (${modalActivePct}%)` : ''}
                        </div>
                      )}

                      {/* Segment 2: Revision (Amber) */}
                      {modalRevPct > 0 && (
                        <div
                          className="h-full bg-amber-500 transition-all flex items-center justify-center overflow-hidden text-[10px] font-bold text-slate-950 whitespace-nowrap"
                          style={{ width: `${modalRevPct}%` }}
                          title={`Waktu Revisi: ${activeModalDesigner.total_revision_hours} jam (${modalRevPct}%)`}
                        >
                          {modalRevPct >= 8 ? `Revisi ${activeModalDesigner.total_revision_hours}j` : ''}
                        </div>
                      )}

                      {/* Segment 3: Review Wait (Cyan) */}
                      {modalWaitPct > 0 && (
                        <div
                          className="h-full bg-cyan-500 transition-all flex items-center justify-center overflow-hidden text-[10px] font-bold text-slate-950 whitespace-nowrap"
                          style={{ width: `${modalWaitPct}%` }}
                          title={`Tunggu Review: ${activeModalDesigner.review_wait_hours} jam (${modalWaitPct}%)`}
                        >
                          {modalWaitPct >= 8 ? `Review ${activeModalDesigner.review_wait_hours}j` : ''}
                        </div>
                      )}

                      {/* Segment 4: Idle / Remaining Capacity */}
                      {modalIdlePct > 0 && (
                        <div
                          className="h-full transition-all flex items-center justify-center overflow-hidden text-[10px] font-semibold text-[var(--text-muted)] whitespace-nowrap"
                          style={{ width: `${modalIdlePct}%` }}
                          title={`Sisa Jam Kosong (Idle): ${activeModalDesigner.idle_hours} jam (${modalIdlePct}%)`}
                        >
                          {modalIdlePct >= 14 ? `Kosong / Idle: ${activeModalDesigner.idle_hours}j (${modalIdlePct}%)` : ''}
                        </div>
                      )}
                    </div>

                    {/* Scale Markers (0j - 25% - 50% - 75% - 100%) */}
                    <div className="flex items-center justify-between text-[10px] text-[var(--text-muted)] font-mono">
                      <span>0j (0%)</span>
                      <span>{modalCap * 0.25}j (25%)</span>
                      <span>{modalCap * 0.5}j (50%)</span>
                      <span>{modalCap * 0.75}j (75%)</span>
                      <span>{modalCap}j (100% Kuota)</span>
                    </div>

                    {/* Quick Metric Legend Bar (Identical to Activity Tracker Card) */}
                    <div className="flex items-center justify-between text-xs pt-1 px-1 flex-wrap gap-2 border-t border-[var(--border-secondary)]/50 mt-1">
                      <div className="flex items-center gap-4 text-xs font-semibold flex-wrap">
                        <span className="text-[var(--text-secondary)]">
                          Desain: <strong className="text-emerald-400">{activeModalDesigner.active_design_hours}j</strong>
                        </span>
                        <span className="text-[var(--text-secondary)]">
                          Revisi: <strong className="text-amber-400">{activeModalDesigner.total_revision_hours}j</strong>
                        </span>
                        <span className="text-[var(--text-secondary)]">
                          Review: <strong className="text-cyan-400">{activeModalDesigner.review_wait_hours}j</strong>
                        </span>
                        <span className="text-[var(--text-secondary)]">
                          Kosong (Idle): <strong className="text-[var(--text-muted)]">{activeModalDesigner.idle_hours}j</strong>
                        </span>
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)] font-medium">
                        Total Kuota: <strong>{modalCap} Jam Kerja</strong> ({modalCap / STANDARD_DAILY_HOURS} Hari)
                      </div>
                    </div>
                  </div>

                  {/* 4 Detailed Breakdown Legend Cards + 1 Points & Speed Card */}
                  <div
                    style={{ gap: '10px' }}
                    className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 text-xs"
                  >
                    {/* 1. Desain / Produksi Murni */}
                    <div
                      style={{ padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: '4px' }}
                      className="rounded-lg bg-[var(--bg-secondary)] border border-emerald-500/30"
                    >
                      <div style={{ gap: '6px' }} className="flex items-center justify-between">
                        <span style={{ gap: '6px' }} className="inline-flex items-center font-bold text-emerald-400 text-[11px]">
                          <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500 inline-block shrink-0" />
                          Desain Murni
                        </span>
                        <span className="text-[10px] font-bold text-emerald-400">{modalActivePct}%</span>
                      </div>
                      <div className="text-base font-extrabold text-[var(--text-primary)]">
                        {activeModalDesigner.active_design_hours} jam
                      </div>
                      <span className="text-[10px] text-[var(--text-muted)]">
                        Setara {(activeModalDesigner.active_design_hours / STANDARD_DAILY_HOURS).toFixed(1).replace('.0', '')} hari kerja fokus
                      </span>
                    </div>

                    {/* 2. Waktu Revisi */}
                    <div
                      style={{ padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: '4px' }}
                      className="rounded-lg bg-[var(--bg-secondary)] border border-amber-500/30"
                    >
                      <div style={{ gap: '6px' }} className="flex items-center justify-between">
                        <span style={{ gap: '6px' }} className="inline-flex items-center font-bold text-amber-400 text-[11px]">
                          <span className="w-2.5 h-2.5 rounded-xs bg-amber-500 inline-block shrink-0" />
                          Waktu Revisi
                        </span>
                        <span className="text-[10px] font-bold text-amber-400">{modalRevPct}%</span>
                      </div>
                      <div className="text-base font-extrabold text-[var(--text-primary)]">
                        {activeModalDesigner.total_revision_hours} jam
                      </div>
                      <span className="text-[10px] text-[var(--text-muted)]">
                        {activeModalDesigner.total_revision_count}x revisi &bull; Sekali Approve {activeModalDesigner.first_time_approval_rate}%
                      </span>
                    </div>

                    {/* 3. Waktu Review / Approval */}
                    <div
                      style={{ padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: '4px' }}
                      className="rounded-lg bg-[var(--bg-secondary)] border border-cyan-500/30"
                    >
                      <div style={{ gap: '6px' }} className="flex items-center justify-between">
                        <span style={{ gap: '6px' }} className="inline-flex items-center font-bold text-cyan-400 text-[11px]">
                          <span className="w-2.5 h-2.5 rounded-xs bg-cyan-500 inline-block shrink-0" />
                          Tunggu Review
                        </span>
                        <span className="text-[10px] font-bold text-cyan-400">{modalWaitPct}%</span>
                      </div>
                      <div className="text-base font-extrabold text-[var(--text-primary)]">
                        {activeModalDesigner.review_wait_hours} jam
                      </div>
                      <span className="text-[10px] text-[var(--text-muted)]">
                        Rata selesai: {formatWorkingHours(activeModalDesigner.avg_effective_hours)}/task
                      </span>
                    </div>

                    {/* 4. Sisa Jam Kosong (Idle) */}
                    <div
                      style={{ padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: '4px' }}
                      className="rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-primary)]"
                    >
                      <div style={{ gap: '6px' }} className="flex items-center justify-between">
                        <span style={{ gap: '6px' }} className="inline-flex items-center font-bold text-[var(--text-secondary)] text-[11px]">
                          <span className="w-2.5 h-2.5 rounded-xs bg-[var(--bg-tertiary)] border border-[var(--border-primary)] inline-block shrink-0" />
                          Sisa Jam Kosong
                        </span>
                        <span className="text-[10px] font-bold text-[var(--text-muted)]">{modalIdlePct}%</span>
                      </div>
                      <div className="text-base font-extrabold text-amber-400">
                        {activeModalDesigner.idle_hours} jam
                      </div>
                      <span className="text-[10px] text-[var(--text-muted)]">
                        Setara {(activeModalDesigner.idle_hours / STANDARD_DAILY_HOURS).toFixed(1).replace('.0', '')} hari kerja belum terpakai
                      </span>
                    </div>

                    {/* 5. Target Poin (Pts) & Kecepatan */}
                    <div
                      style={{ padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: '4px' }}
                      className="rounded-lg bg-[var(--bg-secondary)] border border-[var(--accent-blue)]/30"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-[var(--accent-blue)] text-[11px]">
                          Target Poin (Pts)
                        </span>
                        <span className="text-[10px] font-bold text-emerald-400">
                          {activeModalDesigner.points_achievement_rate}%
                        </span>
                      </div>
                      <div className="text-base font-extrabold text-emerald-400">
                        {activeModalDesigner.total_points} / {activeModalDesigner.target_points} pts
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-[var(--bg-primary)] overflow-hidden border border-[var(--border-primary)]">
                        <div
                          className="h-full rounded-full bg-emerald-500 transition-all"
                          style={{ width: `${modalPtsPct}%` }}
                        />
                      </div>
                      <span className="text-[10px] text-[var(--text-muted)]">
                        Kecepatan: <strong>{activeModalDesigner.points_per_working_hour} pts/jam</strong>
                      </span>
                    </div>
                  </div>
                </div>

                {/* SECTION B: TASK HISTORY TABLE WITH PER-TASK MINI BAR & MONITORING */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <div>
                      <h3 className="text-xs font-bold text-[var(--text-primary)] uppercase tracking-wider">
                        Daftar Riwayat Waktu Tugas ({activeModalDesigner.tasks.length} Task)
                      </h3>
                      <span className="text-[11px] text-[var(--text-muted)]">
                        Pilih baris task di bawah untuk melihat kartu monitoring waktu (Assigned &rarr; Submit)
                      </span>
                    </div>
                  </div>

                  {/* Featured Monitoring Card for Inspected Task */}
                  {activeModalDesigner.tasks.length > 0 && (() => {
                    const activeTask =
                      selectedTaskInModal && activeModalDesigner.tasks.some((x) => x.id === selectedTaskInModal.id)
                        ? selectedTaskInModal
                        : activeModalDesigner.tasks[0];
                    return renderMonitoringCard(activeTask);
                  })()}

                  {activeModalDesigner.tasks.length === 0 ? (
                    <div
                      style={{ padding: '32px' }}
                      className="text-center rounded-lg border border-[var(--border-primary)] bg-[var(--bg-primary)] text-xs text-[var(--text-secondary)]"
                    >
                      Tidak ada tugas yang tercatat untuk personel ini pada periode terpilih ({modalCap} jam kerja masih kosong/tersedia).
                    </div>
                  ) : (
                    <div className="overflow-x-auto rounded-lg border border-[var(--border-primary)] bg-[var(--bg-primary)]">
                      <table className="w-full text-left text-xs text-[var(--text-secondary)]">
                        <thead className="bg-[var(--bg-tertiary)] text-[var(--text-primary)] text-[11px] uppercase font-bold border-b border-[var(--border-primary)]">
                          <tr>
                            <th style={thStyle}>Kode</th>
                            <th style={thStyle}>Kampanye &amp; Klien</th>
                            <th style={thCenterStyle}>Poin &amp; Target</th>
                            <th style={thCenterStyle}>Ditugaskan</th>
                            <th style={thCenterStyle}>Submit</th>
                            <th style={thCenterStyle}>Waktu Desain</th>
                            <th style={{ ...thStyle, minWidth: '210px' }}>Chart Rincian Jam Task</th>
                            <th style={thCenterStyle}>Evaluasi</th>
                            <th style={thCenterStyle}>Aset</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--border-primary)]">
                          {activeModalDesigner.tasks.map((t) => {
                            const totalTaskH = Math.max(0.5, t.effective_working_hours);
                            const pureDesignH = Number(
                              Math.max(0.2, t.active_production_hours - t.revision_hours).toFixed(1)
                            );
                            const revH = Number(
                              Math.min(t.active_production_hours - pureDesignH, t.revision_hours).toFixed(1)
                            );
                            const waitH = t.review_wait_hours;

                            const tDesignPct = Math.min(100, (pureDesignH / totalTaskH) * 100);
                            const tRevPct = Math.min(100 - tDesignPct, (revH / totalTaskH) * 100);
                            const tWaitPct = Math.min(100 - tDesignPct - tRevPct, (waitH / totalTaskH) * 100);

                            const isRowSelected =
                              selectedTaskInModal?.id === t.id ||
                              (!selectedTaskInModal && activeModalDesigner.tasks[0]?.id === t.id);

                            return (
                              <tr
                                key={t.id}
                                onClick={() => setSelectedTaskInModal(t)}
                                className={`cursor-pointer transition-colors ${
                                  isRowSelected
                                    ? 'bg-[var(--accent-blue)]/15 border-l-2 border-l-[var(--accent-blue)]'
                                    : 'hover:bg-[var(--bg-tertiary)]/30'
                                }`}
                              >
                                <td style={tdStyle} className="font-mono font-bold text-[var(--text-primary)] whitespace-nowrap">
                                  {t.task_code}
                                </td>
                                <td style={{ ...tdStyle, maxWidth: '180px' }}>
                                  <div className="font-semibold text-[var(--text-primary)] truncate">{t.title}</div>
                                  <div style={{ marginTop: '2px' }} className="text-[10px] text-[var(--text-muted)]">{t.client_name}</div>
                                </td>
                                <td style={tdCenterStyle} className="whitespace-nowrap">
                                  <span className="font-bold text-emerald-400">{t.difficulty_points} pts</span>
                                  <span style={{ marginTop: '2px' }} className="block text-[10px] text-[var(--text-muted)] font-medium">
                                    Target: {t.target_label || `${t.target_hours}j`}
                                  </span>
                                </td>
                                <td style={tdCenterStyle} className="whitespace-nowrap text-[11px]">
                                  {formatDisplayDateTime(t.assigned_at)}
                                </td>
                                <td style={tdCenterStyle} className="whitespace-nowrap text-[11px]">
                                  {t.submitted_at || t.submission_date ? (
                                    <span className="text-emerald-400 font-semibold">
                                      {formatDisplayDateTime(t.submitted_at || t.submission_date)}
                                    </span>
                                  ) : (
                                    <span className="text-amber-400 italic font-semibold">Sedang Berjalan</span>
                                  )}
                                </td>
                                <td style={tdCenterStyle} className="whitespace-nowrap">
                                  <span className="font-bold text-[var(--text-primary)] block">
                                    {t.design_duration_formatted}
                                  </span>
                                  <span style={{ marginTop: '2px' }} className="block text-[10px] text-[var(--text-muted)]">
                                    Jam Kerja: {formatWorkingHours(t.effective_working_hours)}
                                  </span>
                                </td>
                                <td style={tdStyle}>
                                  <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                    <div className="w-full h-2 rounded-full bg-[var(--bg-secondary)] overflow-hidden border border-[var(--border-primary)] flex">
                                      {tDesignPct > 0 && (
                                        <div
                                          className="h-full bg-emerald-500"
                                          style={{ width: `${tDesignPct}%` }}
                                          title={`Desain: ${pureDesignH}j`}
                                        />
                                      )}
                                      {tRevPct > 0 && (
                                        <div
                                          className="h-full bg-amber-500"
                                          style={{ width: `${tRevPct}%` }}
                                          title={`Revisi: ${revH}j`}
                                        />
                                      )}
                                      {tWaitPct > 0 && (
                                        <div
                                          className="h-full bg-cyan-500"
                                          style={{ width: `${tWaitPct}%` }}
                                          title={`Review: ${waitH}j`}
                                        />
                                      )}
                                    </div>
                                    <div className="flex items-center justify-between text-[10px] text-[var(--text-muted)]">
                                      <span>Desain: <strong className="text-emerald-400">{pureDesignH}j</strong></span>
                                      <span>Revisi: <strong className="text-amber-400">{revH}j ({t.revision_count}x)</strong></span>
                                      <span>Review: <strong className="text-cyan-400">{waitH}j</strong></span>
                                    </div>
                                  </div>
                                </td>
                                <td style={tdCenterStyle} className="whitespace-nowrap">
                                  <span
                                    style={{ padding: '3px 8px' }}
                                    className={`inline-block text-[10px] rounded-full font-semibold border ${
                                      t.speed_status === 'FAST'
                                        ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                                        : t.speed_status === 'ON_TARGET'
                                        ? 'bg-blue-500/10 text-blue-400 border-blue-500/20'
                                        : 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                                    }`}
                                  >
                                    {t.speed_status === 'FAST'
                                      ? 'Cepat'
                                      : t.speed_status === 'ON_TARGET'
                                      ? 'Sesuai'
                                      : t.design_over_minutes > 0
                                      ? `Lambat (+${formatFriendlyMinutes(t.design_over_minutes)})`
                                      : `Lambat (+${t.over_target_hours}j)`}
                                  </span>
                                </td>
                                <td style={tdCenterStyle} className="whitespace-nowrap">
                                  {t.final_asset_link || t.link_motion ? (
                                    <a
                                      href={sanitizeUrl(t.final_asset_link || t.link_motion || '')}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      style={{ gap: '4px' }}
                                      className="inline-flex items-center text-[var(--accent-blue)] hover:underline text-[11px]"
                                    >
                                      <ExternalLink className="w-3 h-3" />
                                      <span>Link</span>
                                    </a>
                                  ) : (
                                    <span className="text-[10px] text-[var(--text-muted)]">-</span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>

              {/* Modal Footer */}
              <div
                style={{ padding: '12px 20px' }}
                className="border-t border-[var(--border-primary)] bg-[var(--bg-tertiary)]/20 flex items-center justify-end"
              >
                <button
                  type="button"
                  onClick={() => {
                setSelectedDesigner(null);
                setSelectedTaskInModal(null);
              }}
                  style={{ padding: '6px 16px' }}
                  className="text-xs font-semibold rounded-lg bg-[var(--bg-secondary)] hover:bg-[var(--bg-tertiary)] text-[var(--text-primary)] border border-[var(--border-primary)] transition-colors cursor-pointer"
                >
                  Tutup
                </button>
              </div>
            </div>
          </div>
        </ModalPortal>
        );
      })()}
    </div>
  );
}
