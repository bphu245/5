import {
  Activity,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Download,
  RefreshCw,
  ScrollText,
  Search,
  Shield,
  ShieldAlert,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from '../i18n/index.tsx';
import { apiFetch, downloadWithAuth } from '../lib/api.ts';
import type { AdminActivityLog, AdminActivityLogsResponse } from '../types.ts';

type ActivityCategory = 'all' | 'auth' | 'users' | 'subjects' | 'settings' | 'backup' | 'support' | 'attempts';

const CATEGORY_OPTIONS: ActivityCategory[] = [
  'all',
  'auth',
  'users',
  'subjects',
  'settings',
  'backup',
  'support',
  'attempts',
];

function getCategoryBadgeClasses(category: string): string {
  switch (category) {
    case 'auth':
      return 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800';
    case 'users':
      return 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800';
    case 'subjects':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800';
    case 'settings':
      return 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800';
    case 'backup':
      return 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800';
    case 'support':
      return 'bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/60 dark:text-violet-300 dark:border-violet-800';
    case 'attempts':
      return 'bg-orange-50 text-orange-800 border-orange-200 dark:bg-orange-950/60 dark:text-orange-300 dark:border-orange-800';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
  }
}

export const AdminActivityLogsPage: React.FC = () => {
  const { t, formatDateTime, translateError } = useTranslation();

  const [logs, setLogs] = useState<AdminActivityLog[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [stats, setStats] = useState({
    total: 0,
    today: 0,
    adminActions: 0,
    securityAndBackup: 0,
  });

  const [category, setCategory] = useState<ActivityCategory>('all');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    setPage(1);
  }, [category, debouncedSearch, dateFrom, dateTo, pageSize]);

  const buildQueryString = useCallback(
    (includePaging: boolean) => {
      const params = new URLSearchParams();
      if (category !== 'all') params.set('category', category);
      if (debouncedSearch) params.set('q', debouncedSearch);
      if (dateFrom) params.set('dateFrom', dateFrom);
      if (dateTo) params.set('dateTo', dateTo);
      if (includePaging) {
        params.set('page', String(page));
        params.set('pageSize', String(pageSize));
      }
      return params.toString();
    },
    [category, debouncedSearch, dateFrom, dateTo, page, pageSize]
  );

  const loadLogs = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = buildQueryString(true);
      const res = await apiFetch<AdminActivityLogsResponse>(`/api/admin/activity-logs?${qs}`);
      setLogs(res.logs || []);
      setTotal(res.total || 0);
      setStats(
        res.stats || {
          total: 0,
          today: 0,
          adminActions: 0,
          securityAndBackup: 0,
        }
      );
    } catch (err) {
      setError(translateError(err, 'adminLogs.loadError'));
    } finally {
      setLoading(false);
    }
  }, [buildQueryString, translateError]);

  useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  const handleExportCsv = async () => {
    setExporting(true);
    setError('');
    try {
      const qs = buildQueryString(false);
      await downloadWithAuth(
        `/api/admin/activity-logs/export${qs ? `?${qs}` : ''}`,
        `activity-logs-${new Date().toISOString().slice(0, 10)}.csv`
      );
    } catch (err) {
      setError(translateError(err, 'adminLogs.loadError'));
    } finally {
      setExporting(false);
    }
  };

  const handleResetFilters = () => {
    setCategory('all');
    setSearchInput('');
    setDebouncedSearch('');
    setDateFrom('');
    setDateTo('');
    setPage(1);
  };

  const hasActiveFilters = category !== 'all' || Boolean(searchInput.trim()) || Boolean(dateFrom) || Boolean(dateTo);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  const formatCategoryLabel = (cat: string) => {
    if (
      cat === 'auth' ||
      cat === 'users' ||
      cat === 'subjects' ||
      cat === 'settings' ||
      cat === 'backup' ||
      cat === 'support' ||
      cat === 'attempts'
    ) {
      return t(`adminLogs.categories.${cat}`);
    }
    return cat;
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-2xl bg-[#EFF6FF] dark:bg-blue-950/60 border border-blue-200/70 dark:border-blue-800 text-[#2563EB] flex items-center justify-center shrink-0">
            <ScrollText className="w-5 h-5" />
          </div>
          <div>
            <h1 className="font-display text-xl font-bold text-[#1E3A5F] dark:text-white">{t('adminLogs.title')}</h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-0.5">{t('adminLogs.subtitle')}</p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={loadLogs}
            disabled={loading}
            className="px-3.5 py-2 text-xs sm:text-sm font-medium border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 rounded-xl inline-flex items-center gap-2 whitespace-nowrap disabled:opacity-60"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            <span>{t('adminLogs.refresh')}</span>
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={exporting}
            className="px-4 py-2 text-xs sm:text-sm font-medium bg-[#2563EB] hover:bg-blue-700 text-white rounded-xl inline-flex items-center gap-2 whitespace-nowrap disabled:opacity-60"
          >
            <Download className="w-4 h-4" />
            <span>{exporting ? t('adminLogs.exporting') : t('adminLogs.exportCsv')}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 text-sm text-red-800 dark:text-red-300">
          {error}
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{t('adminLogs.stats.total')}</p>
            <p className="font-mono text-2xl font-bold tabular-nums text-[#1E3A5F] dark:text-white mt-1">
              {stats.total.toLocaleString()}
            </p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 flex items-center justify-center shrink-0">
            <Activity className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{t('adminLogs.stats.today')}</p>
            <p className="font-mono text-2xl font-bold tabular-nums text-[#2563EB] dark:text-blue-400 mt-1">
              {stats.today.toLocaleString()}
            </p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-950/50 text-[#2563EB] dark:text-blue-400 flex items-center justify-center shrink-0">
            <CalendarDays className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{t('adminLogs.stats.adminActions')}</p>
            <p className="font-mono text-2xl font-bold tabular-nums text-indigo-700 dark:text-indigo-400 mt-1">
              {stats.adminActions.toLocaleString()}
            </p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-400 flex items-center justify-center shrink-0">
            <Shield className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {t('adminLogs.stats.securityAndBackup')}
            </p>
            <p className="font-mono text-2xl font-bold tabular-nums text-amber-700 dark:text-amber-400 mt-1">
              {stats.securityAndBackup.toLocaleString()}
            </p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-400 flex items-center justify-center shrink-0">
            <ShieldAlert className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Filter Bar + Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 flex flex-col lg:flex-row lg:items-center gap-3">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder={t('adminLogs.filters.searchPlaceholder')}
              className="w-full pl-9 pr-3.5 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl focus:outline-none focus:border-[#2563EB]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as ActivityCategory)}
              aria-label={t('adminLogs.columns.category')}
              className="px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl focus:outline-none focus:border-[#2563EB]"
            >
              {CATEGORY_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt === 'all' ? t('adminLogs.filters.allCategories') : t(`adminLogs.categories.${opt}`)}
                </option>
              ))}
            </select>

            <div className="flex items-center gap-1.5">
              <span className="text-xs text-slate-500 dark:text-slate-400 hidden sm:inline">
                {t('adminLogs.filters.fromDate')}
              </span>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                aria-label={t('adminLogs.filters.fromDate')}
                className="px-2.5 py-2 text-xs sm:text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl focus:outline-none focus:border-[#2563EB]"
              />
            </div>

            <div className="flex items-center gap-1.5">
              <span className="text-xs text-slate-500 dark:text-slate-400 hidden sm:inline">
                {t('adminLogs.filters.toDate')}
              </span>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                aria-label={t('adminLogs.filters.toDate')}
                className="px-2.5 py-2 text-xs sm:text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl focus:outline-none focus:border-[#2563EB]"
              />
            </div>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <X className="w-3.5 h-3.5" />
                <span>{t('adminLogs.filters.clear')}</span>
              </button>
            )}
          </div>
        </div>

        {loading && logs.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">{t('admin.loading')}</div>
        ) : logs.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <ScrollText className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto" />
            <p className="font-display text-sm font-bold text-slate-800 dark:text-slate-200">
              {t('adminLogs.emptyTitle')}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">{t('adminLogs.emptyDesc')}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-xs font-semibold text-slate-600 dark:text-slate-300">
                  <th className="py-3 px-4 whitespace-nowrap">{t('adminLogs.columns.time')}</th>
                  <th className="py-3 px-4 whitespace-nowrap">{t('adminLogs.columns.actor')}</th>
                  <th className="py-3 px-4 whitespace-nowrap">{t('adminLogs.columns.category')}</th>
                  <th className="py-3 px-4 whitespace-nowrap">{t('adminLogs.columns.action')}</th>
                  <th className="py-3 px-4 whitespace-nowrap">{t('adminLogs.columns.target')}</th>
                  <th className="py-3 px-4">{t('adminLogs.columns.details')}</th>
                  <th className="py-3 px-4 whitespace-nowrap">{t('adminLogs.columns.ip')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs sm:text-sm">
                {logs.map((log) => {
                  const targetDisplay =
                    log.target_label ||
                    (log.target_type ? `${log.target_type}${log.target_id ? ` #${log.target_id}` : ''}` : '');
                  return (
                    <tr key={log.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 align-top">
                      <td className="py-3 px-4 font-mono text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap tabular-nums">
                        {formatDateTime(log.created_at)}
                      </td>
                      <td className="py-3 px-4">
                        <div className="min-w-[140px]">
                          <p className="font-medium text-slate-900 dark:text-slate-100 leading-snug">
                            {log.actor_name || log.actor_username || t('common.notAvailableDash')}
                          </p>
                          <div className="flex items-center gap-1.5 mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                            {log.actor_username && <span className="font-mono">{log.actor_username}</span>}
                            {log.actor_role && (
                              <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-medium">
                                {log.actor_role === 'admin' || log.actor_role === 'teacher' || log.actor_role === 'student'
                                  ? t(`common.roles.${log.actor_role}`)
                                  : log.actor_role}
                              </span>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-semibold ${getCategoryBadgeClasses(log.category)}`}
                        >
                          {formatCategoryLabel(log.category)}
                        </span>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <code className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 font-mono text-[11px]">
                          {log.action}
                        </code>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-800 dark:text-slate-200 max-w-[200px]">
                        <span className="line-clamp-2">{targetDisplay || t('common.notAvailableDash')}</span>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300 min-w-[220px] max-w-[340px]">
                        <p className="leading-relaxed break-words">{log.details || t('common.notAvailableDash')}</p>
                      </td>
                      <td className="py-3 px-4 font-mono text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums">
                        {log.ip_address || t('common.notAvailableDash')}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination Footer */}
        <div className="px-4 sm:px-6 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-400">
          <div className="flex items-center gap-3">
            <span className="font-mono tabular-nums">
              {t('adminLogs.pagination.showing', {
                page,
                totalPages,
                total,
              })}
            </span>
            <select
              value={pageSize}
              onChange={(e) => setPageSize(Number(e.target.value))}
              className="px-2.5 py-1 bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-xs"
            >
              {[20, 50, 100].map((sz) => (
                <option key={sz} value={sz}>
                  {t('adminLogs.pagination.perPage', { count: sz })}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1 || loading}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-50 disabled:opacity-45 inline-flex items-center gap-1"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>{t('adminLogs.pagination.prev')}</span>
            </button>
            <button
              type="button"
              disabled={page >= totalPages || loading}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-50 disabled:opacity-45 inline-flex items-center gap-1"
            >
              <span>{t('adminLogs.pagination.next')}</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
