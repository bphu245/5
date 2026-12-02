import {
  Bell,
  Download,
  Globe,
  Monitor,
  Moon,
  Sparkles,
  Sun,
  Type,
  Volume2,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { SUPPORTED_LANGUAGES, useTranslation } from '../../i18n/index.tsx';
import {
  getLowScoreSoundPreference,
  setLowScoreSoundPreference,
} from '../../lib/lowScoreSound.ts';
import type { FontScale, ThemeMode, UserPreferences, UserRole } from '../../types.ts';
import { FlagIcon } from '../FlagIcon.tsx';

interface PreferencesTabProps {
  userId?: number;
  userRole?: UserRole;
  preferences: UserPreferences;
  onUpdatePreferences: (
    updater: Partial<UserPreferences> | ((prev: UserPreferences) => UserPreferences)
  ) => void;
  onExportData: () => void;
}

export const PreferencesTab: React.FC<PreferencesTabProps> = ({
  userId,
  userRole,
  preferences,
  onUpdatePreferences,
  onExportData,
}) => {
  const { t } = useTranslation();
  const [lowScoreSoundEnabled, setLowScoreSoundEnabled] = useState<boolean>(() =>
    getLowScoreSoundPreference(userId)
  );

  useEffect(() => {
    setLowScoreSoundEnabled(getLowScoreSoundPreference(userId));
  }, [userId]);

  const handleToggleLowScoreSound = () => {
    const next = !lowScoreSoundEnabled;
    setLowScoreSoundEnabled(next);
    setLowScoreSoundPreference(next, userId);
  };

  const themes: Array<{ id: ThemeMode; labelKey: string; icon: React.ReactNode }> = [
    { id: 'light', labelKey: 'preferences.themes.light', icon: <Sun className="w-4 h-4" /> },
    { id: 'dark', labelKey: 'preferences.themes.dark', icon: <Moon className="w-4 h-4" /> },
    { id: 'system', labelKey: 'preferences.themes.system', icon: <Monitor className="w-4 h-4" /> },
  ];

  const fonts: Array<{ id: FontScale; labelKey: string }> = [
    { id: 'sm', labelKey: 'preferences.fonts.sm' },
    { id: 'md', labelKey: 'preferences.fonts.md' },
    { id: 'lg', labelKey: 'preferences.fonts.lg' },
  ];

  const notificationItems: Array<{
    key: keyof UserPreferences['notifications'];
    titleKey: string;
    descKey: string;
  }> = [
    {
      key: 'newExam',
      titleKey: 'preferences.notifications.newExam.title',
      descKey: 'preferences.notifications.newExam.desc',
    },
    {
      key: 'examResult',
      titleKey: 'preferences.notifications.examResult.title',
      descKey: 'preferences.notifications.examResult.desc',
    },
    {
      key: 'examReminder',
      titleKey: 'preferences.notifications.examReminder.title',
      descKey: 'preferences.notifications.examReminder.desc',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Theme Mode */}
      <div className="space-y-2.5">
        <p className="text-xs font-bold text-[#1E3A5F]">{t('preferences.themeTitle')}</p>
        <div className="grid grid-cols-3 gap-2.5">
          {themes.map((item) => {
            const active = preferences.themeMode === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onUpdatePreferences({ themeMode: item.id })}
                className={`flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl border text-xs sm:text-sm font-semibold transition-all ${
                  active
                    ? 'bg-[#EFF6FF] border-[#2563EB] text-[#2563EB] shadow-sm'
                    : 'bg-white border-slate-200 text-[#4B5563] hover:border-slate-300 hover:text-[#1E3A5F]'
                }`}
              >
                {item.icon}
                <span>{t(item.labelKey)}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Font Size & Reduce Motion */}
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <Type className="w-4 h-4 text-[#2563EB]" />
          <p className="text-xs font-bold text-[#1E3A5F]">{t('preferences.fontAndMotionTitle')}</p>
        </div>
        <div className="grid grid-cols-3 gap-2.5">
          {fonts.map((font) => {
            const active = preferences.fontSize === font.id;
            return (
              <button
                key={font.id}
                type="button"
                onClick={() => onUpdatePreferences({ fontSize: font.id })}
                className={`px-3 py-2 rounded-xl border text-xs sm:text-sm font-semibold transition-all ${
                  active
                    ? 'bg-[#EFF6FF] border-[#2563EB] text-[#2563EB]'
                    : 'bg-white border-slate-200 text-[#4B5563] hover:border-slate-300 hover:text-[#1E3A5F]'
                }`}
              >
                {t(font.labelKey)}
              </button>
            );
          })}
        </div>

        <label className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-[#F8FAFC] border border-slate-200/80 cursor-pointer">
          <span className="inline-flex items-center gap-2 text-xs sm:text-sm font-medium text-[#1E3A5F]">
            <Sparkles className="w-4 h-4 text-[#2563EB]" />
            <span>{t('preferences.reduceMotion')}</span>
          </span>
          <input
            type="checkbox"
            checked={preferences.reduceMotion}
            onChange={(e) => onUpdatePreferences({ reduceMotion: e.target.checked })}
            className="w-4 h-4 accent-[#2563EB] rounded"
          />
        </label>
      </div>

      {/* Language */}
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <Globe className="w-4 h-4 text-[#2563EB]" />
          <p className="text-xs font-bold text-[#1E3A5F]">{t('preferences.languageTitle')}</p>
        </div>
        <div className="grid grid-cols-3 gap-2.5">
          {SUPPORTED_LANGUAGES.map((lang) => {
            const active = preferences.language === lang.code;
            return (
              <button
                key={lang.code}
                type="button"
                onClick={() => onUpdatePreferences({ language: lang.code })}
                className={`flex items-center justify-center gap-2 px-3 py-2 rounded-xl border text-xs sm:text-sm font-semibold transition-all ${
                  active
                    ? 'bg-[#EFF6FF] border-[#2563EB] text-[#2563EB]'
                    : 'bg-white border-slate-200 text-[#4B5563] hover:border-slate-300 hover:text-[#1E3A5F]'
                }`}
              >
                <FlagIcon code={lang.code} />
                <span>{lang.nativeName}</span>
              </button>
            );
          })}
        </div>
        <p className="text-[11px] text-[#6B7280]">{t('preferences.languageHint')}</p>
      </div>

      {/* Notifications */}
      <div className="space-y-2.5">
        <div className="flex items-center gap-2">
          <Bell className="w-4 h-4 text-[#2563EB]" />
          <p className="text-xs font-bold text-[#1E3A5F]">{t('preferences.notificationsTitle')}</p>
        </div>
        <div className="space-y-2">
          {notificationItems.map((item) => {
            const checked = preferences.notifications[item.key];
            return (
              <label
                key={item.key}
                className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-white border border-slate-200/80 cursor-pointer hover:bg-[#F8FAFC]"
              >
                <div>
                  <p className="text-xs sm:text-sm font-semibold text-[#1E3A5F]">{t(item.titleKey)}</p>
                  <p className="text-[11px] text-[#6B7280]">{t(item.descKey)}</p>
                </div>
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(e) =>
                    onUpdatePreferences((prev) => ({
                      ...prev,
                      notifications: {
                        ...prev.notifications,
                        [item.key]: e.target.checked,
                      },
                    }))
                  }
                  className="w-4 h-4 accent-[#2563EB] rounded"
                />
              </label>
            );
          })}
        </div>
      </div>

      {/* Student-only Low Score Sound Toggle */}
      {userRole === 'student' && (
        <div className="rounded-xl bg-white border border-slate-200/80 px-3.5 py-3 flex items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <Volume2 className="w-4 h-4 text-[#2563EB] shrink-0 mt-0.5" />
            <div className="min-w-0">
              <p id="low-score-sound-label" className="text-xs sm:text-sm font-semibold text-[#1E3A5F]">
                {t('preferences.lowScoreSound.title')}
              </p>
              <p className="text-[11px] text-[#6B7280] mt-0.5">
                {t('preferences.lowScoreSound.desc')}
              </p>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={lowScoreSoundEnabled}
            aria-labelledby="low-score-sound-label"
            onClick={handleToggleLowScoreSound}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] ${
              lowScoreSoundEnabled ? 'bg-[#2563EB]' : 'bg-slate-300'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                lowScoreSoundEnabled ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>
      )}

      {/* Export Personal Data */}
      <div className="rounded-2xl bg-[#F8FAFC] border border-slate-200/80 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-xs sm:text-sm font-bold text-[#1E3A5F]">{t('preferences.exportTitle')}</p>
          <p className="text-[11px] text-[#6B7280] mt-0.5">{t('preferences.exportDesc')}</p>
        </div>
        <button
          type="button"
          onClick={onExportData}
          className="px-3.5 py-2 text-xs font-semibold bg-white hover:bg-[#EFF6FF] text-[#1E3A5F] hover:text-[#2563EB] border border-slate-300 rounded-xl inline-flex items-center justify-center gap-1.5 shrink-0"
        >
          <Download className="w-3.5 h-3.5" />
          <span>{t('preferences.exportButton')}</span>
        </button>
      </div>
    </div>
  );
};
