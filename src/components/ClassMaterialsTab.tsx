import {
  CheckCircle2,
  Download,
  Edit3,
  ExternalLink,
  FileText,
  FolderOpen,
  Link2,
  Plus,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from '../i18n/index.tsx';
import { apiFetch, apiUpload, downloadWithAuth } from '../lib/api.ts';
import type { Material } from '../types.ts';
import { ConfirmDeleteDialog } from './ConfirmDeleteDialog.tsx';

interface ClassMaterialsTabProps {
  classId: number;
  canManage: boolean;
  onChanged?: () => void;
}

function isSafeHttpUrl(raw?: string): boolean {
  if (!raw) return false;
  return /^https?:\/\/.+/i.test(raw.trim());
}

function formatBytes(bytes: number): string {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const ClassMaterialsTab: React.FC<ClassMaterialsTabProps> = ({
  classId,
  canManage,
  onChanged,
}) => {
  const { t, language, translateError } = useTranslation();
  const defaultFolder = t('classes.classMaterials.defaultFolder');
  const [materials, setMaterials] = useState<Material[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [activeFolder, setActiveFolder] = useState<string>('ALL');

  // Create form state
  const [showAddForm, setShowAddForm] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [title, setTitle] = useState('');
  const [folder, setFolder] = useState(() => t('classes.classMaterials.defaultFolder'));
  const [description, setDescription] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);

  // Edit modal state
  const [editingMaterial, setEditingMaterial] = useState<Material | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editFolder, setEditFolder] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  // Confirm delete modal
  const [confirmDelete, setConfirmDelete] = useState<Material | null>(null);

  const loadMaterials = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<{ materials: Material[] }>(`/api/classes/${classId}/materials`);
      setMaterials(res.materials);
    } catch (err) {
      setError(translateError(err, 'classes.classMaterials.errors.loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [classId, translateError]);

  useEffect(() => {
    loadMaterials();
  }, [loadMaterials]);

  const folders = useMemo(() => {
    const set = new Set<string>();
    for (const m of materials) {
      set.add((m.folder || defaultFolder).trim() || defaultFolder);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, language));
  }, [defaultFolder, language, materials]);

  const filteredMaterials = useMemo(() => {
    if (activeFolder === 'ALL') return materials;
    return materials.filter((m) => ((m.folder || defaultFolder).trim() || defaultFolder) === activeFolder);
  }, [activeFolder, defaultFolder, materials]);

  const handleAddMaterial = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file && !linkUrl.trim()) {
      setError(t('classes.classMaterials.errors.needFileOrLink'));
      return;
    }
    setUploading(true);
    setError('');
    setNotice('');
    try {
      const formData = new FormData();
      formData.append('title', title.trim());
      formData.append('folder', folder.trim() || defaultFolder);
      formData.append('description', description.trim());
      formData.append('link_url', linkUrl.trim());
      if (file) {
        formData.append('file', file);
      }
      await apiUpload<{ id: number }>(`/api/classes/${classId}/materials`, formData);
      setTitle('');
      setDescription('');
      setLinkUrl('');
      setFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      setShowAddForm(false);
      setNotice(t('classes.classMaterials.notices.added'));
      await loadMaterials();
      onChanged?.();
    } catch (err) {
      setError(translateError(err, 'classes.classMaterials.errors.addFailed'));
    } finally {
      setUploading(false);
    }
  };

  const openEditModal = (m: Material) => {
    setEditingMaterial(m);
    setEditTitle(m.title);
    setEditFolder(m.folder || defaultFolder);
    setEditDescription(m.description || '');
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingMaterial) return;
    setSavingEdit(true);
    setError('');
    setNotice('');
    try {
      await apiFetch(`/api/classes/${classId}/materials/${editingMaterial.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: editTitle.trim(),
          folder: editFolder.trim() || defaultFolder,
          description: editDescription.trim(),
        }),
      });
      setEditingMaterial(null);
      setNotice(t('classes.classMaterials.notices.updated'));
      await loadMaterials();
    } catch (err) {
      setError(translateError(err, 'classes.classMaterials.errors.updateFailed'));
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDelete = async () => {
    if (!confirmDelete) return;
    setError('');
    setNotice('');
    try {
      await apiFetch(`/api/classes/${classId}/materials/${confirmDelete.id}`, {
        method: 'DELETE',
      });
      setNotice(t('classes.classMaterials.notices.deleted', { title: confirmDelete.title }));
      setConfirmDelete(null);
      await loadMaterials();
      onChanged?.();
    } catch (err) {
      const msg = translateError(err, 'classes.classMaterials.errors.deleteFailed');
      setError(msg);
      throw new Error(msg);
    }
  };

  return (
    <div className="space-y-5">
      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800">{error}</div>
      )}
      {notice && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="font-display text-base font-bold text-slate-900">
            {t('classes.classMaterials.title', { count: materials.length })}
          </h3>
          <p className="text-xs text-slate-500">{t('classes.classMaterials.subtitle')}</p>
        </div>

        {canManage && (
          <button
            type="button"
            onClick={() => setShowAddForm((v) => !v)}
            className="px-4 py-2 text-sm font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg flex items-center gap-2 whitespace-nowrap self-start sm:self-auto"
          >
            <Plus className="w-4 h-4" />
            <span>
              {showAddForm ? t('classes.classMaterials.closeFormBtn') : t('classes.classMaterials.uploadBtn')}
            </span>
          </button>
        )}
      </div>

      {canManage && showAddForm && (
        <form
          onSubmit={handleAddMaterial}
          className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
        >
          <h4 className="font-display text-sm font-bold text-slate-900">
            {t('classes.classMaterials.formTitle')}
          </h4>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {t('classes.classMaterials.titleLabel')}
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={t('classes.classMaterials.titlePlaceholder')}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {t('classes.classMaterials.folderLabel')}
              </label>
              <input
                type="text"
                list="class-material-folders"
                value={folder}
                onChange={(e) => setFolder(e.target.value)}
                placeholder={t('classes.classMaterials.folderPlaceholder')}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
              <datalist id="class-material-folders">
                <option value={defaultFolder} />
                {folders.map((f) => (
                  <option key={f} value={f} />
                ))}
              </datalist>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {t('classes.classMaterials.fileLabel')}
              </label>
              <input
                ref={fileInputRef}
                type="file"
                onChange={(e) => setFile(e.target.files?.[0] || null)}
                className="block w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border file:border-slate-300 file:text-xs file:font-medium file:bg-white file:text-slate-700 hover:file:bg-slate-50"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {t('classes.classMaterials.linkLabel')}
              </label>
              <div className="flex items-center gap-2 border border-slate-300 rounded-lg px-3 py-2">
                <Link2 className="w-4 h-4 text-slate-400 shrink-0" />
                <input
                  type="url"
                  value={linkUrl}
                  onChange={(e) => setLinkUrl(e.target.value)}
                  placeholder="https://..."
                  className="w-full text-sm focus:outline-none"
                />
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {t('classes.classMaterials.descLabel')}
            </label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t('classes.classMaterials.descPlaceholder')}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="px-4 py-2 text-sm font-medium border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              disabled={uploading}
              className="px-4 py-2 text-sm font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg flex items-center gap-2 disabled:opacity-60"
            >
              <Upload className="w-4 h-4" />
              <span>{uploading ? t('common.saving') : t('classes.classMaterials.saveBtn')}</span>
            </button>
          </div>
        </form>
      )}

      {/* Bộ lọc thư mục / chủ đề */}
      {folders.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveFolder('ALL')}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors flex items-center gap-1.5 ${
              activeFolder === 'ALL'
                ? 'bg-blue-50 border-blue-600 text-blue-800'
                : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>{t('classes.classMaterials.allFilter', { count: materials.length })}</span>
          </button>
          {folders.map((f) => {
            const count = materials.filter(
              (m) => ((m.folder || defaultFolder).trim() || defaultFolder) === f
            ).length;
            return (
              <button
                key={f}
                type="button"
                onClick={() => setActiveFolder(f)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                  activeFolder === f
                    ? 'bg-blue-50 border-blue-600 text-blue-800'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                {f} ({count})
              </button>
            );
          })}
        </div>
      )}

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-sm text-slate-600">
          {t('classes.classMaterials.loading')}
        </div>
      ) : filteredMaterials.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
          <FileText className="w-8 h-8 text-slate-400 mx-auto mb-2" />
          {t('classes.classMaterials.empty')}
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
          {filteredMaterials.map((m) => (
            <div
              key={m.id}
              className="p-4 sm:px-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
            >
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="px-2 py-0.5 text-[11px] font-medium bg-slate-100 text-slate-700 rounded-md">
                    {m.folder || defaultFolder}
                  </span>
                  <h4 className="font-semibold text-sm text-slate-900 truncate">{m.title}</h4>
                </div>
                {m.description && <p className="text-xs text-slate-600">{m.description}</p>}
                <p className="text-xs text-slate-400 font-mono">
                  {m.uploader_name}
                  {m.original_name ? ` · ${m.original_name}` : ''}
                  {(m.file_size || 0) > 0 ? ` (${formatBytes(m.file_size)})` : ''}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {m.original_name && (
                  <button
                    type="button"
                    onClick={() => downloadWithAuth(`/api/materials/${m.id}/download`, m.original_name)}
                    className="px-3 py-1.5 text-xs font-medium bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-800 rounded-lg flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5 text-blue-700" />
                    <span>{t('common.download')}</span>
                  </button>
                )}

                {isSafeHttpUrl(m.link_url) && (
                  <a
                    href={m.link_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3 py-1.5 text-xs font-medium bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-800 rounded-lg flex items-center gap-1.5"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>{t('materials.openLinkBtn')}</span>
                  </a>
                )}

                {canManage && (
                  <>
                    <button
                      type="button"
                      onClick={() => openEditModal(m)}
                      className="p-1.5 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded-lg"
                      title={t('classes.classMaterials.editTooltip')}
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(m)}
                      className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded-lg"
                      title={t('classes.classMaterials.deleteTooltip')}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Modal: Sửa tên / thư mục tài liệu */}
      {editingMaterial && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold text-slate-900">
                {t('classes.classMaterials.editModal.title')}
              </h3>
              <button
                type="button"
                onClick={() => setEditingMaterial(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {t('classes.classMaterials.editModal.titleLabel')}
                </label>
                <input
                  type="text"
                  required
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {t('classes.classMaterials.editModal.folderLabel')}
                </label>
                <input
                  type="text"
                  value={editFolder}
                  onChange={(e) => setEditFolder(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {t('classes.classMaterials.editModal.descLabel')}
                </label>
                <input
                  type="text"
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingMaterial(null)}
                  className="px-4 py-2 text-sm font-medium border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="px-4 py-2 text-sm font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg disabled:opacity-60"
                >
                  {savingEdit ? t('common.saving') : t('common.saveChanges')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Xác nhận xóa tài liệu */}
      <ConfirmDeleteDialog
        isOpen={Boolean(confirmDelete)}
        title={t('classes.classMaterials.deleteModal.title')}
        itemName={confirmDelete ? t('confirmDelete.items.materialName', { name: confirmDelete.title }) : undefined}
        description={t('confirmDelete.items.materialDesc')}
        confirmLabel={t('classes.classMaterials.deleteModal.confirmBtn')}
        onCancel={() => setConfirmDelete(null)}
        onConfirm={handleDelete}
      />
    </div>
  );
};
