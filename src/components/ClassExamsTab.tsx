import {
  AlertCircle,
  ArrowRight,
  BarChart3,
  CheckCircle2,
  ClipboardList,
  Clock,
  Copy,
  Eye,
  EyeOff,
  Lock,
  MoreVertical,
  Plus,
  Settings,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from '../i18n/index.tsx';
import { apiFetch } from '../lib/api.ts';
import { validateExamDateWindowCode } from '../lib/datetime.ts';
import { isFullscreenSupported, lockProctorKeys, requestFullscreenSafe } from '../lib/fullscreen.ts';
import type { ClassExamItem, ClassExamResultsResponse, ClassMember, Exam, ExamScoreMode, ReviewMode, User } from '../types.ts';
import { ClassUploadAssignWizardModal } from './ClassUploadAssignWizardModal.tsx';
import { ConfirmDeleteDialog } from './ConfirmDeleteDialog.tsx';
import { DateTimePickerGmt7 } from './DateTimePickerGmt7.tsx';

interface ClassExamsTabProps {
  classId: number;
  currentUser: User;
  canManage: boolean;
  defaultSubjectId?: number | null;
  students?: ClassMember[];
  onStartAttempt: (attemptId: number) => void;
  onReviewAttempt: (attemptId: number) => void;
  onChanged: () => void;
}

export const ClassExamsTab: React.FC<ClassExamsTabProps> = ({
  classId,
  currentUser,
  canManage,
  defaultSubjectId = null,
  students = [],
  onStartAttempt,
  onReviewAttempt,
  onChanged,
}) => {
  const { t, formatDateTime, translateError } = useTranslation();
  const [exams, setExams] = useState<ClassExamItem[]>([]);

  const statusBadge: Record<ClassExamItem['status_code'], { label: string; className: string }> = {
    upcoming: { label: t('classes.classExams.statusUpcoming'), className: 'bg-amber-50 text-amber-800 border-amber-200' },
    open: { label: t('classes.classExams.statusOpen'), className: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
    closed: { label: t('classes.classExams.statusClosed'), className: 'bg-slate-100 text-slate-600 border-slate-200' },
  };
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [floatingToast, setFloatingToast] = useState('');

  // Upload & Assign 3-step Wizard (Teacher/Admin)
  const [showUploadWizard, setShowUploadWizard] = useState(false);

  // Assign published exam modal (Teacher/Admin)
  const [showAssignModal, setShowAssignModal] = useState(false);
  const [publishedExams, setPublishedExams] = useState<Exam[]>([]);
  const [loadingPublished, setLoadingPublished] = useState(false);
  const [selectedExamId, setSelectedExamId] = useState<number>(0);
  const [openAtInput, setOpenAtInput] = useState('');
  const [closeAtInput, setCloseAtInput] = useState('');
  const [maxAttemptsInput, setMaxAttemptsInput] = useState('');
  const [assigning, setAssigning] = useState(false);

  // Card action dropdown menu
  const [openMenuExamId, setOpenMenuExamId] = useState<number | null>(null);
  const [duplicatingId, setDuplicatingId] = useState<number | null>(null);

  // Edit Class Exam Settings modal
  const [editingExam, setEditingExam] = useState<ClassExamItem | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDurationMin, setEditDurationMin] = useState(45);
  const [editOpenAt, setEditOpenAt] = useState('');
  const [editCloseAt, setEditCloseAt] = useState('');
  const [editMaxAttempts, setEditMaxAttempts] = useState(1);
  const [editPassScore, setEditPassScore] = useState('');
  const [editExamPassword, setEditExamPassword] = useState('');
  const [editShowPassword, setEditShowPassword] = useState(false);
  const [editHasPassword, setEditHasPassword] = useState(false);
  const [editClearPassword, setEditClearPassword] = useState(false);
  const [editShuffleQuestions, setEditShuffleQuestions] = useState(true);
  const [editShuffleOptions, setEditShuffleOptions] = useState(true);
  const [editShowScore, setEditShowScore] = useState(true);
  const [editReviewMode, setEditReviewMode] = useState<ReviewMode>('after_submit');
  const [editScoreMode, setEditScoreMode] = useState<ExamScoreMode>('highest');
  const [editIsPublished, setEditIsPublished] = useState(true);
  const [editRequireFullscreen, setEditRequireFullscreen] = useState(true);
  const [editBlockCopyContext, setEditBlockCopyContext] = useState(true);
  const [editBlockTabKey, setEditBlockTabKey] = useState(true);
  const [editMaxViolations, setEditMaxViolations] = useState(3);
  const [editViolationAction, setEditViolationAction] = useState<'warn' | 'flag' | 'auto_submit'>('flag');
  const [editTargetMode, setEditTargetMode] = useState<'all' | 'selected'>('all');
  const [editTargetStudentIds, setEditTargetStudentIds] = useState<number[]>([]);
  const [editError, setEditError] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  // Class exam results modal (Teacher/Admin)
  const [resultsData, setResultsData] = useState<ClassExamResultsResponse | null>(null);
  const [loadingResults, setLoadingResults] = useState(false);

  // Unassign confirm modal
  const [confirmUnassign, setConfirmUnassign] = useState<ClassExamItem | null>(null);

  // Student pre-exam confirmation modal
  const [confirmStartExam, setConfirmStartExam] = useState<ClassExamItem | null>(null);
  const [startingExamId, setStartingExamId] = useState<number | null>(null);
  const [startPassword, setStartPassword] = useState('');
  const [showStartPassword, setShowStartPassword] = useState(false);

  const loadExams = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<{ exams: ClassExamItem[] }>(`/api/classes/${classId}/exams`);
      setExams(res.exams);
    } catch (err) {
      setError(translateError(err, 'classes.classExams.errors.loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [classId, translateError]);

  useEffect(() => {
    loadExams();
  }, [loadExams]);

  useEffect(() => {
    if (!floatingToast) return;
    const timer = window.setTimeout(() => setFloatingToast(''), 4200);
    return () => window.clearTimeout(timer);
  }, [floatingToast]);

  useEffect(() => {
    if (openMenuExamId === null) return;
    const closeMenu = () => setOpenMenuExamId(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeMenu();
    };
    window.addEventListener('click', closeMenu);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('click', closeMenu);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [openMenuExamId]);

  const openAssignModal = async () => {
    setShowAssignModal(true);
    setLoadingPublished(true);
    setError('');
    try {
      const res = await apiFetch<{ exams: Exam[] }>('/api/exams');
      const pub = res.exams.filter((e) => Number(e.is_published) === 1);
      setPublishedExams(pub);
      if (pub.length > 0) {
        setSelectedExamId(pub[0].id);
      } else {
        setSelectedExamId(0);
      }
      setOpenAtInput('');
      setCloseAtInput('');
      setMaxAttemptsInput('');
    } catch (err) {
      setError(translateError(err, 'classes.classExams.errors.loadPublishedFailed'));
    } finally {
      setLoadingPublished(false);
    }
  };

  const selectedPublishedDuration =
    publishedExams.find((ex) => ex.id === selectedExamId)?.duration_min ?? 30;
  const assignDateErrorCode = validateExamDateWindowCode(openAtInput, closeAtInput, selectedPublishedDuration);
  const assignDateErrorMsg =
    assignDateErrorCode === 'end_before_start'
      ? t('classes.classExams.uploadWizard.errors.invalidDates')
      : assignDateErrorCode === 'window_shorter_than_duration'
        ? t('examBuilder.validation.windowShorterThanDuration', { min: selectedPublishedDuration })
        : null;

  const editDateErrorCode = validateExamDateWindowCode(editOpenAt, editCloseAt, editDurationMin);
  const editDateErrorMsg =
    editDateErrorCode === 'end_before_start'
      ? t('classes.classExams.uploadWizard.errors.invalidDates')
      : editDateErrorCode === 'window_shorter_than_duration'
        ? t('examBuilder.validation.windowShorterThanDuration', {
            min: Math.max(1, Number(editDurationMin) || 45),
          })
        : null;

  const handleAssignExam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedExamId) return;
    if (assignDateErrorMsg) {
      setError(assignDateErrorMsg);
      return;
    }
    setAssigning(true);
    setError('');
    setNotice('');
    try {
      await apiFetch(`/api/classes/${classId}/exams`, {
        method: 'POST',
        body: JSON.stringify({
          exam_id: selectedExamId,
          open_at: openAtInput || '',
          close_at: closeAtInput || '',
          max_attempts: maxAttemptsInput.trim() ? Number(maxAttemptsInput) : '',
        }),
      });
      setShowAssignModal(false);
      setNotice(t('classes.classExams.notices.assigned'));
      setFloatingToast(t('classes.classExams.toast.assignedSuccess'));
      await loadExams();
      onChanged();
    } catch (err) {
      setError(translateError(err, 'classes.classExams.errors.assignFailed'));
    } finally {
      setAssigning(false);
    }
  };

  const openEditSettingsModal = (exam: ClassExamItem) => {
    setOpenMenuExamId(null);
    setEditError('');
    setEditingExam(exam);
    setEditTitle(exam.title);
    setEditDurationMin(exam.duration_min);
    setEditOpenAt(exam.open_at || '');
    setEditCloseAt(exam.close_at || '');
    setEditMaxAttempts(exam.max_attempts || 1);
    setEditPassScore(
      exam.pass_score !== null && exam.pass_score !== undefined ? String(exam.pass_score) : ''
    );
    setEditExamPassword('');
    setEditShowPassword(false);
    setEditHasPassword(Boolean(exam.has_password));
    setEditClearPassword(false);
    setEditShuffleQuestions((exam.shuffle_questions ?? 1) !== 0);
    setEditShuffleOptions((exam.shuffle_options ?? 1) !== 0);
    setEditShowScore((exam.show_score_after_submit ?? 1) !== 0);
    const rm = exam.review_mode;
    setEditReviewMode(
      rm === 'never' || rm === 'after_submit' || rm === 'after_close'
        ? rm
        : (exam.allow_review ?? 1) !== 0
          ? 'after_submit'
          : 'never'
    );
    const sm = exam.score_mode;
    setEditScoreMode(sm === 'latest' || sm === 'average' ? sm : 'highest');
    setEditIsPublished(Number(exam.is_published) === 1);
    setEditRequireFullscreen((exam.require_fullscreen ?? 1) !== 0);
    setEditBlockCopyContext((exam.block_copy_context ?? 1) !== 0);
    setEditBlockTabKey((exam.block_tab_key ?? 1) !== 0);
    setEditMaxViolations(exam.max_violations ?? 3);
    setEditViolationAction(exam.violation_action || 'flag');
    const targets = exam.target_user_ids || [];
    setEditTargetMode(targets.length > 0 ? 'selected' : 'all');
    setEditTargetStudentIds(targets);
  };

  const handleSaveEditSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingExam) return;
    setEditError('');
    if (editTargetMode === 'selected' && editTargetStudentIds.length === 0) {
      setEditError(t('classes.classExams.uploadWizard.errors.needSelectedStudents'));
      return;
    }
    if (editDateErrorMsg) {
      setEditError(editDateErrorMsg);
      return;
    }
    const cleanPassScore = editPassScore.trim();
    let parsedPassScore: number | null = null;
    if (cleanPassScore !== '') {
      const n = Number(cleanPassScore.replace(',', '.'));
      if (!Number.isFinite(n) || n < 0 || n > 10) {
        setEditError(t('examBuilder.validation.invalidPassScore'));
        return;
      }
      parsedPassScore = Math.round(n * 100) / 100;
    }

    setSavingEdit(true);
    try {
      await apiFetch(`/api/classes/${classId}/exams/${editingExam.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: editTitle.trim(),
          duration_min: Math.max(1, Math.min(300, Number(editDurationMin) || 45)),
          open_at: editOpenAt || '',
          close_at: editCloseAt || '',
          max_attempts: Math.max(1, Math.min(20, Number(editMaxAttempts) || 1)),
          pass_score: parsedPassScore,
          exam_password: editExamPassword.trim() ? editExamPassword : undefined,
          clear_exam_password: editClearPassword,
          shuffle_questions: editShuffleQuestions,
          shuffle_options: editShuffleOptions,
          show_score_after_submit: editShowScore,
          review_mode: editReviewMode,
          score_mode: editScoreMode,
          allow_review: editReviewMode !== 'never',
          is_published: editIsPublished,
          require_fullscreen: editRequireFullscreen,
          block_copy_context: editBlockCopyContext,
          block_tab_key: editBlockTabKey,
          max_violations: Math.max(1, Math.min(50, Number(editMaxViolations) || 3)),
          violation_action: editViolationAction,
          target_mode: editTargetMode,
          target_student_ids: editTargetMode === 'selected' ? editTargetStudentIds : [],
        }),
      });
      setEditingExam(null);
      setNotice(t('classes.classExams.notices.settingsUpdated'));
      await loadExams();
      onChanged();
    } catch (err) {
      setEditError(translateError(err, 'classes.classExams.errors.updateSettingsFailed'));
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDuplicateExam = async (exam: ClassExamItem) => {
    setOpenMenuExamId(null);
    setDuplicatingId(exam.id);
    setError('');
    setNotice('');
    try {
      await apiFetch(`/api/classes/${classId}/exams/${exam.id}/duplicate`, {
        method: 'POST',
      });
      setNotice(t('classes.classExams.notices.duplicated', { title: exam.title }));
      await loadExams();
      onChanged();
    } catch (err) {
      setError(translateError(err, 'classes.classExams.errors.duplicateFailed'));
    } finally {
      setDuplicatingId(null);
    }
  };

  const handleOpenResults = async (examId: number) => {
    setOpenMenuExamId(null);
    setLoadingResults(true);
    setResultsData(null);
    setError('');
    try {
      const res = await apiFetch<ClassExamResultsResponse>(
        `/api/classes/${classId}/exams/${examId}/results`
      );
      setResultsData(res);
    } catch (err) {
      setError(translateError(err, 'classes.classExams.errors.loadResultsFailed'));
    } finally {
      setLoadingResults(false);
    }
  };

  const handleUnassign = async () => {
    if (!confirmUnassign) return;
    setError('');
    setNotice('');
    try {
      await apiFetch(`/api/classes/${classId}/exams/${confirmUnassign.id}`, {
        method: 'DELETE',
      });
      setNotice(t('classes.classExams.notices.unassigned', { title: confirmUnassign.title }));
      setConfirmUnassign(null);
      await loadExams();
      onChanged();
    } catch (err) {
      const msg = translateError(err, 'classes.classExams.errors.unassignFailed');
      setError(msg);
      throw new Error(msg);
    }
  };

  const [startModalError, setStartModalError] = useState('');

  const handleStartExam = async (exam: ClassExamItem) => {
    if (exam.has_password && !startPassword.trim()) {
      setStartModalError(t('errors.EXAM_PASSWORD_REQUIRED'));
      return;
    }
    const requiresFullscreen = (exam.require_fullscreen ?? 1) !== 0;
    const blockTabKey = (exam.block_tab_key ?? 1) !== 0;
    const fsSupported = isFullscreenSupported();
    setStartingExamId(exam.id);
    setStartModalError('');
    setError('');
    try {
      if (requiresFullscreen && fsSupported) {
        const entered = await requestFullscreenSafe();
        if (!entered) {
          setStartModalError(t('classes.classExams.startModal.fullscreenRequiredError'));
          setStartingExamId(null);
          return;
        }
        await lockProctorKeys(blockTabKey);
      }

      const res = await apiFetch<{ attempt_id: number }>(`/api/exams/${exam.id}/start`, {
        method: 'POST',
        body: JSON.stringify({ password: startPassword }),
      });
      setConfirmStartExam(null);
      setStartPassword('');
      setShowStartPassword(false);
      setStartModalError('');
      onStartAttempt(res.attempt_id);
    } catch (err) {
      setStartModalError(translateError(err, 'classes.classExams.errors.startFailed'));
      setStartingExamId(null);
    }
  };

  const handleResumeAttempt = async (attemptId: number, requireFullscreen = true, blockTabKey = true) => {
    if (requireFullscreen && isFullscreenSupported()) {
      const entered = await requestFullscreenSafe();
      if (entered) {
        await lockProctorKeys(blockTabKey);
      }
    }
    onStartAttempt(attemptId);
  };

  const isStudent = currentUser.role === 'student';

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
            {t('classes.classExams.title', { count: exams.length })}
          </h3>
          <p className="text-xs text-slate-500">
            {canManage ? t('classes.classExams.subtitleTeacher') : t('classes.classExams.subtitleStudent')}
          </p>
        </div>

        {canManage && (
          <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
            <button
              type="button"
              onClick={openAssignModal}
              className="px-4 py-2 text-sm font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg flex items-center gap-2 whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>{t('classes.classExams.assignExamBtn')}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowUploadWizard(true)}
              className="px-4 py-2 text-sm font-medium border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-800 rounded-lg flex items-center gap-2 whitespace-nowrap"
            >
              <Upload className="w-4 h-4" />
              <span>{t('classes.classExams.uploadAssignBtn')}</span>
            </button>
          </div>
        )}
      </div>

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-sm text-slate-600">
          {t('classes.classExams.loading')}
        </div>
      ) : exams.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500 space-y-3">
          <ClipboardList className="w-8 h-8 text-slate-400 mx-auto" />
          <p>{t('classes.classExams.empty')}</p>
          {canManage && (
            <button
              type="button"
              onClick={() => setShowUploadWizard(true)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 hover:underline"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{t('classes.classExams.assignModal.uploadShortcut')}</span>
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {exams.map((exam) => {
            const badge = statusBadge[exam.status_code] || statusBadge.open;
            const nowMs = Date.now();
            const myList = exam.my_attempts || [];
            const activeAttempt = myList.find(
              (a) => a.status === 'in_progress' && Date.parse(a.deadline_at) > nowMs
            );
            const completedCount = myList.length;
            const remainingAttempts = Math.max(0, exam.max_attempts - completedCount);
            const latestDone = myList.find((a) => a.status !== 'in_progress');
            const canStartNew = exam.status_code === 'open' && remainingAttempts > 0;
            const targetedCount = exam.target_user_ids?.length || 0;
            const isDraft = Number(exam.is_published) === 0;

            return (
              <div
                key={exam.id}
                className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="text-xs text-slate-500">
                      <span>{exam.subject_name}</span>
                      <span aria-hidden="true" className="mx-1.5">·</span>
                      <span className="font-mono tabular-nums">
                        {t('common.units.questions', { count: exam.question_count })}
                      </span>
                      <span aria-hidden="true" className="mx-1.5">·</span>
                      <span className="font-mono tabular-nums">
                        {t('common.units.minutes', { count: exam.duration_min })}
                      </span>
                      {canManage && targetedCount > 0 && (
                        <>
                          <span aria-hidden="true" className="mx-1.5">·</span>
                          <span className="font-medium text-blue-700">
                            {t('classes.classExams.targetedCountTag', { count: targetedCount })}
                          </span>
                        </>
                      )}
                    </div>
                    <span
                      className={`px-2 py-0.5 text-[11px] font-medium border rounded-md shrink-0 ${
                        isDraft
                          ? 'bg-slate-100 text-slate-700 border-slate-300'
                          : badge.className
                      }`}
                    >
                      {isDraft ? t('classes.classExams.draftBadge') : badge.label}
                    </span>
                  </div>

                  <h4 className="font-display text-base font-bold text-slate-900">{exam.title}</h4>
                  {exam.description && (
                    <p className="text-xs text-slate-600 line-clamp-2">{exam.description}</p>
                  )}

                  <div className="text-xs text-slate-500 space-y-1 pt-1">
                    <p>
                      {t('classes.classExams.openLabel')}{' '}
                      <span className="font-mono">
                        {exam.open_at ? formatDateTime(exam.open_at) : t('classes.classExams.openImmediately')}
                      </span>
                      {' · '}
                      {t('classes.classExams.closeLabel')}{' '}
                      <span className="font-mono">
                        {exam.close_at ? formatDateTime(exam.close_at) : t('common.unrestricted')}
                      </span>
                    </p>
                    <p className="font-mono tabular-nums">
                      {t('classes.classExams.maxAttemptsLabel')}{' '}
                      <strong className="text-slate-800">{exam.max_attempts}</strong>
                      {' · '}
                      {t('classes.classExams.submittedLabel')}{' '}
                      <strong className="text-slate-800">
                        {exam.submitted_student_count}/{exam.total_students}
                      </strong>{' '}
                      {t('classes.classExams.submittedSuffix')}
                    </p>
                    <p>
                      {t('exams.scoreMode.shortLabel')}{' '}
                      <strong className="text-slate-700">
                        {t(`exams.scoreMode.${exam.score_mode === 'latest' || exam.score_mode === 'average' ? exam.score_mode : 'highest'}`)}
                      </strong>
                    </p>
                  </div>
                </div>

                <div className="pt-3.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                  {canManage ? (
                    <>
                      <button
                        type="button"
                        onClick={() => handleOpenResults(exam.id)}
                        className="px-3 py-1.5 text-xs sm:text-sm font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg flex items-center gap-1.5"
                      >
                        <BarChart3 className="w-4 h-4" />
                        <span>{t('classes.classExams.viewResults')}</span>
                      </button>

                      <div className="relative flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditSettingsModal(exam)}
                          className="px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-lg inline-flex items-center gap-1.5"
                        >
                          <Settings className="w-3.5 h-3.5" />
                          <span>{t('classes.classExams.menu.editSettings')}</span>
                        </button>

                        <button
                          type="button"
                          aria-label={t('classes.classExams.menu.moreActions')}
                          aria-expanded={openMenuExamId === exam.id}
                          onClick={(e) => {
                            e.stopPropagation();
                            setOpenMenuExamId((prev) => (prev === exam.id ? null : exam.id));
                          }}
                          className="p-1.5 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-lg border border-slate-200"
                        >
                          <MoreVertical className="w-4 h-4" />
                        </button>

                        {openMenuExamId === exam.id && (
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className="absolute right-0 bottom-10 z-30 w-52 bg-white border border-slate-200 rounded-xl shadow-lg py-1.5 text-xs"
                          >
                            <button
                              type="button"
                              onClick={() => openEditSettingsModal(exam)}
                              className="w-full px-3.5 py-2 text-left text-slate-700 hover:bg-slate-50 flex items-center gap-2"
                            >
                              <Settings className="w-3.5 h-3.5 text-slate-500" />
                              <span>{t('classes.classExams.menu.editSettings')}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenResults(exam.id)}
                              className="w-full px-3.5 py-2 text-left text-slate-700 hover:bg-slate-50 flex items-center gap-2"
                            >
                              <BarChart3 className="w-3.5 h-3.5 text-blue-600" />
                              <span>{t('classes.classExams.menu.viewResults')}</span>
                            </button>
                            <button
                              type="button"
                              disabled={duplicatingId === exam.id}
                              onClick={() => handleDuplicateExam(exam)}
                              className="w-full px-3.5 py-2 text-left text-slate-700 hover:bg-slate-50 flex items-center gap-2 disabled:opacity-50"
                            >
                              <Copy className="w-3.5 h-3.5 text-slate-500" />
                              <span>
                                {duplicatingId === exam.id
                                  ? t('classes.classExams.menu.duplicating')
                                  : t('classes.classExams.menu.duplicate')}
                              </span>
                            </button>
                            <div className="my-1 border-t border-slate-100" />
                            <button
                              type="button"
                              onClick={() => {
                                setOpenMenuExamId(null);
                                setConfirmUnassign(exam);
                              }}
                              className="w-full px-3.5 py-2 text-left text-red-700 hover:bg-red-50 flex items-center gap-2"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>{t('classes.classExams.menu.unassign')}</span>
                            </button>
                          </div>
                        )}
                      </div>
                    </>
                  ) : isStudent ? (
                    <>
                      {latestDone ? (
                        <button
                          type="button"
                          onClick={() => onReviewAttempt(latestDone.id)}
                          className="text-xs font-medium text-blue-700 hover:underline flex items-center gap-1.5"
                        >
                          <Eye className="w-4 h-4" />
                          <span>
                            {latestDone.score_hidden
                              ? t('classes.classExams.viewSubmitted')
                              : t('classes.classExams.viewResultScore', {
                                  score: latestDone.score ?? 0,
                                  max: latestDone.max_score,
                                })}
                          </span>
                        </button>
                      ) : (
                        <span className="text-xs text-slate-500">
                          {t('classes.classExams.remainingAttempts', {
                            remaining: remainingAttempts,
                            max: exam.max_attempts,
                          })}
                        </span>
                      )}

                      {activeAttempt ? (
                        <button
                          type="button"
                          onClick={() =>
                            handleResumeAttempt(
                              activeAttempt.id,
                              (exam.require_fullscreen ?? 1) !== 0,
                              (exam.block_tab_key ?? 1) !== 0
                            )
                          }
                          className="px-3.5 py-2 text-xs sm:text-sm font-medium bg-amber-600 hover:bg-amber-700 text-white rounded-lg flex items-center gap-1.5"
                        >
                          <Clock className="w-4 h-4" />
                          <span>{t('classes.classExams.resumeAttempt')}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={!canStartNew || startingExamId === exam.id}
                          onClick={() => {
                            setStartModalError('');
                            setStartPassword('');
                            setShowStartPassword(false);
                            setConfirmStartExam(exam);
                          }}
                          className="px-3.5 py-2 text-xs sm:text-sm font-medium bg-blue-700 hover:bg-blue-800 disabled:bg-slate-200 disabled:text-slate-500 text-white rounded-lg flex items-center gap-1.5"
                        >
                          <span>
                            {completedCount > 0 ? t('classes.classExams.retakeBtn') : t('classes.classExams.startAttempt')}
                          </span>
                          <ArrowRight className="w-4 h-4" />
                        </button>
                      )}
                    </>
                  ) : (
                    <span className="text-xs text-slate-500">{t('classes.classExams.viewOnlyMode')}</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal: Giao đề thi cho lớp */}
      {showAssignModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6 my-8 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold text-slate-900">
                {t('classes.classExams.assignModal.title')}
              </h3>
              <button
                type="button"
                onClick={() => setShowAssignModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {loadingPublished ? (
              <p className="text-sm text-slate-600 py-4">{t('classes.classExams.assignModal.loadingPublished')}</p>
            ) : publishedExams.length === 0 ? (
              <div className="space-y-4">
                <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-sm text-amber-900">
                  {t('classes.classExams.assignModal.noPublishedPrefix')}{' '}
                  <strong>{t('classes.classExams.assignModal.noPublishedStrong')}</strong>
                  {t('classes.classExams.assignModal.noPublishedSuffix')}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setShowAssignModal(false);
                    setShowUploadWizard(true);
                  }}
                  className="w-full px-4 py-2.5 text-sm font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg flex items-center justify-center gap-2"
                >
                  <Upload className="w-4 h-4" />
                  <span>{t('classes.classExams.assignModal.uploadShortcut')}</span>
                </button>
              </div>
            ) : (
              <form onSubmit={handleAssignExam} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {t('classes.classExams.assignModal.selectExamLabel')}
                  </label>
                  <select
                    required
                    value={selectedExamId}
                    onChange={(e) => setSelectedExamId(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {publishedExams.map((ex) => (
                      <option key={ex.id} value={ex.id}>
                        {t('classes.classExams.assignModal.examOptionMeta', {
                          title: ex.title,
                          subject: ex.subject_name,
                          questions: ex.question_count || 0,
                          minutes: ex.duration_min,
                        })}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <DateTimePickerGmt7
                    id="assign-open-at"
                    label={t('classes.classExams.assignModal.openAt')}
                    value={openAtInput}
                    onChange={setOpenAtInput}
                  />
                  <DateTimePickerGmt7
                    id="assign-close-at"
                    label={t('classes.classExams.assignModal.closeAt')}
                    value={closeAtInput}
                    onChange={setCloseAtInput}
                    error={assignDateErrorMsg}
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {t('classes.classExams.assignModal.maxAttemptsOverride')}
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={maxAttemptsInput}
                    onChange={(e) => setMaxAttemptsInput(e.target.value)}
                    placeholder={t('classes.classExams.assignModal.maxAttemptsPlaceholder')}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>

                <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setShowAssignModal(false);
                      setShowUploadWizard(true);
                    }}
                    className="text-xs font-medium text-blue-700 hover:underline inline-flex items-center gap-1.5"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>{t('classes.classExams.assignModal.uploadShortcut')}</span>
                  </button>

                  <div className="flex items-center gap-2 ml-auto">
                    <button
                      type="button"
                      onClick={() => setShowAssignModal(false)}
                      className="px-4 py-2 text-sm font-medium border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50"
                    >
                      {t('common.cancel')}
                    </button>
                    <button
                      type="submit"
                      disabled={assigning}
                      className="px-4 py-2 text-sm font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg disabled:opacity-60"
                    >
                      {assigning ? t('classes.classExams.assignModal.assigning') : t('classes.classExams.assignModal.submit')}
                    </button>
                  </div>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Modal: Sửa cài đặt bài thi trong lớp */}
      {editingExam && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full p-6 my-8 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-lg font-bold text-slate-900">
                  {t('classes.classExams.editModal.title', { title: editingExam.title })}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">{t('classes.classExams.editModal.subtitle')}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditingExam(null)}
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

            <form onSubmit={handleSaveEditSettings} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {t('classes.classExams.editModal.examTitleLabel')}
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
                    {t('classes.classExams.editModal.durationLabel')}
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={300}
                    value={editDurationMin}
                    onChange={(e) => setEditDurationMin(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <DateTimePickerGmt7
                  id="class-edit-open-at"
                  label={t('classes.classExams.editModal.openAt')}
                  value={editOpenAt}
                  onChange={setEditOpenAt}
                />
                <DateTimePickerGmt7
                  id="class-edit-close-at"
                  label={t('classes.classExams.editModal.closeAt')}
                  value={editCloseAt}
                  onChange={setEditCloseAt}
                  error={editDateErrorMsg}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {t('classes.classExams.editModal.maxAttempts')}
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={editMaxAttempts}
                    onChange={(e) => setEditMaxAttempts(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {t('examBuilder.passScoreLabel')}
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={10}
                    step={0.25}
                    value={editPassScore}
                    onChange={(e) => setEditPassScore(e.target.value)}
                    placeholder={t('examBuilder.passScorePlaceholder')}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-medium text-slate-700 flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5 text-slate-500" />
                      <span>{t('examBuilder.examPasswordLabel')}</span>
                    </label>
                    {editHasPassword && (
                      <span className="text-[11px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded">
                        {t('examBuilder.passwordConfiguredBadge')}
                      </span>
                    )}
                  </div>
                  <div className="relative">
                    <input
                      type={editShowPassword ? 'text' : 'password'}
                      disabled={editClearPassword}
                      value={editExamPassword}
                      onChange={(e) => setEditExamPassword(e.target.value)}
                      placeholder={
                        editHasPassword
                          ? t('examBuilder.examPasswordKeepPlaceholder')
                          : t('examBuilder.examPasswordPlaceholder')
                      }
                      autoComplete="new-password"
                      className="w-full pl-3.5 pr-10 py-2 text-sm border border-slate-300 rounded-lg disabled:bg-slate-100"
                    />
                    <button
                      type="button"
                      disabled={editClearPassword}
                      onClick={() => setEditShowPassword((v) => !v)}
                      aria-label={editShowPassword ? t('examBuilder.hidePassword') : t('examBuilder.showPassword')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700"
                    >
                      {editShowPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  {editHasPassword && (
                    <label className="mt-1.5 inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editClearPassword}
                        onChange={(e) => {
                          setEditClearPassword(e.target.checked);
                          if (e.target.checked) setEditExamPassword('');
                        }}
                        className="h-3.5 w-3.5 rounded border-slate-300 text-red-600"
                      />
                      <span>{t('examBuilder.clearPasswordLabel')}</span>
                    </label>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {t('examBuilder.reviewModeLabel')}
                  </label>
                  <select
                    value={editReviewMode}
                    onChange={(e) => setEditReviewMode(e.target.value as ReviewMode)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="never">{t('examBuilder.reviewModes.never')}</option>
                    <option value="after_submit">{t('examBuilder.reviewModes.after_submit')}</option>
                    <option value="after_close">{t('examBuilder.reviewModes.after_close')}</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {t('examBuilder.scoreModeLabel')}
                  </label>
                  <select
                    value={editScoreMode}
                    onChange={(e) => setEditScoreMode(e.target.value as ExamScoreMode)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="highest">{t('examBuilder.scoreModes.highest')}</option>
                    <option value="latest">{t('examBuilder.scoreModes.latest')}</option>
                    <option value="average">{t('examBuilder.scoreModes.average')}</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <label className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 bg-slate-50/70 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editShuffleQuestions}
                    onChange={(e) => setEditShuffleQuestions(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-blue-700"
                  />
                  <span>{t('classes.classExams.editModal.shuffleQuestions')}</span>
                </label>
                <label className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 bg-slate-50/70 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editShuffleOptions}
                    onChange={(e) => setEditShuffleOptions(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-blue-700"
                  />
                  <span>{t('classes.classExams.editModal.shuffleOptions')}</span>
                </label>
                <label className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 bg-slate-50/70 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editShowScore}
                    onChange={(e) => setEditShowScore(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-blue-700"
                  />
                  <span>{t('classes.classExams.editModal.showScore')}</span>
                </label>
              </div>

              <label className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 bg-blue-50/40 text-xs font-medium text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editIsPublished}
                  onChange={(e) => setEditIsPublished(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-blue-700"
                />
                <span>{t('classes.classExams.editModal.isPublished')}</span>
              </label>

              {/* Proctoring */}
              <div className="p-3.5 rounded-xl border border-slate-200 space-y-2.5">
                <p className="text-xs font-bold text-slate-900">{t('classes.classExams.editModal.proctoringHeading')}</p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editRequireFullscreen}
                      onChange={(e) => setEditRequireFullscreen(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-blue-700"
                    />
                    <span>{t('classes.classExams.editModal.requireFullscreen')}</span>
                  </label>
                  <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editBlockCopyContext}
                      onChange={(e) => setEditBlockCopyContext(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-blue-700"
                    />
                    <span>{t('classes.classExams.editModal.blockCopyContext')}</span>
                  </label>
                  <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editBlockTabKey}
                      onChange={(e) => setEditBlockTabKey(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-blue-700"
                    />
                    <span>{t('classes.classExams.editModal.blockTabKey')}</span>
                  </label>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {t('classes.classExams.editModal.maxViolations')}
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={50}
                      value={editMaxViolations}
                      onChange={(e) => setEditMaxViolations(Number(e.target.value))}
                      className="w-full px-3 py-1.5 text-xs sm:text-sm font-mono border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {t('classes.classExams.editModal.violationAction')}
                    </label>
                    <select
                      value={editViolationAction}
                      onChange={(e) => setEditViolationAction(e.target.value as 'warn' | 'flag' | 'auto_submit')}
                      className="w-full px-3 py-1.5 text-xs sm:text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="warn">{t('examBuilder.proctoring.actions.warn')}</option>
                      <option value="flag">{t('examBuilder.proctoring.actions.flag')}</option>
                      <option value="auto_submit">{t('examBuilder.proctoring.actions.auto_submit')}</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Target audience */}
              <div className="p-3.5 rounded-xl border border-slate-200 space-y-2.5">
                <p className="text-xs font-bold text-slate-900">{t('classes.classExams.editModal.targetLabel')}</p>
                <div className="flex flex-wrap gap-3 text-xs">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="edit_target_mode"
                      checked={editTargetMode === 'all'}
                      onChange={() => setEditTargetMode('all')}
                      className="h-4 w-4 accent-blue-700"
                    />
                    <span>{t('classes.classExams.editModal.targetAll', { count: students.length })}</span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="edit_target_mode"
                      checked={editTargetMode === 'selected'}
                      onChange={() => setEditTargetMode('selected')}
                      className="h-4 w-4 accent-blue-700"
                    />
                    <span>{t('classes.classExams.editModal.targetSelected')}</span>
                  </label>
                </div>

                {editTargetMode === 'selected' && (
                  students.length === 0 ? (
                    <p className="text-xs text-slate-500">{t('classes.classExams.editModal.noStudentsInClass')}</p>
                  ) : (
                    <div className="space-y-2">
                      <p className="text-[11px] font-mono text-slate-500">
                        {t('classes.classExams.editModal.selectedCount', { count: editTargetStudentIds.length })}
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-36 overflow-y-auto">
                        {students.map((st) => {
                          const checked = editTargetStudentIds.includes(st.id);
                          return (
                            <label
                              key={st.id}
                              className={`px-2.5 py-1.5 rounded-lg border flex items-center gap-2 cursor-pointer text-xs ${
                                checked
                                  ? 'bg-blue-50 border-blue-300 text-blue-950 font-medium'
                                  : 'bg-white border-slate-200 text-slate-700'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) =>
                                  setEditTargetStudentIds((prev) =>
                                    e.target.checked
                                      ? Array.from(new Set([...prev, st.id]))
                                      : prev.filter((id) => id !== st.id)
                                  )
                                }
                                className="h-3.5 w-3.5 rounded border-slate-300 text-blue-700"
                              />
                              <span className="truncate flex-1">{st.full_name}</span>
                              <span className="font-mono text-[11px] text-slate-500">@{st.username}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={savingEdit}
                  onClick={() => setEditingExam(null)}
                  className="px-4 py-2 text-sm font-medium border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="px-4 py-2 text-sm font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg disabled:opacity-60"
                >
                  {savingEdit ? t('classes.classExams.editModal.saving') : t('classes.classExams.editModal.saveBtn')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Kết quả bài thi theo lớp */}
      {(loadingResults || resultsData) && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-xl max-w-4xl w-full p-6 my-8 space-y-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="font-display text-lg font-bold text-slate-900">
                  {t('classes.classExams.resultsModal.title', { title: resultsData?.exam.title || '...' })}
                </h3>
                {resultsData && (
                  <p className="text-xs text-slate-500 mt-0.5">{resultsData.exam.subject_name}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setResultsData(null);
                  setLoadingResults(false);
                }}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {loadingResults ? (
              <p className="text-sm text-slate-600 py-8 text-center">
                {t('classes.classExams.resultsModal.loading')}
              </p>
            ) : resultsData ? (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                    <span className="text-xs text-slate-500 block">
                      {t('classes.classExams.resultsModal.submittedRatio')}
                    </span>
                    <span className="font-mono text-lg font-bold text-slate-900 tabular-nums">
                      {resultsData.summary.submitted_students}/{resultsData.summary.total_students}
                    </span>
                  </div>
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                    <span className="text-xs text-slate-500 block">
                      {t('classes.classExams.resultsModal.avgScore')}
                    </span>
                    <span className="font-mono text-lg font-bold text-blue-700 tabular-nums">
                      {resultsData.summary.avg_score_10}
                    </span>
                  </div>
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                    <span className="text-xs text-slate-500 block">
                      {t('classes.classExams.resultsModal.highest')}
                    </span>
                    <span className="font-mono text-lg font-bold text-emerald-700 tabular-nums">
                      {resultsData.summary.max_score_10}
                    </span>
                  </div>
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                    <span className="text-xs text-slate-500 block">
                      {t('classes.classExams.resultsModal.lowest')}
                    </span>
                    <span className="font-mono text-lg font-bold text-amber-700 tabular-nums">
                      {resultsData.summary.min_score_10}
                    </span>
                  </div>
                </div>

                <div className="border border-slate-200 rounded-xl overflow-x-auto max-h-[55vh] overflow-y-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                        <th className="py-2.5 px-4">{t('classes.classExams.resultsModal.columns.fullName')}</th>
                        <th className="py-2.5 px-4">{t('classes.classExams.resultsModal.columns.username')}</th>
                        <th className="py-2.5 px-4 text-center">{t('classes.classExams.resultsModal.columns.attempts')}</th>
                        <th className="py-2.5 px-4 text-right">{t('classes.classExams.resultsModal.columns.bestRaw')}</th>
                        <th className="py-2.5 px-4 text-right">{t('classes.classExams.resultsModal.columns.scale10')}</th>
                        <th className="py-2.5 px-4">{t('classes.classExams.resultsModal.columns.status')}</th>
                        <th className="py-2.5 px-4 text-right">{t('classes.classExams.resultsModal.columns.detail')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 text-sm">
                      {resultsData.rows.map((r) => (
                        <tr key={r.user_id} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-4 font-medium text-slate-900">{r.full_name}</td>
                          <td className="py-2.5 px-4 font-mono text-xs text-slate-600">{r.username}</td>
                          <td className="py-2.5 px-4 text-center font-mono text-xs tabular-nums">
                            {r.attempt_count}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono text-xs tabular-nums">
                            {r.best_score_raw !== null ? `${r.best_score_raw}/${r.max_score}` : t('common.notAvailableDash')}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono font-semibold tabular-nums">
                            {r.best_score_10 !== null ? r.best_score_10 : t('common.notAvailableDash')}
                          </td>
                          <td className="py-2.5 px-4 text-xs">
                            {r.latest_status === 'submitted'
                              ? t('classes.classExams.resultsModal.statusSubmitted')
                              : r.latest_status === 'expired'
                                ? t('classes.classExams.resultsModal.statusExpired')
                                : r.latest_status === 'in_progress'
                                  ? t('classes.classExams.resultsModal.statusInProgress')
                                  : t('classes.classExams.resultsModal.statusNotTaken')}
                          </td>
                          <td className="py-2.5 px-4 text-right">
                            {r.latest_attempt_id && r.latest_status !== 'in_progress' ? (
                              <button
                                type="button"
                                onClick={() => {
                                  const id = r.latest_attempt_id!;
                                  setResultsData(null);
                                  onReviewAttempt(id);
                                }}
                                className="text-xs font-medium text-blue-700 hover:underline"
                              >
                                {t('classes.classExams.resultsModal.viewAttempt')}
                              </button>
                            ) : (
                              <span className="text-xs text-slate-400">{t('common.notAvailableDash')}</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            ) : null}
          </div>
        </div>
      )}

      {/* Modal: Xác nhận gỡ đề khỏi lớp */}
      <ConfirmDeleteDialog
        isOpen={Boolean(confirmUnassign)}
        title={t('classes.classExams.unassignModal.title')}
        question={
          confirmUnassign
            ? `${t('classes.classExams.unassignModal.bodyPrefix')} "${confirmUnassign.title}" ${t('classes.classExams.unassignModal.bodySuffix')}`
            : undefined
        }
        confirmLabel={t('classes.classExams.unassignModal.confirmBtn')}
        executingLabel={t('classes.classExams.unassignModal.removing')}
        onCancel={() => setConfirmUnassign(null)}
        onConfirm={handleUnassign}
      />

      {/* Modal: Học sinh xác nhận vào thi */}
      {confirmStartExam && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6 my-6 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-display text-lg font-bold text-slate-900">
                    {t('classes.classExams.startModal.title')}
                  </h3>
                  <p className="text-xs text-slate-500">{confirmStartExam.subject_name}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setConfirmStartExam(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2">
              <p className="font-display font-bold text-slate-900">{confirmStartExam.title}</p>
              <div className="grid grid-cols-3 gap-3 pt-2 border-t border-slate-200 text-xs">
                <div>
                  <span className="text-slate-500 block">{t('classes.classExams.startModal.questionsCount')}</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {t('common.units.questions', { count: confirmStartExam.question_count })}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">{t('classes.classExams.startModal.duration')}</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {t('common.units.minutes', { count: confirmStartExam.duration_min })}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">
                    {t('classes.classExams.startModal.attemptsRemaining')}
                  </span>
                  <span className="font-mono font-semibold text-slate-900">
                    {Math.max(0, confirmStartExam.max_attempts - (confirmStartExam.my_attempts?.length || 0))}/
                    {confirmStartExam.max_attempts}
                  </span>
                </div>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1">
              <p className="font-semibold flex items-center gap-1.5">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{t('classes.classExams.startModal.notesHeading')}</span>
              </p>
              <p>{t('classes.classExams.startModal.note1')}</p>
              <p>{t('classes.classExams.startModal.note2')}</p>
              {(confirmStartExam.require_fullscreen ?? 1) !== 0 && (
                <p>
                  {isFullscreenSupported()
                    ? t('classes.classExams.startModal.fullscreenNotice')
                    : t('classes.classExams.startModal.mobileNotice')}
                </p>
              )}
            </div>

            {confirmStartExam.has_password && (
              <div>
                <label htmlFor="class-start-exam-password" className="text-xs font-medium text-slate-700 mb-1.5 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-amber-600" />
                  <span>{t('studentPortal.startModal.passwordLabel')}</span>
                </label>
                <div className="relative">
                  <input
                    id="class-start-exam-password"
                    type={showStartPassword ? 'text' : 'password'}
                    value={startPassword}
                    onChange={(e) => setStartPassword(e.target.value)}
                    placeholder={t('studentPortal.startModal.passwordPlaceholder')}
                    className="w-full pl-3.5 pr-10 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                  <button
                    type="button"
                    onClick={() => setShowStartPassword((v) => !v)}
                    aria-label={showStartPassword ? t('examBuilder.hidePassword') : t('examBuilder.showPassword')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700"
                  >
                    {showStartPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            )}

            {startModalError && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                {startModalError}
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={startingExamId === confirmStartExam.id}
                onClick={() => {
                  setStartModalError('');
                  setConfirmStartExam(null);
                }}
                className="px-4 py-2 text-sm font-medium border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50"
              >
                {t('classes.classExams.startModal.backBtn')}
              </button>
              <button
                type="button"
                disabled={startingExamId === confirmStartExam.id}
                onClick={() => handleStartExam(confirmStartExam)}
                className="px-4 py-2 text-sm font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg flex items-center gap-2 disabled:opacity-60"
              >
                <span>
                  {startingExamId === confirmStartExam.id
                    ? t('classes.classExams.startModal.entering')
                    : t('classes.classExams.startModal.confirmBtn')}
                </span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 3-step Wizard: Tải đề & giao ngay */}
      <ClassUploadAssignWizardModal
        isOpen={showUploadWizard}
        classId={classId}
        defaultSubjectId={defaultSubjectId}
        students={students}
        onClose={() => setShowUploadWizard(false)}
        onAssigned={async () => {
          setNotice(t('classes.classExams.notices.assigned'));
          setFloatingToast(t('classes.classExams.toast.assignedSuccess'));
          await loadExams();
          onChanged();
        }}
      />

      {/* Floating Toast */}
      {floatingToast && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-50 px-4 py-3 rounded-xl bg-slate-900 text-white text-sm font-medium shadow-lg flex items-center gap-3 border border-slate-700"
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{floatingToast}</span>
          <button
            type="button"
            onClick={() => setFloatingToast('')}
            aria-label={t('classes.classExams.toast.closeAria')}
            className="text-slate-400 hover:text-white p-0.5"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
};
