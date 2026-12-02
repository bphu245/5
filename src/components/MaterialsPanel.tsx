import {
  CheckCircle2,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  LogOut,
  Search,
  Share2,
  Trash2,
  Upload,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from '../i18n/index.tsx';
import { apiFetch, apiUpload, downloadWithAuth } from '../lib/api.ts';
import type {
  ClassRoom,
  LeaveShareNotificationPayload,
  Material,
  Subject,
  UserRole,
} from '../types.ts';
import { ConfirmDeleteDialog } from './ConfirmDeleteDialog.tsx';
import { LeaveShareConfirmModal } from './LeaveShareConfirmModal.tsx';
import { ShareResourceModal } from './ShareResourceModal.tsx';

interface MaterialsPanelProps {
  canManage: boolean;
  currentUserRole?: UserRole;
  subjects?: Subject[];
  classes?: ClassRoom[];
  shareRefreshKey?: number;
  onShareLeft?: (payload: LeaveShareNotificationPayload) => void;
}

function formatBytes(bytes: number): string {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const MaterialsPanel: React.FC<MaterialsPanelProps> = ({
  canManage,
  currentUserRole,
  subjects = [],
  classes = [],
  shareRefreshKey = 0,
  onShareLeft,
}) => {
  const { t, formatDateTime, translateError } = useTranslation();
  const [materials, setMaterials] = useState<Material[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [subjectFilter, setSubjectFilter] = useState<string>('ALL');

  // Upload form state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [title, setTitle] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [classId, setClassId] = useState('');
  const [description, setDescription] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);

  // Share, delete & leave state
  const [shareMaterial, setShareMaterial] = useState<Material | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Material | null>(null);
  const [leaveTarget, setLeaveTarget] = useState<Material | null>(null);
  const [leaving, setLeaving] = useState(false);

  const loadMaterials = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<{ materials: Material[] }>('/api/materials');
      setMaterials(res.materials || []);
    } catch (err) {
      setError(translateError(err, 'materials.errors.loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [translateError]);

  useEffect(() => {
    loadMaterials();
  }, [loadMaterials, shareRefreshKey]);

  const subjectOptions = useMemo(() => {
    if (subjects.length > 0) return subjects;
    const map = new Map<number, string>();
    for (const m of materials) {
      if (m.subject_id && m.subject_name) {
        map.set(m.subject_id, m.subject_name);
      }
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name, description: '' }));
  }, [subjects, materials]);

  const filteredMaterials = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return materials.filter((m) => {
      if (subjectFilter !== 'ALL' && String(m.subject_id ?? '') !== subjectFilter) {
        return false;
      }
      if (!q) return true;
      return (
        m.title.toLowerCase().includes(q) ||
        m.original_name.toLowerCase().includes(q) ||
        (m.description || '').toLowerCase().includes(q) ||
        (m.uploader_name || '').toLowerCase().includes(q)
      );
    });
  }, [materials, searchQuery, subjectFilter]);

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) {
      setError(t('materials.errors.needFile'));
      return;
    }
    setUploading(true);
    setError('');
    setNotice('');
    try {
      const formData = new FormData();
      formData.append('title', title.trim());
      formData.append('description', description.trim());
      if (subjectId) formData.append('subject_id', subjectId);
      if (classId) formData.append('class_id', classId);
      formData.append('file', file);
      await apiUpload('/api/materials', formData);
      setTitle('');
      setDescription('');
      setSubjectId('');
      setClassId('');
      setFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      setNotice(t('materials.notices.uploaded'));
      await loadMaterials();
    } catch (err) {
      setError(translateError(err, 'materials.errors.uploadFailed'));
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = async (m: Material) => {
    setError('');
    setNotice('');
    try {
      await apiFetch(`/api/materials/${m.id}`, { method: 'DELETE' });
      setDeleteTarget(null);
      setNotice(t('materials.notices.deleted'));
      await loadMaterials();
    } catch (err) {
      const msg = translateError(err, 'materials.errors.deleteFailed');
      setError(msg);
      throw new Error(msg);
    }
  };

  const handleDownload = async (m: Material) => {
    setError('');
    try {
      await downloadWithAuth(`/api/materials/${m.id}/download`, m.original_name || `material-${m.id}`);
    } catch (err) {
      setError(translateError(err, 'materials.errors.downloadFailed'));
    }
  };

  const manageableClasses = useMemo(() => {
    return classes.filter((c) => c.can_manage !== false && !c.is_archived);
  }, [classes]);

  return (
    <div className="space-y-6">
      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800">{error}</div>
      )}
      {notice && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {canManage && (
        <form
          onSubmit={handleUpload}
          className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4 shadow-sm"
        >
          <div>
            <h3 className="font-display text-base font-bold text-[#1E3A5F]">
              {t('materials.uploadCardTitle')}
            </h3>
            <p className="text-xs text-slate-600 mt-0.5">{t('materials.uploadCardDesc')}</p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {t('materials.titleLabel')}
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={t('materials.titlePlaceholder')}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {t('materials.subjectLabel')}
              </label>
              <select
                value={subjectId}
                onChange={(e) => setSubjectId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
              >
                <option value="">{t('materials.allSubjectsOption')}</option>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {t('materials.scopeLabel')}
              </label>
              <select
                value={classId}
                onChange={(e) => setClassId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
              >
                <option value="">{t('materials.allStudentsOption')}</option>
                {manageableClasses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {t('materials.onlyClassOption', { name: c.name, code: c.code || '' })}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {t('materials.fileLabel')}
              </label>
              <input
                ref={fileInputRef}
                type="file"
                accept=".doc,.docx,.xls,.xlsx,.pdf,.csv"
                onChange={(e) => setFile(e.target.files?.[0] || null)}
                className="w-full text-xs text-slate-700 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-[#EFF6FF] file:text-[#2563EB] hover:file:bg-blue-100 border border-slate-300 rounded-xl p-1"
              />
            </div>
          </div>

          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={2}
            placeholder={t('materials.notePlaceholder')}
            className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
          />

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={uploading}
              className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold inline-flex items-center gap-2 disabled:opacity-60"
            >
              <Upload className="w-4 h-4" />
              <span>{uploading ? t('common.uploading') : t('materials.uploadBtn')}</span>
            </button>
          </div>
        </form>
      )}

      <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-lg font-bold text-[#1E3A5F]">
              {t('materials.libraryTitle', { count: filteredMaterials.length })}
            </h3>
            <p className="text-xs text-slate-600">{t('materials.librarySubtitle')}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('common.search')}
                className="pl-9 pr-3 py-1.5 rounded-xl border border-slate-300 text-xs sm:text-sm w-48"
              />
            </div>
            {subjectOptions.length > 0 && (
              <select
                value={subjectFilter}
                onChange={(e) => setSubjectFilter(e.target.value)}
                className="px-3 py-1.5 rounded-xl border border-slate-300 text-xs sm:text-sm bg-white"
              >
                <option value="ALL">{t('materials.allSubjects')}</option>
                {subjectOptions.map((s) => (
                  <option key={s.id} value={String(s.id)}>
                    {s.name}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>

        {loading ? (
          <p className="text-sm text-slate-500 py-8 text-center">{t('materials.loading')}</p>
        ) : filteredMaterials.length === 0 ? (
          <p className="text-sm text-slate-500 py-8 text-center">{t('materials.empty')}</p>
        ) : (
          <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
            {filteredMaterials.map((m) => {
              const isExcel = m.file_ext === '.xls' || m.file_ext === '.xlsx' || m.file_ext === '.csv';
              const isOwner = m.is_owner !== false || currentUserRole === 'admin';
              const isSharedViewer = canManage && m.is_owner === false && currentUserRole === 'teacher';

              return (
                <div
                  key={m.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white hover:bg-slate-50/60 transition-colors"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <span
                      className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
                        isExcel
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                          : 'bg-[#EFF6FF] border-blue-200 text-[#2563EB]'
                      }`}
                    >
                      {isExcel ? <FileSpreadsheet className="w-5 h-5" /> : <FileText className="w-5 h-5" />}
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="font-semibold text-sm text-[#1E3A5F] truncate">{m.title}</h4>
                        <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px] font-mono uppercase">
                          {m.file_ext.replace('.', '')}
                        </span>
                        {m.subject_name && (
                          <span className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 text-[11px] font-medium">
                            {m.subject_name}
                          </span>
                        )}
                        <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[11px]">
                          {m.class_id
                            ? m.class_code
                              ? t('materials.classLabel', { code: m.class_code })
                              : m.class_name
                                ? t('materials.classNameLabel', { name: m.class_name })
                                : t('materials.classFallback')
                            : t('materials.publicScope')}
                        </span>
                      </div>
                      {m.description && (
                        <p className="text-xs text-slate-600 mt-1 line-clamp-2">{m.description}</p>
                      )}
                      <p className="text-[11px] text-slate-500 mt-1">
                        {m.original_name}
                        {m.file_size ? ` · ${formatBytes(m.file_size)}` : ''} ·{' '}
                        {t('materials.postedBy', { name: m.uploader_name })} · {formatDateTime(m.created_at)}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {m.link_url && /^https?:\/\/.+/i.test(m.link_url) && (
                      <a
                        href={m.link_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-3 py-1.5 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-semibold inline-flex items-center gap-1"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>{t('materials.openLinkBtn')}</span>
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => handleDownload(m)}
                      className="px-3 py-1.5 rounded-lg bg-[#EFF6FF] hover:bg-blue-100 text-[#2563EB] text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{t('materials.downloadBtn')}</span>
                    </button>
                    {canManage && isOwner && (
                      <>
                        <button
                          type="button"
                          onClick={() => setShareMaterial(m)}
                          title={t('materials.shareTooltip')}
                          className="p-2 rounded-lg border border-slate-200 text-slate-600 hover:text-[#2563EB] hover:bg-[#EFF6FF]"
                        >
                          <Share2 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(m)}
                          title={t('materials.deleteTooltip')}
                          className="p-2 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </>
                    )}
                    {isSharedViewer && (
                      <button
                        type="button"
                        onClick={() => setLeaveTarget(m)}
                        title={t('materials.leaveShareTooltip')}
                        className="p-2 rounded-lg border border-slate-200 text-slate-600 hover:text-rose-600 hover:bg-rose-50"
                      >
                        <LogOut className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {shareMaterial && (
        <ShareResourceModal
          isOpen={true}
          resourceType="material"
          resourceId={shareMaterial.id}
          resourceLabel={shareMaterial.title}
          onClose={() => setShareMaterial(null)}
          onChanged={loadMaterials}
        />
      )}

      {leaveTarget && (
        <LeaveShareConfirmModal
          isOpen={true}
          resourceType="material"
          resourceLabel={leaveTarget.title}
          ownerName={leaveTarget.uploader_name}
          loading={leaving}
          onCancel={() => setLeaveTarget(null)}
          onConfirm={async () => {
            setLeaving(true);
            setError('');
            try {
              const res = await apiFetch<{ ok: boolean; undo_token: string }>(
                `/api/shares/material/${leaveTarget.id}/leave`,
                { method: 'POST' }
              );
              const label = leaveTarget.title;
              const id = leaveTarget.id;
              setLeaveTarget(null);
              await loadMaterials();
              onShareLeft?.({
                resourceType: 'material',
                resourceId: id,
                resourceLabel: label,
                undoToken: res.undo_token,
              });
            } catch (err) {
              setError(translateError(err, 'materials.errors.leaveFailed'));
              setLeaveTarget(null);
            } finally {
              setLeaving(false);
            }
          }}
        />
      )}
      <ConfirmDeleteDialog
        isOpen={Boolean(deleteTarget)}
        title={t('confirmDelete.items.materialTitle')}
        itemName={deleteTarget ? t('confirmDelete.items.materialName', { name: deleteTarget.title }) : undefined}
        description={t('confirmDelete.items.materialDesc')}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (!deleteTarget) return;
          await handleDelete(deleteTarget);
        }}
      />
    </div>
  );
};
