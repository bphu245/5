import {
  Check,
  CheckCircle2,
  Clock,
  Download,
  FileSpreadsheet,
  Search,
  Shield,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import React, { useMemo, useRef, useState } from 'react';
import { useTranslation } from '../i18n/index.tsx';
import { apiFetch, apiUpload, downloadWithAuth } from '../lib/api.ts';
import type { ClassMember, UserRole, UserStatus } from '../types.ts';
import { ConfirmDeleteDialog } from './ConfirmDeleteDialog.tsx';
import { UserAvatar } from './UserAvatar.tsx';

interface ClassTeacherItem {
  id: number;
  username?: string;
  full_name: string;
  avatar_url?: string;
  role: UserRole;
  status?: UserStatus;
  is_owner: boolean;
  joined_at?: string;
}

interface ClassMembersTabProps {
  classId: number;
  classCode?: string;
  currentUserRole: UserRole;
  teachers: ClassTeacherItem[];
  students: ClassMember[];
  pendingStudents?: ClassMember[];
  canManage: boolean;
  onChanged: () => void;
}

export const ClassMembersTab: React.FC<ClassMembersTabProps> = ({
  classId,
  classCode = '',
  currentUserRole,
  teachers,
  students,
  pendingStudents = [],
  canManage,
  onChanged,
}) => {
  const { t, formatDate, translateError } = useTranslation();
  const isStudentView = currentUserRole === 'student';

  const getStatusBadge = (status?: UserStatus): { label: string; className: string } => {
    if (status === 'pending') {
      return { label: t('classes.members.statusPending'), className: 'bg-amber-50 text-amber-800 border-amber-200' };
    }
    if (status === 'rejected') {
      return { label: t('classes.members.statusRejected'), className: 'bg-red-50 text-red-700 border-red-200' };
    }
    return { label: t('classes.members.statusActive'), className: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
  };

  const [searchQuery, setSearchQuery] = useState('');
  const [usernameInput, setUsernameInput] = useState('');
  const [addingMember, setAddingMember] = useState(false);

  const [showRegisterForm, setShowRegisterForm] = useState(false);
  const [regFullName, setRegFullName] = useState('');
  const [regUsername, setRegUsername] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [registering, setRegistering] = useState(false);

  const [showImportModal, setShowImportModal] = useState(false);
  const excelInputRef = useRef<HTMLInputElement | null>(null);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [defaultPassword, setDefaultPassword] = useState('123456');
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<{
    createdCount: number;
    addedExistingCount: number;
    errors: string[];
  } | null>(null);

  const [confirmRemoveStudent, setConfirmRemoveStudent] = useState<ClassMember | null>(null);
  const [confirmRejectStudent, setConfirmRejectStudent] = useState<ClassMember | null>(null);
  const [processingPendingId, setProcessingPendingId] = useState<number | null>(null);

  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const filteredStudents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return students;
    return students.filter((s) =>
      isStudentView
        ? s.full_name.toLowerCase().includes(q)
        : s.full_name.toLowerCase().includes(q) || (s.username || '').toLowerCase().includes(q)
    );
  }, [students, searchQuery, isStudentView]);

  const handleAddExisting = async (e: React.FormEvent) => {
    e.preventDefault();
    const username = usernameInput.trim();
    if (!username) return;
    setAddingMember(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{ member: { full_name: string; username: string } }>(
        `/api/classes/${classId}/members`,
        {
          method: 'POST',
          body: JSON.stringify({ username }),
        }
      );
      setUsernameInput('');
      setNotice(t('classes.members.notices.memberAdded', { name: res.member.full_name, username: res.member.username }));
      onChanged();
    } catch (err) {
      setError(translateError(err, 'classes.members.errors.addFailed'));
    } finally {
      setAddingMember(false);
    }
  };

  const handleRegisterStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    setRegistering(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{ member: { full_name: string; username: string } }>(
        `/api/classes/${classId}/register-student`,
        {
          method: 'POST',
          body: JSON.stringify({
            full_name: regFullName,
            username: regUsername,
            password: regPassword,
          }),
        }
      );
      setRegFullName('');
      setRegUsername('');
      setRegPassword('');
      setShowRegisterForm(false);
      setNotice(
        t('classes.members.notices.studentRegistered', {
          name: res.member.full_name,
          username: res.member.username,
        })
      );
      onChanged();
    } catch (err) {
      setError(translateError(err, 'classes.members.errors.registerFailed'));
    } finally {
      setRegistering(false);
    }
  };

  const handleDownloadTemplate = async () => {
    setError('');
    try {
      await downloadWithAuth('/api/classes/import-template-xlsx', 'mau-nhap-hoc-sinh-lop.xlsx');
    } catch (err) {
      setError(translateError(err, 'classes.members.errors.templateFailed'));
    }
  };

  const handleImportExcel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importFile) {
      setError(t('classes.members.errors.needImportFile'));
      return;
    }
    setImporting(true);
    setError('');
    setImportResult(null);
    try {
      const formData = new FormData();
      formData.append('file', importFile);
      formData.append('default_password', defaultPassword.trim());
      const res = await apiUpload<{
        createdCount: number;
        addedExistingCount: number;
        errors: string[];
      }>(`/api/classes/${classId}/import-students`, formData);
      setImportResult(res);
      setImportFile(null);
      if (excelInputRef.current) excelInputRef.current.value = '';
      if (res.createdCount > 0 || res.addedExistingCount > 0) {
        onChanged();
      }
    } catch (err) {
      setError(translateError(err, 'classes.members.errors.importFailed'));
    } finally {
      setImporting(false);
    }
  };

  const handleRemoveStudent = async () => {
    if (!confirmRemoveStudent) return;
    setError('');
    setNotice('');
    try {
      await apiFetch(`/api/classes/${classId}/members/${confirmRemoveStudent.id}`, {
        method: 'DELETE',
      });
      setNotice(t('classes.members.notices.studentRemoved', { name: confirmRemoveStudent.full_name }));
      setConfirmRemoveStudent(null);
      onChanged();
    } catch (err) {
      const msg = translateError(err, 'classes.members.errors.removeFailed');
      setError(msg);
      throw new Error(msg);
    }
  };

  const handlePendingDecision = async (student: ClassMember, action: 'approve' | 'reject') => {
    setProcessingPendingId(student.id);
    setError('');
    setNotice('');
    try {
      await apiFetch(`/api/classes/${classId}/members/${student.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action }),
      });
      setNotice(
        action === 'approve'
          ? t('classes.members.notices.pendingApproved', { name: student.full_name })
          : t('classes.members.notices.pendingRejected', { name: student.full_name })
      );
      if (action === 'reject') {
        setConfirmRejectStudent(null);
      }
      onChanged();
    } catch (err) {
      const msg = translateError(err, 'classes.members.errors.pendingActionFailed');
      setError(msg);
      if (action === 'reject') {
        throw new Error(msg);
      }
    } finally {
      setProcessingPendingId(null);
    }
  };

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

      {/* Nhóm Giáo viên */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-blue-700" />
            <h3 className="font-display text-base font-bold text-slate-900">
              {t('classes.members.teachersTitle', { count: teachers.length })}
            </h3>
          </div>
        </div>
        <div className="divide-y divide-slate-200">
          {teachers.map((teacher) => (
            <div key={teacher.id} className="px-6 py-3.5 flex items-center justify-between gap-4">
              <div className="flex items-center gap-3 min-w-0">
                <UserAvatar
                  fullName={teacher.full_name}
                  username={teacher.username}
                  avatarUrl={teacher.avatar_url}
                  className="w-8 h-8"
                  textClassName="text-xs"
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-semibold text-slate-900">{teacher.full_name}</span>
                    {teacher.is_owner && (
                      <span className="px-2 py-0.5 text-[11px] font-medium bg-blue-50 text-blue-700 border border-blue-200 rounded-md">
                        {t('classes.members.ownerBadge')}
                      </span>
                    )}
                  </div>
                  {!isStudentView && teacher.username && (
                    <p className="text-xs font-mono text-slate-500 mt-0.5">@{teacher.username}</p>
                  )}
                </div>
              </div>
              {!isStudentView && (
                <span className="text-xs text-slate-500 font-mono tabular-nums shrink-0">
                  {t('classes.members.joinedPrefix', {
                    date: teacher.joined_at ? formatDate(teacher.joined_at) : t('common.notAvailableDash'),
                  })}
                </span>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Yêu cầu chờ duyệt (dành cho Giáo viên / Quản trị viên) */}
      {canManage && pendingStudents.length > 0 && (
        <div className="bg-amber-50/60 border border-amber-200 rounded-xl overflow-hidden">
          <div className="px-6 py-3.5 border-b border-amber-200/80 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-amber-700" />
              <h3 className="font-display text-sm sm:text-base font-bold text-amber-950">
                {t('classes.members.pendingTitle', { count: pendingStudents.length })}
              </h3>
            </div>
          </div>
          <div className="divide-y divide-amber-200/60 bg-white">
            {pendingStudents.map((st) => {
              const busy = processingPendingId === st.id;
              return (
                <div key={st.id} className="px-6 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <UserAvatar
                      fullName={st.full_name}
                      username={st.username}
                      avatarUrl={st.avatar_url}
                      className="w-8 h-8"
                      textClassName="text-xs"
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 truncate">{st.full_name}</p>
                      <p className="text-xs text-slate-500 font-mono truncate">
                        @{st.username}
                        {st.joined_at ? ` · ${formatDate(st.joined_at)}` : ''}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handlePendingDecision(st, 'approve')}
                      className="px-3 py-1.5 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg inline-flex items-center gap-1 disabled:opacity-60"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>{t('classes.members.approveBtn')}</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirmRejectStudent(st)}
                      className="px-3 py-1.5 text-xs font-semibold border border-rose-200 bg-white hover:bg-rose-50 text-rose-700 rounded-lg inline-flex items-center gap-1 disabled:opacity-60"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>{t('classes.members.rejectBtn')}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Nhóm Học sinh */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-slate-700" />
              <h3 className="font-display text-base font-bold text-slate-900">
                {t('classes.members.studentsTitle', { count: students.length })}
              </h3>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={
                    isStudentView ? t('classes.members.searchNamePlaceholder') : t('classes.members.searchPlaceholder')
                  }
                  className="pl-9 pr-3 py-1.5 text-sm border border-slate-300 rounded-lg bg-white w-56 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>

              {canManage && (
                <>
                  <button
                    type="button"
                    onClick={() => setShowRegisterForm((v) => !v)}
                    className={`px-3 py-1.5 text-xs sm:text-sm font-medium rounded-lg border whitespace-nowrap transition-colors ${
                      showRegisterForm
                        ? 'border-blue-700 bg-blue-50 text-blue-800'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {showRegisterForm
                      ? t('classes.members.closeRegFormBtn')
                      : t('classes.members.openRegFormBtn')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setImportResult(null);
                      setShowImportModal(true);
                    }}
                    className="px-3 py-1.5 text-xs sm:text-sm font-medium rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
                    <span>{t('classes.members.importExcelBtn')}</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {canManage && (
            <form onSubmit={handleAddExisting} className="flex flex-col sm:flex-row gap-2 max-w-md">
              <input
                type="text"
                value={usernameInput}
                onChange={(e) => setUsernameInput(e.target.value)}
                placeholder={t('classes.members.addExistingPlaceholder')}
                className="flex-1 px-3 py-1.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
              <button
                type="submit"
                disabled={addingMember || !usernameInput.trim()}
                className="px-3.5 py-1.5 text-sm font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-50 flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <UserPlus className="w-4 h-4" />
                <span>{addingMember ? t('classes.members.adding') : t('classes.members.addBtn')}</span>
              </button>
            </form>
          )}

          {canManage && showRegisterForm && (
            <form
              onSubmit={handleRegisterStudent}
              className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3"
            >
              <p className="text-xs font-semibold text-slate-800">
                {t('classes.members.regFormTitle', { code: classCode })}
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <input
                  type="text"
                  required
                  minLength={2}
                  value={regFullName}
                  onChange={(e) => setRegFullName(e.target.value)}
                  placeholder={t('classes.members.regFullNamePlaceholder')}
                  className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                />
                <input
                  type="text"
                  required
                  value={regUsername}
                  onChange={(e) => setRegUsername(e.target.value)}
                  placeholder={t('classes.members.regUsernamePlaceholder')}
                  className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                />
                <input
                  type="password"
                  required
                  minLength={6}
                  value={regPassword}
                  onChange={(e) => setRegPassword(e.target.value)}
                  placeholder={t('classes.members.regPasswordPlaceholder')}
                  className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowRegisterForm(false)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={registering}
                  className="px-4 py-1.5 text-xs sm:text-sm font-medium bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white rounded-lg"
                >
                  {registering ? t('common.creating') : t('classes.members.regSubmitBtn')}
                </button>
              </div>
            </form>
          )}
        </div>

        {filteredStudents.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            {students.length === 0 ? t('classes.members.emptyNoStudents') : t('classes.members.emptyNoMatch')}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4 w-14 text-center">{t('classes.members.columns.index')}</th>
                  <th className="py-3 px-4">{t('classes.members.columns.fullName')}</th>
                  {!isStudentView && (
                    <>
                      <th className="py-3 px-4">{t('classes.members.columns.username')}</th>
                      <th className="py-3 px-4">{t('classes.members.columns.joinedAt')}</th>
                      <th className="py-3 px-4">{t('classes.members.columns.status')}</th>
                    </>
                  )}
                  {canManage && !isStudentView && (
                    <th className="py-3 px-4 text-right">{t('classes.members.columns.actions')}</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {filteredStudents.map((st, idx) => {
                  const statusMeta = getStatusBadge(st.status);
                  return (
                    <tr key={st.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 text-center font-mono text-xs text-slate-500 tabular-nums">
                        {idx + 1}
                      </td>
                      <td className="py-3 px-4 font-medium text-slate-900">
                        <div className="flex items-center gap-2.5">
                          <UserAvatar
                            fullName={st.full_name}
                            username={st.username}
                            avatarUrl={st.avatar_url}
                            className="w-7 h-7"
                            textClassName="text-[11px]"
                          />
                          <span>{st.full_name}</span>
                        </div>
                      </td>
                      {!isStudentView && (
                        <>
                          <td className="py-3 px-4 font-mono text-xs text-slate-600">{st.username}</td>
                          <td className="py-3 px-4 font-mono text-xs text-slate-500 tabular-nums">
                            {st.joined_at ? formatDate(st.joined_at) : t('common.notAvailableDash')}
                          </td>
                          <td className="py-3 px-4">
                            <span
                              className={`inline-block px-2 py-0.5 text-xs font-medium border rounded-md ${statusMeta.className}`}
                            >
                              {statusMeta.label}
                            </span>
                          </td>
                        </>
                      )}
                      {canManage && !isStudentView && (
                        <td className="py-3 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => setConfirmRemoveStudent(st)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50 rounded-md transition-colors"
                            title={t('classes.members.removeStudent')}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>{t('classes.members.removeStudent')}</span>
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Modal: Nhập danh sách học sinh từ Excel */}
      {showImportModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6 my-8 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-5 h-5 text-emerald-700" />
                <h3 className="font-display text-lg font-bold text-slate-900">
                  {t('classes.members.importModal.title')}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 space-y-2">
              <p>
                {t('classes.members.importModal.columnsPrefix')} <strong>ho_ten</strong>,{' '}
                <strong>ten_dang_nhap</strong> {t('classes.members.importModal.columnsAnd')}{' '}
                <strong>mat_khau</strong>.
              </p>
              <p>{t('classes.members.importModal.autoBehavior')}</p>
              <button
                type="button"
                onClick={handleDownloadTemplate}
                className="inline-flex items-center gap-1.5 text-blue-700 font-medium hover:underline"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{t('classes.members.importModal.downloadTemplate')}</span>
              </button>
            </div>

            <form onSubmit={handleImportExcel} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {t('classes.members.importModal.chooseFileLabel')}
                </label>
                <input
                  ref={excelInputRef}
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  onChange={(e) => setImportFile(e.target.files?.[0] || null)}
                  className="block w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-3.5 file:rounded-lg file:border file:border-slate-300 file:text-xs file:font-medium file:bg-white file:text-slate-700 hover:file:bg-slate-50"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {t('classes.members.importModal.defaultPasswordLabel')}
                </label>
                <input
                  type="text"
                  value={defaultPassword}
                  onChange={(e) => setDefaultPassword(e.target.value)}
                  placeholder={t('classes.members.importModal.defaultPasswordPlaceholder')}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              {importResult && (
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-2">
                  <p className="font-semibold text-slate-900">
                    {t('classes.members.importModal.resultSummary', {
                      created: importResult.createdCount,
                      added: importResult.addedExistingCount,
                    })}
                  </p>
                  {importResult.errors.length > 0 && (
                    <ul className="list-disc pl-4 space-y-0.5 text-red-700 max-h-32 overflow-y-auto">
                      {importResult.errors.map((errMsg, idx) => (
                        <li key={idx}>{errMsg}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowImportModal(false)}
                  className="px-4 py-2 text-sm font-medium border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50"
                >
                  {t('common.close')}
                </button>
                <button
                  type="submit"
                  disabled={importing || !importFile}
                  className="px-4 py-2 text-sm font-medium bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white rounded-lg flex items-center gap-2"
                >
                  <Upload className="w-4 h-4" />
                  <span>
                    {importing
                      ? t('classes.members.importModal.importing')
                      : t('classes.members.importModal.importBtn')}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Xác nhận xóa học sinh khỏi lớp */}
      <ConfirmDeleteDialog
        isOpen={Boolean(confirmRemoveStudent)}
        title={t('classes.members.removeModal.title')}
        question={
          confirmRemoveStudent
            ? `${t('classes.members.removeModal.bodyPrefix')} ${confirmRemoveStudent.full_name} (@${confirmRemoveStudent.username}) ${t('classes.members.removeModal.bodyFromClass')} ${classCode}?`
            : undefined
        }
        description={
          <p className="text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-lg p-3">
            {t('classes.members.removeModal.preserveNotice')}
          </p>
        }
        confirmLabel={t('classes.members.removeModal.confirmBtn')}
        onCancel={() => setConfirmRemoveStudent(null)}
        onConfirm={handleRemoveStudent}
      />

      {/* Modal: Xác nhận từ chối yêu cầu vào lớp */}
      <ConfirmDeleteDialog
        isOpen={Boolean(confirmRejectStudent)}
        tone="warning"
        title={t('confirmDelete.items.rejectStudentTitle')}
        question={
          confirmRejectStudent
            ? t('confirmDelete.items.rejectStudentQuestion', { name: confirmRejectStudent.full_name })
            : undefined
        }
        confirmLabel={t('confirmDelete.items.rejectUserBtn')}
        executingLabel={t('confirmDelete.items.rejectUserExecuting')}
        onCancel={() => setConfirmRejectStudent(null)}
        onConfirm={async () => {
          if (!confirmRejectStudent) return;
          await handlePendingDecision(confirmRejectStudent, 'reject');
        }}
      />
    </div>
  );
};
