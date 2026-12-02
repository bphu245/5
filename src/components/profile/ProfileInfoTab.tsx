import {
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  Copy,
  FileText,
  Mail,
  Phone,
  Shield,
  User as UserIcon,
  XCircle,
} from 'lucide-react';
import React from 'react';
import { useTranslation } from '../../i18n/index.tsx';
import type { User } from '../../types.ts';

interface ProfileInfoTabProps {
  user: User;
  fullName: string;
  onFullNameChange: (val: string) => void;
  email: string;
  onEmailChange: (val: string) => void;
  phone: string;
  onPhoneChange: (val: string) => void;
  birthDate: string;
  onBirthDateChange: (val: string) => void;
  unit: string;
  onUnitChange: (val: string) => void;
  bio: string;
  onBioChange: (val: string) => void;
  emailStatus: 'empty' | 'valid' | 'invalid';
  phoneStatus: 'empty' | 'valid' | 'invalid';
  usernameCopied: boolean;
  onCopyUsername: () => void;
  roleStats: Record<string, string | number> | null;
  insightsLoading: boolean;
  profileError: string;
  onSubmit: () => void;
}

export const ProfileInfoTab: React.FC<ProfileInfoTabProps> = ({
  user,
  fullName,
  onFullNameChange,
  email,
  onEmailChange,
  phone,
  onPhoneChange,
  birthDate,
  onBirthDateChange,
  unit,
  onUnitChange,
  bio,
  onBioChange,
  emailStatus,
  phoneStatus,
  usernameCopied,
  onCopyUsername,
  roleStats,
  insightsLoading,
  profileError,
  onSubmit,
}) => {
  const { t, formatDate } = useTranslation();
  const roleLabel = t(`common.roles.${user.role}`);
  const createdLabel = user.created_at ? formatDate(user.created_at) : t('common.notAvailable');
  const fullNameInvalid = fullName.trim().length > 0 && fullName.trim().length < 2;

  const statCards: Array<{ label: string; value: string | number }> = (() => {
    if (user.role === 'student') {
      const attempts = roleStats?.attemptsCount ?? 0;
      const avg = roleStats?.avgScore ?? 0;
      const best = roleStats?.bestScore ?? 0;
      return [
        { label: t('profile.stats.student.attempts'), value: attempts },
        { label: t('profile.stats.student.avgScore'), value: t('profile.stats.scoreOutOf10', { score: avg }) },
        { label: t('profile.stats.student.bestScore'), value: t('profile.stats.scoreOutOf10', { score: best }) },
      ];
    }
    if (user.role === 'teacher') {
      return [
        { label: t('profile.stats.teacher.questions'), value: roleStats?.questionsCount ?? 0 },
        { label: t('profile.stats.teacher.exams'), value: roleStats?.examsCount ?? 0 },
        { label: t('profile.stats.teacher.classes'), value: roleStats?.classesCount ?? 0 },
      ];
    }
    const lastLogin = roleStats?.lastLoginAt ? formatDate(String(roleStats.lastLoginAt)) : t('common.notAvailable');
    return [
      { label: t('profile.stats.admin.totalUsers'), value: roleStats?.totalUsers ?? 0 },
      { label: t('profile.stats.admin.totalExams'), value: roleStats?.totalExams ?? 0 },
      { label: t('profile.stats.admin.lastLogin'), value: lastLogin },
    ];
  })();

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
      className="space-y-5"
    >
      {/* Account Chips & Role Stats */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-[#EFF6FF] text-[#1E3A5F] border border-[#2563EB]/20 text-xs font-semibold">
            <Shield className="w-3.5 h-3.5 text-[#2563EB]" />
            {t('profile.chips.role', { role: roleLabel })}
          </span>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-slate-100 text-[#4B5563] border border-slate-200/80 text-xs font-medium">
            <Calendar className="w-3.5 h-3.5 text-slate-500" />
            {t('profile.chips.createdAt', { date: createdLabel })}
          </span>
        </div>

        <div className="grid grid-cols-3 gap-2.5">
          {statCards.map((card) => (
            <div
              key={card.label}
              className="rounded-xl bg-[#F8FAFC] border border-slate-200/80 px-3 py-2.5"
            >
              <p className="text-[11px] font-medium text-[#6B7280] truncate">{card.label}</p>
              <p className="text-sm sm:text-base font-bold text-[#1E3A5F] mt-0.5 tabular-nums truncate">
                {insightsLoading ? '—' : card.value}
              </p>
            </div>
          ))}
        </div>
      </div>

      {/* Form Fields */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label className="block text-xs font-semibold text-[#1E3A5F] mb-1.5">
            {t('profile.fields.fullName')} <span className="text-rose-500">*</span>
          </label>
          <div className="relative">
            <UserIcon className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={fullName}
              onChange={(e) => onFullNameChange(e.target.value)}
              placeholder={t('profile.fields.fullNamePlaceholder')}
              maxLength={100}
              className={`w-full pl-9 pr-3 py-2 text-sm rounded-xl border bg-white text-[#1F2937] focus:outline-none focus:ring-2 ${
                fullNameInvalid
                  ? 'border-rose-300 focus:ring-rose-200'
                  : 'border-slate-300 focus:border-[#2563EB] focus:ring-[#2563EB]/20'
              }`}
            />
          </div>
          {fullNameInvalid && (
            <p className="mt-1 text-[11px] text-rose-600">{t('profile.fields.fullNameError')}</p>
          )}
        </div>

        <div>
          <label className="block text-xs font-semibold text-[#1E3A5F] mb-1.5">
            {t('profile.fields.username')}
          </label>
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={`@${user.username}`}
              readOnly
              className="flex-1 px-3 py-2 text-sm rounded-xl border border-slate-200 bg-slate-50 text-[#4B5563] font-mono select-all"
            />
            <button
              type="button"
              onClick={onCopyUsername}
              title={t('profile.fields.copyUsername')}
              aria-label={t('profile.fields.copyUsername')}
              className="p-2 rounded-xl border border-slate-200 bg-white hover:bg-[#EFF6FF] text-[#4B5563] hover:text-[#2563EB] transition-colors"
            >
              {usernameCopied ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
            </button>
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-[#1E3A5F] mb-1.5">
            {t('profile.fields.email')}
          </label>
          <div className="relative">
            <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="email"
              value={email}
              onChange={(e) => onEmailChange(e.target.value)}
              placeholder={t('profile.fields.emailPlaceholder')}
              maxLength={120}
              className={`w-full pl-9 pr-8 py-2 text-sm rounded-xl border bg-white text-[#1F2937] focus:outline-none focus:ring-2 ${
                emailStatus === 'invalid'
                  ? 'border-rose-300 focus:ring-rose-200'
                  : 'border-slate-300 focus:border-[#2563EB] focus:ring-[#2563EB]/20'
              }`}
            />
            {emailStatus === 'valid' && (
              <CheckCircle2 className="w-4 h-4 text-emerald-500 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            )}
            {emailStatus === 'invalid' && (
              <XCircle className="w-4 h-4 text-rose-500 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            )}
          </div>
          {emailStatus === 'invalid' && (
            <p className="mt-1 text-[11px] text-rose-600">{t('profile.fields.emailError')}</p>
          )}
        </div>

        <div>
          <label className="block text-xs font-semibold text-[#1E3A5F] mb-1.5">
            {t('profile.fields.phone')}
          </label>
          <div className="relative">
            <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="tel"
              value={phone}
              onChange={(e) => onPhoneChange(e.target.value)}
              placeholder={t('profile.fields.phonePlaceholder')}
              maxLength={15}
              className={`w-full pl-9 pr-8 py-2 text-sm rounded-xl border bg-white text-[#1F2937] focus:outline-none focus:ring-2 ${
                phoneStatus === 'invalid'
                  ? 'border-rose-300 focus:ring-rose-200'
                  : 'border-slate-300 focus:border-[#2563EB] focus:ring-[#2563EB]/20'
              }`}
            />
            {phoneStatus === 'valid' && (
              <CheckCircle2 className="w-4 h-4 text-emerald-500 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            )}
            {phoneStatus === 'invalid' && (
              <XCircle className="w-4 h-4 text-rose-500 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            )}
          </div>
          {phoneStatus === 'invalid' && (
            <p className="mt-1 text-[11px] text-rose-600">{t('profile.fields.phoneError')}</p>
          )}
        </div>

        <div>
          <label className="block text-xs font-semibold text-[#1E3A5F] mb-1.5">
            {t('profile.fields.birthDate')}
          </label>
          <input
            type="date"
            value={birthDate}
            onChange={(e) => onBirthDateChange(e.target.value)}
            className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 bg-white text-[#1F2937] focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/20"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-[#1E3A5F] mb-1.5">
            {t('profile.fields.unit')}
          </label>
          <div className="relative">
            <Building2 className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={unit}
              onChange={(e) => onUnitChange(e.target.value)}
              placeholder={
                user.role === 'student'
                  ? t('profile.fields.unitPlaceholderStudent')
                  : t('profile.fields.unitPlaceholderStaff')
              }
              maxLength={120}
              className="w-full pl-9 pr-3 py-2 text-sm rounded-xl border border-slate-300 bg-white text-[#1F2937] focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/20"
            />
          </div>
        </div>
      </div>

      <div>
        <div className="flex items-center justify-between mb-1.5">
          <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1E3A5F]">
            <FileText className="w-3.5 h-3.5 text-[#2563EB]" />
            <span>{t('profile.fields.bio')}</span>
          </label>
          <span className="text-[11px] text-[#6B7280] tabular-nums">{bio.length}/200</span>
        </div>
        <textarea
          value={bio}
          onChange={(e) => onBioChange(e.target.value)}
          placeholder={t('profile.fields.bioPlaceholder')}
          maxLength={200}
          rows={3}
          className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 bg-white text-[#1F2937] focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/20 resize-none"
        />
      </div>

      {profileError && (
        <div className="px-3.5 py-2 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-xl">
          {profileError}
        </div>
      )}
    </form>
  );
};
