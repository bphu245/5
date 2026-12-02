import {
  ArrowLeft,
  BarChart3,
  Check,
  CheckCircle2,
  Clock,
  EyeOff,
  Flag,
  HelpCircle,
  History,
  MessageSquareWarning,
  Save,
  Send,
  ShieldAlert,
  TrendingUp,
  X,
  XCircle,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from '../i18n/index.tsx';
import { apiFetch } from '../lib/api.ts';
import { resolveAssetUrl } from '../lib/basePath.ts';
import {
  getLowScoreSoundPreference,
  playLowScoreSound,
  shouldTriggerLowScoreSound,
} from '../lib/lowScoreSound.ts';
import {
  getQuestionBlankCount,
  getQuestionTypeBadgeClasses,
  isAttemptQuestionAnswered,
  isOptionBasedQuestionType,
  normalizeAnswerConfigForView,
  normalizeQuestionTypeClient,
  parseFillBlankAnswerText,
  parseTrueFalseAnswers,
} from '../lib/questionTypes.ts';
import type {
  AttemptDetailResponse,
  QuestionIssueReportItem,
  QuestionIssueStatus,
  QuestionIssueType,
  RegradeRequestStatus,
  UserRole,
} from '../types.ts';
import { MathText } from './MathText.tsx';

interface AttemptReviewProps {
  attemptId: number;
  currentUserRole?: UserRole;
  currentUserId?: number;
  isJustSubmitted?: boolean;
  onConsumeJustSubmitted?: () => void;
  onBack: () => void;
}

const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
const ISSUE_TYPES: QuestionIssueType[] = [
  'wrong_answer',
  'unclear_content',
  'typo',
  'missing_image',
  'other',
];

function getReportStatusBadgeClass(status: QuestionIssueStatus): string {
  switch (status) {
    case 'resolved':
      return 'bg-emerald-50 border-emerald-200 text-emerald-700';
    case 'dismissed':
      return 'bg-slate-100 border-slate-300 text-slate-600';
    case 'reviewing':
      return 'bg-blue-50 border-blue-200 text-blue-700';
    default:
      return 'bg-amber-50 border-amber-200 text-amber-800';
  }
}

function getRegradeStatusBadgeClass(status: RegradeRequestStatus): string {
  switch (status) {
    case 'approved':
      return 'bg-emerald-50 border-emerald-200 text-emerald-700';
    case 'rejected':
      return 'bg-red-50 border-red-200 text-red-700';
    case 'reviewing':
      return 'bg-blue-50 border-blue-200 text-blue-700';
    default:
      return 'bg-amber-50 border-amber-200 text-amber-800';
  }
}

export const AttemptReview: React.FC<AttemptReviewProps> = ({
  attemptId,
  currentUserRole,
  currentUserId,
  isJustSubmitted = false,
  onConsumeJustSubmitted,
  onBack,
}) => {
  const { t, formatDateTime, translateError } = useTranslation();
  const [data, setData] = useState<AttemptDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const handledSoundAttemptIdRef = useRef<number | null>(null);

  // Teacher / Admin manual essay grading drafts
  const [essayScoreDrafts, setEssayScoreDrafts] = useState<Record<number, string>>({});
  const [savingEssayGrades, setSavingEssayGrades] = useState(false);
  const [essayGradeNotice, setEssayGradeNotice] = useState('');
  const [essayGradeError, setEssayGradeError] = useState('');

  // Student question issue report modal
  const [reportTarget, setReportTarget] = useState<{ questionId: number; num: number } | null>(null);
  const [reportIssueType, setReportIssueType] = useState<QuestionIssueType>('wrong_answer');
  const [reportNote, setReportNote] = useState('');
  const [submittingReport, setSubmittingReport] = useState(false);
  const [reportError, setReportError] = useState('');
  const [feedbackToast, setFeedbackToast] = useState('');

  // Student regrade request modal
  const [showRegradeModal, setShowRegradeModal] = useState(false);
  const [regradeNote, setRegradeNote] = useState('');
  const [submittingRegrade, setSubmittingRegrade] = useState(false);
  const [regradeError, setRegradeError] = useState('');

  const formatDurationUsed = (sec?: number | null): string => {
    if (sec === null || sec === undefined) return t('common.notAvailableDash');
    const safeSec = Math.max(0, Math.round(Number(sec) || 0));
    const mins = Math.floor(safeSec / 60);
    const rem = safeSec % 60;
    if (mins === 0) return t('attemptReview.secondsOnly', { sec: rem });
    return t('attemptReview.minutesSeconds', { min: mins, sec: rem });
  };

  const loadAttemptDetail = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      setError('');
      try {
        const res = await apiFetch<AttemptDetailResponse>(`/api/attempts/${attemptId}`);
        setData(res);
        const drafts: Record<number, string> = {};
        for (const q of res.questions || []) {
          if (normalizeQuestionTypeClient(q.question_type) === 'essay') {
            drafts[q.id] =
              q.manual_score !== null && q.manual_score !== undefined
                ? String(q.manual_score)
                : '';
          }
        }
        setEssayScoreDrafts(drafts);
      } catch (err) {
        setError(translateError(err, 'attemptReview.loadError'));
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [attemptId, translateError]
  );

  useEffect(() => {
    loadAttemptDetail(false);
  }, [loadAttemptDetail]);

  useEffect(() => {
    if (!isJustSubmitted || loading || !data) return;
    if (handledSoundAttemptIdRef.current === data.attempt.id) return;
    handledSoundAttemptIdRef.current = data.attempt.id;

    const a = data.attempt;
    const computedScore10 =
      a.final_score_10 !== null && a.final_score_10 !== undefined
        ? Number(a.final_score_10)
        : a.max_score > 0 && a.score !== null
          ? (a.score / a.max_score) * 10
          : 0;
    const computedPassThreshold =
      a.pass_score !== null && a.pass_score !== undefined ? Number(a.pass_score) : 5;

    const shouldPlay = shouldTriggerLowScoreSound({
      role: currentUserRole,
      justSubmitted: true,
      scoreHidden: Boolean(a.score_hidden),
      score10: computedScore10,
      passThreshold: computedPassThreshold,
      enabled: getLowScoreSoundPreference(currentUserId),
    });

    onConsumeJustSubmitted?.();
    if (shouldPlay) {
      playLowScoreSound();
    }
  }, [currentUserId, currentUserRole, data, isJustSubmitted, loading, onConsumeJustSubmitted]);

  const handleSaveEssayGrades = async () => {
    if (!data) return;
    setEssayGradeError('');
    setEssayGradeNotice('');

    const essayQuestions = data.questions.filter(
      (q) => normalizeQuestionTypeClient(q.question_type) === 'essay'
    );
    const grades: Array<{ question_id: number; manual_score: number }> = [];

    for (const q of essayQuestions) {
      const raw = (essayScoreDrafts[q.id] ?? '').trim();
      if (raw === '') continue;
      const num = Number(raw.replace(',', '.'));
      if (!Number.isFinite(num) || num < 0 || num > q.points) {
        setEssayGradeError(
          t('attemptReview.essayGradeRangeError', { max: q.points })
        );
        return;
      }
      grades.push({ question_id: q.id, manual_score: Math.round(num * 100) / 100 });
    }

    if (grades.length === 0) {
      return;
    }

    setSavingEssayGrades(true);
    try {
      await apiFetch(`/api/attempts/${attemptId}/grade-essays`, {
        method: 'POST',
        body: JSON.stringify({ grades }),
      });
      setEssayGradeNotice(t('attemptReview.essayGradesSaved'));
      await loadAttemptDetail(true);
    } catch (err) {
      setEssayGradeError(translateError(err, 'errors.GENERIC'));
    } finally {
      setSavingEssayGrades(false);
    }
  };

  const handleSubmitQuestionReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportTarget) return;
    setReportError('');
    setSubmittingReport(true);
    try {
      await apiFetch(`/api/attempts/${attemptId}/question-reports`, {
        method: 'POST',
        body: JSON.stringify({
          question_id: reportTarget.questionId,
          issue_type: reportIssueType,
          note: reportNote.trim(),
        }),
      });
      setReportTarget(null);
      setReportNote('');
      setFeedbackToast(t('attemptReview.reportIssue.success'));
      await loadAttemptDetail(true);
    } catch (err) {
      setReportError(translateError(err, 'errors.GENERIC'));
    } finally {
      setSubmittingReport(false);
    }
  };

  const handleSubmitRegradeRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setRegradeError('');
    setSubmittingRegrade(true);
    try {
      await apiFetch(`/api/attempts/${attemptId}/regrade-requests`, {
        method: 'POST',
        body: JSON.stringify({
          note: regradeNote.trim(),
        }),
      });
      setShowRegradeModal(false);
      setRegradeNote('');
      setFeedbackToast(t('attemptReview.regrade.success'));
      await loadAttemptDetail(true);
    } catch (err) {
      setRegradeError(translateError(err, 'errors.GENERIC'));
    } finally {
      setSubmittingRegrade(false);
    }
  };

  const reportsByQuestionId = useMemo(() => {
    const map = new Map<number, QuestionIssueReportItem[]>();
    for (const r of data?.my_question_reports || []) {
      const list = map.get(r.question_id) || [];
      list.push(r);
      map.set(r.question_id, list);
    }
    return map;
  }, [data?.my_question_reports]);

  if (loading) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-600">
        {t('attemptReview.loading')}
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8">
        <p className="text-sm text-red-700 mb-4">{error || t('attemptReview.notFound')}</p>
        <button
          type="button"
          onClick={onBack}
          className="px-4 py-2 text-sm font-medium bg-slate-900 text-white rounded-lg"
        >
          {t('attemptReview.back')}
        </button>
      </div>
    );
  }

  const { attempt, questions, comparison } = data;
  const score10 =
    attempt.final_score_10 !== null && attempt.final_score_10 !== undefined
      ? Number(attempt.final_score_10)
      : attempt.max_score > 0 && attempt.score !== null
        ? (attempt.score / attempt.max_score) * 10
        : 0;
  const originalScore10 =
    attempt.original_score_10 !== null && attempt.original_score_10 !== undefined
      ? Number(attempt.original_score_10)
      : attempt.max_score > 0 && attempt.raw_score !== null && attempt.raw_score !== undefined
        ? (attempt.raw_score / attempt.max_score) * 10
        : score10;
  const penaltyPoints = Number(attempt.penalty_points ?? 0);
  const violationCount = Number(attempt.violation_count ?? 0);
  const effectivePenalty = attempt.penalty_waived ? 0 : penaltyPoints;
  const passThreshold =
    attempt.pass_score !== null && attempt.pass_score !== undefined ? Number(attempt.pass_score) : 5;
  const passed = score10 >= passThreshold;
  const pendingCount = Number(attempt.pending_grading_count ?? 0);
  const hasEssayQuestions = questions.some(
    (q) => normalizeQuestionTypeClient(q.question_type) === 'essay'
  );
  const canGradeEssays = Boolean(attempt.can_grade_essays) && hasEssayQuestions;
  const canShowSolutions =
    Boolean(attempt.allow_review) ||
    canGradeEssays ||
    questions.some(
      (q) => q.is_correct !== undefined || q.options.some((o) => o.is_correct !== undefined)
    );
  const myRegradeRequests = data.my_regrade_requests || [];
  const hasActiveRegradeRequest = myRegradeRequests.some(
    (r) => r.status === 'pending' || r.status === 'reviewing'
  );

  if (attempt.score_hidden) {
    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={onBack}
            className="px-3.5 py-2 text-sm font-medium bg-white border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50 flex items-center gap-2 whitespace-nowrap"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{t('attemptReview.back')}</span>
          </button>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-5">
          <div className="flex items-center gap-3 text-emerald-700">
            <CheckCircle2 className="w-7 h-7 shrink-0" />
            <div>
              <h2 className="font-display text-xl font-bold text-slate-900">{t('attemptReview.scoreHidden.title')}</h2>
              <p className="text-sm text-slate-600">{attempt.exam_title} · {attempt.subject_name}</p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-4 border-t border-slate-200 text-sm">
            <div>
              <p className="text-xs text-slate-500">{t('attemptReview.scoreHidden.studentLabel')}</p>
              <p className="font-medium text-slate-900 mt-0.5">{attempt.student_name} ({attempt.student_username})</p>
            </div>
            <div>
              <p className="text-xs text-slate-500">{t('attemptReview.scoreHidden.timeSpentLabel')}</p>
              <p className="font-mono font-semibold text-slate-900 mt-0.5">
                {formatDurationUsed(attempt.duration_used_sec)}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500">{t('attemptReview.scoreHidden.totalQuestionsLabel')}</p>
              <p className="font-mono font-semibold text-slate-900 mt-0.5">
                {t('common.units.questions', { count: attempt.total_questions || 0 })}
              </p>
            </div>
          </div>

          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-sm text-slate-600 flex items-center gap-3">
            <EyeOff className="w-5 h-5 text-slate-400 shrink-0" />
            <span>{t('attemptReview.scoreHidden.notice')}</span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="px-3.5 py-2 text-sm font-medium bg-white border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50 flex items-center gap-2 whitespace-nowrap"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{t('attemptReview.back')}</span>
        </button>

        {attempt.can_submit_feedback && !hasActiveRegradeRequest && (
          <button
            type="button"
            onClick={() => {
              setRegradeError('');
              setRegradeNote('');
              setShowRegradeModal(true);
            }}
            className="px-3.5 py-2 text-sm font-medium bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 rounded-lg inline-flex items-center gap-2 whitespace-nowrap transition-colors"
          >
            <MessageSquareWarning className="w-4 h-4 text-amber-700" />
            <span>{t('attemptReview.regrade.btn')}</span>
          </button>
        )}
      </div>

      {feedbackToast && (
        <div className="px-4 py-3 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-900 flex items-center justify-between gap-3">
          <span className="flex items-center gap-2 font-medium">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>{feedbackToast}</span>
          </span>
          <button
            type="button"
            onClick={() => setFeedbackToast('')}
            className="p-1 text-emerald-700 hover:text-emerald-950 rounded"
            aria-label={t('common.close')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Summary Banner */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-5">
        <div>
          <div className="text-xs text-slate-500 mb-2">
            <span>{attempt.subject_name}</span>
            <span aria-hidden="true" className="mx-2">·</span>
            <span>
              {t('attemptReview.studentPrefix', { name: attempt.student_name, username: attempt.student_username })}
            </span>
            <span aria-hidden="true" className="mx-2">·</span>
            <span>
              {attempt.status === 'expired' ? t('attemptReview.statusExpired') : t('attemptReview.statusSubmitted')}
            </span>
          </div>

          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
            <div>
              <h2 className="font-display text-2xl font-bold text-slate-900 mb-2">{attempt.exam_title}</h2>
              <p className="text-sm text-slate-600">
                {t('attemptReview.startedAt', { time: formatDateTime(attempt.started_at) })}
                {attempt.submitted_at
                  ? t('attemptReview.submittedAt', { time: formatDateTime(attempt.submitted_at) })
                  : ''}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-5 pt-4 md:pt-0 border-t md:border-t-0 border-slate-200">
              <div>
                <p className="text-xs text-slate-500 mb-1">{t('attemptReview.originalScoreLabel')}</p>
                <p className="font-mono text-xl font-semibold text-slate-900 tabular-nums">
                  {originalScore10.toFixed(2)}
                </p>
                <p className="text-[11px] font-mono text-slate-500 tabular-nums">
                  {attempt.raw_score ?? attempt.score ?? 0} / {attempt.max_score}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 mb-1">{t('attemptReview.penaltyScoreLabel')}</p>
                <p
                  className={`font-mono text-xl font-semibold tabular-nums ${
                    effectivePenalty > 0 ? 'text-red-700' : 'text-slate-700'
                  }`}
                >
                  {effectivePenalty > 0 ? `-${effectivePenalty.toFixed(2)}` : '0.00'}
                </p>
                <p className="text-[11px] font-mono text-slate-500 tabular-nums">
                  {attempt.penalty_waived
                    ? t('attemptReview.penaltyWaivedNote')
                    : t('attemptReview.violationsCountNote', { count: violationCount })}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 mb-1">{t('attemptReview.finalScoreLabel')}</p>
                <p className={`font-mono text-3xl font-bold tabular-nums ${passed ? 'text-emerald-700' : 'text-red-700'}`}>
                  {score10.toFixed(2)}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500 mb-1">{t('attemptReview.evaluationLabel')}</p>
                <p className={`text-sm font-semibold flex items-center gap-1.5 ${passed ? 'text-emerald-700' : 'text-red-700'}`}>
                  {passed ? <CheckCircle2 className="w-4 h-4" /> : <XCircle className="w-4 h-4" />}
                  <span>{passed ? t('attemptReview.passed') : t('attemptReview.failed')}</span>
                </p>
                <p className="text-[11px] font-mono text-slate-500 tabular-nums">
                  {t('attemptReview.passThresholdNote', { score: passThreshold.toFixed(2).replace(/\.00$/, '') })}
                </p>
              </div>
            </div>
          </div>
        </div>

        {attempt.admin_adjusted && (
          <div className="px-4 py-2.5 rounded-lg bg-blue-50 border border-blue-200 text-xs font-medium text-blue-800 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span>{t('attemptReview.adminAdjustedNotice')}</span>
          </div>
        )}

        {pendingCount > 0 && (
          <div className="px-4 py-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs font-medium text-amber-900 flex items-center gap-2">
            <Clock className="w-4 h-4 shrink-0 text-amber-700" />
            <span>{t('attemptReview.pendingGradingNotice', { count: pendingCount })}</span>
          </div>
        )}

        {/* Detailed Metrics Strip */}
        <div
          className={`grid grid-cols-2 ${
            pendingCount > 0 ? 'sm:grid-cols-5' : 'sm:grid-cols-4'
          } gap-3 pt-4 border-t border-slate-200`}
        >
          <div className="p-3 rounded-lg bg-emerald-50/70 border border-emerald-200">
            <p className="text-xs text-emerald-800">{t('attemptReview.correctCountLabel')}</p>
            <p className="font-mono text-lg font-bold text-emerald-700 tabular-nums mt-0.5">
              {attempt.correct_count ?? 0}/{attempt.total_questions ?? questions.length}
            </p>
          </div>
          <div className="p-3 rounded-lg bg-red-50/70 border border-red-200">
            <p className="text-xs text-red-800">{t('attemptReview.wrongCountLabel')}</p>
            <p className="font-mono text-lg font-bold text-red-700 tabular-nums mt-0.5">
              {attempt.wrong_count ?? 0}
            </p>
          </div>
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
            <p className="text-xs text-slate-600">{t('attemptReview.unansweredCountLabel')}</p>
            <p className="font-mono text-lg font-bold text-slate-800 tabular-nums mt-0.5">
              {attempt.unanswered_count ?? 0}
            </p>
          </div>
          {pendingCount > 0 && (
            <div className="p-3 rounded-lg bg-amber-50/70 border border-amber-200">
              <p className="text-xs text-amber-800">{t('attemptReview.pendingCountLabel')}</p>
              <p className="font-mono text-lg font-bold text-amber-800 tabular-nums mt-0.5">
                {pendingCount}
              </p>
            </div>
          )}
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
            <p className="text-xs text-slate-600 flex items-center gap-1">
              <Clock className="w-3.5 h-3.5" />
              <span>{t('attemptReview.timeSpentShort')}</span>
            </p>
            <p className="font-mono text-sm font-bold text-slate-900 tabular-nums mt-1">
              {formatDurationUsed(attempt.duration_used_sec)}
            </p>
          </div>
        </div>
      </div>

      {/* Student's Submitted Regrade Requests */}
      {myRegradeRequests.length > 0 && (
        <div className="bg-white border border-amber-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-sm font-bold text-slate-900 flex items-center gap-2">
              <MessageSquareWarning className="w-4 h-4 text-amber-700" />
              <span>{t('attemptReview.regrade.cardTitle')}</span>
            </h3>
            {attempt.can_submit_feedback && !hasActiveRegradeRequest && (
              <button
                type="button"
                onClick={() => {
                  setRegradeError('');
                  setRegradeNote('');
                  setShowRegradeModal(true);
                }}
                className="text-xs font-medium text-blue-700 hover:underline"
              >
                {t('attemptReview.regrade.btn')}
              </button>
            )}
          </div>
          <div className="space-y-2.5">
            {myRegradeRequests.map((reqItem) => (
              <div key={reqItem.id} className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span
                    className={`inline-flex px-2 py-0.5 rounded border font-semibold ${getRegradeStatusBadgeClass(
                      reqItem.status
                    )}`}
                  >
                    {t(`attemptReview.regrade.statuses.${reqItem.status}`)}
                  </span>
                  <span className="font-mono text-slate-500">{formatDateTime(reqItem.created_at)}</span>
                </div>
                <p className="text-slate-700">
                  <span className="font-semibold text-slate-900">
                    {t('attemptReview.regrade.studentNotePrefix')}{' '}
                  </span>
                  {reqItem.note}
                </p>
                {reqItem.teacher_note && (
                  <p className="text-blue-900 bg-blue-50 border border-blue-200 rounded-md px-2.5 py-1.5">
                    <span className="font-semibold">{t('attemptReview.regrade.teacherNotePrefix')} </span>
                    {reqItem.teacher_note}
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Peer Comparison & Topic Breakdown (Anonymous) */}
      {comparison && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <TrendingUp className="w-5 h-5 text-blue-700" />
              <h3 className="font-display text-base font-bold text-slate-900">
                {t('attemptReview.comparison.title')}
              </h3>
            </div>
            <span className="text-xs font-medium text-slate-500 bg-slate-100 px-2.5 py-1 rounded-md">
              {comparison.cohort_type === 'class' && comparison.cohort_name
                ? t('attemptReview.comparison.cohortClass', {
                    name: comparison.cohort_name,
                    count: comparison.sample_size,
                  })
                : t('attemptReview.comparison.cohortExam', {
                    count: comparison.sample_size,
                  })}
            </span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Left: Class avg comparison + Anonymous percentile distribution */}
            <div className="lg:col-span-6 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
                  <p className="text-xs text-slate-500">{t('attemptReview.comparison.yourScoreLabel')}</p>
                  <p className="font-mono text-2xl font-bold text-slate-900 tabular-nums mt-0.5">
                    {comparison.student_score_10.toFixed(2)}
                  </p>
                  <p
                    className={`text-[11px] font-semibold mt-1 ${
                      comparison.delta_from_avg > 0
                        ? 'text-emerald-700'
                        : comparison.delta_from_avg < 0
                          ? 'text-red-700'
                          : 'text-slate-600'
                    }`}
                  >
                    {comparison.delta_from_avg > 0
                      ? t('attemptReview.comparison.aboveAvg', { delta: comparison.delta_from_avg.toFixed(2) })
                      : comparison.delta_from_avg < 0
                        ? t('attemptReview.comparison.belowAvg', { delta: comparison.delta_from_avg.toFixed(2) })
                        : t('attemptReview.comparison.equalAvg')}
                  </p>
                </div>
                <div className="p-3.5 rounded-lg bg-blue-50/70 border border-blue-200">
                  <p className="text-xs text-blue-800">{t('attemptReview.comparison.classAvgLabel')}</p>
                  <p className="font-mono text-2xl font-bold text-blue-800 tabular-nums mt-0.5">
                    {comparison.class_avg_10.toFixed(2)}
                  </p>
                  <p className="text-[11px] text-blue-700 font-medium mt-1">
                    {t('attemptReview.comparison.higherThanPct', { pct: comparison.higher_than_pct })}
                  </p>
                </div>
              </div>

              <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                    <BarChart3 className="w-3.5 h-3.5 text-blue-700" />
                    <span>{t('attemptReview.comparison.percentileTitle')}</span>
                  </p>
                  <span className="px-2 py-0.5 rounded bg-blue-700 text-white text-[11px] font-mono font-semibold">
                    {t('attemptReview.comparison.topPctBadge', { pct: comparison.top_pct })}
                  </span>
                </div>

                <div className="space-y-2">
                  {comparison.distribution.map((bucket) => {
                    const maxBucketCount = Math.max(1, ...comparison.distribution.map((b) => b.count));
                    const barWidthPct = Math.round((bucket.count / maxBucketCount) * 100);
                    return (
                      <div
                        key={bucket.label}
                        title={t('attemptReview.comparison.bucketTooltip', {
                          label: bucket.label,
                          count: bucket.count,
                          pct: bucket.pct,
                        })}
                        className="flex items-center gap-2.5 text-xs"
                      >
                        <span
                          className={`w-16 font-mono shrink-0 tabular-nums ${
                            bucket.is_current_student ? 'font-bold text-blue-800' : 'text-slate-600'
                          }`}
                        >
                          {bucket.label}
                        </span>
                        <div className="flex-1 h-5 bg-slate-200/70 rounded overflow-hidden">
                          <div
                            className={`h-full rounded transition-all ${
                              bucket.is_current_student ? 'bg-blue-700' : 'bg-slate-400'
                            }`}
                            style={{ width: `${barWidthPct}%` }}
                          />
                        </div>
                        <span className="w-24 text-right font-mono text-[11px] tabular-nums shrink-0 text-slate-600">
                          {bucket.is_current_student && (
                            <span className="mr-1.5 px-1.5 py-0.5 rounded bg-blue-100 text-blue-800 font-sans font-semibold text-[10px]">
                              {t('attemptReview.comparison.currentBucketBadge')}
                            </span>
                          )}
                          {bucket.pct}%
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Right: Topic Accuracy Breakdown */}
            <div className="lg:col-span-6 p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-3">
              <p className="text-xs font-semibold text-slate-800">
                {t('attemptReview.comparison.topicAccuracyTitle')}
              </p>
              <div className="space-y-3 max-h-72 overflow-y-auto pr-1">
                {comparison.topic_breakdown.map((tb) => {
                  const sPct = tb.student_accuracy_pct;
                  const cPct = tb.class_accuracy_pct;
                  return (
                    <div key={tb.topic} className="p-3 rounded-lg bg-white border border-slate-200 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-slate-900">{tb.topic}</span>
                        <span className="font-mono text-slate-500 tabular-nums">
                          {t('attemptReview.comparison.topicRatio', {
                            correct: tb.correct_count,
                            total: tb.total_questions,
                          })}
                        </span>
                      </div>
                      {sPct === null ? (
                        <p className="text-[11px] text-amber-700 font-medium">
                          {t('attemptReview.comparison.topicPendingOnly')}
                        </p>
                      ) : (
                        <>
                          <div className="h-2.5 bg-slate-100 rounded-full overflow-hidden relative">
                            <div
                              className={`h-full rounded-full ${
                                sPct >= 70 ? 'bg-emerald-600' : sPct >= 50 ? 'bg-blue-600' : 'bg-red-500'
                              }`}
                              style={{ width: `${sPct}%` }}
                            />
                          </div>
                          <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                            <span className="font-semibold text-slate-800">
                              {t('attemptReview.comparison.topicStudentPct', { pct: sPct })}
                            </span>
                            {cPct !== null && (
                              <span className="text-slate-500">
                                {t('attemptReview.comparison.topicClassPct', { pct: cPct })}
                              </span>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Audit Log History (Admin & Teacher only; server omits for students) */}
      {attempt.audit_logs && attempt.audit_logs.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center gap-2">
            <History className="w-4 h-4 text-blue-700" />
            <h3 className="font-display text-base font-bold text-slate-900">{t('attemptReview.auditLogTitle')}</h3>
          </div>
          <div className="divide-y divide-slate-100">
            {attempt.audit_logs.map((log) => (
              <div key={log.id} className="px-6 py-3.5 text-xs space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900">
                    {t(`attemptReview.auditActions.${log.action}`, { defaultValue: log.action })}
                  </span>
                  <span className="font-mono text-slate-500 tabular-nums">
                    {t('attemptReview.auditByMeta', {
                      name: log.admin_name || t('common.roles.admin'),
                      username: log.admin_username || '',
                      time: formatDateTime(log.created_at),
                    })}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-slate-600">
                  <span className="font-mono tabular-nums">
                    {t('attemptReview.auditScoreChange', {
                      old: log.old_score_10 !== null ? Number(log.old_score_10).toFixed(2) : t('common.notAvailableDash'),
                      new: log.new_score_10 !== null ? Number(log.new_score_10).toFixed(2) : t('common.notAvailableDash'),
                    })}
                  </span>
                  <span>·</span>
                  <span>{t('attemptReview.auditReason', { reason: log.reason })}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Teacher / Admin Essay Grading Sticky Action Banner */}
      {canGradeEssays && (
        <div className="bg-white border border-blue-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs sm:text-sm text-slate-700 space-y-1">
            {essayGradeError && <p className="text-red-700 font-medium">{essayGradeError}</p>}
            {essayGradeNotice && <p className="text-emerald-700 font-medium">{essayGradeNotice}</p>}
            {!essayGradeError && !essayGradeNotice && (
              <p className="font-medium text-slate-800">{t('attemptReview.pendingGradingBadge')}</p>
            )}
          </div>
          <button
            type="button"
            disabled={savingEssayGrades}
            onClick={handleSaveEssayGrades}
            className="px-4 py-2 text-xs sm:text-sm font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg inline-flex items-center gap-2 disabled:opacity-60"
          >
            <Save className="w-4 h-4" />
            <span>
              {savingEssayGrades
                ? t('attemptReview.savingEssayGradesBtn')
                : t('attemptReview.saveEssayGradesBtn')}
            </span>
          </button>
        </div>
      )}

      {/* Hidden-solutions notice when review is restricted, while still showing selected answers & per-question times */}
      {!canShowSolutions && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-sm text-amber-900 flex items-start gap-3">
          <HelpCircle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-medium">
              {attempt.review_mode === 'after_close'
                ? t('attemptReview.reviewAfterCloseNotice', {
                    time: attempt.review_available_at
                      ? formatDateTime(attempt.review_available_at)
                      : t('common.notAvailableDash'),
                  })
                : t('attemptReview.reviewDisabledNotice')}
            </p>
            <p className="text-xs text-amber-800">{t('attemptReview.reviewHiddenAnswersNote')}</p>
          </div>
        </div>
      )}

      {/* Per-Question Review */}
      <div className="space-y-4">
        {questions.map((q, idx) => {
          const qt = normalizeQuestionTypeClient(q.question_type);
          const isOptType = isOptionBasedQuestionType(qt);
          const cfg = normalizeAnswerConfigForView(q.answer_config);
          const secHeader = (cfg.section_header || '').trim();
          const prevSecHeader =
            idx > 0
              ? (normalizeAnswerConfigForView(questions[idx - 1].answer_config).section_header || '').trim()
              : '';
          const showSecBanner = Boolean(secHeader && secHeader !== prevSecHeader);
          const isAnswered = isAttemptQuestionAnswered(q);
          const isEssay = qt === 'essay';
          const isPending = isEssay && (q.manual_score === null || q.manual_score === undefined);
          const tfPicked = qt === 'true_false_group' ? parseTrueFalseAnswers(q) : [];
          const tfStatements = qt === 'true_false_group' ? cfg.statements || [] : [];
          const tfCorrectSubCount =
            canShowSolutions && qt === 'true_false_group'
              ? tfStatements.filter((st, sIdx) => typeof tfPicked[sIdx] === 'boolean' && tfPicked[sIdx] === st.correct).length
              : 0;

          let isRight = false;
          if (canShowSolutions) {
            if (typeof q.is_correct === 'boolean') {
              isRight = q.is_correct;
            } else if (qt === 'single_choice' || qt === 'true_false') {
              const correctOpt = q.options.find((o) => o.is_correct === 1);
              isRight = Boolean(correctOpt && q.selected_option_id === correctOpt.id);
            } else if (qt === 'multiple_choice') {
              const correctIds = q.options.filter((o) => o.is_correct === 1).map((o) => o.id).sort();
              const pickedIds = (q.selected_option_ids || []).slice().sort();
              isRight =
                correctIds.length > 0 &&
                correctIds.length === pickedIds.length &&
                correctIds.every((id, i) => id === pickedIds[i]);
            } else if (qt === 'true_false_group') {
              isRight = tfStatements.length === 4 && tfCorrectSubCount === 4;
            }
          }
          const isTfPartial =
            canShowSolutions &&
            qt === 'true_false_group' &&
            !isRight &&
            (tfCorrectSubCount > 0 || (typeof q.earned_points === 'number' && q.earned_points > 0));

          const pickedMultiSet = new Set(q.selected_option_ids || []);
          const blankValues =
            qt === 'fill_blank'
              ? parseFillBlankAnswerText(q.answer_text, getQuestionBlankCount(q))
              : [];
          const qReports = reportsByQuestionId.get(q.id) || [];
          const hasPendingQReport = qReports.some(
            (r) => r.status === 'pending' || r.status === 'reviewing'
          );

          return (
            <React.Fragment key={q.id}>
              {showSecBanner && (
                <div className="px-4 py-2.5 rounded-xl bg-slate-100 border border-slate-200 text-xs sm:text-sm font-semibold text-slate-800 leading-relaxed">
                  {secHeader}
                </div>
              )}
            <div className="bg-white border border-slate-200 rounded-xl p-6">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
                <div className="text-xs text-slate-500 flex flex-wrap items-center gap-1.5">
                  <span className="font-semibold text-slate-900">{t('attemptReview.questionNum', { num: idx + 1 })}</span>
                  <span
                    className={`px-1.5 py-0.5 text-[10px] font-medium rounded border ${getQuestionTypeBadgeClasses(qt)}`}
                  >
                    {t(`questionBank.types.${qt}`)}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{q.topic}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{t('attemptReview.points', { points: q.points })}</span>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 font-mono tabular-nums text-slate-600">
                    <Clock className="w-3.5 h-3.5 text-slate-400" />
                    <span>{t('attemptReview.questionTimeLabel', { time: formatDurationUsed(q.time_spent_sec ?? 0) })}</span>
                  </span>
                </div>

                <div className="flex items-center gap-3">
                  {!canShowSolutions ? (
                    <span
                      className={`text-xs font-semibold flex items-center gap-1.5 ${
                        isAnswered ? 'text-blue-700' : 'text-slate-500'
                      }`}
                    >
                      {isAnswered ? t('attemptReview.answeredNeutral') : t('attemptReview.unansweredChoice')}
                    </span>
                  ) : (
                    <div
                      className={`text-xs font-semibold flex items-center gap-1.5 ${
                        isPending
                          ? 'text-amber-700'
                          : isRight
                            ? 'text-emerald-700'
                            : isTfPartial
                              ? 'text-amber-700'
                              : 'text-red-700'
                      }`}
                    >
                      {isPending ? (
                        <>
                          <Clock className="w-4 h-4" />
                          <span>{t('attemptReview.pendingGradingBadge')}</span>
                        </>
                      ) : isRight ? (
                        <>
                          <CheckCircle2 className="w-4 h-4" />
                          <span>
                            {isEssay && q.manual_score !== null && q.manual_score !== undefined
                              ? `${q.manual_score}/${q.points}`
                              : qt === 'true_false_group' && typeof q.earned_points === 'number'
                                ? `${t('attemptReview.answeredCorrect')} (${q.earned_points}/${q.points})`
                                : t('attemptReview.answeredCorrect')}
                          </span>
                        </>
                      ) : isTfPartial ? (
                        <>
                          <CheckCircle2 className="w-4 h-4 text-amber-600" />
                          <span>
                            {t('attemptReview.partialScoreBadge', {
                              earned: q.earned_points ?? 0,
                              total: q.points,
                              correct: tfCorrectSubCount,
                            })}
                          </span>
                        </>
                      ) : (
                        <>
                          <XCircle className="w-4 h-4" />
                          <span>
                            {isEssay && q.manual_score !== null && q.manual_score !== undefined
                              ? `${q.manual_score}/${q.points}`
                              : qt === 'true_false_group' && typeof q.earned_points === 'number'
                                ? `${tfPicked.every((v) => v === null) ? t('attemptReview.unansweredChoice') : t('attemptReview.answeredWrong')} (${q.earned_points}/${q.points})`
                                : !isAnswered
                                  ? t('attemptReview.unansweredChoice')
                                  : t('attemptReview.answeredWrong')}
                          </span>
                        </>
                      )}
                    </div>
                  )}

                  {attempt.can_submit_feedback && (
                    <button
                      type="button"
                      disabled={hasPendingQReport}
                      onClick={() => {
                        setReportTarget({ questionId: q.id, num: idx + 1 });
                        setReportIssueType('wrong_answer');
                        setReportNote('');
                        setReportError('');
                      }}
                      className={`px-2.5 py-1 text-xs font-medium rounded-lg border inline-flex items-center gap-1.5 transition-colors ${
                        hasPendingQReport
                          ? 'bg-slate-100 border-slate-200 text-slate-500 cursor-not-allowed'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-amber-50 hover:border-amber-300 hover:text-amber-900'
                      }`}
                    >
                      <Flag className="w-3.5 h-3.5" />
                      <span>
                        {hasPendingQReport
                          ? t('attemptReview.reportIssue.alreadyReported')
                          : t('attemptReview.reportIssue.btn')}
                      </span>
                    </button>
                  )}
                </div>
              </div>

              <div className="text-base text-slate-900 mb-4 leading-relaxed">
                <MathText text={q.content} />
              </div>

              {q.image_url && (
                <div className="mb-4 border border-slate-200 rounded-lg overflow-hidden bg-slate-50 max-w-lg">
                  <img
                    src={resolveAssetUrl(q.image_url)}
                    alt={t('attemptReview.imageAlt', { num: idx + 1 })}
                    referrerPolicy="no-referrer"
                    className="w-full h-auto max-h-72 object-contain"
                  />
                </div>
              )}

              {isOptType ? (
                <div className="space-y-2">
                  {q.options.map((opt, oIdx) => {
                    const isPicked =
                      qt === 'multiple_choice'
                        ? pickedMultiSet.has(opt.id)
                        : q.selected_option_id === opt.id;
                    const isCorrect = canShowSolutions && opt.is_correct === 1;

                    let boxClass = 'bg-white border-slate-200 text-slate-700';
                    if (!canShowSolutions) {
                      if (isPicked) {
                        boxClass = 'bg-blue-50 border-blue-300 text-blue-950';
                      }
                    } else if (isCorrect) {
                      boxClass = 'bg-emerald-50 border-emerald-400 text-emerald-950';
                    } else if (isPicked && !isCorrect) {
                      boxClass = 'bg-red-50 border-red-300 text-red-950';
                    }

                    return (
                      <div key={opt.id} className={`p-3 rounded-lg border text-sm flex items-start gap-3 ${boxClass}`}>
                        <span className="font-mono font-semibold text-xs mt-0.5 shrink-0">
                          {OPTION_LETTERS[oIdx] || oIdx + 1}.
                        </span>
                        <span className="flex-1">
                          <MathText text={opt.content} />
                        </span>
                        <span className="text-xs font-medium shrink-0 inline-flex items-center gap-1">
                          {canShowSolutions && isCorrect && <Check className="w-3.5 h-3.5 text-emerald-700" />}
                          {!canShowSolutions
                            ? isPicked
                              ? t('attemptReview.yourChoice')
                              : ''
                            : isCorrect && isPicked
                              ? t('attemptReview.yourChoiceCorrect')
                              : isCorrect
                                ? t('attemptReview.correctChoice')
                                : isPicked
                                  ? t('attemptReview.yourChoice')
                                  : ''}
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : qt === 'true_false_group' ? (
                <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden">
                  {tfStatements.map((st, sIdx) => {
                    const picked = tfPicked[sIdx] ?? null;
                    const hasPicked = typeof picked === 'boolean';
                    const isSubCorrect = canShowSolutions && hasPicked && picked === st.correct;
                    const rowClass = !canShowSolutions
                      ? hasPicked
                        ? 'bg-blue-50/40'
                        : 'bg-white'
                      : isSubCorrect
                        ? 'bg-emerald-50/60'
                        : 'bg-red-50/50';
                    return (
                      <div
                        key={st.key || sIdx}
                        className={`px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-sm ${rowClass}`}
                      >
                        <div className="flex items-start gap-2.5 flex-1 min-w-0">
                          <span className="font-mono font-bold text-xs text-slate-700 mt-0.5 shrink-0">
                            {st.key || ['a', 'b', 'c', 'd'][sIdx]})
                          </span>
                          <span className="text-slate-900 flex-1 leading-relaxed">
                            <MathText text={st.text} />
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-xs shrink-0 self-end sm:self-center">
                          <span
                            className={`px-2 py-0.5 rounded border font-semibold ${
                              !hasPicked
                                ? 'bg-white border-slate-300 text-slate-500'
                                : !canShowSolutions
                                  ? 'bg-blue-50 border-blue-300 text-blue-800'
                                  : isSubCorrect
                                    ? 'bg-emerald-100 border-emerald-400 text-emerald-900'
                                    : 'bg-red-100 border-red-300 text-red-900'
                            }`}
                          >
                            {t('attemptReview.studentChoiceCol')}:{' '}
                            {picked === true
                              ? t('examWorkspace.trueBtn')
                              : picked === false
                                ? t('examWorkspace.falseBtn')
                                : t('attemptReview.notSelectedLabel')}
                          </span>
                          {canShowSolutions && (
                            <span
                              className={`px-2 py-0.5 rounded border font-semibold inline-flex items-center gap-1 ${
                                st.correct
                                  ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                                  : 'bg-slate-100 border-slate-300 text-slate-800'
                              }`}
                            >
                              {isSubCorrect ? (
                                <Check className="w-3 h-3 text-emerald-700" />
                              ) : (
                                <X className="w-3 h-3 text-red-600" />
                              )}
                              <span>
                                {t('attemptReview.correctAnswerCol')}:{' '}
                                {st.correct ? t('examWorkspace.trueBtn') : t('examWorkspace.falseBtn')}
                              </span>
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : qt === 'fill_blank' ? (
                <div className="space-y-2.5 text-xs sm:text-sm">
                  <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/70 space-y-1.5">
                    <p className="text-xs font-semibold text-slate-600">{t('attemptReview.yourAnswerLabel')}</p>
                    {blankValues.map((val, bIdx) => (
                      <div key={bIdx} className="flex items-center gap-2">
                        <span className="text-xs text-slate-500 w-20 shrink-0">
                          {t('questionBank.fillBlankSlot', { num: bIdx + 1 })}
                        </span>
                        <span className="font-medium text-slate-900">
                          {val.trim() || <span className="italic text-slate-400">{t('attemptReview.unansweredChoice')}</span>}
                        </span>
                      </div>
                    ))}
                  </div>
                  {canShowSolutions && cfg.blanks && cfg.blanks.length > 0 && (
                    <div className="p-3.5 rounded-lg border border-emerald-200 bg-emerald-50 space-y-1.5">
                      <p className="text-xs font-semibold text-emerald-900">{t('attemptReview.acceptedAnswersLabel')}</p>
                      {cfg.blanks.map((b, bIdx) => (
                        <div key={bIdx} className="flex items-center gap-2 text-emerald-900">
                          <span className="text-xs font-medium w-20 shrink-0">
                            {t('questionBank.fillBlankSlot', { num: bIdx + 1 })}
                          </span>
                          <span className="font-medium">{(b.answers || []).join(' | ')}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : qt === 'short_answer' ? (
                <div className="space-y-2.5 text-xs sm:text-sm">
                  <div
                    className={`p-3.5 rounded-lg border ${
                      canShowSolutions && isRight ? 'bg-emerald-50 border-emerald-300' : 'bg-slate-50 border-slate-200'
                    }`}
                  >
                    <p className="text-xs font-semibold text-slate-600 mb-1">{t('attemptReview.yourAnswerLabel')}</p>
                    <p className="text-slate-900 font-medium whitespace-pre-wrap">
                      {(q.answer_text || '').trim() || (
                        <span className="italic text-slate-400">{t('attemptReview.unansweredChoice')}</span>
                      )}
                    </p>
                  </div>
                  {canShowSolutions && cfg.accepted_answers && cfg.accepted_answers.length > 0 && (
                    <div className="p-3.5 rounded-lg border border-emerald-200 bg-emerald-50">
                      <p className="text-xs font-semibold text-emerald-900 mb-1">
                        {t('attemptReview.acceptedAnswersLabel')}
                      </p>
                      <p className="text-emerald-950 font-medium">{cfg.accepted_answers.join(' | ')}</p>
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-3 text-xs sm:text-sm">
                  <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50/70">
                    <p className="text-xs font-semibold text-slate-600 mb-1">{t('attemptReview.yourAnswerLabel')}</p>
                    <p className="text-slate-900 whitespace-pre-wrap leading-relaxed">
                      {(q.answer_text || '').trim() || (
                        <span className="italic text-slate-400">{t('attemptReview.unansweredChoice')}</span>
                      )}
                    </p>
                  </div>

                  {q.manual_score !== null && q.manual_score !== undefined && (
                    <div className="p-3 rounded-lg bg-blue-50 border border-blue-200 text-xs font-semibold text-blue-900 flex items-center justify-between">
                      <span>{t('attemptReview.manualGradeLabel')}</span>
                      <span className="font-mono tabular-nums">
                        {q.manual_score} / {q.points}
                      </span>
                    </div>
                  )}

                  {canGradeEssays && (
                    <div className="p-3.5 rounded-lg bg-blue-50/60 border border-blue-200 flex flex-wrap items-center justify-between gap-3">
                      <label
                        htmlFor={`essay-grade-${q.id}`}
                        className="text-xs font-semibold text-blue-950"
                      >
                        {t('attemptReview.manualGradeInputLabel', { max: q.points })}
                      </label>
                      <input
                        id={`essay-grade-${q.id}`}
                        type="number"
                        min={0}
                        max={q.points}
                        step={0.25}
                        value={essayScoreDrafts[q.id] ?? ''}
                        onChange={(e) => {
                          const val = e.target.value;
                          setEssayScoreDrafts((prev) => ({ ...prev, [q.id]: val }));
                        }}
                        className="w-28 px-3 py-1.5 text-sm font-mono text-right bg-white border border-blue-300 rounded-lg"
                      />
                    </div>
                  )}

                  {canShowSolutions && cfg.sample_answer && (
                    <div className="p-3.5 rounded-lg border border-emerald-200 bg-emerald-50">
                      <p className="text-xs font-semibold text-emerald-900 mb-1">
                        {t('attemptReview.sampleAnswerLabel')}
                      </p>
                      <div className="text-emerald-950">
                        <MathText text={cfg.sample_answer} />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {canShowSolutions && q.explanation && (
                <div className="mt-4 pt-3 border-t border-slate-100 text-sm text-slate-700">
                  <span className="font-semibold text-slate-900">{t('attemptReview.explanation')} </span>
                  <MathText text={q.explanation} />
                </div>
              )}

              {/* Student Question Issue Reports History for this question */}
              {qReports.length > 0 && (
                <div className="mt-4 pt-3 border-t border-slate-100 space-y-2">
                  {qReports.map((rep) => (
                    <div key={rep.id} className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span
                            className={`inline-flex px-2 py-0.5 rounded border font-semibold ${getReportStatusBadgeClass(
                              rep.status
                            )}`}
                          >
                            {t(`attemptReview.reportIssue.statuses.${rep.status}`)}
                          </span>
                          <span className="font-medium text-slate-700">
                            {t(`attemptReview.reportIssue.types.${rep.issue_type}`)}
                          </span>
                        </div>
                        <span className="font-mono text-slate-500">{formatDateTime(rep.created_at)}</span>
                      </div>
                      <p className="text-slate-700">{rep.note}</p>
                      {rep.teacher_note && (
                        <p className="text-blue-900 bg-blue-50 border border-blue-200 rounded px-2.5 py-1.5 mt-1">
                          <span className="font-semibold">{t('attemptReview.reportIssue.teacherReply')} </span>
                          {rep.teacher_note}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
            </React.Fragment>
          );
        })}
      </div>

      {/* Question Issue Report Modal */}
      {reportTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <h3 className="font-display text-lg font-bold text-slate-900">
                {t('attemptReview.reportIssue.modalTitle', { num: reportTarget.num })}
              </h3>
              <button
                type="button"
                onClick={() => setReportTarget(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
                aria-label={t('common.close')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitQuestionReport} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  {t('attemptReview.reportIssue.typeLabel')}
                </label>
                <select
                  value={reportIssueType}
                  onChange={(e) => setReportIssueType(e.target.value as QuestionIssueType)}
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {ISSUE_TYPES.map((typeKey) => (
                    <option key={typeKey} value={typeKey}>
                      {t(`attemptReview.reportIssue.types.${typeKey}`)}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  {t('attemptReview.reportIssue.noteLabel')}
                </label>
                <textarea
                  rows={4}
                  required
                  minLength={3}
                  maxLength={1000}
                  value={reportNote}
                  onChange={(e) => setReportNote(e.target.value)}
                  placeholder={t('attemptReview.reportIssue.notePlaceholder')}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              {reportError && <p className="text-xs font-medium text-red-700">{reportError}</p>}

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  disabled={submittingReport}
                  onClick={() => setReportTarget(null)}
                  className="px-4 py-2 text-sm font-medium border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={submittingReport || reportNote.trim().length < 3}
                  className="px-4 py-2 text-sm font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg inline-flex items-center gap-2 disabled:opacity-50"
                >
                  <Send className="w-4 h-4" />
                  <span>
                    {submittingReport
                      ? t('attemptReview.reportIssue.submittingBtn')
                      : t('attemptReview.reportIssue.submitBtn')}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Regrade Request Modal */}
      {showRegradeModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <h3 className="font-display text-lg font-bold text-slate-900">
                {t('attemptReview.regrade.modalTitle')}
              </h3>
              <button
                type="button"
                onClick={() => setShowRegradeModal(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
                aria-label={t('common.close')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              {t('attemptReview.regrade.modalDesc')}
            </p>

            <form onSubmit={handleSubmitRegradeRequest} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  {t('attemptReview.regrade.noteLabel')}
                </label>
                <textarea
                  rows={4}
                  required
                  minLength={5}
                  maxLength={1500}
                  value={regradeNote}
                  onChange={(e) => setRegradeNote(e.target.value)}
                  placeholder={t('attemptReview.regrade.notePlaceholder')}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              {regradeError && <p className="text-xs font-medium text-red-700">{regradeError}</p>}

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  disabled={submittingRegrade}
                  onClick={() => setShowRegradeModal(false)}
                  className="px-4 py-2 text-sm font-medium border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={submittingRegrade || regradeNote.trim().length < 5}
                  className="px-4 py-2 text-sm font-medium bg-amber-600 hover:bg-amber-700 text-white rounded-lg inline-flex items-center gap-2 disabled:opacity-50"
                >
                  <Send className="w-4 h-4" />
                  <span>
                    {submittingRegrade
                      ? t('attemptReview.regrade.submittingBtn')
                      : t('attemptReview.regrade.submitBtn')}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
