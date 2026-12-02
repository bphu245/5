import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  Lock,
  MessageSquare,
  Plus,
  RefreshCw,
  Send,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from '../i18n/index.tsx';
import { apiFetch } from '../lib/api.ts';
import type { SupportMessage, SupportTicket, SupportTicketStatus } from '../types.ts';

interface UserSupportPageProps {
  onUnreadCountChange?: (count: number) => void;
  onTicketSubmitted?: () => void;
  initialTicketId?: number | null;
  onConsumeInitialTicketId?: () => void;
}

type FilterTab = 'all' | 'open' | 'answered' | 'closed';

function statusBadgeStyle(status: SupportTicketStatus): string {
  if (status === 'answered') {
    return 'bg-[#DCFCE7] text-[#15803D] border-emerald-200';
  }
  if (status === 'closed') {
    return 'bg-slate-100 text-[#4B5563] border-slate-200';
  }
  return 'bg-[#FFF7ED] text-[#9A3412] border-amber-200';
}

export const UserSupportPage: React.FC<UserSupportPageProps> = ({
  onUnreadCountChange,
  onTicketSubmitted,
  initialTicketId,
  onConsumeInitialTicketId,
}) => {
  const { t, formatDateTime, translateError } = useTranslation();
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [listError, setListError] = useState('');
  const [filterStatus, setFilterStatus] = useState<FilterTab>('all');

  // Selected ticket thread
  const [selectedTicketId, setSelectedTicketId] = useState<number | null>(null);
  const [selectedTicket, setSelectedTicket] = useState<SupportTicket | null>(null);
  const [messages, setMessages] = useState<SupportMessage[]>([]);
  const [loadingThread, setLoadingThread] = useState(false);
  const [threadError, setThreadError] = useState('');
  const [replyText, setReplyText] = useState('');
  const [sendingReply, setSendingReply] = useState(false);
  const [closingTicket, setClosingTicket] = useState(false);

  // Create ticket modal
  const [showNewModal, setShowNewModal] = useState(false);
  const [newSubject, setNewSubject] = useState('');
  const [newMessage, setNewMessage] = useState('');
  const [newError, setNewError] = useState('');
  const [submittingNew, setSubmittingNew] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const loadTickets = useCallback(
    async (silent = false) => {
      if (!silent) setLoadingList(true);
      setListError('');
      try {
        const res = await apiFetch<{ tickets: SupportTicket[] }>('/api/support/tickets');
        const list = res.tickets || [];
        setTickets(list);
        const unread = list.filter((tk) => tk.unread_for_user === 1).length;
        onUnreadCountChange?.(unread);
      } catch (err) {
        if (!silent) setListError(translateError(err));
      } finally {
        if (!silent) setLoadingList(false);
      }
    },
    [onUnreadCountChange, translateError]
  );

  const loadTicketThread = useCallback(
    async (ticketId: number) => {
      setLoadingThread(true);
      setThreadError('');
      try {
        const res = await apiFetch<{
          ticket: SupportTicket;
          messages: SupportMessage[];
          unreadCount: number;
        }>(`/api/support/tickets/${ticketId}`);
        setSelectedTicket(res.ticket);
        setMessages(res.messages || []);
        onUnreadCountChange?.(res.unreadCount || 0);
        setTickets((prev) =>
          prev.map((tk) => (tk.id === ticketId ? { ...tk, ...res.ticket, unread_for_user: 0 } : tk))
        );
      } catch (err) {
        setThreadError(translateError(err));
      } finally {
        setLoadingThread(false);
      }
    },
    [onUnreadCountChange, translateError]
  );

  useEffect(() => {
    loadTickets();
  }, [loadTickets]);

  useEffect(() => {
    if (initialTicketId && Number.isInteger(initialTicketId) && initialTicketId > 0) {
      setSelectedTicketId(initialTicketId);
      onConsumeInitialTicketId?.();
    }
  }, [initialTicketId, onConsumeInitialTicketId]);

  useEffect(() => {
    if (selectedTicketId !== null) {
      loadTicketThread(selectedTicketId);
    } else {
      setSelectedTicket(null);
      setMessages([]);
    }
  }, [selectedTicketId, loadTicketThread]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const filteredTickets = useMemo(() => {
    if (filterStatus === 'all') return tickets;
    return tickets.filter((tk) => tk.status === filterStatus);
  }, [tickets, filterStatus]);

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    setNewError('');
    if (newMessage.trim().length < 10) {
      setNewError(t('support.messageTooShort'));
      return;
    }
    setSubmittingNew(true);
    try {
      const res = await apiFetch<{ ticket?: SupportTicket }>('/api/support/tickets', {
        method: 'POST',
        body: JSON.stringify({
          subject: newSubject.trim(),
          message: newMessage.trim(),
        }),
      });
      setShowNewModal(false);
      setNewSubject('');
      setNewMessage('');
      await loadTickets(true);
      if (res.ticket?.id) {
        setSelectedTicketId(res.ticket.id);
      }
      onTicketSubmitted?.();
    } catch (err) {
      setNewError(translateError(err));
    } finally {
      setSubmittingNew(false);
    }
  };

  const handleSendReply = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!selectedTicket || selectedTicket.status === 'closed') return;
    const content = replyText.trim();
    if (!content) return;
    setSendingReply(true);
    setThreadError('');
    try {
      const res = await apiFetch<{ ticket: SupportTicket; message: SupportMessage }>(
        `/api/support/tickets/${selectedTicket.id}/messages`,
        {
          method: 'POST',
          body: JSON.stringify({ content }),
        }
      );
      setReplyText('');
      setSelectedTicket(res.ticket);
      setMessages((prev) => [...prev, res.message]);
      await loadTickets(true);
    } catch (err) {
      setThreadError(translateError(err));
    } finally {
      setSendingReply(false);
    }
  };

  const handleCloseTicket = async () => {
    if (!selectedTicket || selectedTicket.status === 'closed') return;
    setClosingTicket(true);
    setThreadError('');
    try {
      const res = await apiFetch<{ ticket: SupportTicket }>(
        `/api/support/tickets/${selectedTicket.id}/close`,
        { method: 'POST' }
      );
      setSelectedTicket(res.ticket);
      await loadTickets(true);
    } catch (err) {
      setThreadError(translateError(err));
    } finally {
      setClosingTicket(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#1E3A5F]">{t('userSupport.title')}</h1>
          <p className="text-sm text-slate-600 mt-0.5">{t('userSupport.subtitle')}</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => loadTickets()}
            className="px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-sm font-medium inline-flex items-center gap-1.5"
          >
            <RefreshCw className="w-4 h-4" />
            <span>{t('support.myTickets.refresh')}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setNewError('');
              setShowNewModal(true);
            }}
            className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold inline-flex items-center gap-1.5 shadow-sm"
          >
            <Plus className="w-4 h-4" />
            <span>{t('userSupport.newTicketButton')}</span>
          </button>
        </div>
      </div>

      {listError && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800">{listError}</div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Tickets List */}
        <div
          className={`lg:col-span-5 bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm ${
            selectedTicketId !== null ? 'hidden lg:block' : ''
          }`}
        >
          <div className="p-4 border-b border-slate-200 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-display font-bold text-[#1E3A5F] text-base">
                {t('userSupport.listTitle')} ({tickets.length})
              </h2>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(['all', 'open', 'answered', 'closed'] as FilterTab[]).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setFilterStatus(tab)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors ${
                    filterStatus === tab
                      ? 'bg-[#2563EB] text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {t(`userSupport.filters.${tab}`)}
                </button>
              ))}
            </div>
          </div>

          {loadingList ? (
            <p className="p-6 text-center text-sm text-slate-500">{t('support.myTickets.loading')}</p>
          ) : tickets.length === 0 ? (
            <div className="p-8 text-center space-y-2">
              <MessageSquare className="w-10 h-10 text-slate-300 mx-auto" />
              <p className="font-semibold text-sm text-slate-800">{t('userSupport.emptyTitle')}</p>
              <p className="text-xs text-slate-500 leading-relaxed">{t('userSupport.emptyDesc')}</p>
            </div>
          ) : filteredTickets.length === 0 ? (
            <div className="p-8 text-center space-y-2">
              <p className="font-semibold text-sm text-slate-800">{t('userSupport.emptyFilteredTitle')}</p>
              <p className="text-xs text-slate-500">{t('userSupport.emptyFilteredDesc')}</p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 max-h-[560px] overflow-y-auto">
              {filteredTickets.map((tk) => {
                const active = tk.id === selectedTicketId;
                return (
                  <button
                    key={tk.id}
                    type="button"
                    onClick={() => setSelectedTicketId(tk.id)}
                    className={`w-full text-left p-4 transition-colors ${
                      active ? 'bg-[#EFF6FF]' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="font-semibold text-sm text-[#1E3A5F] line-clamp-1">{tk.subject}</p>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border shrink-0 ${statusBadgeStyle(
                          tk.status
                        )}`}
                      >
                        {t(`support.statuses.${tk.status}`)}
                      </span>
                    </div>
                    {tk.last_message_preview && (
                      <p className="text-xs text-slate-600 line-clamp-2 mt-1">{tk.last_message_preview}</p>
                    )}
                    <div className="flex items-center justify-between gap-2 mt-2 text-[11px] text-slate-500">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {formatDateTime(tk.last_message_at || tk.created_at)}
                      </span>
                      <div className="flex items-center gap-2">
                        {tk.unread_for_user === 1 && (
                          <span className="px-2 py-0.5 rounded-full bg-rose-600 text-white font-semibold">
                            {t('support.myTickets.newReplyBadge')}
                          </span>
                        )}
                        {typeof tk.message_count === 'number' && (
                          <span>{t('support.myTickets.messagesCount', { count: tk.message_count })}</span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Ticket Conversation */}
        <div
          className={`lg:col-span-7 bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm flex flex-col min-h-[480px] ${
            selectedTicketId === null ? 'hidden lg:flex' : 'flex'
          }`}
        >
          {selectedTicketId === null ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-2">
              <MessageSquare className="w-10 h-10 text-slate-300" />
              <p className="font-semibold text-sm text-slate-800">{t('userSupport.selectPromptTitle')}</p>
              <p className="text-xs text-slate-500 max-w-sm">{t('userSupport.selectPromptDesc')}</p>
            </div>
          ) : loadingThread ? (
            <div className="flex-1 flex items-center justify-center p-8 text-sm text-slate-500">
              {t('common.loading')}
            </div>
          ) : selectedTicket ? (
            <>
              <div className="p-4 border-b border-slate-200 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <button
                    type="button"
                    onClick={() => setSelectedTicketId(null)}
                    className="lg:hidden mb-2 inline-flex items-center gap-1 text-xs font-semibold text-[#2563EB]"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>{t('support.myTickets.backToList')}</span>
                  </button>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-mono text-slate-500">
                      {t('support.myTickets.ticketNumber', { id: selectedTicket.id })}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${statusBadgeStyle(
                        selectedTicket.status
                      )}`}
                    >
                      {t(`support.statuses.${selectedTicket.status}`)}
                    </span>
                  </div>
                  <h3 className="font-display font-bold text-base text-[#1E3A5F] mt-1">
                    {selectedTicket.subject}
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {t('userSupport.createdAt', { time: formatDateTime(selectedTicket.created_at) })}
                  </p>
                </div>
                {selectedTicket.status !== 'closed' && (
                  <button
                    type="button"
                    disabled={closingTicket}
                    onClick={handleCloseTicket}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 disabled:opacity-60"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>
                      {closingTicket ? t('support.myTickets.closingTicket') : t('support.myTickets.closeTicket')}
                    </span>
                  </button>
                )}
              </div>

              {threadError && (
                <div className="m-4 p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800">
                  {threadError}
                </div>
              )}

              <div className="flex-1 p-4 space-y-3 max-h-[420px] overflow-y-auto bg-slate-50/50">
                {messages.map((msg) => {
                  const isMine = msg.sender_role === 'user';
                  return (
                    <div key={msg.id} className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}>
                      <div
                        className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm shadow-xs ${
                          isMine
                            ? 'bg-[#2563EB] text-white'
                            : 'bg-white border border-slate-200 text-slate-800'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-3 mb-1 text-[11px] opacity-80">
                          <span className="font-semibold">
                            {isMine ? t('support.myTickets.you') : msg.sender_name || t('support.myTickets.admin')}
                          </span>
                          <span className="font-mono">{formatDateTime(msg.created_at)}</span>
                        </div>
                        <p className="whitespace-pre-wrap leading-relaxed">{msg.content}</p>
                      </div>
                    </div>
                  );
                })}
                <div ref={messagesEndRef} />
              </div>

              {selectedTicket.status === 'closed' ? (
                <div className="p-4 border-t border-slate-200 bg-slate-50 text-xs text-slate-600 flex items-center gap-2">
                  <Lock className="w-4 h-4 text-slate-400 shrink-0" />
                  <span>{t('support.myTickets.closedNotice')}</span>
                </div>
              ) : (
                <form onSubmit={handleSendReply} className="p-4 border-t border-slate-200 bg-white space-y-2.5">
                  <textarea
                    rows={3}
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    onKeyDown={(e) => {
                      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                        e.preventDefault();
                        void handleSendReply();
                      }
                    }}
                    placeholder={t('support.myTickets.replyPlaceholder')}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30"
                  />
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={sendingReply || !replyText.trim()}
                      className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
                    >
                      <Send className="w-4 h-4" />
                      <span>
                        {sendingReply ? t('support.myTickets.sendingReply') : t('support.myTickets.sendReply')}
                      </span>
                    </button>
                  </div>
                </form>
              )}
            </>
          ) : null}
        </div>
      </div>

      {/* Modal: Create new ticket */}
      {showNewModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          onClick={() => !submittingNew && setShowNewModal(false)}
        >
          <div
            className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold text-[#1E3A5F]">
                {t('userSupport.newTicketTitle')}
              </h3>
              <button
                type="button"
                disabled={submittingNew}
                onClick={() => setShowNewModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded-lg"
                aria-label={t('common.close')}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {newError && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800">{newError}</div>
            )}

            <form onSubmit={handleCreateTicket} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t('support.subjectLabel')}
                </label>
                <input
                  type="text"
                  maxLength={120}
                  value={newSubject}
                  onChange={(e) => setNewSubject(e.target.value)}
                  placeholder={t('support.subjectPlaceholder')}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-semibold text-slate-700">
                    {t('support.messageLabel')}
                  </label>
                  <span className="text-[11px] text-slate-400">
                    {t('userSupport.charCount', { count: newMessage.length, max: 2000 })}
                  </span>
                </div>
                <textarea
                  rows={5}
                  maxLength={2000}
                  value={newMessage}
                  onChange={(e) => setNewMessage(e.target.value)}
                  placeholder={t('support.messagePlaceholder')}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={submittingNew}
                  onClick={() => setShowNewModal(false)}
                  className="px-4 py-2 rounded-xl border border-slate-300 text-slate-700 text-sm font-medium hover:bg-slate-50"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={submittingNew}
                  className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
                >
                  <Send className="w-4 h-4" />
                  <span>{submittingNew ? t('support.submitting') : t('support.submitButton')}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
