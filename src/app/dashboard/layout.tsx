'use client';

import { useEffect, useState, useRef, Suspense } from 'react';
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { useAuth } from '@/lib/auth';
import { useClickOutside } from '@/lib/use-click-outside';
import { getNotifications, markNotificationsRead, markNotificationAsRead } from '@/lib/supabase-store';
import { supabase } from '@/lib/supabase';
import { Notification } from '@/lib/types';
import { ROLE_LABELS, ROLE_COLORS } from '@/lib/constants';
import {
  LayoutDashboard, ClipboardList, Film, Users, BarChart3,
  Settings, Database, Calendar, LogOut, Bell,
  Building2, FileType, X, CheckCheck, Search, Menu,
  MessageSquare, RefreshCw, AlertTriangle, CheckCircle2,
  PanelLeftClose, PanelLeftOpen, Compass, Layers, ShoppingBag,
  CalendarDays, TrendingUp, ShieldCheck, Plus, Timer, Sparkles, MonitorCheck
} from 'lucide-react';
import { formatRelativeTime } from '@/lib/utils';
import { ThemeToggle } from '@/components/theme-toggle';

const ALL_TEAM_ROLES = ['ADMIN', 'TEAM_LEAD', 'STRATEGIC_PIC', 'DESIGNER', 'MOTION_PIC', 'REQUESTER', 'OPERATOR'];

export interface NavItemConfig {
  href: string;
  label: string;
  icon: React.ComponentType<{ style?: React.CSSProperties; className?: string }>;
  roles: string[];
}

export interface NavSectionConfig {
  key: string;
  title: string;
  items: NavItemConfig[];
}

const NAV_SECTIONS: NavSectionConfig[] = [
  {
    key: 'OPERATIONS',
    title: 'OPERATIONS',
    items: [
      { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, roles: ALL_TEAM_ROLES },
      { href: '/dashboard/tasks?pipeline=STRATEGIC', label: 'Strategic Pipeline', icon: Compass, roles: ALL_TEAM_ROLES },
      { href: '/dashboard/tasks?pipeline=GD_MOCKUP', label: 'GD Mockup Pipeline', icon: Layers, roles: ALL_TEAM_ROLES },
      { href: '/dashboard/tasks?pipeline=GD_NON_MOCKUP', label: 'GD E-Commerce Pipeline', icon: ShoppingBag, roles: ALL_TEAM_ROLES },
      { href: '/dashboard/motion', label: 'Motion Pipeline', icon: Film, roles: ALL_TEAM_ROLES },
      { href: '/dashboard/operator', label: 'Operator Monitoring', icon: MonitorCheck, roles: ['ADMIN', 'OPERATOR'] },
      { href: '/dashboard/ai-assistant', label: 'AI Assistant', icon: Sparkles, roles: ALL_TEAM_ROLES },
    ],
  },
  {
    key: 'MANAGEMENT',
    title: 'MANAGEMENT',
    items: [
      { href: '/dashboard/campaign', label: 'Campaign Usage', icon: BarChart3, roles: ALL_TEAM_ROLES },
      { href: '/dashboard/capacity', label: 'Workload & Capacity', icon: Users, roles: ALL_TEAM_ROLES },
      { href: '/dashboard/productivity', label: 'Productivity Tracker', icon: Timer, roles: ALL_TEAM_ROLES },
      { href: '/dashboard/reports', label: 'Reports & Analytics', icon: TrendingUp, roles: ALL_TEAM_ROLES },
    ],
  },
  {
    key: 'ADMINISTRATION',
    title: 'ADMINISTRATION',
    items: [
      { href: '/dashboard/admin/clients', label: 'Clients & Brands', icon: Building2, roles: ['ADMIN', 'TEAM_LEAD'] },
      { href: '/dashboard/admin/content-types', label: 'Content Types', icon: FileType, roles: ['ADMIN', 'TEAM_LEAD'] },
      { href: '/dashboard/admin/holidays', label: 'Holiday Calendar', icon: Calendar, roles: ['ADMIN', 'TEAM_LEAD'] },
      { href: '/dashboard/admin/users', label: 'User Management', icon: ShieldCheck, roles: ['ADMIN', 'TEAM_LEAD'] },
      { href: '/dashboard/admin/audit', label: 'Audit Trail', icon: Database, roles: ['ADMIN'] },
    ],
  },
];

const NAV_ITEMS = [...NAV_SECTIONS[0].items, ...NAV_SECTIONS[1].items];
const ADMIN_ITEMS = NAV_SECTIONS[2].items;

function DashboardLayoutContent({ children }: { children: React.ReactNode }) {
  const { user, logout, isAuthenticated, isLoading } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [showNotif, setShowNotif] = useState(false);
  const [notifCategory, setNotifCategory] = useState<'all' | 'messages' | 'status' | 'revisions'>('all');
  const [showMobileSidebar, setShowMobileSidebar] = useState(false);
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [quickSearchQuery, setQuickSearchQuery] = useState('');

  const notifRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  useClickOutside(notifRef, () => setShowNotif(false), showNotif);

  useEffect(() => {
    const saved = localStorage.getItem('cmos_sidebar_collapsed');
    if (saved !== null) {
      setIsCollapsed(saved === 'true');
    }
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const handleQuickSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = quickSearchQuery.trim();
    const targetPipeline = searchParams?.get('pipeline') || 'GD_MOCKUP';
    if (pathname === '/dashboard/motion') {
      router.push(q ? `/dashboard/motion?q=${encodeURIComponent(q)}` : '/dashboard/motion');
    } else if (pathname === '/dashboard/operator') {
      router.push(q ? `/dashboard/operator?q=${encodeURIComponent(q)}` : '/dashboard/operator');
    } else {
      router.push(q ? `/dashboard/tasks?pipeline=${targetPipeline}&q=${encodeURIComponent(q)}` : `/dashboard/tasks?pipeline=${targetPipeline}`);
    }
  };

  const toggleSidebar = () => {
    setIsCollapsed((prev) => {
      const next = !prev;
      localStorage.setItem('cmos_sidebar_collapsed', String(next));
      return next;
    });
  };

  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
      router.replace('/login');
    }
  }, [isAuthenticated, isLoading, router]);

  useEffect(() => {
    if (!user) return;

    let isMounted = true;

    const fetchNotifs = async () => {
      try {
        const data = await getNotifications(user.id);
        if (isMounted) {
          setNotifications(data || []);
        }
      } catch (err) {
        console.warn('Failed to load notifications:', err);
      }
    };

    fetchNotifs();

    let channel: any = null;
    if (supabase && typeof supabase.channel === 'function') {
      channel = supabase
        .channel(`user-notifications:${user.id}`)
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'notifications',
            filter: `user_id=eq.${user.id}`,
          },
          () => {
            fetchNotifs();
          }
        )
        .subscribe();
    }

    const interval = setInterval(fetchNotifs, 15000);
    const handleFocus = () => { fetchNotifs(); };
    window.addEventListener('focus', handleFocus);

    return () => {
      isMounted = false;
      if (channel && supabase) {
        supabase.removeChannel(channel);
      }
      clearInterval(interval);
      window.removeEventListener('focus', handleFocus);
    };
  }, [user?.id]);

  if (isLoading || !user) {
    return (
      <div className="flex items-center justify-center h-screen" style={{ background: 'var(--bg-primary)' }}>
        <div className="w-8 h-8 border-2 rounded-full animate-spin" style={{ borderColor: 'var(--border-primary)', borderTopColor: 'var(--accent-blue)' }} />
      </div>
    );
  }

  const unreadCount = notifications.filter(n => !n.read).length;
  const filteredSections = NAV_SECTIONS.map(section => ({
    ...section,
    items: section.items.filter(item => item.roles.includes(user.role_name))
  })).filter(section => section.items.length > 0);

  const allVisibleNavItems = filteredSections.flatMap(s => s.items);

  const handleLogout = () => {
    logout();
    router.push('/login');
  };

  const handleMarkRead = async () => {
    await markNotificationsRead(user.id);
    const updated = await getNotifications(user.id);
    setNotifications(updated);
  };

  const renderSidebarContent = (isMini = false) => (
    <>
      {/* Logo Header */}
      <div className="sidebar-brand">
        <div
          style={{
            width: '30px',
            height: '30px',
            borderRadius: '7px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
            overflow: 'hidden',
            background: 'var(--bg-subtle)',
            border: '1px solid var(--border-default)',
          }}
          title="CMOS ERP"
        >
          <img src="/logo.png" alt="CMOS Logo" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
        </div>
        {!isMini && (
          <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
            <h1 style={{ fontWeight: '700', color: 'var(--text-primary)', fontSize: '14px', letterSpacing: '-0.02em', margin: 0, lineHeight: '1.2' }}>
              CMOS ERP
            </h1>
            <p style={{ fontSize: '11px', color: 'var(--text-secondary)', fontWeight: '500', margin: 0, lineHeight: '1.2' }}>
              Creative &amp; Motion Ops
            </p>
          </div>
        )}
      </div>

      {/* Navigation */}
      <nav style={{ padding: '10px 8px', flex: 1, display: 'flex', flexDirection: 'column', gap: '4px', overflowY: 'auto' }} className="custom-scrollbar">
        {filteredSections.map((section, sIdx) => (
          <div key={section.key} style={{ display: 'flex', flexDirection: 'column', gap: '1px' }}>
            {!isMini ? (
              <div className="sidebar-group-label" style={{ paddingTop: sIdx === 0 ? '4px' : '14px' }}>
                {section.title}
              </div>
            ) : (
              sIdx > 0 && <div style={{ borderTop: '1px solid var(--border-subtle)', margin: '6px 8px' }} />
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: '1px' }}>
              {section.items.map(item => {
                let isActive = false;
                if (item.href === '/dashboard') {
                  isActive = pathname === '/dashboard';
                } else if (item.href.startsWith('/dashboard/tasks?pipeline=')) {
                  const targetPipe = item.href.split('pipeline=')[1];
                  const curPipe = searchParams?.get('pipeline') || 'GD_MOCKUP';
                  isActive = pathname === '/dashboard/tasks' && curPipe === targetPipe;
                } else if (item.href === '/dashboard/motion') {
                  isActive = pathname === '/dashboard/motion';
                } else {
                  isActive = pathname === item.href || (item.href !== '/dashboard' && pathname.startsWith(item.href));
                }
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`sidebar-link ${isActive ? 'active' : ''}`}
                    title={isMini ? item.label : undefined}
                    onClick={() => setShowMobileSidebar(false)}
                  >
                    <item.icon style={{ width: '16px', height: '16px', strokeWidth: isActive ? '2.2' : '1.9', flexShrink: 0 }} />
                    {!isMini && <span className="truncate">{item.label}</span>}
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Sidebar Footer: Collapse Toggle */}
      <div className="sidebar-footer">
        <button
          type="button"
          onClick={toggleSidebar}
          className="sidebar-collapse-btn hidden lg:flex"
          title={isMini ? 'Perluas Panel' : 'Sempitkan Panel'}
        >
          {isMini ? (
            <PanelLeftOpen style={{ width: '16px', height: '16px', flexShrink: 0 }} />
          ) : (
            <>
              <PanelLeftClose style={{ width: '16px', height: '16px', flexShrink: 0 }} />
              <span>Sempitkan Panel</span>
            </>
          )}
        </button>
      </div>
    </>
  );

  const currentPipelineParam = searchParams?.get('pipeline');
  const { sectionGroup, pageTitle } = (() => {
    if (pathname === '/dashboard') {
      return { sectionGroup: 'Operations', pageTitle: 'Dashboard Eksekutif' };
    }
    if (pathname === '/dashboard/tasks') {
      if (currentPipelineParam === 'STRATEGIC') return { sectionGroup: 'Operations', pageTitle: 'Strategic Pipeline' };
      if (currentPipelineParam === 'GD_NON_MOCKUP') return { sectionGroup: 'Operations', pageTitle: 'GD E-Commerce Pipeline' };
      return { sectionGroup: 'Operations', pageTitle: 'GD Mockup Pipeline' };
    }
    if (pathname === '/dashboard/motion') {
      return { sectionGroup: 'Operations', pageTitle: 'Motion Pipeline' };
    }
    for (const sec of filteredSections) {
      const matched = sec.items.find(n => pathname === n.href || (n.href !== '/dashboard' && pathname.startsWith(n.href)));
      if (matched) {
        const groupLabel = sec.key === 'OPERATIONS' ? 'Operations' : sec.key === 'MANAGEMENT' ? 'Management' : 'Administration';
        return { sectionGroup: groupLabel, pageTitle: matched.label };
      }
    }
    return { sectionGroup: 'Operations', pageTitle: 'Dashboard' };
  })();

  return (
    <div style={{ background: 'var(--bg-canvas)' }}>
      {/* Desktop Sidebar */}
      <aside className={`sidebar hidden lg:flex flex-col ${isCollapsed ? 'collapsed' : ''}`}>
        {renderSidebarContent(isCollapsed)}
      </aside>

      {/* Mobile Sidebar Overlay */}
      {showMobileSidebar && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-black/45 backdrop-blur-xs" onClick={() => setShowMobileSidebar(false)} />
          <aside className="absolute left-0 top-0 bottom-0 w-[240px] flex flex-col" style={{ background: 'var(--bg-surface)', borderRight: '1px solid var(--border-default)' }}>
            <button onClick={() => setShowMobileSidebar(false)} className="absolute top-3.5 right-3 btn-ghost p-1 z-10">
              <X className="w-4 h-4" />
            </button>
            {renderSidebarContent(false)}
          </aside>
        </div>
      )}

      {/* Topbar (56px) */}
      <header className={`topbar ${isCollapsed ? 'sidebar-collapsed' : ''}`}>
        <div className="flex items-center gap-3 min-w-0">
          {/* Mobile menu trigger */}
          <button
            type="button"
            onClick={() => setShowMobileSidebar(true)}
            className="lg:hidden btn-ghost p-1.5 rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            title="Buka Menu Navigasi"
          >
            <Menu className="w-4 h-4" />
          </button>

          {/* Breadcrumbs */}
          <div className="breadcrumbs">
            <span className="breadcrumb-root hidden sm:inline">CMOS</span>
            <span className="breadcrumb-sep hidden sm:inline">/</span>
            <span className="breadcrumb-root hidden md:inline">{sectionGroup}</span>
            <span className="breadcrumb-sep hidden md:inline">/</span>
            <span className="breadcrumb-current">{pageTitle}</span>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {/* Functional Command Quick Search */}
          <form onSubmit={handleQuickSearchSubmit} className="command-search-wrapper hidden md:flex">
            <Search
              className="w-3.5 h-3.5 pointer-events-none"
              style={{ position: 'absolute', left: '10px', color: 'var(--text-muted)' }}
            />
            <input
              ref={searchInputRef}
              type="text"
              value={quickSearchQuery}
              onChange={(e) => setQuickSearchQuery(e.target.value)}
              placeholder="Cari kode tugas, brand..."
              className="command-search-input"
              aria-label="Pencarian cepat tugas atau brand"
            />
            <span
              className="kbd-shortcut"
              style={{ position: 'absolute', right: '7px' }}
            >
              ⌘K
            </span>
          </form>

          {/* Dual Segmented Theme Toggle */}
          <ThemeToggle />

          {/* Notifications */}
          <div className="relative" ref={notifRef}>
            <button
              type="button"
              onClick={() => setShowNotif(!showNotif)}
              className="btn-secondary"
              style={{
                width: '32px',
                height: '32px',
                padding: 0,
                position: 'relative',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
              title="Notifikasi"
              aria-label="Notifikasi"
            >
              <Bell className="w-4 h-4 text-[var(--text-secondary)]" />
              {unreadCount > 0 && (
                <span
                  style={{
                    position: 'absolute',
                    top: '-4px',
                    right: '-4px',
                    minWidth: '16px',
                    height: '16px',
                    padding: '0 4px',
                    borderRadius: '999px',
                    background: 'var(--status-overdue-dot)',
                    color: '#fff',
                    fontSize: '9px',
                    fontWeight: 700,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    border: '2px solid var(--bg-surface)',
                  }}
                >
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </button>

            {showNotif && (
              <div className="absolute right-0 top-11 w-84 sm:w-96 max-h-[500px] flex flex-col rounded-xl animate-slide-up z-30 shadow-2xl overflow-hidden"
                style={{ background: 'var(--bg-card)', border: '1px solid var(--border-default)' }}>
                
                {/* Header */}
                <div className="p-3.5 px-4 flex flex-col gap-2.5" style={{ borderBottom: '1px solid var(--border-default)', background: 'var(--bg-surface)' }}>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <p className="font-bold text-xs text-[var(--text-primary)]">Notifikasi</p>
                      {unreadCount > 0 && (
                        <span className="badge badge-info" style={{ fontSize: '10px', padding: '1px 6px' }}>
                          {unreadCount} baru
                        </span>
                      )}
                    </div>
                    {unreadCount > 0 && (
                      <button 
                        onClick={handleMarkRead} 
                        className="text-xs font-semibold flex items-center gap-1 hover:underline transition-colors" 
                        style={{ color: 'var(--accent-focus)' }}
                      >
                        <CheckCheck className="w-3.5 h-3.5" />
                        Tandai semua dibaca
                      </button>
                    )}
                  </div>

                  {/* Filter Pills */}
                  <div className="flex items-center gap-1 overflow-x-auto pb-0.5 custom-scrollbar">
                    {[
                      { id: 'all', label: 'Semua' },
                      { id: 'messages', label: 'Pesan' },
                      { id: 'status', label: 'Status' },
                      { id: 'revisions', label: 'Revisi' },
                    ].map(tab => {
                      const isActive = notifCategory === tab.id;
                      return (
                        <button
                          key={tab.id}
                          onClick={() => setNotifCategory(tab.id as any)}
                          className={`text-[11px] font-medium px-2.5 py-1 rounded-md transition-all whitespace-nowrap ${
                            isActive 
                              ? 'bg-[var(--brand-primary)] text-[var(--text-on-brand)] shadow-xs' 
                              : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                          }`}
                        >
                          {tab.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Body / List */}
                <div className="overflow-y-auto flex-1 custom-scrollbar max-h-[380px]">
                  {(() => {
                    const filteredList = notifications.filter(n => {
                      if (notifCategory === 'all') return true;
                      if (notifCategory === 'messages') {
                        return n.notification_type === 'NEW_MESSAGE' || n.link?.includes('tab=chat');
                      }
                      if (notifCategory === 'status') {
                        return (
                          n.notification_type === 'REQUEST_STATUS_UPDATED' || 
                          n.notification_type === 'MOTION_STATUS_UPDATED' ||
                          n.notification_type === 'REQUEST_APPROVED' ||
                          n.notification_type === 'MOTION_APPROVED' ||
                          n.notification_type === 'REQUEST_ASSIGNED'
                        );
                      }
                      if (notifCategory === 'revisions') {
                        return (
                          n.notification_type === 'REQUEST_REVISION' || 
                          n.notification_type === 'MOTION_REVISION' ||
                          n.type === 'warning'
                        );
                      }
                      return true;
                    });

                    if (filteredList.length === 0) {
                      return (
                        <div className="p-8 text-center flex flex-col items-center justify-center gap-2">
                          <div className="w-10 h-10 rounded-full flex items-center justify-center bg-[var(--bg-subtle)] text-[var(--text-muted)]">
                            <Bell className="w-5 h-5 opacity-40" />
                          </div>
                          <p className="text-xs font-medium text-[var(--text-muted)]">
                            {notifCategory === 'all' ? 'Belum ada notifikasi baru' : 'Tidak ada notifikasi dalam kategori ini'}
                          </p>
                        </div>
                      );
                    }

                    return filteredList.slice(0, 25).map(n => {
                      const isUnread = !n.read && !n.is_read;
                      const isMessage = n.notification_type === 'NEW_MESSAGE' || n.link?.includes('tab=chat');
                      const isRevision = n.notification_type === 'REQUEST_REVISION' || n.notification_type === 'MOTION_REVISION' || n.type === 'warning';
                      const isApproval = n.notification_type === 'REQUEST_APPROVED' || n.notification_type === 'MOTION_APPROVED' || n.type === 'success';

                      return (
                        <div key={n.id} 
                          onClick={async () => {
                            await markNotificationAsRead(n.id);
                            const updated = await getNotifications(user.id);
                            setNotifications(updated);
                            setShowNotif(false);
                            if (n.link) {
                              router.push(n.link);
                            }
                          }}
                          className="p-3 px-4 flex gap-3 transition-colors cursor-pointer relative items-start hover:bg-[var(--bg-hover)]"
                          style={{ 
                            borderBottom: '1px solid var(--border-subtle)', 
                            background: !isUnread ? 'transparent' : 'var(--bg-subtle)'
                          }}
                        >
                          {/* Type Icon Badge */}
                          <div className="w-7 h-7 rounded-lg flex items-center justify-center flex-shrink-0 mt-0.5"
                            style={{
                              background: isRevision ? 'var(--sem-warning-bg)' :
                                         isApproval ? 'var(--sem-success-bg)' :
                                         isMessage ? 'var(--sem-info-bg)' : 'var(--bg-subtle)',
                              color: isRevision ? 'var(--sem-warning-text)' :
                                     isApproval ? 'var(--sem-success-text)' :
                                     isMessage ? 'var(--sem-info-text)' : 'var(--text-muted)'
                            }}
                          >
                            {isRevision ? <AlertTriangle className="w-3.5 h-3.5" /> :
                             isApproval ? <CheckCircle2 className="w-3.5 h-3.5" /> :
                             isMessage ? <MessageSquare className="w-3.5 h-3.5" /> :
                             <RefreshCw className="w-3.5 h-3.5" />}
                          </div>

                          <div className="flex-1 min-w-0">
                            <div className="flex items-center justify-between gap-1">
                              <p className={`text-xs ${!isUnread ? 'font-medium text-[var(--text-primary)]' : 'font-bold text-[var(--text-primary)]'}`}>
                                {n.title}
                              </p>
                              {isUnread && (
                                <span className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ background: 'var(--accent-focus)' }} />
                              )}
                            </div>
                            <p className="text-xs mt-0.5 line-clamp-2" style={{ color: 'var(--text-secondary)', lineHeight: '1.4' }}>
                              {n.message}
                            </p>
                            <div className="flex items-center gap-2 mt-1.5">
                              {n.sender_name && (
                                <span className="text-[10px] font-semibold" style={{ color: 'var(--accent-focus)' }}>
                                  {n.sender_name}
                                </span>
                              )}
                              <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                                {formatRelativeTime(n.created_at)}
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    });
                  })()}
                </div>
              </div>
            )}
          </div>

          <div style={{ width: '1px', height: '20px', background: 'var(--border-default)' }} className="hidden sm:block" />

          {/* User Profile Pill & Logout in Topbar Right */}
          <div className="user-profile-pill">
            <div className="avatar-circle" title={`${user.full_name} (${ROLE_LABELS[user.role_name]})`}>
              {user.avatar_initials}
            </div>
            <div className="hidden sm:flex flex-col text-left leading-tight mr-1">
              <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-primary)' }}>
                {user.full_name}
              </span>
              <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>
                {ROLE_LABELS[user.role_name]}
              </span>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="btn-ghost"
              style={{ padding: '5px', borderRadius: '5px' }}
              title="Keluar (Logout)"
              aria-label="Keluar"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </header>

      {/* Close notification on outside click */}
      {showNotif && <div className="fixed inset-0 z-20" onClick={() => setShowNotif(false)} />}

      {/* Main Content */}
      <main className={`main-content ${isCollapsed ? 'sidebar-collapsed' : ''}`}>
        <div className="w-full">
          {children}
        </div>
      </main>
    </div>
  );
}

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense
      fallback={
        <div className="flex items-center justify-center h-screen" style={{ background: 'var(--bg-primary)' }}>
          <div className="w-8 h-8 border-2 rounded-full animate-spin" style={{ borderColor: 'var(--border-primary)', borderTopColor: 'var(--accent-blue)' }} />
        </div>
      }
    >
      <DashboardLayoutContent>{children}</DashboardLayoutContent>
    </Suspense>
  );
}

