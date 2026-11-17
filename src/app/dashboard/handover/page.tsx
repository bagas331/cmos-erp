'use client';

import React, { useEffect, useState, useMemo, useCallback, Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { motion } from 'framer-motion';
import { useAuth } from '@/lib/auth';
import { usePersistedState } from '@/lib/use-persistent-state';
import {
  getOperatorTaskItems,
  updateOperatorTaskStatus,
  getClients,
  getUsers,
} from '@/lib/supabase-store';
import {
  OperatorTaskItem,
  OperatorTaskStatus,
  Client,
  User as UserType,
  TaskWithRelations,
} from '@/lib/types';
import {
  CAMPAIGN_NAMES,
  PIPELINE_LABELS,
  DESIGN_STATUS_COLORS,
  DESIGN_STATUS_LABELS,
  MOTION_STATUS_COLORS,
  MOTION_STATUS_LABELS,
  DIFFICULTY_COLORS,
  DIFFICULTY_LABELS,
  MOTION_DIFFICULTY_LABELS,
} from '@/lib/constants';
import {
  formatDisplayDate,
  formatDisplayDateTime,
  sanitizeUrl,
} from '@/lib/utils';
import { ModalPortal } from '@/components/modal-portal';
import { RequestKanbanCard } from '@/components/request-kanban-card';
import { MotionKanbanCard, EnrichedMotionTask } from '@/components/motion-kanban-card';
import { TaskChatSection } from '@/components/task-chat-section';
import {
  Tv,
  ShoppingBag,
  Film,
  Layers,
  Search,
  Copy,
  Check,
  ExternalLink,
  Pin,
  PinOff,
  Play,
  CheckCircle2,
  RotateCcw,
  Eye,
  LayoutGrid,
  List,
  Columns3,
  Calendar,
  User,
  Sparkles,
  Archive,
  Clock,
  X,
  RefreshCw,
  MonitorPlay,
  SlidersHorizontal,
  Info,
  FolderCheck,
  Share2,
  Presentation,
  FileText,
  Compass,
} from 'lucide-react';

type ChannelPresetFilter = 'ALL' | 'LIVE_BG' | 'SHOPEE_ECOM' | 'TIKTOK' | 'MOTION_VIDEO';

const USAGE_PRESETS = [
  'Background Live Streaming (OBS) - Studio Jakarta',
  'Background Live Streaming (OBS) - Studio Bandung',
  'Banner & Dekorasi Toko Shopee',
  'TikTok Live / TikTok Shop Overlay',
  'Motion Bumper / Video Loop Live',
];

function isLiveBackgroundItem(item: OperatorTaskItem): boolean {
  const text = `${item.title} ${item.content_type_name || ''} ${item.notes || ''} ${item.asset_name || ''}`.toLowerCase();
  return (
    item.pipeline_type === 'GD_MOCKUP' ||
    text.includes('background') ||
    text.includes('bg ') ||
    text.includes('obs') ||
    text.includes('live') ||
    text.includes('overlay') ||
    text.includes('frame') ||
    text.includes('mockup')
  );
}

function isShopeeOrMarketplaceItem(item: OperatorTaskItem): boolean {
  const plat = (item.platform || '').toUpperCase();
  const text = `${item.title} ${item.content_type_name || ''} ${item.notes || ''}`.toLowerCase();
  return (
    plat.includes('SHOPEE') ||
    plat.includes('TOKOPEDIA') ||
    plat.includes('LAZADA') ||
    item.pipeline_type === 'GD_NON_MOCKUP' ||
    text.includes('shopee') ||
    text.includes('marketplace') ||
    text.includes('banner')
  );
}

function isTikTokItem(item: OperatorTaskItem): boolean {
  const plat = (item.platform || '').toUpperCase();
  const text = `${item.title} ${item.content_type_name || ''} ${item.notes || ''}`.toLowerCase();
  return plat.includes('TIKTOK') || text.includes('tiktok');
}

export default function HandoverOperatorPage() {
  return (
    <Suspense
      fallback={
        <div className="flex items-center justify-center min-h-[420px]">
          <div
            className="w-8 h-8 border-2 rounded-full animate-spin"
            style={{ borderColor: 'var(--border-primary)', borderTopColor: 'var(--accent-blue)' }}
          />
        </div>
      }
    >
      <HandoverOperatorContent />
    </Suspense>
  );
}

function HandoverOperatorContent() {
  const { user } = useAuth();
  const searchParams = useSearchParams();

  const [items, setItems] = useState<OperatorTaskItem[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [users, setUsers] = useState<UserType[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Filters & View State
  const [activeStatusTab, setActiveStatusTab] = usePersistedState<OperatorTaskStatus | 'ALL'>(
    'handover_status_tab',
    'READY'
  );
  const [channelPreset, setChannelPreset] = usePersistedState<ChannelPresetFilter>(
    'handover_channel_preset',
    'ALL'
  );
  const [viewMode, setViewMode] = usePersistedState<'kanban' | 'grid' | 'table'>(
    'handover_view_mode_v2',
    'kanban'
  );
  const [searchQuery, setSearchQuery] = useState(searchParams?.get('q') || '');
  const [selectedClientId, setSelectedClientId] = useState<string>('ALL');
  const [selectedCampaign, setSelectedCampaign] = useState<string>('ALL');
  const [selectedStudio, setSelectedStudio] = useState<string>('ALL');
  const [onlyAssignedToMe, setOnlyAssignedToMe] = useState<boolean>(false);

  // Pinned Live Kit (persisted per user in localStorage)
  const [pinnedIds, setPinnedIds] = useState<string[]>([]);
  const [showLiveKitPanel, setShowLiveKitPanel] = useState<boolean>(true);

  // Copy feedback state
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedTicketLink, setCopiedTicketLink] = useState<boolean>(false);

  // Modals State
  const [detailItem, setDetailItem] = useState<OperatorTaskItem | null>(null);

  const [actionModal, setActionModal] = useState<{
    item: OperatorTaskItem;
    targetStatus: OperatorTaskStatus;
  } | null>(null);
  const [actionOperatorId, setActionOperatorId] = useState<string>('');
  const [actionStudio, setActionStudio] = useState<'Jakarta' | 'Bandung'>('Jakarta');
  const [actionUsagePreset, setActionUsagePreset] = useState<string>('');
  const [actionNotes, setActionNotes] = useState<string>('');
  const [isSubmittingAction, setIsSubmittingAction] = useState<boolean>(false);

  // Load pinned Live Kit from localStorage
  useEffect(() => {
    if (!user?.id) return;
    try {
      const saved = localStorage.getItem(`cmos_live_kit_${user.id}`);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) setPinnedIds(parsed);
      }
    } catch {}
  }, [user?.id]);

  const togglePinLiveKit = useCallback(
    (itemKey: string) => {
      if (!user?.id) return;
      setPinnedIds((prev) => {
        const next = prev.includes(itemKey)
          ? prev.filter((k) => k !== itemKey)
          : [...prev, itemKey];
        try {
          localStorage.setItem(`cmos_live_kit_${user.id}`, JSON.stringify(next));
        } catch {}
        return next;
      });
    },
    [user?.id]
  );

  const loadData = useCallback(async (silent = false) => {
    if (!silent) setIsLoading(true);
    else setIsRefreshing(true);

    try {
      const [opItems, clientList, userList] = await Promise.all([
        getOperatorTaskItems(),
        getClients(),
        getUsers(),
      ]);
      const sorted = [...opItems].sort((a, b) => {
        const timeA = a.approved_at ? new Date(a.approved_at).getTime() : 0;
        const timeB = b.approved_at ? new Date(b.approved_at).getTime() : 0;
        return timeB - timeA;
      });
      setItems(sorted);
      setClients(clientList);
      setUsers(userList);
    } catch (err) {
      console.error('Failed to load Handover & Operator items:', err);
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const operatorsList = useMemo(
    () => users.filter((u) => u.role_name === 'OPERATOR' && u.is_active !== false),
    [users]
  );

  const counts = useMemo(() => {
    const ready = items.filter((i) => i.operator_status === 'READY').length;
    const inUse = items.filter((i) => i.operator_status === 'IN_USE').length;
    const used = items.filter((i) => i.operator_status === 'USED').length;
    const liveKit = items.filter((i) => pinnedIds.includes(`${i.source_type}:${i.id}`)).length;
    return { ready, inUse, used, total: items.length, liveKit };
  }, [items, pinnedIds]);

  const pinnedItems = useMemo(
    () => items.filter((i) => pinnedIds.includes(`${i.source_type}:${i.id}`)),
    [items, pinnedIds]
  );

  // Base filtered items (before status tab filter, so Kanban view can show all 3 columns)
  const baseFilteredItems = useMemo(() => {
    return items.filter((item) => {
      if (onlyAssignedToMe && user) {
        if (item.operator_id !== user.id && item.used_by !== user.id) {
          return false;
        }
      }

      if (channelPreset === 'LIVE_BG' && !isLiveBackgroundItem(item)) return false;
      if (channelPreset === 'SHOPEE_ECOM' && !isShopeeOrMarketplaceItem(item)) return false;
      if (channelPreset === 'TIKTOK' && !isTikTokItem(item)) return false;
      if (channelPreset === 'MOTION_VIDEO' && item.source_type !== 'MOTION') return false;

      if (selectedClientId !== 'ALL' && String(item.client_id) !== selectedClientId) {
        return false;
      }

      if (
        selectedCampaign !== 'ALL' &&
        item.campaign_name.toUpperCase() !== selectedCampaign.toUpperCase()
      ) {
        return false;
      }

      if (selectedStudio !== 'ALL') {
        const itemStudio =
          item.studio ||
          (item.usage_notes?.toLowerCase().includes('bandung') ? 'Bandung' : 'Jakarta');
        if (itemStudio.toLowerCase() !== selectedStudio.toLowerCase()) return false;
      }

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const hay = [
          item.task_code,
          item.title,
          item.client_name,
          item.campaign_name,
          item.platform,
          item.content_type_name || '',
          item.asset_name || '',
          item.notes || '',
          item.usage_notes || '',
          item.operator_name || '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    });
  }, [
    items,
    onlyAssignedToMe,
    user,
    channelPreset,
    selectedClientId,
    selectedCampaign,
    selectedStudio,
    searchQuery,
  ]);

  const filteredItems = useMemo(() => {
    if (activeStatusTab === 'ALL') return baseFilteredItems;
    return baseFilteredItems.filter((item) => item.operator_status === activeStatusTab);
  }, [baseFilteredItems, activeStatusTab]);

  const handleCopyAssetLink = useCallback(async (item: OperatorTaskItem) => {
    const safeLink = sanitizeUrl(item.asset_link);
    if (!safeLink) return;
    try {
      await navigator.clipboard.writeText(safeLink);
      setCopiedId(`${item.source_type}:${item.id}`);
      setTimeout(() => {
        setCopiedId((prev) => (prev === `${item.source_type}:${item.id}` ? null : prev));
      }, 2000);
    } catch {}
  }, []);

  const openStatusTransitionModal = useCallback(
    (item: OperatorTaskItem, targetStatus: OperatorTaskStatus) => {
      const defaultOpId =
        item.operator_id ||
        (user?.role_name === 'OPERATOR' ? user.id : operatorsList[0]?.id || user?.id || '');
      setActionOperatorId(defaultOpId);
      setActionModal({ item, targetStatus });
    },
    [user, operatorsList]
  );

  const handleConfirmStatusTransition = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actionModal || !user) return;

    setIsSubmittingAction(true);
    try {
      const { item, targetStatus } = actionModal;

      await updateOperatorTaskStatus(
        item.id,
        item.source_type,
        targetStatus,
        targetStatus === 'READY' ? item.operator_id || undefined : actionOperatorId || user.id,
        undefined,
        targetStatus === 'USED' ? new Date().toISOString() : undefined,
        user.id
      );

      setActionModal(null);
      await loadData(true);

      if (detailItem && detailItem.id === item.id && detailItem.source_type === item.source_type) {
        const refreshed = await getOperatorTaskItems();
        const found = refreshed.find(
          (r) => r.id === item.id && r.source_type === item.source_type
        );
        if (found) setDetailItem(found);
      }
    } catch (err) {
      console.error('Failed to update operator asset status:', err);
      alert('Gagal memperbarui status aset operator. Silakan coba lagi.');
    } finally {
      setIsSubmittingAction(false);
    }
  };

  // Helper to render the exact Pipeline Card (RequestKanbanCard or MotionKanbanCard)
  const renderPipelineCard = useCallback(
    (item: OperatorTaskItem) => {
      const key = `${item.source_type}:${item.id}`;
      const canAct = Boolean(user);
      const canRollback = Boolean(user);

      if (item.source_type === 'MOTION' && item.raw_motion) {
        const enrichedMotion: EnrichedMotionTask = {
          ...item.raw_motion,
          parentTask: item.raw_task as TaskWithRelations | undefined,
        };
        const picUser = users.find((u) => u.id === item.raw_motion?.motion_pic_id);
        return (
          <MotionKanbanCard
            key={key}
            mt={enrichedMotion}
            isMovable={false}
            isBeingDragged={false}
            isArchive={false}
            clientName={item.client_name}
            picUser={picUser}
            user={user}
            isOperatorPipeline={true}
            operatorStatus={item.operator_status}
            operatorName={item.operator_name}
            operatorUsedAt={item.used_at}
            operatorUsedByName={item.used_by_name}
            operatorUsageNotes={item.usage_notes}
            canOperatorAct={canAct}
            canOperatorRollback={canRollback}
            onOperatorStartUse={() => openStatusTransitionModal(item, 'IN_USE')}
            onOperatorMarkUsed={() => openStatusTransitionModal(item, 'USED')}
            onOperatorRollback={() => openStatusTransitionModal(item, 'READY')}
            onClick={() => setDetailItem(item)}
          />
        );
      }

      if (item.raw_task) {
        const taskWithRel = item.raw_task as TaskWithRelations;
        const pipe =
          item.pipeline_type === 'MOTION' ? 'GD_MOCKUP' : item.pipeline_type || 'GD_MOCKUP';
        return (
          <RequestKanbanCard
            key={key}
            task={taskWithRel}
            currentPipeline={pipe}
            isMovable={false}
            isBeingDragged={false}
            isArchive={false}
            user={user}
            isOperatorPipeline={true}
            operatorStatus={item.operator_status}
            operatorName={item.operator_name}
            operatorUsedAt={item.used_at}
            operatorUsedByName={item.used_by_name}
            operatorUsageNotes={item.usage_notes}
            canOperatorAct={canAct}
            canOperatorRollback={canRollback}
            onOperatorStartUse={() => openStatusTransitionModal(item, 'IN_USE')}
            onOperatorMarkUsed={() => openStatusTransitionModal(item, 'USED')}
            onOperatorRollback={() => openStatusTransitionModal(item, 'READY')}
            onClick={() => setDetailItem(item)}
          />
        );
      }

      return null;
    },
    [user, users, openStatusTransitionModal]
  );

  if (isLoading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[420px] gap-3">
        <div
          className="w-8 h-8 border-2 rounded-full animate-spin"
          style={{ borderColor: 'var(--border-primary)', borderTopColor: 'var(--accent-blue)' }}
        />
        <p className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
          Memuat aset siap tayang &amp; handover operator...
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4 pb-10">
      {/* Page Header */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1
              className="text-lg font-bold tracking-tight"
              style={{ color: 'var(--text-primary)' }}
            >
              Handover &amp; Operator Hub
            </h1>
            <span className="badge badge-info text-[11px]">Live OBS &amp; Marketplace</span>
          </div>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
            Pusat pengambilan hasil desain &amp; motion untuk background live streaming (OBS),
            dekorasi Shopee/TikTok, serta pencatatan riwayat pemakaian aset.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <Link
            href="/dashboard/archive"
            className="btn-secondary text-xs inline-flex items-center gap-1.5"
            title="Lihat seluruh arsip perusahaan"
          >
            <Archive className="w-3.5 h-3.5" />
            <span>Buka Gudang Archive</span>
          </Link>

          <button
            type="button"
            onClick={() => loadData(true)}
            disabled={isRefreshing}
            className="btn-secondary text-xs inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => setActiveStatusTab('READY')}
          className="kpi-card text-left transition-all cursor-pointer"
          style={{
            borderColor:
              activeStatusTab === 'READY' ? 'var(--accent-blue)' : 'var(--border-card)',
          }}
        >
          <div className="flex items-center justify-between w-full">
            <span className="kpi-label">Siap Dipakai (Ready)</span>
            <Sparkles className="w-4 h-4" style={{ color: 'var(--accent-blue)' }} />
          </div>
          <div className="kpi-value mt-1">{counts.ready}</div>
          <div className="kpi-meta">
            <span>Aset approved siap dipasang</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveStatusTab('IN_USE')}
          className="kpi-card text-left transition-all cursor-pointer"
          style={{
            borderColor:
              activeStatusTab === 'IN_USE' ? 'var(--status-warning-text)' : 'var(--border-card)',
          }}
        >
          <div className="flex items-center justify-between w-full">
            <span className="kpi-label">Sedang Dipakai (In Use)</span>
            <MonitorPlay className="w-4 h-4" style={{ color: 'var(--status-warning-text)' }} />
          </div>
          <div className="kpi-value mt-1">{counts.inUse}</div>
          <div className="kpi-meta">
            <span>Aktif di Studio Live / Toko</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActiveStatusTab('USED')}
          className="kpi-card text-left transition-all cursor-pointer"
          style={{
            borderColor:
              activeStatusTab === 'USED' ? 'var(--status-success-text)' : 'var(--border-card)',
          }}
        >
          <div className="flex items-center justify-between w-full">
            <span className="kpi-label">Tersimpan di Riwayat (Used)</span>
            <FolderCheck className="w-4 h-4" style={{ color: 'var(--status-success-text)' }} />
          </div>
          <div className="kpi-value mt-1">{counts.used}</div>
          <div className="kpi-meta">
            <span>Tersimpan &amp; bisa dipakai ulang</span>
          </div>
        </button>

        <div className="kpi-card">
          <div className="flex items-center justify-between w-full">
            <span className="kpi-label">Pin Live Kit Saya</span>
            <Pin className="w-4 h-4" style={{ color: 'var(--accent-purple)' }} />
          </div>
          <div className="kpi-value mt-1">{counts.liveKit}</div>
          <div className="kpi-meta">
            <span>Aset cepat untuk sesi live ini</span>
          </div>
        </div>
      </div>

      {/* Pinned Live Kit Quick Bar */}
      {pinnedItems.length > 0 && (
        <div
          className="card p-3"
          style={{
            background: 'var(--bg-surface)',
            border: '1px solid var(--border-card)',
          }}
        >
          <div className="flex items-center justify-between gap-2 mb-2">
            <div className="flex items-center gap-2">
              <span
                className="w-5 h-5 rounded flex items-center justify-center"
                style={{
                  background: 'var(--status-info-bg)',
                  color: 'var(--status-info-text)',
                }}
              >
                <Pin className="w-3 h-3" />
              </span>
              <span className="text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
                My Live Kit ({pinnedItems.length})
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowLiveKitPanel((prev) => !prev)}
              className="btn-ghost text-[11px] px-2 py-0.5"
            >
              {showLiveKitPanel ? 'Sembunyikan' : 'Tampilkan'}
            </button>
          </div>

          {showLiveKitPanel && (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
              {pinnedItems.map((item) => {
                const key = `${item.source_type}:${item.id}`;
                const safeUrl = sanitizeUrl(item.asset_link);
                const isCopied = copiedId === key;
                return (
                  <div
                    key={key}
                    className="flex items-center justify-between gap-2 p-2 rounded-lg"
                    style={{
                      background: 'var(--bg-subtle)',
                      border: '1px solid var(--border-default)',
                    }}
                  >
                    <div
                      className="min-w-0 flex-1 cursor-pointer"
                      onClick={() => setDetailItem(item)}
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[var(--bg-surface)] text-[var(--text-secondary)]">
                          {item.task_code}
                        </span>
                        <span className="text-[11px] font-semibold truncate text-[var(--text-primary)]">
                          {item.client_name}
                        </span>
                      </div>
                      <p
                        className="text-xs font-medium truncate mt-0.5"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        {item.asset_name || item.title}
                      </p>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {safeUrl && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleCopyAssetLink(item)}
                            className="btn-secondary h-6 px-2 text-[11px] inline-flex items-center gap-1"
                          >
                            {isCopied ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                            <span>{isCopied ? 'Copied' : 'Copy'}</span>
                          </button>
                          <a
                            href={safeUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="btn-secondary h-6 w-6 inline-flex items-center justify-center"
                          >
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => togglePinLiveKit(key)}
                        className="btn-ghost h-6 w-6 inline-flex items-center justify-center text-[var(--text-muted)] hover:text-rose-500"
                        title="Lepas Pin"
                      >
                        <PinOff className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Workspace Controls & Filter Bar */}
      <div
        className="card p-3 space-y-2.5"
        style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-card)' }}
      >
        {/* Top Row: Status Tabs (when in Grid/Table mode) + View Mode Switcher */}
        <div
          className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5 border-b pb-2.5"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-1.5 flex-wrap">
            {[
              { id: 'ALL', label: `Semua (${counts.total})`, icon: Layers },
              { id: 'READY', label: `Siap Pakai (${counts.ready})`, icon: Sparkles },
              { id: 'IN_USE', label: `Sedang Dipakai (${counts.inUse})`, icon: Play },
              { id: 'USED', label: `Sudah Dipakai (${counts.used})`, icon: CheckCircle2 },
            ].map((tab) => {
              const IconComp = tab.icon;
              const isActive = activeStatusTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveStatusTab(tab.id as OperatorTaskStatus | 'ALL')}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-all ${
                    isActive ? 'btn-primary' : 'btn-ghost'
                  }`}
                >
                  <IconComp className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 self-end lg:self-auto">
            <label
              className="inline-flex items-center gap-1.5 text-xs cursor-pointer select-none px-2.5 py-1 rounded-md border"
              style={{ borderColor: 'var(--border-default)', color: 'var(--text-secondary)' }}
            >
              <input
                type="checkbox"
                checked={onlyAssignedToMe}
                onChange={(e) => setOnlyAssignedToMe(e.target.checked)}
                className="rounded"
              />
              <span>Milik Saya</span>
            </label>
          </div>
        </div>

        {/* Second Row: Channel Purpose Pills */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <span
            className="text-[11px] font-semibold mr-1 inline-flex items-center gap-1"
            style={{ color: 'var(--text-muted)' }}
          >
            <SlidersHorizontal className="w-3 h-3" /> Kebutuhan:
          </span>
          {[
            { id: 'ALL', label: 'Semua Kebutuhan', icon: Layers },
            { id: 'LIVE_BG', label: 'Background Live / OBS', icon: Tv },
            { id: 'SHOPEE_ECOM', label: 'Shopee & E-Commerce', icon: ShoppingBag },
            { id: 'TIKTOK', label: 'TikTok Live & Shop', icon: MonitorPlay },
            { id: 'MOTION_VIDEO', label: 'Motion & Video Loop', icon: Film },
          ].map((preset) => {
            const IconComp = preset.icon;
            const active = channelPreset === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => setChannelPreset(preset.id as ChannelPresetFilter)}
                className="px-2.5 py-1 rounded-full text-xs font-medium inline-flex items-center gap-1.5 transition-all border"
                style={{
                  background: active ? 'var(--brand-primary)' : 'var(--bg-subtle)',
                  color: active ? 'var(--text-on-brand)' : 'var(--text-secondary)',
                  borderColor: active ? 'var(--brand-primary)' : 'var(--border-default)',
                }}
              >
                <IconComp className="w-3 h-3" />
                <span>{preset.label}</span>
              </button>
            );
          })}
        </div>

        {/* Third Row: Search & Dropdown Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
          <div className="sm:col-span-2 relative">
            <Search
              className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              style={{ color: 'var(--text-muted)' }}
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari kode task, brand, nama aset, atau catatan..."
              style={{
                paddingLeft: '36px',
                paddingRight: searchQuery ? '32px' : '12px',
              }}
              className="input text-xs h-8 w-full"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <select
            value={selectedClientId}
            onChange={(e) => setSelectedClientId(e.target.value)}
            className="select text-xs h-8 py-1"
          >
            <option value="ALL">Semua Brand / Client</option>
            {clients.map((c) => (
              <option key={c.id} value={String(c.id)}>
                {c.name}
              </option>
            ))}
          </select>

          <select
            value={selectedCampaign}
            onChange={(e) => setSelectedCampaign(e.target.value)}
            className="select text-xs h-8 py-1"
          >
            <option value="ALL">Semua Campaign</option>
            {CAMPAIGN_NAMES.map((camp) => (
              <option key={camp} value={camp}>
                {camp}
              </option>
            ))}
          </select>

          <select
            value={selectedStudio}
            onChange={(e) => setSelectedStudio(e.target.value)}
            className="select text-xs h-8 py-1"
          >
            <option value="ALL">Semua Studio (JKT &amp; BDG)</option>
            <option value="Jakarta">Studio Jakarta</option>
            <option value="Bandung">Studio Bandung</option>
          </select>
        </div>
      </div>

      {/* MAIN CONTENT AREA: TABLE VIEW ONLY */}
      <div className="table-container">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr>
              <th>Brand &amp; Kode</th>
              <th>Nama Aset / Kebutuhan</th>
              <th>Platform &amp; Campaign</th>
              <th>Status Operator</th>
              <th>PIC / Catatan Pemakaian</th>
              <th className="text-right">Aksi Cepat</th>
            </tr>
          </thead>
          <tbody>
            {filteredItems.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-14 text-center">
                  <div className="flex flex-col items-center justify-center max-w-md mx-auto">
                    <FolderCheck className="w-8 h-8 mx-auto mb-2 opacity-40 text-blue-400" />
                    <p className="text-sm font-semibold text-[var(--text-primary)]">
                      Tidak Ada Data Aset Ditemukan
                    </p>
                    <p className="text-xs text-[var(--text-muted)] mt-1">
                      Ubah tab status atau filter pencarian untuk melihat data aset lainnya.
                    </p>
                  </div>
                </td>
              </tr>
            ) : (
              filteredItems.map((item) => {
                const key = `${item.source_type}:${item.id}`;
                const safeAssetUrl = sanitizeUrl(item.asset_link);
                const isCopied = copiedId === key;
                const isPinned = pinnedIds.includes(key);

                return (
                  <tr
                    key={key}
                    className="hover:bg-[var(--bg-secondary)]/50 transition-colors cursor-pointer"
                    onClick={() => setDetailItem(item)}
                  >
                    <td>
                      <div className="text-sm font-bold text-[var(--text-primary)]">
                        {item.client_name}
                      </div>
                      <div className="font-mono text-[11px] font-medium text-[var(--text-muted)] mt-0.5">
                        {item.task_code}
                      </div>
                    </td>
                    <td>
                      <div className="text-xs font-semibold text-[var(--text-primary)]">
                        {item.asset_name || item.title}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)]">
                        {item.source_type === 'MOTION' ? 'Motion Video' : 'Graphic Design'} •{' '}
                        {item.content_type_name || item.pipeline_type}
                      </div>
                    </td>
                    <td>
                      <div className="text-xs font-medium text-[var(--text-primary)]">
                        {item.platform}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)]">
                        {item.campaign_name}{' '}
                        {item.due_date ? `• Due ${formatDisplayDate(item.due_date)}` : ''}
                      </div>
                    </td>
                    <td>
                      <span
                        className={`badge ${
                          item.operator_status === 'READY'
                            ? 'badge-info'
                            : item.operator_status === 'IN_USE'
                            ? 'badge-warning'
                            : 'badge-success'
                        }`}
                      >
                        {item.operator_status === 'READY'
                          ? 'Siap Pakai'
                          : item.operator_status === 'IN_USE'
                          ? 'Sedang Dipakai'
                          : 'Sudah Dipakai'}
                      </span>
                    </td>
                    <td>
                      <div className="text-xs text-[var(--text-primary)]">
                        {item.used_by_name || item.operator_name || '-'}
                      </div>
                      {item.usage_notes && (
                        <div className="text-[11px] text-[var(--text-muted)] line-clamp-1 max-w-xs">
                          {item.usage_notes}
                        </div>
                      )}
                    </td>
                    <td className="text-right" onClick={(e) => e.stopPropagation()}>
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => togglePinLiveKit(key)}
                          className="btn-ghost h-7 w-7 inline-flex items-center justify-center"
                          title={isPinned ? 'Lepas Pin' : 'Pin ke Live Kit'}
                        >
                          <Pin
                            className={`w-3.5 h-3.5 ${
                              isPinned ? 'text-[var(--accent-blue)]' : 'text-[var(--text-muted)]'
                            }`}
                          />
                        </button>

                        {safeAssetUrl && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleCopyAssetLink(item)}
                              className="btn-secondary h-7 px-2 text-xs inline-flex items-center gap-1"
                            >
                              {isCopied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                              <span>{isCopied ? 'Copied' : 'Copy'}</span>
                            </button>
                            <a
                              href={safeAssetUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="btn-secondary h-7 w-7 inline-flex items-center justify-center"
                              title="Buka File"
                            >
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          </>
                        )}

                        <button
                          type="button"
                          onClick={() => setDetailItem(item)}
                          className="btn-secondary h-7 px-2 text-xs"
                        >
                          Detail
                        </button>

                        {item.operator_status === 'READY' && (
                          <>
                            <button
                              type="button"
                              onClick={() => openStatusTransitionModal(item, 'IN_USE')}
                              className="btn-secondary h-7 px-2 text-xs inline-flex items-center gap-1"
                            >
                              <Play className="w-3 h-3" />
                              <span>Mulai Pakai</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openStatusTransitionModal(item, 'USED')}
                              className="btn-primary h-7 px-2.5 text-xs"
                            >
                              Used
                            </button>
                          </>
                        )}
                        {item.operator_status === 'IN_USE' && (
                          <button
                            type="button"
                            onClick={() => openStatusTransitionModal(item, 'USED')}
                            className="btn-primary h-7 px-2.5 text-xs"
                          >
                            Used
                          </button>
                        )}
                        {item.operator_status === 'USED' && (
                          <button
                            type="button"
                            onClick={() => openStatusTransitionModal(item, 'READY')}
                            className="btn-secondary h-7 px-2.5 text-xs"
                          >
                            Rollback
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* ================= MODAL 1: KONFIRMASI PEMAKAIAN (Persis seperti HandoverToOperatorModal di Pipeline) ================= */}
      {actionModal && (
        <ModalPortal>
          <div
            className="modal-overlay"
            onClick={() => !isSubmittingAction && setActionModal(null)}
          >
            <div
              className="modal-content max-w-sm w-full"
              onClick={(e) => e.stopPropagation()}
            >
              <div
                className="p-5 flex items-center justify-between"
                style={{ borderBottom: '1px solid var(--border-primary)' }}
              >
                <div>
                  <h2 className="text-base font-bold text-[var(--text-primary)]">
                    {actionModal.targetStatus === 'IN_USE'
                      ? 'Mulai Pakai Aset (In Use)'
                      : actionModal.targetStatus === 'USED'
                      ? 'Konfirmasi Aset Used'
                      : 'Kembalikan ke Ready'}
                  </h2>
                  <p className="text-xs text-[var(--text-muted)] mt-0.5">
                    {actionModal.item.task_code} · {actionModal.item.client_name}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActionModal(null)}
                  className="btn-ghost p-1"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={handleConfirmStatusTransition} className="p-5 space-y-4">
                {actionModal.targetStatus !== 'READY' ? (
                  <div>
                    <label className="label text-xs">Pilih Operator</label>
                    <select
                      required
                      className="select w-full"
                      value={actionOperatorId}
                      onChange={(e) => setActionOperatorId(e.target.value)}
                    >
                      <option value={user?.id || ''} className="bg-[var(--bg-secondary)]">
                        {user?.full_name || 'Saya Sendiri'} ({user?.role_name})
                      </option>
                      {operatorsList
                        .filter((op) => op.id !== user?.id)
                        .map((op) => (
                          <option key={op.id} value={op.id} className="bg-[var(--bg-secondary)]">
                            {op.full_name} ({op.role_name})
                          </option>
                        ))}
                    </select>
                  </div>
                ) : (
                  <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                    Kembalikan aset ini ke status <strong>Siap Pakai (Ready)</strong>?
                  </p>
                )}

                <div className="flex justify-end gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={() => setActionModal(null)}
                    disabled={isSubmittingAction}
                    className="btn-secondary text-xs"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmittingAction}
                    className="btn-primary text-xs"
                  >
                    {isSubmittingAction
                      ? 'Memproses...'
                      : actionModal.targetStatus === 'IN_USE'
                      ? 'Mulai Pakai'
                      : actionModal.targetStatus === 'USED'
                      ? 'Konfirmasi Used'
                      : 'Kembalikan ke Ready'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </ModalPortal>
      )}

      {/* ================= MODAL 2: WORKSPACE DETAIL MODAL (Identik dengan Pipeline Detail Modal) ================= */}
      {detailItem && user && (
        <ModalPortal>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="modal-overlay"
            onClick={() => setDetailItem(null)}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '12px',
            }}
          >
            <div
              className="modal-workspace-dialog"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header Bar (52px Fixed — Sama persis dengan TaskDetailModal & Motion DetailModal) */}
              <div className="modal-workspace-header">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[var(--bg-tertiary)] border border-[var(--border-secondary)] text-[10px] font-bold tracking-wider text-[var(--text-secondary)]">
                    {detailItem.source_type === 'MOTION' ? (
                      <>
                        <Film className="w-3.5 h-3.5 text-pink-500" />
                        <span>MOTION PIPELINE</span>
                      </>
                    ) : (
                      <>
                        <Layers className="w-3.5 h-3.5 text-blue-400" />
                        <span>
                          {detailItem.pipeline_type === 'GD_NON_MOCKUP'
                            ? 'GD E-COMMERCE PIPELINE'
                            : 'GD MOCKUP PIPELINE'}
                        </span>
                      </>
                    )}
                  </div>
                  <span className="text-xs text-[var(--text-muted)]">•</span>
                  <span
                    className={`font-mono text-xs font-bold px-2 py-0.5 rounded-md border ${
                      detailItem.source_type === 'MOTION'
                        ? 'bg-pink-500/10 text-pink-400 border-pink-500/20'
                        : 'bg-blue-500/10 text-blue-400 border-blue-500/20'
                    }`}
                  >
                    {detailItem.task_code}
                  </span>
                  <span className="text-xs text-[var(--text-muted)]">•</span>
                  <span
                    className={`badge ${
                      detailItem.operator_status === 'READY'
                        ? 'badge-info'
                        : detailItem.operator_status === 'IN_USE'
                        ? 'badge-warning'
                        : 'badge-success'
                    }`}
                    style={{ fontSize: '11px', padding: '1px 6px' }}
                  >
                    •{' '}
                    {detailItem.operator_status === 'READY'
                      ? 'Ready to Use'
                      : detailItem.operator_status === 'IN_USE'
                      ? 'In Use (Live)'
                      : 'Used'}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {/* Pin to Live Kit */}
                  <button
                    type="button"
                    onClick={() => togglePinLiveKit(`${detailItem.source_type}:${detailItem.id}`)}
                    className="p-1.5 rounded-md border border-[var(--border-primary)] bg-[var(--bg-tertiary)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors flex items-center gap-1 text-xs font-medium cursor-pointer"
                    title="Pin ke My Live Kit"
                  >
                    <Pin className="w-3.5 h-3.5" />
                    <span className="text-[11px] hidden sm:inline">
                      {pinnedIds.includes(`${detailItem.source_type}:${detailItem.id}`)
                        ? 'Pinned'
                        : 'Pin Live Kit'}
                    </span>
                  </button>

                  {/* Copy Link Tiket */}
                  <button
                    type="button"
                    onClick={() => {
                      if (typeof window !== 'undefined') {
                        navigator.clipboard.writeText(
                          `${window.location.origin}/dashboard/handover?q=${encodeURIComponent(
                            detailItem.task_code
                          )}`
                        );
                        setCopiedTicketLink(true);
                        setTimeout(() => setCopiedTicketLink(false), 2000);
                      }
                    }}
                    className="p-1.5 rounded-md border border-[var(--border-primary)] bg-[var(--bg-tertiary)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors flex items-center gap-1 text-xs font-medium cursor-pointer"
                    title="Salin Link Tiket"
                  >
                    {copiedTicketLink ? (
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                    ) : (
                      <Share2 className="w-3.5 h-3.5" />
                    )}
                  </button>

                  {/* Close button */}
                  <button
                    onClick={() => setDetailItem(null)}
                    className="p-1.5 rounded-md border border-[var(--border-primary)] bg-[var(--bg-tertiary)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                    title="Tutup Modal"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Modal Body: Two-Column Side-by-Side (Left: Details & Asset Links, Right: Chat Stream) */}
              <div className="modal-workspace-body">
                {/* LEFT COLUMN */}
                <div className="modal-workspace-left custom-scrollbar space-y-2.5">
                  {/* Title & Platform Badges */}
                  <div className="space-y-1.5 pb-2 border-b border-[var(--border-secondary)]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            detailItem.source_type === 'MOTION' ? 'bg-pink-500' : 'bg-blue-500'
                          }`}
                        />
                        <h2 className="text-base font-bold text-[var(--text-primary)] leading-tight truncate m-0">
                          {detailItem.client_name}
                        </h2>
                        <span className="text-xs text-[var(--text-muted)]">•</span>
                        <span className="text-xs text-[var(--text-secondary)] font-medium truncate">
                          {detailItem.campaign_name}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <span
                          className="badge"
                          style={{
                            background: 'rgba(59, 130, 246, 0.1)',
                            color: '#3b82f6',
                            borderColor: 'rgba(59, 130, 246, 0.2)',
                            fontSize: '10px',
                            padding: '1px 5px',
                          }}
                        >
                          {detailItem.platform}
                        </span>
                        {detailItem.studio && (
                          <span
                            className="badge"
                            style={{
                              background: 'rgba(236, 72, 153, 0.1)',
                              color: '#ec4899',
                              borderColor: 'rgba(236, 72, 153, 0.2)',
                              fontSize: '10px',
                              padding: '1px 5px',
                            }}
                          >
                            Studio {detailItem.studio}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Quick Action Links under title */}
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      {sanitizeUrl(detailItem.asset_link) && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleCopyAssetLink(detailItem)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-[var(--bg-tertiary)] hover:bg-[var(--bg-hover)] border border-[var(--border-primary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                          >
                            <Copy className="w-3 h-3 text-[var(--text-muted)]" />
                            <span>
                              {copiedId === `${detailItem.source_type}:${detailItem.id}`
                                ? 'Link Aset Tersalin!'
                                : 'Copy Link Aset'}
                            </span>
                          </button>

                          <a
                            href={sanitizeUrl(detailItem.asset_link)!}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 text-emerald-400 transition-colors"
                          >
                            <ExternalLink className="w-3 h-3" /> Buka Output Aset
                          </a>
                        </>
                      )}

                      {(detailItem.raw_task as TaskWithRelations | undefined)?.strat_concept_link && (
                        <a
                          href={sanitizeUrl(
                            (detailItem.raw_task as TaskWithRelations).strat_concept_link
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-blue-500/10 hover:bg-blue-500/20 border border-blue-500/30 text-blue-400 transition-colors"
                        >
                          <Presentation className="w-3 h-3" /> Concept Deck
                        </a>
                      )}
                    </div>
                  </div>

                  {/* Specs Grid (Identical to TaskDetailModal) */}
                  <div className="p-2.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-primary)]">
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-3 gap-y-2 text-xs">
                      <div className="space-y-0.5">
                        <span className="text-[10px] uppercase font-bold text-[var(--text-muted)] tracking-wider">
                          PIC Produksi
                        </span>
                        <div className="font-semibold text-xs text-[var(--text-primary)] truncate">
                          {detailItem.designer_or_motion_pic_name || 'Tim Creative'}
                        </div>
                      </div>

                      <div className="space-y-0.5">
                        <span className="text-[10px] uppercase font-bold text-[var(--text-muted)] tracking-wider">
                          Operator PIC
                        </span>
                        <div className="font-semibold text-xs text-cyan-400 truncate">
                          {detailItem.used_by_name || detailItem.operator_name || 'Semua Operator'}
                        </div>
                      </div>

                      <div className="space-y-0.5">
                        <span className="text-[10px] uppercase font-bold text-[var(--text-muted)] tracking-wider">
                          Target / Due Date
                        </span>
                        <div className="flex items-center gap-1 text-xs font-semibold text-[var(--text-primary)]">
                          <Calendar className="w-3 h-3 text-amber-500 shrink-0" />
                          <span>
                            {detailItem.due_date ? formatDisplayDate(detailItem.due_date) : '-'}
                          </span>
                        </div>
                      </div>

                      <div className="space-y-0.5">
                        <span className="text-[10px] uppercase font-bold text-[var(--text-muted)] tracking-wider">
                          Content Type
                        </span>
                        <div className="font-semibold text-xs text-[var(--text-primary)] truncate">
                          {detailItem.content_type_name || detailItem.pipeline_type}
                        </div>
                      </div>

                      <div className="space-y-0.5">
                        <span className="text-[10px] uppercase font-bold text-[var(--text-muted)] tracking-wider">
                          Waktu Approved
                        </span>
                        <div className="font-semibold text-xs text-[var(--text-primary)] truncate">
                          {detailItem.approved_at
                            ? formatDisplayDate(detailItem.approved_at)
                            : '-'}
                        </div>
                      </div>

                      <div className="space-y-0.5">
                        <span className="text-[10px] uppercase font-bold text-[var(--text-muted)] tracking-wider">
                          Waktu Dipakai (Used)
                        </span>
                        <div className="font-semibold text-xs text-emerald-400 truncate">
                          {detailItem.used_at ? formatDisplayDateTime(detailItem.used_at) : '-'}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Final Asset Output Box */}
                  <div className="p-3 rounded-lg bg-emerald-500/5 border border-emerald-500/20 flex flex-col gap-1.5">
                    <span className="text-[10px] text-emerald-400 font-bold uppercase tracking-wider">
                      Final Asset Output (Siap Tayang Live OBS / Marketplace)
                    </span>
                    <p className="text-xs text-[var(--text-primary)] font-semibold m-0 truncate">
                      {detailItem.asset_name || detailItem.title}
                    </p>
                    {sanitizeUrl(detailItem.asset_link) ? (
                      <a
                        href={sanitizeUrl(detailItem.asset_link)!}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs text-emerald-400 flex items-center gap-1.5 no-underline font-semibold hover:underline truncate"
                      >
                        <ExternalLink className="w-3.5 h-3.5 shrink-0" /> {detailItem.asset_link}
                      </a>
                    ) : (
                      <span className="text-xs text-[var(--text-muted)] italic">
                        Link output belum dilampirkan.
                      </span>
                    )}
                  </div>

                  {/* Operator Usage Status & Notes */}
                  {detailItem.usage_notes && (
                    <div className="p-3 rounded-lg bg-cyan-500/5 border border-cyan-500/20 flex flex-col gap-1">
                      <span className="text-[10px] text-cyan-400 font-bold uppercase tracking-wider">
                        Catatan Penggunaan Operator
                      </span>
                      <p className="text-xs text-[var(--text-primary)] m-0 whitespace-pre-wrap">
                        {detailItem.usage_notes}
                      </p>
                    </div>
                  )}

                  {/* Creative Brief & Notes */}
                  {detailItem.notes && (
                    <div className="p-3 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-primary)] space-y-1">
                      <span className="text-[10px] uppercase font-bold text-[var(--text-muted)] tracking-wider">
                        Creative Brief &amp; Catatan
                      </span>
                      <p className="text-xs text-[var(--text-secondary)] whitespace-pre-wrap leading-relaxed m-0">
                        {detailItem.notes}
                      </p>
                    </div>
                  )}

                  {/* Attachments Preview */}
                  {detailItem.attachments && detailItem.attachments.length > 0 && (
                    <div className="p-3 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-primary)] space-y-2">
                      <span className="text-[10px] uppercase font-bold text-[var(--text-muted)] tracking-wider">
                        Lampiran Referensi / Preview ({detailItem.attachments.length})
                      </span>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                        {detailItem.attachments.map((att) => {
                          const attUrl = sanitizeUrl(att.url);
                          if (!attUrl) return null;
                          return (
                            <a
                              key={att.id}
                              href={attUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="block rounded-lg overflow-hidden border border-[var(--border-secondary)] bg-[var(--bg-tertiary)] hover:opacity-90 transition-opacity"
                            >
                              <img
                                src={attUrl}
                                alt={att.name}
                                className="w-full h-24 object-cover"
                              />
                              <div className="px-2 py-1 text-[10px] truncate text-[var(--text-secondary)]">
                                {att.name}
                              </div>
                            </a>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                {/* RIGHT COLUMN: Dedicated Chat & Activity Stream (~40%) */}
                <div className="modal-workspace-right">
                  <TaskChatSection
                    task={
                      detailItem.raw_task || {
                        id: detailItem.id,
                        task_code: detailItem.task_code,
                        campaign_name: detailItem.campaign_name,
                        client_name: detailItem.client_name,
                        created_by: (detailItem.raw_motion as any)?.created_by || '',
                        motion_pic_id: detailItem.raw_motion?.motion_pic_id || null,
                        operator_id: detailItem.operator_id,
                        status_motion: detailItem.raw_motion?.status_motion || 'APPROVED',
                        comments: [],
                      }
                    }
                    user={user}
                    embedded={true}
                  />
                </div>
              </div>

              {/* Action Buttons Footer (54px Sticky — Sama seperti Pipeline Modal Footer) */}
              <div className="modal-workspace-footer">
                <div className="flex flex-wrap items-center gap-1.5">
                  {sanitizeUrl(detailItem.asset_link) && (
                    <button
                      type="button"
                      onClick={() => handleCopyAssetLink(detailItem)}
                      className="h-8 px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1 text-[var(--text-primary)] bg-[var(--bg-tertiary)] hover:bg-[var(--bg-hover)] border border-[var(--border-secondary)] transition-colors cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>
                        {copiedId === `${detailItem.source_type}:${detailItem.id}`
                          ? 'Link Tersalin!'
                          : 'Copy Link Aset'}
                      </span>
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5 justify-end">
                  {detailItem.operator_status === 'READY' && (
                    <>
                      <button
                        type="button"
                        onClick={() => openStatusTransitionModal(detailItem, 'IN_USE')}
                        className="h-8 px-3 rounded-lg text-xs font-semibold bg-amber-500/15 text-amber-400 border border-amber-500/30 hover:bg-amber-500/25 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5" /> Mulai Pakai (In Use)
                      </button>
                      <button
                        type="button"
                        onClick={() => openStatusTransitionModal(detailItem, 'USED')}
                        className="h-8 px-3 rounded-lg text-xs font-semibold btn-primary inline-flex items-center gap-1 cursor-pointer"
                        style={{ background: 'var(--accent-emerald)' }}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" /> Konfirmasi Used
                      </button>
                    </>
                  )}

                  {detailItem.operator_status === 'IN_USE' && (
                    <>
                      <button
                        type="button"
                        onClick={() => openStatusTransitionModal(detailItem, 'READY')}
                        className="h-8 px-2.5 rounded-lg text-xs font-semibold btn-secondary inline-flex items-center gap-1 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" /> Kembalikan ke Ready
                      </button>
                      <button
                        type="button"
                        onClick={() => openStatusTransitionModal(detailItem, 'USED')}
                        className="h-8 px-3 rounded-lg text-xs font-semibold btn-primary inline-flex items-center gap-1 cursor-pointer"
                        style={{ background: 'var(--accent-emerald)' }}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" /> Konfirmasi Used
                      </button>
                    </>
                  )}

                  {detailItem.operator_status === 'USED' && (
                    <button
                      type="button"
                      onClick={() => openStatusTransitionModal(detailItem, 'READY')}
                      className="h-8 px-3 rounded-lg text-xs font-semibold btn-secondary inline-flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> Batalkan Status Used (Pakai Ulang)
                    </button>
                  )}
                </div>
              </div>
            </div>
          </motion.div>
        </ModalPortal>
      )}
    </div>
  );
}
