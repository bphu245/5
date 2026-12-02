import { Award, Bell, CalendarDays, CheckCheck, ClipboardList, MessageSquare } from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from '../i18n/index.tsx';
import { apiFetch, getAuthToken } from '../lib/api.ts';
import { withBasePath } from '../lib/basePath.ts';
import {
  formatNotificationDisplay,
  NOTIFICATIONS_REFRESH_EVENT,
  NOTIFICATIONS_UPDATED_EVENT,
  resolveNotificationTargetLink,
} from '../lib/notifications.ts';
import type { AppNotification, NotificationsResponse } from '../types.ts';

interface NotificationBellProps {
  userId: number;
  onNavigateLink: (link: string) => void;
}

function getNotificationIcon(type: string): React.ReactNode {
  if (type === 'exam_assigned') {
    return <ClipboardList className="w-4 h-4 text-[#2563EB] dark:text-blue-400" strokeWidth={1.85} />;
  }
  if (type === 'exam_schedule') {
    return <CalendarDays className="w-4 h-4 text-amber-600 dark:text-amber-400" strokeWidth={1.85} />;
  }
  if (type === 'exam_graded' || type === 'assignment_graded') {
    return <Award className="w-4 h-4 text-emerald-600 dark:text-emerald-400" strokeWidth={1.85} />;
  }
  if (type === 'support_ticket' || type === 'support_message' || type === 'support_reply') {
    return <MessageSquare className="w-4 h-4 text-indigo-600 dark:text-indigo-400" strokeWidth={1.85} />;
  }
  return <Bell className="w-4 h-4 text-[#4B5563] dark:text-slate-300" strokeWidth={1.85} />;
}

function getNotificationIconBg(type: string, isRead: boolean): string {
  if (isRead) {
    return 'bg-slate-100 dark:bg-slate-800';
  }
  if (type === 'exam_assigned') return 'bg-blue-50 dark:bg-blue-950/70';
  if (type === 'exam_schedule') return 'bg-amber-50 dark:bg-amber-950/60';
  if (type === 'exam_graded' || type === 'assignment_graded') return 'bg-emerald-50 dark:bg-emerald-950/60';
  if (type === 'support_ticket' || type === 'support_message' || type === 'support_reply') {
    return 'bg-indigo-50 dark:bg-indigo-950/60';
  }
  return 'bg-slate-100 dark:bg-slate-800';
}

export const NotificationBell: React.FC<NotificationBellProps> = ({ userId, onNavigateLink }) => {
  const { t, formatDateTime } = useTranslation();
  const [open, setOpen] = useState(false);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [markingAll, setMarkingAll] = useState(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const lastSignatureRef = useRef<string>('');

  const emitUpdated = () => {
    window.dispatchEvent(new CustomEvent(NOTIFICATIONS_UPDATED_EVENT));
  };

  const fetchNotifications = useCallback(async (silent = true) => {
    if (!silent) setLoading(true);
    try {
      const res = await apiFetch<NotificationsResponse>('/api/notifications');
      const items = Array.isArray(res.notifications) ? res.notifications.slice(0, 20) : [];
      const nextUnread = Number(res.unreadCount || 0);
      const nextSig = `${nextUnread}|${items.map((i) => `${i.id}:${i.is_read}:${i.title}:${i.body}`).join(',')}`;
      const changed = lastSignatureRef.current !== '' && lastSignatureRef.current !== nextSig;
      lastSignatureRef.current = nextSig;
      setNotifications(items);
      setUnreadCount(nextUnread);
      if (changed) {
        emitUpdated();
      }
    } catch {
      // Non-critical polling error
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    lastSignatureRef.current = '';
    setNotifications([]);
    setUnreadCount(0);
    setOpen(false);
    fetchNotifications(false);

    const poll = () => {
      if (document.visibilityState === 'hidden') return;
      fetchNotifications(true);
    };

    const handleRefreshEvent = () => {
      fetchNotifications(true);
    };

    let disposed = false;
    let reconnectTimer: number | null = null;
    let activeController: AbortController | null = null;
    let attempt = 0;

    const connectStream = async () => {
      if (disposed) return;
      const token = getAuthToken();
      if (!token) return;

      activeController = new AbortController();
      try {
        const res = await fetch(withBasePath('/api/notifications/stream'), {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'text/event-stream',
          },
          credentials: 'same-origin',
          cache: 'no-store',
          signal: activeController.signal,
        });
        if (!res.ok || !res.body) {
          if (res.status === 401 || res.status === 403) return;
          throw new Error(`SSE ${res.status}`);
        }

        attempt = 0;
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!disposed) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split(/\r?\n\r?\n/);
          buffer = frames.pop() ?? '';
          for (const frame of frames) {
            if (!frame || frame.startsWith(':')) continue;
            const lines = frame.split(/\r?\n/);
            let eventName = 'message';
            const dataLines: string[] = [];
            for (const line of lines) {
              if (line.startsWith('event:')) {
                eventName = line.slice(6).trim();
              } else if (line.startsWith('data:')) {
                dataLines.push(line.slice(5).trim());
              }
            }
            if (eventName === 'notifications' && dataLines.length > 0) {
              try {
                const payload = JSON.parse(dataLines.join('\n')) as { type?: string };
                if (payload?.type === 'refresh') {
                  fetchNotifications(true);
                }
              } catch {
                fetchNotifications(true);
              }
            }
          }
        }
      } catch {
        // Fallback polling continues; reconnect below unless disposed/aborted
      }

      if (!disposed) {
        attempt += 1;
        const delayMs = Math.min(5_000, 1_200 * attempt);
        reconnectTimer = window.setTimeout(() => {
          void connectStream();
        }, delayMs);
      }
    };

    void connectStream();

    const timer = window.setInterval(poll, 5_000);
    window.addEventListener('focus', poll);
    document.addEventListener('visibilitychange', poll);
    window.addEventListener(NOTIFICATIONS_REFRESH_EVENT, handleRefreshEvent);
    return () => {
      disposed = true;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      activeController?.abort();
      window.clearInterval(timer);
      window.removeEventListener('focus', poll);
      document.removeEventListener('visibilitychange', poll);
      window.removeEventListener(NOTIFICATIONS_REFRESH_EVENT, handleRefreshEvent);
    };
  }, [userId, fetchNotifications]);

  useEffect(() => {
    if (!open) return;
    fetchNotifications(true);

    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const handleFocusIn = (event: FocusEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('focusin', handleFocusIn);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('focusin', handleFocusIn);
    };
  }, [open, fetchNotifications]);

  const formatTimeLabel = (iso: string): string => {
    if (!iso) return '';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return iso;
    const exact = formatDateTime(iso);
    const diffMs = Date.now() - date.getTime();
    if (diffMs < 60_000) return `${t('notifications.justNow')} · ${exact}`;
    const diffMin = Math.floor(diffMs / 60_000);
    if (diffMin < 60) return `${t('notifications.minutesAgo', { count: diffMin })} · ${exact}`;
    const diffHours = Math.floor(diffMin / 60);
    if (diffHours < 24) return `${t('notifications.hoursAgo', { count: diffHours })} · ${exact}`;
    const diffDays = Math.floor(diffHours / 24);
    if (diffDays < 7) return `${t('notifications.daysAgo', { count: diffDays })} · ${exact}`;
    return exact;
  };

  const handleMarkAllRead = async () => {
    if (markingAll || unreadCount === 0) return;
    setMarkingAll(true);
    try {
      await apiFetch<{ ok: boolean; unreadCount: number }>('/api/notifications/read-all', {
        method: 'POST',
      });
      setNotifications((prev) => {
        const next = prev.map((item) => ({ ...item, is_read: 1 }));
        lastSignatureRef.current = `0|${next.map((i) => `${i.id}:${i.is_read}:${i.title}:${i.body}`).join(',')}`;
        return next;
      });
      setUnreadCount(0);
      emitUpdated();
    } catch {
      // Ignore transient failures
    } finally {
      setMarkingAll(false);
    }
  };

  const handleNotificationClick = async (item: AppNotification) => {
    setOpen(false);
    if (item.is_read === 0) {
      setNotifications((prev) => {
        const next = prev.map((n) => (n.id === item.id ? { ...n, is_read: 1 } : n));
        const optimisticUnread = Math.max(0, unreadCount - 1);
        lastSignatureRef.current = `${optimisticUnread}|${next.map((i) => `${i.id}:${i.is_read}:${i.title}:${i.body}`).join(',')}`;
        return next;
      });
      setUnreadCount((prev) => Math.max(0, prev - 1));
      emitUpdated();
      apiFetch<{ ok: boolean; unreadCount: number }>(`/api/notifications/${item.id}/read`, {
        method: 'POST',
      })
        .then((res) => {
          if (typeof res?.unreadCount === 'number') {
            setUnreadCount(res.unreadCount);
          }
          emitUpdated();
        })
        .catch(() => {});
    }
    const targetLink = resolveNotificationTargetLink(item);
    if (targetLink) {
      onNavigateLink(targetLink);
    }
  };

  return (
    <div className="relative" ref={containerRef}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={
          unreadCount > 0
            ? t('notifications.unreadBadgeAria', { count: unreadCount })
            : t('notifications.ariaLabel')
        }
        title={t('notifications.title')}
        className={`relative w-8 h-8 rounded-full border flex items-center justify-center transition-colors duration-150 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] ${
          open
            ? 'border-[#2563EB]/40 bg-[#EFF6FF] dark:bg-blue-950/70 text-[#2563EB] dark:text-blue-400'
            : 'border-slate-200/80 dark:border-slate-700 bg-[#F8FAFC] dark:bg-slate-800 hover:bg-[#EFF6FF] dark:hover:bg-slate-700 hover:border-[#2563EB]/30 text-[#4B5563] dark:text-slate-200 hover:text-[#1E3A5F] dark:hover:text-white'
        }`}
      >
        <Bell className="w-4 h-4" strokeWidth={1.75} />
        {unreadCount > 0 && (
          <span
            data-testid="notification-unread-badge"
            className="absolute -top-1 -right-1 min-w-[17px] h-[17px] px-1 inline-flex items-center justify-center rounded-full bg-rose-600 text-white text-[10px] font-mono font-bold leading-none ring-2 ring-white dark:ring-slate-900"
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={t('notifications.title')}
          className="absolute right-0 mt-2 w-[340px] sm:w-[390px] max-w-[calc(100vw-1.5rem)] bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xl z-50 overflow-hidden animate-fade-up"
        >
          <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <h3 className="text-sm font-bold text-[#1E3A5F] dark:text-white truncate">
                {t('notifications.title')}
              </h3>
              {unreadCount > 0 && (
                <span className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 text-[11px] font-mono font-bold tabular-nums rounded-full bg-rose-600 text-white">
                  {unreadCount > 99 ? '99+' : unreadCount}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={handleMarkAllRead}
              disabled={markingAll || unreadCount === 0}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#2563EB] dark:text-blue-400 hover:text-[#1D4ED8] dark:hover:text-blue-300 disabled:opacity-45 disabled:pointer-events-none transition-colors shrink-0"
            >
              <CheckCheck className="w-3.5 h-3.5" strokeWidth={2} />
              <span>{markingAll ? t('notifications.markingAllRead') : t('notifications.markAllRead')}</span>
            </button>
          </div>

          <div className="max-h-[min(420px,calc(100dvh-8rem))] overflow-y-auto sidebar-scroll divide-y divide-slate-100 dark:divide-slate-800">
            {loading && notifications.length === 0 ? (
              <div className="py-10 px-4 text-center text-xs text-[#4B5563] dark:text-slate-400">
                {t('notifications.loading')}
              </div>
            ) : notifications.length === 0 ? (
              <div className="py-10 px-6 flex flex-col items-center justify-center text-center gap-2">
                <div className="w-10 h-10 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-400 dark:text-slate-500">
                  <Bell className="w-5 h-5" strokeWidth={1.75} />
                </div>
                <p className="text-sm font-medium text-[#4B5563] dark:text-slate-400">
                  {t('notifications.empty')}
                </p>
              </div>
            ) : (
              notifications.map((item) => {
                const isRead = item.is_read === 1;
                const display = formatNotificationDisplay(item, t, formatDateTime);
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-unread={isRead ? 'false' : 'true'}
                    onClick={() => handleNotificationClick(item)}
                    className={`w-full px-4 py-3 text-left flex items-start gap-3 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#2563EB]/40 ${
                      isRead
                        ? 'bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                        : 'bg-[#EFF6FF]/75 dark:bg-blue-950/40 border-l-2 border-l-[#2563EB] hover:bg-[#EFF6FF] dark:hover:bg-blue-950/60'
                    }`}
                  >
                    <div
                      className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${getNotificationIconBg(
                        item.type,
                        isRead
                      )}`}
                    >
                      {getNotificationIcon(item.type)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <p
                          className={`text-[13px] leading-snug line-clamp-2 ${
                            isRead
                              ? 'font-medium text-[#374151] dark:text-slate-300'
                              : 'font-bold text-[#1E3A5F] dark:text-white'
                          }`}
                        >
                          {display.title}
                        </p>
                        {!isRead && (
                          <span
                            aria-hidden="true"
                            className="w-2 h-2 rounded-full bg-[#2563EB] shrink-0 mt-1.5"
                          />
                        )}
                      </div>
                      {display.body && (
                        <p className="mt-0.5 text-xs text-[#4B5563] dark:text-slate-300 line-clamp-2 leading-relaxed">
                          {display.body}
                        </p>
                      )}
                      <p className="mt-1 text-[11px] font-medium font-mono text-slate-400 dark:text-slate-500">
                        {formatTimeLabel(item.created_at)}
                      </p>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
