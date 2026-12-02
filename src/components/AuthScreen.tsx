import {
  ArrowRight,
  BarChart3,
  BookOpen,
  Clock,
  Eye,
  EyeOff,
  GraduationCap,
  KeyRound,
  Lock,
  ShieldCheck,
  Sparkles,
  User as UserIcon,
  UserCheck,
  Users,
} from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from '../i18n/index.tsx';
import { apiFetch, setAuthToken } from '../lib/api.ts';
import { getAppPathname, withBasePath } from '../lib/basePath.ts';
import type { BootstrapStatus, User } from '../types.ts';
import { BrandLogo } from './BrandLogo.tsx';
import { HeroIllustration } from './HeroIllustration.tsx';
import { LanguageSwitcher } from './LanguageSwitcher.tsx';

interface AuthScreenProps {
  bootstrapStatus: BootstrapStatus;
  onAuthenticated: (user: User) => void;
}

type AuthPage = 'bootstrap' | 'login' | 'register' | 'forgot' | 'intro';

function parseJoinCodeFromAuthLocation(): string {
  try {
    const params = new URLSearchParams(window.location.search);
    const raw = params.get('joinCode');
    if (raw) {
      return raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    }
    const m = getAppPathname().match(/^\/tham-gia\/([A-Za-z0-9]+)\/?$/i);
    if (m?.[1]) {
      return m[1].trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    }
    return '';
  } catch {
    return '';
  }
}

function parseAuthPageFromPath(pathname: string, hasAdmin: boolean): AuthPage {
  if (!hasAdmin) return 'bootstrap';
  const normalized = pathname.replace(/\/+$/, '') || '/';
  if (normalized === '/dang-nhap') return 'login';
  if (normalized === '/dang-ky' || /^\/tham-gia\/[A-Za-z0-9]+$/i.test(normalized)) return 'register';
  if (normalized === '/quen-mat-khau') return 'forgot';
  if (normalized === '/' || normalized === '/gioi-thieu') return 'intro';
  return 'login';
}

function getPathForAuthPage(page: AuthPage): string {
  if (page === 'register') return '/dang-ky';
  if (page === 'forgot') return '/quen-mat-khau';
  if (page === 'intro') return '/';
  if (page === 'bootstrap') return '/';
  return '/dang-nhap';
}

export const AuthScreen: React.FC<AuthScreenProps> = ({ bootstrapStatus, onAuthenticated }) => {
  const { language, t, translateError } = useTranslation();
  const [mode, setMode] = useState<AuthPage>(() =>
    parseAuthPageFromPath(getAppPathname(), bootstrapStatus.hasAdmin)
  );
  const [registerRole, setRegisterRole] = useState<'student' | 'teacher'>('student');
  const [forgotTab, setForgotTab] = useState<'reset' | 'request'>('reset');
  const [username, setUsername] = useState('');
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [forgotCode, setForgotCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [classCode, setClassCode] = useState(() => parseJoinCodeFromAuthLocation());
  const [showPassword, setShowPassword] = useState(false);
  const [seedSample, setSeedSample] = useState(true);
  const [createStarters, setCreateStarters] = useState(false);
  const [starterTeacherUsername, setStarterTeacherUsername] = useState('giaovien1');
  const [starterTeacherName, setStarterTeacherName] = useState('Giáo viên mẫu');
  const [starterTeacherPass, setStarterTeacherPass] = useState('');
  const [starterStudentUsername, setStarterStudentUsername] = useState('hocsinh1');
  const [starterStudentName, setStarterStudentName] = useState('Học sinh mẫu');
  const [starterStudentPass, setStarterStudentPass] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [pendingMessage, setPendingMessage] = useState('');
  const [pendingUsername, setPendingUsername] = useState('');
  const [forgotSuccess, setForgotSuccess] = useState('');

  const normalizedUsername = username.trim().toLowerCase();
  const usernameInvalidFormat =
    normalizedUsername.length > 0 && !/^[a-z0-9_.-]{3,32}$/.test(normalizedUsername);

  const pendingScrollIdRef = useRef<string | null>(null);
  const carouselViewportRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const touchStartXRef = useRef<number | null>(null);
  const touchStartYRef = useRef<number | null>(null);
  const touchAxisRef = useRef<'horizontal' | 'vertical' | null>(null);
  const [trackIndex, setTrackIndex] = useState(0);
  const [isTransitionEnabled, setIsTransitionEnabled] = useState(true);
  const [isDragging, setIsDragging] = useState(false);
  const [dragOffsetPx, setDragOffsetPx] = useState(0);
  const [manualResetTick, setManualResetTick] = useState(0);
  const [sliderHovered, setSliderHovered] = useState(false);
  const [sliderFocused, setSliderFocused] = useState(false);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  const activeSlide = trackIndex % 4;
  const isSliderPaused = sliderHovered || sliderFocused;

  const snapCloneToStart = useCallback(() => {
    setIsTransitionEnabled(false);
    setTrackIndex(0);
  }, []);

  const goToSlide = useCallback(
    (targetIndex: number) => {
      const normalizedNext = ((targetIndex % 4) + 4) % 4;
      setManualResetTick((t) => t + 1);
      if (prefersReducedMotion) {
        setTrackIndex(normalizedNext);
        return;
      }
      if (trackIndex === 4) {
        setIsTransitionEnabled(false);
        setTrackIndex(0);
        if (normalizedNext !== 0) {
          window.requestAnimationFrame(() => {
            window.requestAnimationFrame(() => {
              setIsTransitionEnabled(true);
              setTrackIndex(normalizedNext);
            });
          });
        }
        return;
      }
      setIsTransitionEnabled(true);
      setTrackIndex(normalizedNext);
    },
    [prefersReducedMotion, trackIndex]
  );

  const featureSlides = [
    {
      id: 'timing',
      icon: Clock,
      iconBg: 'bg-[#DBEAFE] text-[#2563EB]',
      title: t('auth.pillars.p1Title'),
      desc: t('auth.pillars.p1Desc'),
    },
    {
      id: 'fairness',
      icon: BookOpen,
      iconBg: 'bg-[#FFEDD5] text-[#EA580C]',
      title: t('auth.pillars.p2Title'),
      desc: t('auth.pillars.p2Desc'),
    },
    {
      id: 'roles',
      icon: Users,
      iconBg: 'bg-[#EDE9FE] text-[#7C3AED]',
      title: t('auth.pillars.p3Title'),
      desc: t('auth.pillars.p3Desc'),
    },
    {
      id: 'analytics',
      icon: BarChart3,
      iconBg: 'bg-[#DCFCE7] text-[#16A34A]',
      title: t('auth.pillars.p4Title'),
      desc: t('auth.pillars.p4Desc'),
    },
  ];

  const navigateToAuthPage = useCallback(
    (
      nextPage: AuthPage,
      options?: { role?: 'student' | 'teacher'; replace?: boolean; scrollToId?: string }
    ) => {
      const targetPage = bootstrapStatus.hasAdmin ? nextPage : 'bootstrap';
      pendingScrollIdRef.current = options?.scrollToId ?? null;
      setMode(targetPage);
      if (options?.role) {
        setRegisterRole(options.role);
      }
      setError('');
      setPendingMessage('');
      setPendingUsername('');
      setForgotSuccess('');

      const nextPath = getPathForAuthPage(targetPage);
      const joinParam = parseJoinCodeFromAuthLocation();
      const targetUrl = withBasePath(
        joinParam && targetPage !== 'forgot' ? `${nextPath}?joinCode=${encodeURIComponent(joinParam)}` : nextPath
      );
      if (`${window.location.pathname}${window.location.search}` !== targetUrl || window.location.hash) {
        if (options?.replace) {
          window.history.replaceState(null, '', targetUrl);
        } else {
          window.history.pushState(null, '', targetUrl);
        }
      }
      if (!options?.scrollToId) {
        window.scrollTo({ top: 0, behavior: 'auto' });
      }
    },
    [bootstrapStatus.hasAdmin]
  );

  // Sync initial URL (/ -> intro, /gioi-thieu -> /, /tham-gia/:code -> /dang-ky?joinCode=..., protected routes -> /dang-nhap) and browser Back/Forward navigation
  useEffect(() => {
    const resolved = parseAuthPageFromPath(getAppPathname(), bootstrapStatus.hasAdmin);
    setMode(resolved);
    const joinParam = parseJoinCodeFromAuthLocation();
    if (joinParam) {
      setClassCode((prev) => prev || joinParam);
    }
    const canonicalPath = getPathForAuthPage(resolved);
    const canonicalUrl = withBasePath(
      joinParam && resolved !== 'forgot'
        ? `${canonicalPath}?joinCode=${encodeURIComponent(joinParam)}`
        : canonicalPath
    );
    if (bootstrapStatus.hasAdmin && `${window.location.pathname}${window.location.search}` !== canonicalUrl) {
      window.history.replaceState(null, '', canonicalUrl);
    }

    const onPopState = () => {
      const next = parseAuthPageFromPath(getAppPathname(), bootstrapStatus.hasAdmin);
      setMode(next);
      const popJoinParam = parseJoinCodeFromAuthLocation();
      if (popJoinParam) {
        setClassCode((prev) => prev || popJoinParam);
      }
      const nextCanonicalPath = getPathForAuthPage(next);
      const nextCanonicalUrl = withBasePath(
        popJoinParam && next !== 'forgot'
          ? `${nextCanonicalPath}?joinCode=${encodeURIComponent(popJoinParam)}`
          : nextCanonicalPath
      );
      if (bootstrapStatus.hasAdmin && `${window.location.pathname}${window.location.search}` !== nextCanonicalUrl) {
        window.history.replaceState(null, '', nextCanonicalUrl);
      }
      setError('');
      setPendingMessage('');
      setPendingUsername('');
      setForgotSuccess('');
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [bootstrapStatus.hasAdmin]);

  useEffect(() => {
    const hashId = window.location.hash ? window.location.hash.slice(1) : '';
    const targetId = pendingScrollIdRef.current || hashId;
    if (mode === 'intro' && targetId) {
      pendingScrollIdRef.current = null;
      const rafId = window.requestAnimationFrame(() => {
        const el = document.getElementById(targetId);
        el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
      return () => window.cancelAnimationFrame(rafId);
    }
  }, [mode]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    setPrefersReducedMotion(media.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    if (mode !== 'intro' || prefersReducedMotion || isSliderPaused || isDragging) return;
    const timer = window.setInterval(() => {
      setIsTransitionEnabled(true);
      setTrackIndex((curr) => (curr >= 4 ? 1 : curr + 1));
    }, 4000);
    return () => window.clearInterval(timer);
  }, [mode, prefersReducedMotion, isSliderPaused, isDragging, manualResetTick]);

  // Safety fallback to snap cloned slide 4 -> real slide 0 if transitionend is skipped (e.g. background tab)
  useEffect(() => {
    if (prefersReducedMotion || trackIndex !== 4 || isDragging) return;
    const timer = window.setTimeout(() => {
      snapCloneToStart();
    }, 680);
    return () => window.clearTimeout(timer);
  }, [prefersReducedMotion, trackIndex, isDragging, snapCloneToStart]);

  // Re-enable CSS transition smoothly after a transition-less clone snap
  useEffect(() => {
    if (isTransitionEnabled || isDragging) return;
    let raf2 = 0;
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        setIsTransitionEnabled(true);
      });
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
    };
  }, [isTransitionEnabled, isDragging]);

  // Keep document title matched to standalone auth page
  useEffect(() => {
    if (mode === 'register') {
      document.title = `${t('auth.register')} — NTPEXION`;
    } else if (mode === 'forgot') {
      document.title = `${t('auth.headings.forgot').replace(/\s*🔑\s*$/, '')} — NTPEXION`;
    } else if (mode === 'intro') {
      document.title = `${t('auth.nav.intro')} — NTPEXION`;
    } else if (mode === 'login') {
      document.title = `${t('auth.signIn')} — NTPEXION`;
    } else {
      document.title = t('meta.title');
    }
  }, [mode, t]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setPendingMessage('');
    setPendingUsername('');
    setForgotSuccess('');

    if (mode === 'register') {
      if (!/^[a-z0-9_.-]{3,32}$/.test(normalizedUsername)) {
        setError(t('auth.validation.usernameFormat'));
        return;
      }
      if (password !== confirmPassword) {
        setError(t('auth.validation.passwordMismatch'));
        return;
      }
      if (recoveryCode.trim() && recoveryCode.trim().length < 4) {
        setError(t('auth.validation.recoveryMin'));
        return;
      }
    }

    if (mode === 'forgot') {
      if (!/^[a-z0-9_.-]{3,32}$/.test(normalizedUsername)) {
        setError(t('auth.validation.usernameShort'));
        return;
      }
      if (forgotTab === 'reset') {
        if (!forgotCode.trim()) {
          setError(t('auth.validation.missingResetCode'));
          return;
        }
        if (newPassword.length < 6) {
          setError(t('auth.validation.passwordMin'));
          return;
        }
        if (newPassword !== confirmNewPassword) {
          setError(t('auth.validation.newPasswordMismatch'));
          return;
        }
      }
    }

    setLoading(true);
    try {
      if (mode === 'bootstrap') {
        const starterAccounts = createStarters
          ? [
              {
                username: starterTeacherUsername,
                full_name: starterTeacherName,
                password: starterTeacherPass,
                role: 'teacher',
              },
              {
                username: starterStudentUsername,
                full_name: starterStudentName,
                password: starterStudentPass,
                role: 'student',
              },
            ]
          : [];

        const res = await apiFetch<{ token: string; user: User }>('/api/auth/bootstrap-admin', {
          method: 'POST',
          body: JSON.stringify({
            username,
            full_name: fullName,
            password,
            seed_sample: seedSample,
            starter_accounts: starterAccounts,
          }),
        });
        setAuthToken(res.token);
        onAuthenticated(res.user);
      } else if (mode === 'register') {
        const res = await apiFetch<{
          pending?: boolean;
          username?: string;
          message?: string;
          token?: string;
          user?: User;
        }>('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({
            username: normalizedUsername,
            full_name: fullName,
            password,
            recovery_code: recoveryCode.trim() || undefined,
            account_type: registerRole,
            class_code: registerRole === 'student' ? classCode : undefined,
            lang: language,
          }),
        });
        if (res.pending) {
          setPendingUsername(res.username || normalizedUsername);
          setPendingMessage(
            language === 'vi' && res.message ? res.message : t('auth.registerForm.pendingFallback')
          );
          setUsername('');
          setFullName('');
          setPassword('');
          setConfirmPassword('');
          setRecoveryCode('');
        } else if (res.token && res.user) {
          setAuthToken(res.token);
          onAuthenticated(res.user);
        }
      } else if (mode === 'forgot') {
        if (forgotTab === 'request') {
          const res = await apiFetch<{ ok: boolean; message: string }>('/api/auth/forgot-password/request', {
            method: 'POST',
            body: JSON.stringify({ username: normalizedUsername, lang: language }),
          });
          setForgotSuccess(
            language === 'vi' && res.message ? res.message : t('auth.forgot.requestSentFallback')
          );
        } else {
          const res = await apiFetch<{ ok: boolean; message: string }>('/api/auth/forgot-password/reset', {
            method: 'POST',
            body: JSON.stringify({
              username: normalizedUsername,
              recovery_code: forgotCode.trim(),
              new_password: newPassword,
            }),
          });
          setForgotSuccess(
            language === 'vi' && res.message ? res.message : t('auth.forgot.resetSuccessFallback')
          );
          setForgotCode('');
          setNewPassword('');
          setConfirmNewPassword('');
          setPassword('');
        }
      } else {
        const res = await apiFetch<{ token: string; user: User }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ username, password }),
        });
        setAuthToken(res.token);
        onAuthenticated(res.user);
      }
    } catch (err) {
      setError(translateError(err));
    } finally {
      setLoading(false);
    }
  };

  const scrollToForm = () => {
    const el = document.getElementById('auth-form-card');
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  return (
    <div className="min-h-dvh bg-[#F7FAFC] text-[#1F2937] flex flex-col">
      {/* Top Navigation (fixed 64px height for clean calc(100vh - 64px) desktop fit) */}
      <header className="h-16 bg-white/95 backdrop-blur-md border-b border-slate-200/80 sticky top-0 z-30 flex items-center shrink-0">
        <div className="w-full max-w-[1240px] mx-auto px-4 sm:px-8 flex items-center justify-between gap-3 sm:gap-6">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              if (bootstrapStatus.hasAdmin) {
                navigateToAuthPage('intro');
              } else {
                scrollToForm();
              }
            }}
            className="min-w-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] rounded-xl"
          >
            <BrandLogo size="sm" showSubtitle />
          </a>

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            {bootstrapStatus.hasAdmin && (
              <a
                href="/"
                aria-current={mode === 'intro' ? 'page' : undefined}
                onClick={(e) => {
                  e.preventDefault();
                  navigateToAuthPage('intro');
                }}
                className={`hidden sm:inline-flex items-center px-3 py-2 text-xs sm:text-sm font-semibold rounded-2xl transition-colors whitespace-nowrap shrink-0 ${
                  mode === 'intro'
                    ? 'bg-[#EFF6FF] text-[#2563EB] font-bold'
                    : 'text-[#4B5563] hover:text-[#1E3A5F] hover:bg-slate-100/80'
                }`}
              >
                {t('auth.nav.intro')}
              </a>
            )}
            <LanguageSwitcher />
            {bootstrapStatus.hasAdmin ? (
              <>
                <a
                  href="/dang-ky"
                  onClick={(e) => {
                    e.preventDefault();
                    navigateToAuthPage('register', { role: 'student' });
                  }}
                  className={`px-3 sm:px-4 py-2 text-xs sm:text-sm font-semibold rounded-2xl border transition-all whitespace-nowrap shrink-0 ${
                    mode === 'register'
                      ? 'border-[#2563EB] bg-[#EFF6FF] text-[#2563EB] font-bold'
                      : 'border-slate-200 bg-white text-[#1E3A5F] hover:border-[#93C5FD] hover:bg-[#EFF6FF]/60'
                  }`}
                >
                  {t('auth.register')}
                </a>
                <a
                  href="/dang-nhap"
                  onClick={(e) => {
                    e.preventDefault();
                    navigateToAuthPage('login');
                  }}
                  className={`px-3.5 sm:px-5 py-2 text-xs sm:text-sm font-bold rounded-2xl transition-all whitespace-nowrap shrink-0 ${
                    mode === 'login' || mode === 'forgot'
                      ? 'text-white bg-[#2563EB] hover:bg-[#1D4ED8] shadow-[0_3px_0_0_#1E3A5F] active:translate-y-[1px]'
                      : 'text-white bg-[#2563EB] hover:bg-[#1D4ED8] shadow-[0_3px_0_0_#1E3A5F] active:translate-y-[1px]'
                  }`}
                >
                  {t('auth.signIn')}
                </a>
              </>
            ) : (
              <button
                type="button"
                onClick={scrollToForm}
                className="px-4 sm:px-5 py-2 text-xs sm:text-sm font-bold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-2xl shadow-[0_3px_0_0_#1E3A5F] active:translate-y-[1px] transition-all whitespace-nowrap shrink-0"
              >
                {t('auth.setupNow')}
              </button>
            )}
          </div>
        </div>
      </header>

      {mode === 'intro' ? (
        <>
          <main className="flex-1 flex flex-col justify-center">
            <section className="w-full max-w-[1240px] mx-auto px-5 sm:px-8 py-5 lg:py-7 space-y-5 lg:space-y-6">
              {/* Hero Summary + Feature Slide */}
              <div className="bg-gradient-to-br from-[#EFF6FF] via-[#FFFFFF] to-[#FFF8EE] border border-blue-100/90 rounded-3xl p-5 sm:p-7 lg:p-8 shadow-[0_14px_40px_-16px_rgba(37,99,235,0.12)] grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-center animate-fade-up">
                <div className="lg:col-span-6 space-y-3.5">
                  <div className="inline-flex items-center gap-2 text-sm font-bold text-[#EA580C]">
                    <Sparkles className="w-4 h-4" />
                    <span>{t('auth.hero.eyebrow')}</span>
                  </div>
                  <h1 className="font-display text-2xl sm:text-3xl xl:text-[32px] font-extrabold text-[#1E3A5F] leading-tight text-balance">
                    {t('auth.introPage.title')}
                  </h1>
                  <p className="text-[14.5px] sm:text-[15px] text-[#4B5563] leading-relaxed">
                    {t('auth.introPage.subtitle')}
                  </p>

                  {/* 4 Feature Icon Tabs + Horizontal Carousel Track */}
                  <div
                    id="features"
                    className="pt-1 space-y-2.5 scroll-mt-20"
                    onFocus={(e) => {
                      if (e.target.matches(':focus-visible')) {
                        setSliderFocused(true);
                      }
                    }}
                    onBlur={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                        setSliderFocused(false);
                      }
                    }}
                  >
                    <div
                      role="tablist"
                      aria-label={t('auth.hero.exploreFeatures')}
                      className="flex items-center gap-2"
                    >
                      {featureSlides.map((slide, idx) => {
                        const Icon = slide.icon;
                        const isActive = idx === activeSlide;
                        return (
                          <button
                            key={slide.id}
                            type="button"
                            role="tab"
                            aria-selected={isActive}
                            aria-label={slide.title}
                            title={slide.title}
                            onClick={() => goToSlide(idx)}
                            className={`inline-flex items-center justify-center w-9 h-9 rounded-full border transition-all duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] ${
                              isActive
                                ? 'bg-white border-[#2563EB]/45 shadow-[0_4px_12px_-4px_rgba(37,99,235,0.28)] scale-105 ring-2 ring-[#2563EB]/15'
                                : 'bg-white/75 border-slate-200/80 opacity-75 hover:opacity-100 hover:border-slate-300'
                            }`}
                          >
                            <span
                              className={`w-6 h-6 rounded-full flex items-center justify-center ${slide.iconBg}`}
                            >
                              <Icon className="w-3.5 h-3.5" />
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    <div
                      ref={carouselViewportRef}
                      role="region"
                      aria-roledescription="carousel"
                      aria-label={t('auth.hero.exploreFeatures')}
                      onMouseEnter={() => setSliderHovered(true)}
                      onMouseLeave={() => setSliderHovered(false)}
                      onTouchStart={(e) => {
                        const touch = e.touches[0];
                        touchStartXRef.current = touch.clientX;
                        touchStartYRef.current = touch.clientY;
                        touchAxisRef.current = null;
                        if (!prefersReducedMotion && trackIndex === 4) {
                          snapCloneToStart();
                        }
                      }}
                      onTouchMove={(e) => {
                        if (touchStartXRef.current === null || touchStartYRef.current === null) return;
                        const touch = e.touches[0];
                        const dx = touch.clientX - touchStartXRef.current;
                        const dy = touch.clientY - touchStartYRef.current;

                        if (touchAxisRef.current === null && (Math.abs(dx) > 6 || Math.abs(dy) > 6)) {
                          touchAxisRef.current = Math.abs(dx) >= Math.abs(dy) ? 'horizontal' : 'vertical';
                        }

                        if (touchAxisRef.current === 'horizontal') {
                          if (!prefersReducedMotion) {
                            setIsDragging(true);
                            const resistantDx = trackIndex === 0 && dx > 0 ? dx * 0.35 : dx;
                            setDragOffsetPx(resistantDx);
                          }
                        }
                      }}
                      onTouchEnd={(e) => {
                        if (touchStartXRef.current === null || touchStartYRef.current === null) return;
                        const touch = e.changedTouches[0];
                        const dx = touch.clientX - touchStartXRef.current;
                        const axis = touchAxisRef.current;
                        touchStartXRef.current = null;
                        touchStartYRef.current = null;
                        touchAxisRef.current = null;

                        const width = carouselViewportRef.current?.offsetWidth || 320;
                        const threshold = Math.min(72, width * 0.2);

                        if (prefersReducedMotion) {
                          if (axis === 'horizontal' && Math.abs(dx) > 36) {
                            goToSlide(dx < 0 ? (activeSlide + 1) % 4 : (activeSlide + 3) % 4);
                          }
                          return;
                        }

                        setIsDragging(false);
                        setDragOffsetPx(0);
                        setIsTransitionEnabled(true);
                        setManualResetTick((t) => t + 1);

                        if (axis === 'horizontal') {
                          if (dx < -threshold) {
                            setTrackIndex((curr) => (curr >= 4 ? 1 : curr + 1));
                          } else if (dx > threshold && trackIndex > 0) {
                            setTrackIndex((curr) => Math.max(0, curr - 1));
                          }
                        }
                      }}
                      onTouchCancel={() => {
                        touchStartXRef.current = null;
                        touchStartYRef.current = null;
                        touchAxisRef.current = null;
                        setIsDragging(false);
                        setDragOffsetPx(0);
                        setIsTransitionEnabled(true);
                      }}
                      className="bg-white border border-slate-200/85 rounded-2xl shadow-[0_8px_24px_-12px_rgba(30,58,95,0.12)] touch-pan-y select-none sm:select-auto overflow-hidden"
                    >
                      {prefersReducedMotion ? (
                        <div aria-live="polite" className="grid">
                          {featureSlides.map((slide, idx) => {
                            const Icon = slide.icon;
                            const isActive = idx === activeSlide;
                            return (
                              <div
                                key={slide.id}
                                role="tabpanel"
                                aria-hidden={!isActive}
                                className={`col-start-1 row-start-1 p-4 sm:p-5 flex items-start gap-3.5 transition-opacity duration-200 ${
                                  isActive ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
                                }`}
                              >
                                <div
                                  className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${slide.iconBg}`}
                                >
                                  <Icon className="w-5 h-5" />
                                </div>
                                <div className="min-w-0">
                                  <h2 className="font-display text-[15px] sm:text-base font-bold text-[#1F2937] leading-snug">
                                    {slide.title}
                                  </h2>
                                  <p className="text-[13px] sm:text-sm text-[#4B5563] mt-1 leading-relaxed">
                                    {slide.desc}
                                  </p>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div
                          ref={trackRef}
                          aria-live="polite"
                          onTransitionEnd={(e) => {
                            if (e.target !== trackRef.current || e.propertyName !== 'transform') return;
                            if (trackIndex === 4) {
                              snapCloneToStart();
                            }
                          }}
                          style={{
                            transform: isDragging
                              ? `translateX(calc(-${trackIndex * 100}% + ${dragOffsetPx}px))`
                              : `translateX(-${trackIndex * 100}%)`,
                            transition:
                              isTransitionEnabled && !isDragging
                                ? 'transform 600ms cubic-bezier(0.22, 1, 0.36, 1)'
                                : 'none',
                          }}
                          className="flex items-stretch will-change-transform"
                        >
                          {[...featureSlides, { ...featureSlides[0], id: `${featureSlides[0].id}-clone` }].map(
                            (slide, idx) => {
                              const Icon = slide.icon;
                              const isCurrent = idx === trackIndex;
                              return (
                                <div
                                  key={slide.id}
                                  role="tabpanel"
                                  aria-hidden={!isCurrent}
                                  className="w-full min-w-full shrink-0 p-4 sm:p-5 flex items-start gap-3.5"
                                >
                                  <div
                                    className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${slide.iconBg}`}
                                  >
                                    <Icon className="w-5 h-5" />
                                  </div>
                                  <div className="min-w-0">
                                    <h2 className="font-display text-[15px] sm:text-base font-bold text-[#1F2937] leading-snug">
                                      {slide.title}
                                    </h2>
                                    <p className="text-[13px] sm:text-sm text-[#4B5563] mt-1 leading-relaxed">
                                      {slide.desc}
                                    </p>
                                  </div>
                                </div>
                              );
                            }
                          )}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 pt-0.5">
                      {featureSlides.map((slide, idx) => {
                        const isActive = idx === activeSlide;
                        return (
                          <button
                            key={slide.id}
                            type="button"
                            onClick={() => goToSlide(idx)}
                            aria-label={slide.title}
                            aria-current={isActive ? 'true' : undefined}
                            title={slide.title}
                            className={`h-2 rounded-full transition-all duration-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] ${
                              isActive ? 'w-6 bg-[#2563EB]' : 'w-2 bg-slate-300 hover:bg-slate-400'
                            }`}
                          />
                        );
                      })}
                    </div>
                  </div>
                </div>
                <div className="lg:col-span-6 [&_svg]:max-w-[300px] sm:[&_svg]:max-w-[380px] lg:[&_svg]:max-w-[430px]">
                  <HeroIllustration />
                </div>
              </div>

              {/* Security Banner */}
              <section
                id="security"
                className="bg-white border border-slate-200/80 rounded-3xl p-5 sm:px-7 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-[0_6px_20px_-12px_rgba(30,58,95,0.08)]"
              >
                <div className="flex items-start sm:items-center gap-4">
                  <div className="w-11 h-11 rounded-2xl bg-[#FBF6EA] border border-[#C9A961]/50 text-[#1E3A5F] flex items-center justify-center shrink-0">
                    <ShieldCheck className="w-5 h-5 text-[#1E3A5F]" />
                  </div>
                  <div>
                    <h3 className="font-display text-base font-bold text-[#1E3A5F]">
                      {t('auth.securityBanner.title')}
                    </h3>
                    <p className="text-sm text-[#4B5563] mt-0.5 leading-relaxed">
                      {t('auth.securityBanner.desc')}
                    </p>
                  </div>
                </div>
              </section>
            </section>
          </main>

          <footer className="border-t border-slate-200/80 bg-white/80 py-4 px-5 sm:px-8">
            <div className="max-w-[1240px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-[#4B5563]">
              <div className="flex items-center gap-2.5">
                <img
                  src="/assets/logo-ntpexion.png"
                  alt="NTPEXION"
                  className="w-7 h-7 rounded-full object-contain bg-white ring-1 ring-[#C9A961]/40 shrink-0"
                />
                <span className="font-display font-extrabold tracking-[0.04em] text-[#1E3A5F]">
                  NTP<span className="text-[#2563EB]">EXION</span>
                </span>
                <span className="text-[#C9A961]" aria-hidden="true">·</span>
                <span>{t('auth.headerSubtitle')}</span>
              </div>
              <p className="font-medium text-[#1E3A5F]/80 tracking-wide">
                © {new Date().getFullYear()} NTPEXION · Study · Excel · Achieve
              </p>
            </div>
          </footer>
        </>
      ) : (
        <main
          id="top"
          className="flex-1 flex flex-col justify-center min-h-[calc(100dvh-4rem)] lg:min-h-[calc(100vh-4rem)] py-4 sm:py-5 lg:py-4"
        >
          <section className="w-full max-w-[1200px] mx-auto px-4 sm:px-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-center">
              {/* Left Column: Compact Auth Form Card (vertically centered in viewport) */}
              <div
                id="auth-form-card"
                className="lg:col-span-6 w-full max-w-[560px] mx-auto lg:max-w-none bg-white border border-slate-200/90 rounded-3xl p-5 sm:p-6 shadow-[0_14px_40px_-14px_rgba(30,58,95,0.14)] animate-fade-up"
              >
                <h1 className="font-display text-xl sm:text-[22px] font-extrabold text-[#1E3A5F] tracking-tight text-balance mb-1">
                  {mode === 'bootstrap'
                    ? t('auth.headings.bootstrap')
                    : mode === 'forgot'
                      ? t('auth.headings.forgot')
                      : mode === 'register'
                        ? registerRole === 'teacher'
                          ? t('auth.headings.registerTeacher')
                          : t('auth.headings.registerStudent')
                        : t('auth.headings.login')}
                </h1>
                <p className="text-xs sm:text-[13.5px] text-[#4B5563] leading-relaxed mb-3.5">
                  {mode === 'bootstrap'
                    ? t('auth.subheadings.bootstrap')
                    : mode === 'forgot'
                      ? t('auth.subheadings.forgot')
                      : mode === 'register'
                        ? registerRole === 'teacher'
                          ? t('auth.subheadings.registerTeacher')
                          : t('auth.subheadings.registerStudent')
                        : t('auth.subheadings.login')}
                </p>

                {/* Route Switcher: Login | Register (navigates to /dang-nhap or /dang-ky) */}
                {bootstrapStatus.hasAdmin && mode !== 'forgot' && (
                  <div className="grid grid-cols-2 gap-1.5 p-1 bg-[#F1F5F9] rounded-2xl mb-3">
                    <a
                      href="/dang-nhap"
                      onClick={(e) => {
                        e.preventDefault();
                        if (mode !== 'login') navigateToAuthPage('login');
                      }}
                      className={`py-2 px-3 text-center text-xs sm:text-sm font-bold rounded-xl transition-all whitespace-nowrap ${
                        mode === 'login'
                          ? 'bg-white text-[#2563EB] shadow-sm'
                          : 'text-[#4B5563] hover:text-[#1F2937]'
                      }`}
                    >
                      {t('auth.signIn')}
                    </a>
                    <a
                      href="/dang-ky"
                      onClick={(e) => {
                        e.preventDefault();
                        if (mode !== 'register') navigateToAuthPage('register');
                      }}
                      className={`py-2 px-3 text-center text-xs sm:text-sm font-bold rounded-xl transition-all whitespace-nowrap ${
                        mode === 'register'
                          ? 'bg-white text-[#2563EB] shadow-sm'
                          : 'text-[#4B5563] hover:text-[#1F2937]'
                      }`}
                    >
                      {t('auth.register')}
                    </a>
                  </div>
                )}

                {mode === 'forgot' && (
                  <div className="grid grid-cols-2 gap-1.5 p-1 bg-[#F1F5F9] rounded-2xl mb-3.5">
                    <button
                      type="button"
                      onClick={() => {
                        setForgotTab('reset');
                        setError('');
                        setForgotSuccess('');
                      }}
                      className={`py-2 px-2.5 text-xs sm:text-sm font-bold rounded-xl transition-all whitespace-nowrap truncate ${
                        forgotTab === 'reset'
                          ? 'bg-white text-[#2563EB] shadow-sm'
                          : 'text-[#4B5563] hover:text-[#1F2937]'
                      }`}
                    >
                      {t('auth.forgot.tabReset')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setForgotTab('request');
                        setError('');
                        setForgotSuccess('');
                      }}
                      className={`py-2 px-2.5 text-xs sm:text-sm font-bold rounded-xl transition-all whitespace-nowrap truncate ${
                        forgotTab === 'request'
                          ? 'bg-white text-[#2563EB] shadow-sm'
                          : 'text-[#4B5563] hover:text-[#1F2937]'
                      }`}
                    >
                      {t('auth.forgot.tabRequest')}
                    </button>
                  </div>
                )}

                {mode === 'register' && (
                  <div className="grid grid-cols-2 gap-2.5 mb-3 animate-fade-up">
                    <button
                      type="button"
                      onClick={() => {
                        setRegisterRole('student');
                        setError('');
                        setPendingMessage('');
                      }}
                      className={`p-2.5 rounded-2xl border text-left transition-all flex items-center gap-2 ${
                        registerRole === 'student'
                          ? 'bg-[#EFF6FF] border-[#3B82F6] text-[#1E3A8A] shadow-xs'
                          : 'bg-white border-slate-200 text-[#4B5563] hover:border-slate-300 hover:text-[#1F2937]'
                      }`}
                    >
                      <span
                        className={`w-7 h-7 rounded-xl flex items-center justify-center shrink-0 ${
                          registerRole === 'student'
                            ? 'bg-white text-[#2563EB]'
                            : 'bg-[#F1F5F9] text-[#4B5563]'
                        }`}
                      >
                        <GraduationCap className="w-4 h-4" />
                      </span>
                      <span className="text-xs sm:text-[13px] font-bold leading-tight">
                        {t('auth.registerForm.studentOption')}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRegisterRole('teacher');
                        setError('');
                        setPendingMessage('');
                      }}
                      className={`p-2.5 rounded-2xl border text-left transition-all flex items-center gap-2 ${
                        registerRole === 'teacher'
                          ? 'bg-[#FFF7ED] border-[#FB923C] text-[#9A3412] shadow-xs'
                          : 'bg-white border-slate-200 text-[#4B5563] hover:border-slate-300 hover:text-[#1F2937]'
                      }`}
                    >
                      <span
                        className={`w-7 h-7 rounded-xl flex items-center justify-center shrink-0 ${
                          registerRole === 'teacher'
                            ? 'bg-white text-[#EA580C]'
                            : 'bg-[#F1F5F9] text-[#4B5563]'
                        }`}
                      >
                        <UserCheck className="w-4 h-4" />
                      </span>
                      <span className="text-xs sm:text-[13px] font-bold leading-tight">
                        {t('auth.registerForm.teacherOption')}
                      </span>
                    </button>
                  </div>
                )}

                {error && (
                  <div className="mb-3 p-3 rounded-2xl bg-rose-50 border border-rose-200 text-xs sm:text-sm text-rose-800 font-medium">
                    {error}
                  </div>
                )}

                {forgotSuccess && (
                  <div className="mb-3 p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs sm:text-sm text-emerald-900 space-y-2">
                    <p className="font-bold">{forgotSuccess}</p>
                    <div className="flex flex-wrap gap-2">
                      {forgotTab === 'request' ? (
                        <button
                          type="button"
                          onClick={() => {
                            setForgotTab('reset');
                            setForgotSuccess('');
                          }}
                          className="px-3.5 py-1.5 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl"
                        >
                          {t('auth.forgot.haveCodeBtn')}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => navigateToAuthPage('login')}
                          className="px-3.5 py-1.5 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl"
                        >
                          {t('auth.forgot.loginNowBtn')}
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {pendingMessage && (
                  <div className="mb-3 p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs sm:text-sm text-emerald-900 space-y-2">
                    <p className="font-bold">{pendingMessage}</p>
                    {pendingUsername && (
                      <p className="text-xs text-emerald-800 leading-relaxed">
                        {t('auth.registerForm.pendingUsernamePrefix')}{' '}
                        <span className="font-mono font-semibold bg-white px-1.5 py-0.5 rounded-md border border-emerald-200">
                          {pendingUsername}
                        </span>
                        . {t('auth.registerForm.pendingUsernameSuffix')}{' '}
                        <span className="font-semibold">{t('auth.registerForm.pendingAdminMenu')}</span>.
                      </p>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        if (pendingUsername) setUsername(pendingUsername);
                        navigateToAuthPage('login');
                      }}
                      className="px-3.5 py-1.5 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl"
                    >
                      {t('auth.registerForm.backToLogin')}
                    </button>
                  </div>
                )}

                <form onSubmit={handleSubmit} className="space-y-2.5 sm:space-y-3">
                  {(mode === 'bootstrap' || mode === 'register') && (
                    <div>
                      <label className="block text-xs sm:text-[13px] font-semibold text-[#1F2937] mb-1" htmlFor="auth-fullname">
                        {t('auth.registerForm.fullNameLabel')}
                      </label>
                      <div className="relative">
                        <UserCheck className="w-4 h-4 text-[#4B5563] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          id="auth-fullname"
                          type="text"
                          required
                          minLength={2}
                          value={fullName}
                          onChange={(e) => setFullName(e.target.value)}
                          placeholder={
                            mode === 'register' && registerRole === 'teacher'
                              ? t('auth.registerForm.teacherFullNamePlaceholder')
                              : t('auth.registerForm.studentFullNamePlaceholder')
                          }
                          className="w-full pl-9 pr-3.5 py-2 sm:py-2.5 text-sm bg-white border border-slate-200 rounded-xl sm:rounded-2xl text-[#1F2937] placeholder:text-slate-400 focus:outline-none focus:ring-4 focus:ring-[#3B82F6]/15 focus:border-[#3B82F6]"
                        />
                      </div>
                    </div>
                  )}

                  <div>
                    <label className="block text-xs sm:text-[13px] font-semibold text-[#1F2937] mb-1" htmlFor="auth-username">
                      {t('auth.login.usernameLabel')}
                    </label>
                    <div className="relative">
                      <UserIcon className="w-4 h-4 text-[#4B5563] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="auth-username"
                        type="text"
                        required
                        autoComplete="username"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder={
                          mode === 'register'
                            ? registerRole === 'teacher'
                              ? t('auth.registerForm.teacherUsernamePlaceholder')
                              : t('auth.registerForm.studentUsernamePlaceholder')
                            : t('auth.login.usernamePlaceholder')
                        }
                        className={`w-full pl-9 pr-3.5 py-2 sm:py-2.5 text-sm bg-white border rounded-xl sm:rounded-2xl text-[#1F2937] placeholder:text-slate-400 focus:outline-none focus:ring-4 focus:ring-[#3B82F6]/15 ${
                          mode === 'register' && usernameInvalidFormat
                            ? 'border-amber-400 focus:border-amber-500'
                            : 'border-slate-200 focus:border-[#3B82F6]'
                        }`}
                      />
                    </div>
                    {mode === 'register' && (
                      <p
                        className={`mt-1 text-[11px] leading-snug ${
                          usernameInvalidFormat ? 'text-amber-700 font-semibold' : 'text-[#4B5563]'
                        }`}
                      >
                        {t('auth.registerForm.usernameHint')}
                      </p>
                    )}
                  </div>

                  {/* Password row: single field in login/bootstrap; side-by-side Password + Confirm Password in register */}
                  {mode === 'register' ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label
                          className="block text-xs sm:text-[13px] font-semibold text-[#1F2937] mb-1 truncate"
                          htmlFor="auth-password"
                        >
                          {t('auth.login.passwordLabel')}
                        </label>
                        <div className="relative">
                          <Lock className="w-4 h-4 text-[#4B5563] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="auth-password"
                            type={showPassword ? 'text' : 'password'}
                            required
                            minLength={6}
                            autoComplete="new-password"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            placeholder={t('auth.login.passwordPlaceholder')}
                            className="w-full pl-9 pr-9 py-2 sm:py-2.5 text-sm bg-white border border-slate-200 rounded-xl sm:rounded-2xl text-[#1F2937] placeholder:text-slate-400 focus:outline-none focus:ring-4 focus:ring-[#3B82F6]/15 focus:border-[#3B82F6]"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPassword((v) => !v)}
                            aria-label={showPassword ? t('auth.login.hidePassword') : t('auth.login.showPassword')}
                            className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[#4B5563] hover:text-[#1F2937] rounded-lg"
                          >
                            {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                      </div>

                      <div>
                        <label
                          className="block text-xs sm:text-[13px] font-semibold text-[#1F2937] mb-1 truncate"
                          htmlFor="auth-confirm-password"
                        >
                          {t('auth.registerForm.confirmPasswordLabel')}
                        </label>
                        <div className="relative">
                          <Lock className="w-4 h-4 text-[#4B5563] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="auth-confirm-password"
                            type={showPassword ? 'text' : 'password'}
                            required
                            minLength={6}
                            autoComplete="new-password"
                            value={confirmPassword}
                            onChange={(e) => setConfirmPassword(e.target.value)}
                            placeholder={t('auth.registerForm.confirmPasswordPlaceholder')}
                            className={`w-full pl-9 pr-3.5 py-2 sm:py-2.5 text-sm bg-white border rounded-xl sm:rounded-2xl text-[#1F2937] placeholder:text-slate-400 focus:outline-none focus:ring-4 focus:ring-[#3B82F6]/15 ${
                              confirmPassword && confirmPassword !== password
                                ? 'border-rose-400 focus:border-rose-500'
                                : 'border-slate-200 focus:border-[#3B82F6]'
                            }`}
                          />
                        </div>
                      </div>
                    </div>
                  ) : (
                    mode !== 'forgot' && (
                      <div>
                        <label
                          className="block text-xs sm:text-[13px] font-semibold text-[#1F2937] mb-1"
                          htmlFor="auth-password"
                        >
                          {t('auth.login.passwordLabel')}
                        </label>
                        <div className="relative">
                          <Lock className="w-4 h-4 text-[#4B5563] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="auth-password"
                            type={showPassword ? 'text' : 'password'}
                            required
                            minLength={6}
                            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            placeholder={t('auth.login.passwordPlaceholder')}
                            className="w-full pl-9 pr-10 py-2.5 text-sm sm:text-[15px] bg-white border border-slate-200 rounded-2xl text-[#1F2937] placeholder:text-slate-400 focus:outline-none focus:ring-4 focus:ring-[#3B82F6]/15 focus:border-[#3B82F6]"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPassword((v) => !v)}
                            aria-label={showPassword ? t('auth.login.hidePassword') : t('auth.login.showPassword')}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-[#4B5563] hover:text-[#1F2937] rounded-xl"
                          >
                            {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                      </div>
                    )
                  )}

                  {mode === 'forgot' && forgotTab === 'reset' && (
                    <>
                      <div>
                        <label
                          className="block text-xs sm:text-[13px] font-semibold text-[#1F2937] mb-1"
                          htmlFor="auth-forgot-code"
                        >
                          {t('auth.forgot.recoveryCodeLabel')}
                        </label>
                        <div className="relative">
                          <KeyRound className="w-4 h-4 text-[#4B5563] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="auth-forgot-code"
                            type="text"
                            required
                            value={forgotCode}
                            onChange={(e) => setForgotCode(e.target.value)}
                            placeholder={t('auth.forgot.recoveryCodePlaceholder')}
                            className="w-full pl-9 pr-3.5 py-2.5 text-sm bg-white border border-slate-200 rounded-2xl text-[#1F2937] placeholder:text-slate-400 focus:outline-none focus:ring-4 focus:ring-[#3B82F6]/15 focus:border-[#3B82F6]"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label
                            className="block text-xs sm:text-[13px] font-semibold text-[#1F2937] mb-1 truncate"
                            htmlFor="auth-new-password"
                          >
                            {t('auth.forgot.newPasswordLabel')}
                          </label>
                          <div className="relative">
                            <Lock className="w-4 h-4 text-[#4B5563] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              id="auth-new-password"
                              type={showPassword ? 'text' : 'password'}
                              required
                              minLength={6}
                              autoComplete="new-password"
                              value={newPassword}
                              onChange={(e) => setNewPassword(e.target.value)}
                              placeholder={t('auth.forgot.newPasswordPlaceholder')}
                              className="w-full pl-9 pr-9 py-2.5 text-sm bg-white border border-slate-200 rounded-2xl text-[#1F2937] placeholder:text-slate-400 focus:outline-none focus:ring-4 focus:ring-[#3B82F6]/15 focus:border-[#3B82F6]"
                            />
                            <button
                              type="button"
                              onClick={() => setShowPassword((v) => !v)}
                              aria-label={showPassword ? t('auth.login.hidePassword') : t('auth.login.showPassword')}
                              className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[#4B5563] hover:text-[#1F2937] rounded-lg"
                            >
                              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                            </button>
                          </div>
                        </div>

                        <div>
                          <label
                            className="block text-xs sm:text-[13px] font-semibold text-[#1F2937] mb-1 truncate"
                            htmlFor="auth-confirm-new-password"
                          >
                            {t('auth.forgot.confirmPasswordLabel')}
                          </label>
                          <div className="relative">
                            <Lock className="w-4 h-4 text-[#4B5563] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              id="auth-confirm-new-password"
                              type={showPassword ? 'text' : 'password'}
                              required
                              minLength={6}
                              autoComplete="new-password"
                              value={confirmNewPassword}
                              onChange={(e) => setConfirmNewPassword(e.target.value)}
                              placeholder={t('auth.forgot.confirmPasswordPlaceholder')}
                              className={`w-full pl-9 pr-3.5 py-2.5 text-sm bg-white border rounded-2xl text-[#1F2937] placeholder:text-slate-400 focus:outline-none focus:ring-4 focus:ring-[#3B82F6]/15 ${
                                confirmNewPassword && confirmNewPassword !== newPassword
                                  ? 'border-rose-400 focus:border-rose-500'
                                  : 'border-slate-200 focus:border-[#3B82F6]'
                              }`}
                            />
                          </div>
                        </div>
                      </div>
                    </>
                  )}

                  {mode === 'forgot' && forgotTab === 'request' && (
                    <div className="p-3 rounded-2xl bg-[#EFF6FF] border border-blue-200/80 text-xs text-[#1E3A8A] leading-relaxed">
                      {t('auth.forgot.requestNotice')}
                    </div>
                  )}

                  {/* Recovery Code + Class Code side-by-side on the same row in Register */}
                  {mode === 'register' && (
                    <div
                      className={`grid grid-cols-1 ${
                        registerRole === 'student' ? 'sm:grid-cols-2' : ''
                      } gap-2.5`}
                    >
                      <div>
                        <label
                          className="block text-xs sm:text-[13px] font-semibold text-[#1F2937] mb-1 truncate"
                          htmlFor="auth-recovery-code"
                          title={`${t('auth.registerForm.recoveryLabel')} ${t('auth.registerForm.recoveryHint')}`}
                        >
                          {t('auth.registerForm.recoveryLabel')}{' '}
                          <span className="font-normal text-[11px] text-[#4B5563]">
                            {t('auth.registerForm.recoveryHint')}
                          </span>
                        </label>
                        <div className="relative">
                          <ShieldCheck className="w-4 h-4 text-[#4B5563] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="auth-recovery-code"
                            type="text"
                            value={recoveryCode}
                            onChange={(e) => setRecoveryCode(e.target.value)}
                            placeholder={t('auth.registerForm.recoveryPlaceholder')}
                            className="w-full pl-9 pr-3.5 py-2 sm:py-2.5 text-sm bg-white border border-slate-200 rounded-xl sm:rounded-2xl text-[#1F2937] placeholder:text-slate-400 focus:outline-none focus:ring-4 focus:ring-[#3B82F6]/15 focus:border-[#3B82F6]"
                          />
                        </div>
                      </div>

                      {registerRole === 'student' && (
                        <div>
                          <label
                            className="block text-xs sm:text-[13px] font-semibold text-[#1F2937] mb-1 truncate"
                            htmlFor="auth-class-code"
                            title={`${t('auth.registerForm.classCodeLabel')} ${t('auth.registerForm.classCodeHint')}`}
                          >
                            {t('auth.registerForm.classCodeLabel')}{' '}
                            <span className="font-normal text-[11px] text-[#4B5563]">
                              {t('auth.registerForm.classCodeHint')}
                            </span>
                          </label>
                          <div className="relative">
                            <KeyRound className="w-4 h-4 text-[#4B5563] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              id="auth-class-code"
                              type="text"
                              value={classCode}
                              onChange={(e) => setClassCode(e.target.value.toUpperCase())}
                              placeholder={t('auth.registerForm.classCodePlaceholder')}
                              className="w-full pl-9 pr-3.5 py-2 sm:py-2.5 text-sm font-mono uppercase bg-white border border-slate-200 rounded-xl sm:rounded-2xl text-[#1F2937] placeholder:font-sans placeholder:normal-case placeholder:text-slate-400 focus:outline-none focus:ring-4 focus:ring-[#3B82F6]/15 focus:border-[#3B82F6]"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {mode === 'bootstrap' && (
                    <div className="space-y-2.5 pt-1">
                      <label className="flex items-start gap-2.5 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={seedSample}
                          onChange={(e) => setSeedSample(e.target.checked)}
                          className="mt-1 h-4 w-4 rounded border-slate-300 text-[#2563EB] focus:ring-[#3B82F6]"
                        />
                        <span className="text-xs sm:text-sm text-[#4B5563] leading-snug">
                          {t('auth.bootstrap.seedSampleLabel')}
                        </span>
                      </label>

                      <label className="flex items-start gap-2.5 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={createStarters}
                          onChange={(e) => setCreateStarters(e.target.checked)}
                          className="mt-1 h-4 w-4 rounded border-slate-300 text-[#2563EB] focus:ring-[#3B82F6]"
                        />
                        <span className="text-xs sm:text-sm text-[#4B5563] leading-snug">
                          {t('auth.bootstrap.createStartersLabel')}
                        </span>
                      </label>

                      {createStarters && (
                        <div className="p-3 rounded-2xl bg-[#F8FAFC] border border-slate-200 space-y-2.5">
                          <div className="space-y-1.5">
                            <p className="text-xs font-bold text-[#1F2937]">
                              {t('auth.bootstrap.starterTeacherTitle')}
                            </p>
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                              <input
                                type="text"
                                required
                                value={starterTeacherUsername}
                                onChange={(e) => setStarterTeacherUsername(e.target.value)}
                                placeholder={t('auth.bootstrap.starterUsername')}
                                className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-xl"
                              />
                              <input
                                type="text"
                                required
                                value={starterTeacherName}
                                onChange={(e) => setStarterTeacherName(e.target.value)}
                                placeholder={t('auth.bootstrap.starterFullName')}
                                className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-xl"
                              />
                              <input
                                type="password"
                                required
                                minLength={6}
                                value={starterTeacherPass}
                                onChange={(e) => setStarterTeacherPass(e.target.value)}
                                placeholder={t('auth.bootstrap.starterPassword')}
                                className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-xl"
                              />
                            </div>
                          </div>

                          <div className="space-y-1.5 pt-2 border-t border-slate-200">
                            <p className="text-xs font-bold text-[#1F2937]">
                              {t('auth.bootstrap.starterStudentTitle')}
                            </p>
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                              <input
                                type="text"
                                required
                                value={starterStudentUsername}
                                onChange={(e) => setStarterStudentUsername(e.target.value)}
                                placeholder={t('auth.bootstrap.starterUsername')}
                                className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-xl"
                              />
                              <input
                                type="text"
                                required
                                value={starterStudentName}
                                onChange={(e) => setStarterStudentName(e.target.value)}
                                placeholder={t('auth.bootstrap.starterFullName')}
                                className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-xl"
                              />
                              <input
                                type="password"
                                required
                                minLength={6}
                                value={starterStudentPass}
                                onChange={(e) => setStarterStudentPass(e.target.value)}
                                placeholder={t('auth.bootstrap.starterPassword')}
                                className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-xl"
                              />
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Sticky at bottom on mobile so CTA stays visible; inline on desktop */}
                  <div className="sticky bottom-2 z-20 pt-1.5 -mx-1 px-1 bg-white/95 backdrop-blur-sm rounded-2xl lg:static lg:p-0 lg:m-0 lg:bg-transparent lg:backdrop-blur-none">
                    <button
                      type="submit"
                      disabled={loading}
                      className="w-full py-2.5 sm:py-3 px-5 bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 text-white text-sm sm:text-[15px] font-bold rounded-2xl shadow-[0_4px_0_0_#1E40AF] active:translate-y-[1px] transition-all flex items-center justify-center gap-2 whitespace-nowrap"
                    >
                      <span>
                        {loading
                          ? t('common.processing')
                          : mode === 'bootstrap'
                            ? t('auth.bootstrap.submit')
                            : mode === 'forgot'
                              ? forgotTab === 'request'
                                ? t('auth.forgot.submitRequest')
                                : t('auth.forgot.submitReset')
                              : mode === 'register'
                                ? registerRole === 'teacher'
                                  ? t('auth.registerForm.submitTeacher')
                                  : t('auth.registerForm.submitStudent')
                                : t('auth.login.submit')}
                      </span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>
                </form>

                {bootstrapStatus.hasAdmin && mode === 'login' && (
                  <div className="mt-4 pt-3.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm text-[#4B5563]">
                    <div className="flex items-center gap-1.5">
                      <span>{t('auth.login.noAccount')}</span>
                      <a
                        href="/dang-ky"
                        onClick={(e) => {
                          e.preventDefault();
                          navigateToAuthPage('register', { role: 'student' });
                        }}
                        className="font-bold text-[#2563EB] hover:underline"
                      >
                        {t('auth.login.registerNow')}
                      </a>
                    </div>
                    <a
                      href="/quen-mat-khau"
                      onClick={(e) => {
                        e.preventDefault();
                        navigateToAuthPage('forgot');
                      }}
                      className="font-semibold text-[#4B5563] hover:text-[#2563EB] hover:underline"
                    >
                      {t('auth.login.forgotPassword')}
                    </a>
                  </div>
                )}

                {bootstrapStatus.hasAdmin && mode === 'forgot' && (
                  <div className="mt-4 pt-3.5 border-t border-slate-100 flex items-center justify-between gap-3 text-xs sm:text-sm text-[#4B5563]">
                    <a
                      href="/dang-nhap"
                      onClick={(e) => {
                        e.preventDefault();
                        navigateToAuthPage('login');
                      }}
                      className="font-bold text-[#2563EB] hover:underline"
                    >
                      {t('auth.forgot.backToSignIn')}
                    </a>
                    <a
                      href="/dang-ky"
                      onClick={(e) => {
                        e.preventDefault();
                        navigateToAuthPage('register', { role: 'student' });
                      }}
                      className="font-semibold text-[#4B5563] hover:text-[#2563EB] hover:underline"
                    >
                      {t('auth.login.registerNow')}
                    </a>
                  </div>
                )}
              </div>

              {/* Right Column: Bright Pastel Illustration & Heading (hidden on mobile/tablet) */}
              <div className="hidden lg:flex lg:col-span-6 flex-col justify-between bg-gradient-to-br from-[#EFF6FF] via-[#FFFFFF] to-[#FFF8EE] border border-blue-100/90 rounded-3xl p-6 xl:p-7 shadow-[0_14px_40px_-16px_rgba(37,99,235,0.12)] animate-fade-up">
                <div className="max-w-lg mb-2">
                  <div className="inline-flex items-center gap-2 text-xs sm:text-sm font-bold text-[#EA580C] mb-1.5">
                    <Sparkles className="w-4 h-4" />
                    <span>{t('auth.hero.eyebrow')}</span>
                  </div>
                  <h2 className="font-display text-2xl xl:text-[30px] font-extrabold text-[#1F2937] leading-tight text-balance">
                    {t('auth.hero.title')}
                  </h2>
                  <p className="text-sm xl:text-[15px] text-[#4B5563] mt-1.5 leading-relaxed">
                    {t('auth.hero.subtitle')}
                  </p>
                </div>

                <div className="my-1 [&_svg]:max-w-[390px] xl:[&_svg]:max-w-[430px] [&_svg]:max-h-[285px]">
                  <HeroIllustration />
                </div>

                {bootstrapStatus.hasAdmin && (
                  <div className="mt-2 pt-3 border-t border-slate-200/70 flex items-center justify-between text-xs text-[#4B5563]">
                    <span>{t('auth.headerSubtitle')}</span>
                    <a
                      href="/#features"
                      onClick={(e) => {
                        e.preventDefault();
                        navigateToAuthPage('intro', { scrollToId: 'features' });
                      }}
                      className="inline-flex items-center gap-1 font-bold text-[#2563EB] hover:underline"
                    >
                      <span>{t('auth.hero.exploreFeatures')}</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </a>
                  </div>
                )}
              </div>
            </div>
          </section>
        </main>
      )}
    </div>
  );
};
