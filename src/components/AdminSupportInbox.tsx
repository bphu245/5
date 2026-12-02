import {
  ArrowLeft,
  BookmarkPlus,
  CheckCircle2,
  Clock,
  Inbox,
  Lock,
  Mail,
  MessageSquare,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from '../i18n/index.tsx';
import { apiFetch } from '../lib/api.ts';
import type {
  AdminSupportStats,
  SupportCannedReply,
  SupportMessage,
  SupportTicket,
  SupportTicketPriority,
  SupportTicketStatus,
  UserRole,
} from '../types.ts';
import { ConfirmDeleteDialog } from './ConfirmDeleteDialog.tsx';
import { UserAvatar } from './UserAvatar.tsx';

interface AdminSupportInboxProps {
  onUnreadCountChange?: (count: number) => void;
  initialTicketId?: number | null;
  onConsumeInitialTicketId?: () => void;
}

type StatusFilter = 'all' | 'unread' | 'open' | 'answered' | 'closed';
type RoleFilter = 'all' | 'teacher' | 'student';
type SortOption = 'newest' | 'unread_first' | 'priority_high';

function statusBadgeStyle(status: SupportTicketStatus): string {
  if (status === 'answered') {
    return 'bg-[#DCFCE7] text-[#15803D] border-emerald-200';
  }
  if (status === 'closed') {
    return 'bg-slate-100 text-[#4B5563] border-slate-200';
  }
  return 'bg-[#FFF7ED] text-[#9A3412] border-amber-200';
}

function priorityBadgeStyle(priority: SupportTicketPriority): string {
  if (priority === 'high') {
    return 'bg-rose-50 text-rose-700 border-rose-200';
  }
  if (priority === 'low') {
    return 'bg-slate-100 text-[#4B5563] border-slate-200';
  }
  return 'bg-[#EFF6FF] text-[#2563EB] border-blue-200';
}

export const AdminSupportInbox: React.FC<AdminSupportInboxProps> = ({
  onUnreadCountChange,
  initialTicketId,
  onConsumeInitialTicketId,
}) => {
  const { t, formatDateTime, formatNumber, translateError } = useTranslation();

  // List & filters state
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [stats, setStats] = useState<AdminSupportStats>({ total: 0, unread: 0, open: 0, closedToday: 0 });
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('all');
  const [sortBy, setSortBy] = useState<SortOption>('newest');
  const [loadingList, setLoadingList] = useState(true);
  const [listError, setListError] = useState('');

  // Selected ticket & messages state
  const [selectedTicketId, setSelectedTicketId] = useState<number | null>(null);
  const [selectedTicket, setSelectedTicket] = useState<SupportTicket | null>(null);
  const [messages, setMessages] = useState<SupportMessage[]>([]);
  const [loadingThread, setLoadingThread] = useState(false);
  const [threadError, setThreadError] = useState('');
  const [notice, setNotice] = useState('');

  // Reply & ticket actions state
  const [replyText, setReplyText] = useState('');
  const [sendingReply, setSendingReply] = useState(false);
  const [updatingMeta, setUpdatingMeta] = useState(false);
  const [deleteTicketTarget, setDeleteTicketTarget] = useState<SupportTicket | null>(null);
  const [deleteCannedTarget, setDeleteCannedTarget] = useState<SupportCannedReply | null>(null);

  // Canned replies state
  const [cannedReplies, setCannedReplies] = useState<SupportCannedReply[]>([]);
  const [manageCannedOpen, setManageCannedOpen] = useState(false);
  const [newCannedTitle, setNewCannedTitle] = useState('');
  const [newCannedContent, setNewCannedContent] = useState('');
  const [savingCanned, setSavingCanned] = useState(false);

  const replyTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchQuery.trim());
    }, 220);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  const loadTickets = useCallback(
    async (silent = false) => {
      if (!silent) setLoadingList(true);
      setListError('');
      try {
        const params = new URLSearchParams();
        if (debouncedQuery) params.set('q', debouncedQuery);
        if (statusFilter !== 'all') params.set('status', statusFilter);
        if (roleFilter !== 'all') params.set('role', roleFilter);
        if (sortBy !== 'newest') params.set('sort', sortBy);
        const queryString = params.toString();
        const res = await apiFetch<{ tickets: SupportTicket[]; stats: AdminSupportStats }>(
          `/api/admin/support/tickets${queryString ? `?${queryString}` : ''}`
        );
        setTickets(res.tickets || []);
        if (res.stats) {
          setStats(res.stats);
          onUnreadCountChange?.(res.stats.unread || 0);
        }
      } catch (err) {
        if (!silent) setListError(translateError(err));
      } finally {
        if (!silent) setLoadingList(false);
      }
    },
    [debouncedQuery, statusFilter, roleFilter, sortBy, onUnreadCountChange, translateError]
  );

  const loadCannedReplies = useCallback(async () => {
    try {
      const res = await apiFetch<{ replies: SupportCannedReply[] }>('/api/admin/support/canned-replies');
      setCannedReplies(res.replies || []);
    } catch {
      // Non-critical
    }
  }, []);

  const loadTicketDetail = useCallback(
    async (ticketId: number, silent = false) => {
      if (!silent) setLoadingThread(true);
      setThreadError('');
      try {
        const res = await apiFetch<{
          ticket: SupportTicket;
          messages: SupportMessage[];
          unreadCount: number;
        }>(`/api/admin/support/tickets/${ticketId}`);
        setSelectedTicket(res.ticket);
        setMessages(res.messages || []);
        setTickets((prev) =>
          prev.map((item) =>
            item.id === ticketId ? { ...item, ...res.ticket, unread_for_admin: 0 } : item
          )
        );
        setStats((prev) => ({ ...prev, unread: res.unreadCount ?? prev.unread }));
        onUnreadCountChange?.(res.unreadCount ?? 0);
      } catch (err) {
        if (!silent) setThreadError(translateError(err));
      } finally {
        if (!silent) setLoadingThread(false);
      }
    },
    [onUnreadCountChange, translateError]
  );

  useEffect(() => {
    loadTickets(false);
  }, [loadTickets]);

  useEffect(() => {
    loadCannedReplies();
  }, [loadCannedReplies]);

  useEffect(() => {
    if (initialTicketId && Number.isInteger(initialTicketId) && initialTicketId > 0) {
      setSelectedTicketId(initialTicketId);
      setDeleteTicketTarget(null);
      setThreadError('');
      loadTicketDetail(initialTicketId, false);
      onConsumeInitialTicketId?.();
    }
  }, [initialTicketId, loadTicketDetail, onConsumeInitialTicketId]);

  // Polling every 18s while inbox is active
  useEffect(() => {
    const refreshAll = () => {
      if (document.visibilityState === 'hidden') return;
      loadTickets(true);
      if (selectedTicketId !== null) {
        loadTicketDetail(selectedTicketId, true);
      }
    };
    const timer = window.setInterval(refreshAll, 18000);
    window.addEventListener('focus', refreshAll);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshAll);
    };
  }, [loadTickets, loadTicketDetail, selectedTicketId]);

  useEffect(() => {
    if (selectedTicketId !== null && messages.length > 0) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [selectedTicketId, messages.length]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 3000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const handleSelectTicket = (ticketId: number) => {
    setSelectedTicketId(ticketId);
    setDeleteTicketTarget(null);
    setThreadError('');
    loadTicketDetail(ticketId, false);
  };

  const handleSendReply = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!selectedTicket || sendingReply) return;
    const trimmed = replyText.trim();
    if (!trimmed) return;

    setSendingReply(true);
    setThreadError('');
    try {
      const res = await apiFetch<{ ok: boolean; ticket: SupportTicket; message: SupportMessage }>(
        `/api/admin/support/tickets/${selectedTicket.id}/messages`,
        {
          method: 'POST',
          body: JSON.stringify({ content: trimmed }),
        }
      );
      setReplyText('');
      setSelectedTicket(res.ticket);
      setMessages((prev) => [...prev, res.message]);
      setNotice(t('adminSupport.notices.replied'));
      await loadTickets(true);
    } catch (err) {
      setThreadError(translateError(err));
    } finally {
      setSendingReply(false);
    }
  };

  const handleUpdateTicketMeta = async (updates: {
    status?: SupportTicketStatus;
    priority?: SupportTicketPriority;
  }) => {
    if (!selectedTicket || updatingMeta) return;
    setUpdatingMeta(true);
    setThreadError('');
    try {
      const res = await apiFetch<{ ok: boolean; ticket: SupportTicket }>(
        `/api/admin/support/tickets/${selectedTicket.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify(updates),
        }
      );
      setSelectedTicket(res.ticket);
      setNotice(t('adminSupport.notices.updated'));
      await loadTickets(true);
    } catch (err) {
      setThreadError(translateError(err));
    } finally {
      setUpdatingMeta(false);
    }
  };

  const handleDeleteTicket = async (ticketId: number) => {
    setThreadError('');
    try {
      await apiFetch(`/api/admin/support/tickets/${ticketId}`, { method: 'DELETE' });
      setDeleteTicketTarget(null);
      if (selectedTicketId === ticketId) {
        setSelectedTicketId(null);
        setSelectedTicket(null);
        setMessages([]);
      }
      setNotice(t('adminSupport.notices.deleted'));
      await loadTickets(false);
    } catch (err) {
      const msg = translateError(err);
      setThreadError(msg);
      throw new Error(msg);
    }
  };

  const handleInsertCannedReply = (content: string) => {
    setReplyText((prev) => {
      const trimmed = prev.trim();
      return trimmed ? `${prev.trimEnd()}\n${content}` : content;
    });
    window.setTimeout(() => {
      replyTextareaRef.current?.focus();
    }, 10);
  };

  const handleCreateCannedReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingCanned) return;
    const title = newCannedTitle.trim();
    const content = newCannedContent.trim();
    if (!title || !content) return;

    setSavingCanned(true);
    setThreadError('');
    try {
      const res = await apiFetch<{ ok: boolean; reply: SupportCannedReply }>('/api/admin/support/canned-replies', {
        method: 'POST',
        body: JSON.stringify({ title, content }),
      });
      setCannedReplies((prev) => [...prev, res.reply]);
      setNewCannedTitle('');
      setNewCannedContent('');
      setNotice(t('adminSupport.notices.cannedAdded'));
    } catch (err) {
      setThreadError(translateError(err));
    } finally {
      setSavingCanned(false);
    }
  };

  const handleDeleteCannedReply = async (id: number) => {
    try {
      await apiFetch(`/api/admin/support/canned-replies/${id}`, { method: 'DELETE' });
      setCannedReplies((prev) => prev.filter((item) => item.id !== id));
      setDeleteCannedTarget(null);
      setNotice(t('adminSupport.notices.cannedDeleted'));
    } catch (err) {
      const msg = translateError(err);
      setThreadError(msg);
      throw new Error(msg);
    }
  };

  const roleLabel = (role?: UserRole) =>
    role ? t(`common.roles.${role}`, { defaultValue: role }) : t('common.roles.student');

  const statusFilters: Array<{ id: StatusFilter; label: string }> = [
    { id: 'all', label: t('adminSupport.filters.all') },
    { id: 'unread', label: t('adminSupport.filters.unread') },
    { id: 'open', label: t('adminSupport.filters.open') },
    { id: 'answered', label: t('adminSupport.filters.answered') },
    { id: 'closed', label: t('adminSupport.filters.closed') },
  ];

  const hasActiveFilter = Boolean(debouncedQuery || statusFilter !== 'all' || roleFilter !== 'all');

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-[#1E3A5F]">
            {t('adminSupport.title')}
          </h1>
          <p className="text-xs sm:text-sm text-[#4B5563] mt-0.5">{t('adminSupport.subtitle')}</p>
        </div>

        <button
          type="button"
          onClick={() => {
            loadTickets(false);
            if (selectedTicketId !== null) loadTicketDetail(selectedTicketId, false);
          }}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs sm:text-sm font-semibold bg-white border border-slate-200/90 hover:bg-[#EFF6FF] hover:border-[#2563EB]/30 text-[#1E3A5F] rounded-xl transition-colors whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`w-4 h-4 ${loadingList || loadingThread ? 'animate-spin text-[#2563EB]' : ''}`} />
          <span>{t('adminSupport.refresh')}</span>
        </button>
      </div>

      {/* Summary KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200/80 rounded-2xl p-4">
          <p className="text-xs font-semibold text-[#4B5563]">{t('adminSupport.stats.total')}</p>
          <p className="text-2xl font-display font-bold text-[#1E3A5F] tabular-nums mt-1">
            {formatNumber(stats.total)}
          </p>
        </div>
        <div className="bg-white border border-slate-200/80 rounded-2xl p-4">
          <p className="text-xs font-semibold text-[#4B5563]">{t('adminSupport.stats.unread')}</p>
          <p className="text-2xl font-display font-bold text-[#2563EB] tabular-nums mt-1">
            {formatNumber(stats.unread)}
          </p>
        </div>
        <div className="bg-white border border-slate-200/80 rounded-2xl p-4">
          <p className="text-xs font-semibold text-[#4B5563]">{t('adminSupport.stats.open')}</p>
          <p className="text-2xl font-display font-bold text-[#9A3412] tabular-nums mt-1">
            {formatNumber(stats.open)}
          </p>
        </div>
        <div className="bg-white border border-slate-200/80 rounded-2xl p-4">
          <p className="text-xs font-semibold text-[#4B5563]">{t('adminSupport.stats.closedToday')}</p>
          <p className="text-2xl font-display font-bold text-[#15803D] tabular-nums mt-1">
            {formatNumber(stats.closedToday)}
          </p>
        </div>
      </div>

      {notice && (
        <div
          role="status"
          className="px-4 py-2.5 text-xs sm:text-sm font-medium bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl flex items-center justify-between gap-2"
        >
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{notice}</span>
          </span>
          <button
            type="button"
            onClick={() => setNotice('')}
            className="p-0.5 text-emerald-700 hover:text-emerald-900 rounded"
            aria-label={t('common.close')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Two-Column Inbox Container */}
      <div className="bg-white border border-slate-200/80 rounded-2xl overflow-hidden grid grid-cols-1 lg:grid-cols-12 min-h-[560px] lg:h-[calc(100dvh-260px)] lg:max-h-[760px]">
        {/* Left Column: Ticket Queue & Filters */}
        <section
          aria-label={t('adminSupport.title')}
          className={`lg:col-span-5 xl:col-span-4 border-b lg:border-b-0 lg:border-r border-slate-200/80 flex flex-col min-h-0 ${
            selectedTicketId !== null ? 'hidden lg:flex' : 'flex'
          }`}
        >
          {/* Search & Filters */}
          <div className="p-3.5 border-b border-slate-200/80 space-y-2.5 shrink-0 bg-[#F8FAFC]/60">
            <div className="relative">
              <Search className="w-4 h-4 text-[#6B7280] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('adminSupport.searchPlaceholder')}
                className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm bg-white border border-slate-200 rounded-xl text-[#1F2937] focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/15"
              />
            </div>

            <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
              {statusFilters.map((f) => {
                const active = statusFilter === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setStatusFilter(f.id)}
                    className={`px-2.5 py-1 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 transition-colors ${
                      active
                        ? 'bg-[#2563EB] text-white'
                        : 'bg-white border border-slate-200/80 text-[#4B5563] hover:text-[#1E3A5F] hover:bg-slate-50'
                    }`}
                  >
                    {f.label}
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <select
                aria-label={t('adminSupport.filters.allRoles')}
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value as RoleFilter)}
                className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-xl text-[#374151] focus:outline-none focus:border-[#2563EB]"
              >
                <option value="all">{t('adminSupport.filters.allRoles')}</option>
                <option value="teacher">{t('adminSupport.filters.teacher')}</option>
                <option value="student">{t('adminSupport.filters.student')}</option>
              </select>

              <select
                aria-label={t('adminSupport.sort.label')}
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortOption)}
                className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-xl text-[#374151] focus:outline-none focus:border-[#2563EB]"
              >
                <option value="newest">{t('adminSupport.sort.newest')}</option>
                <option value="unread_first">{t('adminSupport.sort.unreadFirst')}</option>
                <option value="priority_high">{t('adminSupport.sort.priorityHigh')}</option>
              </select>
            </div>
          </div>

          {/* Ticket List */}
          <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-200/70">
            {listError && (
              <div className="m-3 px-3 py-2.5 text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl">
                {listError}
              </div>
            )}

            {loadingList ? (
              <div className="p-3 space-y-2.5">
                {[1, 2, 3, 4, 5].map((n) => (
                  <div key={n} className="p-3 rounded-xl border border-slate-200/60 space-y-2 animate-pulse">
                    <div className="flex items-center gap-2.5">
                      <div className="w-8 h-8 rounded-full bg-slate-200 shrink-0" />
                      <div className="flex-1 space-y-1.5">
                        <div className="h-3.5 w-2/5 bg-slate-200 rounded" />
                        <div className="h-3 w-3/4 bg-slate-100 rounded" />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : tickets.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center p-8">
                <span className="w-12 h-12 rounded-2xl bg-[#EFF6FF] text-[#2563EB] flex items-center justify-center mb-3">
                  <Inbox className="w-6 h-6" />
                </span>
                <p className="text-sm font-bold text-[#1E3A5F]">{t('adminSupport.emptyTitle')}</p>
                <p className="text-xs text-[#4B5563] mt-1 max-w-[260px]">
                  {hasActiveFilter ? t('adminSupport.emptyFilteredDesc') : t('adminSupport.emptyDesc')}
                </p>
              </div>
            ) : (
              tickets.map((ticket) => {
                const isSelected = selectedTicketId === ticket.id;
                const isUnread = ticket.unread_for_admin === 1;
                return (
                  <button
                    key={ticket.id}
                    type="button"
                    onClick={() => handleSelectTicket(ticket.id)}
                    className={`w-full text-left px-3.5 py-3 flex items-start gap-3 transition-colors ${
                      isSelected
                        ? 'bg-[#EFF6FF]'
                        : isUnread
                          ? 'bg-[#EFF6FF]/40 hover:bg-[#F8FAFC]'
                          : 'bg-white hover:bg-[#F8FAFC]'
                    }`}
                  >
                    <UserAvatar
                      fullName={ticket.user_full_name || 'User'}
                      username={ticket.user_username || 'user'}
                      avatarUrl={ticket.user_avatar_url}
                      className="w-9 h-9 mt-0.5 shrink-0"
                      textClassName="text-xs"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0 flex items-center gap-1.5">
                          {isUnread && (
                            <span
                              aria-label={t('adminSupport.unreadDotAria')}
                              className="w-2 h-2 rounded-full bg-[#16A34A] shrink-0"
                            />
                          )}
                          <span className={`text-xs sm:text-sm truncate ${isUnread ? 'font-bold text-[#1E3A5F]' : 'font-semibold text-[#1E3A5F]'}`}>
                            {ticket.user_full_name}
                          </span>
                        </div>
                        <span className="text-[11px] font-mono tabular-nums text-[#6B7280] shrink-0">
                          {formatDateTime(ticket.last_message_at, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 text-[11px] text-[#6B7280] mt-0.5">
                        <span className="font-semibold text-[#2563EB]">{roleLabel(ticket.user_role)}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">#{ticket.id}</span>
                        {ticket.priority === 'high' && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-semibold text-rose-600">{t('support.priorities.high')}</span>
                          </>
                        )}
                      </div>

                      <p className={`text-xs truncate mt-1 ${isUnread ? 'font-bold text-[#1F2937]' : 'font-semibold text-[#374151]'}`}>
                        {ticket.subject}
                      </p>
                      {ticket.last_message_preview && (
                        <p className="text-xs text-[#6B7280] truncate mt-0.5">{ticket.last_message_preview}</p>
                      )}

                      <div className="flex items-center justify-between gap-2 mt-1.5">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded-md border ${statusBadgeStyle(
                            ticket.status
                          )}`}
                        >
                          {ticket.status === 'closed' ? (
                            <Lock className="w-2.5 h-2.5" />
                          ) : ticket.status === 'answered' ? (
                            <CheckCircle2 className="w-2.5 h-2.5" />
                          ) : (
                            <Clock className="w-2.5 h-2.5" />
                          )}
                          <span>{t(`support.statuses.${ticket.status}`)}</span>
                        </span>
                        {typeof ticket.message_count === 'number' && (
                          <span className="text-[11px] text-[#6B7280] font-mono tabular-nums inline-flex items-center gap-1">
                            <MessageSquare className="w-3 h-3" />
                            <span>{ticket.message_count}</span>
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </section>

        {/* Right Column: Ticket Detail & Conversation */}
        <section
          className={`lg:col-span-7 xl:col-span-8 flex flex-col min-h-0 ${
            selectedTicketId === null ? 'hidden lg:flex' : 'flex'
          }`}
        >
          {selectedTicketId === null ? (
            <div className="h-full flex flex-col items-center justify-center text-center p-8">
              <span className="w-14 h-14 rounded-2xl bg-[#EFF6FF] text-[#2563EB] flex items-center justify-center mb-3">
                <MessageSquare className="w-7 h-7" />
              </span>
              <p className="text-base font-bold text-[#1E3A5F]">{t('adminSupport.selectPromptTitle')}</p>
              <p className="text-xs sm:text-sm text-[#4B5563] mt-1 max-w-sm">
                {t('adminSupport.selectPromptDesc')}
              </p>
            </div>
          ) : loadingThread && !selectedTicket ? (
            <div className="p-5 space-y-4 animate-pulse">
              <div className="h-14 bg-slate-100 rounded-xl" />
              <div className="h-24 w-3/4 bg-slate-100 rounded-xl" />
              <div className="h-20 w-2/3 ml-auto bg-slate-100 rounded-xl" />
            </div>
          ) : selectedTicket ? (
            <>
              {/* Detail Header */}
              <div className="p-4 border-b border-slate-200/80 space-y-3 shrink-0 bg-[#F8FAFC]/50">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedTicketId(null);
                        setSelectedTicket(null);
                        setMessages([]);
                        setDeleteTicketTarget(null);
                      }}
                      className="lg:hidden mt-0.5 p-1.5 rounded-lg border border-slate-200 bg-white text-[#1E3A5F] hover:bg-slate-50 shrink-0"
                      aria-label={t('adminSupport.backToList')}
                      title={t('adminSupport.backToList')}
                    >
                      <ArrowLeft className="w-4 h-4" />
                    </button>

                    <UserAvatar
                      fullName={selectedTicket.user_full_name || 'User'}
                      username={selectedTicket.user_username || 'user'}
                      avatarUrl={selectedTicket.user_avatar_url}
                      className="w-10 h-10 shrink-0"
                      textClassName="text-xs"
                    />

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-mono tabular-nums text-[#6B7280]">#{selectedTicket.id}</span>
                        <h2 className="text-sm sm:text-base font-bold text-[#1E3A5F] break-words">
                          {selectedTicket.subject}
                        </h2>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#4B5563] mt-1">
                        <span className="font-semibold text-[#1E3A5F]">{selectedTicket.user_full_name}</span>
                        <span className="font-mono text-[#6B7280]">@{selectedTicket.user_username}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-semibold text-[#2563EB]">
                          {roleLabel(selectedTicket.user_role)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1">
                          <Mail className="w-3 h-3 text-[#6B7280]" />
                          <span>{selectedTicket.user_email || t('adminSupport.noEmail')}</span>
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <select
                      aria-label={t('adminSupport.statusLabel')}
                      disabled={updatingMeta}
                      value={selectedTicket.status}
                      onChange={(e) =>
                        handleUpdateTicketMeta({ status: e.target.value as SupportTicketStatus })
                      }
                      className={`px-2.5 py-1.5 text-xs font-semibold rounded-xl border focus:outline-none ${statusBadgeStyle(
                        selectedTicket.status
                      )}`}
                    >
                      <option value="open">{t('support.statuses.open')}</option>
                      <option value="answered">{t('support.statuses.answered')}</option>
                      <option value="closed">{t('support.statuses.closed')}</option>
                    </select>

                    <select
                      aria-label={t('adminSupport.priorityLabel')}
                      disabled={updatingMeta}
                      value={selectedTicket.priority}
                      onChange={(e) =>
                        handleUpdateTicketMeta({ priority: e.target.value as SupportTicketPriority })
                      }
                      className={`px-2.5 py-1.5 text-xs font-semibold rounded-xl border focus:outline-none ${priorityBadgeStyle(
                        selectedTicket.priority
                      )}`}
                    >
                      <option value="low">{t('support.priorities.low')}</option>
                      <option value="normal">{t('support.priorities.normal')}</option>
                      <option value="high">{t('support.priorities.high')}</option>
                    </select>

                    {selectedTicket.status === 'closed' ? (
                      <button
                        type="button"
                        disabled={updatingMeta}
                        onClick={() => handleUpdateTicketMeta({ status: 'open' })}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold bg-white border border-slate-200 hover:bg-[#EFF6FF] text-[#1E3A5F] rounded-xl disabled:opacity-60 whitespace-nowrap"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>{t('adminSupport.reopenTicket')}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={updatingMeta}
                        onClick={() => handleUpdateTicketMeta({ status: 'closed' })}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold bg-white border border-slate-200 hover:bg-slate-100 text-[#374151] rounded-xl disabled:opacity-60 whitespace-nowrap"
                      >
                        <Lock className="w-3.5 h-3.5" />
                        <span>{t('adminSupport.closeTicket')}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setDeleteTicketTarget(selectedTicket)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-white border border-rose-200 text-rose-600 hover:bg-rose-50 rounded-xl whitespace-nowrap"
                      title={t('adminSupport.deleteTicket')}
                      aria-label={t('adminSupport.deleteTicket')}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">{t('adminSupport.deleteTicket')}</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Conversation Thread */}
              <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3 bg-[#F8FAFC]/40">
                {messages.map((msg) => {
                  const isAdmin = msg.sender_role === 'admin';
                  return (
                    <div key={msg.id} className={`flex flex-col ${isAdmin ? 'items-end' : 'items-start'}`}>
                      <div
                        className={`max-w-[84%] rounded-2xl px-4 py-2.5 text-xs sm:text-sm leading-relaxed ${
                          isAdmin
                            ? 'bg-[#2563EB] text-white rounded-br-sm'
                            : 'bg-white border border-slate-200/90 text-[#1F2937] rounded-bl-sm'
                        }`}
                      >
                        <div
                          className={`flex items-center gap-2 text-[11px] mb-1 ${
                            isAdmin ? 'text-blue-100' : 'text-[#6B7280]'
                          }`}
                        >
                          <span className="font-bold">
                            {msg.sender_name || (isAdmin ? t('support.myTickets.admin') : selectedTicket.user_full_name)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">{formatDateTime(msg.created_at)}</span>
                        </div>
                        <p className="whitespace-pre-wrap break-words">{msg.content}</p>
                      </div>
                    </div>
                  );
                })}
                <div ref={messagesEndRef} />
              </div>

              {/* Canned Replies & Reply Composer */}
              <div className="p-3.5 border-t border-slate-200/80 bg-white space-y-2.5 shrink-0">
                {threadError && (
                  <div className="px-3 py-2 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-xl">
                    {threadError}
                  </div>
                )}

                {/* Canned Replies Bar */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#4B5563] mr-1">
                        <BookmarkPlus className="w-3.5 h-3.5 text-[#2563EB]" />
                        <span>{t('adminSupport.canned.title')}:</span>
                      </span>
                      {cannedReplies.length === 0 ? (
                        <span className="text-[11px] text-[#6B7280]">{t('adminSupport.canned.empty')}</span>
                      ) : (
                        cannedReplies.map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            title={item.content}
                            onClick={() => handleInsertCannedReply(item.content)}
                            className="px-2.5 py-1 text-[11px] font-semibold bg-[#EFF6FF] hover:bg-blue-100 text-[#1E3A5F] border border-[#2563EB]/20 rounded-lg transition-colors whitespace-nowrap"
                          >
                            {item.title}
                          </button>
                        ))
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => setManageCannedOpen((v) => !v)}
                      className="text-[11px] font-semibold text-[#2563EB] hover:underline whitespace-nowrap shrink-0"
                    >
                      {manageCannedOpen ? t('adminSupport.canned.closeManage') : t('adminSupport.canned.manage')}
                    </button>
                  </div>

                  {manageCannedOpen && (
                    <div className="p-3 rounded-xl bg-[#F8FAFC] border border-slate-200/80 space-y-2.5">
                      {cannedReplies.length > 0 && (
                        <div className="space-y-1.5 max-h-32 overflow-y-auto">
                          {cannedReplies.map((item) => (
                            <div
                              key={item.id}
                              className="flex items-start justify-between gap-2 bg-white border border-slate-200/80 rounded-lg px-2.5 py-1.5 text-xs"
                            >
                              <div className="min-w-0 flex-1">
                                <p className="font-bold text-[#1E3A5F] truncate">{item.title}</p>
                                <p className="text-[#4B5563] truncate">{item.content}</p>
                              </div>
                              <button
                                type="button"
                                onClick={() => setDeleteCannedTarget(item)}
                                aria-label={t('adminSupport.canned.deleteAria', { title: item.title })}
                                className="p-1 text-slate-400 hover:text-rose-600 rounded"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}

                      <form onSubmit={handleCreateCannedReply} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                        <input
                          type="text"
                          maxLength={80}
                          value={newCannedTitle}
                          onChange={(e) => setNewCannedTitle(e.target.value)}
                          placeholder={t('adminSupport.canned.newTitlePlaceholder')}
                          className="sm:col-span-4 px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-[#1F2937] focus:outline-none focus:border-[#2563EB]"
                        />
                        <input
                          type="text"
                          maxLength={1000}
                          value={newCannedContent}
                          onChange={(e) => setNewCannedContent(e.target.value)}
                          placeholder={t('adminSupport.canned.newContentPlaceholder')}
                          className="sm:col-span-6 px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-[#1F2937] focus:outline-none focus:border-[#2563EB]"
                        />
                        <button
                          type="submit"
                          disabled={savingCanned || !newCannedTitle.trim() || !newCannedContent.trim()}
                          className="sm:col-span-2 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-[#1E3A5F] hover:bg-[#162C49] text-white rounded-lg disabled:opacity-60 whitespace-nowrap"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>{savingCanned ? t('adminSupport.canned.saving') : t('adminSupport.canned.saveButton')}</span>
                        </button>
                      </form>
                    </div>
                  )}
                </div>

                {/* Reply Form */}
                <form onSubmit={handleSendReply} className="space-y-2">
                  <textarea
                    ref={replyTextareaRef}
                    rows={3}
                    maxLength={2000}
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    onKeyDown={(e) => {
                      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                        e.preventDefault();
                        handleSendReply();
                      }
                    }}
                    placeholder={t('adminSupport.replyPlaceholder')}
                    className="w-full px-3.5 py-2 text-xs sm:text-sm bg-white border border-slate-200 rounded-xl text-[#1F2937] focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/15 resize-y"
                  />
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-[#6B7280]">{t('adminSupport.replyHint')}</span>
                    <button
                      type="submit"
                      disabled={sendingReply || !replyText.trim()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-semibold bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-xl disabled:opacity-60 shadow-sm whitespace-nowrap"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>
                        {sendingReply ? t('adminSupport.sendingReply') : t('adminSupport.sendReply')}
                      </span>
                    </button>
                  </div>
                </form>
              </div>
            </>
          ) : null}
        </section>
      </div>

      <ConfirmDeleteDialog
        isOpen={Boolean(deleteTicketTarget)}
        title={t('confirmDelete.items.supportTicketTitle')}
        itemName={
          deleteTicketTarget
            ? t('confirmDelete.items.supportTicketName', {
                name: `#${deleteTicketTarget.id} - ${deleteTicketTarget.subject}`,
              })
            : undefined
        }
        description={t('adminSupport.deleteConfirmBody')}
        confirmLabel={t('adminSupport.confirmDelete')}
        onCancel={() => setDeleteTicketTarget(null)}
        onConfirm={async () => {
          if (!deleteTicketTarget) return;
          await handleDeleteTicket(deleteTicketTarget.id);
        }}
      />

      <ConfirmDeleteDialog
        isOpen={Boolean(deleteCannedTarget)}
        title={t('confirmDelete.items.cannedReplyTitle')}
        itemName={
          deleteCannedTarget
            ? t('confirmDelete.items.cannedReplyName', { name: deleteCannedTarget.title })
            : undefined
        }
        onCancel={() => setDeleteCannedTarget(null)}
        onConfirm={async () => {
          if (!deleteCannedTarget) return;
          await handleDeleteCannedReply(deleteCannedTarget.id);
        }}
      />
    </div>
  );
};
