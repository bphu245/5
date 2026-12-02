import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isSupportedLanguage, useTranslation } from '../i18n/index.tsx';
import { apiFetch } from '../lib/api.ts';
import type {
  AppLanguage,
  ProfileInsightsResponse,
  SecurityLogEntry,
  ThemeMode,
  User,
  UserPreferences,
} from '../types.ts';

export type ProfileTab = 'profile' | 'avatar' | 'security' | 'preferences';

export interface ActiveSessionItem {
  id: string;
  deviceName: string;
  locationKey: string;
  lastActiveKey: string;
  isCurrent: boolean;
}

export interface PasswordStrengthInfo {
  score: number;
  labelKey: string;
  checks: {
    minLen: boolean;
    upper: boolean;
    lower: boolean;
    digit: boolean;
    special: boolean;
  };
}

export const DEFAULT_USER_PREFERENCES: UserPreferences = {
  themeMode: 'light',
  fontSize: 'md',
  reduceMotion: false,
  language: 'vi',
  notifications: {
    newExam: true,
    examResult: true,
    examReminder: true,
  },
};

export function parseUserPreferences(
  rawJson?: string | null,
  fallbackTheme: ThemeMode = 'light',
  fallbackLanguage: AppLanguage = 'vi'
): UserPreferences {
  const base: UserPreferences = {
    themeMode: fallbackTheme,
    fontSize: 'md',
    reduceMotion: false,
    language: fallbackLanguage,
    notifications: { ...DEFAULT_USER_PREFERENCES.notifications },
  };

  if (!rawJson) return base;
  try {
    const parsed = JSON.parse(rawJson) as Partial<UserPreferences>;
    if (!parsed || typeof parsed !== 'object') return base;
    return {
      themeMode:
        parsed.themeMode === 'light' || parsed.themeMode === 'dark' || parsed.themeMode === 'system'
          ? parsed.themeMode
          : base.themeMode,
      fontSize:
        parsed.fontSize === 'sm' || parsed.fontSize === 'md' || parsed.fontSize === 'lg'
          ? parsed.fontSize
          : base.fontSize,
      reduceMotion: typeof parsed.reduceMotion === 'boolean' ? parsed.reduceMotion : base.reduceMotion,
      language: isSupportedLanguage(parsed.language) ? parsed.language : base.language,
      notifications: {
        newExam:
          typeof parsed.notifications?.newExam === 'boolean'
            ? parsed.notifications.newExam
            : base.notifications.newExam,
        examResult:
          typeof parsed.notifications?.examResult === 'boolean'
            ? parsed.notifications.examResult
            : base.notifications.examResult,
        examReminder:
          typeof parsed.notifications?.examReminder === 'boolean'
            ? parsed.notifications.examReminder
            : base.notifications.examReminder,
      },
    };
  } catch {
    return base;
  }
}

interface UseProfileModalStateArgs {
  isOpen: boolean;
  user: User;
  activePreferences: UserPreferences;
  onUserUpdated: (updatedUser: User, avatarChanged?: boolean) => void;
  onPreviewPreferences?: (prefs: UserPreferences) => void;
  onPreferencesSaved?: (prefs: UserPreferences) => void;
  onClose: () => void;
}

function createInitialSessions(): ActiveSessionItem[] {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const browser = ua.includes('Firefox')
    ? 'Firefox'
    : ua.includes('Edg')
      ? 'Edge'
      : ua.includes('Safari') && !ua.includes('Chrome')
        ? 'Safari'
        : 'Chrome';
  const os = ua.includes('Windows')
    ? 'Windows'
    : ua.includes('Mac')
      ? 'macOS'
      : ua.includes('Android')
        ? 'Android'
        : 'Linux';

  return [
    {
      id: 'current',
      deviceName: `${browser} · ${os}`,
      locationKey: 'security.locationHcm',
      lastActiveKey: 'security.activeNow',
      isCurrent: true,
    },
  ];
}

export function useProfileModalState({
  isOpen,
  user,
  activePreferences,
  onUserUpdated,
  onPreviewPreferences,
  onPreferencesSaved,
  onClose,
}: UseProfileModalStateArgs) {
  const { t, formatTime, translateError } = useTranslation();

  const [activeTab, setActiveTab] = useState<ProfileTab>('profile');
  const [fullName, setFullName] = useState(user.full_name || '');
  const [email, setEmail] = useState(user.email || '');
  const [phone, setPhone] = useState(user.phone || '');
  const [birthDate, setBirthDate] = useState(user.birth_date || '');
  const [unit, setUnit] = useState(user.unit || '');
  const [bio, setBio] = useState(user.bio || '');
  const [draftAvatarUrl, setDraftAvatarUrl] = useState(user.avatar_url || '');
  const [draftPreferences, setDraftPreferences] = useState<UserPreferences>(activePreferences);
  const [initialPreferencesSnapshot, setInitialPreferencesSnapshot] = useState<UserPreferences>(activePreferences);

  const [roleStats, setRoleStats] = useState<Record<string, string | number> | null>(null);
  const [securityLogs, setSecurityLogs] = useState<SecurityLogEntry[]>([]);
  const [insightsLoading, setInsightsLoading] = useState(false);

  const [profileError, setProfileError] = useState('');
  const [avatarError, setAvatarError] = useState('');
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [cropSourceSrc, setCropSourceSrc] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrentPw, setShowCurrentPw] = useState(false);
  const [showNewPw, setShowNewPw] = useState(false);
  const [showConfirmPw, setShowConfirmPw] = useState(false);
  const [capsLockOn, setCapsLockOn] = useState(false);
  const [passwordError, setPasswordError] = useState('');

  const [sessions, setSessions] = useState<ActiveSessionItem[]>(() => createInitialSessions());

  const [savingProfile, setSavingProfile] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false);
  const [usernameCopied, setUsernameCopied] = useState(false);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setActiveTab('profile');
    setFullName(user.full_name || '');
    setEmail(user.email || '');
    setPhone(user.phone || '');
    setBirthDate(user.birth_date || '');
    setUnit(user.unit || '');
    setBio(user.bio || '');
    setDraftAvatarUrl(user.avatar_url || '');
    setDraftPreferences(activePreferences);
    setInitialPreferencesSnapshot(activePreferences);
    setProfileError('');
    setAvatarError('');
    setPasswordError('');
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setConfirmCloseOpen(false);
    setToast(null);
    setLastSavedAt(null);
    setSessions(createInitialSessions());

    let cancelled = false;
    setInsightsLoading(true);
    apiFetch<ProfileInsightsResponse>('/api/auth/profile-insights')
      .then((res) => {
        if (cancelled) return;
        setRoleStats(res.stats || {});
        setSecurityLogs(res.securityLogs || []);
      })
      .catch(() => {
        if (cancelled) return;
      })
      .finally(() => {
        if (!cancelled) setInsightsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, user.id]);

  const emailStatus = useMemo<'empty' | 'valid' | 'invalid'>(() => {
    const trimmed = email.trim();
    if (!trimmed) return 'empty';
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed) && trimmed.length <= 120 ? 'valid' : 'invalid';
  }, [email]);

  const phoneStatus = useMemo<'empty' | 'valid' | 'invalid'>(() => {
    const cleaned = phone.replace(/\s+/g, '');
    if (!cleaned) return 'empty';
    return /^(03|05|07|08|09)\d{8}$/.test(cleaned) ? 'valid' : 'invalid';
  }, [phone]);

  const completion = useMemo(() => {
    const hasName = fullName.trim().length >= 2;
    const hasEmail = emailStatus === 'valid';
    const hasPhone = phoneStatus === 'valid';
    const hasAvatar = draftAvatarUrl.trim().length > 0;
    const hasExtra = Boolean(birthDate.trim() || unit.trim() || bio.trim());

    let score = 0;
    if (hasName) score += 25;
    if (hasEmail) score += 25;
    if (hasPhone) score += 20;
    if (hasAvatar) score += 20;
    if (hasExtra) score += 10;

    let hint = t('profile.completion.complete');
    if (!hasName) hint = t('profile.completion.needName');
    else if (!hasEmail) hint = score >= 75 ? t('profile.completion.needEmail100') : t('profile.completion.needEmail');
    else if (!hasPhone) hint = score >= 80 ? t('profile.completion.needPhone100') : t('profile.completion.needPhone');
    else if (!hasAvatar) hint = score >= 80 ? t('profile.completion.needAvatar100') : t('profile.completion.needAvatar');

    return { percent: score, hint };
  }, [fullName, emailStatus, phoneStatus, draftAvatarUrl, birthDate, unit, bio, t]);

  const profileDirty = useMemo(() => {
    return (
      fullName.trim() !== (user.full_name || '').trim() ||
      email.trim() !== (user.email || '').trim() ||
      phone.replace(/\s+/g, '') !== (user.phone || '').replace(/\s+/g, '') ||
      birthDate.trim() !== (user.birth_date || '').trim() ||
      unit.trim() !== (user.unit || '').trim() ||
      bio.trim() !== (user.bio || '').trim() ||
      draftAvatarUrl !== (user.avatar_url || '')
    );
  }, [fullName, email, phone, birthDate, unit, bio, draftAvatarUrl, user]);

  const preferencesDirty = useMemo(() => {
    return JSON.stringify(draftPreferences) !== JSON.stringify(initialPreferencesSnapshot);
  }, [draftPreferences, initialPreferencesSnapshot]);

  const hasSavableChanges = profileDirty || preferencesDirty;
  const isBusy = savingProfile || savingPassword;

  const footerStatus = useMemo<'idle' | 'dirty' | 'saving' | 'saved'>(() => {
    if (isBusy) return 'saving';
    if (hasSavableChanges) return 'dirty';
    if (lastSavedAt) return 'saved';
    return 'idle';
  }, [isBusy, hasSavableChanges, lastSavedAt]);

  const passwordStrength = useMemo<PasswordStrengthInfo>(() => {
    const checks = {
      minLen: newPassword.length >= 6,
      upper: /[A-Z]/.test(newPassword),
      lower: /[a-z]/.test(newPassword),
      digit: /\d/.test(newPassword),
      special: /[^A-Za-z0-9]/.test(newPassword),
    };
    if (!newPassword) {
      return { score: 0, labelKey: 'security.strengthEmpty', checks };
    }
    const passed = Object.values(checks).filter(Boolean).length;
    const score = Math.min(4, Math.max(1, passed - 1));
    const labelMap: Record<number, string> = {
      1: 'security.strength.weak',
      2: 'security.strength.medium',
      3: 'security.strength.good',
      4: 'security.strength.strong',
    };
    return { score, labelKey: labelMap[score] || 'security.strength.weak', checks };
  }, [newPassword]);

  const updateDraftPreferences = useCallback(
    (updater: Partial<UserPreferences> | ((prev: UserPreferences) => UserPreferences)) => {
      setDraftPreferences((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : { ...prev, ...updater };
        onPreviewPreferences?.(next);
        return next;
      });
    },
    [onPreviewPreferences]
  );

  const copyUsername = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(user.username);
      setUsernameCopied(true);
      window.setTimeout(() => setUsernameCopied(false), 1800);
    } catch {
      // Ignore clipboard restriction
    }
  }, [user.username]);

  const validateAndOpenCropper = useCallback(
    (file: File) => {
      setAvatarError('');
      const validTypes = ['image/jpeg', 'image/png', 'image/webp'];
      if (!validTypes.includes(file.type)) {
        setAvatarError(t('profile.avatar.invalidFormat'));
        return;
      }
      if (file.size > 2 * 1024 * 1024) {
        setAvatarError(t('profile.avatar.fileTooLarge'));
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          setCropSourceSrc(reader.result);
        } else {
          setAvatarError(t('profile.avatar.readError'));
        }
      };
      reader.onerror = () => setAvatarError(t('profile.avatar.readError'));
      reader.readAsDataURL(file);
    },
    [t]
  );

  const handleSaveAll = useCallback(async () => {
    setProfileError('');
    setAvatarError('');
    setToast(null);

    const trimmedName = fullName.trim();
    if (trimmedName.length < 2) {
      const msg = t('profile.toasts.invalidName');
      setProfileError(msg);
      setToast({ type: 'error', message: msg });
      setActiveTab('profile');
      return;
    }
    if (emailStatus === 'invalid') {
      const msg = t('profile.toasts.invalidEmail');
      setProfileError(msg);
      setToast({ type: 'error', message: msg });
      setActiveTab('profile');
      return;
    }
    if (phoneStatus === 'invalid') {
      const msg = t('profile.toasts.invalidPhone');
      setProfileError(msg);
      setToast({ type: 'error', message: msg });
      setActiveTab('profile');
      return;
    }

    setSavingProfile(true);
    try {
      let latestUser = user;
      const avatarChanged = draftAvatarUrl !== (user.avatar_url || '');

      if (profileDirty) {
        const profileRes = await apiFetch<{ user: User }>('/api/auth/profile', {
          method: 'PUT',
          body: JSON.stringify({
            full_name: trimmedName,
            email: email.trim(),
            phone: phone.replace(/\s+/g, ''),
            birth_date: birthDate.trim(),
            unit: unit.trim(),
            bio: bio.trim(),
            avatar_url: draftAvatarUrl,
          }),
        });
        latestUser = profileRes.user;
      }

      if (preferencesDirty) {
        const prefRes = await apiFetch<{ user: User }>('/api/auth/preferences', {
          method: 'PUT',
          body: JSON.stringify({ preferences: draftPreferences }),
        });
        latestUser = prefRes.user;
        setInitialPreferencesSnapshot(draftPreferences);
        onPreferencesSaved?.(draftPreferences);
      }

      onUserUpdated(latestUser, avatarChanged);
      setLastSavedAt(formatTime(new Date()));

      const toastMsg =
        profileDirty && preferencesDirty
          ? t('profile.toasts.savedBoth')
          : preferencesDirty
            ? t('profile.toasts.savedPreferences')
            : avatarChanged && activeTab === 'avatar'
              ? t('profile.toasts.savedAvatar')
              : t('profile.toasts.savedProfile');
      setToast({ type: 'success', message: toastMsg });
    } catch (err) {
      const msg = translateError(err, 'profile.toasts.saveError');
      setProfileError(msg);
      setToast({ type: 'error', message: msg });
    } finally {
      setSavingProfile(false);
    }
  }, [
    fullName,
    email,
    phone,
    birthDate,
    unit,
    bio,
    draftAvatarUrl,
    draftPreferences,
    emailStatus,
    phoneStatus,
    profileDirty,
    preferencesDirty,
    user,
    activeTab,
    onUserUpdated,
    onPreferencesSaved,
    formatTime,
    t,
    translateError,
  ]);

  const generateStrongPassword = useCallback(() => {
    const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    const lower = 'abcdefghijkmnopqrstuvwxyz';
    const digits = '23456789';
    const special = '!@#$%&*';
    const all = upper + lower + digits + special;
    const chars = [
      upper[Math.floor(Math.random() * upper.length)],
      lower[Math.floor(Math.random() * lower.length)],
      digits[Math.floor(Math.random() * digits.length)],
      special[Math.floor(Math.random() * special.length)],
    ];
    for (let i = 0; i < 8; i++) {
      chars.push(all[Math.floor(Math.random() * all.length)]);
    }
    for (let i = chars.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [chars[i], chars[j]] = [chars[j], chars[i]];
    }
    const generated = chars.join('');
    setNewPassword(generated);
    setConfirmPassword(generated);
    setShowNewPw(true);
    setShowConfirmPw(true);
    setPasswordError('');
  }, []);

  const handleChangePassword = useCallback(async () => {
    setPasswordError('');
    setToast(null);
    if (!currentPassword) {
      setPasswordError(t('security.missingCurrentError'));
      return;
    }
    if (newPassword.length < 6) {
      setPasswordError(t('security.minLengthError'));
      return;
    }
    if (newPassword === currentPassword) {
      setPasswordError(t('security.sameAsCurrentError'));
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError(t('security.mismatchError'));
      return;
    }

    setSavingPassword(true);
    try {
      await apiFetch('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({
          current_password: currentPassword,
          new_password: newPassword,
          confirm_password: confirmPassword,
        }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setLastSavedAt(formatTime(new Date()));
      setToast({ type: 'success', message: t('profile.toasts.passwordChanged') });
    } catch (err) {
      const msg = translateError(err, 'profile.toasts.passwordChangeError');
      setPasswordError(msg);
      setToast({ type: 'error', message: msg });
    } finally {
      setSavingPassword(false);
    }
  }, [currentPassword, newPassword, confirmPassword, formatTime, t, translateError]);

  const revokeSession = useCallback(
    (sessionId: string) => {
      setSessions((prev) => prev.filter((s) => s.id !== sessionId || s.isCurrent));
      setToast({ type: 'success', message: t('profile.toasts.sessionRevoked') });
    },
    [t]
  );

  const revokeOtherSessions = useCallback(() => {
    setSessions((prev) => prev.filter((s) => s.isCurrent));
    setToast({ type: 'success', message: t('profile.toasts.otherSessionsRevoked') });
  }, [t]);

  const exportPersonalDataJson = useCallback(() => {
    const payload = {
      exportedAt: new Date().toISOString(),
      user: {
        id: user.id,
        username: user.username,
        full_name: fullName,
        email,
        phone,
        birth_date: birthDate,
        unit,
        bio,
        role: user.role,
        created_at: user.created_at,
      },
      preferences: draftPreferences,
      roleStats,
      securityLogs,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ntpexion-profile-${user.username}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setToast({ type: 'success', message: t('profile.toasts.exportedJson') });
  }, [user, fullName, email, phone, birthDate, unit, bio, draftPreferences, roleStats, securityLogs, t]);

  const discardAndClose = useCallback(() => {
    if (preferencesDirty) {
      onPreviewPreferences?.(initialPreferencesSnapshot);
    }
    setConfirmCloseOpen(false);
    onClose();
  }, [preferencesDirty, initialPreferencesSnapshot, onPreviewPreferences, onClose]);

  const requestClose = useCallback(() => {
    if (isBusy) return;
    if (hasSavableChanges) {
      setConfirmCloseOpen(true);
      return;
    }
    onClose();
  }, [isBusy, hasSavableChanges, onClose]);

  return {
    activeTab,
    setActiveTab,
    fullName,
    setFullName,
    email,
    setEmail,
    phone,
    setPhone,
    birthDate,
    setBirthDate,
    unit,
    setUnit,
    bio,
    setBio,
    draftAvatarUrl,
    setDraftAvatarUrl,
    draftPreferences,
    updateDraftPreferences,
    emailStatus,
    phoneStatus,
    usernameCopied,
    copyUsername,
    roleStats,
    securityLogs,
    insightsLoading,
    profileError,
    avatarError,
    setAvatarError,
    isDraggingFile,
    setIsDraggingFile,
    fileInputRef,
    cropSourceSrc,
    setCropSourceSrc,
    validateAndOpenCropper,
    currentPassword,
    setCurrentPassword,
    newPassword,
    setNewPassword,
    confirmPassword,
    setConfirmPassword,
    showCurrentPw,
    setShowCurrentPw,
    showNewPw,
    setShowNewPw,
    showConfirmPw,
    setShowConfirmPw,
    capsLockOn,
    setCapsLockOn,
    passwordStrength,
    passwordError,
    generateStrongPassword,
    handleChangePassword,
    sessions,
    revokeSession,
    revokeOtherSessions,
    exportPersonalDataJson,
    toast,
    setToast,
    completion,
    footerStatus,
    lastSavedAt,
    hasSavableChanges,
    savingProfile,
    savingPassword,
    isBusy,
    confirmCloseOpen,
    setConfirmCloseOpen,
    requestClose,
    discardAndClose,
    handleSaveAll,
  };
}
