import {
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Download,
  FileText,
  Paperclip,
  Plus,
  Send,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from '../i18n/index.tsx';
import { apiFetch, apiUpload, downloadWithAuth } from '../lib/api.ts';
import type { AssignmentSubmissionRow, ClassAssignment, User } from '../types.ts';
import { ConfirmDeleteDialog } from './ConfirmDeleteDialog.tsx';

interface ClassAssignmentsTabProps {
  classId: number;
  currentUser: User;
  canManage: boolean;
  onChanged: () => void;
}

function toIsoOrEmpty(localInput: string): string {
  if (!localInput.trim()) return '';
  const d = new Date(localInput);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString();
}

export const ClassAssignmentsTab: React.FC<ClassAssignmentsTabProps> = ({
  classId,
  currentUser,
  canManage,
  onChanged,
}) => {
  const { t, formatDateTime, translateError } = useTranslation();
  const [assignments, setAssignments] = useState<ClassAssignment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Create assignment modal
  const [showCreateModal, setShowCreateModal] = useState(false);
  const createFileRef = useRef<HTMLInputElement | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [dueAtInput, setDueAtInput] = useState('');
  const [maxScore, setMaxScore] = useState('10');
  const [attachmentFile, setAttachmentFile] = useState<File | null>(null);
  const [creating, setCreating] = useState(false);

  // Delete assignment confirm
  const [confirmDelete, setConfirmDelete] = useState<ClassAssignment | null>(null);

  // Student submit / resubmit modal
  const [submittingTarget, setSubmittingTarget] = useState<ClassAssignment | null>(null);
  const submitFileRef = useRef<HTMLInputElement | null>(null);
  const [submitText, setSubmitText] = useState('');
  const [submitFile, setSubmitFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Teacher submissions & grading modal
  const [gradingAssignment, setGradingAssignment] = useState<{
    id: number;
    title: string;
    max_score: number;
    due_at: string;
  } | null>(null);
  const [submissionRows, setSubmissionRows] = useState<AssignmentSubmissionRow[]>([]);
  const [loadingSubmissions, setLoadingSubmissions] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'all' | 'submitted' | 'missing' | 'late'>('all');
  const [gradeInputs, setGradeInputs] = useState<Record<number, { score: string; feedback: string }>>({});
  const [savingGradeId, setSavingGradeId] = useState<number | null>(null);

  const loadAssignments = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<{ assignments: ClassAssignment[] }>(
        `/api/classes/${classId}/assignments`
      );
      setAssignments(res.assignments);
    } catch (err) {
      setError(translateError(err, 'classes.assignments.errors.loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [classId, translateError]);

  useEffect(() => {
    loadAssignments();
  }, [loadAssignments]);

  const handleCreateAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError(t('classes.assignments.errors.needTitle'));
      return;
    }
    setCreating(true);
    setError('');
    setNotice('');
    try {
      const formData = new FormData();
      formData.append('title', title.trim());
      formData.append('description', description.trim());
      formData.append('due_at', toIsoOrEmpty(dueAtInput));
      formData.append('max_score', String(Number(maxScore) || 10));
      if (attachmentFile) {
        formData.append('file', attachmentFile);
      }
      await apiUpload<{ id: number }>(`/api/classes/${classId}/assignments`, formData);
      setShowCreateModal(false);
      setTitle('');
      setDescription('');
      setDueAtInput('');
      setMaxScore('10');
      setAttachmentFile(null);
      if (createFileRef.current) createFileRef.current.value = '';
      setNotice(t('classes.assignments.notices.created'));
      await loadAssignments();
      onChanged();
    } catch (err) {
      setError(translateError(err, 'classes.assignments.errors.createFailed'));
    } finally {
      setCreating(false);
    }
  };

  const handleDeleteAssignment = async () => {
    if (!confirmDelete) return;
    setError('');
    setNotice('');
    try {
      await apiFetch(`/api/classes/${classId}/assignments/${confirmDelete.id}`, {
        method: 'DELETE',
      });
      setNotice(t('classes.assignments.notices.deleted', { title: confirmDelete.title }));
      setConfirmDelete(null);
      await loadAssignments();
      onChanged();
    } catch (err) {
      const msg = translateError(err, 'classes.assignments.errors.deleteFailed');
      setError(msg);
      throw new Error(msg);
    }
  };

  const openSubmitModal = (assign: ClassAssignment) => {
    setSubmittingTarget(assign);
    setSubmitText(assign.my_submission?.text_content || '');
    setSubmitFile(null);
    if (submitFileRef.current) submitFileRef.current.value = '';
  };

  const handleSubmitAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!submittingTarget) return;
    if (!submitText.trim() && !submitFile && !submittingTarget.my_submission?.file_name) {
      setError(t('classes.assignments.errors.needAnswerOrFile'));
      return;
    }
    setSubmitting(true);
    setError('');
    setNotice('');
    try {
      const formData = new FormData();
      formData.append('text_content', submitText.trim());
      if (submitFile) {
        formData.append('file', submitFile);
      }
      const res = await apiUpload<{ ok: boolean; is_late: number }>(
        `/api/classes/${classId}/assignments/${submittingTarget.id}/submit`,
        formData
      );
      setSubmittingTarget(null);
      setNotice(
        res.is_late === 1
          ? t('classes.assignments.notices.submittedLate')
          : t('classes.assignments.notices.submitted')
      );
      await loadAssignments();
    } catch (err) {
      setError(translateError(err, 'classes.assignments.errors.submitFailed'));
    } finally {
      setSubmitting(false);
    }
  };

  const openGradingModal = async (assignId: number) => {
    setLoadingSubmissions(true);
    setGradingAssignment(null);
    setSubmissionRows([]);
    setStatusFilter('all');
    setError('');
    try {
      const res = await apiFetch<{
        assignment: { id: number; title: string; max_score: number; due_at: string };
        submissions: AssignmentSubmissionRow[];
      }>(`/api/classes/${classId}/assignments/${assignId}/submissions`);
      setGradingAssignment(res.assignment);
      setSubmissionRows(res.submissions);
      const map: Record<number, { score: string; feedback: string }> = {};
      for (const row of res.submissions) {
        if (row.submission_id) {
          map[row.submission_id] = {
            score: row.score !== null ? String(row.score) : '',
            feedback: row.feedback || '',
          };
        }
      }
      setGradeInputs(map);
    } catch (err) {
      setError(translateError(err, 'classes.assignments.errors.loadSubmissionsFailed'));
    } finally {
      setLoadingSubmissions(false);
    }
  };

  const handleSaveGrade = async (submissionId: number) => {
    if (!gradingAssignment) return;
    const entry = gradeInputs[submissionId] || { score: '', feedback: '' };
    setSavingGradeId(submissionId);
    setError('');
    try {
      await apiFetch(
        `/api/classes/${classId}/assignments/${gradingAssignment.id}/submissions/${submissionId}/grade`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            score: entry.score.trim() === '' ? null : Number(entry.score),
            feedback: entry.feedback.trim(),
          }),
        }
      );
      setNotice(t('classes.assignments.notices.gradeSaved'));
      // Refresh rows quietly
      const res = await apiFetch<{
        assignment: { id: number; title: string; max_score: number; due_at: string };
        submissions: AssignmentSubmissionRow[];
      }>(`/api/classes/${classId}/assignments/${gradingAssignment.id}/submissions`);
      setSubmissionRows(res.submissions);
      await loadAssignments();
    } catch (err) {
      setError(translateError(err, 'classes.assignments.errors.saveGradeFailed'));
    } finally {
      setSavingGradeId(null);
    }
  };

  const filteredSubmissions = useMemo(() => {
    if (statusFilter === 'all') return submissionRows;
    return submissionRows.filter((r) => r.status === statusFilter);
  }, [submissionRows, statusFilter]);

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
            {t('classes.assignments.title', { count: assignments.length })}
          </h3>
          <p className="text-xs text-slate-500">
            {canManage ? t('classes.assignments.subtitleTeacher') : t('classes.assignments.subtitleStudent')}
          </p>
        </div>

        {canManage && (
          <button
            type="button"
            onClick={() => setShowCreateModal(true)}
            className="px-4 py-2 text-sm font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg flex items-center gap-2 whitespace-nowrap self-start sm:self-auto"
          >
            <Plus className="w-4 h-4" />
            <span>{t('classes.assignments.createBtn')}</span>
          </button>
        )}
      </div>

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-sm text-slate-600">
          {t('classes.assignments.loading')}
        </div>
      ) : assignments.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
          <FileText className="w-8 h-8 text-slate-400 mx-auto mb-2" />
          {t('classes.assignments.empty')}
        </div>
      ) : (
        <div className="space-y-4">
          {assignments.map((assign) => {
            const dueMs = assign.due_at ? Date.parse(assign.due_at) : NaN;
            const isPastDue = Number.isFinite(dueMs) && Date.now() > dueMs;
            const sub = assign.my_submission;
            const canResubmit = !sub || !isPastDue;

            return (
              <div
                key={assign.id}
                className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
              >
                <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h4 className="font-display text-base font-bold text-slate-900">{assign.title}</h4>
                      <span className="px-2 py-0.5 text-[11px] font-mono font-medium bg-slate-100 text-slate-700 rounded-md">
                        {t('classes.assignments.maxScoreBadge', { score: assign.max_score })}
                      </span>
                      {assign.due_at && (
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium border rounded-md ${
                            isPastDue
                              ? 'bg-red-50 text-red-700 border-red-200'
                              : 'bg-amber-50 text-amber-800 border-amber-200'
                          }`}
                        >
                          <Clock className="w-3 h-3" />
                          <span>{t('classes.assignments.dueBadge', { date: formatDateTime(assign.due_at) })}</span>
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-500">
                      {t('classes.assignments.createdMeta', { name: assign.creator_name })}{' '}
                      <span className="font-mono">
                        {assign.created_at ? formatDateTime(assign.created_at) : t('common.notAvailableDash')}
                      </span>
                    </p>
                  </div>

                  {canManage && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => openGradingModal(assign.id)}
                        className="px-3.5 py-1.5 text-xs sm:text-sm font-medium bg-blue-50 hover:bg-blue-100 text-blue-800 rounded-lg flex items-center gap-1.5"
                      >
                        <ClipboardCheck className="w-4 h-4" />
                        <span>
                          {t('classes.assignments.submissionsBtn', {
                            done: assign.submitted_count ?? 0,
                            total: assign.total_students ?? 0,
                          })}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(assign)}
                        className="p-2 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-lg"
                        title={t('classes.assignments.deleteTooltip')}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>

                {assign.description && (
                  <p className="text-sm text-slate-700 whitespace-pre-wrap leading-relaxed">
                    {assign.description}
                  </p>
                )}

                {assign.attachment_name && (
                  <div>
                    <button
                      type="button"
                      onClick={() =>
                        downloadWithAuth(
                          `/api/classes/${classId}/assignments/${assign.id}/attachment`,
                          assign.attachment_name
                        )
                      }
                      className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-800 rounded-lg"
                    >
                      <Download className="w-3.5 h-3.5 text-blue-700" />
                      <span>{t('classes.assignments.attachmentBtn', { name: assign.attachment_name })}</span>
                    </button>
                  </div>
                )}

                {/* Khu vực của Học sinh */}
                {isStudent && (
                  <div className="pt-3 border-t border-slate-100 space-y-3">
                    {sub ? (
                      <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span
                              className={`px-2 py-0.5 text-xs font-medium rounded-md border ${
                                sub.is_late === 1
                                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                                  : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              }`}
                            >
                              {sub.is_late === 1
                                ? t('classes.assignments.lateBadge')
                                : t('classes.assignments.onTimeBadge')}
                            </span>
                            <span className="text-xs text-slate-500 font-mono">
                              {t('classes.assignments.submittedAt', {
                                time: sub.submitted_at ? formatDateTime(sub.submitted_at) : t('common.notAvailableDash'),
                              })}
                            </span>
                          </div>

                          {sub.score !== null ? (
                            <span className="px-2.5 py-1 text-xs font-mono font-bold bg-blue-50 text-blue-800 border border-blue-200 rounded-md">
                              {t('classes.assignments.scoreBadge', { score: sub.score, max: assign.max_score })}
                            </span>
                          ) : (
                            <span className="text-xs text-slate-500">{t('classes.assignments.awaitingGrade')}</span>
                          )}
                        </div>

                        {sub.text_content && (
                          <p className="text-xs sm:text-sm text-slate-700 whitespace-pre-wrap bg-white border border-slate-200 rounded-lg p-3">
                            {sub.text_content}
                          </p>
                        )}

                        {sub.file_name && (
                          <button
                            type="button"
                            onClick={() =>
                              downloadWithAuth(
                                `/api/classes/${classId}/assignments/${assign.id}/submissions/${sub.id}/download`,
                                sub.file_name
                              )
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white hover:bg-slate-100 border border-slate-200 text-slate-800 rounded-lg"
                          >
                            <Download className="w-3.5 h-3.5 text-blue-700" />
                            <span>{t('classes.assignments.submittedFile', { name: sub.file_name })}</span>
                          </button>
                        )}

                        {sub.feedback && (
                          <div className="p-3 rounded-lg bg-blue-50/70 border border-blue-200 text-xs text-blue-950">
                            <strong className="block mb-0.5">{t('classes.assignments.teacherFeedbackTitle')}</strong>
                            <span className="whitespace-pre-wrap">{sub.feedback}</span>
                          </div>
                        )}
                      </div>
                    ) : null}

                    <div className="flex items-center justify-between gap-3">
                      {!sub ? (
                        <span className="text-xs text-slate-500">
                          {isPastDue
                            ? t('classes.assignments.pastDueNewNote')
                            : t('classes.assignments.notSubmittedNote')}
                        </span>
                      ) : isPastDue ? (
                        <span className="text-xs text-red-700">{t('classes.assignments.pastDueLockedNote')}</span>
                      ) : (
                        <span className="text-xs text-slate-500">{t('classes.assignments.canEditNote')}</span>
                      )}

                      {canResubmit && (
                        <button
                          type="button"
                          onClick={() => openSubmitModal(assign)}
                          className="px-3.5 py-2 text-xs sm:text-sm font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg flex items-center gap-1.5"
                        >
                          <Upload className="w-4 h-4" />
                          <span>
                            {sub ? t('classes.assignments.resubmitBtn') : t('classes.assignments.submitBtn')}
                          </span>
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Modal: Tạo bài tập mới */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6 my-8 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold text-slate-900">
                {t('classes.assignments.createModal.title')}
              </h3>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateAssignment} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {t('classes.assignments.createModal.titleLabel')}
                </label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={t('classes.assignments.createModal.titlePlaceholder')}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {t('classes.assignments.createModal.descLabel')}
                </label>
                <textarea
                  rows={4}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder={t('classes.assignments.createModal.descPlaceholder')}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {t('classes.assignments.createModal.dueAt')}
                  </label>
                  <input
                    type="datetime-local"
                    value={dueAtInput}
                    onChange={(e) => setDueAtInput(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {t('classes.assignments.createModal.maxScore')}
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={1000}
                    step="0.5"
                    value={maxScore}
                    onChange={(e) => setMaxScore(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {t('classes.assignments.createModal.attachFile')}
                </label>
                <input
                  ref={createFileRef}
                  type="file"
                  onChange={(e) => setAttachmentFile(e.target.files?.[0] || null)}
                  className="block w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border file:border-slate-300 file:text-xs file:font-medium file:bg-white file:text-slate-700 hover:file:bg-slate-50"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 text-sm font-medium border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="px-4 py-2 text-sm font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg disabled:opacity-60"
                >
                  {creating ? t('common.creating') : t('classes.assignments.createModal.submit')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Học sinh nộp bài */}
      {submittingTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6 my-8 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-lg font-bold text-slate-900">
                  {t('classes.assignments.submitModal.title')}
                </h3>
                <p className="text-xs text-slate-500">{submittingTarget.title}</p>
              </div>
              <button
                type="button"
                onClick={() => setSubmittingTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmitAssignment} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {t('classes.assignments.submitModal.textLabel')}
                </label>
                <textarea
                  rows={4}
                  value={submitText}
                  onChange={(e) => setSubmitText(e.target.value)}
                  placeholder={t('classes.assignments.submitModal.textPlaceholder')}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {t('classes.assignments.submitModal.fileLabel')}
                </label>
                <div className="flex items-center gap-2 border border-slate-300 rounded-lg px-3 py-2 bg-slate-50/50">
                  <Paperclip className="w-4 h-4 text-slate-500 shrink-0" />
                  <input
                    ref={submitFileRef}
                    type="file"
                    onChange={(e) => setSubmitFile(e.target.files?.[0] || null)}
                    className="text-xs text-slate-700 w-full"
                  />
                </div>
                {submittingTarget.my_submission?.file_name && !submitFile && (
                  <p className="text-xs text-slate-500 mt-1">
                    {t('classes.assignments.submitModal.keepFileNote')}{' '}
                    <span className="font-medium">{submittingTarget.my_submission.file_name}</span>
                  </p>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSubmittingTarget(null)}
                  className="px-4 py-2 text-sm font-medium border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 text-sm font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg flex items-center gap-2 disabled:opacity-60"
                >
                  <Send className="w-4 h-4" />
                  <span>
                    {submitting
                      ? t('classes.assignments.submitModal.submitting')
                      : t('classes.assignments.submitModal.confirmBtn')}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Giáo viên xem & chấm bài nộp */}
      {(loadingSubmissions || gradingAssignment) && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-xl max-w-4xl w-full p-6 my-8 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="font-display text-lg font-bold text-slate-900">
                  {t('classes.assignments.gradeModal.title', { title: gradingAssignment?.title || '...' })}
                </h3>
                {gradingAssignment && (
                  <p className="text-xs text-slate-500 mt-0.5">
                    {t('classes.assignments.gradeModal.maxScore', { score: gradingAssignment.max_score })}
                    {gradingAssignment.due_at
                      ? t('classes.assignments.gradeModal.dueAt', { date: formatDateTime(gradingAssignment.due_at) })
                      : ''}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setGradingAssignment(null);
                  setLoadingSubmissions(false);
                }}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {loadingSubmissions ? (
              <p className="text-sm text-slate-600 py-8 text-center">
                {t('classes.assignments.gradeModal.loading')}
              </p>
            ) : gradingAssignment ? (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  {(
                    [
                      ['all', t('classes.assignments.gradeModal.filterAll', { count: submissionRows.length })],
                      [
                        'submitted',
                        t('classes.assignments.gradeModal.filterSubmitted', {
                          count: submissionRows.filter((r) => r.status === 'submitted').length,
                        }),
                      ],
                      [
                        'late',
                        t('classes.assignments.gradeModal.filterLate', {
                          count: submissionRows.filter((r) => r.status === 'late').length,
                        }),
                      ],
                      [
                        'missing',
                        t('classes.assignments.gradeModal.filterMissing', {
                          count: submissionRows.filter((r) => r.status === 'missing').length,
                        }),
                      ],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setStatusFilter(key)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                        statusFilter === key
                          ? 'bg-blue-50 border-blue-600 text-blue-800'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="space-y-3 max-h-[60vh] overflow-y-auto pr-1">
                  {filteredSubmissions.length === 0 ? (
                    <p className="text-sm text-slate-500 py-8 text-center">
                      {t('classes.assignments.gradeModal.emptyFilter')}
                    </p>
                  ) : (
                    filteredSubmissions.map((row) => {
                      const entry = row.submission_id ? gradeInputs[row.submission_id] : undefined;
                      return (
                        <div
                          key={`${row.user_id}-${row.submission_id ?? 'none'}`}
                          className="border border-slate-200 rounded-xl p-4 space-y-3 bg-slate-50/40"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-semibold text-sm text-slate-900">{row.full_name}</span>
                              <span className="font-mono text-xs text-slate-500">({row.username})</span>
                              {!row.is_current_member && (
                                <span className="px-2 py-0.5 text-[11px] bg-slate-100 text-slate-600 rounded">
                                  {t('classes.assignments.gradeModal.leftClassBadge')}
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-2">
                              {row.submitted_at && (
                                <span className="font-mono text-xs text-slate-500">
                                  {formatDateTime(row.submitted_at)}
                                </span>
                              )}
                              <span
                                className={`px-2 py-0.5 text-xs font-medium border rounded-md ${
                                  row.status === 'submitted'
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : row.status === 'late'
                                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                                      : 'bg-slate-100 text-slate-600 border-slate-200'
                                }`}
                              >
                                {row.status === 'submitted'
                                  ? t('classes.assignments.gradeModal.statusSubmitted')
                                  : row.status === 'late'
                                    ? t('classes.assignments.gradeModal.statusLate')
                                    : t('classes.assignments.gradeModal.statusMissing')}
                              </span>
                            </div>
                          </div>

                          {row.submission_id && (
                            <>
                              {row.text_content && (
                                <p className="text-xs sm:text-sm text-slate-700 whitespace-pre-wrap bg-white border border-slate-200 rounded-lg p-3">
                                  {row.text_content}
                                </p>
                              )}

                              {row.file_name && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    downloadWithAuth(
                                      `/api/classes/${classId}/assignments/${gradingAssignment.id}/submissions/${row.submission_id}/download`,
                                      row.file_name
                                    )
                                  }
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white hover:bg-slate-100 border border-slate-200 text-slate-800 rounded-lg"
                                >
                                  <Download className="w-3.5 h-3.5 text-blue-700" />
                                  <span>{t('classes.assignments.gradeModal.downloadFile', { name: row.file_name })}</span>
                                </button>
                              )}

                              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 pt-1 items-end">
                                <div className="sm:col-span-3">
                                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                                    {t('classes.assignments.gradeModal.scoreLabel', { max: gradingAssignment.max_score })}
                                  </label>
                                  <input
                                    type="number"
                                    min={0}
                                    max={gradingAssignment.max_score}
                                    step="0.25"
                                    value={entry?.score ?? ''}
                                    onChange={(e) => {
                                      const subId = row.submission_id!;
                                      const val = e.target.value;
                                      setGradeInputs((prev) => ({
                                        ...prev,
                                        [subId]: {
                                          score: val,
                                          feedback: prev[subId]?.feedback ?? '',
                                        },
                                      }));
                                    }}
                                    placeholder={t('classes.assignments.gradeModal.scorePlaceholder')}
                                    className="w-full px-2.5 py-1.5 text-sm font-mono bg-white border border-slate-300 rounded-lg"
                                  />
                                </div>
                                <div className="sm:col-span-7">
                                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                                    {t('classes.assignments.gradeModal.feedbackLabel')}
                                  </label>
                                  <input
                                    type="text"
                                    value={entry?.feedback ?? ''}
                                    onChange={(e) => {
                                      const subId = row.submission_id!;
                                      const val = e.target.value;
                                      setGradeInputs((prev) => ({
                                        ...prev,
                                        [subId]: {
                                          score: prev[subId]?.score ?? '',
                                          feedback: val,
                                        },
                                      }));
                                    }}
                                    placeholder={t('classes.assignments.gradeModal.feedbackPlaceholder')}
                                    className="w-full px-2.5 py-1.5 text-sm bg-white border border-slate-300 rounded-lg"
                                  />
                                </div>
                                <div className="sm:col-span-2">
                                  <button
                                    type="button"
                                    disabled={savingGradeId === row.submission_id}
                                    onClick={() => handleSaveGrade(row.submission_id!)}
                                    className="w-full px-3 py-1.5 text-xs sm:text-sm font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg disabled:opacity-60"
                                  >
                                    {savingGradeId === row.submission_id
                                      ? t('classes.assignments.gradeModal.saving')
                                      : t('classes.assignments.gradeModal.saveGrade')}
                                  </button>
                                </div>
                              </div>
                            </>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </>
            ) : null}
          </div>
        </div>
      )}

      {/* Modal: Xác nhận xóa bài tập */}
      <ConfirmDeleteDialog
        isOpen={Boolean(confirmDelete)}
        title={t('classes.assignments.deleteModal.title')}
        itemName={confirmDelete ? `"${confirmDelete.title}"` : undefined}
        question={
          confirmDelete
            ? `${t('classes.assignments.deleteModal.bodyPrefix')} "${confirmDelete.title}"${t('classes.assignments.deleteModal.bodySuffix')}`
            : undefined
        }
        warningText={t('confirmDelete.cannotUndoWarning')}
        confirmLabel={t('classes.assignments.deleteModal.confirmBtn')}
        onCancel={() => setConfirmDelete(null)}
        onConfirm={handleDeleteAssignment}
      />
    </div>
  );
};
