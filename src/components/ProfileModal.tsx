import {
  AlertTriangle,
  Camera,
  Check,
  Image as ImageIcon,
  Lock,
  Save,
  Shield,
  Sliders,
  Trash2,
  Upload,
  User as UserIcon,
  X,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { type ActiveSessionItem, type ProfileTab, useProfileModalState } from '../hooks/useProfileModalState.ts';
import { useTranslation } from '../i18n/index.tsx';
import type { User, UserPreferences } from '../types.ts';
import { AvatarCropModal } from './AvatarCropModal.tsx';
import { ConfirmDeleteDialog } from './ConfirmDeleteDialog.tsx';
import { PreferencesTab } from './profile/PreferencesTab.tsx';
import { ProfileInfoTab } from './profile/ProfileInfoTab.tsx';
import { SecurityTab } from './profile/SecurityTab.tsx';
import { AVATAR_INITIAL_COLORS, AVATAR_PRESETS, UserAvatar } from './UserAvatar.tsx';

interface ProfileModalProps {
  isOpen: boolean;
  user: User;
  activePreferences: UserPreferences;
  onClose: () => void;
  onUserUpdated: (updatedUser: User, avatarChanged?: boolean) => void;
  onPreviewPreferences?: (prefs: UserPreferences) => void;
  onPreferencesSaved?: (prefs: UserPreferences) => void;
}

export const ProfileModal: React.FC<ProfileModalProps> = ({
  isOpen,
  user,
  activePreferences,
  onClose,
  onUserUpdated,
  onPreviewPreferences,
  onPreferencesSaved,
}) => {
  const { t } = useTranslation();
  const state = useProfileModalState({
    isOpen,
    user,
    activePreferences,
    onUserUpdated,
    onPreviewPreferences,
    onPreferencesSaved,
    onClose,
  });

  const [sessionConfirmTarget, setSessionConfirmTarget] = useState<
    | { type: 'single'; session: ActiveSessionItem }
    | { type: 'others'; count: number }
    | null
  >(null);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (state.activeTab !== 'security' && state.hasSavableChanges && !state.isBusy) {
          void state.handleSaveAll();
        }
      } else if (
        e.key === 'Escape' &&
        !state.cropSourceSrc &&
        !state.confirmCloseOpen &&
        !sessionConfirmTarget
      ) {
        e.preventDefault();
        state.requestClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, sessionConfirmTarget, state]);

  if (!isOpen) return null;

  const tabs: Array<{ id: ProfileTab; labelKey: string; icon: React.ReactNode }> = [
    { id: 'profile', labelKey: 'profile.tabs.profile', icon: <UserIcon className="w-4 h-4" /> },
    { id: 'avatar', labelKey: 'profile.tabs.avatar', icon: <Camera className="w-4 h-4" /> },
    { id: 'security', labelKey: 'profile.tabs.security', icon: <Shield className="w-4 h-4" /> },
    { id: 'preferences', labelKey: 'profile.tabs.preferences', icon: <Sliders className="w-4 h-4" /> },
  ];

  const handleDropAvatar = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    state.setIsDraggingFile(false);
    const file = e.dataTransfer.files?.[0];
    if (file) state.validateAndOpenCropper(file);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-[1px] flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
      onClick={() => {
        if (!sessionConfirmTarget) state.requestClose();
      }}
    >
      <div
        className="bg-white border border-slate-200 rounded-2xl max-w-3xl w-full shadow-2xl overflow-hidden flex flex-col max-h-[92dvh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 sm:px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4 bg-gradient-to-r from-[#F8FAFC] to-white">
          <div className="flex items-center gap-3.5 min-w-0">
            <UserAvatar
              fullName={state.fullName || user.full_name}
              username={user.username}
              avatarUrl={state.draftAvatarUrl}
              className="w-12 h-12"
              textClassName="text-base"
            />
            <div className="min-w-0">
              <h2 className="font-display text-lg font-bold text-[#1E3A5F] truncate">
                {t('profile.title')}
              </h2>
              <div className="flex items-center gap-2 mt-1">
                <div
                  className="w-28 h-1.5 rounded-full bg-slate-200 overflow-hidden"
                  aria-label={t('profile.completion.aria', { percent: state.completion.percent })}
                >
                  <div
                    className="h-full bg-[#2563EB] transition-all duration-300"
                    style={{ width: `${state.completion.percent}%` }}
                  />
                </div>
                <span className="text-[11px] font-mono font-bold text-[#2563EB]">
                  {state.completion.percent}%
                </span>
                <span className="text-[11px] text-slate-500 truncate hidden sm:inline">
                  · {state.completion.hint}
                </span>
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={state.requestClose}
            aria-label={t('profile.footer.closeAria')}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-5 sm:px-6 border-b border-slate-200 flex items-center gap-1 overflow-x-auto bg-white">
          {tabs.map((tab) => {
            const active = state.activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => state.setActiveTab(tab.id)}
                className={`px-3.5 py-3 text-xs sm:text-sm font-semibold inline-flex items-center gap-2 border-b-2 transition-colors whitespace-nowrap ${
                  active
                    ? 'border-[#2563EB] text-[#2563EB]'
                    : 'border-transparent text-slate-600 hover:text-[#1E3A5F]'
                }`}
              >
                {tab.icon}
                <span>{t(tab.labelKey)}</span>
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5">
          {state.toast && (
            <div
              className={`p-3 rounded-xl border text-xs sm:text-sm font-medium flex items-center justify-between gap-2 ${
                state.toast.type === 'error'
                  ? 'bg-red-50 border-red-200 text-red-800'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-800'
              }`}
            >
              <span>{state.toast.message}</span>
              <button
                type="button"
                onClick={() => state.setToast(null)}
                className="p-0.5 opacity-70 hover:opacity-100"
                aria-label={t('common.close')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {state.activeTab === 'profile' && (
            <ProfileInfoTab
              user={user}
              fullName={state.fullName}
              onFullNameChange={state.setFullName}
              email={state.email}
              onEmailChange={state.setEmail}
              phone={state.phone}
              onPhoneChange={state.setPhone}
              birthDate={state.birthDate}
              onBirthDateChange={state.setBirthDate}
              unit={state.unit}
              onUnitChange={state.setUnit}
              bio={state.bio}
              onBioChange={state.setBio}
              emailStatus={state.emailStatus}
              phoneStatus={state.phoneStatus}
              usernameCopied={state.usernameCopied}
              onCopyUsername={state.copyUsername}
              roleStats={state.roleStats}
              insightsLoading={state.insightsLoading}
              profileError={state.profileError}
              onSubmit={state.handleSaveAll}
            />
          )}

          {state.activeTab === 'avatar' && (
            <div className="space-y-6">
              {state.avatarError && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800">
                  {state.avatarError}
                </div>
              )}

              {state.draftAvatarUrl !== (user.avatar_url || '') && (
                <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-xs text-blue-800 flex items-center gap-2">
                  <ImageIcon className="w-4 h-4 shrink-0" />
                  <span>{t('profile.avatar.previewNotice')}</span>
                </div>
              )}

              {/* Upload Dropzone */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  state.setIsDraggingFile(true);
                }}
                onDragLeave={() => state.setIsDraggingFile(false)}
                onDrop={handleDropAvatar}
                className={`p-4 sm:p-5 rounded-2xl border-2 border-dashed transition-colors flex flex-col sm:flex-row items-center gap-4 ${
                  state.isDraggingFile
                    ? 'border-[#2563EB] bg-[#EFF6FF]'
                    : 'border-slate-200 bg-slate-50/70'
                }`}
              >
                <UserAvatar
                  fullName={state.fullName || user.full_name}
                  username={user.username}
                  avatarUrl={state.draftAvatarUrl}
                  className="w-20 h-20"
                  textClassName="text-2xl"
                />
                <div className="flex-1 min-w-0 text-center sm:text-left space-y-2">
                  <div>
                    <h4 className="text-sm font-bold text-[#1E3A5F]">{t('profile.avatar.uploadTitle')}</h4>
                    <p className="text-xs text-slate-500 mt-0.5">{t('profile.avatar.hintLine1')}</p>
                    <p className="text-xs text-slate-500">{t('profile.avatar.hintLine2')}</p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
                    <input
                      ref={state.fileInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) state.validateAndOpenCropper(file);
                        e.target.value = '';
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => state.fileInputRef.current?.click()}
                      className="px-3.5 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>{t('profile.avatar.uploadButton')}</span>
                    </button>
                    {state.draftAvatarUrl && (
                      <button
                        type="button"
                        onClick={() => state.setDraftAvatarUrl('')}
                        className="px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-rose-50 hover:text-rose-600 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>{t('profile.avatar.removeButton')}</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Initial letter background colors */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold text-[#1E3A5F]">{t('profile.avatar.initialBgTitle')}</p>
                  <span className="text-[11px] text-slate-500">{t('profile.avatar.initialChip')}</span>
                </div>
                <div className="flex flex-wrap gap-2.5">
                  {AVATAR_INITIAL_COLORS.map((c) => {
                    const value = `initial:${c.hex}`;
                    const selected = state.draftAvatarUrl === value;
                    const label = t(c.labelKey);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        aria-label={t('profile.avatar.initialColorAria', { label })}
                        title={t('profile.avatar.initialColorTitle', { label })}
                        onClick={() => state.setDraftAvatarUrl(value)}
                        className={`w-10 h-10 rounded-full flex items-center justify-center transition-transform ${
                          selected ? 'ring-2 ring-offset-2 ring-[#2563EB] scale-105' : 'hover:scale-105'
                        }`}
                        style={{ backgroundColor: c.hex }}
                      >
                        {selected && <Check className="w-4 h-4 text-white" strokeWidth={2.5} />}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 16 SVG Presets */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold text-[#1E3A5F]">{t('profile.avatar.presetsTitle')}</p>
                  <span className="text-[11px] text-slate-500">{t('profile.avatar.presetsHint')}</span>
                </div>
                <div className="grid grid-cols-4 sm:grid-cols-8 gap-2.5">
                  {AVATAR_PRESETS.map((preset) => {
                    const value = `preset:${preset.id}`;
                    const selected = state.draftAvatarUrl === value;
                    const label = t(preset.labelKey);
                    const Icon = preset.Icon;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        aria-label={t('profile.avatar.presetAria', { label })}
                        title={label}
                        onClick={() => state.setDraftAvatarUrl(value)}
                        className={`p-2 rounded-xl border flex flex-col items-center justify-center gap-1 transition-all ${
                          selected
                            ? 'border-[#2563EB] ring-2 ring-[#2563EB]/25 bg-[#EFF6FF]'
                            : 'border-slate-200 hover:border-slate-300 bg-white'
                        }`}
                      >
                        <span
                          className="w-9 h-9 rounded-full flex items-center justify-center"
                          style={{ backgroundColor: preset.bg, color: preset.fg }}
                        >
                          <Icon className="w-5 h-5" strokeWidth={2} />
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {state.activeTab === 'security' && (
            <SecurityTab
              currentPassword={state.currentPassword}
              onCurrentPasswordChange={state.setCurrentPassword}
              newPassword={state.newPassword}
              onNewPasswordChange={state.setNewPassword}
              confirmPassword={state.confirmPassword}
              onConfirmPasswordChange={state.setConfirmPassword}
              showCurrentPw={state.showCurrentPw}
              onToggleCurrentPw={() => state.setShowCurrentPw((v) => !v)}
              showNewPw={state.showNewPw}
              onToggleNewPw={() => state.setShowNewPw((v) => !v)}
              showConfirmPw={state.showConfirmPw}
              onToggleConfirmPw={() => state.setShowConfirmPw((v) => !v)}
              capsLockOn={state.capsLockOn}
              onCapsLockCheck={(e) => state.setCapsLockOn(e.getModifierState('CapsLock'))}
              passwordStrength={state.passwordStrength}
              passwordError={state.passwordError}
              onGeneratePassword={state.generateStrongPassword}
              onSubmitPassword={state.handleChangePassword}
              sessions={state.sessions}
              onRevokeSession={(sessionId) => {
                const found = state.sessions.find((s) => s.id === sessionId);
                if (found) setSessionConfirmTarget({ type: 'single', session: found });
              }}
              onRevokeOtherSessions={() => {
                const otherCount = state.sessions.filter((s) => !s.isCurrent).length;
                if (otherCount > 0) {
                  setSessionConfirmTarget({ type: 'others', count: otherCount });
                }
              }}
              securityLogs={state.securityLogs}
              insightsLoading={state.insightsLoading}
            />
          )}

          {state.activeTab === 'preferences' && (
            <PreferencesTab
              userId={user.id}
              userRole={user.role}
              preferences={state.draftPreferences}
              onUpdatePreferences={state.updateDraftPreferences}
              onExportData={state.exportPersonalDataJson}
            />
          )}
        </div>

        {/* Footer */}
        <div className="px-5 sm:px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-slate-600">
            {state.footerStatus === 'saving'
              ? t('profile.footer.saving')
              : state.footerStatus === 'dirty'
                ? t('profile.footer.dirty')
                : state.footerStatus === 'saved' && state.lastSavedAt
                  ? t('profile.footer.savedAt', { time: state.lastSavedAt })
                  : t('profile.footer.idle')}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={state.requestClose}
              className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs sm:text-sm font-medium"
            >
              {t('common.close')}
            </button>
            {state.activeTab === 'security' ? (
              <button
                type="button"
                disabled={state.savingPassword}
                onClick={state.handleChangePassword}
                aria-label={t('profile.footer.updatePasswordAria')}
                className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
              >
                <Lock className="w-4 h-4" />
                <span>
                  {state.savingPassword
                    ? t('profile.footer.updatingPassword')
                    : t('profile.footer.updatePassword')}
                </span>
              </button>
            ) : (
              <button
                type="button"
                disabled={!state.hasSavableChanges || state.savingProfile}
                onClick={state.handleSaveAll}
                aria-label={t('profile.footer.saveChangesAria')}
                className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <Save className="w-4 h-4" />
                <span>{state.savingProfile ? t('common.saving') : t('common.saveChanges')}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      <AvatarCropModal
        imageSrc={state.cropSourceSrc}
        onCancel={() => state.setCropSourceSrc(null)}
        onApply={(cropped) => {
          state.setDraftAvatarUrl(cropped);
          state.setCropSourceSrc(null);
        }}
      />

      {state.confirmCloseOpen && (
        <div
          className="fixed inset-0 z-[60] bg-slate-900/60 flex items-center justify-center p-4"
          onClick={() => state.setConfirmCloseOpen(false)}
        >
          <div
            className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2.5">
              <span className="w-9 h-9 rounded-xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-4 h-4" />
              </span>
              <h3 className="font-display text-base font-bold text-[#1E3A5F]">
                {t('profile.unsavedDialog.title')}
              </h3>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed">{t('profile.unsavedDialog.body')}</p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => state.setConfirmCloseOpen(false)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-slate-700 text-sm font-medium hover:bg-slate-50"
              >
                {t('profile.unsavedDialog.continueEditing')}
              </button>
              <button
                type="button"
                onClick={state.discardAndClose}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold"
              >
                {t('profile.unsavedDialog.discardAndClose')}
              </button>
            </div>
          </div>
        </div>
      )}
      <ConfirmDeleteDialog
        isOpen={Boolean(sessionConfirmTarget)}
        tone="warning"
        title={
          sessionConfirmTarget?.type === 'others'
            ? t('confirmDelete.items.revokeOtherSessionsTitle')
            : t('confirmDelete.items.revokeSessionTitle')
        }
        question={
          sessionConfirmTarget?.type === 'others'
            ? t('confirmDelete.items.revokeOtherSessionsQuestion', { count: sessionConfirmTarget.count })
            : sessionConfirmTarget?.type === 'single'
              ? t('confirmDelete.items.revokeSessionQuestion', { name: sessionConfirmTarget.session.deviceName })
              : undefined
        }
        confirmLabel={t('confirmDelete.items.revokeConfirmBtn')}
        executingLabel={t('confirmDelete.items.revokeExecuting')}
        onCancel={() => setSessionConfirmTarget(null)}
        onConfirm={async () => {
          if (!sessionConfirmTarget) return;
          if (sessionConfirmTarget.type === 'single') {
            await state.revokeSession(sessionConfirmTarget.session.id);
          } else {
            await state.revokeOtherSessions();
          }
          setSessionConfirmTarget(null);
        }}
      />
    </div>
  );
};
