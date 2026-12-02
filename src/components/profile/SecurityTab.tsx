import {
  AlertTriangle,
  Check,
  Eye,
  EyeOff,
  History,
  KeyRound,
  Laptop,
  LogOut,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import React from 'react';
import type { ActiveSessionItem, PasswordStrengthInfo } from '../../hooks/useProfileModalState.ts';
import { useTranslation } from '../../i18n/index.tsx';
import type { SecurityLogEntry } from '../../types.ts';

interface SecurityTabProps {
  currentPassword: string;
  onCurrentPasswordChange: (val: string) => void;
  newPassword: string;
  onNewPasswordChange: (val: string) => void;
  confirmPassword: string;
  onConfirmPasswordChange: (val: string) => void;
  showCurrentPw: boolean;
  onToggleCurrentPw: () => void;
  showNewPw: boolean;
  onToggleNewPw: () => void;
  showConfirmPw: boolean;
  onToggleConfirmPw: () => void;
  capsLockOn: boolean;
  onCapsLockCheck: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  passwordStrength: PasswordStrengthInfo;
  passwordError: string;
  onGeneratePassword: () => void;
  onSubmitPassword: () => void;
  sessions: ActiveSessionItem[];
  onRevokeSession: (sessionId: string) => void;
  onRevokeOtherSessions: () => void;
  securityLogs: SecurityLogEntry[];
  insightsLoading: boolean;
}

export const SecurityTab: React.FC<SecurityTabProps> = ({
  currentPassword,
  onCurrentPasswordChange,
  newPassword,
  onNewPasswordChange,
  confirmPassword,
  onConfirmPasswordChange,
  showCurrentPw,
  onToggleCurrentPw,
  showNewPw,
  onToggleNewPw,
  showConfirmPw,
  onToggleConfirmPw,
  capsLockOn,
  onCapsLockCheck,
  passwordStrength,
  passwordError,
  onGeneratePassword,
  onSubmitPassword,
  sessions,
  onRevokeSession,
  onRevokeOtherSessions,
  securityLogs,
  insightsLoading,
}) => {
  const { t, formatDateTime } = useTranslation();

  const strengthColors: Record<number, string> = {
    0: 'bg-slate-200',
    1: 'bg-rose-500',
    2: 'bg-amber-500',
    3: 'bg-blue-500',
    4: 'bg-emerald-500',
  };

  const formatLogAction = (action: string) => {
    const translated = t(`security.logActions.${action}`);
    return translated || action;
  };

  return (
    <div className="space-y-6">
      {/* Change Password */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSubmitPassword();
        }}
        className="rounded-2xl bg-[#F8FAFC] border border-slate-200/80 p-4 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-[#2563EB]" />
            <h3 className="text-sm font-bold text-[#1E3A5F]">{t('security.changePasswordTitle')}</h3>
          </div>
          <button
            type="button"
            onClick={onGeneratePassword}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#EFF6FF] hover:bg-[#DBEAFE] text-[#2563EB] text-xs font-semibold border border-[#2563EB]/20 transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{t('security.generateStrong')}</span>
          </button>
        </div>

        {capsLockOn && (
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-medium">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>{t('security.capsLockOn')}</span>
          </div>
        )}

        <div className="space-y-3">
          <div>
            <label className="block text-xs font-semibold text-[#1E3A5F] mb-1">
              {t('security.currentPassword')}
            </label>
            <div className="relative">
              <input
                type={showCurrentPw ? 'text' : 'password'}
                value={currentPassword}
                onChange={(e) => onCurrentPasswordChange(e.target.value)}
                onKeyUp={onCapsLockCheck}
                onKeyDown={onCapsLockCheck}
                placeholder={t('security.currentPasswordPlaceholder')}
                className="w-full pl-3 pr-9 py-2 text-sm rounded-xl border border-slate-300 bg-white text-[#1F2937] focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/20"
              />
              <button
                type="button"
                onClick={onToggleCurrentPw}
                aria-label={showCurrentPw ? t('security.hideCurrentPw') : t('security.showCurrentPw')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-[#1E3A5F]"
              >
                {showCurrentPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[#1E3A5F] mb-1">
                {t('security.newPassword')}
              </label>
              <div className="relative">
                <input
                  type={showNewPw ? 'text' : 'password'}
                  value={newPassword}
                  onChange={(e) => onNewPasswordChange(e.target.value)}
                  onKeyUp={onCapsLockCheck}
                  onKeyDown={onCapsLockCheck}
                  placeholder={t('security.newPasswordPlaceholder')}
                  className="w-full pl-3 pr-9 py-2 text-sm rounded-xl border border-slate-300 bg-white text-[#1F2937] focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/20"
                />
                <button
                  type="button"
                  onClick={onToggleNewPw}
                  aria-label={showNewPw ? t('security.hideNewPw') : t('security.showNewPw')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-[#1E3A5F]"
                >
                  {showNewPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#1E3A5F] mb-1">
                {t('security.confirmPassword')}
              </label>
              <div className="relative">
                <input
                  type={showConfirmPw ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={(e) => onConfirmPasswordChange(e.target.value)}
                  onKeyUp={onCapsLockCheck}
                  onKeyDown={onCapsLockCheck}
                  placeholder={t('security.confirmPasswordPlaceholder')}
                  className="w-full pl-3 pr-9 py-2 text-sm rounded-xl border border-slate-300 bg-white text-[#1F2937] focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/20"
                />
                <button
                  type="button"
                  onClick={onToggleConfirmPw}
                  aria-label={showConfirmPw ? t('security.hideConfirmPw') : t('security.showConfirmPw')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-[#1E3A5F]"
                >
                  {showConfirmPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Password Strength Meter & Checklist */}
        <div className="space-y-2 pt-1">
          <div className="flex items-center justify-between text-xs">
            <span className="text-[#4B5563] font-medium">{t('security.strengthLabel')}</span>
            <span className="font-bold text-[#1E3A5F]">{t(passwordStrength.labelKey)}</span>
          </div>
          <div className="grid grid-cols-4 gap-1.5">
            {[1, 2, 3, 4].map((level) => (
              <div
                key={level}
                className={`h-1.5 rounded-full transition-colors ${
                  passwordStrength.score >= level ? strengthColors[passwordStrength.score] : 'bg-slate-200'
                }`}
              />
            ))}
          </div>
          <div className="flex flex-wrap gap-x-3 gap-y-1 pt-1">
            {(
              [
                ['minLen', 'security.checklist.minLen'],
                ['upper', 'security.checklist.upper'],
                ['lower', 'security.checklist.lower'],
                ['digit', 'security.checklist.digit'],
                ['special', 'security.checklist.special'],
              ] as const
            ).map(([key, labelKey]) => {
              const ok = passwordStrength.checks[key];
              return (
                <span
                  key={key}
                  className={`inline-flex items-center gap-1 text-[11px] ${
                    ok ? 'text-emerald-700 font-semibold' : 'text-[#6B7280]'
                  }`}
                >
                  <Check className={`w-3 h-3 ${ok ? 'text-emerald-600' : 'text-slate-300'}`} />
                  <span>{t(labelKey)}</span>
                </span>
              );
            })}
          </div>
        </div>

        {passwordError && (
          <div className="px-3.5 py-2 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-xl">
            {passwordError}
          </div>
        )}
      </form>

      {/* Active Sessions */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Laptop className="w-4 h-4 text-[#2563EB]" />
            <h3 className="text-sm font-bold text-[#1E3A5F]">
              {t('security.sessionsTitle', { count: sessions.length })}
            </h3>
          </div>
          {sessions.length > 1 && (
            <button
              type="button"
              onClick={onRevokeOtherSessions}
              className="text-xs font-semibold text-rose-600 hover:text-rose-700 inline-flex items-center gap-1"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>{t('security.revokeOthers')}</span>
            </button>
          )}
        </div>

        <div className="space-y-2">
          {sessions.map((session) => (
            <div
              key={session.id}
              className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-white border border-slate-200/80"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="w-8 h-8 rounded-lg bg-[#EFF6FF] text-[#2563EB] flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="text-xs sm:text-sm font-semibold text-[#1E3A5F] truncate">
                      {session.deviceName}
                    </p>
                    {session.isCurrent && (
                      <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                        {t('security.currentBadge')}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-[#6B7280] truncate">
                    {t(session.locationKey)} · {t(session.lastActiveKey)}
                  </p>
                </div>
              </div>
              {!session.isCurrent && (
                <button
                  type="button"
                  onClick={() => onRevokeSession(session.id)}
                  title={t('security.revokeSessionTitle')}
                  className="px-2.5 py-1 text-xs font-medium text-rose-600 hover:bg-rose-50 rounded-lg border border-rose-200"
                >
                  {t('security.logoutBtn')}
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Security Logs */}
      <div className="space-y-2.5">
        <div className="flex items-center gap-2">
          <History className="w-4 h-4 text-[#2563EB]" />
          <h3 className="text-sm font-bold text-[#1E3A5F]">{t('security.logsTitle')}</h3>
        </div>

        {insightsLoading ? (
          <p className="text-xs text-[#6B7280] py-2">{t('security.logsLoading')}</p>
        ) : securityLogs.length === 0 ? (
          <p className="text-xs text-[#6B7280] py-2">{t('security.logsEmpty')}</p>
        ) : (
          <div className="space-y-1.5">
            {securityLogs.map((log) => (
              <div
                key={log.id}
                className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl bg-[#F8FAFC] border border-slate-200/70 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-[#1E3A5F] truncate">{formatLogAction(log.action)}</p>
                  <p className="text-[11px] text-[#6B7280] truncate">
                    {log.ip_masked} · {log.device_info}
                  </p>
                </div>
                <span className="text-[11px] text-[#6B7280] whitespace-nowrap tabular-nums">
                  {formatDateTime(log.created_at)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
