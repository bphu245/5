import {
  BarChart3,
  BookOpen,
  CalendarDays,
  Check,
  ChevronDown,
  ClipboardList,
  Database,
  FileText,
  Globe,
  HelpCircle,
  History,
  Inbox,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCcw,
  ScrollText,
  Shield,
  SlidersHorizontal,
  Sun,
  User as UserIcon,
  Users,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AdminActivityLogsPage } from './components/AdminActivityLogsPage.tsx';
import { AdminPortal } from './components/AdminPortal.tsx';
import { AdminSupportInbox } from './components/AdminSupportInbox.tsx';
import { AttemptReview } from './components/AttemptReview.tsx';
import { AuthScreen } from './components/AuthScreen.tsx';
import { BrandLogo } from './components/BrandLogo.tsx';
import { ClassDetailPage } from './components/ClassDetailPage.tsx';
import { ExamSchedulePage } from './components/ExamSchedulePage.tsx';
import { ExamWorkspace } from './components/ExamWorkspace.tsx';
import { FlagIcon } from './components/FlagIcon.tsx';
import { HelpGuidePage } from './components/HelpGuidePage.tsx';
import { NotificationBell } from './components/NotificationBell.tsx';
import { ProfileModal } from './components/ProfileModal.tsx';
import { StudentPortal } from './components/StudentPortal.tsx';
import { TeacherPortal } from './components/TeacherPortal.tsx';
import { UserAvatar } from './components/UserAvatar.tsx';
import { UserSupportPage } from './components/UserSupportPage.tsx';
import { DEFAULT_USER_PREFERENCES, parseUserPreferences } from './hooks/useProfileModalState.ts';
import { isSupportedLanguage, SUPPORTED_LANGUAGES, useTranslation } from './i18n/index.tsx';
import { apiFetch, setAuthToken } from './lib/api.ts';
import { getAppPathname, stripBasePath, withBasePath } from './lib/basePath.ts';
import { triggerNotificationsRefresh } from './lib/notifications.ts';
import type {
  AppLanguage,
  BootstrapStatus,
  ClassRoom,
  LeaveShareNotificationPayload,
  User,
  UserPreferences,
  UserRole,
} from './types.ts';

function parseClassIdFromPath(pathname: string): number | null {
  const m = pathname.match(/^\/lop\/(\d+)\/?$/);
  return m ? Number(m[1]) : null;
}

function parseDirectExamIdFromLocation(): number | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const raw = params.get('examId');
    if (raw && /^\d+$/.test(raw)) return Number(raw);
    const m = getAppPathname().match(/^\/de-thi\/(\d+)\/?$/);
    return m ? Number(m[1]) : null;
  } catch {
    return null;
  }
}

function parseJoinCodeFromLocation(): string | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const rawParam = params.get('joinCode');
    if (rawParam) {
      const cleaned = rawParam.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (cleaned) return cleaned;
    }
    const m = getAppPathname().match(/^\/tham-gia\/([A-Za-z0-9]+)\/?$/i);
    if (m?.[1]) {
      return m[1].trim().toUpperCase();
    }
    return null;
  } catch {
    return null;
  }
}

function isSchedulePath(pathname: string): boolean {
  const normalized = pathname.replace(/\/+$/, '') || '/';
  return normalized === '/lich-thi' || normalized === '/schedule';
}

function parseAttemptReviewIdFromPath(pathname: string): number | null {
  const m = pathname.match(/^\/ket-qua\/(\d+)\/?$/);
  return m ? Number(m[1]) : null;
}

function parseTicketIdFromSearch(search: string): number | null {
  try {
    const params = new URLSearchParams(search);
    const raw = params.get('ticketId');
    return raw && /^\d+$/.test(raw) ? Number(raw) : null;
  } catch {
    return null;
  }
}

type RouteSupportTab = 'help_guide' | 'user_support' | 'admin_support' | 'admin_settings' | 'admin_logs';

function parseSupportRouteFromPath(pathname: string): RouteSupportTab | null {
  const normalized = pathname.replace(/\/+$/, '') || '/';
  if (normalized === '/help') return 'help_guide';
  if (normalized === '/support') return 'user_support';
  if (normalized === '/admin/support') return 'admin_support';
  if (normalized === '/admin/settings') return 'admin_settings';
  if (normalized === '/admin/logs') return 'admin_logs';
  return null;
}

type NavTab =
  | 'student_overview'
  | 'student_exams'
  | 'student_schedule'
  | 'student_classes'
  | 'student_materials'
  | 'student_history'
  | 'teacher_exams'
  | 'teacher_schedule'
  | 'teacher_results'
  | 'teacher_classes'
  | 'admin_users'
  | 'admin_subjects'
  | 'admin_settings'
  | 'admin_backup'
  | 'admin_logs'
  | 'admin_support'
  | 'help_guide'
  | 'user_support';

function getPathForNavTab(tab: NavTab): string {
  if (tab === 'help_guide') return '/help';
  if (tab === 'user_support') return '/support';
  if (tab === 'admin_support') return '/admin/support';
  if (tab === 'admin_settings') return '/admin/settings';
  if (tab === 'admin_logs') return '/admin/logs';
  if (tab === 'teacher_schedule' || tab === 'student_schedule') return '/lich-thi';
  return '/';
}

function getDefaultNavForRole(role: UserRole): NavTab {
  if (role === 'student') return 'student_overview';
  return 'teacher_exams';
}

function canRoleAccessNav(role: UserRole, tab: NavTab): boolean {
  if (role === 'admin') {
    return tab !== 'help_guide' && tab !== 'user_support';
  }
  if (role === 'teacher') {
    return tab.startsWith('teacher_') || tab === 'help_guide' || tab === 'user_support';
  }
  return tab.startsWith('student_') || tab === 'user_support';
}

function resolveSupportTabForRole(routeTab: RouteSupportTab | null, role: UserRole): NavTab | null {
  if (!routeTab) return null;
  if (role === 'admin') {
    if (routeTab === 'admin_support' || routeTab === 'user_support') return 'admin_support';
    if (routeTab === 'admin_settings') return 'admin_settings';
    if (routeTab === 'admin_logs') return 'admin_logs';
    return null;
  }
  if (role === 'teacher' && (routeTab === 'help_guide' || routeTab === 'user_support')) {
    return routeTab;
  }
  if (role === 'student' && routeTab === 'user_support') {
    return 'user_support';
  }
  return null;
}

export default function App() {
  const { language, setLanguage, t, translateError } = useTranslation();
  const [bootstrapStatus, setBootstrapStatus] = useState<BootstrapStatus | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [activeNav, setActiveNav] = useState<NavTab>('student_overview');
  const [activeAttemptId, setActiveAttemptId] = useState<number | null>(null);
  const [reviewAttemptId, setReviewAttemptId] = useState<number | null>(null);
  const [freshSubmittedAttemptId, setFreshSubmittedAttemptId] = useState<number | null>(null);
  const [pendingDirectExamId, setPendingDirectExamId] = useState<number | null>(() =>
    parseDirectExamIdFromLocation()
  );
  const [pendingSupportTicketId, setPendingSupportTicketId] = useState<number | null>(() =>
    parseTicketIdFromSearch(window.location.search)
  );
  const [pendingJoinCode, setPendingJoinCode] = useState<string | null>(() =>
    parseJoinCodeFromLocation()
  );
  const [accessDeniedNotice, setAccessDeniedNotice] = useState<string | null>(null);
  const [joinStatusNotice, setJoinStatusNotice] = useState<{
    type: 'success' | 'pending' | 'error';
    text: string;
  } | null>(null);
  const [scheduleEditExamId, setScheduleEditExamId] = useState<number | null>(null);
  const [scheduleResultsExamId, setScheduleResultsExamId] = useState<number | null>(null);
  const [pendingTeachersCount, setPendingTeachersCount] = useState(0);
  const [adminSupportUnreadCount, setAdminSupportUnreadCount] = useState(0);
  const [userSupportUnreadCount, setUserSupportUnreadCount] = useState(0);
  const [activeClassView, setActiveClassView] = useState<{
    id: number;
    name?: string;
    tab?: string;
    navNonce?: number;
  } | null>(() => {
    const id = parseClassIdFromPath(getAppPathname());
    const tab = new URLSearchParams(window.location.search).get('tab') || undefined;
    return id ? { id, tab } : null;
  });
  const [shareRefreshKey, setShareRefreshKey] = useState(0);
  const [leaveToast, setLeaveToast] = useState<{
    resourceType: LeaveShareNotificationPayload['resourceType'];
    resourceLabel: string;
    undoToken: string;
    secondsLeft: number;
    undoing?: boolean;
  } | null>(null);
  const [undoConfirmState, setUndoConfirmState] = useState<{ key: string; text?: string } | null>(null);
  const [languageToast, setLanguageToast] = useState<{ code: AppLanguage; nativeName: string } | null>(null);
  const [supportSentToast, setSupportSentToast] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [isScrolled, setIsScrolled] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [langSubmenuOpen, setLangSubmenuOpen] = useState(false);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [preferences, setPreferences] = useState<UserPreferences>(() => {
    try {
      const savedTheme = localStorage.getItem('ntpexion_theme');
      return {
        ...DEFAULT_USER_PREFERENCES,
        themeMode: savedTheme === 'dark' || savedTheme === 'light' || savedTheme === 'system' ? savedTheme : 'light',
        language,
        notifications: { ...DEFAULT_USER_PREFERENCES.notifications },
      };
    } catch {
      return { ...DEFAULT_USER_PREFERENCES, language };
    }
  });
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  });
  const darkMode =
    preferences.themeMode === 'dark' || (preferences.themeMode === 'system' && systemPrefersDark);
  const userMenuRef = useRef<HTMLDivElement | null>(null);
  const userMenuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const userMenuListRef = useRef<HTMLDivElement | null>(null);
  const langSubmenuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const langOptionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const loadBootstrap = useCallback(async () => {
    try {
      const status = await apiFetch<BootstrapStatus>('/api/auth/bootstrap-status');
      setBootstrapStatus(status);
    } catch {
      setBootstrapStatus({ hasAdmin: false, userCount: 0, subjectCount: 0, examCount: 0 });
    }
  }, []);

  const loadPendingCount = useCallback(async () => {
    if (user?.role !== 'admin') {
      setPendingTeachersCount(0);
      return;
    }
    try {
      const res = await apiFetch<{ pendingCount: number }>('/api/admin/pending-count');
      setPendingTeachersCount(res.pendingCount || 0);
    } catch {
      // Ignore transient errors
    }
  }, [user?.role]);

  const loadSupportUnreadCount = useCallback(async () => {
    if (!user || user.role === 'student') {
      setAdminSupportUnreadCount(0);
      setUserSupportUnreadCount(0);
      return;
    }
    try {
      if (user.role === 'admin') {
        const res = await apiFetch<{ unreadCount: number }>('/api/admin/support/unread-count');
        setAdminSupportUnreadCount(res.unreadCount || 0);
        setUserSupportUnreadCount(0);
      } else {
        const res = await apiFetch<{ unreadCount: number }>('/api/support/unread-count');
        setUserSupportUnreadCount(res.unreadCount || 0);
        setAdminSupportUnreadCount(0);
      }
    } catch {
      // Ignore transient errors
    }
  }, [user]);

  useEffect(() => {
    loadBootstrap();
  }, [loadBootstrap]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemPrefersDark(e.matches);
    setSystemPrefersDark(media.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    document.documentElement.classList.toggle('reduce-motion', preferences.reduceMotion);
    document.documentElement.style.fontSize =
      preferences.fontSize === 'sm' ? '14.5px' : preferences.fontSize === 'lg' ? '17.5px' : '16px';
    try {
      localStorage.setItem('ntpexion_theme', preferences.themeMode);
    } catch {
      // Ignore storage restriction
    }
  }, [darkMode, preferences.themeMode, preferences.fontSize, preferences.reduceMotion]);

  // Keep preferences.language synchronized when LanguageSwitcher changes globally
  useEffect(() => {
    setPreferences((prev) => (prev.language === language ? prev : { ...prev, language }));
  }, [language]);

  useEffect(() => {
    loadPendingCount();
  }, [loadPendingCount, activeNav]);

  useEffect(() => {
    loadSupportUnreadCount();
    if (!user) return;
    const poll = () => {
      if (document.visibilityState === 'hidden') return;
      loadSupportUnreadCount();
    };
    const timer = window.setInterval(poll, 20000);
    window.addEventListener('focus', poll);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', poll);
    };
  }, [user, activeNav, loadSupportUnreadCount]);

  useEffect(() => {
    const onScroll = () => {
      setIsScrolled(window.scrollY > 4);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (!mobileSidebarOpen) return;
    const prevBodyOverflow = document.body.style.overflow;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';

    const media = window.matchMedia('(min-width: 1024px)');
    const onDesktopChange = (e: MediaQueryListEvent) => {
      if (e.matches) setMobileSidebarOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileSidebarOpen(false);
      }
    };
    media.addEventListener('change', onDesktopChange);
    document.addEventListener('keydown', onKeyDown);

    return () => {
      document.body.style.overflow = prevBodyOverflow;
      document.documentElement.style.overflow = prevHtmlOverflow;
      media.removeEventListener('change', onDesktopChange);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [mobileSidebarOpen]);

  useEffect(() => {
    if (!user) return;
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [user?.id, activeNav, activeClassView?.id, reviewAttemptId]);

  useEffect(() => {
    if (user && !canRoleAccessNav(user.role, activeNav)) {
      setActiveNav(getDefaultNavForRole(user.role));
    }
  }, [user, activeNav]);

  useEffect(() => {
    const onPopState = () => {
      const appPath = getAppPathname();
      const reviewId = parseAttemptReviewIdFromPath(appPath);
      if (reviewId) {
        setActiveClassView(null);
        setFreshSubmittedAttemptId(null);
        setReviewAttemptId(reviewId);
        return;
      }
      const classId = parseClassIdFromPath(appPath);
      if (classId) {
        const tab = new URLSearchParams(window.location.search).get('tab') || undefined;
        setActiveClassView({ id: classId, tab, navNonce: Date.now() });
        setFreshSubmittedAttemptId(null);
        setReviewAttemptId(null);
        return;
      }
      setActiveClassView(null);
      setFreshSubmittedAttemptId(null);
      setReviewAttemptId(null);
      if (user) {
        const directExamId = parseDirectExamIdFromLocation();
        if (directExamId) {
          if (user.role === 'teacher') {
            setPendingDirectExamId(null);
            setAccessDeniedNotice(t('errors.ROLE_ROUTE_FORBIDDEN'));
            setActiveNav('teacher_exams');
            window.history.replaceState(null, '', withBasePath('/'));
          } else {
            setPendingDirectExamId(directExamId);
            setActiveNav('student_exams');
            window.history.replaceState(null, '', withBasePath('/'));
          }
          return;
        }
        if (isSchedulePath(appPath)) {
          setActiveNav(user.role === 'student' ? 'student_schedule' : 'teacher_schedule');
          return;
        }
        const routeTab = parseSupportRouteFromPath(appPath);
        if (routeTab) {
          const resolved = resolveSupportTabForRole(routeTab, user.role);
          if (resolved) {
            const tId = parseTicketIdFromSearch(window.location.search);
            if (tId) setPendingSupportTicketId(tId);
            setActiveNav(resolved);
          } else {
            setAccessDeniedNotice(t('errors.ROLE_ROUTE_FORBIDDEN'));
            setActiveNav(getDefaultNavForRole(user.role));
            window.history.replaceState(null, '', withBasePath('/'));
          }
          return;
        }
        if (
          activeNav === 'help_guide' ||
          activeNav === 'user_support' ||
          activeNav === 'admin_support' ||
          activeNav === 'admin_settings' ||
          activeNav === 'admin_logs' ||
          activeNav === 'teacher_schedule' ||
          activeNav === 'student_schedule' ||
          !canRoleAccessNav(user.role, activeNav)
        ) {
          setActiveNav(getDefaultNavForRole(user.role));
        }
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [user, activeNav, t]);

  const navigateToTab = useCallback(
    (tab: NavTab) => {
      if (user && !canRoleAccessNav(user.role, tab)) {
        setAccessDeniedNotice(t('errors.ROLE_ROUTE_FORBIDDEN'));
        return;
      }
      setAccessDeniedNotice(null);
      setFreshSubmittedAttemptId(null);
      setReviewAttemptId(null);
      setActiveClassView(null);
      setActiveNav(tab);
      const nextPath = withBasePath(getPathForNavTab(tab));
      if (window.location.pathname !== nextPath) {
        window.history.pushState(null, '', nextPath);
      }
    },
    [user, t]
  );

  const openClass = useCallback(
    (cls: ClassRoom, targetTab?: string) => {
      setAccessDeniedNotice(null);
      setFreshSubmittedAttemptId(null);
      setReviewAttemptId(null);
      const cleanTab = targetTab ? targetTab.trim() : undefined;
      setActiveClassView({ id: cls.id, name: cls.name, tab: cleanTab, navNonce: Date.now() });
      if (user?.role === 'student') {
        setActiveNav('student_classes');
      } else if (user?.role === 'teacher' || activeNav !== 'student_classes') {
        setActiveNav('teacher_classes');
      }
      const nextUrl = withBasePath(
        cleanTab ? `/lop/${cls.id}?tab=${encodeURIComponent(cleanTab)}` : `/lop/${cls.id}`
      );
      if (`${window.location.pathname}${window.location.search}` !== nextUrl) {
        window.history.pushState(null, '', nextUrl);
      }
    },
    [user?.role, activeNav]
  );

  const handleClassLoaded = useCallback((cls: ClassRoom) => {
    setActiveClassView((prev) => {
      if (!prev || prev.id !== cls.id) return prev;
      if (prev.name === cls.name) return prev;
      return { id: cls.id, name: cls.name };
    });
  }, []);

  const closeClassView = useCallback((targetNav?: NavTab) => {
    setActiveClassView(null);
    if (targetNav) {
      if (user && !canRoleAccessNav(user.role, targetNav)) {
        const fallback = getDefaultNavForRole(user.role);
        setActiveNav(fallback);
        window.history.pushState(null, '', withBasePath(getPathForNavTab(fallback)));
        return;
      }
      setActiveNav(targetNav);
      const nextPath = withBasePath(getPathForNavTab(targetNav));
      if (window.location.pathname !== nextPath) {
        window.history.pushState(null, '', nextPath);
      }
    } else if (getAppPathname().startsWith('/lop/')) {
      window.history.pushState(null, '', withBasePath('/'));
    }
  }, [user]);

  const handleAuthenticated = async (loggedUser: User) => {
    setUser(loggedUser);
    setAccessDeniedNotice(null);
    setJoinStatusNotice(null);
    const parsedPrefs = parseUserPreferences(loggedUser.preferences_json, preferences.themeMode, language);
    if (isSupportedLanguage(parsedPrefs.language)) {
      setLanguage(parsedPrefs.language);
    }
    setPreferences(parsedPrefs);

    const joinCode = pendingJoinCode || parseJoinCodeFromLocation();
    if (joinCode) {
      setPendingJoinCode(null);
      window.history.replaceState(null, '', withBasePath('/'));
      if (loggedUser.role === 'teacher') {
        setAccessDeniedNotice(t('errors.ROLE_ROUTE_FORBIDDEN'));
        setActiveNav('teacher_exams');
        return;
      }
      setActiveNav('student_classes');
      try {
        const res = await apiFetch<{
          pending?: boolean;
          already_pending?: boolean;
          classroom: { id: number; name: string };
        }>('/api/classes/join', {
          method: 'POST',
          body: JSON.stringify({ code: joinCode }),
        });
        setJoinStatusNotice({
          type: res.pending ? 'pending' : 'success',
          text: res.pending
            ? t('classes.student.joinPending', { name: res.classroom.name })
            : t('classes.student.joinSuccessNoCode', { name: res.classroom.name }),
        });
        setShareRefreshKey((k) => k + 1);
        triggerNotificationsRefresh();
      } catch (err) {
        setJoinStatusNotice({
          type: 'error',
          text: translateError(err, 'classes.student.joinFailed'),
        });
      }
      return;
    }

    const appPath = getAppPathname();
    const urlReviewId = parseAttemptReviewIdFromPath(appPath);
    if (urlReviewId) {
      setActiveClassView(null);
      setFreshSubmittedAttemptId(null);
      setReviewAttemptId(urlReviewId);
      setActiveNav(loggedUser.role === 'student' ? 'student_history' : 'teacher_results');
      return;
    }
    const urlClassId = parseClassIdFromPath(appPath);
    if (urlClassId) {
      const tab = new URLSearchParams(window.location.search).get('tab') || undefined;
      setActiveClassView({ id: urlClassId, tab, navNonce: Date.now() });
      setActiveNav(loggedUser.role === 'student' ? 'student_classes' : 'teacher_classes');
      return;
    }
    const directExamId = parseDirectExamIdFromLocation();
    if (directExamId) {
      if (loggedUser.role === 'teacher') {
        setPendingDirectExamId(null);
        setAccessDeniedNotice(t('errors.ROLE_ROUTE_FORBIDDEN'));
        setActiveNav('teacher_exams');
      } else {
        setPendingDirectExamId(directExamId);
        setActiveNav('student_exams');
      }
      window.history.replaceState(null, '', withBasePath('/'));
      return;
    }
    if (isSchedulePath(appPath)) {
      setActiveNav(loggedUser.role === 'student' ? 'student_schedule' : 'teacher_schedule');
      return;
    }
    const routeTab = parseSupportRouteFromPath(appPath);
    if (routeTab) {
      const resolvedTab = resolveSupportTabForRole(routeTab, loggedUser.role);
      if (resolvedTab) {
        const tId = parseTicketIdFromSearch(window.location.search);
        if (tId) setPendingSupportTicketId(tId);
        setActiveNav(resolvedTab);
        const canonicalPath = withBasePath(getPathForNavTab(resolvedTab));
        if (window.location.pathname !== canonicalPath) {
          window.history.replaceState(null, '', canonicalPath);
        }
      } else {
        setAccessDeniedNotice(t('errors.ROLE_ROUTE_FORBIDDEN'));
        setActiveNav(getDefaultNavForRole(loggedUser.role));
        window.history.replaceState(null, '', withBasePath('/'));
      }
      return;
    }
    const rootPath = withBasePath('/');
    if (window.location.pathname !== rootPath) {
      window.history.replaceState(null, '', rootPath);
    }
    setActiveNav(getDefaultNavForRole(loggedUser.role));
  };

  const handleNotificationLink = useCallback(
    (rawLink: string) => {
      if (!user) return;
      const trimmed = String(rawLink || '').trim();
      if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return;

      let parsedUrl: URL;
      try {
        parsedUrl = new URL(trimmed, window.location.origin);
      } catch {
        return;
      }
      if (parsedUrl.origin !== window.location.origin) return;

      const pathname = stripBasePath(parsedUrl.pathname).replace(/\/+$/, '') || '/';
      setAccessDeniedNotice(null);

      const attemptMatch = pathname.match(/^\/ket-qua\/(\d+)$/);
      if (attemptMatch) {
        const attemptId = Number(attemptMatch[1]);
        setActiveClassView(null);
        setFreshSubmittedAttemptId(null);
        setReviewAttemptId(attemptId);
        const targetPath = withBasePath(`/ket-qua/${attemptId}`);
        if (window.location.pathname !== targetPath) {
          window.history.pushState(null, '', targetPath);
        }
        return;
      }

      const examMatch = pathname.match(/^\/de-thi\/(\d+)$/);
      if (examMatch) {
        const examId = Number(examMatch[1]);
        setReviewAttemptId(null);
        setActiveClassView(null);
        if (user.role === 'teacher') {
          setScheduleEditExamId(examId);
          setActiveNav('teacher_exams');
        } else {
          setPendingDirectExamId(examId);
          setActiveNav('student_exams');
        }
        const rootPath = withBasePath('/');
        if (window.location.pathname !== rootPath) {
          window.history.pushState(null, '', rootPath);
        }
        return;
      }

      const classMatch = pathname.match(/^\/lop\/(\d+)$/);
      if (classMatch) {
        const targetTab = parsedUrl.searchParams.get('tab') || undefined;
        openClass({ id: Number(classMatch[1]), name: '', teacher_id: 0 }, targetTab);
        return;
      }

      if (isSchedulePath(pathname)) {
        navigateToTab(user.role === 'student' ? 'student_schedule' : 'teacher_schedule');
        return;
      }

      const routeTab = parseSupportRouteFromPath(pathname);
      if (routeTab) {
        const resolved = resolveSupportTabForRole(routeTab, user.role);
        if (resolved) {
          const ticketId = parseTicketIdFromSearch(parsedUrl.search);
          if (ticketId) setPendingSupportTicketId(ticketId);
          setReviewAttemptId(null);
          setActiveClassView(null);
          setActiveNav(resolved);
          const canonicalPath = withBasePath(getPathForNavTab(resolved));
          const nextUrl = ticketId ? `${canonicalPath}?ticketId=${ticketId}` : canonicalPath;
          window.history.pushState(null, '', nextUrl);
        } else {
          setAccessDeniedNotice(t('errors.ROLE_ROUTE_FORBIDDEN'));
        }
        return;
      }

      navigateToTab(getDefaultNavForRole(user.role));
    },
    [user, openClass, navigateToTab, t]
  );

  const handleLogout = () => {
    apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setAuthToken(null);
    setUser(null);
    setActiveNav('student_overview');
    setPendingTeachersCount(0);
    setAdminSupportUnreadCount(0);
    setUserSupportUnreadCount(0);
    setPendingSupportTicketId(null);
    setActiveAttemptId(null);
    setFreshSubmittedAttemptId(null);
    setReviewAttemptId(null);
    setActiveClassView(null);
    setAccessDeniedNotice(null);
    setJoinStatusNotice(null);
    setLeaveToast(null);
    setUndoConfirmState(null);
    setLanguageToast(null);
    setSupportSentToast(false);
    setUserMenuOpen(false);
    setLangSubmenuOpen(false);
    setMobileSidebarOpen(false);
    setProfileModalOpen(false);
    const rootPath = withBasePath('/');
    if (window.location.pathname !== rootPath) {
      window.history.pushState(null, '', rootPath);
    }
    loadBootstrap();
  };

  const handleHeaderLanguageChange = (nextLang: AppLanguage) => {
    const nextPrefs: UserPreferences = { ...preferences, language: nextLang };
    setPreferences(nextPrefs);
    if (user) {
      apiFetch<{ user: User }>('/api/auth/preferences', {
        method: 'PUT',
        body: JSON.stringify({ preferences: nextPrefs }),
      })
        .then((res) => {
          if (res?.user) setUser(res.user);
        })
        .catch(() => {});
    }
  };

  const handlePreviewPreferences = (nextPrefs: UserPreferences) => {
    setPreferences(nextPrefs);
    if (isSupportedLanguage(nextPrefs.language) && nextPrefs.language !== language) {
      setLanguage(nextPrefs.language);
    }
  };

  const handlePreferencesSaved = (savedPrefs: UserPreferences) => {
    setPreferences(savedPrefs);
    if (isSupportedLanguage(savedPrefs.language) && savedPrefs.language !== language) {
      setLanguage(savedPrefs.language);
    }
  };

  const handleSelectAccountLanguage = (nextLang: AppLanguage, nativeName: string) => {
    setLanguage(nextLang);
    handleHeaderLanguageChange(nextLang);
    setLangSubmenuOpen(false);
    setUserMenuOpen(false);
    setLanguageToast({ code: nextLang, nativeName });
  };

  useEffect(() => {
    if (!userMenuOpen) {
      setLangSubmenuOpen(false);
      return;
    }
    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(event.target as Node)) {
        setLangSubmenuOpen(false);
        setUserMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (langSubmenuOpen) {
          setLangSubmenuOpen(false);
          langSubmenuTriggerRef.current?.focus();
        } else {
          setUserMenuOpen(false);
          userMenuTriggerRef.current?.focus();
        }
      }
    };
    const handleFocusIn = (event: FocusEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(event.target as Node)) {
        setLangSubmenuOpen(false);
        setUserMenuOpen(false);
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
  }, [userMenuOpen, langSubmenuOpen]);

  useEffect(() => {
    if (!mobileSidebarOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setMobileSidebarOpen(false);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    const prevOverflow = document.body.style.overflow;
    if (window.innerWidth < 1024) {
      document.body.style.overflow = 'hidden';
    }
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [mobileSidebarOpen]);

  const handleMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const activeEl = document.activeElement as HTMLElement | null;
    const isLangTrigger = activeEl === langSubmenuTriggerRef.current;
    const isInsideLangSubmenu = Boolean(activeEl?.closest('#account-language-submenu'));

    if (event.key === 'ArrowRight' && isLangTrigger) {
      event.preventDefault();
      if (!langSubmenuOpen) {
        setLangSubmenuOpen(true);
      }
      const selectedIdx = Math.max(
        0,
        SUPPORTED_LANGUAGES.findIndex((item) => item.code === language)
      );
      window.setTimeout(() => {
        langOptionRefs.current[selectedIdx]?.focus();
      }, 20);
      return;
    }

    if (event.key === 'ArrowLeft' && (isInsideLangSubmenu || (isLangTrigger && langSubmenuOpen))) {
      event.preventDefault();
      setLangSubmenuOpen(false);
      langSubmenuTriggerRef.current?.focus();
      return;
    }

    const items = Array.from(
      userMenuListRef.current?.querySelectorAll<HTMLButtonElement>('[data-menu-nav="true"]') || []
    ).filter((btn) => !btn.disabled && (langSubmenuOpen || !btn.closest('#account-language-submenu')));
    if (items.length === 0) return;
    const currentIdx = items.indexOf(activeEl as HTMLButtonElement);

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      const nextIdx = currentIdx >= 0 ? (currentIdx + 1) % items.length : 0;
      items[nextIdx]?.focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      const prevIdx = currentIdx >= 0 ? (currentIdx - 1 + items.length) % items.length : items.length - 1;
      items[prevIdx]?.focus();
    } else if (event.key === 'Home') {
      event.preventDefault();
      items[0]?.focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      items[items.length - 1]?.focus();
    }
  };

  useEffect(() => {
    if (!leaveToast || leaveToast.undoing) return;
    const timer = window.setInterval(() => {
      setLeaveToast((prev) => {
        if (!prev) return null;
        if (prev.secondsLeft <= 1) return null;
        return { ...prev, secondsLeft: prev.secondsLeft - 1 };
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [leaveToast?.undoToken, leaveToast?.undoing]);

  useEffect(() => {
    if (!undoConfirmState) return;
    const timer = window.setTimeout(() => setUndoConfirmState(null), 3000);
    return () => window.clearTimeout(timer);
  }, [undoConfirmState]);

  useEffect(() => {
    if (!languageToast) return;
    const timer = window.setTimeout(() => setLanguageToast(null), 2800);
    return () => window.clearTimeout(timer);
  }, [languageToast]);

  useEffect(() => {
    if (!supportSentToast) return;
    const timer = window.setTimeout(() => setSupportSentToast(false), 3200);
    return () => window.clearTimeout(timer);
  }, [supportSentToast]);

  const handleShareLeft = useCallback((payload: LeaveShareNotificationPayload) => {
    setUndoConfirmState(null);
    setLeaveToast({
      resourceType: payload.resourceType,
      resourceLabel: payload.resourceLabel,
      undoToken: payload.undoToken,
      secondsLeft: 5,
    });
  }, []);

  const handleUndoLeaveShare = useCallback(async () => {
    if (!leaveToast || leaveToast.undoing) return;
    const token = leaveToast.undoToken;
    setLeaveToast((prev) => (prev ? { ...prev, undoing: true } : null));
    try {
      await apiFetch('/api/shares/self/undo', {
        method: 'POST',
        body: JSON.stringify({ undo_token: token }),
      });
      setLeaveToast(null);
      setShareRefreshKey((k) => k + 1);
      setUndoConfirmState({ key: 'header.undoLeaveSuccess' });
    } catch (err) {
      setLeaveToast(null);
      setUndoConfirmState({ key: 'header.undoLeaveError', text: translateError(err, 'header.undoLeaveError') });
    }
  }, [leaveToast, translateError]);

  const currentPageLabel = (() => {
    if (!user) return '';
    if (reviewAttemptId !== null) return t('header.attemptReview');
    if (activeClassView !== null) {
      return activeClassView.name || t('header.classFallback', { id: activeClassView.id });
    }
    if (
      activeNav === 'admin_users' ||
      activeNav === 'admin_subjects' ||
      activeNav === 'admin_settings' ||
      activeNav === 'admin_backup' ||
      activeNav === 'admin_logs' ||
      activeNav === 'admin_support' ||
      activeNav === 'teacher_exams' ||
      activeNav === 'teacher_schedule' ||
      activeNav === 'teacher_results' ||
      activeNav === 'teacher_classes' ||
      activeNav === 'student_overview' ||
      activeNav === 'student_exams' ||
      activeNav === 'student_schedule' ||
      activeNav === 'student_classes' ||
      activeNav === 'student_materials' ||
      activeNav === 'student_history' ||
      activeNav === 'help_guide' ||
      activeNav === 'user_support'
    ) {
      return t(`sidebar.items.${activeNav}`);
    }
    return user.role === 'student' ? t('sidebar.items.student_overview') : t('sidebar.items.teacher_exams');
  })();

  useEffect(() => {
    if (!user) {
      const metaTitle = t('meta.title');
      if (metaTitle) document.title = metaTitle;
      return;
    }
    document.title = currentPageLabel ? `${currentPageLabel} — NTPEXION` : 'NTPEXION';
  }, [user, currentPageLabel, language, t]);

  if (!bootstrapStatus) {
    return (
      <div className="min-h-screen bg-[#F7FAFC] flex flex-col items-center justify-center gap-3 p-6">
        <BrandLogo size="md" showSubtitle />
        <p className="text-sm text-[#4B5563]">{t('common.loadingWorkspace')}</p>
      </div>
    );
  }

  if (!user) {
    return <AuthScreen bootstrapStatus={bootstrapStatus} onAuthenticated={handleAuthenticated} />;
  }

  if (activeAttemptId !== null) {
    return (
      <ExamWorkspace
        attemptId={activeAttemptId}
        onFinished={(finishedId, meta) => {
          setActiveAttemptId(null);
          setFreshSubmittedAttemptId(
            meta?.justSubmitted && user.role === 'student' ? finishedId : null
          );
          setReviewAttemptId(finishedId);
        }}
        onExit={() => setActiveAttemptId(null)}
      />
    );
  }

  const roleLabel = t(`common.roles.${user.role}`);

  const navGroups: Array<{
    title: string;
    items: Array<{ id: NavTab; label: string; icon: React.ReactNode }>;
  }> = [];

  if (user.role === 'admin') {
    navGroups.push({
      title: t('sidebar.groups.admin'),
      items: [
        { id: 'admin_users', label: t('sidebar.items.admin_users'), icon: <Shield className="w-4 h-4" /> },
        { id: 'admin_subjects', label: t('sidebar.items.admin_subjects'), icon: <BookOpen className="w-4 h-4" /> },
        { id: 'admin_settings', label: t('sidebar.items.admin_settings'), icon: <SlidersHorizontal className="w-4 h-4" /> },
        { id: 'admin_backup', label: t('sidebar.items.admin_backup'), icon: <Database className="w-4 h-4" /> },
        { id: 'admin_logs', label: t('sidebar.items.admin_logs'), icon: <ScrollText className="w-4 h-4" /> },
        { id: 'admin_support', label: t('sidebar.items.admin_support'), icon: <Inbox className="w-4 h-4" /> },
      ],
    });
  }

  if (user.role === 'admin' || user.role === 'teacher') {
    navGroups.push({
      title: t('sidebar.groups.teaching'),
      items: [
        { id: 'teacher_exams', label: t('sidebar.items.teacher_exams'), icon: <ClipboardList className="w-4 h-4" /> },
        { id: 'teacher_schedule', label: t('sidebar.items.teacher_schedule'), icon: <CalendarDays className="w-4 h-4" /> },
        { id: 'teacher_results', label: t('sidebar.items.teacher_results'), icon: <BarChart3 className="w-4 h-4" /> },
        { id: 'teacher_classes', label: t('sidebar.items.teacher_classes'), icon: <Users className="w-4 h-4" /> },
      ],
    });
  }

  if (user.role === 'admin' || user.role === 'student') {
    navGroups.push({
      title: t('sidebar.groups.student'),
      items: [
        { id: 'student_overview', label: t('sidebar.items.student_overview'), icon: <LayoutDashboard className="w-4 h-4" /> },
        { id: 'student_exams', label: t('sidebar.items.student_exams'), icon: <ClipboardList className="w-4 h-4" /> },
        { id: 'student_schedule', label: t('sidebar.items.student_schedule'), icon: <CalendarDays className="w-4 h-4" /> },
        { id: 'student_classes', label: t('sidebar.items.student_classes'), icon: <Users className="w-4 h-4" /> },
        { id: 'student_materials', label: t('sidebar.items.student_materials'), icon: <FileText className="w-4 h-4" /> },
        { id: 'student_history', label: t('sidebar.items.student_history'), icon: <History className="w-4 h-4" /> },
      ],
    });
  }

  if (user.role === 'teacher') {
    navGroups.push({
      title: t('sidebar.groups.help'),
      items: [
        { id: 'help_guide', label: t('sidebar.items.help_guide'), icon: <HelpCircle className="w-4 h-4" /> },
        { id: 'user_support', label: t('sidebar.items.user_support'), icon: <MessageSquare className="w-4 h-4" /> },
      ],
    });
  }

  const activeLabel =
    navGroups.flatMap((g) => g.items).find((item) => item.id === activeNav)?.label ||
    (user.role === 'student' ? t('sidebar.items.student_overview') : t('sidebar.items.teacher_exams'));

  const leaveToastMessage = leaveToast
    ? leaveToast.resourceType === 'class'
      ? t('header.leaveClassToast', { name: leaveToast.resourceLabel })
      : leaveToast.resourceType === 'exam'
        ? t('header.leaveExamToast', { name: leaveToast.resourceLabel })
        : t('header.leaveMaterialToast', { name: leaveToast.resourceLabel })
    : '';

  return (
    <div className="min-h-dvh bg-[#F7FAFC] dark:bg-slate-950 text-[#1F2937] dark:text-slate-100 flex flex-col lg:flex-row">
      {/* Mobile/Tablet Drawer Backdrop */}
      <div
        aria-hidden="true"
        onClick={() => setMobileSidebarOpen(false)}
        className={`fixed inset-0 z-40 bg-slate-900/45 lg:hidden touch-none transition-opacity duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          mobileSidebarOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
      />

      {/* Sidebar: Drawer on mobile/tablet (< lg), Sticky full-height on desktop (lg+) */}
      <aside
        id="app-sidebar"
        className={`bg-white dark:bg-slate-900 border-r border-slate-200/80 dark:border-slate-800 flex flex-col shrink-0 fixed inset-y-0 left-0 z-50 h-[100dvh] w-[276px] max-w-[85vw] transform-gpu will-change-transform transition-[transform,width,box-shadow] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          mobileSidebarOpen
            ? 'translate-x-0 shadow-2xl pointer-events-auto'
            : '-translate-x-full shadow-none pointer-events-none lg:pointer-events-auto'
        } lg:sticky lg:top-0 lg:bottom-auto lg:z-20 lg:self-start lg:translate-x-0 lg:shadow-none lg:max-w-none ${
          sidebarCollapsed ? 'lg:w-[84px]' : 'lg:w-[276px]'
        }`}
      >
        <div
          className={`shrink-0 border-b border-[#C9A961]/25 flex items-center gap-2 ${
            sidebarCollapsed
              ? 'px-5 py-4 justify-between lg:px-4 lg:flex-col lg:justify-center'
              : 'px-5 py-4 justify-between'
          }`}
        >
          <div className="min-w-0">
            <div className="lg:hidden">
              <BrandLogo size="sm" showSubtitle />
            </div>
            <div className="hidden lg:block">
              <BrandLogo size="sm" showSubtitle={!sidebarCollapsed} collapsed={sidebarCollapsed} />
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileSidebarOpen(false)}
            className="lg:hidden p-1.5 rounded-lg text-[#1E3A5F]/65 hover:text-[#1E3A5F] hover:bg-slate-100 shrink-0"
            title={t('sidebar.closeMenu')}
            aria-label={t('sidebar.closeMenu')}
          >
            <X className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setSidebarCollapsed((v) => !v)}
            className="hidden lg:inline-flex p-1.5 rounded-lg text-[#1E3A5F]/65 hover:text-[#1E3A5F] hover:bg-slate-100 shrink-0"
            title={sidebarCollapsed ? t('sidebar.expand') : t('sidebar.collapse')}
            aria-label={sidebarCollapsed ? t('sidebar.expand') : t('sidebar.collapse')}
          >
            {sidebarCollapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
          </button>
        </div>

        <nav
          className={`flex-1 min-h-0 overflow-y-auto overscroll-contain sidebar-scroll ${
            sidebarCollapsed ? 'p-4 lg:p-3 lg:px-2.5 space-y-6 lg:space-y-5' : 'p-4 space-y-6'
          }`}
        >
          {navGroups.map((group) => (
            <div key={group.title}>
              <p
                className={`px-3 mb-2 text-xs font-bold text-[#1E3A5F]/65 ${
                  sidebarCollapsed ? 'lg:hidden' : ''
                }`}
              >
                {group.title}
              </p>
              <div className="space-y-1">
                {group.items.map((item) => {
                  const isActive =
                    reviewAttemptId === null && activeClassView === null && activeNav === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      title={sidebarCollapsed ? item.label : undefined}
                      onClick={() => {
                        setFreshSubmittedAttemptId(null);
                        setReviewAttemptId(null);
                        closeClassView(item.id);
                        setMobileSidebarOpen(false);
                      }}
                      className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-2xl text-[14px] transition-all whitespace-nowrap ${
                        sidebarCollapsed ? 'lg:justify-center lg:px-2' : ''
                      } ${
                        isActive
                          ? 'bg-[#EFF6FF] dark:bg-blue-950/70 text-[#2563EB] dark:text-blue-400 font-bold shadow-[inset_0_0_0_1px_rgba(37,99,235,0.2)]'
                          : 'text-[#4B5563] dark:text-slate-300 font-medium hover:bg-slate-100/80 dark:hover:bg-slate-800/80 hover:text-[#1E3A5F] dark:hover:text-white'
                      }`}
                    >
                      <span className="relative shrink-0">
                        {item.icon}
                        {sidebarCollapsed &&
                          item.id === 'admin_users' &&
                          pendingTeachersCount > 0 && (
                            <span className="hidden lg:flex absolute -top-1.5 -right-1.5 min-w-[16px] h-4 px-1 items-center justify-center rounded-full bg-amber-500 text-white text-[9px] font-mono font-bold ring-2 ring-white dark:ring-slate-900">
                              {pendingTeachersCount > 99 ? '99+' : pendingTeachersCount}
                            </span>
                          )}
                        {sidebarCollapsed &&
                          item.id === 'admin_support' &&
                          adminSupportUnreadCount > 0 && (
                            <span className="hidden lg:flex absolute -top-1.5 -right-2 min-w-[18px] h-[18px] px-1 items-center justify-center rounded-full bg-rose-600 text-white text-[10px] font-mono font-bold leading-none ring-2 ring-white dark:ring-slate-900">
                              {adminSupportUnreadCount > 99 ? '99+' : adminSupportUnreadCount}
                            </span>
                          )}
                        {sidebarCollapsed &&
                          item.id === 'user_support' &&
                          userSupportUnreadCount > 0 && (
                            <span className="hidden lg:flex absolute -top-1.5 -right-2 min-w-[18px] h-[18px] px-1 items-center justify-center rounded-full bg-rose-600 text-white text-[10px] font-mono font-bold leading-none ring-2 ring-white dark:ring-slate-900">
                              {userSupportUnreadCount > 99 ? '99+' : userSupportUnreadCount}
                            </span>
                          )}
                      </span>
                      <span className={`truncate flex-1 text-left ${sidebarCollapsed ? 'lg:hidden' : ''}`}>
                        {item.label}
                      </span>
                      {item.id === 'admin_users' && pendingTeachersCount > 0 && (
                        <span
                          className={`px-2 py-0.5 text-[11px] font-mono font-bold tabular-nums bg-[#FBF6EA] text-[#1E3A5F] border border-[#C9A961]/60 rounded-lg ${
                            sidebarCollapsed ? 'lg:hidden' : ''
                          }`}
                        >
                          {pendingTeachersCount}
                        </span>
                      )}
                      {item.id === 'admin_support' && (
                        <span
                          aria-label={t('header.supportUnreadAria', { count: adminSupportUnreadCount })}
                          className={`inline-flex items-center justify-center min-w-[22px] px-2 py-0.5 text-[11px] font-mono font-bold tabular-nums rounded-full ${
                            adminSupportUnreadCount > 0
                              ? 'bg-rose-600 text-white shadow-xs'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                          } ${sidebarCollapsed ? 'lg:hidden' : ''}`}
                        >
                          {adminSupportUnreadCount}
                        </span>
                      )}
                      {item.id === 'user_support' && userSupportUnreadCount > 0 && (
                        <span
                          aria-label={t('header.supportUnreadAria', { count: userSupportUnreadCount })}
                          className={`px-2 py-0.5 text-[11px] font-mono font-bold tabular-nums bg-rose-600 text-white rounded-full ${
                            sidebarCollapsed ? 'lg:hidden' : ''
                          }`}
                        >
                          {userSupportUnreadCount}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header
          className={`sticky top-0 z-30 sticky-header-surface bg-white/90 dark:bg-slate-900/90 backdrop-blur-md border-b px-4 sm:px-6 py-3 flex items-center justify-between gap-3 sm:gap-4 transition-shadow duration-200 ${
            isScrolled
              ? 'sticky-header-scrolled border-slate-200/95 dark:border-slate-800 shadow-[0_6px_24px_-8px_rgba(30,58,95,0.12)]'
              : 'border-slate-200/80 dark:border-slate-800 shadow-none'
          }`}
        >
          <div className="min-w-0 flex-1 text-sm text-[#4B5563] dark:text-slate-300 flex items-center gap-2">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              aria-label={t('sidebar.openMenu')}
              title={t('sidebar.openMenu')}
              aria-expanded={mobileSidebarOpen}
              aria-controls="app-sidebar"
              className="lg:hidden p-2 -ml-1 rounded-xl border border-slate-200/80 dark:border-slate-700 bg-[#F8FAFC] dark:bg-slate-800 hover:bg-[#EFF6FF] hover:border-[#2563EB]/30 text-[#1E3A5F] dark:text-slate-200 hover:text-[#2563EB] active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]/40 transition-all duration-150 shrink-0"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="min-w-0 flex-1 flex items-center flex-wrap">
              <span className="font-display font-extrabold tracking-[0.03em] text-[#1E3A5F] dark:text-white">
                NTP<span className="text-[#2563EB] dark:text-blue-400">EXION</span>
              </span>
              <span aria-hidden="true" className="mx-2 text-[#C9A961]">/</span>
              {reviewAttemptId !== null ? (
                <span className="font-bold text-[#1E3A5F] dark:text-white truncate">{t('header.attemptReview')}</span>
              ) : activeClassView !== null ? (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      closeClassView(
                        user.role === 'student' || activeNav === 'student_classes'
                          ? 'student_classes'
                          : 'teacher_classes'
                      )
                    }
                    className="hover:text-[#2563EB] hover:underline font-medium"
                  >
                    {user.role === 'student' || activeNav === 'student_classes'
                      ? t('sidebar.items.student_classes')
                      : t('sidebar.items.teacher_classes')}
                  </button>
                  <span aria-hidden="true" className="mx-2 text-slate-300 dark:text-slate-600">/</span>
                  <span className="font-bold text-[#1F2937] dark:text-white truncate">
                    {activeClassView.name || t('header.classFallback', { id: activeClassView.id })}
                  </span>
                </>
              ) : (
                <span className="font-bold text-[#1F2937] dark:text-white truncate">{activeLabel}</span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3.5 shrink-0">
            <div className="flex items-center gap-2 shrink-0">
              <NotificationBell userId={user.id} onNavigateLink={handleNotificationLink} />
              <button
                type="button"
                onClick={() => {
                  const nextTheme = darkMode ? 'light' : 'dark';
                  const nextPrefs: UserPreferences = { ...preferences, themeMode: nextTheme };
                  setPreferences(nextPrefs);
                  apiFetch('/api/auth/preferences', {
                    method: 'PUT',
                    body: JSON.stringify({ preferences: nextPrefs }),
                  }).catch(() => {});
                }}
                aria-label={darkMode ? t('header.switchToLight') : t('header.switchToDark')}
                title={darkMode ? t('header.switchToLight') : t('header.switchToDark')}
                className="w-8 h-8 rounded-full border border-slate-200/80 dark:border-slate-700 bg-[#F8FAFC] dark:bg-slate-800 hover:bg-[#EFF6FF] dark:hover:bg-slate-700 hover:border-[#2563EB]/30 text-[#4B5563] dark:text-slate-200 hover:text-[#1E3A5F] dark:hover:text-white flex items-center justify-center transition-colors duration-150 shrink-0"
              >
                {darkMode ? (
                  <Sun className="w-4 h-4 text-amber-400" strokeWidth={1.75} />
                ) : (
                  <Moon className="w-4 h-4" strokeWidth={1.75} />
                )}
              </button>
            </div>

            <div className="relative" ref={userMenuRef}>
              <button
                ref={userMenuTriggerRef}
                type="button"
                onClick={() => setUserMenuOpen((prev) => !prev)}
                aria-expanded={userMenuOpen}
                aria-haspopup="menu"
                aria-label={t('header.userAccountAria')}
                title={`${user.full_name} (${user.username} · ${roleLabel})`}
                className={`relative inline-flex items-center justify-center p-0.5 rounded-full transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] ${
                  userMenuOpen
                    ? 'ring-2 ring-[#2563EB] bg-[#EFF6FF]'
                    : 'hover:ring-2 hover:ring-[#2563EB]/30 hover:scale-[1.03]'
                }`}
              >
                <span className="relative shrink-0">
                  <UserAvatar
                    fullName={user.full_name}
                    username={user.username}
                    avatarUrl={user.avatar_url}
                    className="w-8 h-8"
                    textClassName="text-xs"
                  />
                  {user.role === 'teacher' && userSupportUnreadCount > 0 && (
                    <span
                      aria-label={t('header.supportUnreadAria', { count: userSupportUnreadCount })}
                      className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-rose-600 ring-2 ring-white"
                    />
                  )}
                </span>
              </button>

              {userMenuOpen && (
                <div
                  ref={userMenuListRef}
                  role="menu"
                  aria-label={t('header.userMenuAria')}
                  onKeyDown={handleMenuKeyDown}
                  className="absolute right-0 mt-2 w-[268px] max-w-[calc(100vw-1.5rem)] max-h-[calc(100dvh-5.5rem)] overflow-y-auto sidebar-scroll bg-white rounded-2xl border border-slate-200/80 shadow-lg p-1.5 z-50 animate-fade-up"
                >
                  <div className="px-2.5 py-2 mb-1 border-b border-slate-100 flex items-center gap-2.5">
                    <UserAvatar
                      fullName={user.full_name}
                      username={user.username}
                      avatarUrl={user.avatar_url}
                      className="w-8 h-8"
                      textClassName="text-xs"
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-[#1E3A5F] leading-tight truncate">{user.full_name}</p>
                      <p className="text-[11px] text-[#4B5563] leading-tight truncate">
                        {user.username} · {roleLabel}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    role="menuitem"
                    data-menu-nav="true"
                    onClick={() => {
                      setUserMenuOpen(false);
                      setProfileModalOpen(true);
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 text-sm font-semibold text-[#4B5563] hover:bg-[#EFF6FF] hover:text-[#1E3A5F] hover:font-bold focus-visible:outline-none focus-visible:bg-[#EFF6FF] focus-visible:text-[#1E3A5F] focus-visible:ring-2 focus-visible:ring-[#2563EB]/30 rounded-xl transition-all duration-150 text-left"
                  >
                    <UserIcon className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                    <span>{t('header.profile')}</span>
                  </button>

                  {(() => {
                    const activeLangItem =
                      SUPPORTED_LANGUAGES.find((item) => item.code === language) || SUPPORTED_LANGUAGES[0];
                    return (
                      <div>
                        <button
                          ref={langSubmenuTriggerRef}
                          type="button"
                          role="menuitem"
                          data-menu-nav="true"
                          aria-haspopup="menu"
                          aria-expanded={langSubmenuOpen}
                          aria-controls="account-language-submenu"
                          aria-label={`${t('language.label')}: ${activeLangItem.nativeName}`}
                          onClick={() => setLangSubmenuOpen((prev) => !prev)}
                          className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-sm font-semibold rounded-xl transition-all duration-150 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]/30 ${
                            langSubmenuOpen
                              ? 'bg-[#EFF6FF] text-[#1E3A5F] font-bold'
                              : 'text-[#4B5563] hover:bg-[#EFF6FF] hover:text-[#1E3A5F] hover:font-bold'
                          }`}
                        >
                          <span className="inline-flex items-center gap-2.5 min-w-0">
                            <Globe className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                            <span className="truncate">{t('language.label')}</span>
                          </span>
                          <span className="inline-flex items-center gap-1.5 shrink-0">
                            <FlagIcon code={activeLangItem.code} />
                            <span className="text-xs font-medium text-[#4B5563] max-w-[78px] truncate">
                              {activeLangItem.nativeName}
                            </span>
                            <ChevronDown
                              className={`w-3.5 h-3.5 text-[#4B5563] transition-transform duration-200 ${
                                langSubmenuOpen ? 'rotate-180 text-[#2563EB]' : ''
                              }`}
                            />
                          </span>
                        </button>

                        <div
                          id="account-language-submenu"
                          role="menu"
                          aria-label={t('language.menuAria')}
                          aria-hidden={!langSubmenuOpen}
                          className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
                            langSubmenuOpen ? 'grid-rows-[1fr] opacity-100 mt-1' : 'grid-rows-[0fr] opacity-0'
                          }`}
                        >
                          <div className="overflow-hidden">
                            <div className="ml-3 pl-2.5 border-l-2 border-slate-200/80 space-y-0.5 py-0.5">
                              {SUPPORTED_LANGUAGES.map((item, idx) => {
                                const selected = item.code === language;
                                return (
                                  <button
                                    key={item.code}
                                    ref={(el) => {
                                      langOptionRefs.current[idx] = el;
                                    }}
                                    type="button"
                                    role="menuitemradio"
                                    aria-checked={selected}
                                    data-menu-nav="true"
                                    tabIndex={langSubmenuOpen ? 0 : -1}
                                    disabled={!langSubmenuOpen}
                                    onClick={() => handleSelectAccountLanguage(item.code, item.nativeName)}
                                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl text-xs sm:text-[13px] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]/30 ${
                                      selected
                                        ? 'bg-[#EFF6FF] text-[#2563EB] font-bold'
                                        : 'text-[#374151] font-medium hover:bg-slate-100 hover:text-[#1E3A5F]'
                                    }`}
                                  >
                                    <span className="inline-flex items-center gap-2 min-w-0">
                                      <FlagIcon code={item.code} />
                                      <span className="truncate">{item.nativeName}</span>
                                    </span>
                                    {selected && (
                                      <Check className="w-3.5 h-3.5 text-[#2563EB] shrink-0" strokeWidth={2.25} />
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                  {user.role !== 'student' && (
                    <button
                      type="button"
                      role="menuitem"
                      data-menu-nav="true"
                      onClick={() => {
                        setUserMenuOpen(false);
                        navigateToTab(user.role === 'admin' ? 'admin_support' : 'user_support');
                      }}
                      className="w-full flex items-center justify-between gap-2 px-3 py-2 text-sm font-semibold text-[#4B5563] hover:bg-[#EFF6FF] hover:text-[#1E3A5F] hover:font-bold focus-visible:outline-none focus-visible:bg-[#EFF6FF] focus-visible:text-[#1E3A5F] focus-visible:ring-2 focus-visible:ring-[#2563EB]/30 rounded-xl transition-all duration-150 text-left"
                    >
                      <span className="inline-flex items-center gap-2.5 min-w-0">
                        <HelpCircle className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                        <span className="truncate">{t('header.support')}</span>
                      </span>
                      {user.role === 'admin' && adminSupportUnreadCount > 0 && (
                        <span className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 text-[11px] font-mono font-bold tabular-nums bg-rose-600 text-white rounded-full shrink-0">
                          {adminSupportUnreadCount}
                        </span>
                      )}
                      {user.role === 'teacher' && userSupportUnreadCount > 0 && (
                        <span
                          aria-label={t('header.supportUnreadAria', { count: userSupportUnreadCount })}
                          className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 text-[11px] font-mono font-bold tabular-nums bg-rose-600 text-white rounded-full shrink-0"
                        >
                          {userSupportUnreadCount}
                        </span>
                      )}
                    </button>
                  )}

                  <div role="separator" className="my-1.5 border-t border-slate-200/80" />

                  <button
                    type="button"
                    role="menuitem"
                    data-menu-nav="true"
                    onClick={() => {
                      setUserMenuOpen(false);
                      handleLogout();
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 text-sm font-semibold text-rose-600 hover:text-rose-700 hover:bg-rose-50 hover:font-bold focus-visible:outline-none focus-visible:bg-rose-50 focus-visible:text-rose-700 focus-visible:ring-2 focus-visible:ring-rose-300 rounded-xl transition-all duration-150 text-left"
                  >
                    <LogOut className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                    <span>{t('header.logout')}</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="flex-1 p-5 sm:p-7 max-w-[1220px] w-full animate-fade-up">
          {accessDeniedNotice && (
            <div className="mb-5 p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-sm text-amber-900 flex items-center justify-between gap-3">
              <span>{accessDeniedNotice}</span>
              <button
                type="button"
                onClick={() => setAccessDeniedNotice(null)}
                className="p-1 text-amber-700 hover:text-amber-950 rounded"
                aria-label={t('common.close')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
          {joinStatusNotice && (
            <div
              className={`mb-5 p-3.5 rounded-xl border text-sm flex items-center justify-between gap-3 ${
                joinStatusNotice.type === 'error'
                  ? 'bg-red-50 border-red-200 text-red-800'
                  : joinStatusNotice.type === 'pending'
                    ? 'bg-amber-50 border-amber-200 text-amber-900'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-800'
              }`}
            >
              <span>{joinStatusNotice.text}</span>
              <button
                type="button"
                onClick={() => setJoinStatusNotice(null)}
                className="p-1 opacity-70 hover:opacity-100 rounded"
                aria-label={t('common.close')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
          {reviewAttemptId !== null ? (
            <AttemptReview
              attemptId={reviewAttemptId}
              currentUserRole={user.role}
              currentUserId={user.id}
              isJustSubmitted={freshSubmittedAttemptId === reviewAttemptId}
              onConsumeJustSubmitted={() =>
                setFreshSubmittedAttemptId((prev) => (prev === reviewAttemptId ? null : prev))
              }
              onBack={() => {
                setFreshSubmittedAttemptId(null);
                setReviewAttemptId(null);
              }}
            />
          ) : activeClassView !== null ? (
            <ClassDetailPage
              classId={activeClassView.id}
              requestedTab={activeClassView.tab}
              navNonce={activeClassView.navNonce}
              currentUser={user}
              onBack={() =>
                closeClassView(
                  user.role === 'student' || activeNav === 'student_classes'
                    ? 'student_classes'
                    : 'teacher_classes'
                )
              }
              onClassLoaded={handleClassLoaded}
              onClassDeleted={() =>
                closeClassView(user.role === 'student' ? 'student_classes' : 'teacher_classes')
              }
              onLeftSharedClass={(payload) => {
                closeClassView('teacher_classes');
                handleShareLeft(payload);
              }}
              onStartAttempt={(id) => setActiveAttemptId(id)}
              onReviewAttempt={(id) => setReviewAttemptId(id)}
            />
          ) : activeNav === 'admin_users' && user.role === 'admin' ? (
            <AdminPortal key={user.id} activeTab="users" currentUserId={user.id} onUsersChanged={loadPendingCount} />
          ) : activeNav === 'admin_subjects' && user.role === 'admin' ? (
            <AdminPortal key={user.id} activeTab="subjects" currentUserId={user.id} onUsersChanged={loadPendingCount} />
          ) : activeNav === 'admin_settings' && user.role === 'admin' ? (
            <AdminPortal key={user.id} activeTab="settings" currentUserId={user.id} onUsersChanged={loadPendingCount} />
          ) : activeNav === 'admin_backup' && user.role === 'admin' ? (
            <AdminPortal key={user.id} activeTab="backup" currentUserId={user.id} onUsersChanged={loadPendingCount} />
          ) : activeNav === 'admin_logs' && user.role === 'admin' ? (
            <AdminActivityLogsPage key={user.id} />
          ) : activeNav === 'admin_support' && user.role === 'admin' ? (
            <AdminSupportInbox
              key={user.id}
              onUnreadCountChange={setAdminSupportUnreadCount}
              initialTicketId={pendingSupportTicketId}
              onConsumeInitialTicketId={() => setPendingSupportTicketId(null)}
            />
          ) : activeNav === 'teacher_exams' && (user.role === 'admin' || user.role === 'teacher') ? (
            <TeacherPortal
              key={user.id}
              activeTab="exams"
              currentUser={user}
              shareRefreshKey={shareRefreshKey}
              initialEditExamId={scheduleEditExamId}
              onConsumeScheduleAction={() => setScheduleEditExamId(null)}
              onShareLeft={handleShareLeft}
              onStartAttempt={(id) => setActiveAttemptId(id)}
              onReviewAttempt={(id) => setReviewAttemptId(id)}
              onOpenClass={openClass}
            />
          ) : (activeNav === 'teacher_schedule' && (user.role === 'admin' || user.role === 'teacher')) ||
            (activeNav === 'student_schedule' && (user.role === 'admin' || user.role === 'student')) ? (
            <ExamSchedulePage
              key={`${user.id}_${activeNav}`}
              currentUser={user}
              onStartAttempt={(id) => setActiveAttemptId(id)}
              onReviewAttempt={(id) => setReviewAttemptId(id)}
              onEditExam={
                user.role === 'admin' || user.role === 'teacher'
                  ? (examId) => {
                      setScheduleEditExamId(examId);
                      navigateToTab('teacher_exams');
                    }
                  : undefined
              }
              onOpenResults={
                user.role === 'admin' || user.role === 'teacher'
                  ? (examId) => {
                      setScheduleResultsExamId(examId);
                      navigateToTab('teacher_results');
                    }
                  : undefined
              }
            />
          ) : activeNav === 'teacher_results' && (user.role === 'admin' || user.role === 'teacher') ? (
            <TeacherPortal
              key={user.id}
              activeTab="results"
              currentUser={user}
              shareRefreshKey={shareRefreshKey}
              initialResultsExamId={scheduleResultsExamId}
              onConsumeScheduleAction={() => setScheduleResultsExamId(null)}
              onShareLeft={handleShareLeft}
              onStartAttempt={(id) => setActiveAttemptId(id)}
              onReviewAttempt={(id) => setReviewAttemptId(id)}
              onOpenClass={openClass}
            />
          ) : activeNav === 'teacher_classes' && (user.role === 'admin' || user.role === 'teacher') ? (
            <TeacherPortal
              key={user.id}
              activeTab="classes"
              currentUser={user}
              shareRefreshKey={shareRefreshKey}
              onShareLeft={handleShareLeft}
              onStartAttempt={(id) => setActiveAttemptId(id)}
              onReviewAttempt={(id) => setReviewAttemptId(id)}
              onOpenClass={openClass}
            />
          ) : activeNav === 'student_overview' && (user.role === 'admin' || user.role === 'student') ? (
            <StudentPortal
              key={user.id}
              activeTab="overview"
              onStartAttempt={(id) => setActiveAttemptId(id)}
              onReviewAttempt={(id) => setReviewAttemptId(id)}
              onOpenClass={openClass}
              onNavigateLink={handleNotificationLink}
              onNavigateTab={(tab) => navigateToTab(`student_${tab}` as NavTab)}
            />
          ) : activeNav === 'student_exams' && (user.role === 'admin' || user.role === 'student') ? (
            <StudentPortal
              key={user.id}
              activeTab="exams"
              initialExamId={pendingDirectExamId}
              onConsumeInitialExamId={() => setPendingDirectExamId(null)}
              onStartAttempt={(id) => setActiveAttemptId(id)}
              onReviewAttempt={(id) => setReviewAttemptId(id)}
              onOpenClass={openClass}
            />
          ) : activeNav === 'student_classes' && (user.role === 'admin' || user.role === 'student') ? (
            <StudentPortal
              key={`${user.id}_${shareRefreshKey}`}
              activeTab="classes"
              onStartAttempt={(id) => setActiveAttemptId(id)}
              onReviewAttempt={(id) => setReviewAttemptId(id)}
              onOpenClass={openClass}
            />
          ) : activeNav === 'student_materials' && (user.role === 'admin' || user.role === 'student') ? (
            <StudentPortal
              key={user.id}
              activeTab="materials"
              onStartAttempt={(id) => setActiveAttemptId(id)}
              onReviewAttempt={(id) => setReviewAttemptId(id)}
              onOpenClass={openClass}
            />
          ) : activeNav === 'student_history' && (user.role === 'admin' || user.role === 'student') ? (
            <StudentPortal
              key={user.id}
              activeTab="history"
              onStartAttempt={(id) => setActiveAttemptId(id)}
              onReviewAttempt={(id) => setReviewAttemptId(id)}
              onOpenClass={openClass}
            />
          ) : activeNav === 'help_guide' && user.role === 'teacher' ? (
            <HelpGuidePage key={user.id} onNavigateToSupport={() => navigateToTab('user_support')} />
          ) : activeNav === 'user_support' && (user.role === 'teacher' || user.role === 'student') ? (
            <UserSupportPage
              key={user.id}
              onUnreadCountChange={setUserSupportUnreadCount}
              initialTicketId={pendingSupportTicketId}
              onConsumeInitialTicketId={() => setPendingSupportTicketId(null)}
              onTicketSubmitted={() => {
                setSupportSentToast(true);
                loadSupportUnreadCount();
              }}
            />
          ) : user.role === 'admin' || user.role === 'teacher' ? (
            <TeacherPortal
              key={user.id}
              activeTab="exams"
              currentUser={user}
              shareRefreshKey={shareRefreshKey}
              initialEditExamId={scheduleEditExamId}
              onConsumeScheduleAction={() => setScheduleEditExamId(null)}
              onShareLeft={handleShareLeft}
              onStartAttempt={(id) => setActiveAttemptId(id)}
              onReviewAttempt={(id) => setReviewAttemptId(id)}
              onOpenClass={openClass}
            />
          ) : (
            <StudentPortal
              key={user.id}
              activeTab="overview"
              onStartAttempt={(id) => setActiveAttemptId(id)}
              onReviewAttempt={(id) => setReviewAttemptId(id)}
              onOpenClass={openClass}
              onNavigateLink={handleNotificationLink}
              onNavigateTab={(tab) => navigateToTab(`student_${tab}` as NavTab)}
            />
          )}
        </main>
      </div>

      {leaveToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 max-w-md bg-slate-900 text-white rounded-xl px-4 py-3 shadow-xl border border-slate-700 flex items-center gap-3 animate-fade-up"
        >
          <p className="text-xs sm:text-sm font-medium leading-snug flex-1">{leaveToastMessage}</p>
          <button
            type="button"
            disabled={leaveToast.undoing}
            onClick={handleUndoLeaveShare}
            className="px-3 py-1.5 text-xs font-semibold bg-amber-400 hover:bg-amber-300 text-slate-950 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>
              {leaveToast.undoing
                ? t('common.undoing')
                : t('header.undoCountdown', { seconds: leaveToast.secondsLeft })}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setLeaveToast(null)}
            className="p-1 text-slate-400 hover:text-white rounded-md"
            aria-label={t('header.closeToast')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {!leaveToast && undoConfirmState && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 max-w-sm bg-emerald-700 text-white rounded-xl px-4 py-2.5 shadow-lg text-xs sm:text-sm font-medium flex items-center gap-2.5 animate-fade-up"
        >
          <span className="flex-1">{undoConfirmState.text || t(undoConfirmState.key)}</span>
          <button
            type="button"
            onClick={() => setUndoConfirmState(null)}
            className="p-0.5 text-emerald-100 hover:text-white rounded"
            aria-label={t('header.closeToast')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {!leaveToast && !undoConfirmState && languageToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 max-w-sm bg-slate-900 text-white rounded-xl px-3.5 py-2.5 shadow-xl border border-slate-700/80 text-xs sm:text-sm font-medium flex items-center gap-2.5 animate-fade-up"
        >
          <FlagIcon code={languageToast.code} />
          <span className="flex-1">{t('language.switchedToast', { name: languageToast.nativeName })}</span>
          <button
            type="button"
            onClick={() => setLanguageToast(null)}
            className="p-0.5 text-slate-400 hover:text-white rounded"
            aria-label={t('header.closeToast')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {!leaveToast && !undoConfirmState && !languageToast && supportSentToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 max-w-sm bg-emerald-700 text-white rounded-xl px-4 py-2.5 shadow-lg text-xs sm:text-sm font-medium flex items-center gap-2.5 animate-fade-up"
        >
          <Check className="w-4 h-4 shrink-0" />
          <span className="flex-1">{t('support.sentToast')}</span>
          <button
            type="button"
            onClick={() => setSupportSentToast(false)}
            className="p-0.5 text-emerald-100 hover:text-white rounded"
            aria-label={t('header.closeToast')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <ProfileModal
        isOpen={profileModalOpen}
        user={user}
        activePreferences={preferences}
        onClose={() => setProfileModalOpen(false)}
        onUserUpdated={(updated) => setUser(updated)}
        onPreviewPreferences={handlePreviewPreferences}
        onPreferencesSaved={handlePreferencesSaved}
      />
    </div>
  );
}
