import {
  AlertCircle,
  ArrowRight,
  Calendar,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  Edit3,
  Eye,
  EyeOff,
  Globe,
  List,
  Lock,
  RefreshCw,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from '../i18n/index.tsx';
import { apiFetch } from '../lib/api.ts';
import {
  formatCountdownParts,
  formatGmt7DateTime,
  formatGmt7Time,
  getDaysInMonth,
  getGmt7DayKey,
  getGmt7NowParts,
  isoToGmt7Parts,
  pad2,
  toEpochMs,
} from '../lib/datetime.ts';
import { isFullscreenSupported, lockProctorKeys, requestFullscreenSafe } from '../lib/fullscreen.ts';
import { NOTIFICATIONS_UPDATED_EVENT } from '../lib/notifications.ts';
import type { ScheduleExamItem, User } from '../types.ts';

interface ExamSchedulePageProps {
  currentUser: User;
  onStartAttempt: (attemptId: number) => void;
  onReviewAttempt: (attemptId: number) => void;
  onEditExam?: (examId: number) => void;
  onOpenResults?: (examId: number) => void;
}

type ScheduleViewMode = 'month' | 'week' | 'list';
type ScheduleStatusFilter = 'all' | 'upcoming' | 'open' | 'closed';

function dayKeyFromYmd(year: number, month: number, day: number): string {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function getLiveStatus(exam: ScheduleExamItem, nowMs: number): 'upcoming' | 'open' | 'closed' {
  const startMs = toEpochMs(exam.start_at);
  const endMs = toEpochMs(exam.end_at);
  if (startMs !== null && nowMs < startMs) return 'upcoming';
  if (endMs !== null && nowMs > endMs) return 'closed';
  return 'open';
}

export const ExamSchedulePage: React.FC<ExamSchedulePageProps> = ({
  currentUser,
  onStartAttempt,
  onReviewAttempt,
  onEditExam,
  onOpenResults,
}) => {
  const { t, translateError } = useTranslation();
  const isStaff = currentUser.role === 'admin' || currentUser.role === 'teacher';

  const [exams, setExams] = useState<ScheduleExamItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const serverOffsetRef = useRef<number>(0);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const [viewMode, setViewMode] = useState<ScheduleViewMode>('list');
  const [statusFilter, setStatusFilter] = useState<ScheduleStatusFilter>('all');

  const initialParts = useMemo(() => getGmt7NowParts(Date.now()), []);
  const [anchorYear, setAnchorYear] = useState(initialParts.year);
  const [anchorMonth, setAnchorMonth] = useState(initialParts.month);
  const [anchorDay, setAnchorDay] = useState(initialParts.day);
  const [selectedDayKey, setSelectedDayKey] = useState<string>(() =>
    dayKeyFromYmd(initialParts.year, initialParts.month, initialParts.day)
  );

  // Selected exam modal (details / start with password / teacher actions)
  const [selectedExam, setSelectedExam] = useState<ScheduleExamItem | null>(null);
  const [startPassword, setStartPassword] = useState('');
  const [showStartPassword, setShowStartPassword] = useState(false);
  const [modalError, setModalError] = useState('');
  const [startingExamId, setStartingExamId] = useState<number | null>(null);

  const loadSchedule = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      setError('');
      try {
        const res = await apiFetch<{ items?: ScheduleExamItem[]; exams?: ScheduleExamItem[]; server_now?: string }>(
          '/api/schedule'
        );
        setExams(res.items || res.exams || []);
        const srvMs = toEpochMs(res.server_now);
        if (srvMs !== null) {
          serverOffsetRef.current = srvMs - Date.now();
          setNowMs(srvMs);
        }
      } catch (err) {
        if (!silent) {
          setError(translateError(err, 'schedule.loadError'));
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [translateError]
  );

  useEffect(() => {
    void loadSchedule(false);
    const handleNotificationsUpdated = () => {
      void loadSchedule(true);
    };
    window.addEventListener(NOTIFICATIONS_UPDATED_EVENT, handleNotificationsUpdated);
    return () => {
      window.removeEventListener(NOTIFICATIONS_UPDATED_EVENT, handleNotificationsUpdated);
    };
  }, [loadSchedule]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now() + serverOffsetRef.current);
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const todayKey = useMemo(() => getGmt7DayKey(nowMs), [nowMs]);

  const enrichedExams = useMemo(() => {
    return exams.map((ex) => ({
      exam: ex,
      status: getLiveStatus(ex, nowMs),
      startKey: getGmt7DayKey(ex.start_at),
      endKey: getGmt7DayKey(ex.end_at),
    }));
  }, [exams, nowMs]);

  const counts = useMemo(() => {
    let upcoming = 0;
    let open = 0;
    let closed = 0;
    for (const item of enrichedExams) {
      if (item.status === 'upcoming') upcoming += 1;
      else if (item.status === 'open') open += 1;
      else closed += 1;
    }
    return { all: enrichedExams.length, upcoming, open, closed };
  }, [enrichedExams]);

  const filteredExams = useMemo(() => {
    const list =
      statusFilter === 'all'
        ? enrichedExams
        : enrichedExams.filter((item) => item.status === statusFilter);
    const rank: Record<'open' | 'upcoming' | 'closed', number> = { open: 0, upcoming: 1, closed: 2 };
    return [...list].sort((a, b) => {
      if (rank[a.status] !== rank[b.status]) return rank[a.status] - rank[b.status];
      const aStart = toEpochMs(a.exam.start_at) ?? 0;
      const bStart = toEpochMs(b.exam.start_at) ?? 0;
      if (a.status === 'closed') return bStart - aStart;
      return aStart - bStart;
    });
  }, [enrichedExams, statusFilter]);

  const formatCountdownText = useCallback(
    (exam: ScheduleExamItem, status: 'upcoming' | 'open' | 'closed'): string => {
      if (status === 'closed') {
        return t('schedule.countdown.closed');
      }
      const targetMs = toEpochMs(status === 'upcoming' ? exam.start_at : exam.end_at);
      if (targetMs === null) return '';
      const { days, hours, minutes, seconds } = formatCountdownParts(targetMs, nowMs);
      const timePart = `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`;
      const value =
        days > 0 ? t('schedule.countdown.daysAndTime', { days, time: timePart }) : timePart;
      return status === 'upcoming'
        ? t('schedule.countdown.opensIn', { time: value })
        : t('schedule.countdown.closesIn', { time: value });
    },
    [nowMs, t]
  );

  // Month calendar cells (Mon-Sun, GMT+7)
  const monthGridCells = useMemo(() => {
    const firstUtc = new Date(Date.UTC(anchorYear, anchorMonth - 1, 1));
    const firstDowMon0 = (firstUtc.getUTCDay() + 6) % 7; // Mon=0..Sun=6
    const daysInCurrent = getDaysInMonth(anchorYear, anchorMonth);
    const prevMonth = anchorMonth === 1 ? 12 : anchorMonth - 1;
    const prevYear = anchorMonth === 1 ? anchorYear - 1 : anchorYear;
    const daysInPrev = getDaysInMonth(prevYear, prevMonth);

    const totalCells = Math.ceil((firstDowMon0 + daysInCurrent) / 7) * 7;
    const cells: Array<{
      year: number;
      month: number;
      day: number;
      key: string;
      inCurrentMonth: boolean;
    }> = [];

    for (let i = 0; i < totalCells; i++) {
      if (i < firstDowMon0) {
        const d = daysInPrev - firstDowMon0 + 1 + i;
        cells.push({
          year: prevYear,
          month: prevMonth,
          day: d,
          key: dayKeyFromYmd(prevYear, prevMonth, d),
          inCurrentMonth: false,
        });
      } else if (i < firstDowMon0 + daysInCurrent) {
        const d = i - firstDowMon0 + 1;
        cells.push({
          year: anchorYear,
          month: anchorMonth,
          day: d,
          key: dayKeyFromYmd(anchorYear, anchorMonth, d),
          inCurrentMonth: true,
        });
      } else {
        const d = i - (firstDowMon0 + daysInCurrent) + 1;
        const nextMonth = anchorMonth === 12 ? 1 : anchorMonth + 1;
        const nextYear = anchorMonth === 12 ? anchorYear + 1 : anchorYear;
        cells.push({
          year: nextYear,
          month: nextMonth,
          day: d,
          key: dayKeyFromYmd(nextYear, nextMonth, d),
          inCurrentMonth: false,
        });
      }
    }
    return cells;
  }, [anchorYear, anchorMonth]);

  // Week calendar days (Mon-Sun around anchor date in GMT+7)
  const weekDays = useMemo(() => {
    const anchorUtc = new Date(Date.UTC(anchorYear, anchorMonth - 1, anchorDay));
    const dowMon0 = (anchorUtc.getUTCDay() + 6) % 7;
    const mondayMs = anchorUtc.getTime() - dowMon0 * 86_400_000;
    const days: Array<{ year: number; month: number; day: number; key: string; dowIdx: number }> = [];
    for (let i = 0; i < 7; i++) {
      const dt = new Date(mondayMs + i * 86_400_000);
      const year = dt.getUTCFullYear();
      const month = dt.getUTCMonth() + 1;
      const day = dt.getUTCDate();
      days.push({ year, month, day, key: dayKeyFromYmd(year, month, day), dowIdx: i });
    }
    return days;
  }, [anchorYear, anchorMonth, anchorDay]);

  const examsByDayKey = useMemo(() => {
    const map = new Map<string, typeof filteredExams>();
    for (const item of filteredExams) {
      const s = item.startKey;
      const e = item.endKey;
      if (!s) continue;
      // Add to start day; if spans multiple days up to 14 days, show on start and close days or span
      const startParts = isoToGmt7Parts(item.exam.start_at);
      const endParts = isoToGmt7Parts(item.exam.end_at);
      if (startParts && endParts) {
        const startDayUtc = Date.UTC(startParts.year, startParts.month - 1, startParts.day);
        const endDayUtc = Date.UTC(endParts.year, endParts.month - 1, endParts.day);
        const diffDays = Math.round((endDayUtc - startDayUtc) / 86_400_000);
        if (diffDays >= 0 && diffDays <= 7) {
          for (let d = 0; d <= diffDays; d++) {
            const dt = new Date(startDayUtc + d * 86_400_000);
            const k = dayKeyFromYmd(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
            const existing = map.get(k) || [];
            existing.push(item);
            map.set(k, existing);
          }
          continue;
        }
      }
      const existingStart = map.get(s) || [];
      existingStart.push(item);
      map.set(s, existingStart);
      if (e && e !== s) {
        const existingEnd = map.get(e) || [];
        existingEnd.push(item);
        map.set(e, existingEnd);
      }
    }
    return map;
  }, [filteredExams]);

  const handleNavPrev = () => {
    if (viewMode === 'month') {
      if (anchorMonth === 1) {
        setAnchorYear((y) => y - 1);
        setAnchorMonth(12);
      } else {
        setAnchorMonth((m) => m - 1);
      }
    } else if (viewMode === 'week') {
      const dt = new Date(Date.UTC(anchorYear, anchorMonth - 1, anchorDay - 7));
      setAnchorYear(dt.getUTCFullYear());
      setAnchorMonth(dt.getUTCMonth() + 1);
      setAnchorDay(dt.getUTCDate());
    }
  };

  const handleNavNext = () => {
    if (viewMode === 'month') {
      if (anchorMonth === 12) {
        setAnchorYear((y) => y + 1);
        setAnchorMonth(1);
      } else {
        setAnchorMonth((m) => m + 1);
      }
    } else if (viewMode === 'week') {
      const dt = new Date(Date.UTC(anchorYear, anchorMonth - 1, anchorDay + 7));
      setAnchorYear(dt.getUTCFullYear());
      setAnchorMonth(dt.getUTCMonth() + 1);
      setAnchorDay(dt.getUTCDate());
    }
  };

  const handleNavToday = () => {
    const nowP = getGmt7NowParts(Date.now() + serverOffsetRef.current);
    setAnchorYear(nowP.year);
    setAnchorMonth(nowP.month);
    setAnchorDay(nowP.day);
    setSelectedDayKey(dayKeyFromYmd(nowP.year, nowP.month, nowP.day));
  };

  const openExamModal = (exam: ScheduleExamItem) => {
    setSelectedExam(exam);
    setStartPassword('');
    setShowStartPassword(false);
    setModalError('');
  };

  const handleStudentStartExam = async (exam: ScheduleExamItem) => {
    setStartingExamId(exam.id);
    setModalError('');
    try {
      if (exam.has_password && !startPassword.trim()) {
        setModalError(t('errors.EXAM_PASSWORD_REQUIRED'));
        setStartingExamId(null);
        return;
      }
      if ((exam.require_fullscreen ?? 1) === 1 && isFullscreenSupported()) {
        const entered = await requestFullscreenSafe();
        if (!entered) {
          setModalError(t('exams.student.confirmModal.fullscreenRequiredError'));
          setStartingExamId(null);
          return;
        }
        await lockProctorKeys(Boolean(exam.block_tab_key ?? 1));
      }
      const res = await apiFetch<{ attempt_id: number }>(`/api/exams/${exam.id}/start`, {
        method: 'POST',
        body: JSON.stringify(exam.has_password ? { password: startPassword } : {}),
      });
      setSelectedExam(null);
      setStartPassword('');
      onStartAttempt(res.attempt_id);
    } catch (err) {
      setModalError(translateError(err, 'exams.student.startError'));
    } finally {
      setStartingExamId(null);
    }
  };

  const weekdayLabels = [
    t('dateTimePicker.weekdays.mon'),
    t('dateTimePicker.weekdays.tue'),
    t('dateTimePicker.weekdays.wed'),
    t('dateTimePicker.weekdays.thu'),
    t('dateTimePicker.weekdays.fri'),
    t('dateTimePicker.weekdays.sat'),
    t('dateTimePicker.weekdays.sun'),
  ];

  const renderStatusBadge = (status: 'upcoming' | 'open' | 'closed') => {
    if (status === 'open') {
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
          {t('schedule.status.open')}
        </span>
      );
    }
    if (status === 'upcoming') {
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
          {t('schedule.status.upcoming')}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-slate-100 text-slate-600 border border-slate-200">
        {t('schedule.status.closed')}
      </span>
    );
  };

  const renderChipColor = (status: 'upcoming' | 'open' | 'closed') => {
    if (status === 'open') {
      return 'bg-emerald-50 text-emerald-900 border-emerald-200 hover:bg-emerald-100';
    }
    if (status === 'upcoming') {
      return 'bg-amber-50 text-amber-900 border-amber-200 hover:bg-amber-100';
    }
    return 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200/70';
  };

  const canTeacherEditExam = (ex: ScheduleExamItem) =>
    currentUser.role === 'admin' || Boolean(ex.is_owner) || ex.permission === 'edit';

  const selectedDayExams = examsByDayKey.get(selectedDayKey) || [];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900 flex items-center gap-2.5">
            <CalendarDays className="w-6 h-6 text-blue-700 shrink-0" />
            <span>{t('schedule.title')}</span>
          </h2>
          <p className="text-sm text-slate-500 mt-1">{t('schedule.subtitle')}</p>
        </div>

        <button
          type="button"
          onClick={() => void loadSchedule(false)}
          disabled={loading}
          className="h-9 px-3.5 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 disabled:opacity-60"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>{t('schedule.refreshBtn')}</span>
        </button>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-red-700 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Filter + View Switcher Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(['all', 'open', 'upcoming', 'closed'] as ScheduleStatusFilter[]).map((key) => {
            const active = statusFilter === key;
            const cnt = counts[key];
            return (
              <button
                key={key}
                type="button"
                onClick={() => setStatusFilter(key)}
                className={`h-8 px-3 rounded-lg text-xs font-medium transition-colors inline-flex items-center gap-1.5 ${
                  active
                    ? 'bg-blue-700 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200/70'
                }`}
              >
                <span>{t(`schedule.filters.${key}`)}</span>
                <span
                  className={`font-mono text-[11px] px-1.5 py-0.2 rounded ${
                    active ? 'bg-blue-800 text-blue-100' : 'bg-white text-slate-600'
                  }`}
                >
                  {cnt}
                </span>
              </button>
            );
          })}
        </div>

        <div className="inline-flex items-center bg-slate-100 p-1 rounded-lg">
          <button
            type="button"
            onClick={() => setViewMode('list')}
            className={`h-7 px-2.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
              viewMode === 'list' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <List className="w-3.5 h-3.5" />
            <span>{t('schedule.views.list')}</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode('week')}
            className={`h-7 px-2.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
              viewMode === 'week' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Calendar className="w-3.5 h-3.5" />
            <span>{t('schedule.views.week')}</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode('month')}
            className={`h-7 px-2.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
              viewMode === 'month' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <CalendarDays className="w-3.5 h-3.5" />
            <span>{t('schedule.views.month')}</span>
          </button>
        </div>
      </div>

      {/* Calendar Navigation (Month / Week) */}
      {(viewMode === 'month' || viewMode === 'week') && (
        <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl px-4 py-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleNavPrev}
              className="h-8 w-8 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 flex items-center justify-center text-slate-700"
              aria-label={t('schedule.prevPeriod')}
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleNavToday}
              className="h-8 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
            >
              {t('schedule.todayBtn')}
            </button>
            <button
              type="button"
              onClick={handleNavNext}
              className="h-8 w-8 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 flex items-center justify-center text-slate-700"
              aria-label={t('schedule.nextPeriod')}
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
          <p className="font-display text-sm sm:text-base font-bold text-slate-900">
            {viewMode === 'month'
              ? t('schedule.monthHeader', { month: pad2(anchorMonth), year: anchorYear })
              : t('schedule.weekHeader', {
                  from: `${pad2(weekDays[0].day)}/${pad2(weekDays[0].month)}`,
                  to: `${pad2(weekDays[6].day)}/${pad2(weekDays[6].month)}/${weekDays[6].year}`,
                })}
          </p>
        </div>
      )}

      {loading && exams.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
          {t('schedule.loading')}
        </div>
      ) : viewMode === 'list' ? (
        filteredExams.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
            {t('schedule.empty')}
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {filteredExams.map(({ exam, status }) => {
              const myAttempts = exam.my_attempts || [];
              const inProgress = myAttempts.find((a) => a.status === 'in_progress');
              const completed = myAttempts.filter((a) => a.status !== 'in_progress');
              const canStartNew = !inProgress && status === 'open' && myAttempts.length < exam.max_attempts;
              const countdownText = formatCountdownText(exam, status);

              return (
                <div
                  key={exam.id}
                  className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4 hover:border-blue-300 transition-colors"
                >
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        {renderStatusBadge(status)}
                        {exam.subject_name && (
                          <span className="text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded-md">
                            {exam.subject_name}
                          </span>
                        )}
                        {exam.has_password && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md">
                            <Lock className="w-3 h-3" />
                            <span>{t('schedule.passwordProtected')}</span>
                          </span>
                        )}
                      </div>
                      {countdownText && (
                        <span
                          className={`text-xs font-mono font-semibold tabular-nums ${
                            status === 'open'
                              ? 'text-emerald-700'
                              : status === 'upcoming'
                              ? 'text-amber-700'
                              : 'text-slate-500'
                          }`}
                        >
                          {countdownText}
                        </span>
                      )}
                    </div>

                    <div>
                      <h3 className="font-display text-base font-bold text-slate-900">{exam.title}</h3>
                      {exam.description && (
                        <p className="text-xs text-slate-600 mt-1 line-clamp-2">{exam.description}</p>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-slate-600 bg-slate-50 border border-slate-200/80 rounded-lg p-3">
                      <div>
                        <span className="text-slate-500">{t('schedule.openLabel')}:</span>{' '}
                        <span className="font-mono font-semibold text-slate-800 tabular-nums">
                          {formatGmt7DateTime(exam.start_at)}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500">{t('schedule.closeLabel')}:</span>{' '}
                        <span className="font-mono font-semibold text-slate-800 tabular-nums">
                          {formatGmt7DateTime(exam.end_at)}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-slate-400" />
                        <span>
                          {t('schedule.durationQuestions', {
                            min: exam.duration_min,
                            count: exam.question_count || 0,
                          })}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 min-w-0">
                        {exam.is_public ? (
                          <>
                            <Globe className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                            <span className="truncate font-medium text-blue-700">
                              {t('schedule.publicBadge')}
                            </span>
                          </>
                        ) : (
                          <>
                            <Users className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span className="truncate">
                              {exam.assigned_classes && exam.assigned_classes.length > 0
                                ? exam.assigned_classes.map((c) => c.name).join(', ')
                                : t('schedule.noClassAssigned')}
                            </span>
                          </>
                        )}
                      </div>
                      <div className="sm:col-span-2">
                        <span className="text-slate-500">{t('exams.scoreMode.shortLabel')}</span>{' '}
                        <strong className="text-slate-800">
                          {t(
                            `exams.scoreMode.${
                              exam.score_mode === 'latest' || exam.score_mode === 'average'
                                ? exam.score_mode
                                : 'highest'
                            }`
                          )}
                        </strong>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => openExamModal(exam)}
                      className="text-xs font-medium text-slate-700 hover:text-blue-700 hover:underline inline-flex items-center gap-1"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>{t('schedule.detailBtn')}</span>
                    </button>

                    <div className="flex flex-wrap items-center gap-2">
                      {isStaff ? (
                        <>
                          {onOpenResults && (
                            <button
                              type="button"
                              onClick={() => onOpenResults(exam.id)}
                              className="h-8 px-3 text-xs font-medium border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50"
                            >
                              {t('schedule.viewResultsBtn')}
                            </button>
                          )}
                          {onEditExam && canTeacherEditExam(exam) && (
                            <button
                              type="button"
                              onClick={() => onEditExam(exam.id)}
                              className="h-8 px-3 text-xs font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800 inline-flex items-center gap-1"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              <span>{t('schedule.editExamBtn')}</span>
                            </button>
                          )}
                        </>
                      ) : (
                        <>
                          {inProgress ? (
                            <button
                              type="button"
                              onClick={() => onStartAttempt(inProgress.id)}
                              className="h-8 px-3 text-xs font-medium bg-amber-600 text-white rounded-lg hover:bg-amber-700 inline-flex items-center gap-1"
                            >
                              <span>{t('schedule.resumeBtn')}</span>
                              <ArrowRight className="w-3.5 h-3.5" />
                            </button>
                          ) : canStartNew ? (
                            <button
                              type="button"
                              onClick={() => openExamModal(exam)}
                              className="h-8 px-3 text-xs font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800 inline-flex items-center gap-1"
                            >
                              <span>{t('schedule.enterExamBtn')}</span>
                              <ArrowRight className="w-3.5 h-3.5" />
                            </button>
                          ) : completed.length > 0 ? (
                            <button
                              type="button"
                              onClick={() => onReviewAttempt(completed[0].id)}
                              className="h-8 px-3 text-xs font-medium border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50"
                            >
                              {t('schedule.reviewLatestBtn')}
                            </button>
                          ) : null}
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : viewMode === 'week' ? (
        <div className="grid grid-cols-1 md:grid-cols-7 gap-3">
          {weekDays.map((dayObj) => {
            const isToday = dayObj.key === todayKey;
            const dayItems = examsByDayKey.get(dayObj.key) || [];
            return (
              <div
                key={dayObj.key}
                className={`bg-white border rounded-xl p-3 min-h-[220px] flex flex-col gap-2 ${
                  isToday ? 'border-blue-500 ring-1 ring-blue-200' : 'border-slate-200'
                }`}
              >
                <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                  <span className="text-xs font-semibold text-slate-500">{weekdayLabels[dayObj.dowIdx]}</span>
                  <span
                    className={`text-xs font-mono font-bold px-2 py-0.5 rounded-full ${
                      isToday ? 'bg-blue-700 text-white' : 'text-slate-800'
                    }`}
                  >
                    {pad2(dayObj.day)}/{pad2(dayObj.month)}
                  </span>
                </div>
                {dayItems.length === 0 ? (
                  <p className="text-[11px] text-slate-400 italic py-4 text-center">
                    {t('schedule.noExamOnDay')}
                  </p>
                ) : (
                  <div className="space-y-2">
                    {dayItems.map(({ exam, status }) => (
                      <button
                        key={`${dayObj.key}_${exam.id}`}
                        type="button"
                        onClick={() => openExamModal(exam)}
                        className={`w-full text-left p-2 rounded-lg border text-xs transition-colors space-y-1 ${renderChipColor(
                          status
                        )}`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-mono text-[11px] font-semibold">
                            {formatGmt7Time(exam.start_at)}
                          </span>
                          {exam.has_password && <Lock className="w-3 h-3 shrink-0" />}
                        </div>
                        <p className="font-semibold line-clamp-2 leading-snug">{exam.title}</p>
                        {exam.subject_name && (
                          <p className="text-[10px] opacity-80 truncate">{exam.subject_name}</p>
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        /* Month View */
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-50">
              {weekdayLabels.map((lbl) => (
                <div key={lbl} className="py-2.5 text-center text-xs font-semibold text-slate-600">
                  {lbl}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7 divide-x divide-y divide-slate-100">
              {monthGridCells.map((cell) => {
                const isToday = cell.key === todayKey;
                const isSelected = cell.key === selectedDayKey;
                const dayItems = examsByDayKey.get(cell.key) || [];
                return (
                  <div
                    key={cell.key}
                    onClick={() => setSelectedDayKey(cell.key)}
                    className={`min-h-[96px] sm:min-h-[112px] p-1.5 sm:p-2 cursor-pointer transition-colors ${
                      !cell.inCurrentMonth ? 'bg-slate-50/70 text-slate-400' : 'bg-white'
                    } ${isSelected ? 'ring-2 ring-inset ring-blue-500/70 bg-blue-50/20' : 'hover:bg-slate-50'}`}
                  >
                    <div className="flex items-center justify-between mb-1">
                      <span
                        className={`w-6 h-6 rounded-full text-xs font-mono font-semibold flex items-center justify-center ${
                          isToday
                            ? 'bg-blue-700 text-white'
                            : cell.inCurrentMonth
                            ? 'text-slate-800'
                            : 'text-slate-400'
                        }`}
                      >
                        {cell.day}
                      </span>
                      {dayItems.length > 0 && (
                        <span className="text-[10px] font-mono text-slate-500 sm:hidden">
                          {dayItems.length}
                        </span>
                      )}
                    </div>
                    <div className="space-y-1 hidden sm:block">
                      {dayItems.slice(0, 3).map(({ exam, status }) => (
                        <button
                          key={`${cell.key}_${exam.id}`}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openExamModal(exam);
                          }}
                          className={`w-full text-left px-1.5 py-0.5 rounded border text-[11px] truncate flex items-center gap-1 ${renderChipColor(
                            status
                          )}`}
                        >
                          <span className="font-mono shrink-0">{formatGmt7Time(exam.start_at)}</span>
                          <span className="truncate font-medium">{exam.title}</span>
                        </button>
                      ))}
                      {dayItems.length > 3 && (
                        <p className="text-[10px] font-medium text-blue-700 px-1">
                          {t('schedule.moreItems', { count: dayItems.length - 3 })}
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Selected Day Agenda */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <h3 className="font-display text-sm font-bold text-slate-900">
              {t('schedule.selectedDayHeading', {
                date: `${selectedDayKey.slice(8, 10)}/${selectedDayKey.slice(5, 7)}/${selectedDayKey.slice(0, 4)}`,
              })}
            </h3>
            {selectedDayExams.length === 0 ? (
              <p className="text-xs text-slate-500">{t('schedule.noExamOnDay')}</p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {selectedDayExams.map(({ exam, status }) => (
                  <button
                    key={`agenda_${exam.id}`}
                    type="button"
                    onClick={() => openExamModal(exam)}
                    className="text-left p-3 rounded-lg border border-slate-200 hover:border-blue-300 bg-slate-50/50 space-y-1.5 transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2">
                      {renderStatusBadge(status)}
                      <span className="text-[11px] font-mono text-slate-600 tabular-nums">
                        {formatCountdownText(exam, status)}
                      </span>
                    </div>
                    <p className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                      {exam.has_password && <Lock className="w-3.5 h-3.5 text-amber-600 shrink-0" />}
                      <span className="truncate">{exam.title}</span>
                    </p>
                    <p className="text-[11px] font-mono text-slate-500">
                      {formatGmt7DateTime(exam.start_at)} → {formatGmt7DateTime(exam.end_at)}
                    </p>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Selected Exam Modal */}
      {selectedExam && (() => {
        const liveStatus = getLiveStatus(selectedExam, nowMs);
        const countdownText = formatCountdownText(selectedExam, liveStatus);
        const myAttempts = selectedExam.my_attempts || [];
        const inProgress = myAttempts.find((a) => a.status === 'in_progress');
        const completed = myAttempts.filter((a) => a.status !== 'in_progress');
        const canStartNew = !inProgress && liveStatus === 'open' && myAttempts.length < selectedExam.max_attempts;

        return (
          <div
            className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto"
            onClick={() => setSelectedExam(null)}
          >
            <div
              className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6 space-y-4 my-8"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {renderStatusBadge(liveStatus)}
                    {selectedExam.subject_name && (
                      <span className="text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded-md">
                        {selectedExam.subject_name}
                      </span>
                    )}
                  </div>
                  <h3 className="font-display text-lg font-bold text-slate-900">{selectedExam.title}</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedExam(null)}
                  className="p-1 text-slate-400 hover:text-slate-700"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {selectedExam.description && (
                <p className="text-sm text-slate-600 leading-relaxed">{selectedExam.description}</p>
              )}

              <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2 text-xs text-slate-700">
                <div className="flex justify-between gap-3">
                  <span className="text-slate-500">{t('schedule.openLabel')}</span>
                  <span className="font-mono font-semibold tabular-nums">
                    {formatGmt7DateTime(selectedExam.start_at)} (GMT+7)
                  </span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-slate-500">{t('schedule.closeLabel')}</span>
                  <span className="font-mono font-semibold tabular-nums">
                    {formatGmt7DateTime(selectedExam.end_at)} (GMT+7)
                  </span>
                </div>
                {countdownText && (
                  <div className="flex justify-between gap-3">
                    <span className="text-slate-500">{t('schedule.countdownLabel')}</span>
                    <span className="font-mono font-semibold text-blue-700 tabular-nums">
                      {countdownText}
                    </span>
                  </div>
                )}
                <div className="flex justify-between gap-3">
                  <span className="text-slate-500">{t('schedule.durationLabel')}</span>
                  <span className="font-mono font-semibold">
                    {t('schedule.durationQuestions', {
                      min: selectedExam.duration_min,
                      count: selectedExam.question_count || 0,
                    })}
                  </span>
                </div>
                {selectedExam.pass_score !== null && selectedExam.pass_score !== undefined && (
                  <div className="flex justify-between gap-3">
                    <span className="text-slate-500">{t('schedule.passScoreLabel')}</span>
                    <span className="font-mono font-semibold">{selectedExam.pass_score}/10</span>
                  </div>
                )}
                <div className="flex justify-between gap-3">
                  <span className="text-slate-500">{t('schedule.audienceLabel')}</span>
                  <span className="text-right font-medium">
                    {selectedExam.is_public
                      ? t('schedule.publicBadge')
                      : selectedExam.assigned_classes && selectedExam.assigned_classes.length > 0
                      ? selectedExam.assigned_classes.map((c) => c.name).join(', ')
                      : t('schedule.noClassAssigned')}
                  </span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-slate-500">{t('exams.scoreMode.label')}</span>
                  <span className="text-right font-semibold text-slate-900">
                    {t(
                      `exams.scoreMode.${
                        selectedExam.score_mode === 'latest' || selectedExam.score_mode === 'average'
                          ? selectedExam.score_mode
                          : 'highest'
                      }`
                    )}
                  </span>
                </div>
              </div>

              {!isStaff && canStartNew && (
                <div className="p-3.5 rounded-lg bg-blue-50/70 border border-blue-200 text-xs text-slate-700 space-y-2">
                  <div className="flex items-center gap-2 font-semibold text-slate-900">
                    <ShieldCheck className="w-4 h-4 text-blue-700 shrink-0" />
                    <span>{t('exams.student.readyNotice')}</span>
                  </div>
                  <p>{t('exams.student.focusNotice', { max: selectedExam.max_violations ?? 3 })}</p>
                </div>
              )}

              {!isStaff && canStartNew && selectedExam.has_password && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {t('studentPortal.startModal.passwordLabel')}
                  </label>
                  <div className="relative">
                    <input
                      type={showStartPassword ? 'text' : 'password'}
                      value={startPassword}
                      onChange={(e) => {
                        setStartPassword(e.target.value);
                        if (modalError) setModalError('');
                      }}
                      placeholder={t('studentPortal.startModal.passwordPlaceholder')}
                      className="w-full h-10 pl-3 pr-10 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:border-blue-600"
                    />
                    <button
                      type="button"
                      onClick={() => setShowStartPassword((v) => !v)}
                      aria-label={
                        showStartPassword
                          ? t('examBuilder.hidePassword')
                          : t('examBuilder.showPassword')
                      }
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700"
                    >
                      {showStartPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              )}

              {modalError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{modalError}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setSelectedExam(null)}
                  className="px-4 py-2 text-sm font-medium border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50"
                >
                  {t('common.close')}
                </button>

                {isStaff ? (
                  <>
                    {onOpenResults && (
                      <button
                        type="button"
                        onClick={() => {
                          const id = selectedExam.id;
                          setSelectedExam(null);
                          onOpenResults(id);
                        }}
                        className="px-4 py-2 text-sm font-medium border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50"
                      >
                        {t('schedule.viewResultsBtn')}
                      </button>
                    )}
                    {onEditExam && canTeacherEditExam(selectedExam) && (
                      <button
                        type="button"
                        onClick={() => {
                          const id = selectedExam.id;
                          setSelectedExam(null);
                          onEditExam(id);
                        }}
                        className="px-4 py-2 text-sm font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800 inline-flex items-center gap-1.5"
                      >
                        <Edit3 className="w-4 h-4" />
                        <span>{t('schedule.editExamBtn')}</span>
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    {inProgress ? (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedExam(null);
                          onStartAttempt(inProgress.id);
                        }}
                        className="px-4 py-2 text-sm font-medium bg-amber-600 text-white rounded-lg hover:bg-amber-700 inline-flex items-center gap-1.5"
                      >
                        <span>{t('schedule.resumeBtn')}</span>
                        <ArrowRight className="w-4 h-4" />
                      </button>
                    ) : canStartNew ? (
                      <button
                        type="button"
                        disabled={startingExamId === selectedExam.id}
                        onClick={() => handleStudentStartExam(selectedExam)}
                        className="px-4 py-2 text-sm font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800 disabled:opacity-60 inline-flex items-center gap-1.5"
                      >
                        <span>
                          {startingExamId === selectedExam.id
                            ? t('exams.student.openingBtn')
                            : t('schedule.enterExamBtn')}
                        </span>
                        <ArrowRight className="w-4 h-4" />
                      </button>
                    ) : completed.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedExam(null);
                          onReviewAttempt(completed[0].id);
                        }}
                        className="px-4 py-2 text-sm font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800"
                      >
                        {t('schedule.reviewLatestBtn')}
                      </button>
                    ) : null}
                  </>
                )}
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
