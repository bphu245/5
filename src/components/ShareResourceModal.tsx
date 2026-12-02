import { Check, Copy, Download, Link2, QrCode, Share2, ShieldCheck, Trash2, UserPlus, X } from 'lucide-react';
import QRCode from 'qrcode';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from '../i18n/index.tsx';
import { apiFetch } from '../lib/api.ts';
import { buildOriginUrl } from '../lib/basePath.ts';
import type { ResourceType, ShareActivityLog, ShareEntry, ShareTeacherOption } from '../types.ts';
import { ConfirmDeleteDialog } from './ConfirmDeleteDialog.tsx';

interface ShareResourceModalProps {
  isOpen: boolean;
  resourceType: ResourceType;
  resourceId: number;
  resourceLabel: string;
  inviteCode?: string;
  requireApproval?: boolean;
  onClose: () => void;
  onChanged?: () => void;
}

export const ShareResourceModal: React.FC<ShareResourceModalProps> = ({
  isOpen,
  resourceType,
  resourceId,
  resourceLabel,
  inviteCode,
  requireApproval = false,
  onClose,
  onChanged,
}) => {
  const { t, formatDateTime, translateError } = useTranslation();
  const [teachers, setTeachers] = useState<ShareTeacherOption[]>([]);
  const [shares, setShares] = useState<ShareEntry[]>([]);
  const [logs, setLogs] = useState<ShareActivityLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [selectedTeacherId, setSelectedTeacherId] = useState<string>('');
  const [selectedPermission, setSelectedPermission] = useState<'view' | 'edit'>('view');
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [revokeTarget, setRevokeTarget] = useState<ShareEntry | null>(null);

  const inviteLink = useMemo(() => {
    if (resourceType !== 'class' || !inviteCode) return '';
    if (typeof window === 'undefined') return '';
    return buildOriginUrl(`/?joinCode=${encodeURIComponent(inviteCode)}`);
  }, [resourceType, inviteCode]);

  useEffect(() => {
    if (!isOpen || !inviteLink) {
      setQrDataUrl('');
      return;
    }
    let cancelled = false;
    QRCode.toDataURL(inviteLink, { width: 220, margin: 1 })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, inviteLink]);

  const loadData = useCallback(async () => {
    if (!isOpen) return;
    setLoading(true);
    setError('');
    try {
      const [teachersRes, sharesRes] = await Promise.all([
        apiFetch<{ teachers: ShareTeacherOption[] }>('/api/teachers'),
        apiFetch<{ shares: ShareEntry[]; logs: ShareActivityLog[] }>(
          `/api/shares/${resourceType}/${resourceId}`
        ),
      ]);
      setTeachers(teachersRes.teachers || []);
      setShares(sharesRes.shares || []);
      setLogs(sharesRes.logs || []);
    } catch (err) {
      setError(translateError(err));
    } finally {
      setLoading(false);
    }
  }, [isOpen, resourceType, resourceId, translateError]);

  useEffect(() => {
    if (isOpen) {
      setNotice('');
      setError('');
      setSelectedTeacherId('');
      setSelectedPermission('view');
      loadData();
    }
  }, [isOpen, loadData]);

  const availableTeachers = useMemo(() => {
    const sharedIds = new Set(shares.map((s) => s.target_user_id));
    return teachers.filter((tc) => !sharedIds.has(tc.id));
  }, [teachers, shares]);

  useEffect(() => {
    if (availableTeachers.length > 0 && !availableTeachers.some((tc) => String(tc.id) === selectedTeacherId)) {
      setSelectedTeacherId(String(availableTeachers[0].id));
    } else if (availableTeachers.length === 0) {
      setSelectedTeacherId('');
    }
  }, [availableTeachers, selectedTeacherId]);

  if (!isOpen) return null;

  const handleAddShare = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTeacherId) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await apiFetch('/api/shares', {
        method: 'POST',
        body: JSON.stringify({
          resource_type: resourceType,
          resource_id: resourceId,
          target_user_id: Number(selectedTeacherId),
          permission: selectedPermission,
        }),
      });
      setNotice(t('sharing.addedNotice'));
      await loadData();
      onChanged?.();
    } catch (err) {
      setError(translateError(err));
    } finally {
      setSaving(false);
    }
  };

  const handleUpdatePermission = async (targetUserId: number, permission: 'view' | 'edit') => {
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await apiFetch('/api/shares', {
        method: 'POST',
        body: JSON.stringify({
          resource_type: resourceType,
          resource_id: resourceId,
          target_user_id: targetUserId,
          permission,
        }),
      });
      setNotice(t('sharing.updatedNotice'));
      await loadData();
      onChanged?.();
    } catch (err) {
      setError(translateError(err));
    } finally {
      setSaving(false);
    }
  };

  const handleRevoke = async (targetUserId: number) => {
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await apiFetch(`/api/shares/${resourceType}/${resourceId}/${targetUserId}`, {
        method: 'DELETE',
      });
      setRevokeTarget(null);
      setNotice(t('sharing.revokedNotice'));
      await loadData();
      onChanged?.();
    } catch (err) {
      const msg = translateError(err);
      setError(msg);
      throw new Error(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleCopyInvite = async () => {
    if (!inviteLink) return;
    try {
      await navigator.clipboard.writeText(inviteLink);
      setCopiedInvite(true);
      window.setTimeout(() => setCopiedInvite(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleDownloadQr = () => {
    if (!qrDataUrl) return;
    const a = document.createElement('a');
    a.href = qrDataUrl;
    a.download = `invite-${inviteCode || resourceId}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const typeLabel = t(`sharing.types.${resourceType}`);

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto"
      onClick={() => !saving && !revokeTarget && onClose()}
    >
      <div
        className="bg-white border border-slate-200 rounded-2xl max-w-2xl w-full p-6 my-8 space-y-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-200">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-[#EFF6FF] border border-blue-200 text-[#2563EB] flex items-center justify-center shrink-0">
              <Share2 className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h3 className="font-display text-lg font-bold text-[#1E3A5F] truncate">
                {t('sharing.title', { type: typeLabel })}
              </h3>
              <p className="text-xs text-slate-600 truncate">
                <span className="font-medium">{t('sharing.targetLabel')}</span> {resourceLabel}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
            aria-label={t('common.close')}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {inviteLink && (
          <div className="rounded-xl border border-blue-200 bg-[#EFF6FF]/60 p-4 space-y-3">
            <div className="flex items-center gap-2 text-sm font-bold text-[#1E3A5F]">
              <QrCode className="w-4 h-4 text-[#2563EB]" />
              <span>{t('sharing.inviteTitle')}</span>
            </div>
            <div className="flex flex-col sm:flex-row gap-4 items-start sm:items-center">
              {qrDataUrl && (
                <div className="bg-white p-2 rounded-xl border border-slate-200 shrink-0">
                  <img src={qrDataUrl} alt={t('sharing.inviteQrAlt')} className="w-28 h-28" />
                </div>
              )}
              <div className="flex-1 min-w-0 space-y-2 w-full">
                <p className="text-xs font-medium text-slate-700">{t('sharing.inviteLinkLabel')}</p>
                <div className="flex items-center gap-2">
                  <div className="flex-1 min-w-0 flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 rounded-lg text-xs font-mono text-slate-700">
                    <Link2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span className="truncate">{inviteLink}</span>
                  </div>
                  <button
                    type="button"
                    onClick={handleCopyInvite}
                    className="px-3 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
                  >
                    {copiedInvite ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedInvite ? t('common.copied') : t('sharing.copyInviteLinkBtn')}</span>
                  </button>
                  {qrDataUrl && (
                    <button
                      type="button"
                      onClick={handleDownloadQr}
                      className="px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{t('sharing.downloadQrBtn')}</span>
                    </button>
                  )}
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {requireApproval ? t('sharing.inviteApprovalRequired') : t('sharing.inviteAutoJoin')}
                </p>
              </div>
            </div>
          </div>
        )}

        <div className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600">
          <ShieldCheck className="w-4 h-4 text-[#1E3A5F] shrink-0 mt-0.5" />
          <span>{t('sharing.privacyNotice')}</span>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800">{error}</div>
        )}
        {notice && (
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
            {notice}
          </div>
        )}

        <form onSubmit={handleAddShare} className="space-y-2.5">
          <label className="block text-sm font-bold text-[#1E3A5F]">{t('sharing.addTeacherTitle')}</label>
          {loading ? (
            <p className="text-xs text-slate-500">{t('sharing.loadingList')}</p>
          ) : teachers.length === 0 ? (
            <p className="text-xs text-slate-500">{t('sharing.noOtherTeachers')}</p>
          ) : availableTeachers.length === 0 ? (
            <p className="text-xs text-slate-500">{t('sharing.allTeachersShared')}</p>
          ) : (
            <div className="flex flex-col sm:flex-row gap-2">
              <select
                value={selectedTeacherId}
                onChange={(e) => setSelectedTeacherId(e.target.value)}
                className="flex-1 px-3 py-2 border border-slate-300 rounded-xl text-sm bg-white text-slate-800"
              >
                {availableTeachers.map((tc) => (
                  <option key={tc.id} value={tc.id}>
                    {tc.full_name} ({tc.username})
                  </option>
                ))}
              </select>
              <select
                value={selectedPermission}
                onChange={(e) => setSelectedPermission(e.target.value === 'edit' ? 'edit' : 'view')}
                className="px-3 py-2 border border-slate-300 rounded-xl text-sm bg-white text-slate-800"
              >
                <option value="view">{t('sharing.permView')}</option>
                <option value="edit">{t('sharing.permEdit')}</option>
              </select>
              <button
                type="submit"
                disabled={saving || !selectedTeacherId}
                className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
              >
                <UserPlus className="w-4 h-4" />
                <span>{t('sharing.shareBtn')}</span>
              </button>
            </div>
          )}
        </form>

        <div className="space-y-2">
          <h4 className="text-sm font-bold text-[#1E3A5F]">
            {t('sharing.sharedListTitle', { count: shares.length })}
          </h4>
          {loading ? (
            <p className="text-xs text-slate-500">{t('sharing.loadingList')}</p>
          ) : shares.length === 0 ? (
            <p className="text-xs text-slate-500 italic">{t('sharing.emptyShared')}</p>
          ) : (
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
              {shares.map((s) => (
                <div key={s.target_user_id} className="px-3.5 py-2.5 flex items-center justify-between gap-3 bg-white">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-800 truncate">{s.full_name}</p>
                    <p className="text-xs text-slate-500 truncate">{s.username}</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <select
                      aria-label={t('sharing.permAria', { name: s.full_name })}
                      value={s.permission}
                      disabled={saving}
                      onChange={(e) =>
                        handleUpdatePermission(s.target_user_id, e.target.value === 'edit' ? 'edit' : 'view')
                      }
                      className="px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs font-medium bg-slate-50 text-slate-700"
                    >
                      <option value="view">{t('sharing.permView')}</option>
                      <option value="edit">{t('sharing.permEdit')}</option>
                    </select>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => setRevokeTarget(s)}
                      title={t('sharing.revokeTitle')}
                      className="px-2.5 py-1.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{t('sharing.revokeBtn')}</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {logs.length > 0 && (
          <div className="space-y-1.5 pt-2 border-t border-slate-100">
            <h4 className="text-xs font-bold text-slate-600">
              {t('sharing.logsTitle', { count: logs.length })}
            </h4>
            <div className="space-y-1 max-h-32 overflow-y-auto text-xs text-slate-500">
              {logs.map((l) => (
                <div key={l.id} className="flex items-center justify-between gap-2 bg-slate-50 px-2.5 py-1.5 rounded-lg">
                  <span className="truncate">{l.message}</span>
                  <span className="font-mono text-[11px] shrink-0">{formatDateTime(l.created_at)}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <ConfirmDeleteDialog
        isOpen={Boolean(revokeTarget)}
        tone="warning"
        title={t('confirmDelete.items.revokeShareTitle')}
        question={
          revokeTarget
            ? t('confirmDelete.items.revokeShareQuestion', {
                name: `${revokeTarget.full_name} (${revokeTarget.username})`,
              })
            : undefined
        }
        description={t('confirmDelete.items.revokeShareDesc')}
        confirmLabel={t('confirmDelete.items.revokeConfirmBtn')}
        executingLabel={t('confirmDelete.items.revokeExecuting')}
        onCancel={() => setRevokeTarget(null)}
        onConfirm={async () => {
          if (!revokeTarget) return;
          await handleRevoke(revokeTarget.target_user_id);
        }}
      />
    </div>
  );
};
