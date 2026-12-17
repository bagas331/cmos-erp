'use client';

import React, { useEffect, useState, useMemo, useCallback, Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  CheckCircle2,
  Clock,
  Layers,
  ShoppingBag,
  Film,
  Search,
  RefreshCw,
  ExternalLink,
  Undo2,
  Eye,
  X,
  Download,
  ShieldAlert,
  LayoutGrid,
  List,
  Calendar,
  ArrowUpRight,
  Loader2,
  MonitorCheck,
  Archive,
  RotateCcw,
  FileText,
  User as UserIcon,
} from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { usePersistedState } from '@/lib/use-persistent-state';
import { getOperatorTaskItems, updateOperatorTaskStatus } from '@/lib/supabase-store';
import { OperatorTaskItem } from '@/lib/types';
import {
  OperatorMonitoringPipeline,
  OperatorMonitoringPipelineFilter,
  OperatorUsageFilter,
  OperatorWeekFilter,
  canAccessOperatorMonitoring,
  computeOperatorMonitoringStats,
  filterOperatorMonitoringItems,
  getOperatorItemAeDateAndWeek,
  getOperatorItemAeName,
  getOperatorItemPipeline,
  getOperatorItemPipelineHref,
  getOperatorItemPipelineLabel,
  isOperatorItemArchived,
  isOperatorItemUsed,
} from '@/lib/operator-monitoring';
import {
  extractErrorMessage,
  formatDisplayDate,
  formatDisplayDateTime,
  sanitizeUrl,
} from '@/lib/utils';
import { downloadCSV } from '@/lib/export';
import { ModalPortal } from '@/components/modal-portal';

const PIPELINE_BADGE_STYLES: Record<OperatorMonitoringPipeline, string> = {
  GD_MOCKUP: 'bg-blue-500/12 text-blue-400 border-blue-500/30',
  GD_NON_MOCKUP: 'bg-cyan-500/12 text-cyan-400 border-cyan-500/30',
  MOTION: 'bg-pink-500/12 text-pink-400 border-pink-500/30',
};

const PIPELINE_ICONS: Record<OperatorMonitoringPipeline, React.ComponentType<{ className?: string }>> = {
  GD_MOCKUP: Layers,
  GD_NON_MOCKUP: ShoppingBag,
  MOTION: Film,
};

function getItemKey(item: Pick<OperatorTaskItem, 'id' | 'source_type'>): string {
  return `${item.source_type}:${item.id}`;
}

export default function OperatorMonitoringPage() {
  return (
    <Suspense
      fallback={
        <div className="flex items-center justify-center min-h-[360px]">
          <div
            className="w-8 h-8 border-2 rounded-full animate-spin"
            style={{ borderColor: 'var(--border-primary)', borderTopColor: 'var(--accent-blue)' }}
          />
        </div>
      }
    >
      <OperatorMonitoringContent />
    </Suspense>
  );
}

function OperatorMonitoringContent() {
  const { user, isLoading: authLoading } = useAuth();
  const searchParams = useSearchParams();

  const [items, setItems] = useState<OperatorTaskItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [selectedItemKey, setSelectedItemKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<{
    text: string;
    href?: string;
    linkLabel?: string;
    tone?: 'success' | 'info';
  } | null>(null);

  // Filters & view preferences
  const [pipelineFilter, setPipelineFilter] = usePersistedState<OperatorMonitoringPipelineFilter>(
    'cmos_operator_mon_pipeline',
    'ALL'
  );
  const [usageFilter, setUsageFilter] = usePersistedState<OperatorUsageFilter>(
    'cmos_operator_mon_usage',
    'ALL'
  );
  const [brandFilter, setBrandFilter] = usePersistedState<string>('cmos_operator_mon_brand', 'ALL');
  const [weekFilter, setWeekFilter] = usePersistedState<OperatorWeekFilter>(
    'cmos_operator_mon_week',
    'ALL'
  );
  const [includeArchived, setIncludeArchived] = usePersistedState<boolean>(
    'cmos_operator_mon_archived',
    false
  );
  const [viewMode, setViewMode] = usePersistedState<'table' | 'board'>(
    'cmos_operator_mon_view',
    'table'
  );
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [page, setPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(20);

  const hasAccess = canAccessOperatorMonitoring(user?.role_name);

  // Sync URL ?q= parameter from header search
  useEffect(() => {
    const qParam = searchParams?.get('q');
    if (qParam !== null && qParam !== undefined) {
      setSearchQuery(qParam);
    }
  }, [searchParams]);

  // Auto-dismiss feedback notice
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 5500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const loadData = useCallback(async (showSpinner = false) => {
    if (showSpinner) setIsRefreshing(true);
    try {
      const data = await getOperatorTaskItems();
      setItems(data);
      setError(null);
    } catch (err) {
      console.error('Error loading operator monitoring items:', err);
      setError(extractErrorMessage(err) || 'Gagal memuat data aset Operator Monitoring.');
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (!authLoading && hasAccess) {
      void loadData(false);
    } else if (!authLoading) {
      setIsLoading(false);
    }
  }, [authLoading, hasAccess, loadData]);

  // Reset pagination whenever filters change
  useEffect(() => {
    setPage(1);
  }, [pipelineFilter, usageFilter, brandFilter, weekFilter, includeArchived, searchQuery, viewMode]);

  const stats = useMemo(
    () => computeOperatorMonitoringStats(items, includeArchived),
    [items, includeArchived]
  );

  const availableBrands = useMemo(() => {
    const set = new Set<string>();
    items.forEach((item) => {
      if (item.client_name) set.add(item.client_name);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [items]);

  const filteredItems = useMemo(
    () =>
      filterOperatorMonitoringItems(items, {
        pipeline: pipelineFilter,
        usage: usageFilter,
        brand: brandFilter,
        week: weekFilter,
        includeArchived,
        search: searchQuery,
      }),
    [items, pipelineFilter, usageFilter, brandFilter, weekFilter, includeArchived, searchQuery]
  );

  // Split board columns always ignore usageFilter so both columns remain comparable
  const boardScopedItems = useMemo(
    () =>
      filterOperatorMonitoringItems(items, {
        pipeline: pipelineFilter,
        usage: 'ALL',
        brand: brandFilter,
        week: weekFilter,
        includeArchived,
        search: searchQuery,
      }),
    [items, pipelineFilter, brandFilter, weekFilter, includeArchived, searchQuery]
  );

  const unusedBoardItems = useMemo(
    () => boardScopedItems.filter((item) => !isOperatorItemUsed(item)),
    [boardScopedItems]
  );
  const usedBoardItems = useMemo(
    () => boardScopedItems.filter((item) => isOperatorItemUsed(item)),
    [boardScopedItems]
  );

  const totalPages = Math.max(1, Math.ceil(filteredItems.length / pageSize));
  const paginatedItems = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredItems.slice(start, start + pageSize);
  }, [filteredItems, page, pageSize]);

  const selectedItem = useMemo(() => {
    if (!selectedItemKey) return null;
    return items.find((item) => getItemKey(item) === selectedItemKey) || null;
  }, [items, selectedItemKey]);

  const hasActiveFilters =
    pipelineFilter !== 'ALL' ||
    usageFilter !== 'ALL' ||
    brandFilter !== 'ALL' ||
    weekFilter !== 'ALL' ||
    includeArchived ||
    searchQuery.trim() !== '';

  const resetAllFilters = () => {
    setPipelineFilter('ALL');
    setUsageFilter('ALL');
    setBrandFilter('ALL');
    setWeekFilter('ALL');
    setIncludeArchived(false);
    setSearchQuery('');
  };

  const handleMarkUsed = useCallback(
    async (item: OperatorTaskItem, usageNotes?: string): Promise<boolean> => {
      if (!user || !hasAccess) return false;
      const key = getItemKey(item);
      if (busyKey === key) return false;

      setBusyKey(key);
      try {
        const cleanNotes = usageNotes?.trim() ? usageNotes.trim() : undefined;
        await updateOperatorTaskStatus(
          item.id,
          item.source_type,
          'USED',
          user.id,
          cleanNotes,
          undefined,
          user.id
        );
        await loadData(false);

        const pipeline = getOperatorItemPipeline(item);
        const pipelineLabel = getOperatorItemPipelineLabel(pipeline);
        const { weekLabel } = getOperatorItemAeDateAndWeek(item);
        setNotice({
          text: `${item.task_code} (${pipelineLabel}) ditandai USED — otomatis dipindahkan ke ${weekLabel} pada ${pipelineLabel} Pipeline.`,
          href: getOperatorItemPipelineHref(pipeline),
          linkLabel: `Lihat di ${pipelineLabel}`,
          tone: 'success',
        });
        return true;
      } catch (err) {
        console.error('Failed to mark item USED:', err);
        window.alert(`Gagal menandai USED: ${extractErrorMessage(err)}`);
        return false;
      } finally {
        setBusyKey(null);
      }
    },
    [user, hasAccess, busyKey, loadData]
  );

  const handleRollbackUsed = useCallback(
    async (item: OperatorTaskItem): Promise<boolean> => {
      if (!user || !hasAccess) return false;
      const key = getItemKey(item);
      if (busyKey === key) return false;

      const pipeline = getOperatorItemPipeline(item);
      const pipelineLabel = getOperatorItemPipelineLabel(pipeline);
      const confirmed = window.confirm(
        `Batalkan status USED pada ${item.task_code} (${pipelineLabel})?\n\nStatus USED akan dihapus dan card kembali ke kolom Approve di ${pipelineLabel} Pipeline.`
      );
      if (!confirmed) return false;

      setBusyKey(key);
      try {
        await updateOperatorTaskStatus(
          item.id,
          item.source_type,
          'READY',
          undefined,
          undefined,
          undefined,
          user.id
        );
        await loadData(false);
        setNotice({
          text: `Status USED pada ${item.task_code} dibatalkan dan card dikembalikan ke kolom Approve di ${pipelineLabel} Pipeline.`,
          href: getOperatorItemPipelineHref(pipeline),
          linkLabel: `Lihat di ${pipelineLabel}`,
          tone: 'info',
        });
        return true;
      } catch (err) {
        console.error('Failed to rollback USED:', err);
        window.alert(`Gagal membatalkan status USED: ${extractErrorMessage(err)}`);
        return false;
      } finally {
        setBusyKey(null);
      }
    },
    [user, hasAccess, busyKey, loadData]
  );

  const handleExportCSV = useCallback(() => {
    const rows = filteredItems.map((item) => {
      const pipeline = getOperatorItemPipeline(item);
      const used = isOperatorItemUsed(item);
      const { aeDate, weekLabel } = getOperatorItemAeDateAndWeek(item);
      return {
        'Kode Tiket': item.task_code,
        'Pipeline': getOperatorItemPipelineLabel(pipeline),
        'Brand / Client': item.client_name,
        'Campaign': item.campaign_name,
        'Tipe Konten': item.content_type_name || '-',
        'Platform': item.platform,
        'AE (Requester)': getOperatorItemAeName(item),
        'Tanggal AE': aeDate ? formatDisplayDate(aeDate) : '-',
        'Target Week': weekLabel,
        'PIC': item.designer_or_motion_pic_name || '-',
        'Status Pemakaian': used ? 'USED' : 'BELUM DIPAKAI',
        'Digunakan Oleh': item.used_by_name || '-',
        'Waktu USED': item.used_at ? formatDisplayDateTime(item.used_at) : '-',
        'Catatan Pemakaian': item.usage_notes || '-',
        'Arsip': isOperatorItemArchived(item) ? 'Ya' : 'Tidak',
        'Link Aset': item.asset_link || '-',
      };
    });
    downloadCSV(rows, 'CMOS_Operator_Monitoring_Assets.csv');
  }, [filteredItems]);

  if (authLoading || isLoading) {
    return (
      <div className="flex items-center justify-center min-h-[360px]">
        <div className="flex items-center gap-2.5 text-sm text-[var(--text-secondary)]">
          <Loader2 className="w-5 h-5 animate-spin text-[var(--accent-blue)]" />
          <span>Memuat data Operator Monitoring...</span>
        </div>
      </div>
    );
  }

  // Strict RBAC guard: Only OPERATOR and ADMIN may access this page
  if (!hasAccess) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center gap-4">
        <div className="p-3 rounded-2xl bg-red-500/10 text-red-500 border border-red-500/20">
          <ShieldAlert className="w-10 h-10" />
        </div>
        <div className="flex flex-col gap-1">
          <h2 className="text-lg font-bold text-[var(--text-primary)]">Akses Ditolak</h2>
          <p className="text-sm text-[var(--text-secondary)] max-w-md">
            Halaman Operator Monitoring hanya dapat diakses oleh pengguna dengan role{' '}
            <strong>Operator</strong> atau <strong>Administrator</strong>.
          </p>
        </div>
        <Link href="/dashboard" className="btn-primary inline-flex items-center gap-2">
          Kembali ke Dashboard
        </Link>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      {/* ============================================================
          HEADER BAR
          ============================================================ */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="flex flex-col gap-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-xl font-bold text-[var(--text-primary)] tracking-tight m-0 flex items-center gap-2">
              <MonitorCheck className="w-5 h-5 text-emerald-400 shrink-0" />
              <span>Operator Monitoring</span>
            </h1>
            <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider bg-emerald-500/12 text-emerald-400 border border-emerald-500/30">
              Operator &amp; Admin
            </span>
          </div>
          <p className="text-xs text-[var(--text-secondary)] m-0">
            Pantau seluruh aset Approved dari <strong>GD Mockup</strong>,{' '}
            <strong>GD E-Commerce</strong>, dan <strong>Motion</strong>. Aksi{' '}
            <strong>USE</strong> / <strong>Batalkan USED</strong> di sini langsung sinkron ke
            masing-masing pipeline &amp; kolom Week (W1–W4).
          </p>
        </div>

        <div className="flex flex-wrap lg:flex-nowrap items-center gap-2 shrink-0">
          {/* View Mode Switcher */}
          <div className="inline-flex items-center p-0.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-primary)]">
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`h-7 px-2.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                viewMode === 'table'
                  ? 'bg-[var(--bg-card)] text-[var(--text-primary)] shadow-2xs border border-[var(--border-primary)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              <span>Tabel</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('board')}
              className={`h-7 px-2.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                viewMode === 'board'
                  ? 'bg-[var(--bg-card)] text-[var(--text-primary)] shadow-2xs border border-[var(--border-primary)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>Board</span>
            </button>
          </div>

          <button
            type="button"
            onClick={handleExportCSV}
            disabled={filteredItems.length === 0}
            className="btn-secondary h-8 px-3 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>

          <button
            type="button"
            onClick={() => void loadData(true)}
            disabled={isRefreshing}
            className="btn-secondary h-8 px-3 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* ============================================================
          SUMMARY KPI STRIP (Compact Single-Row Layout with Clean Spacing)
          ============================================================ */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {/* KPI 1: Total Approved */}
        <button
          type="button"
          onClick={() => {
            setPipelineFilter('ALL');
            setUsageFilter('ALL');
          }}
          className={`text-left px-3.5 py-3 rounded-xl bg-[var(--bg-card)] border transition-colors cursor-pointer flex flex-col justify-between gap-2 ${
            pipelineFilter === 'ALL' && usageFilter === 'ALL'
              ? 'border-[var(--accent-blue)]/60'
              : 'border-[var(--border-card)] hover:border-[var(--border-strong)]'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Total Approved
            </span>
            <Layers className="w-3.5 h-3.5 text-[var(--accent-blue)] shrink-0" />
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-xl font-bold leading-none text-[var(--text-primary)]">{stats.total}</span>
            <span className="text-[11px] text-[var(--text-muted)]">
              {includeArchived ? 'termasuk arsip' : 'aset aktif'}
            </span>
          </div>
          <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)] truncate">
            <span>Mockup <strong>{stats.byPipeline.GD_MOCKUP.total}</strong></span>
            <span className="text-[var(--text-muted)]">·</span>
            <span>E-Com <strong>{stats.byPipeline.GD_NON_MOCKUP.total}</strong></span>
            <span className="text-[var(--text-muted)]">·</span>
            <span>Motion <strong>{stats.byPipeline.MOTION.total}</strong></span>
          </div>
        </button>

        {/* KPI 2: Belum Dipakai */}
        <button
          type="button"
          onClick={() => {
            setViewMode('table');
            setUsageFilter(usageFilter === 'UNUSED' ? 'ALL' : 'UNUSED');
          }}
          className={`text-left px-3.5 py-3 rounded-xl bg-[var(--bg-card)] border transition-colors cursor-pointer flex flex-col justify-between gap-2 ${
            usageFilter === 'UNUSED'
              ? 'border-amber-500/60 bg-amber-500/5'
              : 'border-[var(--border-card)] hover:border-amber-500/40'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10.5px] font-semibold uppercase tracking-wider text-amber-400">
              Belum Dipakai
            </span>
            <Clock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-xl font-bold leading-none text-[var(--text-primary)]">{stats.unused}</span>
            <span className="text-[11px] text-amber-400/90 font-medium">siap klik USE</span>
          </div>
          <span className="text-[11px] text-[var(--text-muted)] truncate">
            {usageFilter === 'UNUSED' ? 'Filter aktif (klik untuk reset)' : 'Klik untuk filter belum dipakai'}
          </span>
        </button>

        {/* KPI 3: Sudah Dipakai (USED) */}
        <button
          type="button"
          onClick={() => {
            setViewMode('table');
            setUsageFilter(usageFilter === 'USED' ? 'ALL' : 'USED');
          }}
          className={`text-left px-3.5 py-3 rounded-xl bg-[var(--bg-card)] border transition-colors cursor-pointer flex flex-col justify-between gap-2 ${
            usageFilter === 'USED'
              ? 'border-emerald-500/60 bg-emerald-500/5'
              : 'border-[var(--border-card)] hover:border-emerald-500/40'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10.5px] font-semibold uppercase tracking-wider text-emerald-400">
              Sudah Dipakai (USED)
            </span>
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-xl font-bold leading-none text-[var(--text-primary)]">{stats.used}</span>
            <span className="text-[11px] font-semibold text-emerald-400">{stats.adoptionPct}%</span>
          </div>
          <div className="w-full h-1.5 rounded-full bg-[var(--bg-tertiary)] overflow-hidden">
            <div
              className="h-full rounded-full bg-emerald-500 transition-all duration-300"
              style={{ width: `${stats.adoptionPct}%` }}
            />
          </div>
        </button>

        {/* KPI 4: Pending Breakdown per Pipeline (Compact 3-Chip Row) */}
        <div className="px-3.5 py-3 rounded-xl bg-[var(--bg-card)] border border-[var(--border-card)] flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)] truncate">
              Pending per Pipeline
            </span>
            <span className="text-[10px] text-[var(--text-muted)] font-mono shrink-0">belum / total</span>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { key: 'GD_MOCKUP', shortLabel: 'Mockup' },
                { key: 'GD_NON_MOCKUP', shortLabel: 'E-Com' },
                { key: 'MOTION', shortLabel: 'Motion' },
              ] as { key: OperatorMonitoringPipeline; shortLabel: string }[]
            ).map(({ key: pipe, shortLabel }) => {
              const counts = stats.byPipeline[pipe];
              const isSelected = pipelineFilter === pipe;
              return (
                <button
                  key={pipe}
                  type="button"
                  onClick={() => setPipelineFilter(isSelected ? 'ALL' : pipe)}
                  title={`${getOperatorItemPipelineLabel(pipe)}: ${counts.unused} belum dipakai dari ${counts.total} approved`}
                  className={`flex flex-col items-center justify-center gap-0.5 px-2 py-1.5 rounded-lg border transition-colors cursor-pointer ${
                    isSelected
                      ? PIPELINE_BADGE_STYLES[pipe]
                      : 'bg-[var(--bg-secondary)]/60 border-[var(--border-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <span className="text-[10px] font-medium truncate max-w-full">{shortLabel}</span>
                  <span className="font-mono text-[11px] font-semibold leading-tight">
                    <span className="text-amber-400">{counts.unused}</span>
                    <span className="text-[var(--text-muted)]">/{counts.total}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* ============================================================
          LIVE FEEDBACK NOTICE / ERROR BANNER
          ============================================================ */}
      {error && (
        <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-rose-500/12 border border-rose-500/35 text-rose-300 text-xs font-medium">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadData(true)}
            className="px-2 py-0.5 rounded bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 font-semibold cursor-pointer"
          >
            Coba Lagi
          </button>
        </div>
      )}

      {notice && (
        <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-emerald-500/12 border border-emerald-500/35 text-emerald-300 text-xs font-medium">
          <div className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span className="truncate">{notice.text}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {notice.href && (
              <Link
                href={notice.href}
                className="px-2 py-0.5 rounded-md bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 font-semibold transition-colors whitespace-nowrap inline-flex items-center gap-1"
              >
                <span>{notice.linkLabel || 'Lihat di Pipeline'}</span>
                <ArrowUpRight className="w-3 h-3" />
              </Link>
            )}
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="p-0.5 rounded hover:bg-emerald-500/20 text-emerald-300 cursor-pointer"
              title="Tutup notifikasi"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* ============================================================
          FILTER TOOLBAR
          ============================================================ */}
      <div className="p-4 rounded-xl bg-[var(--bg-card)] border border-[var(--border-card)] flex flex-col gap-3.5">
        {/* Row 1: Pipeline Tabs + Usage Filter Pills */}
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          {/* Pipeline Tabs */}
          <div className="flex items-center gap-2 flex-wrap">
            {(
              [
                { key: 'ALL', label: 'Semua Pipeline', count: stats.total },
                { key: 'GD_MOCKUP', label: 'GD Mockup', count: stats.byPipeline.GD_MOCKUP.total },
                {
                  key: 'GD_NON_MOCKUP',
                  label: 'GD E-Commerce',
                  count: stats.byPipeline.GD_NON_MOCKUP.total,
                },
                { key: 'MOTION', label: 'Motion', count: stats.byPipeline.MOTION.total },
              ] as { key: OperatorMonitoringPipelineFilter; label: string; count: number }[]
            ).map((tab) => {
              const active = pipelineFilter === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setPipelineFilter(tab.key)}
                  className={`h-8 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                    active
                      ? 'bg-[var(--accent-blue)]/15 text-[var(--accent-blue)] border-[var(--accent-blue)]/40'
                      : 'bg-[var(--bg-secondary)] text-[var(--text-secondary)] border-[var(--border-primary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`px-1.5 py-0.2 rounded text-[10px] font-mono ${
                      active
                        ? 'bg-[var(--accent-blue)]/20 text-[var(--accent-blue)]'
                        : 'bg-[var(--bg-tertiary)] text-[var(--text-muted)]'
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Usage Status Pills (Table Mode) */}
          {viewMode === 'table' && (
            <div className="flex items-center gap-2 flex-wrap">
              {(
                [
                  { key: 'ALL', label: 'Semua Status', tone: 'neutral' },
                  { key: 'UNUSED', label: `Belum Dipakai (${stats.unused})`, tone: 'amber' },
                  { key: 'USED', label: `Sudah USED (${stats.used})`, tone: 'emerald' },
                ] as { key: OperatorUsageFilter; label: string; tone: string }[]
              ).map((pill) => {
                const active = usageFilter === pill.key;
                const activeClass =
                  pill.tone === 'amber'
                    ? 'bg-amber-500/15 text-amber-400 border-amber-500/40'
                    : pill.tone === 'emerald'
                    ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40'
                    : 'bg-[var(--bg-tertiary)] text-[var(--text-primary)] border-[var(--border-strong)]';
                return (
                  <button
                    key={pill.key}
                    type="button"
                    onClick={() => setUsageFilter(pill.key)}
                    className={`h-7 px-2.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                      active
                        ? activeClass
                        : 'bg-[var(--bg-secondary)] text-[var(--text-secondary)] border-[var(--border-primary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {pill.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Row 2: Search + Brand + Week + Archive Scope */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2 flex-1 min-w-[220px] h-8 px-2.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-primary)] focus-within:border-[var(--accent-blue)] transition-colors">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari kode tiket, brand, campaign, PIC, atau AE..."
              className="w-full h-full text-xs bg-transparent text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none border-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
                title="Hapus pencarian"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <select
            value={brandFilter}
            onChange={(e) => setBrandFilter(e.target.value)}
            aria-label="Filter Brand"
            className="h-8 px-2.5 rounded-lg text-xs bg-[var(--bg-secondary)] border border-[var(--border-primary)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-blue)]"
          >
            <option value="ALL">Semua Brand</option>
            {availableBrands.map((brand) => (
              <option key={brand} value={brand}>
                {brand}
              </option>
            ))}
          </select>

          <select
            value={weekFilter}
            onChange={(e) => setWeekFilter(e.target.value as OperatorWeekFilter)}
            aria-label="Filter Target Week AE"
            className="h-8 px-2.5 rounded-lg text-xs bg-[var(--bg-secondary)] border border-[var(--border-primary)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-blue)]"
          >
            <option value="ALL">Semua Week (AE)</option>
            <option value="W1">Week 1 (1–7)</option>
            <option value="W2">Week 2 (8–14)</option>
            <option value="W3">Week 3 (15–21)</option>
            <option value="W4">Week 4 (22–Akhir)</option>
          </select>

          <label className="h-8 px-2.5 rounded-lg text-xs bg-[var(--bg-secondary)] border border-[var(--border-primary)] text-[var(--text-secondary)] inline-flex items-center gap-1.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeArchived}
              onChange={(e) => setIncludeArchived(e.target.checked)}
              className="rounded accent-emerald-500"
            />
            <Archive className="w-3.5 h-3.5 text-[var(--text-muted)]" />
            <span>Tampilkan Arsip ({stats.archivedCount})</span>
          </label>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetAllFilters}
              className="h-8 px-2.5 rounded-lg text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-[var(--bg-tertiary)] border border-[var(--border-primary)] inline-flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset</span>
            </button>
          )}
        </div>
      </div>

      {/* ============================================================
          VIEW MODE 1: TABLE VIEW
          ============================================================ */}
      {viewMode === 'table' && (
        <div className="flex flex-col gap-3.5">
          <div className="table-container">
            <table>
              <thead>
                <tr>
                  <th>Tiket &amp; Brand</th>
                  <th>Pipeline</th>
                  <th>AE &amp; Target Week</th>
                  <th>PIC &amp; Aset</th>
                  <th>Status Pemakaian</th>
                  <th className="text-right">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {paginatedItems.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="text-center py-12">
                      <div className="flex flex-col items-center gap-2 text-[var(--text-muted)]">
                        <MonitorCheck className="w-8 h-8 opacity-40" />
                        <p className="text-sm font-semibold text-[var(--text-secondary)] m-0">
                          Tidak ada aset Approved yang cocok
                        </p>
                        <p className="text-xs m-0">
                          {hasActiveFilters
                            ? 'Coba ubah atau reset filter untuk melihat aset lainnya.'
                            : 'Aset yang sudah di-approve dari GD Mockup, GD E-Commerce, dan Motion akan muncul otomatis di sini.'}
                        </p>
                        {hasActiveFilters && (
                          <button
                            type="button"
                            onClick={resetAllFilters}
                            className="btn-secondary h-7 px-3 text-xs mt-1 cursor-pointer"
                          >
                            Reset Filter
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ) : (
                  paginatedItems.map((item) => {
                    const key = getItemKey(item);
                    const pipeline = getOperatorItemPipeline(item);
                    const PipelineIcon = PIPELINE_ICONS[pipeline];
                    const used = isOperatorItemUsed(item);
                    const archived = isOperatorItemArchived(item);
                    const { aeDate, weekLabel } = getOperatorItemAeDateAndWeek(item);
                    const aeName = getOperatorItemAeName(item);
                    const isBusy = busyKey === key;

                    return (
                      <tr
                        key={key}
                        onClick={() => setSelectedItemKey(key)}
                        className="cursor-pointer hover:bg-[var(--bg-tertiary)]/50 transition-colors"
                      >
                        <td>
                          <div className="flex flex-col gap-0.5 min-w-[180px]">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-mono text-xs font-bold text-[var(--text-primary)]">
                                {item.task_code}
                              </span>
                              <span className="text-[10px] px-1.5 py-0.2 rounded bg-[var(--bg-tertiary)] border border-[var(--border-secondary)] text-[var(--text-secondary)]">
                                {item.platform}
                              </span>
                              {archived && (
                                <span className="text-[10px] px-1.5 py-0.2 rounded bg-slate-500/15 text-slate-400 border border-slate-500/25">
                                  Arsip
                                </span>
                              )}
                            </div>
                            <div className="text-xs font-semibold text-[var(--text-primary)] truncate max-w-[230px]">
                              {item.client_name}
                            </div>
                            <div className="text-[11px] text-[var(--text-muted)] truncate max-w-[230px]">
                              {item.campaign_name}
                              {item.content_type_name ? ` · ${item.content_type_name}` : ''}
                            </div>
                          </div>
                        </td>

                        <td onClick={(e) => e.stopPropagation()}>
                          <Link
                            href={getOperatorItemPipelineHref(pipeline)}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold border hover:opacity-85 transition-opacity whitespace-nowrap ${PIPELINE_BADGE_STYLES[pipeline]}`}
                            title={`Buka ${getOperatorItemPipelineLabel(pipeline)} Pipeline`}
                          >
                            <PipelineIcon className="w-3 h-3 shrink-0" />
                            <span>{getOperatorItemPipelineLabel(pipeline)}</span>
                            <ArrowUpRight className="w-2.5 h-2.5 opacity-70" />
                          </Link>
                        </td>

                        <td>
                          <div className="flex flex-col gap-1 whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              <span className="text-xs font-medium text-[var(--text-primary)]">
                                {aeName}
                              </span>
                              <span className="px-1.5 py-0.2 rounded text-[10px] font-mono font-bold bg-purple-500/12 text-purple-300 border border-purple-500/25">
                                {weekLabel}
                              </span>
                            </div>
                            <div className="text-[11px] text-[var(--text-muted)] flex items-center gap-1">
                              <Calendar className="w-3 h-3 shrink-0" />
                              <span>{aeDate ? formatDisplayDate(aeDate) : '—'}</span>
                            </div>
                          </div>
                        </td>

                        <td onClick={(e) => e.stopPropagation()}>
                          <div className="flex flex-col gap-1">
                            <div className="text-xs font-medium text-[var(--text-secondary)] flex items-center gap-1">
                              <UserIcon className="w-3 h-3 text-[var(--text-muted)] shrink-0" />
                              <span className="truncate max-w-[130px]">
                                {item.designer_or_motion_pic_name || '—'}
                              </span>
                            </div>
                            {item.asset_link ? (
                              <a
                                href={sanitizeUrl(item.asset_link)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--accent-blue)] hover:underline"
                              >
                                <ExternalLink className="w-3 h-3" />
                                <span>Buka Aset</span>
                              </a>
                            ) : (
                              <span className="text-[11px] text-[var(--text-muted)] italic">
                                Belum ada link
                              </span>
                            )}
                          </div>
                        </td>

                        <td>
                          {used ? (
                            <div className="flex flex-col items-start gap-1">
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-bold bg-emerald-500/18 text-emerald-400 border border-emerald-500/40">
                                <CheckCircle2 className="w-3 h-3 shrink-0" />
                                <span>USED</span>
                              </span>
                              <div className="text-[11px] text-[var(--text-secondary)]">
                                {item.used_by_name || item.operator_name || 'Operator'}
                                {item.used_at ? ` · ${formatDisplayDate(item.used_at)}` : ''}
                              </div>
                              {item.usage_notes && (
                                <div className="text-[10.5px] text-[var(--text-muted)] italic truncate max-w-[200px]">
                                  &ldquo;{item.usage_notes}&rdquo;
                                </div>
                              )}
                            </div>
                          ) : (
                            <div className="flex flex-col items-start gap-1">
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-bold bg-amber-500/15 text-amber-400 border border-amber-500/35">
                                <Clock className="w-3 h-3 shrink-0" />
                                <span>Belum Dipakai</span>
                              </span>
                              {item.approved_at && (
                                <div className="text-[10.5px] text-[var(--text-muted)]">
                                  Approved: {formatDisplayDate(item.approved_at)}
                                </div>
                              )}
                            </div>
                          )}
                        </td>

                        <td className="text-right" onClick={(e) => e.stopPropagation()}>
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {!used ? (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleMarkUsed(item)}
                                className="h-7 px-2.5 rounded-md text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-500 active:scale-[0.98] border border-emerald-500/40 inline-flex items-center gap-1 transition-all cursor-pointer disabled:opacity-60"
                                title={`Tandai USED dan pindahkan ke ${weekLabel} di ${getOperatorItemPipelineLabel(pipeline)} Pipeline`}
                              >
                                {isBusy ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <CheckCircle2 className="w-3 h-3" />
                                )}
                                <span>{isBusy ? 'Menyimpan...' : 'USE'}</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleRollbackUsed(item)}
                                className="h-7 px-2.5 rounded-md text-xs font-semibold text-[var(--text-secondary)] hover:text-rose-400 bg-[var(--bg-secondary)] hover:bg-rose-500/10 border border-[var(--border-primary)] hover:border-rose-500/30 inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-60"
                                title="Batalkan status USED dan kembalikan ke Approve"
                              >
                                {isBusy ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Undo2 className="w-3 h-3" />
                                )}
                                <span>Batalkan</span>
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => setSelectedItemKey(key)}
                              className="btn-ghost p-1.5 rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                              title="Lihat Detail & Catatan Pemakaian"
                            >
                              <Eye className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination Footer */}
          {filteredItems.length > 0 && (
            <div className="flex flex-col sm:flex-row items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-card)] text-xs text-[var(--text-secondary)]">
              <div>
                Menampilkan{' '}
                <strong className="text-[var(--text-primary)]">
                  {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, filteredItems.length)}
                </strong>{' '}
                dari <strong className="text-[var(--text-primary)]">{filteredItems.length}</strong>{' '}
                aset
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value));
                    setPage(1);
                  }}
                  aria-label="Jumlah baris per halaman"
                  className="h-7 px-2 rounded-md text-xs bg-[var(--bg-secondary)] border border-[var(--border-primary)] text-[var(--text-primary)]"
                >
                  <option value={20}>20 / hal</option>
                  <option value={50}>50 / hal</option>
                  <option value={100}>100 / hal</option>
                </select>
                <div className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="btn-secondary h-7 px-2.5 text-xs disabled:opacity-40 cursor-pointer"
                  >
                    Prev
                  </button>
                  <span className="px-2 font-mono text-[11px]">
                    {page} / {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="btn-secondary h-7 px-2.5 text-xs disabled:opacity-40 cursor-pointer"
                  >
                    Next
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ============================================================
          VIEW MODE 2: SPLIT BOARD (BELUM DIPAKAI VS SUDAH USED)
          ============================================================ */}
      {viewMode === 'board' && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
          {/* Column Left: Belum Dipakai */}
          <div className="rounded-xl bg-[var(--bg-card)] border border-[var(--border-card)] overflow-hidden flex flex-col">
            <div className="px-4 py-3 bg-[var(--bg-secondary)] border-b border-[var(--border-secondary)] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-amber-400" />
                <div>
                  <h2 className="text-sm font-bold text-[var(--text-primary)] m-0">
                    Belum Dipakai (Siap USE)
                  </h2>
                  <p className="text-[11px] text-[var(--text-muted)] m-0">
                    Aset Approved menunggu ditandai USED oleh Operator / Admin
                  </p>
                </div>
              </div>
              <span className="px-2.5 py-0.5 rounded-full text-xs font-mono font-bold bg-amber-500/15 text-amber-400 border border-amber-500/30">
                {unusedBoardItems.length}
              </span>
            </div>

            <div className="p-3.5 flex flex-col gap-3 max-h-[680px] overflow-y-auto custom-scrollbar">
              {unusedBoardItems.length === 0 ? (
                <div className="py-12 flex flex-col items-center gap-1.5 text-center text-xs text-[var(--text-muted)]">
                  <CheckCircle2 className="w-7 h-7 text-emerald-400/60" />
                  <p className="font-semibold text-[var(--text-secondary)] m-0">
                    Semua aset Approved sudah dipakai
                  </p>
                  <p className="m-0">Tidak ada antrean aset yang belum ditandai USED.</p>
                </div>
              ) : (
                unusedBoardItems.map((item) => (
                  <OperatorMonitoringCard
                    key={getItemKey(item)}
                    item={item}
                    isBusy={busyKey === getItemKey(item)}
                    onInspect={() => setSelectedItemKey(getItemKey(item))}
                    onMarkUsed={() => void handleMarkUsed(item)}
                    onRollbackUsed={() => void handleRollbackUsed(item)}
                  />
                ))
              )}
            </div>
          </div>

          {/* Column Right: Sudah Dipakai (USED) */}
          <div className="rounded-xl bg-[var(--bg-card)] border border-emerald-500/30 overflow-hidden flex flex-col">
            <div className="px-4 py-3 bg-emerald-500/8 border-b border-emerald-500/20 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-400" />
                <div>
                  <h2 className="text-sm font-bold text-[var(--text-primary)] m-0">
                    Sudah Dipakai (USED)
                  </h2>
                  <p className="text-[11px] text-[var(--text-muted)] m-0">
                    Card sudah berstatus hijau USED &amp; berada di kolom Week (W1–W4) pipeline
                  </p>
                </div>
              </div>
              <span className="px-2.5 py-0.5 rounded-full text-xs font-mono font-bold bg-emerald-500/18 text-emerald-400 border border-emerald-500/35">
                {usedBoardItems.length}
              </span>
            </div>

            <div className="p-3.5 flex flex-col gap-3 max-h-[680px] overflow-y-auto custom-scrollbar">
              {usedBoardItems.length === 0 ? (
                <div className="py-12 flex flex-col items-center gap-1.5 text-center text-xs text-[var(--text-muted)]">
                  <Clock className="w-7 h-7 opacity-40" />
                  <p className="font-semibold text-[var(--text-secondary)] m-0">
                    Belum ada aset berstatus USED
                  </p>
                  <p className="m-0">
                    Klik tombol <strong>USE</strong> pada kolom kiri untuk menandai aset terpakai.
                  </p>
                </div>
              ) : (
                usedBoardItems.map((item) => (
                  <OperatorMonitoringCard
                    key={getItemKey(item)}
                    item={item}
                    isBusy={busyKey === getItemKey(item)}
                    onInspect={() => setSelectedItemKey(getItemKey(item))}
                    onMarkUsed={() => void handleMarkUsed(item)}
                    onRollbackUsed={() => void handleRollbackUsed(item)}
                  />
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* ============================================================
          DETAIL & USAGE NOTES MODAL
          ============================================================ */}
      {selectedItem && (
        <ModalPortal>
          <OperatorAssetDetailModal
            item={selectedItem}
            isBusy={busyKey === getItemKey(selectedItem)}
            onClose={() => setSelectedItemKey(null)}
            onMarkUsed={async (notes) => {
              const ok = await handleMarkUsed(selectedItem, notes);
              if (ok) setSelectedItemKey(null);
            }}
            onRollbackUsed={async () => {
              const ok = await handleRollbackUsed(selectedItem);
              if (ok) setSelectedItemKey(null);
            }}
          />
        </ModalPortal>
      )}
    </div>
  );
}

// ============================================================
// BOARD CARD SUBCOMPONENT
// ============================================================
function OperatorMonitoringCard({
  item,
  isBusy,
  onInspect,
  onMarkUsed,
  onRollbackUsed,
}: {
  item: OperatorTaskItem;
  isBusy: boolean;
  onInspect: () => void;
  onMarkUsed: () => void;
  onRollbackUsed: () => void;
}) {
  const pipeline = getOperatorItemPipeline(item);
  const PipelineIcon = PIPELINE_ICONS[pipeline];
  const used = isOperatorItemUsed(item);
  const { aeDate, weekLabel } = getOperatorItemAeDateAndWeek(item);
  const aeName = getOperatorItemAeName(item);

  return (
    <div
      onClick={onInspect}
      className={`p-3.5 rounded-xl bg-[var(--bg-secondary)]/60 border transition-colors cursor-pointer flex flex-col gap-2.5 ${
        used
          ? 'border-emerald-500/40 hover:border-emerald-400/70'
          : 'border-[var(--border-primary)] hover:border-[var(--border-strong)]'
      }`}
    >
      {/* Top Row: Code + Pipeline + Status */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="font-mono text-xs font-bold text-[var(--text-primary)] truncate">
            {item.task_code}
          </span>
          <span
            className={`inline-flex items-center gap-1 px-1.5 py-0.2 rounded text-[10px] font-semibold border shrink-0 ${PIPELINE_BADGE_STYLES[pipeline]}`}
          >
            <PipelineIcon className="w-2.5 h-2.5" />
            <span>{getOperatorItemPipelineLabel(pipeline)}</span>
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <span className="px-1.5 py-0.2 rounded text-[10px] font-mono font-bold bg-purple-500/12 text-purple-300 border border-purple-500/25">
            {weekLabel}
          </span>
          {used && (
            <span className="inline-flex items-center gap-1 px-2 py-0.2 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/40">
              <CheckCircle2 className="w-2.5 h-2.5" />
              <span>USED</span>
            </span>
          )}
        </div>
      </div>

      {/* Brand & Campaign */}
      <div className="flex flex-col gap-0.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-bold text-[var(--text-primary)] truncate m-0">
            {item.client_name}
          </h3>
          <span className="text-[10px] text-[var(--text-muted)] shrink-0">{item.platform}</span>
        </div>
        <p className="text-xs text-[var(--text-secondary)] truncate m-0">
          {item.campaign_name}
          {item.content_type_name ? ` · ${item.content_type_name}` : ''}
        </p>
      </div>

      {/* Metadata Row */}
      <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)] pt-1.5 border-t border-[var(--border-secondary)]">
        <span className="truncate">
          AE: <strong className="text-[var(--text-secondary)]">{aeName}</strong>
          {aeDate ? ` (${formatDisplayDate(aeDate)})` : ''}
        </span>
        <span className="truncate shrink-0">
          PIC: <strong className="text-[var(--text-secondary)]">{item.designer_or_motion_pic_name || '—'}</strong>
        </span>
      </div>

      {/* USED Strip */}
      {used && (
        <div className="px-2 py-1 rounded-md bg-emerald-500/10 border border-emerald-500/25 text-[10.5px] text-emerald-400 flex items-center justify-between gap-2">
          <span className="truncate font-semibold">
            USED · {item.used_by_name || item.operator_name || 'Operator'}
          </span>
          {item.used_at && (
            <span className="font-mono text-[10px] shrink-0">{formatDisplayDate(item.used_at)}</span>
          )}
        </div>
      )}

      {/* Actions */}
      <div
        className="flex items-center justify-between gap-2 pt-1.5 border-t border-[var(--border-secondary)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2">
          {item.asset_link && (
            <a
              href={sanitizeUrl(item.asset_link)}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[11px] font-semibold text-[var(--accent-blue)] hover:underline inline-flex items-center gap-1"
            >
              <ExternalLink className="w-3 h-3" />
              <span>Aset</span>
            </a>
          )}
          <Link
            href={getOperatorItemPipelineHref(pipeline)}
            className="text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-0.5"
          >
            <span>Pipeline</span>
            <ArrowUpRight className="w-3 h-3" />
          </Link>
        </div>

        <div className="flex items-center gap-1.5">
          {!used ? (
            <button
              type="button"
              disabled={isBusy}
              onClick={onMarkUsed}
              className="h-7 px-2.5 rounded-md text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-500 border border-emerald-500/40 inline-flex items-center gap-1 transition-all cursor-pointer disabled:opacity-60"
            >
              {isBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : <CheckCircle2 className="w-3 h-3" />}
              <span>{isBusy ? 'Menyimpan...' : 'USE'}</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={isBusy}
              onClick={onRollbackUsed}
              className="h-7 px-2.5 rounded-md text-xs font-semibold text-[var(--text-secondary)] hover:text-rose-400 bg-[var(--bg-card)] hover:bg-rose-500/10 border border-[var(--border-primary)] hover:border-rose-500/30 inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-60"
            >
              {isBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Undo2 className="w-3 h-3" />}
              <span>Batalkan USED</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// ============================================================
// DETAIL & USAGE NOTES MODAL SUBCOMPONENT
// ============================================================
function OperatorAssetDetailModal({
  item,
  isBusy,
  onClose,
  onMarkUsed,
  onRollbackUsed,
}: {
  item: OperatorTaskItem;
  isBusy: boolean;
  onClose: () => void;
  onMarkUsed: (notes?: string) => Promise<void>;
  onRollbackUsed: () => Promise<void>;
}) {
  const [usageNotes, setUsageNotes] = useState<string>(item.usage_notes || '');
  const pipeline = getOperatorItemPipeline(item);
  const PipelineIcon = PIPELINE_ICONS[pipeline];
  const used = isOperatorItemUsed(item);
  const { aeDate, weekLabel } = getOperatorItemAeDateAndWeek(item);
  const aeName = getOperatorItemAeName(item);

  const previewImage = (item.attachments || []).find(
    (att) => !att.type || att.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|svg)$/i.test(att.url || att.name)
  );
  const cleanBriefNotes = (item.notes || '')
    .replace(/\[ATTACHMENTS:\[[\s\S]*?\]\]\n?/g, '')
    .replace(/<!--CMOMS_OP_META:[\s\S]*?-->\n?/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      className="modal-overlay flex items-center justify-center p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Detail aset ${item.task_code}`}
    >
      <div
        className="w-full max-w-xl rounded-2xl bg-[var(--bg-card)] border border-[var(--border-primary)] shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 bg-[var(--bg-secondary)] border-b border-[var(--border-secondary)] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-[var(--bg-tertiary)] text-[var(--text-primary)] border border-[var(--border-primary)]">
              {item.task_code}
            </span>
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold border ${PIPELINE_BADGE_STYLES[pipeline]}`}
            >
              <PipelineIcon className="w-3 h-3" />
              <span>{getOperatorItemPipelineLabel(pipeline)}</span>
            </span>
            {used ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/40">
                <CheckCircle2 className="w-3 h-3" />
                <span>USED</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-bold bg-amber-500/15 text-amber-400 border border-amber-500/35">
                <Clock className="w-3 h-3" />
                <span>Belum Dipakai</span>
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] cursor-pointer"
            aria-label="Tutup modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 flex flex-col gap-4 overflow-y-auto custom-scrollbar">
          <div className="flex flex-col gap-0.5">
            <h3 className="text-base font-bold text-[var(--text-primary)] m-0">{item.client_name}</h3>
            <p className="text-xs text-[var(--text-secondary)] m-0">
              {item.campaign_name}
              {item.content_type_name ? ` · ${item.content_type_name}` : ''}
            </p>
          </div>

          {previewImage && (
            <div className="rounded-xl overflow-hidden border border-[var(--border-secondary)] bg-black/20 max-h-48 flex items-center justify-center">
              <img
                src={
                  previewImage.url.startsWith('http') || previewImage.url.startsWith('/')
                    ? previewImage.url
                    : `/${previewImage.url}`
                }
                alt={previewImage.name || item.task_code}
                className="w-full h-44 object-cover"
              />
            </div>
          )}

          {/* Specs Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-primary)] text-xs">
            <div>
              <span className="text-[10px] uppercase font-bold text-[var(--text-muted)] block">
                Platform
              </span>
              <span className="font-semibold text-[var(--text-primary)]">{item.platform}</span>
            </div>
            <div>
              <span className="text-[10px] uppercase font-bold text-[var(--text-muted)] block">
                AE (Requester)
              </span>
              <span className="font-semibold text-[var(--text-primary)]">{aeName}</span>
            </div>
            <div>
              <span className="text-[10px] uppercase font-bold text-[var(--text-muted)] block">
                Target Week (AE)
              </span>
              <span className="font-semibold text-purple-300">
                {weekLabel} {aeDate ? `(${formatDisplayDate(aeDate)})` : ''}
              </span>
            </div>
            <div>
              <span className="text-[10px] uppercase font-bold text-[var(--text-muted)] block">
                PIC Produksi
              </span>
              <span className="font-semibold text-[var(--text-primary)]">
                {item.designer_or_motion_pic_name || '—'}
              </span>
            </div>
            <div>
              <span className="text-[10px] uppercase font-bold text-[var(--text-muted)] block">
                Tanggal Approved
              </span>
              <span className="font-semibold text-[var(--text-primary)]">
                {item.approved_at ? formatDisplayDate(item.approved_at) : '—'}
              </span>
            </div>
            <div>
              <span className="text-[10px] uppercase font-bold text-[var(--text-muted)] block">
                Link Aset Final
              </span>
              {item.asset_link ? (
                <a
                  href={sanitizeUrl(item.asset_link)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold text-[var(--accent-blue)] hover:underline inline-flex items-center gap-1"
                >
                  <span>Buka Link</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              ) : (
                <span className="text-[var(--text-muted)] italic">Tidak ada link</span>
              )}
            </div>
          </div>

          {/* Brief / Notes excerpt */}
          {cleanBriefNotes !== '' && (
            <div className="p-3 rounded-xl bg-[var(--bg-secondary)]/60 border border-[var(--border-secondary)] flex flex-col gap-1.5">
              <div className="text-[10px] uppercase font-bold text-[var(--text-muted)] flex items-center gap-1">
                <FileText className="w-3 h-3" />
                <span>Catatan Brief</span>
              </div>
              <p className="text-xs text-[var(--text-secondary)] whitespace-pre-wrap break-words m-0 max-h-28 overflow-y-auto">
                {cleanBriefNotes}
              </p>
            </div>
          )}

          {/* Operator Usage Status / Notes Box */}
          {used ? (
            <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex flex-col gap-1.5">
              <div className="flex items-center justify-between text-xs font-bold text-emerald-400">
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Status USED Aktif ({weekLabel})</span>
                </span>
                {item.used_at && (
                  <span className="font-mono text-[11px] font-medium">
                    {formatDisplayDateTime(item.used_at)}
                  </span>
                )}
              </div>
              <p className="text-xs text-[var(--text-secondary)] m-0">
                Ditandai oleh:{' '}
                <strong className="text-[var(--text-primary)]">
                  {item.used_by_name || item.operator_name || 'Operator'}
                </strong>
              </p>
              {item.usage_notes && (
                <p className="text-xs text-[var(--text-muted)] italic m-0">
                  Catatan: &ldquo;{item.usage_notes}&rdquo;
                </p>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <label
                htmlFor="operator-usage-notes"
                className="text-xs font-semibold text-[var(--text-primary)] block"
              >
                Catatan Pemakaian (Opsional)
              </label>
              <textarea
                id="operator-usage-notes"
                rows={2}
                value={usageNotes}
                onChange={(e) => setUsageNotes(e.target.value)}
                placeholder="Contoh: Dipakai sesi live malam TikTok Jakarta / banner utama promo..."
                className="w-full px-3 py-2 rounded-lg text-xs bg-[var(--bg-secondary)] border border-[var(--border-primary)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-emerald-500"
              />
              <p className="text-[11px] text-[var(--text-muted)] m-0">
                Menekan <strong>USE</strong> akan mengubah card di{' '}
                <strong>{getOperatorItemPipelineLabel(pipeline)} Pipeline</strong> menjadi hijau{' '}
                <strong>USED</strong> dan memindahkannya ke <strong>{weekLabel}</strong>.
              </p>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-[var(--bg-secondary)] border-t border-[var(--border-secondary)] flex flex-wrap items-center justify-between gap-2">
          <Link
            href={getOperatorItemPipelineHref(pipeline)}
            onClick={onClose}
            className="btn-secondary h-8 px-3 text-xs font-semibold inline-flex items-center gap-1"
          >
            <span>Buka di {getOperatorItemPipelineLabel(pipeline)}</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </Link>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="btn-ghost h-8 px-3 text-xs font-semibold cursor-pointer"
            >
              Tutup
            </button>

            {!used ? (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void onMarkUsed(usageNotes)}
                className="h-8 px-3.5 rounded-lg text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-500 border border-emerald-500/40 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {isBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                <span>{isBusy ? 'Menyimpan...' : 'USE & Sinkron ke Pipeline'}</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void onRollbackUsed()}
                className="h-8 px-3 rounded-lg text-xs font-semibold text-rose-400 bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {isBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Undo2 className="w-3.5 h-3.5" />}
                <span>{isBusy ? 'Memproses...' : 'Batalkan USED'}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
