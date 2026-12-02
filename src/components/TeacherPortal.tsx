import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  ArrowRight,
  BarChart3,
  Check,
  Clock,
  Copy,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  Flag,
  History,
  LogOut,
  MessageSquareWarning,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Share2,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from '../i18n/index.tsx';
import { apiFetch, downloadWithAuth } from '../lib/api.ts';
import { isFullscreenSupported, lockProctorKeys, requestFullscreenSafe } from '../lib/fullscreen.ts';
import type {
  AdminAttemptsResponse,
  ClassDeleteSummary,
  ClassRoom,
  Exam,
  ExamAttemptResultRow,
  ExamResultsResponse,
  LeaveShareNotificationPayload,
  QuestionIssueReportItem,
  QuestionIssueStatus,
  RegradeRequestItem,
  RegradeRequestStatus,
  ResourcePermission,
  ResourceType,
  Subject,
  User,
} from '../types.ts';
import { ConfirmDeleteDialog } from './ConfirmDeleteDialog.tsx';
import { ExamBuilderModal } from './ExamBuilderModal.tsx';
import { ExamDetailModal } from './ExamDetailModal.tsx';
import { ExamUploadWordExcelModal } from './ExamUploadWordExcelModal.tsx';
import { LeaveShareConfirmModal } from './LeaveShareConfirmModal.tsx';
import { MathText } from './MathText.tsx';
import { ShareResourceModal } from './ShareResourceModal.tsx';

interface TeacherPortalProps {
  activeTab: 'exams' | 'results' | 'classes';
  currentUser: User;
  shareRefreshKey?: number;
  initialEditExamId?: number | null;
  initialResultsExamId?: number | null;
  onConsumeScheduleAction?: () => void;
  onShareLeft?: (payload: LeaveShareNotificationPayload) => void;
  onStartAttempt: (attemptId: number) => void;
  onReviewAttempt: (attemptId: number) => void;
  onOpenClass: (classroom: ClassRoom) => void;
}

export const TeacherPortal: React.FC<TeacherPortalProps> = ({
  activeTab,
  currentUser,
  shareRefreshKey = 0,
  initialEditExamId = null,
  initialResultsExamId = null,
  onConsumeScheduleAction,
  onShareLeft,
  onStartAttempt,
  onReviewAttempt,
  onOpenClass,
}) => {
  const { t, formatDateTime, translateError } = useTranslation();
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [exams, setExams] = useState<Exam[]>([]);
  const [classes, setClasses] = useState<ClassRoom[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [shareTarget, setShareTarget] = useState<{
    type: ResourceType;
    id: number;
    label: string;
    inviteCode?: string;
    requireApproval?: boolean;
  } | null>(null);
  const [leaveTarget, setLeaveTarget] = useState<{
    type: ResourceType;
    id: number;
    label: string;
    ownerName?: string;
  } | null>(null);
  const [leavingShare, setLeavingShare] = useState(false);

  const isOwnerOrAdmin = useCallback(
    (item: { is_owner?: boolean }) =>
      currentUser.role === 'admin' || (currentUser.role === 'teacher' && Boolean(item.is_owner)),
    [currentUser.role]
  );

  const canEditItem = useCallback(
    (item: { is_owner?: boolean; permission?: ResourcePermission }) =>
      currentUser.role === 'admin' || Boolean(item.is_owner) || item.permission === 'edit',
    [currentUser.role]
  );

  // Exam Upload / Builder / Detail Modals & Exams table filters
  const [showUploadExamModal, setShowUploadExamModal] = useState(false);
  const [showExamBuilder, setShowExamBuilder] = useState(false);
  const [editingExamId, setEditingExamId] = useState<number | null>(null);
  const [viewingExamId, setViewingExamId] = useState<number | null>(null);
  const [examSearch, setExamSearch] = useState('');
  const [examFilterStatus, setExamFilterStatus] = useState<'all' | 'published' | 'draft'>('all');
  const [examFilterSubject, setExamFilterSubject] = useState('');

  // Delete / Bulk delete / Unpublish state (exams)
  const [selectedExamIds, setSelectedExamIds] = useState<number[]>([]);
  const [confirmDeleteExamTarget, setConfirmDeleteExamTarget] = useState<Exam | null>(null);
  const [confirmUnpublishExam, setConfirmUnpublishExam] = useState<Exam | null>(null);
  const [confirmBulkExams, setConfirmBulkExams] = useState(false);

  // Results & Analytics state
  const [selectedExamId, setSelectedExamId] = useState<number | null>(null);
  const [resultClassFilter, setResultClassFilter] = useState('');
  const [resultsData, setResultsData] = useState<ExamResultsResponse | null>(null);
  const [resultsLoading, setResultsLoading] = useState(false);
  const [exportingXlsx, setExportingXlsx] = useState(false);
  const [violationModalAttempt, setViolationModalAttempt] = useState<ExamAttemptResultRow | null>(null);
  const [feedbackTab, setFeedbackTab] = useState<'regrade' | 'reports'>('regrade');
  const [feedbackStatusDrafts, setFeedbackStatusDrafts] = useState<Record<string, string>>({});
  const [feedbackNoteDrafts, setFeedbackNoteDrafts] = useState<Record<string, string>>({});
  const [savingFeedbackKey, setSavingFeedbackKey] = useState<string | null>(null);
  const [feedbackError, setFeedbackError] = useState('');
  const [feedbackNotice, setFeedbackNotice] = useState('');

  // Admin-only Result Adjustment ("Điều chỉnh kết quả") state
  const isAdmin = currentUser.role === 'admin';
  const adminPanelRef = useRef<HTMLDivElement | null>(null);
  const [adminScope, setAdminScope] = useState<'current' | 'all'>('current');
  const [adminSearch, setAdminSearch] = useState('');
  const [adminAttemptsData, setAdminAttemptsData] = useState<AdminAttemptsResponse | null>(null);
  const [adminAttemptsLoading, setAdminAttemptsLoading] = useState(false);
  const [selectedAdminAttemptId, setSelectedAdminAttemptId] = useState<number | null>(null);
  const [adminAdjustReason, setAdminAdjustReason] = useState('');
  const [adminNewScoreInput, setAdminNewScoreInput] = useState('');
  const [adminAdjustError, setAdminAdjustError] = useState('');
  const [adminAdjustNotice, setAdminAdjustNotice] = useState('');
  const [adminAdjustBusy, setAdminAdjustBusy] = useState(false);
  const [confirmDeleteAdminAttempt, setConfirmDeleteAdminAttempt] = useState(false);

  // Classes state
  const [newClassName, setNewClassName] = useState('');
  const [newClassCode, setNewClassCode] = useState('');
  const [newClassSubjectId, setNewClassSubjectId] = useState('');
  const [newClassDescription, setNewClassDescription] = useState('');
  const [newClassRequireApproval, setNewClassRequireApproval] = useState(false);
  const [showArchivedClasses, setShowArchivedClasses] = useState(false);
  const [copiedClassId, setCopiedClassId] = useState<number | null>(null);

  const [editingClass, setEditingClass] = useState<ClassRoom | null>(null);
  const [editClassName, setEditClassName] = useState('');
  const [editClassCode, setEditClassCode] = useState('');
  const [editClassSubjectId, setEditClassSubjectId] = useState('');
  const [editClassDesc, setEditClassDesc] = useState('');
  const [editClassRequireApproval, setEditClassRequireApproval] = useState(false);
  const [confirmRegenerateCode, setConfirmRegenerateCode] = useState(false);
  const [savingClassEdit, setSavingClassEdit] = useState(false);

  const [confirmArchiveClass, setConfirmArchiveClass] = useState<ClassRoom | null>(null);
  const [archivingClass, setArchivingClass] = useState(false);
  const [confirmDeleteClass, setConfirmDeleteClass] = useState<ClassRoom | null>(null);
  const [deleteClassSummary, setDeleteClassSummary] = useState<ClassDeleteSummary | null>(null);
  const [loadingDeleteClassSummary, setLoadingDeleteClassSummary] = useState(false);
  const [deleteClassError, setDeleteClassError] = useState('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [sRes, eRes, cRes] = await Promise.all([
        apiFetch<{ subjects: Subject[] }>('/api/subjects'),
        apiFetch<{ exams: Exam[] }>('/api/exams'),
        apiFetch<{ classes: ClassRoom[] }>(
          `/api/classes${showArchivedClasses ? '?include_archived=1' : ''}`
        ),
      ]);
      setSubjects(sRes.subjects);
      setExams(eRes.exams);
      setClasses(cRes.classes);

      const validEIds = new Set(eRes.exams.map((ex) => ex.id));
      setSelectedExamIds((prev) => prev.filter((id) => validEIds.has(id)));

      if (eRes.exams.length > 0) {
        setSelectedExamId((prev) => (prev && validEIds.has(prev) ? prev : eRes.exams[0].id));
      } else {
        setSelectedExamId(null);
        setResultsData(null);
      }
    } catch (err) {
      setError(translateError(err, 'questionBank.loadError'));
    } finally {
      setLoading(false);
    }
  }, [showArchivedClasses, translateError]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (shareRefreshKey > 0) {
      loadAll();
    }
  }, [shareRefreshKey, loadAll]);

  useEffect(() => {
    if (initialEditExamId !== null && initialEditExamId !== undefined && activeTab === 'exams') {
      setEditingExamId(initialEditExamId);
      setShowExamBuilder(true);
      onConsumeScheduleAction?.();
    }
  }, [initialEditExamId, activeTab, onConsumeScheduleAction]);

  useEffect(() => {
    if (initialResultsExamId !== null && initialResultsExamId !== undefined && activeTab === 'results') {
      setSelectedExamId(initialResultsExamId);
      onConsumeScheduleAction?.();
    }
  }, [initialResultsExamId, activeTab, onConsumeScheduleAction]);

  const handleConfirmLeaveShare = async () => {
    if (!leaveTarget) return;
    setLeavingShare(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{ ok: boolean; undo_token: string }>(
        `/api/shares/${leaveTarget.type}/${leaveTarget.id}/leave`,
        { method: 'POST' }
      );
      const target = leaveTarget;
      setLeaveTarget(null);
      if (target.type === 'class') {
        setClasses((prev) => prev.filter((c) => c.id !== target.id));
      } else if (target.type === 'exam') {
        setExams((prev) => prev.filter((ex) => ex.id !== target.id));
      }
      onShareLeft?.({
        resourceType: target.type,
        resourceId: target.id,
        resourceLabel: target.label,
        undoToken: res.undo_token,
      });
      await loadAll();
    } catch (err) {
      setError(translateError(err, 'questionBank.leaveShareError'));
      setLeaveTarget(null);
    } finally {
      setLeavingShare(false);
    }
  };

  const loadResults = useCallback(
    async (examId: number, classIdStr = '') => {
      setResultsLoading(true);
      setError('');
      try {
        const qs = classIdStr ? `?class_id=${encodeURIComponent(classIdStr)}` : '';
        const res = await apiFetch<ExamResultsResponse>(`/api/exams/${examId}/results${qs}`);
        setResultsData(res);
      } catch (err) {
        setError(translateError(err, 'analytics.loadError'));
      } finally {
        setResultsLoading(false);
      }
    },
    [translateError]
  );

  const selectedResultExam = useMemo(
    () => exams.find((ex) => ex.id === selectedExamId) || null,
    [exams, selectedExamId]
  );

  const viewingExam = useMemo(
    () => exams.find((ex) => ex.id === viewingExamId) || null,
    [exams, viewingExamId]
  );

  const canExportSelectedExam = useMemo(() => {
    if (isAdmin) return true;
    if (!selectedResultExam) return false;
    return Boolean(selectedResultExam.is_owner);
  }, [isAdmin, selectedResultExam]);

  const canManageExamFeedback = useMemo(() => {
    if (isAdmin) return true;
    const targetExam = resultsData?.exam || selectedResultExam;
    if (!targetExam) return false;
    if (targetExam.is_owner) return true;
    if (targetExam.created_by && targetExam.created_by === currentUser.id) return true;
    return targetExam.permission === 'edit';
  }, [isAdmin, resultsData?.exam, selectedResultExam, currentUser.id]);

  const refreshExamPendingCounts = useCallback(async () => {
    try {
      const eRes = await apiFetch<{ exams: Exam[] }>('/api/exams');
      setExams(eRes.exams);
    } catch {
      // Non-blocking refresh
    }
  }, []);

  const handleUpdateRegradeRequest = async (rr: RegradeRequestItem) => {
    const draftKey = `regrade-${rr.id}`;
    const nextStatus = (feedbackStatusDrafts[draftKey] ?? rr.status) as RegradeRequestStatus;
    const nextNote = (feedbackNoteDrafts[draftKey] ?? rr.teacher_note ?? '').trim();
    setSavingFeedbackKey(draftKey);
    setFeedbackError('');
    setFeedbackNotice('');
    try {
      await apiFetch(`/api/regrade-requests/${rr.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: nextStatus,
          teacher_note: nextNote,
        }),
      });
      setFeedbackStatusDrafts((prev) => {
        const copy = { ...prev };
        delete copy[draftKey];
        return copy;
      });
      setFeedbackNoteDrafts((prev) => {
        const copy = { ...prev };
        delete copy[draftKey];
        return copy;
      });
      setFeedbackNotice(t('analytics.feedback.savedNotice'));
      await Promise.all([
        selectedExamId ? loadResults(selectedExamId, resultClassFilter) : Promise.resolve(),
        refreshExamPendingCounts(),
      ]);
    } catch (err) {
      setFeedbackError(translateError(err, 'errors.GENERIC'));
    } finally {
      setSavingFeedbackKey(null);
    }
  };

  const handleUpdateQuestionReport = async (rep: QuestionIssueReportItem) => {
    const draftKey = `report-${rep.id}`;
    const nextStatus = (feedbackStatusDrafts[draftKey] ?? rep.status) as QuestionIssueStatus;
    const nextNote = (feedbackNoteDrafts[draftKey] ?? rep.teacher_note ?? '').trim();
    setSavingFeedbackKey(draftKey);
    setFeedbackError('');
    setFeedbackNotice('');
    try {
      await apiFetch(`/api/question-reports/${rep.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: nextStatus,
          teacher_note: nextNote,
        }),
      });
      setFeedbackStatusDrafts((prev) => {
        const copy = { ...prev };
        delete copy[draftKey];
        return copy;
      });
      setFeedbackNoteDrafts((prev) => {
        const copy = { ...prev };
        delete copy[draftKey];
        return copy;
      });
      setFeedbackNotice(t('analytics.feedback.savedNotice'));
      await Promise.all([
        selectedExamId ? loadResults(selectedExamId, resultClassFilter) : Promise.resolve(),
        refreshExamPendingCounts(),
      ]);
    } catch (err) {
      setFeedbackError(translateError(err, 'errors.GENERIC'));
    } finally {
      setSavingFeedbackKey(null);
    }
  };

  const handleExportXlsx = async () => {
    if (!selectedExamId || exportingXlsx) return;
    setExportingXlsx(true);
    setError('');
    setNotice('');
    try {
      const qs = resultClassFilter ? `?classId=${encodeURIComponent(resultClassFilter)}` : '';
      const rawTitle = (resultsData?.exam?.title || selectedResultExam?.title || `de-thi-${selectedExamId}`)
        .replace(/[\\/:*?"<>|\r\n\t]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      await downloadWithAuth(`/api/exams/${selectedExamId}/export-xlsx${qs}`, `${rawTitle || `de-thi-${selectedExamId}`}.xlsx`);
      setNotice(t('analytics.exportXlsxSuccess'));
    } catch (err) {
      setError(translateError(err, 'analytics.exportXlsxError'));
    } finally {
      setExportingXlsx(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'results' && selectedExamId) {
      setFeedbackError('');
      setFeedbackNotice('');
      loadResults(selectedExamId, resultClassFilter);
    }
  }, [activeTab, selectedExamId, resultClassFilter, loadResults]);

  useEffect(() => {
    if (!resultsData) return;
    const pendingRegrades = (resultsData.regradeRequests || []).filter(
      (r) => r.status === 'pending' || r.status === 'reviewing'
    ).length;
    const pendingReports = (resultsData.questionReports || []).filter(
      (r) => r.status === 'pending' || r.status === 'reviewing'
    ).length;
    if (pendingRegrades === 0 && pendingReports > 0) {
      setFeedbackTab('reports');
    } else if (pendingRegrades > 0) {
      setFeedbackTab('regrade');
    }
  }, [resultsData?.exam?.id]);

  const loadAdminAttempts = useCallback(
    async (scopeOverride?: 'current' | 'all', searchOverride?: string) => {
      if (!isAdmin) return;
      const scope = scopeOverride ?? adminScope;
      const searchVal = (searchOverride ?? adminSearch).trim();
      setAdminAttemptsLoading(true);
      setAdminAdjustError('');
      try {
        const params = new URLSearchParams();
        if (scope === 'current' && selectedExamId) {
          params.set('exam_id', String(selectedExamId));
        }
        if (searchVal) {
          params.set('search', searchVal);
        }
        const qs = params.toString();
        const res = await apiFetch<AdminAttemptsResponse>(`/api/admin/attempts${qs ? `?${qs}` : ''}`);
        setAdminAttemptsData(res);
        setSelectedAdminAttemptId((prev) => {
          if (prev && res.attempts.some((a) => a.id === prev)) return prev;
          return res.attempts[0]?.id ?? null;
        });
      } catch (err) {
        setAdminAdjustError(translateError(err, 'analytics.loadError'));
      } finally {
        setAdminAttemptsLoading(false);
      }
    },
    [isAdmin, adminScope, adminSearch, selectedExamId, translateError]
  );

  useEffect(() => {
    if (activeTab === 'results' && isAdmin) {
      loadAdminAttempts();
    }
  }, [activeTab, isAdmin, adminScope, selectedExamId, loadAdminAttempts]);

  const selectedAdminAttempt = useMemo(() => {
    if (!adminAttemptsData || !selectedAdminAttemptId) return null;
    return adminAttemptsData.attempts.find((a) => a.id === selectedAdminAttemptId) || null;
  }, [adminAttemptsData, selectedAdminAttemptId]);

  useEffect(() => {
    if (selectedAdminAttempt) {
      const f10 =
        selectedAdminAttempt.final_score_10 !== undefined && selectedAdminAttempt.final_score_10 !== null
          ? selectedAdminAttempt.final_score_10
          : selectedAdminAttempt.score !== null && selectedAdminAttempt.max_score > 0
            ? Number(((selectedAdminAttempt.score / selectedAdminAttempt.max_score) * 10).toFixed(2))
            : 0;
      setAdminNewScoreInput(String(f10));
      setConfirmDeleteAdminAttempt(false);
    }
  }, [selectedAdminAttempt?.id, selectedAdminAttempt?.final_score_10]);

  const handleSelectAttemptForAdminAdjust = (attempt: ExamAttemptResultRow) => {
    if (!isAdmin) return;
    setSelectedAdminAttemptId(attempt.id);
    setAdminAdjustError('');
    setAdminAdjustNotice('');
    setConfirmDeleteAdminAttempt(false);
    window.setTimeout(() => {
      adminPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 40);
  };

  const handleAdminAdjust = async (action: 'waive_penalty' | 'restore_penalty' | 'set_score') => {
    if (!isAdmin || !selectedAdminAttempt) return;
    const reason = adminAdjustReason.trim();
    if (reason.length < 3) {
      setAdminAdjustError(t('analytics.adminAdjustPanel.reasonRequiredError'));
      return;
    }
    setAdminAdjustBusy(true);
    setAdminAdjustError('');
    setAdminAdjustNotice('');
    try {
      const payload: { action: string; reason: string; new_score_10?: number } = {
        action,
        reason,
      };
      if (action === 'set_score') {
        const parsed = Number(adminNewScoreInput);
        if (!Number.isFinite(parsed) || parsed < 0 || parsed > 10) {
          setAdminAdjustError(t('errors.ADMIN_INVALID_SCORE', { defaultValue: 'Invalid score (0-10).' }));
          setAdminAdjustBusy(false);
          return;
        }
        payload.new_score_10 = parsed;
      }
      await apiFetch(`/api/admin/attempts/${selectedAdminAttempt.id}/adjust`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setAdminAdjustReason('');
      setAdminAdjustNotice(
        action === 'waive_penalty'
          ? t('analytics.adminAdjustPanel.notices.waived')
          : action === 'restore_penalty'
            ? t('analytics.adminAdjustPanel.notices.restored')
            : t('analytics.adminAdjustPanel.notices.scoreSet')
      );
      await Promise.all([
        loadAdminAttempts(),
        selectedExamId ? loadResults(selectedExamId, resultClassFilter) : Promise.resolve(),
      ]);
    } catch (err) {
      setAdminAdjustError(translateError(err, 'errors.GENERIC'));
    } finally {
      setAdminAdjustBusy(false);
    }
  };

  const handleAdminRegrade = async () => {
    if (!isAdmin || !selectedAdminAttempt) return;
    const reason = adminAdjustReason.trim();
    if (reason.length < 3) {
      setAdminAdjustError(t('analytics.adminAdjustPanel.reasonRequiredError'));
      return;
    }
    setAdminAdjustBusy(true);
    setAdminAdjustError('');
    setAdminAdjustNotice('');
    try {
      await apiFetch(`/api/admin/attempts/${selectedAdminAttempt.id}/regrade`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      });
      setAdminAdjustReason('');
      setAdminAdjustNotice(t('analytics.adminAdjustPanel.notices.regraded'));
      await Promise.all([
        loadAdminAttempts(),
        selectedExamId ? loadResults(selectedExamId, resultClassFilter) : Promise.resolve(),
      ]);
    } catch (err) {
      setAdminAdjustError(translateError(err, 'errors.GENERIC'));
    } finally {
      setAdminAdjustBusy(false);
    }
  };

  const handleAdminDeleteAttempt = async () => {
    if (!isAdmin || !selectedAdminAttempt) return;
    const reason = adminAdjustReason.trim();
    if (reason.length < 3) {
      const msg = t('analytics.adminAdjustPanel.reasonRequiredError');
      setAdminAdjustError(msg);
      throw new Error(msg);
    }
    setAdminAdjustBusy(true);
    setAdminAdjustError('');
    setAdminAdjustNotice('');
    try {
      await apiFetch(`/api/admin/attempts/${selectedAdminAttempt.id}`, {
        method: 'DELETE',
        body: JSON.stringify({ reason }),
      });
      setAdminAdjustReason('');
      setConfirmDeleteAdminAttempt(false);
      setAdminAdjustNotice(t('analytics.adminAdjustPanel.notices.deleted'));
      await Promise.all([
        loadAdminAttempts(),
        selectedExamId ? loadResults(selectedExamId, resultClassFilter) : Promise.resolve(),
      ]);
    } catch (err) {
      const msg = translateError(err, 'errors.GENERIC');
      setAdminAdjustError(msg);
      throw new Error(msg);
    } finally {
      setAdminAdjustBusy(false);
    }
  };


  const handleDuplicateExam = async (exam: Exam) => {
    setError('');
    setNotice('');
    try {
      await apiFetch(`/api/exams/${exam.id}/duplicate`, { method: 'POST' });
      setNotice(t('exams.notices.duplicated', { title: exam.title }));
      loadAll();
    } catch (err) {
      setError(translateError(err, 'exams.errors.duplicateFailed'));
    }
  };

  const handleTogglePublish = async (exam: Exam, rethrow = false) => {
    setError('');
    setNotice('');
    try {
      const nextPublished = exam.is_published !== 1;
      await apiFetch(`/api/exams/${exam.id}`, {
        method: 'PUT',
        body: JSON.stringify({ is_published: nextPublished }),
      });
      setConfirmUnpublishExam(null);
      setNotice(
        nextPublished
          ? t('exams.notices.published', { title: exam.title })
          : t('exams.notices.unpublished', { title: exam.title })
      );
      loadAll();
    } catch (err) {
      const msg = translateError(err, 'exams.errors.statusFailed');
      setError(msg);
      if (rethrow) throw new Error(msg);
    }
  };

  const handleDeleteExam = async (examId: number) => {
    setError('');
    setNotice('');
    try {
      await apiFetch(`/api/exams/${examId}`, { method: 'DELETE' });
      setSelectedExamIds((prev) => prev.filter((id) => id !== examId));
      setConfirmDeleteExamTarget(null);
      setNotice(t('exams.notices.deleted'));
      loadAll();
    } catch (err) {
      const msg = translateError(err, 'exams.errors.deleteFailed');
      setError(msg);
      throw new Error(msg);
    }
  };

  const handleBulkDeleteExams = async () => {
    if (selectedExamIds.length === 0) return;
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{ deletedCount: number }>('/api/exams/bulk-delete', {
        method: 'POST',
        body: JSON.stringify({ ids: selectedExamIds }),
      });
      setSelectedExamIds([]);
      setConfirmBulkExams(false);
      setNotice(t('exams.notices.bulkDeleted', { count: res.deletedCount }));
      loadAll();
    } catch (err) {
      const msg = translateError(err, 'exams.errors.bulkDeleteFailed');
      setError(msg);
      throw new Error(msg);
    }
  };

  const handlePreviewExam = async (examId: number) => {
    const targetExam = exams.find((e) => e.id === examId);
    const requiresFullscreen = (targetExam?.require_fullscreen ?? 1) !== 0;
    const blockTabKey = (targetExam?.block_tab_key ?? 1) !== 0;
    try {
      if (requiresFullscreen && isFullscreenSupported()) {
        const entered = await requestFullscreenSafe();
        if (entered) {
          await lockProctorKeys(blockTabKey);
        }
      }
      const res = await apiFetch<{ attempt_id: number }>(`/api/exams/${examId}/start`, { method: 'POST' });
      onStartAttempt(res.attempt_id);
    } catch (err) {
      setError(translateError(err, 'exams.errors.previewFailed'));
    }
  };

  const handleCreateClass = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      await apiFetch('/api/classes', {
        method: 'POST',
        body: JSON.stringify({
          name: newClassName,
          code: newClassCode,
          subject_id: newClassSubjectId ? Number(newClassSubjectId) : null,
          description: newClassDescription,
          require_approval: newClassRequireApproval ? 1 : 0,
        }),
      });
      setNewClassName('');
      setNewClassCode('');
      setNewClassSubjectId('');
      setNewClassDescription('');
      setNewClassRequireApproval(false);
      setNotice(t('classes.notices.created'));
      loadAll();
    } catch (err) {
      setError(translateError(err, 'classes.errors.createFailed'));
    }
  };

  const handleCopyClassCode = async (e: React.MouseEvent, cls: ClassRoom) => {
    e.stopPropagation();
    if (!cls.code) return;
    try {
      await navigator.clipboard.writeText(cls.code);
      setCopiedClassId(cls.id);
      setTimeout(() => setCopiedClassId((prev) => (prev === cls.id ? null : prev)), 1800);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const openEditClassModal = (e: React.MouseEvent, cls: ClassRoom) => {
    e.stopPropagation();
    setEditingClass(cls);
    setEditClassName(cls.name);
    setEditClassCode(cls.code || '');
    setEditClassSubjectId(cls.subject_id ? String(cls.subject_id) : '');
    setEditClassDesc(cls.description || '');
    setEditClassRequireApproval(Boolean(cls.require_approval));
    setConfirmRegenerateCode(false);
  };

  const handleSaveEditClass = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingClass) return;
    setSavingClassEdit(true);
    setError('');
    setNotice('');
    try {
      await apiFetch(`/api/classes/${editingClass.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editClassName.trim(),
          code: editClassCode.trim(),
          subject_id: editClassSubjectId ? Number(editClassSubjectId) : null,
          description: editClassDesc.trim(),
          require_approval: editClassRequireApproval ? 1 : 0,
        }),
      });
      setEditingClass(null);
      setNotice(t('classes.notices.updated'));
      loadAll();
    } catch (err) {
      setError(translateError(err, 'classes.errors.updateFailed'));
    } finally {
      setSavingClassEdit(false);
    }
  };

  const handleRegenerateClassCode = async () => {
    if (!editingClass) return;
    setSavingClassEdit(true);
    setError('');
    try {
      const res = await apiFetch<{ classroom: ClassRoom }>(`/api/classes/${editingClass.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ regenerate_code: true }),
      });
      setEditClassCode(res.classroom.code || '');
      setConfirmRegenerateCode(false);
      setNotice(
        t('classes.notices.regenerated', {
          name: res.classroom.name,
          code: res.classroom.code || '',
        })
      );
      loadAll();
    } catch (err) {
      const msg = translateError(err, 'classes.errors.regenerateFailed');
      setError(msg);
      throw new Error(msg);
    } finally {
      setSavingClassEdit(false);
    }
  };

  const handleToggleArchiveClass = async () => {
    if (!confirmArchiveClass) return;
    setArchivingClass(true);
    setError('');
    setNotice('');
    try {
      await apiFetch(`/api/classes/${confirmArchiveClass.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ is_archived: confirmArchiveClass.is_archived ? 0 : 1 }),
      });
      setNotice(
        confirmArchiveClass.is_archived
          ? t('classes.notices.restored', { name: confirmArchiveClass.name })
          : t('classes.notices.archived', { name: confirmArchiveClass.name })
      );
      setConfirmArchiveClass(null);
      loadAll();
    } catch (err) {
      setError(translateError(err, 'classes.errors.archiveFailed'));
    } finally {
      setArchivingClass(false);
    }
  };

  const openDeleteClassModal = async (cls: ClassRoom) => {
    setConfirmDeleteClass(cls);
    setDeleteClassError('');
    setDeleteClassSummary({
      exam_count: cls.exam_count ?? 0,
      assignment_count: cls.assignment_count ?? 0,
      submission_count: cls.submission_count ?? 0,
      attempt_count: cls.attempt_count ?? 0,
      post_count: cls.post_count ?? 0,
      material_count: cls.material_count ?? 0,
      member_count: cls.member_count ?? 0,
    });
    setLoadingDeleteClassSummary(true);
    try {
      const res = await apiFetch<{ summary: ClassDeleteSummary }>(`/api/classes/${cls.id}/delete-summary`);
      if (res?.summary) {
        setDeleteClassSummary(res.summary);
      }
    } catch {
      // Keep pre-seeded fallback counts
    } finally {
      setLoadingDeleteClassSummary(false);
    }
  };

  const handleDeleteClass = async () => {
    if (!confirmDeleteClass) return;
    setDeleteClassError('');
    setError('');
    setNotice('');
    try {
      await apiFetch(`/api/classes/${confirmDeleteClass.id}`, {
        method: 'DELETE',
      });
      setNotice(t('classes.notices.deleted', { name: confirmDeleteClass.name }));
      setConfirmDeleteClass(null);
      loadAll();
    } catch (err) {
      const msg = translateError(err, 'classes.errors.deleteFailed');
      setDeleteClassError(msg);
      throw new Error(msg);
    }
  };

  const filteredTableExams = useMemo(() => {
    const needle = examSearch.trim().toLowerCase();
    return exams.filter((ex) => {
      if (examFilterSubject && ex.subject_id !== Number(examFilterSubject)) return false;
      if (examFilterStatus === 'published' && ex.is_published !== 1) return false;
      if (examFilterStatus === 'draft' && ex.is_published === 1) return false;
      if (needle) {
        const hay = `${ex.title} ${ex.subject_name || ''} ${ex.description || ''}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [exams, examSearch, examFilterSubject, examFilterStatus]);

  const deletableTableExams = useMemo(
    () => filteredTableExams.filter((ex) => isOwnerOrAdmin(ex)),
    [filteredTableExams, isOwnerOrAdmin]
  );

  const allTableExamsSelected =
    deletableTableExams.length > 0 && deletableTableExams.every((ex) => selectedExamIds.includes(ex.id));

  const toggleSelectExam = (examId: number) => {
    setConfirmBulkExams(false);
    setSelectedExamIds((prev) =>
      prev.includes(examId) ? prev.filter((id) => id !== examId) : [...prev, examId]
    );
  };

  const toggleSelectAllExams = (list: Exam[]) => {
    setConfirmBulkExams(false);
    const listIds = list.filter((e) => isOwnerOrAdmin(e)).map((e) => e.id);
    const everySelected = listIds.length > 0 && listIds.every((id) => selectedExamIds.includes(id));
    if (everySelected) {
      const removeSet = new Set(listIds);
      setSelectedExamIds((prev) => prev.filter((id) => !removeSet.has(id)));
    } else {
      setSelectedExamIds((prev) => Array.from(new Set([...prev, ...listIds])));
    }
  };

  if (loading) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-sm text-slate-600">
        {t('questionBank.loadingWorkspace')}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800">{error}</div>
      )}
      {notice && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-800">
          {notice}
        </div>
      )}

      {/* ---------------- EXAMS TAB ---------------- */}
      {activeTab === 'exams' && (
        <div className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-xl font-bold text-slate-900">{t('exams.title')}</h2>
              <p className="text-sm text-slate-600">
                {t('exams.subtitle')}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              {selectedExamIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setConfirmBulkExams(true)}
                  className="px-3.5 py-2 text-sm font-medium bg-red-600 hover:bg-red-700 text-white rounded-lg flex items-center gap-2 whitespace-nowrap shrink-0"
                >
                  <Trash2 className="w-4 h-4" />
                  <span className="tabular-nums">{t('exams.deleteSelected', { count: selectedExamIds.length })}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowUploadExamModal(true)}
                className="px-4 py-2 text-sm font-medium bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg flex items-center gap-2 whitespace-nowrap shrink-0"
              >
                <Upload className="w-4 h-4" />
                <span>{t('exams.uploadExamBtn')}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditingExamId(null);
                  setShowExamBuilder(true);
                }}
                className="px-4 py-2 text-sm font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg flex items-center gap-2 whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>{t('exams.createExam')}</span>
              </button>
            </div>
          </div>

          {/* Search & Filter Bar */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
            <div className="sm:col-span-6 relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={examSearch}
                onChange={(e) => setExamSearch(e.target.value)}
                placeholder={t('exams.searchPlaceholder')}
                className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
            </div>
            <div className="sm:col-span-3">
              <select
                value={examFilterSubject}
                onChange={(e) => setExamFilterSubject(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="">{t('exams.allSubjects')}</option>
                {subjects.map((s) => (
                  <option key={s.id} value={String(s.id)}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-3">
              <select
                value={examFilterStatus}
                onChange={(e) => setExamFilterStatus(e.target.value as 'all' | 'published' | 'draft')}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="all">{t('exams.allStatuses')}</option>
                <option value="published">{t('exams.published')}</option>
                <option value="draft">{t('exams.draft')}</option>
              </select>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <th className="py-3 pl-4 pr-2 w-10">
                      {deletableTableExams.length > 0 && (
                        <input
                          type="checkbox"
                          checked={allTableExamsSelected}
                          onChange={() => toggleSelectAllExams(deletableTableExams)}
                          aria-label={t('exams.selectAllAria')}
                          className="h-4 w-4 rounded border-slate-300 text-blue-700"
                        />
                      )}
                    </th>
                    <th className="py-3 px-4">{t('exams.columns.title')}</th>
                    <th className="py-3 px-4">{t('exams.columns.subject')}</th>
                    <th className="py-3 px-4 text-right">{t('exams.columns.questions')}</th>
                    <th className="py-3 px-4 text-right">{t('exams.columns.duration')}</th>
                    <th className="py-3 px-4 text-right">{t('exams.columns.attempts')}</th>
                    <th className="py-3 px-4">{t('exams.columns.status')}</th>
                    <th className="py-3 px-4 text-right">{t('exams.columns.actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {filteredTableExams.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-8 px-4 text-center text-sm text-slate-500">
                        {exams.length === 0 ? t('exams.empty') : t('exams.noMatch')}
                      </td>
                    </tr>
                  ) : (
                    filteredTableExams.map((exam) => {
                      const checked = selectedExamIds.includes(exam.id);
                      const isPublished = exam.is_published === 1;
                      const ownerOrAdmin = isOwnerOrAdmin(exam);
                      const editable = canEditItem(exam);
                      const isShared = currentUser.role !== 'admin' && exam.is_owner === false;
                      return (
                        <tr key={exam.id} className={checked ? 'bg-red-50/40' : 'hover:bg-slate-50/70'}>
                          <td className="py-3 pl-4 pr-2">
                            {ownerOrAdmin && (
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleSelectExam(exam.id)}
                                aria-label={t('exams.selectOneAria', { title: exam.title })}
                                className="h-4 w-4 rounded border-slate-300 text-red-600"
                              />
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="font-semibold text-slate-900">{exam.title}</p>
                              {isShared && (
                                <span className="px-2 py-0.5 text-[11px] font-medium bg-blue-50 text-blue-800 border border-blue-200 rounded">
                                  {t('common.sharedFrom', { name: exam.creator_name || t('common.otherTeacher') })} ·{' '}
                                  {exam.permission === 'edit' ? t('common.canEdit') : t('common.viewOnly')}
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-slate-500 mt-0.5">
                              {exam.assigned_classes && exam.assigned_classes.length > 0
                                ? t('exams.assignedToClasses', {
                                    codes: exam.assigned_classes.map((c) => c.code).join(', '),
                                  })
                                : t('exams.allStudents')}
                            </p>
                          </td>
                          <td className="py-3 px-4 text-slate-600">{exam.subject_name}</td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums">{exam.question_count}</td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums">
                            {t('common.units.minutes', { count: exam.duration_min })}
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums">{exam.total_attempts}</td>
                          <td className="py-3 px-4">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 text-xs font-medium rounded-md border ${
                                isPublished
                                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                  : 'bg-slate-100 border-slate-200 text-slate-600'
                              }`}
                            >
                              {isPublished ? t('exams.published') : t('exams.draft')}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right">
                            <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => setViewingExamId(exam.id)}
                                className="px-2 py-1 text-xs font-medium border border-slate-200 rounded-md text-slate-700 hover:bg-slate-50 whitespace-nowrap inline-flex items-center gap-1"
                                title={t('exams.viewTooltip')}
                              >
                                <Eye className="w-3.5 h-3.5" />
                                <span>{t('exams.viewBtn')}</span>
                              </button>
                              {editable && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingExamId(exam.id);
                                      setShowExamBuilder(true);
                                    }}
                                    className="px-2 py-1 text-xs font-medium border border-slate-200 rounded-md text-slate-700 hover:bg-slate-50 whitespace-nowrap inline-flex items-center gap-1"
                                    title={t('exams.editTooltip')}
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                    <span>{t('common.edit')}</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDuplicateExam(exam)}
                                    className="px-2 py-1 text-xs font-medium border border-slate-200 rounded-md text-slate-700 hover:bg-slate-50 whitespace-nowrap inline-flex items-center gap-1"
                                    title={t('exams.duplicateTooltip')}
                                  >
                                    <Copy className="w-3.5 h-3.5" />
                                    <span>{t('exams.duplicate')}</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (isPublished) {
                                        setConfirmUnpublishExam(exam);
                                      } else {
                                        void handleTogglePublish(exam);
                                      }
                                    }}
                                    className={`px-2 py-1 text-xs font-medium border rounded-md whitespace-nowrap ${
                                      isPublished
                                        ? 'border-amber-200 text-amber-800 bg-amber-50 hover:bg-amber-100'
                                        : 'border-emerald-200 text-emerald-800 bg-emerald-50 hover:bg-emerald-100'
                                    }`}
                                  >
                                    {isPublished ? t('exams.unpublish') : t('exams.publish')}
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                onClick={() => handlePreviewExam(exam.id)}
                                className="px-2 py-1 text-xs font-medium border border-slate-200 rounded-md text-blue-700 hover:bg-blue-50 whitespace-nowrap"
                              >
                                {t('exams.previewExam')}
                              </button>
                              {isShared && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setLeaveTarget({
                                      type: 'exam',
                                      id: exam.id,
                                      label: exam.title,
                                      ownerName: exam.creator_name,
                                    })
                                  }
                                  className="px-2 py-1 text-xs font-medium border border-rose-200 bg-white hover:bg-rose-50 hover:border-rose-300 text-rose-700 rounded-md whitespace-nowrap inline-flex items-center gap-1"
                                  title={t('exams.leaveShareTooltip')}
                                >
                                  <LogOut className="w-3.5 h-3.5" />
                                  <span>{t('common.leaveShare')}</span>
                                </button>
                              )}
                              {ownerOrAdmin && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setShareTarget({
                                        type: 'exam',
                                        id: exam.id,
                                        label: exam.title,
                                      })
                                    }
                                    className="px-2 py-1 text-xs font-medium border border-slate-200 rounded-md text-slate-700 hover:bg-blue-50 hover:text-blue-700 hover:border-blue-300 whitespace-nowrap inline-flex items-center gap-1"
                                    title={t('exams.shareTooltip')}
                                  >
                                    <Share2 className="w-3.5 h-3.5" />
                                    <span>{(exam.shared_count || 0) > 0 ? exam.shared_count : t('common.share')}</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteExamTarget(exam)}
                                    className="p-1.5 text-slate-500 hover:text-red-700 rounded-md"
                                    title={t('exams.deleteTooltip')}
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ---------------- RESULTS, ANALYTICS & BEHAVIOR LOGS TAB ---------------- */}
      {activeTab === 'results' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-end justify-between gap-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 flex-1 max-w-2xl">
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1" htmlFor="result-exam-select">
                  {t('analytics.selectExam')}
                </label>
                <select
                  id="result-exam-select"
                  value={selectedExamId || ''}
                  onChange={(e) => {
                    setSelectedExamId(e.target.value ? Number(e.target.value) : null);
                    setResultClassFilter('');
                  }}
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white font-medium"
                >
                  {exams.length === 0 ? (
                    <option value="">{t('analytics.noExamsOption')}</option>
                  ) : (
                    exams.map((ex) => (
                      <option key={ex.id} value={ex.id}>
                        {(ex.pending_feedback_count || 0) > 0
                          ? t('analytics.examPendingFeedbackOption', {
                              title: ex.title,
                              count: ex.total_attempts || 0,
                              pending: ex.pending_feedback_count || 0,
                            })
                          : t('analytics.examAttemptsOption', {
                              title: ex.title,
                              count: ex.total_attempts || 0,
                            })}
                      </option>
                    ))
                  )}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1" htmlFor="result-class-select">
                  {t('analytics.filterClassLabel')}
                </label>
                <select
                  id="result-class-select"
                  value={resultClassFilter}
                  onChange={(e) => setResultClassFilter(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">{t('analytics.allClasses')}</option>
                  {(resultsData?.classes || classes).map((c) => (
                    <option key={c.id} value={String(c.id)}>
                      {c.name} ({c.code})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {selectedExamId && (
              <div className="flex items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={() => loadResults(selectedExamId, resultClassFilter)}
                  className="px-3.5 py-2 text-sm font-medium bg-white border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50 flex items-center gap-2 whitespace-nowrap"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>{t('analytics.refresh')}</span>
                </button>
                {(() => {
                  const hasCompletedData = Boolean(resultsData && resultsData.summary.completed_count > 0);
                  const exportDisabled = resultsLoading || exportingXlsx || !hasCompletedData || !canExportSelectedExam;
                  const exportTooltip = !canExportSelectedExam
                    ? t('analytics.exportOwnerOnlyTooltip')
                    : !hasCompletedData
                      ? t('analytics.noExportData')
                      : t('analytics.exportXlsx');
                  return (
                    <button
                      type="button"
                      onClick={handleExportXlsx}
                      disabled={exportDisabled}
                      title={exportTooltip}
                      className="px-4 py-2 text-sm font-medium bg-blue-700 hover:bg-blue-800 disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed text-white rounded-lg flex items-center gap-2 whitespace-nowrap transition-colors"
                    >
                      <FileSpreadsheet className="w-4 h-4" />
                      <span>{exportingXlsx ? t('analytics.exportingXlsx') : t('analytics.exportXlsx')}</span>
                    </button>
                  );
                })()}
              </div>
            )}
          </div>

          {(() => {
            const otherPendingExams = exams.filter(
              (ex) => ex.id !== selectedExamId && (ex.pending_feedback_count || 0) > 0
            );
            if (otherPendingExams.length === 0) return null;
            return (
              <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex flex-wrap items-center gap-2 text-xs text-amber-900">
                <MessageSquareWarning className="w-4 h-4 text-amber-700 shrink-0" />
                <span className="font-semibold">{t('analytics.feedback.otherExamsPending')}</span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {otherPendingExams.map((ex) => (
                    <button
                      key={ex.id}
                      type="button"
                      onClick={() => {
                        setSelectedExamId(ex.id);
                        setResultClassFilter('');
                      }}
                      className="px-2.5 py-1 rounded-md bg-white border border-amber-300 hover:bg-amber-100 text-amber-900 font-medium transition-colors"
                    >
                      {ex.title} ({ex.pending_feedback_count})
                    </button>
                  ))}
                </div>
              </div>
            );
          })()}

          {exams.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
              {t('analytics.noExams')}
            </div>
          ) : resultsLoading ? (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-sm text-slate-600">
              {t('analytics.loading')}
            </div>
          ) : resultsData ? (
            <>
              {/* KPI Strip */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <p className="text-xs text-slate-500 mb-1">{t('analytics.totalAttempts')}</p>
                  <p className="font-mono text-2xl font-bold text-slate-900 tabular-nums">
                    {resultsData.summary.total_attempts}
                  </p>
                  <p className="text-xs text-slate-500 mt-1">
                    {t('analytics.completedAndActive', {
                      completed: resultsData.summary.completed_count,
                      inProgress: resultsData.summary.in_progress_count,
                    })}
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <p className="text-xs text-slate-500 mb-1">{t('analytics.avgScore')}</p>
                  <p className="font-mono text-2xl font-bold text-blue-700 tabular-nums">
                    {resultsData.summary.avg_score_10.toFixed(2)}
                  </p>
                  <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                    {t('analytics.minMaxScore', {
                      min: resultsData.summary.min_score_10,
                      max: resultsData.summary.max_score_10,
                    })}
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <p className="text-xs text-slate-500 mb-1">{t('analytics.passRate')}</p>
                  <p className="font-mono text-2xl font-bold text-emerald-700 tabular-nums">
                    {resultsData.summary.pass_rate}%
                  </p>
                  <p className="text-xs text-slate-500 mt-1">
                    {t('analytics.passThresholdNote', {
                      threshold: resultsData.summary.pass_threshold ?? resultsData.exam.pass_score ?? 5,
                    })}
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <p className="text-xs text-slate-500 mb-1">{t('analytics.screenLeaveEvents')}</p>
                  <p className="font-mono text-2xl font-bold text-amber-700 tabular-nums">
                    {resultsData.behaviorLogs.length}
                  </p>
                  <p className="text-xs text-slate-500 mt-1">{t('analytics.eventTypesSummary')}</p>
                </div>
              </div>

              {/* Distribution + Item Analysis */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6">
                  <div className="flex items-center gap-2 mb-4">
                    <BarChart3 className="w-4 h-4 text-blue-700" />
                    <h3 className="font-display text-base font-bold text-slate-900">
                      {t('analytics.distributionTitle')}
                    </h3>
                  </div>
                  <div className="space-y-3">
                    {resultsData.distribution.map((bucket) => {
                      const maxBucket = Math.max(1, ...resultsData.distribution.map((b) => b.count));
                      const pct = Math.round((bucket.count / maxBucket) * 100);
                      return (
                        <div key={bucket.label} className="flex items-center gap-3 text-xs">
                          <span className="w-16 font-mono text-slate-600 shrink-0 tabular-nums">{bucket.label}</span>
                          <div className="flex-1 h-5 bg-slate-100 rounded overflow-hidden">
                            <div
                              className="h-full bg-blue-700 rounded transition-all"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <span className="w-8 text-right font-mono font-semibold text-slate-800 tabular-nums">
                            {bucket.count}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6">
                  <h3 className="font-display text-base font-bold text-slate-900 mb-1">
                    {t('analytics.itemAnalysisTitle')}
                  </h3>
                  <p className="text-xs text-slate-500 mb-4">
                    {t('analytics.itemAnalysisSubtitle')}
                  </p>
                  <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
                    {resultsData.itemAnalysis.map((item) => {
                      const total = item.total_completed_attempts || 0;
                      const correctRate = total > 0 ? Math.round((item.correct_count / total) * 100) : 0;
                      return (
                        <div key={item.question_id} className="py-3 flex items-start justify-between gap-4">
                          <div className="min-w-0 flex-1">
                            <div className="text-sm text-slate-900 line-clamp-2">
                              <MathText text={item.content} />
                            </div>
                            <p className="text-xs text-slate-500 mt-0.5">
                              {t('analytics.topicLabel', { topic: item.topic })}
                            </p>
                          </div>
                          <div className="text-right shrink-0">
                            <p
                              className={`font-mono text-sm font-bold tabular-nums ${
                                total === 0
                                  ? 'text-slate-400'
                                  : correctRate < 50
                                    ? 'text-red-700'
                                    : 'text-emerald-700'
                              }`}
                            >
                              {total > 0
                                ? t('analytics.correctRatePct', { rate: correctRate })
                                : t('analytics.noAttemptsYet')}
                            </p>
                            <p className="text-xs font-mono text-slate-500 tabular-nums">
                              {t('analytics.attemptsRatio', { correct: item.correct_count, total })}
                            </p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Student Regrade Requests & Question Issue Reports */}
              {(() => {
                const regradeList = resultsData.regradeRequests || [];
                const reportList = resultsData.questionReports || [];
                const pendingRegradeCount = regradeList.filter(
                  (r) => r.status === 'pending' || r.status === 'reviewing'
                ).length;
                const pendingReportCount = reportList.filter(
                  (r) => r.status === 'pending' || r.status === 'reviewing'
                ).length;
                const totalPendingFeedback = pendingRegradeCount + pendingReportCount;

                const getRegradeStatusClasses = (st: RegradeRequestStatus) => {
                  switch (st) {
                    case 'approved':
                      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
                    case 'rejected':
                      return 'bg-red-50 text-red-700 border-red-200';
                    case 'reviewing':
                      return 'bg-blue-50 text-blue-700 border-blue-200';
                    default:
                      return 'bg-amber-50 text-amber-800 border-amber-200';
                  }
                };

                const getReportStatusClasses = (st: QuestionIssueStatus) => {
                  switch (st) {
                    case 'resolved':
                      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
                    case 'dismissed':
                      return 'bg-slate-100 text-slate-600 border-slate-300';
                    case 'reviewing':
                      return 'bg-blue-50 text-blue-700 border-blue-200';
                    default:
                      return 'bg-amber-50 text-amber-800 border-amber-200';
                  }
                };

                return (
                  <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                    <div className="px-6 py-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                      <div className="flex items-start gap-3">
                        <div className="w-9 h-9 rounded-lg bg-amber-50 border border-amber-200 flex items-center justify-center shrink-0 mt-0.5">
                          <Flag className="w-4 h-4 text-amber-700" />
                        </div>
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="font-display text-base font-bold text-slate-900">
                              {t('analytics.feedback.title')}
                            </h3>
                            {totalPendingFeedback > 0 && (
                              <span className="px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-xs font-semibold text-amber-800 font-mono tabular-nums">
                                {totalPendingFeedback}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-500 mt-0.5">{t('analytics.feedback.subtitle')}</p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start lg:self-auto">
                        <button
                          type="button"
                          onClick={() => setFeedbackTab('regrade')}
                          className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 ${
                            feedbackTab === 'regrade'
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          <span>{t('analytics.feedback.regradeTab', { count: regradeList.length })}</span>
                          {pendingRegradeCount > 0 && (
                            <span className="px-1.5 py-0.2 rounded bg-amber-100 text-amber-800 font-mono text-[11px]">
                              {pendingRegradeCount}
                            </span>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => setFeedbackTab('reports')}
                          className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors flex items-center gap-1.5 ${
                            feedbackTab === 'reports'
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          <span>{t('analytics.feedback.reportsTab', { count: reportList.length })}</span>
                          {pendingReportCount > 0 && (
                            <span className="px-1.5 py-0.2 rounded bg-amber-100 text-amber-800 font-mono text-[11px]">
                              {pendingReportCount}
                            </span>
                          )}
                        </button>
                      </div>
                    </div>

                    {totalPendingFeedback > 0 && (
                      <div className="px-6 py-2.5 bg-amber-50 border-b border-amber-200 text-xs font-medium text-amber-900 flex items-center gap-2">
                        <MessageSquareWarning className="w-4 h-4 text-amber-700 shrink-0" />
                        <span>{t('analytics.feedback.pendingAlert', { count: totalPendingFeedback })}</span>
                      </div>
                    )}

                    {feedbackError && (
                      <div className="mx-6 mt-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                        {feedbackError}
                      </div>
                    )}
                    {feedbackNotice && (
                      <div className="mx-6 mt-4 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-700">
                        {feedbackNotice}
                      </div>
                    )}

                    {feedbackTab === 'regrade' ? (
                      regradeList.length === 0 ? (
                        <div className="p-6 text-sm text-slate-500">{t('analytics.feedback.regradeEmpty')}</div>
                      ) : (
                        <div className="divide-y divide-slate-200">
                          {regradeList.map((rr) => {
                            const draftKey = `regrade-${rr.id}`;
                            const draftStatus = (feedbackStatusDrafts[draftKey] ?? rr.status) as RegradeRequestStatus;
                            const draftNote = feedbackNoteDrafts[draftKey] ?? rr.teacher_note ?? '';
                            const isSaving = savingFeedbackKey === draftKey;
                            const scoreDisplay =
                              rr.attempt_score_10 !== null && rr.attempt_score_10 !== undefined
                                ? `${Number(rr.attempt_score_10).toFixed(2)}/10`
                                : t('common.notAvailableDash');

                            return (
                              <div key={rr.id} className="p-5 space-y-3">
                                <div className="flex flex-wrap items-start justify-between gap-3">
                                  <div className="space-y-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="font-semibold text-sm text-slate-900">
                                        {rr.student_name || rr.student_username || `#${rr.student_id}`}
                                      </span>
                                      {rr.student_username && (
                                        <span className="text-xs font-mono text-slate-500">
                                          ({rr.student_username})
                                        </span>
                                      )}
                                      <span
                                        className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold ${getRegradeStatusClasses(
                                          rr.status
                                        )}`}
                                      >
                                        {t(`attemptReview.regrade.statuses.${rr.status}`)}
                                      </span>
                                    </div>
                                    <p className="text-xs text-slate-500 font-mono tabular-nums">
                                      {t('analytics.feedback.attemptScoreMeta', {
                                        attemptId: rr.attempt_id,
                                        score: scoreDisplay,
                                      })}{' '}
                                      · {formatDateTime(rr.created_at)}
                                    </p>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => onReviewAttempt(rr.attempt_id)}
                                    className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 shrink-0"
                                  >
                                    <Eye className="w-3.5 h-3.5" />
                                    <span>{t('analytics.feedback.openAttemptBtn')}</span>
                                  </button>
                                </div>

                                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700">
                                  <span className="font-semibold text-slate-900 mr-1.5">
                                    {t('analytics.feedback.studentNote')}
                                  </span>
                                  <span className="whitespace-pre-wrap">{rr.note}</span>
                                </div>

                                {canManageExamFeedback ? (
                                  <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-center">
                                    <select
                                      value={draftStatus}
                                      onChange={(e) =>
                                        setFeedbackStatusDrafts((prev) => ({
                                          ...prev,
                                          [draftKey]: e.target.value,
                                        }))
                                      }
                                      className="md:col-span-3 px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white font-medium text-slate-800"
                                    >
                                      <option value="pending">{t('attemptReview.regrade.statuses.pending')}</option>
                                      <option value="reviewing">{t('attemptReview.regrade.statuses.reviewing')}</option>
                                      <option value="approved">{t('attemptReview.regrade.statuses.approved')}</option>
                                      <option value="rejected">{t('attemptReview.regrade.statuses.rejected')}</option>
                                    </select>
                                    <input
                                      type="text"
                                      value={draftNote}
                                      onChange={(e) =>
                                        setFeedbackNoteDrafts((prev) => ({
                                          ...prev,
                                          [draftKey]: e.target.value,
                                        }))
                                      }
                                      maxLength={1000}
                                      placeholder={t('analytics.feedback.teacherNotePlaceholder')}
                                      className="md:col-span-7 px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white text-slate-800"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => handleUpdateRegradeRequest(rr)}
                                      disabled={isSaving}
                                      className="md:col-span-2 px-3 py-2 text-xs font-semibold bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white rounded-lg transition-colors whitespace-nowrap"
                                    >
                                      {isSaving
                                        ? t('analytics.feedback.savingStatusBtn')
                                        : t('analytics.feedback.saveStatusBtn')}
                                    </button>
                                  </div>
                                ) : (
                                  rr.teacher_note && (
                                    <p className="text-xs text-slate-600">
                                      <span className="font-semibold">{t('attemptReview.regrade.teacherNotePrefix')} </span>
                                      {rr.teacher_note}
                                    </p>
                                  )
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )
                    ) : reportList.length === 0 ? (
                      <div className="p-6 text-sm text-slate-500">{t('analytics.feedback.reportsEmpty')}</div>
                    ) : (
                      <div className="divide-y divide-slate-200">
                        {reportList.map((rep) => {
                          const draftKey = `report-${rep.id}`;
                          const draftStatus = (feedbackStatusDrafts[draftKey] ?? rep.status) as QuestionIssueStatus;
                          const draftNote = feedbackNoteDrafts[draftKey] ?? rep.teacher_note ?? '';
                          const isSaving = savingFeedbackKey === draftKey;

                          return (
                            <div key={rep.id} className="p-5 space-y-3">
                              <div className="flex flex-wrap items-start justify-between gap-3">
                                <div className="space-y-1 min-w-0 flex-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-semibold text-sm text-slate-900">
                                      {rep.student_name || rep.student_username || `#${rep.student_id}`}
                                    </span>
                                    {rep.student_username && (
                                      <span className="text-xs font-mono text-slate-500">
                                        ({rep.student_username})
                                      </span>
                                    )}
                                    <span className="px-2 py-0.5 rounded-md border border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-700">
                                      {t(`attemptReview.reportIssue.types.${rep.issue_type}`, {
                                        defaultValue: rep.issue_type,
                                      })}
                                    </span>
                                    <span
                                      className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold ${getReportStatusClasses(
                                        rep.status
                                      )}`}
                                    >
                                      {t(`attemptReview.reportIssue.statuses.${rep.status}`)}
                                    </span>
                                  </div>
                                  <p className="text-xs text-slate-500 font-mono tabular-nums">
                                    {t('analytics.feedback.questionMeta', {
                                      attemptId: rep.attempt_id,
                                      questionId: rep.question_id,
                                    })}
                                    {rep.question_topic ? ` · ${rep.question_topic}` : ''} · {formatDateTime(rep.created_at)}
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => onReviewAttempt(rep.attempt_id)}
                                  className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 shrink-0"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                  <span>{t('analytics.feedback.openAttemptBtn')}</span>
                                </button>
                              </div>

                              {rep.question_content && (
                                <div className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 line-clamp-2">
                                  <MathText text={rep.question_content} />
                                </div>
                              )}

                              <div className="p-3 rounded-lg bg-amber-50/70 border border-amber-200 text-xs text-slate-800">
                                <span className="font-semibold text-slate-900 mr-1.5">
                                  {t('analytics.feedback.studentNote')}
                                </span>
                                <span className="whitespace-pre-wrap">{rep.note}</span>
                              </div>

                              {canManageExamFeedback ? (
                                <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-center">
                                  <select
                                    value={draftStatus}
                                    onChange={(e) =>
                                      setFeedbackStatusDrafts((prev) => ({
                                        ...prev,
                                        [draftKey]: e.target.value,
                                      }))
                                    }
                                    className="md:col-span-3 px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white font-medium text-slate-800"
                                  >
                                    <option value="pending">{t('attemptReview.reportIssue.statuses.pending')}</option>
                                    <option value="reviewing">{t('attemptReview.reportIssue.statuses.reviewing')}</option>
                                    <option value="resolved">{t('attemptReview.reportIssue.statuses.resolved')}</option>
                                    <option value="dismissed">{t('attemptReview.reportIssue.statuses.dismissed')}</option>
                                  </select>
                                  <input
                                    type="text"
                                    value={draftNote}
                                    onChange={(e) =>
                                      setFeedbackNoteDrafts((prev) => ({
                                        ...prev,
                                        [draftKey]: e.target.value,
                                      }))
                                    }
                                    maxLength={1000}
                                    placeholder={t('analytics.feedback.teacherNotePlaceholder')}
                                    className="md:col-span-7 px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white text-slate-800"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => handleUpdateQuestionReport(rep)}
                                    disabled={isSaving}
                                    className="md:col-span-2 px-3 py-2 text-xs font-semibold bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white rounded-lg transition-colors whitespace-nowrap"
                                  >
                                    {isSaving
                                      ? t('analytics.feedback.savingStatusBtn')
                                      : t('analytics.feedback.saveStatusBtn')}
                                  </button>
                                </div>
                              ) : (
                                rep.teacher_note && (
                                  <p className="text-xs text-slate-600">
                                    <span className="font-semibold">{t('attemptReview.reportIssue.teacherReply')} </span>
                                    {rep.teacher_note}
                                  </p>
                                )
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Teacher Read-Only Notice */}
              {!isAdmin && (
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-blue-700 shrink-0" />
                  <span>{t('analytics.readOnlyNotice')}</span>
                </div>
              )}

              {/* Attempts Table */}
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display text-base font-bold text-slate-900">
                    {t('analytics.attemptsTableTitle')}
                  </h3>
                  {resultsData.proctoringConfig && (
                    <span className="text-xs text-slate-500">
                      {t('examWorkspace.proctoring.penaltyRuleText', {
                        free: resultsData.proctoringConfig.freeWarnings,
                        next: resultsData.proctoringConfig.freeWarnings + 1,
                        penalty: resultsData.proctoringConfig.penaltyPerViolation,
                      })}
                    </span>
                  )}
                </div>
                {resultsData.attempts.length === 0 ? (
                  <div className="p-8 text-center text-sm text-slate-500">
                    {t('analytics.noAttemptsForExam')}
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                          <th className="py-3 px-4">{t('analytics.columns.student')}</th>
                          <th className="py-3 px-4">{t('analytics.columns.status')}</th>
                          <th className="py-3 px-4 text-right">{t('analytics.columns.originalScore')}</th>
                          <th className="py-3 px-4">{t('analytics.columns.violations')}</th>
                          <th className="py-3 px-4 text-right">{t('analytics.columns.penalty')}</th>
                          <th className="py-3 px-4 text-right">{t('analytics.columns.finalScore')}</th>
                          <th className="py-3 px-4">{t('analytics.columns.submittedAt')}</th>
                          <th className="py-3 px-4 text-right">{t('analytics.columns.actions')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 text-sm">
                        {resultsData.attempts.map((a) => {
                          const orig10 =
                            a.original_score_10 !== undefined && a.original_score_10 !== null
                              ? a.original_score_10
                              : a.raw_score !== undefined && a.raw_score !== null && a.max_score > 0
                                ? Number(((a.raw_score / a.max_score) * 10).toFixed(2))
                                : a.score !== null && a.max_score > 0
                                  ? Number(((a.score / a.max_score) * 10).toFixed(2))
                                  : null;
                          const final10 =
                            a.final_score_10 !== undefined && a.final_score_10 !== null
                              ? a.final_score_10
                              : a.score !== null && a.max_score > 0
                                ? Number(((a.score / a.max_score) * 10).toFixed(2))
                                : null;
                          const rawScoreDisplay =
                            a.raw_score !== undefined && a.raw_score !== null ? a.raw_score : a.score;
                          const penaltyPoints = Number(a.penalty_points || 0);
                          const isWaived = Number(a.penalty_waived || 0) === 1;
                          const isAdjusted = Number(a.admin_adjusted || 0) === 1;
                          const totalViolations = Math.max(Number(a.violation_count || 0), Number(a.focus_warnings || 0));
                          const isFlagged = Number(a.is_flagged || 0) === 1;
                          const studentLogCount = resultsData.behaviorLogs.filter((l) => l.attempt_id === a.id).length;
                          return (
                            <tr key={a.id} className="hover:bg-slate-50/70">
                              <td className="py-3 px-4">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <p className="font-medium text-slate-900">{a.full_name}</p>
                                  {isFlagged && (
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-red-50 border border-red-200 text-[11px] font-semibold text-red-700">
                                      <ShieldAlert className="w-3 h-3" />
                                      <span>{t('analytics.flaggedBadge')}</span>
                                    </span>
                                  )}
                                  {isAdjusted && (
                                    <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-blue-50 border border-blue-200 text-[11px] font-semibold text-blue-700">
                                      {t('analytics.adminAdjustedBadge')}
                                    </span>
                                  )}
                                </div>
                                <p className="text-xs font-mono text-slate-500">
                                  {a.username}
                                  {a.class_names ? ` · ${t('analytics.classNamesPrefix', { names: a.class_names })}` : ''}
                                </p>
                              </td>
                              <td className="py-3 px-4 text-xs">
                                {a.status === 'in_progress'
                                  ? t('analytics.statusInProgress')
                                  : a.status === 'expired'
                                    ? t('analytics.statusExpired')
                                    : t('analytics.statusSubmitted')}
                              </td>
                              <td className="py-3 px-4 text-right">
                                {orig10 !== null ? (
                                  <div>
                                    <p className="font-mono font-semibold text-slate-800 tabular-nums">
                                      {orig10.toFixed(2)}
                                    </p>
                                    <p className="text-[11px] font-mono text-slate-500 tabular-nums">
                                      {rawScoreDisplay !== null ? `${rawScoreDisplay}/${a.max_score}` : ''}
                                    </p>
                                  </div>
                                ) : (
                                  <span className="font-mono text-slate-400">{t('common.notAvailableDash')}</span>
                                )}
                              </td>
                              <td className="py-3 px-4 text-xs">
                                <button
                                  type="button"
                                  onClick={() => setViolationModalAttempt(a)}
                                  className="inline-flex flex-wrap items-center gap-1.5 text-left group"
                                  title={t('analytics.violationDetailModal.title')}
                                >
                                  <span
                                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border font-mono tabular-nums transition-colors ${
                                      isFlagged
                                        ? 'bg-red-50 border-red-200 text-red-700 font-semibold group-hover:bg-red-100'
                                        : totalViolations > 0
                                          ? 'bg-amber-50 border-amber-200 text-amber-800 font-semibold group-hover:bg-amber-100'
                                          : 'bg-slate-50 border-slate-200 text-slate-600 group-hover:bg-slate-100'
                                    }`}
                                  >
                                    <span>{totalViolations}</span>
                                  </span>
                                  <span className="text-[11px] font-medium text-blue-700 group-hover:underline whitespace-nowrap">
                                    {t('analytics.viewViolationsBtn', {
                                      count: Math.max(studentLogCount, totalViolations),
                                    })}
                                  </span>
                                </button>
                                <p className="text-[11px] font-mono text-slate-500 tabular-nums mt-1">
                                  {t('analytics.tabCount', { count: a.focus_warnings || 0 })} ·{' '}
                                  {t('analytics.netCount', { count: a.offline_events || 0 })}
                                </p>
                              </td>
                              <td className="py-3 px-4 text-right font-mono tabular-nums">
                                {a.status === 'in_progress' ? (
                                  <span className="text-slate-400">{t('common.notAvailableDash')}</span>
                                ) : isWaived ? (
                                  <span className="inline-flex px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-[11px] font-sans font-semibold text-emerald-700 whitespace-nowrap">
                                    {t('analytics.penaltyWaivedBadge')}
                                  </span>
                                ) : penaltyPoints > 0 ? (
                                  <span className="font-semibold text-red-700">-{penaltyPoints}</span>
                                ) : (
                                  <span className="text-slate-500">0</span>
                                )}
                              </td>
                              <td className="py-3 px-4 text-right">
                                {final10 !== null ? (
                                  <div>
                                    <p
                                      className={`font-mono font-bold tabular-nums ${
                                        final10 >= (resultsData.summary.pass_threshold ?? resultsData.exam.pass_score ?? 5)
                                          ? 'text-emerald-700'
                                          : 'text-red-700'
                                      }`}
                                    >
                                      {final10.toFixed(2)}
                                    </p>
                                    <p className="text-[11px] font-mono text-slate-500 tabular-nums">
                                      {a.score !== null ? `${a.score}/${a.max_score}` : ''}
                                    </p>
                                  </div>
                                ) : (
                                  <span className="font-mono text-slate-400">{t('common.notAvailableDash')}</span>
                                )}
                              </td>
                              <td className="py-3 px-4 text-xs font-mono text-slate-500 tabular-nums">
                                {a.submitted_at ? formatDateTime(a.submitted_at) : t('common.notAvailableDash')}
                              </td>
                              <td className="py-3 px-4 text-right">
                                <div className="inline-flex items-center justify-end gap-2.5">
                                  <button
                                    type="button"
                                    onClick={() => onReviewAttempt(a.id)}
                                    className="text-xs font-medium text-blue-700 hover:underline inline-flex items-center gap-1 whitespace-nowrap"
                                  >
                                    <Eye className="w-3.5 h-3.5" />
                                    <span>{t('analytics.detailBtn')}</span>
                                  </button>
                                  {isAdmin && a.status !== 'in_progress' && (
                                    <button
                                      type="button"
                                      onClick={() => handleSelectAttemptForAdminAdjust(a)}
                                      className="text-xs font-medium text-slate-700 hover:text-blue-700 hover:underline inline-flex items-center gap-1 whitespace-nowrap"
                                    >
                                      <SlidersHorizontal className="w-3.5 h-3.5" />
                                      <span>{t('analytics.adjustBtn')}</span>
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Behavior Logs Panel */}
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-600" />
                    <h3 className="font-display text-base font-bold text-slate-900">
                      {t('analytics.behaviorLogsTitle')}
                    </h3>
                  </div>
                </div>
                {resultsData.behaviorLogs.length === 0 ? (
                  <div className="p-6 text-sm text-slate-500">{t('analytics.behaviorEmpty')}</div>
                ) : (
                  <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
                    {resultsData.behaviorLogs.map((log) => (
                      <div key={log.id} className="px-6 py-3 flex items-center justify-between gap-4 text-xs">
                        <div>
                          <span className="font-semibold text-slate-900">{log.full_name}</span>
                          <span className="text-slate-400 mx-1.5">·</span>
                          <span className="font-medium text-amber-800">
                            {t(`analytics.events.${log.event_type}`, { defaultValue: log.event_type })}
                          </span>
                          {Number(log.duration_sec || 0) > 0 && (
                            <span className="ml-2 px-1.5 py-0.5 rounded bg-slate-100 font-mono text-slate-700">
                              {t('analytics.durationSec', { sec: log.duration_sec })}
                            </span>
                          )}
                          {log.details && <span className="text-slate-600 ml-2">({log.details})</span>}
                        </div>
                        <span className="font-mono text-slate-500 tabular-nums shrink-0">
                          {formatDateTime(log.created_at)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Exam Audit Logs (visible to Teacher & Admin) */}
              {resultsData.auditLogs && resultsData.auditLogs.length > 0 && (
                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-6 py-4 border-b border-slate-200 flex items-center gap-2">
                    <History className="w-4 h-4 text-blue-700" />
                    <h3 className="font-display text-base font-bold text-slate-900">
                      {t('attemptReview.auditLogTitle')}
                    </h3>
                  </div>
                  <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
                    {resultsData.auditLogs.map((entry) => (
                      <div key={entry.id} className="px-6 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                        <div className="space-y-0.5">
                          <p className="font-semibold text-slate-900">
                            #{entry.attempt_id} ·{' '}
                            {t(`attemptReview.auditActions.${entry.action}`, { defaultValue: entry.action })}
                            {entry.old_score_10 !== null && entry.new_score_10 !== null && (
                              <span className="ml-2 font-mono text-blue-700">
                                ({entry.old_score_10} → {entry.new_score_10})
                              </span>
                            )}
                          </p>
                          <p className="text-slate-600">{t('attemptReview.auditReason', { reason: entry.reason })}</p>
                        </div>
                        <span className="text-slate-500 font-mono shrink-0">
                          {t('attemptReview.auditByMeta', {
                            name: entry.admin_name || entry.admin_username || 'Admin',
                            username: entry.admin_username || 'admin',
                            time: formatDateTime(entry.created_at),
                          })}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Admin-Only Result Adjustment Panel */}
              {isAdmin && (
                <div
                  ref={adminPanelRef}
                  className="bg-white border border-slate-200 rounded-xl overflow-hidden"
                >
                  <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-start gap-2.5">
                      <SlidersHorizontal className="w-5 h-5 text-blue-700 mt-0.5 shrink-0" />
                      <div>
                        <h3 className="font-display text-base font-bold text-slate-900">
                          {t('analytics.adminAdjustPanel.title')}
                        </h3>
                        <p className="text-xs text-slate-600 mt-0.5">
                          {t('analytics.adminAdjustPanel.subtitle')}
                        </p>
                      </div>
                    </div>
                    <div className="inline-flex rounded-lg border border-slate-200 p-0.5 bg-slate-50 shrink-0 self-start sm:self-auto">
                      <button
                        type="button"
                        onClick={() => setAdminScope('current')}
                        className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                          adminScope === 'current'
                            ? 'bg-white text-blue-700 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {t('analytics.adminAdjustPanel.scopeCurrentExam')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setAdminScope('all')}
                        className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                          adminScope === 'all'
                            ? 'bg-white text-blue-700 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {t('analytics.adminAdjustPanel.scopeAllExams')}
                      </button>
                    </div>
                  </div>

                  <div className="p-6 space-y-5">
                    {adminAdjustError && (
                      <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                        {adminAdjustError}
                      </div>
                    )}
                    {adminAdjustNotice && (
                      <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
                        {adminAdjustNotice}
                      </div>
                    )}

                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        loadAdminAttempts(adminScope, adminSearch);
                      }}
                      className="flex flex-col sm:flex-row gap-2.5"
                    >
                      <div className="relative flex-1">
                        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                        <input
                          type="text"
                          value={adminSearch}
                          onChange={(e) => setAdminSearch(e.target.value)}
                          placeholder={t('analytics.adminAdjustPanel.searchPlaceholder')}
                          className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                        />
                      </div>
                      <button
                        type="submit"
                        className="px-4 py-2 text-sm font-medium bg-slate-900 hover:bg-slate-800 text-white rounded-lg whitespace-nowrap shrink-0"
                      >
                        {t('analytics.adminAdjustPanel.searchBtn')}
                      </button>
                    </form>

                    {adminAttemptsLoading ? (
                      <p className="text-sm text-slate-500 py-4">{t('common.loading')}</p>
                    ) : (
                      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                        {/* Left: Attempts list */}
                        <div className="lg:col-span-5 border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-[460px] overflow-y-auto">
                          {!adminAttemptsData || adminAttemptsData.attempts.length === 0 ? (
                            <p className="p-6 text-xs text-slate-500 text-center">
                              {t('analytics.adminAdjustPanel.empty')}
                            </p>
                          ) : (
                            adminAttemptsData.attempts.map((item) => {
                              const isSelected = item.id === selectedAdminAttemptId;
                              const f10 =
                                item.final_score_10 !== undefined && item.final_score_10 !== null
                                  ? item.final_score_10
                                  : item.score !== null && item.max_score > 0
                                    ? Number(((item.score / item.max_score) * 10).toFixed(2))
                                    : null;
                              const pen = Number(item.penalty_points || 0);
                              const waived = Number(item.penalty_waived || 0) === 1;
                              return (
                                <button
                                  key={item.id}
                                  type="button"
                                  onClick={() => {
                                    setSelectedAdminAttemptId(item.id);
                                    setAdminAdjustError('');
                                    setConfirmDeleteAdminAttempt(false);
                                  }}
                                  className={`w-full text-left px-4 py-3 transition-colors ${
                                    isSelected ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                                  }`}
                                >
                                  <div className="flex items-start justify-between gap-2">
                                    <div className="min-w-0">
                                      <p className="text-sm font-semibold text-slate-900 truncate">
                                        #{item.id} · {item.full_name}
                                      </p>
                                      <p className="text-xs text-slate-500 truncate">
                                        {item.username}
                                        {item.exam_title ? ` · ${item.exam_title}` : ''}
                                      </p>
                                    </div>
                                    <span className="font-mono text-sm font-bold text-slate-900 tabular-nums shrink-0">
                                      {f10 !== null ? f10.toFixed(2) : t('common.notAvailableDash')}
                                    </span>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-2 mt-1.5 text-[11px]">
                                    <span className="font-mono text-slate-600">
                                      {t('attemptReview.violationsCountNote', { count: item.violation_count || 0 })}
                                    </span>
                                    {waived ? (
                                      <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 font-medium">
                                        {t('analytics.penaltyWaivedBadge')}
                                      </span>
                                    ) : pen > 0 ? (
                                      <span className="px-1.5 py-0.5 rounded bg-red-50 text-red-700 font-mono font-medium">
                                        -{pen}
                                      </span>
                                    ) : null}
                                    {Number(item.admin_adjusted || 0) === 1 && (
                                      <span className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 font-medium">
                                        {t('analytics.adminAdjustedBadge')}
                                      </span>
                                    )}
                                  </div>
                                </button>
                              );
                            })
                          )}
                        </div>

                        {/* Right: Selected attempt actions & logs */}
                        <div className="lg:col-span-7 border border-slate-200 rounded-xl p-5 space-y-5">
                          {!selectedAdminAttempt ? (
                            <p className="text-xs text-slate-500 text-center py-8">
                              {t('analytics.adminAdjustPanel.selectPrompt')}
                            </p>
                          ) : (
                            <>
                              <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-100">
                                <div>
                                  <p className="font-display text-base font-bold text-slate-900">
                                    #{selectedAdminAttempt.id} · {selectedAdminAttempt.full_name} (
                                    <span className="font-mono text-xs">{selectedAdminAttempt.username}</span>)
                                  </p>
                                  <p className="text-xs text-slate-500 mt-0.5">
                                    {selectedAdminAttempt.exam_title || resultsData.exam.title} ·{' '}
                                    {selectedAdminAttempt.submitted_at
                                      ? formatDateTime(selectedAdminAttempt.submitted_at)
                                      : t('analytics.statusInProgress')}
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => onReviewAttempt(selectedAdminAttempt.id)}
                                  className="px-2.5 py-1.5 text-xs font-medium border border-slate-200 rounded-lg text-blue-700 hover:bg-blue-50 inline-flex items-center gap-1"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                  <span>{t('analytics.detailBtn')}</span>
                                </button>
                              </div>

                              <div className="grid grid-cols-3 gap-3">
                                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                                  <p className="text-[11px] text-slate-500">
                                    {t('attemptReview.originalScoreLabel')}
                                  </p>
                                  <p className="font-mono text-lg font-bold text-slate-900 tabular-nums mt-0.5">
                                    {selectedAdminAttempt.original_score_10 !== undefined &&
                                    selectedAdminAttempt.original_score_10 !== null
                                      ? selectedAdminAttempt.original_score_10.toFixed(2)
                                      : t('common.notAvailableDash')}
                                  </p>
                                </div>
                                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                                  <p className="text-[11px] text-slate-500">
                                    {t('attemptReview.penaltyScoreLabel')}
                                  </p>
                                  <p className="font-mono text-lg font-bold text-red-700 tabular-nums mt-0.5">
                                    {Number(selectedAdminAttempt.penalty_waived || 0) === 1
                                      ? t('analytics.penaltyWaivedBadge')
                                      : Number(selectedAdminAttempt.penalty_points || 0) > 0
                                        ? `-${selectedAdminAttempt.penalty_points}`
                                        : '0'}
                                  </p>
                                </div>
                                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                                  <p className="text-[11px] text-slate-500">
                                    {t('attemptReview.finalScoreLabel')}
                                  </p>
                                  <p className="font-mono text-lg font-bold text-blue-700 tabular-nums mt-0.5">
                                    {selectedAdminAttempt.final_score_10 !== undefined &&
                                    selectedAdminAttempt.final_score_10 !== null
                                      ? selectedAdminAttempt.final_score_10.toFixed(2)
                                      : t('common.notAvailableDash')}
                                  </p>
                                </div>
                              </div>

                              {/* Mandatory Reason */}
                              <div>
                                <label
                                  htmlFor="admin-adjust-reason"
                                  className="block text-xs font-semibold text-slate-700 mb-1"
                                >
                                  {t('analytics.adminAdjustPanel.reasonLabel')}
                                </label>
                                <textarea
                                  id="admin-adjust-reason"
                                  rows={2}
                                  value={adminAdjustReason}
                                  onChange={(e) => setAdminAdjustReason(e.target.value)}
                                  placeholder={t('analytics.adminAdjustPanel.reasonPlaceholder')}
                                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                                />
                              </div>

                              {/* Controls */}
                              <div className="space-y-3">
                                <div className="flex flex-col sm:flex-row sm:items-end gap-2.5">
                                  <div className="flex-1">
                                    <label
                                      htmlFor="admin-new-score-input"
                                      className="block text-xs font-medium text-slate-600 mb-1"
                                    >
                                      {t('analytics.adminAdjustPanel.newScoreLabel')}
                                    </label>
                                    <input
                                      id="admin-new-score-input"
                                      type="number"
                                      min={0}
                                      max={10}
                                      step={0.25}
                                      value={adminNewScoreInput}
                                      onChange={(e) => setAdminNewScoreInput(e.target.value)}
                                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                                    />
                                  </div>
                                  <button
                                    type="button"
                                    disabled={adminAdjustBusy}
                                    onClick={() => handleAdminAdjust('set_score')}
                                    className="px-4 py-2 text-xs sm:text-sm font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg disabled:opacity-60 whitespace-nowrap"
                                  >
                                    {t('analytics.adminAdjustPanel.setScoreBtn')}
                                  </button>
                                </div>

                                <div className="flex flex-wrap items-center gap-2 pt-1">
                                  {Number(selectedAdminAttempt.penalty_waived || 0) === 1 ? (
                                    <button
                                      type="button"
                                      disabled={adminAdjustBusy}
                                      onClick={() => handleAdminAdjust('restore_penalty')}
                                      className="px-3 py-1.5 text-xs font-medium border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 rounded-lg inline-flex items-center gap-1.5 disabled:opacity-60"
                                    >
                                      <RotateCcw className="w-3.5 h-3.5" />
                                      <span>{t('analytics.adminAdjustPanel.restorePenaltyBtn')}</span>
                                    </button>
                                  ) : Number(selectedAdminAttempt.penalty_points || 0) > 0 ? (
                                    <button
                                      type="button"
                                      disabled={adminAdjustBusy}
                                      onClick={() => handleAdminAdjust('waive_penalty')}
                                      className="px-3 py-1.5 text-xs font-medium border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 rounded-lg inline-flex items-center gap-1.5 disabled:opacity-60"
                                    >
                                      <Check className="w-3.5 h-3.5" />
                                      <span>{t('analytics.adminAdjustPanel.waivePenaltyBtn')}</span>
                                    </button>
                                  ) : null}

                                  <button
                                    type="button"
                                    disabled={adminAdjustBusy}
                                    onClick={handleAdminRegrade}
                                    className="px-3 py-1.5 text-xs font-medium border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 rounded-lg inline-flex items-center gap-1.5 disabled:opacity-60"
                                  >
                                    <RefreshCw className="w-3.5 h-3.5" />
                                    <span>{t('analytics.adminAdjustPanel.regradeBtn')}</span>
                                  </button>

                                  <button
                                    type="button"
                                    disabled={adminAdjustBusy}
                                    onClick={() => {
                                      if (adminAdjustReason.trim().length < 3) {
                                        setAdminAdjustError(t('analytics.adminAdjustPanel.reasonRequiredError'));
                                        return;
                                      }
                                      setAdminAdjustError('');
                                      setConfirmDeleteAdminAttempt(true);
                                    }}
                                    className="px-3 py-1.5 text-xs font-medium border border-red-200 bg-white hover:bg-red-50 text-red-700 rounded-lg inline-flex items-center gap-1.5 disabled:opacity-60 ml-auto"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                    <span>{t('analytics.adminAdjustPanel.deleteAttemptBtn')}</span>
                                  </button>
                                </div>
                              </div>

                              {/* Violation Logs & Audit Logs for selected attempt */}
                              <div className="space-y-3 pt-2 border-t border-slate-100">
                                {(() => {
                                  const attemptLogs = (adminAttemptsData?.behaviorLogs || []).filter(
                                    (l) => l.attempt_id === selectedAdminAttempt.id
                                  );
                                  return (
                                    <div>
                                      <p className="text-xs font-semibold text-slate-700 mb-1.5">
                                        {t('analytics.adminAdjustPanel.violationLogsHeading', {
                                          count: attemptLogs.length,
                                        })}
                                      </p>
                                      {attemptLogs.length === 0 ? (
                                        <p className="text-xs text-slate-500">
                                          {t('analytics.violationDetailModal.empty')}
                                        </p>
                                      ) : (
                                        <div className="max-h-36 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
                                          {attemptLogs.map((l) => (
                                            <div
                                              key={l.id}
                                              className="px-3 py-2 text-xs flex items-center justify-between gap-2"
                                            >
                                              <span className="font-medium text-amber-800">
                                                {t(`analytics.events.${l.event_type}`, {
                                                  defaultValue: l.event_type,
                                                })}
                                                {l.details ? (
                                                  <span className="text-slate-500 font-normal ml-1.5">
                                                    ({l.details})
                                                  </span>
                                                ) : null}
                                              </span>
                                              <span className="font-mono text-slate-500 tabular-nums shrink-0">
                                                {formatDateTime(l.created_at)}
                                              </span>
                                            </div>
                                          ))}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })()}

                                {(() => {
                                  const attemptAudits = (adminAttemptsData?.auditLogs || []).filter(
                                    (a) => a.attempt_id === selectedAdminAttempt.id
                                  );
                                  return (
                                    <div>
                                      <p className="text-xs font-semibold text-slate-700 mb-1.5">
                                        {t('analytics.adminAdjustPanel.auditLogsHeading')}
                                      </p>
                                      {attemptAudits.length === 0 ? (
                                        <p className="text-xs text-slate-500">
                                          {t('analytics.adminAdjustPanel.auditLogsEmpty')}
                                        </p>
                                      ) : (
                                        <div className="max-h-40 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
                                          {attemptAudits.map((entry) => (
                                            <div key={entry.id} className="px-3 py-2 text-xs space-y-0.5">
                                              <div className="flex items-center justify-between gap-2">
                                                <span className="font-semibold text-slate-900">
                                                  {t(`attemptReview.auditActions.${entry.action}`, {
                                                    defaultValue: entry.action,
                                                  })}
                                                </span>
                                                {entry.old_score_10 !== null && entry.new_score_10 !== null && (
                                                  <span className="font-mono text-blue-700">
                                                    {entry.old_score_10} → {entry.new_score_10}
                                                  </span>
                                                )}
                                              </div>
                                              <p className="text-slate-600">
                                                {t('attemptReview.auditReason', { reason: entry.reason })}
                                              </p>
                                              <p className="text-[11px] text-slate-400">
                                                {t('attemptReview.auditByMeta', {
                                                  name: entry.admin_name || entry.admin_username || 'Admin',
                                                  username: entry.admin_username || 'admin',
                                                  time: formatDateTime(entry.created_at),
                                                })}
                                              </p>
                                            </div>
                                          ))}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })()}
                              </div>
                            </>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Per-Student Violation Detail Modal */}
              {violationModalAttempt && (
                <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
                  <div className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full max-h-[85vh] flex flex-col">
                    <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
                      <div>
                        <h3 className="font-display text-base font-bold text-slate-900">
                          {t('analytics.violationDetailModal.title')}
                        </h3>
                        <p className="text-xs text-slate-600 mt-0.5">
                          {t('analytics.violationDetailModal.studentSummary', {
                            name: violationModalAttempt.full_name,
                            username: violationModalAttempt.username,
                            count: Math.max(
                              Number(violationModalAttempt.violation_count || 0),
                              Number(violationModalAttempt.focus_warnings || 0)
                            ),
                          })}
                        </p>
                        {Number(violationModalAttempt.is_flagged || 0) === 1 && (
                          <span className="inline-flex items-center gap-1 mt-1.5 px-2 py-0.5 rounded bg-red-50 border border-red-200 text-[11px] font-semibold text-red-700">
                            <ShieldAlert className="w-3 h-3" />
                            <span>{t('analytics.violationDetailModal.flaggedNote')}</span>
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => setViolationModalAttempt(null)}
                        className="p-1 text-slate-400 hover:text-slate-700"
                      >
                        <X className="w-5 h-5" />
                      </button>
                    </div>

                    <div className="p-6 overflow-y-auto flex-1 space-y-4">
                      {(() => {
                        const attemptLogs = resultsData.behaviorLogs.filter(
                          (l) => l.attempt_id === violationModalAttempt.id
                        );
                        const breakdownItems: Array<{ key: string; count: number }> = [
                          {
                            key: 'fullscreen_exit',
                            count:
                              violationModalAttempt.fullscreen_exit_count ??
                              attemptLogs.filter((l) => l.event_type === 'fullscreen_exit').length,
                          },
                          {
                            key: 'tab_switch',
                            count:
                              violationModalAttempt.tab_switch_count ??
                              attemptLogs.filter((l) => l.event_type === 'tab_switch').length,
                          },
                          {
                            key: 'window_blur',
                            count:
                              violationModalAttempt.window_blur_count ??
                              attemptLogs.filter((l) => l.event_type === 'window_blur').length,
                          },
                          {
                            key: 'copy_attempt',
                            count:
                              violationModalAttempt.copy_attempt_count ??
                              attemptLogs.filter((l) => l.event_type === 'copy_attempt').length,
                          },
                          {
                            key: 'paste_attempt',
                            count:
                              violationModalAttempt.paste_attempt_count ??
                              attemptLogs.filter((l) => l.event_type === 'paste_attempt').length,
                          },
                          {
                            key: 'context_menu',
                            count:
                              violationModalAttempt.context_menu_count ??
                              attemptLogs.filter((l) => l.event_type === 'context_menu').length,
                          },
                          {
                            key: 'offline',
                            count:
                              violationModalAttempt.offline_events ??
                              attemptLogs.filter((l) => l.event_type === 'offline').length,
                          },
                        ];
                        return (
                          <>
                            <div className="flex flex-wrap gap-2">
                              {breakdownItems.map((b) => (
                                <span
                                  key={b.key}
                                  className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium inline-flex items-center gap-1.5 ${
                                    b.count > 0
                                      ? 'bg-amber-50 border-amber-200 text-amber-900'
                                      : 'bg-slate-50 border-slate-200 text-slate-500'
                                  }`}
                                >
                                  <span>{t(`analytics.events.${b.key}`, { defaultValue: b.key })}:</span>
                                  <span className="font-mono font-bold tabular-nums">{b.count}</span>
                                </span>
                              ))}
                            </div>
                            {attemptLogs.length === 0 ? (
                              <p className="text-sm text-slate-500 text-center py-6">
                                {t('analytics.violationDetailModal.empty')}
                              </p>
                            ) : (
                              <table className="w-full text-left border-collapse text-xs">
                                <thead>
                                  <tr className="border-b border-slate-200 text-slate-500">
                                    <th className="py-2 pr-3 font-semibold">{t('analytics.violationDetailModal.typeCol')}</th>
                                    <th className="py-2 px-3 font-semibold">{t('analytics.violationDetailModal.timeCol')}</th>
                                    <th className="py-2 px-3 font-semibold">{t('analytics.violationDetailModal.durationCol')}</th>
                                    <th className="py-2 pl-3 font-semibold">{t('analytics.violationDetailModal.detailCol')}</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                  {attemptLogs.map((log) => (
                                    <tr key={log.id}>
                                      <td className="py-2.5 pr-3 font-medium text-amber-800 whitespace-nowrap">
                                        {t(`analytics.events.${log.event_type}`, { defaultValue: log.event_type })}
                                      </td>
                                      <td className="py-2.5 px-3 font-mono text-slate-600 tabular-nums whitespace-nowrap">
                                        {formatDateTime(log.created_at)}
                                      </td>
                                      <td className="py-2.5 px-3 font-mono text-slate-700 tabular-nums whitespace-nowrap">
                                        {Number(log.duration_sec || 0) > 0
                                          ? t('analytics.durationSec', { sec: log.duration_sec })
                                          : t('common.notAvailableDash')}
                                      </td>
                                      <td className="py-2.5 pl-3 text-slate-600">
                                        {log.details || t('common.notAvailableDash')}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            )}
                          </>
                        );
                      })()}
                    </div>

                    <div className="px-6 py-3.5 border-t border-slate-200 flex justify-end">
                      <button
                        type="button"
                        onClick={() => setViolationModalAttempt(null)}
                        className="px-4 py-2 text-sm font-medium border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50"
                      >
                        {t('analytics.violationDetailModal.closeBtn')}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </>
          ) : null}
        </div>
      )}

      {/* ---------------- CLASSES TAB ---------------- */}
      {activeTab === 'classes' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-6">
            <h2 className="font-display text-lg font-bold text-slate-900 mb-1">
              {t('classes.createSectionTitle')}
            </h2>
            <p className="text-sm text-slate-600 mb-4">
              {t('classes.createSectionSubtitle')}
            </p>
            <form onSubmit={handleCreateClass} className="space-y-3 max-w-3xl">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  type="text"
                  required
                  value={newClassName}
                  onChange={(e) => setNewClassName(e.target.value)}
                  placeholder={t('classes.namePlaceholder')}
                  className="px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                />
                <input
                  type="text"
                  value={newClassCode}
                  onChange={(e) => setNewClassCode(e.target.value.toUpperCase())}
                  placeholder={t('classes.codePlaceholder')}
                  className="px-3.5 py-2 text-sm font-mono uppercase border border-slate-300 rounded-lg"
                />
                <select
                  value={newClassSubjectId}
                  onChange={(e) => setNewClassSubjectId(e.target.value)}
                  className="px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">{t('classes.subjectOptional')}</option>
                  {subjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col sm:flex-row gap-3">
                <input
                  type="text"
                  value={newClassDescription}
                  onChange={(e) => setNewClassDescription(e.target.value)}
                  placeholder={t('classes.descPlaceholder')}
                  className="flex-1 px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                />
                <button
                  type="submit"
                  className="px-4 py-2 text-sm font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
                >
                  <Plus className="w-4 h-4" />
                  <span>{t('classes.createBtn')}</span>
                </button>
              </div>
              <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={newClassRequireApproval}
                  onChange={(e) => setNewClassRequireApproval(e.target.checked)}
                  className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                />
                <span>{t('classes.createRequireApproval')}</span>
              </label>
            </form>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h3 className="font-display text-base font-bold text-slate-900">
              {t('classes.listTitle', { count: classes.length })}
            </h3>
            <label className="inline-flex items-center gap-2 text-xs sm:text-sm text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={showArchivedClasses}
                onChange={(e) => setShowArchivedClasses(e.target.checked)}
                className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
              />
              <span>{t('classes.showArchived')}</span>
            </label>
          </div>

          {classes.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
              <Users className="w-8 h-8 text-slate-400 mx-auto mb-2" />
              {t('classes.emptyTeacher')}
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {classes.map((cls) => {
                const ownerOrAdmin =
                  currentUser.role === 'admin' ||
                  (currentUser.role === 'teacher' &&
                    (Boolean(cls.is_owner) || cls.teacher_id === currentUser.id));
                const isShared = currentUser.role !== 'admin' && cls.is_owner === false;
                return (
                  <div
                    key={cls.id}
                    onClick={() => onOpenClass(cls)}
                    className={`bg-white border rounded-xl p-5 flex flex-col justify-between gap-4 cursor-pointer transition-colors ${
                      cls.is_archived === 1
                        ? 'border-amber-200 bg-amber-50/20 hover:border-amber-300'
                        : 'border-slate-200 hover:border-blue-300'
                    }`}
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="font-display text-base font-bold text-slate-900 truncate">
                              {cls.name}
                            </h3>
                            {cls.is_archived === 1 && (
                              <span className="px-2 py-0.5 text-[11px] font-medium bg-amber-100 text-amber-800 rounded">
                                {t('classes.archivedBadge')}
                              </span>
                            )}
                            {(cls.pending_count || 0) > 0 && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium bg-amber-100 text-amber-900 rounded">
                                <Clock className="w-3 h-3" />
                                <span>{t('classes.pendingBadge', { count: cls.pending_count })}</span>
                              </span>
                            )}
                            {isShared && (
                              <span className="px-2 py-0.5 text-[11px] font-medium bg-blue-50 text-blue-800 border border-blue-200 rounded">
                                {t('common.sharedFrom', { name: cls.teacher_name || t('common.otherTeacher') })} ·{' '}
                                {cls.permission === 'edit' ? t('common.canEdit') : t('common.viewOnly')}
                              </span>
                            )}
                          </div>
                          {cls.subject_name && (
                            <p className="text-xs text-slate-500 mt-0.5">{cls.subject_name}</p>
                          )}
                        </div>

                        {cls.code && (
                          <div className="flex items-center gap-1 shrink-0">
                            <span className="px-2 py-0.5 text-xs font-mono font-semibold bg-slate-100 text-slate-900 rounded">
                              {cls.code}
                            </span>
                            <button
                              type="button"
                              onClick={(e) => handleCopyClassCode(e, cls)}
                              className="p-1.5 text-slate-400 hover:text-blue-700 hover:bg-blue-50 rounded-md transition-colors"
                              title={t('classes.copyCode')}
                            >
                              {copiedClassId === cls.id ? (
                                <Check className="w-3.5 h-3.5 text-emerald-700" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 font-mono tabular-nums pt-1">
                        <span>{t('classes.membersCount', { count: cls.member_count ?? cls.members?.length ?? 0 })}</span>
                        <span>·</span>
                        <span>{t('classes.postsCount', { count: cls.post_count ?? 0 })}</span>
                        <span>·</span>
                        <span>{t('classes.examsCount', { count: cls.exam_count ?? 0 })}</span>
                      </div>
                    </div>

                    <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                      {cls.can_manage !== false || ownerOrAdmin ? (
                        <div className="flex items-center gap-1">
                          {cls.can_manage !== false && (
                            <>
                              <button
                                type="button"
                                onClick={(e) => openEditClassModal(e, cls)}
                                className="p-1.5 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded-lg"
                                title={t('classes.editTooltip')}
                              >
                                <Edit3 className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setConfirmArchiveClass(cls);
                                }}
                                className="p-1.5 text-slate-500 hover:text-amber-700 hover:bg-amber-50 rounded-lg"
                                title={cls.is_archived ? t('classes.restoreTooltip') : t('classes.archiveTooltip')}
                              >
                                {cls.is_archived ? (
                                  <ArchiveRestore className="w-4 h-4" />
                                ) : (
                                  <Archive className="w-4 h-4" />
                                )}
                              </button>
                            </>
                          )}
                          {ownerOrAdmin && (
                            <>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setShareTarget({
                                    type: 'class',
                                    id: cls.id,
                                    label: cls.name,
                                    inviteCode: cls.code,
                                    requireApproval: Boolean(cls.require_approval),
                                  });
                                }}
                                className="px-2 py-1 text-xs font-medium text-slate-600 hover:text-blue-700 hover:bg-blue-50 rounded-lg inline-flex items-center gap-1"
                                title={t('classes.shareTooltip')}
                              >
                                <Share2 className="w-3.5 h-3.5" />
                                {(cls.shared_count || 0) > 0 && (
                                  <span className="font-mono text-[11px]">{cls.shared_count}</span>
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openDeleteClassModal(cls);
                                }}
                                className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded-lg"
                                title={t('classes.deleteTooltip')}
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </>
                          )}
                        </div>
                      ) : (
                        <span />
                      )}

                      <div className="flex items-center gap-2 shrink-0">
                        {isShared && cls.is_shared !== false && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setLeaveTarget({
                                type: 'class',
                                id: cls.id,
                                label: cls.name,
                                ownerName: cls.teacher_name,
                              });
                            }}
                            className="px-3 py-1.5 text-xs sm:text-sm font-medium border border-rose-200 bg-white hover:bg-rose-50 hover:border-rose-300 text-rose-700 rounded-lg flex items-center gap-1.5 whitespace-nowrap"
                          >
                            <LogOut className="w-3.5 h-3.5" />
                            <span>{t('common.leaveShare')}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenClass(cls);
                          }}
                          className="px-3.5 py-1.5 text-xs sm:text-sm font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <span>{t('classes.openClass')}</span>
                          <ArrowRight className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Modal: Edit class */}
          {editingClass && (
            <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
              <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6 my-8 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="font-display text-lg font-bold text-slate-900">
                    {t('classes.editModal.title')}
                  </h3>
                  <button
                    type="button"
                    onClick={() => setEditingClass(null)}
                    className="p-1 text-slate-400 hover:text-slate-700"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <form onSubmit={handleSaveEditClass} className="space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {t('classes.editModal.nameLabel')}
                    </label>
                    <input
                      type="text"
                      required
                      value={editClassName}
                      onChange={(e) => setEditClassName(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {t('classes.editModal.codeLabel')}
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        required
                        value={editClassCode}
                        onChange={(e) => setEditClassCode(e.target.value.toUpperCase())}
                        className="flex-1 px-3 py-2 text-sm font-mono uppercase border border-slate-300 rounded-lg"
                      />
                      <button
                        type="button"
                        disabled={savingClassEdit}
                        onClick={() => setConfirmRegenerateCode(true)}
                        className="px-3 py-2 text-xs font-medium border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>{t('classes.editModal.regenerateCode')}</span>
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {t('classes.editModal.subjectLabel')}
                    </label>
                    <select
                      value={editClassSubjectId}
                      onChange={(e) => setEditClassSubjectId(e.target.value)}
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
                      {t('classes.editModal.descLabel')}
                    </label>
                    <textarea
                      rows={3}
                      value={editClassDesc}
                      onChange={(e) => setEditClassDesc(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                  <label className="flex items-start gap-2.5 p-3 rounded-lg border border-slate-200 bg-slate-50/70 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editClassRequireApproval}
                      onChange={(e) => setEditClassRequireApproval(e.target.checked)}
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
                      onClick={() => setEditingClass(null)}
                      className="px-4 py-2 text-sm font-medium border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50"
                    >
                      {t('common.cancel')}
                    </button>
                    <button
                      type="submit"
                      disabled={savingClassEdit}
                      className="px-4 py-2 text-sm font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg disabled:opacity-60"
                    >
                      {savingClassEdit ? t('common.saving') : t('classes.editModal.submit')}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}

          {/* Modal: Confirm regenerate class code */}
          <ConfirmDeleteDialog
            isOpen={Boolean(editingClass && confirmRegenerateCode)}
            tone="warning"
            icon={<RefreshCw className="w-5 h-5" />}
            title={t('classes.editModal.regenerateConfirmTitle')}
            question={t('classes.editModal.regenerateConfirmBody')}
            confirmLabel={t('classes.editModal.regenerateConfirmBtn')}
            executingLabel={t('confirmDelete.items.regenerateCodeExecuting')}
            onCancel={() => setConfirmRegenerateCode(false)}
            onConfirm={handleRegenerateClassCode}
          />

          {/* Modal: Archive / Restore class */}
          {confirmArchiveClass && (
            <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
              <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4">
                <h3 className="font-display text-lg font-bold text-slate-900">
                  {confirmArchiveClass.is_archived
                    ? t('classes.archiveModal.restoreTitle')
                    : t('classes.archiveModal.archiveTitle')}
                </h3>
                <p className="text-sm text-slate-600">
                  {confirmArchiveClass.is_archived
                    ? t('classes.archiveModal.restoreDesc', { name: confirmArchiveClass.name })
                    : t('classes.archiveModal.archiveDesc', { name: confirmArchiveClass.name })}
                </p>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    disabled={archivingClass}
                    onClick={() => setConfirmArchiveClass(null)}
                    className="px-4 py-2 text-sm font-medium border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50"
                  >
                    {t('common.cancel')}
                  </button>
                  <button
                    type="button"
                    disabled={archivingClass}
                    onClick={handleToggleArchiveClass}
                    className="px-4 py-2 text-sm font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg disabled:opacity-60"
                  >
                    {archivingClass ? t('common.processing') : t('common.confirm')}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Modal: Delete class */}
          <ConfirmDeleteDialog
            isOpen={Boolean(confirmDeleteClass)}
            maxWidthClass="max-w-lg"
            title={t('classes.deleteModal.title')}
            question={
              confirmDeleteClass
                ? `${t('classes.deleteModal.bodyPrefix')} "${confirmDeleteClass.name}"${t('classes.deleteModal.bodySuffix')}`
                : undefined
            }
            description={
              confirmDeleteClass ? (
                <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/30 p-3.5 space-y-2 text-xs text-red-900 dark:text-red-200">
                  <p className="font-semibold">{t('classes.deleteModal.impactHeading')}</p>
                  {loadingDeleteClassSummary && !deleteClassSummary ? (
                    <p>{t('classes.deleteModal.loadingSummary')}</p>
                  ) : (
                    <ul className="grid grid-cols-2 gap-1.5 font-mono">
                      <li>{t('classes.deleteModal.impactExams', { count: deleteClassSummary?.exam_count ?? confirmDeleteClass.exam_count ?? 0 })}</li>
                      <li>{t('classes.deleteModal.impactAssignments', { count: deleteClassSummary?.assignment_count ?? confirmDeleteClass.assignment_count ?? 0 })}</li>
                      <li>{t('classes.deleteModal.impactSubmissions', { count: deleteClassSummary?.submission_count ?? confirmDeleteClass.submission_count ?? 0 })}</li>
                      <li>{t('classes.deleteModal.impactAttempts', { count: deleteClassSummary?.attempt_count ?? confirmDeleteClass.attempt_count ?? 0 })}</li>
                    </ul>
                  )}
                </div>
              ) : undefined
            }
            secondaryAction={
              confirmDeleteClass
                ? {
                    label: t('classes.deleteModal.archiveInsteadBtn'),
                    icon: <Archive className="w-3.5 h-3.5" />,
                    onClick: () => {
                      const target = confirmDeleteClass;
                      setConfirmDeleteClass(null);
                      setConfirmArchiveClass(target);
                    },
                  }
                : undefined
            }
            error={deleteClassError}
            onCancel={() => setConfirmDeleteClass(null)}
            onConfirm={handleDeleteClass}
          />
        </div>
      )}

      {/* ---------------- MODALS: UPLOAD EXAM, EXAM BUILDER, DETAIL & SHARE ---------------- */}
      <ExamUploadWordExcelModal
        isOpen={showUploadExamModal}
        subjects={subjects}
        classes={classes.filter((c) => c.can_manage !== false)}
        onClose={() => setShowUploadExamModal(false)}
        onSaved={(msg) => {
          setShowUploadExamModal(false);
          setNotice(msg);
          loadAll();
        }}
      />

      <ExamBuilderModal
        isOpen={showExamBuilder}
        editingExamId={editingExamId}
        subjects={subjects}
        classes={classes.filter((c) => c.can_manage !== false)}
        onClose={() => {
          setShowExamBuilder(false);
          setEditingExamId(null);
        }}
        onSaved={(msg) => {
          setNotice(msg);
          loadAll();
        }}
      />

      <ExamDetailModal
        examId={viewingExamId}
        canEdit={viewingExam ? canEditItem(viewingExam) : true}
        onClose={() => setViewingExamId(null)}
        onEdit={(id) => {
          setViewingExamId(null);
          setEditingExamId(id);
          setShowExamBuilder(true);
        }}
        onChanged={loadAll}
      />

      {shareTarget && (
        <ShareResourceModal
          isOpen={true}
          resourceType={shareTarget.type}
          resourceId={shareTarget.id}
          resourceLabel={shareTarget.label}
          inviteCode={shareTarget.inviteCode}
          requireApproval={shareTarget.requireApproval}
          onClose={() => setShareTarget(null)}
          onChanged={loadAll}
        />
      )}

      {leaveTarget && (
        <LeaveShareConfirmModal
          isOpen={true}
          resourceType={leaveTarget.type}
          resourceLabel={leaveTarget.label}
          ownerName={leaveTarget.ownerName}
          loading={leavingShare}
          onCancel={() => setLeaveTarget(null)}
          onConfirm={handleConfirmLeaveShare}
        />
      )}

      <ConfirmDeleteDialog
        isOpen={Boolean(confirmDeleteExamTarget)}
        title={t('confirmDelete.items.examTitle')}
        itemName={
          confirmDeleteExamTarget
            ? t('confirmDelete.items.examName', { name: confirmDeleteExamTarget.title })
            : undefined
        }
        warningText={t('confirmDelete.items.examDesc')}
        onCancel={() => setConfirmDeleteExamTarget(null)}
        onConfirm={async () => {
          if (!confirmDeleteExamTarget) return;
          await handleDeleteExam(confirmDeleteExamTarget.id);
        }}
      />

      <ConfirmDeleteDialog
        isOpen={confirmBulkExams && selectedExamIds.length > 0}
        title={t('confirmDelete.items.bulkExamsTitle')}
        itemName={t('confirmDelete.items.bulkExamsName', { count: selectedExamIds.length })}
        warningText={t('confirmDelete.items.bulkExamsDesc')}
        onCancel={() => setConfirmBulkExams(false)}
        onConfirm={handleBulkDeleteExams}
      />

      <ConfirmDeleteDialog
        isOpen={Boolean(confirmUnpublishExam)}
        tone="warning"
        title={t('confirmDelete.items.unpublishExamTitle')}
        question={
          confirmUnpublishExam
            ? t('confirmDelete.items.unpublishExamQuestion', { name: confirmUnpublishExam.title })
            : undefined
        }
        warningText={t('confirmDelete.items.unpublishExamDesc')}
        confirmLabel={t('confirmDelete.items.unpublishConfirmBtn')}
        executingLabel={t('confirmDelete.items.unpublishExecuting')}
        onCancel={() => setConfirmUnpublishExam(null)}
        onConfirm={async () => {
          if (!confirmUnpublishExam) return;
          await handleTogglePublish(confirmUnpublishExam, true);
        }}
      />

      <ConfirmDeleteDialog
        isOpen={Boolean(confirmDeleteAdminAttempt && selectedAdminAttempt)}
        question={
          selectedAdminAttempt
            ? t('analytics.adminAdjustPanel.confirmDeleteMsg', {
                id: selectedAdminAttempt.id,
                name: selectedAdminAttempt.full_name,
              })
            : undefined
        }
        onCancel={() => setConfirmDeleteAdminAttempt(false)}
        onConfirm={handleAdminDeleteAttempt}
      />
    </div>
  );
};
