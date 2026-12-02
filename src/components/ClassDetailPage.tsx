import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  BookOpen,
  Check,
  ClipboardList,
  Clock,
  Copy,
  Edit3,
  FileText,
  FolderOpen,
  LogOut,
  MessageSquare,
  RefreshCw,
  Share2,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from '../i18n/index.tsx';
import { apiFetch } from '../lib/api.ts';
import type {
  ClassDeleteSummary,
  ClassDetailResponse,
  ClassRoom,
  LeaveShareNotificationPayload,
  Subject,
  User,
} from '../types.ts';
import { ClassAssignmentsTab } from './ClassAssignmentsTab.tsx';
import { ClassExamsTab } from './ClassExamsTab.tsx';
import { ClassFeedTab } from './ClassFeedTab.tsx';
import { ClassMaterialsTab } from './ClassMaterialsTab.tsx';
import { ClassMembersTab } from './ClassMembersTab.tsx';
import { ConfirmDeleteDialog } from './ConfirmDeleteDialog.tsx';
import { LeaveShareConfirmModal } from './LeaveShareConfirmModal.tsx';
import { ShareResourceModal } from './ShareResourceModal.tsx';

type ClassTabKey = 'feed' | 'exams' | 'assignments' | 'materials' | 'members';

const TAB_SLUGS: Record<ClassTabKey, string> = {
  feed: 'bang-tin',
  exams: 'bai-thi',
  assignments: 'bai-tap',
  materials: 'tai-lieu',
  members: 'thanh-vien',
};

function parseTabFromSearch(search: string): ClassTabKey {
  const raw = new URLSearchParams(search).get('tab')?.trim().toLowerCase() || '';
  if (raw === 'bai-thi' || raw === 'exams') return 'exams';
  if (raw === 'bai-tap' || raw === 'assignments') return 'assignments';
  if (raw === 'tai-lieu' || raw === 'materials') return 'materials';
  if (raw === 'thanh-vien' || raw === 'members') return 'members';
  return 'feed';
}

interface ClassDetailPageProps {
  classId: number;
  requestedTab?: string;
  navNonce?: number;
  currentUser: User;
  onBack: () => void;
  onClassLoaded?: (classroom: ClassRoom) => void;
  onClassDeleted: () => void;
  onLeftSharedClass?: (payload: LeaveShareNotificationPayload) => void;
  onStartAttempt: (attemptId: number) => void;
  onReviewAttempt: (attemptId: number) => void;
}

export const ClassDetailPage: React.FC<ClassDetailPageProps> = ({
  classId,
  requestedTab,
  navNonce,
  currentUser,
  onBack,
  onClassLoaded,
  onClassDeleted,
  onLeftSharedClass,
  onStartAttempt,
  onReviewAttempt,
}) => {
  const { t, translateError } = useTranslation();
  const [detail, setDetail] = useState<ClassDetailResponse | null>(null);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [activeTab, setActiveTab] = useState<ClassTabKey>(() =>
    requestedTab ? parseTabFromSearch(`?tab=${requestedTab}`) : parseTabFromSearch(window.location.search)
  );
  const [copiedCode, setCopiedCode] = useState(false);

  const onClassLoadedRef = useRef(onClassLoaded);
  onClassLoadedRef.current = onClassLoaded;

  // Edit modal
  const [showEditModal, setShowEditModal] = useState(false);
  const [editName, setEditName] = useState('');
  const [editCode, setEditCode] = useState('');
  const [editSubjectId, setEditSubjectId] = useState<string>('');
  const [editDescription, setEditDescription] = useState('');
  const [editRequireApproval, setEditRequireApproval] = useState(false);
  const [confirmRegenerate, setConfirmRegenerate] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState('');

  // Archive / Delete / Share / Leave modals
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [togglingArchive, setTogglingArchive] = useState(false);
  const [confirmDeleteClass, setConfirmDeleteClass] = useState(false);
  const [deleteSummary, setDeleteSummary] = useState<ClassDeleteSummary | null>(null);
  const [loadingDeleteSummary, setLoadingDeleteSummary] = useState(false);
  const [deleteModalError, setDeleteModalError] = useState('');
  const [showShareModal, setShowShareModal] = useState(false);
  const [confirmLeaveShare, setConfirmLeaveShare] = useState(false);
  const [leavingShare, setLeavingShare] = useState(false);
  const [confirmLeaveClass, setConfirmLeaveClass] = useState(false);

  const loadDetail = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<ClassDetailResponse>(`/api/classes/${classId}`);
      setDetail(res);
      onClassLoadedRef.current?.(res.classroom);
    } catch (err) {
      setError(translateError(err, 'classes.detail.loadError'));
      setDetail(null);
    } finally {
      setLoading(false);
    }
  }, [classId, translateError]);

  useEffect(() => {
    setActiveTab(
      requestedTab ? parseTabFromSearch(`?tab=${requestedTab}`) : parseTabFromSearch(window.location.search)
    );
    loadDetail();
  }, [loadDetail, requestedTab, navNonce]);

  useEffect(() => {
    const onPopState = () => {
      setActiveTab(parseTabFromSearch(window.location.search));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const selectTab = useCallback((tab: ClassTabKey) => {
    setActiveTab(tab);
    const url = new URL(window.location.href);
    url.searchParams.set('tab', TAB_SLUGS[tab]);
    const nextUrl = `${url.pathname}${url.search}`;
    if (`${window.location.pathname}${window.location.search}` !== nextUrl) {
      window.history.pushState(null, '', nextUrl);
    }
  }, []);

  const handleCopyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      // Clipboard fallback ignored cleanly
    }
  };

  const openEditModal = async () => {
    if (!detail) return;
    setEditName(detail.classroom.name);
    setEditCode(detail.classroom.code || '');
    setEditSubjectId(detail.classroom.subject_id ? String(detail.classroom.subject_id) : '');
    setEditDescription(detail.classroom.description || '');
    setEditRequireApproval(Boolean(detail.classroom.require_approval));
    setConfirmRegenerate(false);
    setEditError('');
    setShowEditModal(true);
    if (subjects.length === 0) {
      try {
        const res = await apiFetch<{ subjects: Subject[] }>('/api/subjects');
        setSubjects(res.subjects);
      } catch {
        // Non-blocking
      }
    }
  };

  const handleSaveClassEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingEdit(true);
    setEditError('');
    try {
      await apiFetch(`/api/classes/${classId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editName.trim(),
          code: editCode.trim(),
          subject_id: editSubjectId ? Number(editSubjectId) : null,
          description: editDescription.trim(),
          require_approval: editRequireApproval ? 1 : 0,
        }),
      });
      setShowEditModal(false);
      await loadDetail();
    } catch (err) {
      setEditError(translateError(err, 'classes.detail.errors.updateFailed'));
    } finally {
      setSavingEdit(false);
    }
  };

  const handleRegenerateCode = async () => {
    setSavingEdit(true);
    setEditError('');
    try {
      const res = await apiFetch<{ classroom: ClassRoom }>(`/api/classes/${classId}`, {
        method: 'PATCH',
        body: JSON.stringify({ regenerate_code: true }),
      });
      setEditCode(res.classroom.code || '');
      setConfirmRegenerate(false);
      await loadDetail();
    } catch (err) {
      const msg = translateError(err, 'classes.errors.regenerateFailed');
      setEditError(msg);
      throw new Error(msg);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleToggleArchive = async () => {
    if (!detail) return;
    setTogglingArchive(true);
    try {
      await apiFetch(`/api/classes/${classId}`, {
        method: 'PATCH',
        body: JSON.stringify({ is_archived: detail.classroom.is_archived ? 0 : 1 }),
      });
      setConfirmArchive(false);
      await loadDetail();
    } catch (err) {
      setError(translateError(err, 'classes.errors.archiveFailed'));
    } finally {
      setTogglingArchive(false);
    }
  };

  const openDeleteClassModal = async () => {
    if (!detail) return;
    setConfirmDeleteClass(true);
    setDeleteModalError('');
    setDeleteSummary({
      exam_count: detail.classroom.exam_count ?? 0,
      assignment_count: detail.classroom.assignment_count ?? 0,
      submission_count: detail.classroom.submission_count ?? 0,
      attempt_count: detail.classroom.attempt_count ?? 0,
      post_count: detail.classroom.post_count ?? 0,
      material_count: detail.classroom.material_count ?? 0,
      member_count: detail.students.length,
    });
    setLoadingDeleteSummary(true);
    try {
      const res = await apiFetch<{ summary: ClassDeleteSummary }>(`/api/classes/${classId}/delete-summary`);
      if (res?.summary) {
        setDeleteSummary(res.summary);
      }
    } catch {
      // Keep fallback values already pre-populated
    } finally {
      setLoadingDeleteSummary(false);
    }
  };

  const handleDeleteClass = async () => {
    if (!detail) return;
    setDeleteModalError('');
    try {
      await apiFetch(`/api/classes/${classId}`, {
        method: 'DELETE',
      });
      setConfirmDeleteClass(false);
      onClassDeleted();
    } catch (err) {
      const msg = translateError(err, 'classes.errors.deleteFailed');
      setDeleteModalError(msg);
      throw new Error(msg);
    }
  };

  const handleStudentLeaveClass = async () => {
    setError('');
    try {
      await apiFetch(`/api/classes/${classId}/leave`, { method: 'POST' });
      setConfirmLeaveClass(false);
      onBack();
    } catch (err) {
      const msg = translateError(err, 'classes.student.leaveFailed');
      setError(msg);
      throw new Error(msg);
    }
  };

  if (loading && !detail) {
    return (
      <div className="space-y-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{t('classes.detail.backToListShort')}</span>
        </button>
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-sm text-slate-600">
          {t('classes.detail.loading')}
        </div>
      </div>
    );
  }

  if (error && !detail) {
    return (
      <div className="space-y-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{t('classes.detail.backToListShort')}</span>
        </button>
        <div className="bg-white border border-red-200 rounded-xl p-8 space-y-3">
          <p className="font-display text-base font-bold text-red-800">{t('classes.detail.accessErrorTitle')}</p>
          <p className="text-sm text-red-700">{error}</p>
        </div>
      </div>
    );
  }

  if (!detail) return null;

  const { classroom, teachers, students, can_manage: canManage } = detail;
  const pendingStudents = detail.pending_students || [];
  const isStudentViewer = currentUser.role === 'student';
  const isOwnerOrAdmin =
    currentUser.role === 'admin' ||
    (currentUser.role === 'teacher' && (Boolean(classroom.is_owner) || classroom.teacher_id === currentUser.id));
  const isSharedTeacher =
    currentUser.role === 'teacher' && classroom.is_owner === false && classroom.is_shared !== false;

  const tabs: Array<{ id: ClassTabKey; label: string; count?: number; pendingCount?: number; icon: React.ReactNode }> = [
    {
      id: 'feed',
      label: t('classes.detail.tabs.feed'),
      count: classroom.post_count ?? 0,
      icon: <MessageSquare className="w-4 h-4" />,
    },
    {
      id: 'exams',
      label: t('classes.detail.tabs.exams'),
      count: classroom.exam_count ?? 0,
      icon: <ClipboardList className="w-4 h-4" />,
    },
    {
      id: 'assignments',
      label: t('classes.detail.tabs.assignments'),
      count: classroom.assignment_count ?? 0,
      icon: <FileText className="w-4 h-4" />,
    },
    {
      id: 'materials',
      label: t('classes.detail.tabs.materials'),
      count: classroom.material_count ?? 0,
      icon: <FolderOpen className="w-4 h-4" />,
    },
    {
      id: 'members',
      label: t('classes.detail.tabs.members'),
      count: students.length,
      pendingCount: canManage ? pendingStudents.length : 0,
      icon: <Users className="w-4 h-4" />,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{t('classes.detail.backToList')}</span>
        </button>
      </div>

      {/* Banner lớp học */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
          <div className="space-y-2 min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="font-display text-2xl font-bold text-slate-900 tracking-tight">
                {classroom.name}
              </h1>
              {classroom.subject_name && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 text-xs font-medium bg-blue-50 text-blue-800 border border-blue-200 rounded-md">
                  <BookOpen className="w-3.5 h-3.5" />
                  <span>{classroom.subject_name}</span>
                </span>
              )}
              {classroom.is_archived === 1 && (
                <span className="px-2.5 py-0.5 text-xs font-medium bg-amber-50 text-amber-800 border border-amber-200 rounded-md">
                  {t('classes.archivedBadge')}
                </span>
              )}
              {isSharedTeacher && (
                <span className="px-2.5 py-0.5 text-xs font-medium bg-blue-50 text-blue-800 border border-blue-200 rounded-md">
                  {t('common.sharedBadge')} · {classroom.permission === 'edit' ? t('common.canEdit') : t('common.viewOnly')}
                </span>
              )}
            </div>

            {classroom.description && (
              <p className="text-sm text-slate-600 leading-relaxed max-w-3xl">{classroom.description}</p>
            )}

            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-1 text-xs sm:text-sm text-slate-600">
              {!isStudentViewer && classroom.code && (
                <div className="flex items-center gap-1.5">
                  <span>{t('classes.detail.codeLabel')}</span>
                  <span className="font-mono font-bold text-slate-900 bg-slate-100 px-2 py-0.5 rounded">
                    {classroom.code}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopyCode(classroom.code!)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium text-blue-700 hover:bg-blue-50 rounded transition-colors"
                    title={t('classes.copyCode')}
                  >
                    {copiedCode ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-700" />
                        <span className="text-emerald-700">{t('common.copied')}</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>{t('common.copy')}</span>
                      </>
                    )}
                  </button>
                </div>
              )}

              <div className="flex items-center gap-1.5">
                <UserCheck className="w-4 h-4 text-slate-400" />
                <span>
                  {t('classes.detail.teacherLabel')} <strong className="text-slate-900">{classroom.teacher_name}</strong>
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <Users className="w-4 h-4 text-slate-400" />
                <span className="font-mono tabular-nums">
                  <strong className="text-slate-900">{students.length}</strong> {t('classes.detail.studentsSuffix')}
                </span>
              </div>
            </div>
          </div>

          {(canManage || isOwnerOrAdmin || isSharedTeacher || isStudentViewer) && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {isOwnerOrAdmin && (
                <button
                  type="button"
                  onClick={() => setShowShareModal(true)}
                  className="px-3 py-1.5 text-xs sm:text-sm font-medium border border-slate-300 bg-white hover:bg-blue-50 hover:text-blue-700 hover:border-blue-300 text-slate-700 rounded-lg flex items-center gap-1.5"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  <span>
                    {(classroom.shared_count || 0) > 0
                      ? t('common.shareCount', { count: classroom.shared_count })
                      : t('common.share')}
                  </span>
                </button>
              )}
              {canManage && (
                <>
                  <button
                    type="button"
                    onClick={openEditModal}
                    className="px-3 py-1.5 text-xs sm:text-sm font-medium border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 rounded-lg flex items-center gap-1.5"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>{t('classes.detail.editBtn')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmArchive(true)}
                    className="px-3 py-1.5 text-xs sm:text-sm font-medium border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 rounded-lg flex items-center gap-1.5"
                  >
                    {classroom.is_archived ? (
                      <>
                        <ArchiveRestore className="w-3.5 h-3.5" />
                        <span>{t('classes.detail.restoreBtn')}</span>
                      </>
                    ) : (
                      <>
                        <Archive className="w-3.5 h-3.5" />
                        <span>{t('classes.detail.archiveBtn')}</span>
                      </>
                    )}
                  </button>
                </>
              )}
              {isSharedTeacher && (
                <button
                  type="button"
                  onClick={() => setConfirmLeaveShare(true)}
                  className="px-3 py-1.5 text-xs sm:text-sm font-medium border border-rose-200 bg-white hover:bg-rose-50 hover:border-rose-300 text-rose-700 rounded-lg flex items-center gap-1.5"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>{t('common.leaveShare')}</span>
                </button>
              )}
              {isStudentViewer && (
                <button
                  type="button"
                  onClick={() => setConfirmLeaveClass(true)}
                  className="px-3 py-1.5 text-xs sm:text-sm font-medium border border-rose-200 bg-white hover:bg-rose-50 hover:border-rose-300 text-rose-700 rounded-lg flex items-center gap-1.5"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>{t('classes.student.leaveBtn')}</span>
                </button>
              )}
              {isOwnerOrAdmin && (
                <button
                  type="button"
                  onClick={openDeleteClassModal}
                  className="px-3 py-1.5 text-xs sm:text-sm font-medium border border-red-200 bg-white hover:bg-red-50 text-red-700 rounded-lg flex items-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{t('classes.detail.deleteBtn')}</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Thanh 5 tab */}
        <div className="pt-2 border-t border-slate-200 flex items-center gap-1.5 overflow-x-auto">
          {tabs.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => selectTab(tab.id)}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-blue-50 text-blue-800'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
                {tab.count !== undefined && (
                  <span
                    className={`px-1.5 py-0.5 text-[11px] font-mono rounded ${
                      isActive ? 'bg-blue-100 text-blue-900' : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {tab.count}
                  </span>
                )}
                {tab.pendingCount ? (
                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[11px] font-mono font-semibold bg-amber-100 text-amber-800 rounded">
                    <Clock className="w-3 h-3" />
                    {tab.pendingCount}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </section>

      {/* Nội dung Tab đang chọn */}
      {activeTab === 'feed' && (
        <ClassFeedTab
          classId={classId}
          currentUser={currentUser}
          canManage={canManage}
          onChanged={loadDetail}
          onSwitchTab={(t) => selectTab(t)}
        />
      )}

      {activeTab === 'exams' && (
        <ClassExamsTab
          classId={classId}
          currentUser={currentUser}
          canManage={canManage}
          defaultSubjectId={classroom.subject_id ?? null}
          students={students}
          onStartAttempt={onStartAttempt}
          onReviewAttempt={onReviewAttempt}
          onChanged={loadDetail}
        />
      )}

      {activeTab === 'assignments' && (
        <ClassAssignmentsTab
          classId={classId}
          currentUser={currentUser}
          canManage={canManage}
          onChanged={loadDetail}
        />
      )}

      {activeTab === 'materials' && (
        <ClassMaterialsTab classId={classId} canManage={canManage} onChanged={loadDetail} />
      )}

      {activeTab === 'members' && (
        <ClassMembersTab
          classId={classId}
          classCode={classroom.code}
          currentUserRole={currentUser.role}
          teachers={teachers}
          students={students}
          pendingStudents={pendingStudents}
          canManage={canManage}
          onChanged={loadDetail}
        />
      )}

      {/* Modal: Chỉnh sửa thông tin lớp */}
      {showEditModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6 my-8 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold text-slate-900">{t('classes.detail.editModal.title')}</h3>
              <button
                type="button"
                onClick={() => setShowEditModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {editError && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                {editError}
              </div>
            )}

            <form onSubmit={handleSaveClassEdit} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {t('classes.detail.editModal.nameLabel')}
                </label>
                <input
                  type="text"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {t('classes.detail.editModal.codeLabel')}
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    required
                    value={editCode}
                    onChange={(e) => setEditCode(e.target.value.toUpperCase())}
                    className="flex-1 px-3 py-2 text-sm font-mono uppercase border border-slate-300 rounded-lg"
                  />
                  <button
                    type="button"
                    disabled={savingEdit}
                    onClick={() => setConfirmRegenerate(true)}
                    className="px-3 py-2 text-xs font-medium border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>{t('classes.editModal.regenerateCode')}</span>
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {t('classes.detail.editModal.subjectLabel')}
                </label>
                <select
                  value={editSubjectId}
                  onChange={(e) => setEditSubjectId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">{t('classes.editModal.noSubject')}</option>
                  {subjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {t('classes.detail.editModal.descLabel')}
                </label>
                <textarea
                  rows={3}
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <label className="flex items-start gap-2.5 p-3 rounded-lg border border-slate-200 bg-slate-50/70 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editRequireApproval}
                  onChange={(e) => setEditRequireApproval(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                />
                <span className="text-xs leading-relaxed">
                  <strong className="block text-slate-800">{t('classes.editModal.requireApproval')}</strong>
                  <span className="text-slate-500">{t('classes.editModal.requireApprovalHint')}</span>
                </span>
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowEditModal(false)}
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

      {/* Modal: Xác nhận tạo mã lớp mới */}
      <ConfirmDeleteDialog
        isOpen={confirmRegenerate}
        tone="warning"
        icon={<RefreshCw className="w-5 h-5" />}
        title={t('classes.editModal.regenerateConfirmTitle')}
        question={t('classes.editModal.regenerateConfirmBody')}
        confirmLabel={t('classes.editModal.regenerateConfirmBtn')}
        executingLabel={t('confirmDelete.items.regenerateCodeExecuting')}
        onCancel={() => setConfirmRegenerate(false)}
        onConfirm={handleRegenerateCode}
      />

      {/* Modal: Xác nhận lưu trữ / khôi phục */}
      {confirmArchive && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4">
            <h3 className="font-display text-lg font-bold text-slate-900">
              {classroom.is_archived ? t('classes.archiveModal.restoreTitle') : t('classes.archiveModal.archiveTitle')}
            </h3>
            <p className="text-sm text-slate-600">
              {classroom.is_archived
                ? t('classes.detail.archiveModal.restoreDesc', { name: classroom.name })
                : t('classes.detail.archiveModal.archiveDesc', { name: classroom.name })}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={togglingArchive}
                onClick={() => setConfirmArchive(false)}
                className="px-4 py-2 text-sm font-medium border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={togglingArchive}
                onClick={handleToggleArchive}
                className="px-4 py-2 text-sm font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg disabled:opacity-60"
              >
                {togglingArchive ? t('common.processing') : t('common.confirm')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Xác nhận xóa lớp học */}
      <ConfirmDeleteDialog
        isOpen={confirmDeleteClass}
        maxWidthClass="max-w-lg"
        title={t('classes.deleteModal.title')}
        question={`${t('classes.deleteModal.bodyPrefix')} "${classroom.name}"${t('classes.deleteModal.bodySuffix')}`}
        description={
          <div className="space-y-3">
            <div className="rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50/70 dark:bg-red-950/30 p-3.5 space-y-2 text-xs text-red-900 dark:text-red-200">
              <p className="font-semibold">{t('classes.deleteModal.impactHeading')}</p>
              {loadingDeleteSummary && !deleteSummary ? (
                <p>{t('classes.deleteModal.loadingSummary')}</p>
              ) : (
                <ul className="grid grid-cols-2 gap-1.5 font-mono">
                  <li>{t('classes.deleteModal.impactExams', { count: deleteSummary?.exam_count ?? classroom.exam_count ?? 0 })}</li>
                  <li>{t('classes.deleteModal.impactAssignments', { count: deleteSummary?.assignment_count ?? classroom.assignment_count ?? 0 })}</li>
                  <li>{t('classes.deleteModal.impactSubmissions', { count: deleteSummary?.submission_count ?? 0 })}</li>
                  <li>{t('classes.deleteModal.impactAttempts', { count: deleteSummary?.attempt_count ?? 0 })}</li>
                </ul>
              )}
            </div>

            <div className="rounded-lg border border-amber-200 dark:border-amber-800/80 bg-amber-50/70 dark:bg-amber-950/30 p-3 text-xs text-amber-900 dark:text-amber-200 space-y-0.5">
              <p className="font-semibold">{t('classes.deleteModal.archiveSuggestTitle')}</p>
              <p>{t('classes.deleteModal.archiveSuggestBody')}</p>
            </div>
          </div>
        }
        error={deleteModalError || null}
        confirmLabel={t('classes.deleteModal.confirmBtn')}
        secondaryAction={{
          label: t('classes.deleteModal.archiveInsteadBtn'),
          icon: <Archive className="w-3.5 h-3.5" />,
          onClick: () => {
            setConfirmDeleteClass(false);
            setConfirmArchive(true);
          },
        }}
        onCancel={() => setConfirmDeleteClass(false)}
        onConfirm={handleDeleteClass}
      />

      {/* Modal: Học sinh rời lớp */}
      <ConfirmDeleteDialog
        isOpen={confirmLeaveClass}
        icon={<LogOut className="w-5 h-5" />}
        title={t('classes.student.leaveModal.title')}
        question={t('classes.student.leaveModal.body', { name: classroom.name })}
        description={
          <p className="text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-lg p-3">
            {t('classes.student.leaveModal.preserveNotice')}
          </p>
        }
        confirmLabel={t('classes.student.leaveModal.confirmBtn')}
        onCancel={() => setConfirmLeaveClass(false)}
        onConfirm={handleStudentLeaveClass}
      />

      <ShareResourceModal
        isOpen={showShareModal}
        resourceType="class"
        resourceId={classId}
        resourceLabel={classroom.name}
        inviteCode={classroom.code}
        requireApproval={Boolean(classroom.require_approval)}
        onClose={() => setShowShareModal(false)}
        onChanged={loadDetail}
      />

      <LeaveShareConfirmModal
        isOpen={confirmLeaveShare}
        resourceType="class"
        resourceLabel={classroom.name}
        ownerName={classroom.teacher_name}
        loading={leavingShare}
        onCancel={() => setConfirmLeaveShare(false)}
        onConfirm={async () => {
          setLeavingShare(true);
          setError('');
          try {
            const res = await apiFetch<{ ok: boolean; undo_token: string }>(
              `/api/shares/class/${classId}/leave`,
              { method: 'POST' }
            );
            setConfirmLeaveShare(false);
            if (onLeftSharedClass) {
              onLeftSharedClass({
                resourceType: 'class',
                resourceId: classId,
                resourceLabel: classroom.name,
                undoToken: res.undo_token,
              });
            } else {
              onBack();
            }
          } catch (err) {
            setError(translateError(err, 'classes.detail.errors.leaveFailed'));
            setConfirmLeaveShare(false);
          } finally {
            setLeavingShare(false);
          }
        }}
      />
    </div>
  );
};
