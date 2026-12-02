'use client';

import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Sparkles,
  MessageSquare,
  Plus,
  Trash2,
  Send,
  PanelLeft,
  X,
  KeyRound,
  RefreshCw,
  ExternalLink,
  Loader2,
  ArrowUpRight,
} from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { generateUUID } from '@/lib/utils';
import {
  AiChatSession,
  AiMessage,
  AiStatusData,
  AiChatResponseData,
} from '@/lib/ai-assistant-types';
import { AiMessageBubble } from '@/components/ai/AiMessageBubble';

const QUICK_PROMPTS = [
  {
    label: 'Diagnosa Bottleneck',
    prompt: 'Analisis bottleneck di seluruh pipeline bulan ini, tahap paling menumpuk, aging overdue, dan rekomendasinya.',
  },
  {
    label: 'Tren MoM & Rework',
    prompt: 'Bandingkan performa November vs Desember 2026 (volume, completion rate, rework rate) serta campaign paling banyak revisi.',
  },
  {
    label: 'Efisiensi & Produktivitas',
    prompt: 'Evaluasi produktivitas designer & motion PIC berdasarkan poin, on-time submission, first-time right rate, dan wasted hours.',
  },
  {
    label: 'Adopsi Aset Operator',
    prompt: 'Bagaimana tingkat adopsi aset final oleh Operator (READY vs IN_USE vs USED) serta brand mana yang masih menumpuk READY?',
  },
  {
    label: 'Audit SLA & Brand',
    prompt: 'Analisis performa SLA (EXCELLENCE, GOOD, BAD) per brand dan platform, beserta isu mingguan yang memengaruhinya.',
  },
  {
    label: 'Konteks & Alur CMOS',
    prompt: 'Jelaskan alur kerja 4 pipeline CMOS, aturan partisi mingguan & auto-archive, serta bagaimana AI menghitung produktivitas.',
  },
];

type DateGroupKey = 'Today' | 'Yesterday' | 'Previous 7 days' | 'Previous 30 days' | 'Older';

const DATE_GROUP_ORDER: DateGroupKey[] = [
  'Today',
  'Yesterday',
  'Previous 7 days',
  'Previous 30 days',
  'Older',
];

function getDateGroup(isoDate: string): DateGroupKey {
  const date = new Date(isoDate);
  if (isNaN(date.getTime())) return 'Older';

  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfDate = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diffDays = Math.floor((startOfToday - startOfDate) / (1000 * 60 * 60 * 24));

  if (diffDays <= 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  if (diffDays <= 7) return 'Previous 7 days';
  if (diffDays <= 30) return 'Previous 30 days';
  return 'Older';
}

function buildTitleFromPrompt(prompt: string): string {
  const clean = prompt.trim().replace(/\s+/g, ' ');
  return clean.length > 52 ? `${clean.slice(0, 52)}...` : clean;
}

export default function AiAssistantPage() {
  const { user } = useAuth();
  const storageKey = user ? `cmoms_ai_chats_${user.id}` : null;

  const [sessions, setSessions] = useState<AiChatSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [inputValue, setInputValue] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [status, setStatus] = useState<AiStatusData | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [showMobileHistory, setShowMobileHistory] = useState(false);
  const [confirmDeleteAll, setConfirmDeleteAll] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Keep the outer AI Assistant page locked (no outer page scroll; only internal chat/history panels scroll)
  useEffect(() => {
    const prevHtmlOverflow = document.documentElement.style.overflow;
    const prevBodyOverflow = document.body.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
    return () => {
      document.documentElement.style.overflow = prevHtmlOverflow;
      document.body.style.overflow = prevBodyOverflow;
    };
  }, []);

  const userId = user?.id || null;

  const saveLocalSessions = useCallback(
    (nextSessions: AiChatSession[]) => {
      if (!storageKey) return;
      try {
        localStorage.setItem(storageKey, JSON.stringify(nextSessions.slice(0, 50)));
      } catch {
        // Ignore quota errors
      }
    },
    [storageKey]
  );

  const buildAuthHeaders = useCallback((): HeadersInit => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (process.env.NODE_ENV !== 'production' && userId) {
      headers['x-user-id'] = userId;
    }
    return headers;
  }, [userId]);

  const syncSessionToServer = useCallback(
    async (session: AiChatSession) => {
      if (!userId) return;
      try {
        await fetch('/api/ai/history', {
          method: 'PUT',
          headers: buildAuthHeaders(),
          body: JSON.stringify({ session }),
        });
      } catch {
        // Local storage already persisted; ignore offline error
      }
    },
    [userId, buildAuthHeaders]
  );

  const fetchAiStatus = useCallback(async (): Promise<AiStatusData> => {
    try {
      const res = await fetch('/api/ai/chat', {
        method: 'GET',
        headers: buildAuthHeaders(),
      });
      const json = await res.json().catch(() => null);
      if (res.status === 401) {
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('cmoms:auth-expired'));
        }
        return {
          configured: false,
          model: 'gemini-3.1-flash-lite',
          provider: 'gemini',
          authError: true,
          errorMessage: json?.message || 'Sesi login Anda tidak valid atau sudah kedaluwarsa. Silakan logout lalu login kembali.',
        };
      }
      if (res.ok && json?.success && json.data) {
        return json.data as AiStatusData;
      }
    } catch {
      // Fallback below
    }
    return { configured: false, model: 'gemini-3.1-flash-lite', provider: 'gemini' };
  }, [buildAuthHeaders]);

  // Manual refresh handler for status banner button
  const checkAiStatus = useCallback(async () => {
    if (!userId) return;
    setLoadingStatus(true);
    const nextStatus = await fetchAiStatus();
    setStatus(nextStatus);
    setLoadingStatus(false);
  }, [userId, fetchAiStatus]);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    fetchAiStatus().then((nextStatus) => {
      if (!active) return;
      setStatus(nextStatus);
      setLoadingStatus(false);
    });
    return () => {
      active = false;
    };
  }, [userId, fetchAiStatus]);

  // Load & merge persisted chat sessions (localStorage instant cache + persistent server history)
  useEffect(() => {
    if (!storageKey || !userId) return;
    let active = true;

    const loadHistory = async () => {
      let localList: AiChatSession[] = [];
      try {
        const raw = localStorage.getItem(storageKey);
        if (raw) {
          const parsed = JSON.parse(raw) as AiChatSession[];
          if (Array.isArray(parsed)) {
            localList = parsed;
          }
        }
      } catch {
        // Ignore corrupt localStorage
      }

      if (active && localList.length > 0) {
        const sortedLocal = [...localList].sort((a, b) =>
          b.updatedAt.localeCompare(a.updatedAt)
        );
        setSessions(sortedLocal);
        setActiveSessionId((prev) => prev || sortedLocal[0].id);
      }

      let serverList: AiChatSession[] = [];
      try {
        const res = await fetch('/api/ai/history', {
          method: 'GET',
          headers: buildAuthHeaders(),
        });
        const json = await res.json().catch(() => null);
        if (res.ok && json?.success && Array.isArray(json.data)) {
          serverList = json.data as AiChatSession[];
        }
      } catch {
        // Keep local cache if server history unreachable
      }

      if (!active) return;

      const mergedMap = new Map<string, AiChatSession>();
      for (const s of serverList) {
        mergedMap.set(s.id, s);
      }
      const missingOnServer: AiChatSession[] = [];
      for (const s of localList) {
        const existing = mergedMap.get(s.id);
        if (!existing) {
          mergedMap.set(s.id, s);
          missingOnServer.push(s);
        } else if (
          s.messages.length > existing.messages.length ||
          s.updatedAt > existing.updatedAt
        ) {
          mergedMap.set(s.id, s);
          missingOnServer.push(s);
        }
      }

      const merged = Array.from(mergedMap.values())
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, 50);

      if (merged.length > 0) {
        setSessions(merged);
        setActiveSessionId((prev) =>
          prev && merged.some((s) => s.id === prev) ? prev : merged[0].id
        );
        saveLocalSessions(merged);
      }

      // Backfill any local-only chats to server storage
      for (const s of missingOnServer) {
        syncSessionToServer(s);
      }
    };

    loadHistory();

    return () => {
      active = false;
    };
  }, [storageKey, userId, buildAuthHeaders, saveLocalSessions, syncSessionToServer]);

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) || null,
    [sessions, activeSessionId]
  );

  // Group sessions by recency (matching reference sidebar)
  const groupedSessions = useMemo(() => {
    const groups: Record<DateGroupKey, AiChatSession[]> = {
      Today: [],
      Yesterday: [],
      'Previous 7 days': [],
      'Previous 30 days': [],
      Older: [],
    };
    const sorted = [...sessions].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    for (const s of sorted) {
      groups[getDateGroup(s.updatedAt)].push(s);
    }
    return DATE_GROUP_ORDER.filter((g) => groups[g].length > 0).map((label) => ({
      label,
      items: groups[label],
    }));
  }, [sessions]);

  // Auto-scroll to latest message
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeSession?.messages.length, isSending]);

  // Auto-resize textarea
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [inputValue]);

  const handleNewChat = () => {
    setActiveSessionId(null);
    setInputValue('');
    setConfirmDeleteAll(false);
    setShowMobileHistory(false);
    setTimeout(() => textareaRef.current?.focus(), 50);
  };

  const handleDeleteSession = (sessionId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setSessions((prev) => {
      const remaining = prev.filter((s) => s.id !== sessionId);
      saveLocalSessions(remaining);
      if (activeSessionId === sessionId) {
        setActiveSessionId(remaining[0]?.id || null);
      }
      return remaining;
    });
    if (userId) {
      fetch(`/api/ai/history?sessionId=${encodeURIComponent(sessionId)}`, {
        method: 'DELETE',
        headers: buildAuthHeaders(),
      }).catch(() => {});
    }
  };

  const handleDeleteAll = () => {
    setSessions([]);
    saveLocalSessions([]);
    setActiveSessionId(null);
    setConfirmDeleteAll(false);
    setShowMobileHistory(false);
    if (userId) {
      fetch('/api/ai/history?all=true', {
        method: 'DELETE',
        headers: buildAuthHeaders(),
      }).catch(() => {});
    }
  };

  const appendMessageAndPersist = useCallback(
    (sessionId: string, nextMsg: AiMessage) => {
      setSessions((prev) => {
        const updated = prev.map((s) =>
          s.id === sessionId
            ? { ...s, updatedAt: nextMsg.createdAt, messages: [...s.messages, nextMsg] }
            : s
        );
        saveLocalSessions(updated);
        const changed = updated.find((s) => s.id === sessionId);
        if (changed) {
          syncSessionToServer(changed);
        }
        return updated;
      });
    },
    [saveLocalSessions, syncSessionToServer]
  );

  const sendMessage = async (rawPrompt: string) => {
    const trimmed = rawPrompt.trim();
    if (!trimmed || isSending) return;

    const nowIso = new Date().toISOString();
    const userMessage: AiMessage = {
      id: generateUUID(),
      role: 'user',
      content: trimmed,
      createdAt: nowIso,
    };

    let targetSessionId = activeSessionId;
    let priorHistory: { role: 'user' | 'assistant'; content: string }[] = [];

    if (!targetSessionId || !sessions.some((s) => s.id === targetSessionId)) {
      const newSession: AiChatSession = {
        id: generateUUID(),
        title: buildTitleFromPrompt(trimmed),
        createdAt: nowIso,
        updatedAt: nowIso,
        messages: [userMessage],
      };
      targetSessionId = newSession.id;
      setSessions((prev) => {
        const next = [newSession, ...prev];
        saveLocalSessions(next);
        return next;
      });
      setActiveSessionId(newSession.id);
      syncSessionToServer(newSession);
    } else {
      const existing = sessions.find((s) => s.id === targetSessionId);
      priorHistory = (existing?.messages || [])
        .filter((m) => !m.error)
        .slice(-10)
        .map((m) => ({ role: m.role, content: m.content }));

      setSessions((prev) => {
        const next = prev.map((s) =>
          s.id === targetSessionId
            ? {
                ...s,
                title: s.messages.length === 0 ? buildTitleFromPrompt(trimmed) : s.title,
                updatedAt: nowIso,
                messages: [...s.messages, userMessage],
              }
            : s
        );
        saveLocalSessions(next);
        const changed = next.find((s) => s.id === targetSessionId);
        if (changed) {
          syncSessionToServer(changed);
        }
        return next;
      });
    }

    setInputValue('');
    setIsSending(true);
    setShowMobileHistory(false);

    try {
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: buildAuthHeaders(),
        body: JSON.stringify({
          message: trimmed,
          history: priorHistory,
        }),
      });

      const json = (await res.json().catch(() => null)) as {
        success?: boolean;
        message?: string;
        code?: string;
        data?: AiChatResponseData;
      } | null;

      if (!res.ok || !json?.success || !json.data) {
        if (json?.code === 'GEMINI_NOT_CONFIGURED') {
          setStatus((prev) => ({
            configured: false,
            model: prev?.model || 'gemini-3.1-flash-lite',
            provider: 'gemini',
          }));
        }
        const errorMsg: AiMessage = {
          id: generateUUID(),
          role: 'assistant',
          content:
            json?.message ||
            'Gagal memproses pertanyaan. Pastikan koneksi internet dan GEMINI_API_KEY sudah benar.',
          createdAt: new Date().toISOString(),
          error: true,
        };
        appendMessageAndPersist(targetSessionId, errorMsg);
        return;
      }

      const assistantMessage: AiMessage = {
        id: generateUUID(),
        role: 'assistant',
        content: json.data.answer,
        table: json.data.table ?? null,
        footnote: json.data.footnote ?? null,
        queries: json.data.queries || [],
        model: json.data.model,
        createdAt: new Date().toISOString(),
      };

      appendMessageAndPersist(targetSessionId, assistantMessage);
    } catch {
      const errorMsg: AiMessage = {
        id: generateUUID(),
        role: 'assistant',
        content: 'Tidak dapat terhubung ke server AI Assistant. Silakan coba beberapa saat lagi.',
        createdAt: new Date().toISOString(),
        error: true,
      };
      appendMessageAndPersist(targetSessionId, errorMsg);
    } finally {
      setIsSending(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage(inputValue);
    }
  };

  const handleRetryLast = () => {
    if (!activeSession || isSending) return;
    const lastUserMsg = [...activeSession.messages].reverse().find((m) => m.role === 'user');
    if (lastUserMsg) {
      sendMessage(lastUserMsg.content);
    }
  };

  const renderHistorySidebar = () => (
    <div className="flex flex-col h-full">
      {/* Sidebar Header */}
      <div className="ai-sidebar-header">
        <div className="flex items-center gap-2 min-w-0">
          <MessageSquare className="w-4 h-4 flex-shrink-0" style={{ color: 'var(--text-secondary)' }} />
          <span className="text-[13px] font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
            Chats
          </span>
          {sessions.length > 0 && (
            <span className="ai-sidebar-count">{sessions.length}</span>
          )}
        </div>
        <button
          type="button"
          onClick={handleNewChat}
          className="ai-new-chat-btn"
          title="Chat baru"
          aria-label="Chat baru"
        >
          <Plus className="w-4 h-4" />
        </button>
      </div>

      {/* Chat List */}
      <div className="ai-sidebar-list custom-scrollbar">
        {groupedSessions.length === 0 ? (
          <div className="ai-sidebar-empty">
            <p className="text-[12px] font-medium" style={{ color: 'var(--text-secondary)' }}>
              Belum ada riwayat chat
            </p>
            <p className="text-[11px]" style={{ color: 'var(--text-muted)', marginTop: '4px' }}>
              Mulai ajukan pertanyaan di panel kanan.
            </p>
          </div>
        ) : (
          groupedSessions.map((group) => (
            <div key={group.label}>
              <div className="ai-group-label">{group.label}</div>
              <div className="ai-group-items">
                {group.items.map((session) => {
                  const isActive = session.id === activeSessionId;
                  return (
                    <div
                      key={session.id}
                      onClick={() => {
                        setActiveSessionId(session.id);
                        setShowMobileHistory(false);
                      }}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setActiveSessionId(session.id);
                          setShowMobileHistory(false);
                        }
                      }}
                      className={`ai-session-item ${isActive ? 'active' : ''}`}
                      style={{
                        color: isActive ? 'var(--text-primary)' : 'var(--text-secondary)',
                      }}
                    >
                      <span className="truncate">{session.title}</span>
                      <button
                        type="button"
                        onClick={(e) => handleDeleteSession(session.id, e)}
                        className="ai-session-del"
                        title="Hapus chat ini"
                        aria-label="Hapus chat ini"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          ))
        )}
      </div>

      {/* Sidebar Footer: Delete All */}
      <div className="ai-sidebar-footer">
        {confirmDeleteAll ? (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleDeleteAll}
              className="btn-danger flex-1 justify-center text-[11.5px]"
              style={{ padding: '6px 8px' }}
            >
              Hapus Semua
            </button>
            <button
              type="button"
              onClick={() => setConfirmDeleteAll(false)}
              className="btn-secondary text-[11.5px]"
              style={{ padding: '6px 10px' }}
            >
              Batal
            </button>
          </div>
        ) : (
          <button
            type="button"
            disabled={sessions.length === 0}
            onClick={() => setConfirmDeleteAll(true)}
            className="btn-secondary w-full justify-center text-[12px] disabled:opacity-40 disabled:cursor-not-allowed"
            style={{ padding: '7px 12px' }}
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Delete all</span>
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="ai-shell">
      {/* Desktop Inner Chats Sidebar */}
      <aside className="ai-sidebar">{renderHistorySidebar()}</aside>

      {/* Mobile History Drawer */}
      {showMobileHistory && (
        <div className="fixed inset-0 z-40 md:hidden">
          <div
            className="absolute inset-0 bg-black/45"
            onClick={() => setShowMobileHistory(false)}
          />
          <aside
            className="absolute left-0 top-0 bottom-0 w-[270px] flex flex-col"
            style={{
              background: 'var(--bg-surface)',
              borderRight: '1px solid var(--border-default)',
              boxShadow: 'var(--shadow-lg)',
            }}
          >
            {renderHistorySidebar()}
          </aside>
        </div>
      )}

      {/* Main Conversation Area */}
      <section className="ai-main">
        {/* Chat Top Header */}
        <header className="ai-header">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setShowMobileHistory(true)}
              className="md:hidden btn-secondary"
              style={{ padding: '6px' }}
              title="Riwayat Chat"
              aria-label="Riwayat Chat"
            >
              <PanelLeft className="w-4 h-4" />
            </button>

            <div
              className="w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0"
              style={{
                background: 'var(--status-submitted-bg)',
                border: '1px solid var(--border-default)',
                color: 'var(--status-submitted-text)',
              }}
            >
              <Sparkles className="w-4 h-4" />
            </div>

            <div className="min-w-0">
              <h1
                className="text-[14px] font-semibold truncate leading-tight"
                style={{ color: 'var(--text-primary)' }}
              >
                {activeSession?.title || 'CMOS AI Assistant'}
              </h1>
              <p className="text-[11.5px] truncate" style={{ color: 'var(--text-muted)', marginTop: '2px' }}>
                Natural language assistant · read only
              </p>
            </div>
          </div>

          {/* Right Actions (Mobile New Chat) */}
          <div className="flex items-center gap-2 flex-shrink-0">
            <button
              type="button"
              onClick={handleNewChat}
              className="btn-secondary md:hidden"
              style={{ padding: '6px 9px', fontSize: '11.5px' }}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Baru</span>
            </button>
          </div>
        </header>

        {/* Unconfigured Gemini API or Expired Session Notice */}
        {!loadingStatus && status && !status.configured && (
          <div
            className="ai-warning-banner"
            style={{
              background: 'var(--sem-warning-bg)',
              border: '1px solid var(--sem-warning-border)',
              color: 'var(--sem-warning-text)',
            }}
          >
            <div className="flex items-start gap-2.5 min-w-0 flex-1">
              <KeyRound className="w-4 h-4 flex-shrink-0" style={{ marginTop: '2px' }} />
              {status.authError ? (
                <div className="text-[12px] leading-snug">
                  <span className="font-semibold">Sesi login tidak valid atau kedaluwarsa.</span>{' '}
                  {status.errorMessage || 'Silakan Logout lalu Login kembali untuk menyegarkan sesi Anda.'}
                </div>
              ) : (
                <div className="text-[12px] leading-snug">
                  <span className="font-semibold">GEMINI_API_KEY belum terkonfigurasi.</span>{' '}
                  Tambahkan{' '}
                  <code className="ai-inline-code">GEMINI_API_KEY=...</code> (gratis via Google AI Studio) ke file{' '}
                  <code className="ai-inline-code">.env.local</code> lalu restart server agar AI dapat menjawab dari database.
                </div>
              )}
            </div>
            <div className="flex items-center gap-2 flex-shrink-0">
              {!status.authError && (
                <a
                  href="https://aistudio.google.com/apikey"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[11.5px] font-semibold underline"
                  style={{ color: 'var(--sem-warning-text)' }}
                >
                  <span>Ambil API Key</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
              <button
                type="button"
                onClick={checkAiStatus}
                className="inline-flex items-center gap-1 rounded text-[11px] font-medium cursor-pointer"
                style={{
                  padding: '4px 8px',
                  background: 'var(--bg-surface)',
                  color: 'var(--text-primary)',
                  border: '1px solid var(--border-default)',
                }}
              >
                <RefreshCw className="w-3 h-3" />
                <span>Cek Ulang</span>
              </button>
            </div>
          </div>
        )}

        {/* Scrollable Message Feed */}
        <div className="ai-feed custom-scrollbar">
          {!activeSession || activeSession.messages.length === 0 ? (
            /* Empty State */
            <div className="ai-empty-wrap">
              <div className="ai-empty-header">
                <div
                  className="ai-empty-icon"
                  style={{
                    background: 'var(--status-submitted-bg)',
                    border: '1px solid var(--border-default)',
                    color: 'var(--status-submitted-text)',
                  }}
                >
                  <Sparkles className="w-5 h-5" />
                </div>
                <h2
                  className="text-[18px] font-semibold tracking-tight"
                  style={{ color: 'var(--text-primary)' }}
                >
                  CMOS Senior Data Analyst Assistant
                </h2>
                <p className="ai-empty-desc">
                  Asisten analitik read-only yang memahami alur 4 pipeline CMOS dan mampu menganalisis
                  KPI, bottleneck, tren MoM, rework, efisiensi jam kerja, SLA, hingga adopsi aset Operator.
                </p>
              </div>

              <div className="ai-quick-grid">
                {QUICK_PROMPTS.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => sendMessage(item.prompt)}
                    disabled={isSending}
                    className="ai-quick-card group"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className="text-[11px] font-semibold uppercase tracking-wide"
                        style={{ color: 'var(--accent-focus)' }}
                      >
                        {item.label}
                      </span>
                      <ArrowUpRight
                        className="w-3.5 h-3.5 opacity-50 group-hover:opacity-100 transition-opacity"
                        style={{ color: 'var(--text-secondary)' }}
                      />
                    </div>
                    <p
                      className="text-[12.5px] leading-snug"
                      style={{ color: 'var(--text-primary)', marginTop: '5px' }}
                    >
                      {item.prompt}
                    </p>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            /* Messages List */
            <div className="ai-messages-wrap">
              {activeSession.messages.map((msg, idx) => (
                <AiMessageBubble
                  key={msg.id}
                  message={msg}
                  onRetry={
                    msg.error && idx === activeSession.messages.length - 1
                      ? handleRetryLast
                      : undefined
                  }
                />
              ))}

              {isSending && (
                <div className="flex items-start gap-3">
                  <div
                    className="w-7 h-7 rounded-lg flex items-center justify-center flex-shrink-0"
                    style={{
                      marginTop: '2px',
                      background: 'var(--status-submitted-bg)',
                      border: '1px solid var(--border-default)',
                      color: 'var(--status-submitted-text)',
                    }}
                  >
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  </div>
                  <div
                    className="rounded-xl text-[12.5px] flex items-center gap-2.5"
                    style={{
                      padding: '12px 16px',
                      background: 'var(--bg-card)',
                      border: '1px solid var(--border-card)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    <span>Membaca database CMOS &amp; menganalisis pertanyaan...</span>
                  </div>
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>
          )}
        </div>

        {/* Bottom Prompt Composer */}
        <div className="ai-composer-area">
          <div className="ai-composer-inner">
            <div className="ai-composer-box">
              <textarea
                ref={textareaRef}
                rows={1}
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                onKeyDown={handleKeyDown}
                disabled={isSending}
                placeholder="Minta analisis bottleneck, tren MoM, produktivitas, SLA, adopsi operator, atau alur CMOS..."
                className="ai-composer-textarea"
              />
              <button
                type="button"
                onClick={() => sendMessage(inputValue)}
                disabled={isSending || !inputValue.trim()}
                className="ai-send-btn"
                title="Kirim pertanyaan"
                aria-label="Kirim pertanyaan"
              >
                {isSending ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
            <p className="ai-composer-hint">
              Press Enter to send · Shift + Enter for a new line
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
