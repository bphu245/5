import { Check, Copy, Edit3, Lock, Plus, Trash2, X } from 'lucide-react';
import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from '../i18n/index.tsx';
import { apiFetch } from '../lib/api.ts';
import { buildOriginUrl, resolveAssetUrl } from '../lib/basePath.ts';
import {
  getQuestionTypeBadgeClasses,
  isOptionBasedQuestionType,
  normalizeAnswerConfigForView,
  normalizeQuestionTypeClient,
} from '../lib/questionTypes.ts';
import type { ExamDetailQuestion, ExamDetailResponse } from '../types.ts';
import { ConfirmDeleteDialog } from './ConfirmDeleteDialog.tsx';
import { MathText } from './MathText.tsx';
import { QuestionFormModal } from './QuestionFormModal.tsx';

interface ExamDetailModalProps {
  examId: number | null;
  canEdit?: boolean;
  onClose: () => void;
  onEdit: (examId: number) => void;
  onChanged?: () => void;
}

const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

export const ExamDetailModal: React.FC<ExamDetailModalProps> = ({
  examId,
  canEdit,
  onClose,
  onEdit,
  onChanged,
}) => {
  const { t, formatDateTime, translateError } = useTranslation();
  const [data, setData] = useState<ExamDetailResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [copiedLink, setCopiedLink] = useState(false);

  const [showQuestionForm, setShowQuestionForm] = useState(false);
  const [editingQuestion, setEditingQuestion] = useState<ExamDetailQuestion | null>(null);
  const [confirmDeleteQuestion, setConfirmDeleteQuestion] = useState<ExamDetailQuestion | null>(null);

  const DIFF_LABELS: Record<string, string> = {
    easy: t('common.difficulty.easy'),
    medium: t('common.difficulty.medium'),
    hard: t('common.difficulty.hard'),
  };

  const loadDetail = useCallback(async (id: number) => {
    const res = await apiFetch<ExamDetailResponse>(`/api/exams/${id}`);
    setData(res);
  }, []);

  useEffect(() => {
    if (examId === null) {
      setData(null);
      setActionError('');
      setConfirmDeleteQuestion(null);
      setShowQuestionForm(false);
      setEditingQuestion(null);
      return;
    }
    let active = true;
    setLoading(true);
    setError('');
    setActionError('');
    apiFetch<ExamDetailResponse>(`/api/exams/${examId}`)
      .then((res) => {
        if (active) setData(res);
      })
      .catch((err) => {
        if (active) setError(translateError(err, 'exams.detailModal.loadError'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [examId, translateError]);

  if (examId === null) return null;

  const effectiveCanEdit = canEdit ?? (data ? data.exam.permission !== 'view' : false);

  const handleDeleteQuestion = async (qId: number) => {
    if (!data) return;
    setActionError('');
    try {
      await apiFetch(`/api/exams/${data.exam.id}/questions/${qId}`, { method: 'DELETE' });
      setConfirmDeleteQuestion(null);
      await loadDetail(data.exam.id);
      onChanged?.();
    } catch (err) {
      const msg = translateError(err, 'questionBank.errors.deleteFailed');
      setActionError(msg);
      throw new Error(msg);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white border border-slate-200 rounded-xl max-w-4xl w-full my-6 flex flex-col max-h-[90vh]">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4 shrink-0">
          <h3 className="font-display text-lg font-bold text-slate-900">{t('exams.detailModal.title')}</h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
            aria-label={t('exams.detailModal.closeAria')}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto flex-1 space-y-5">
          {loading ? (
            <div className="py-10 text-center text-sm text-slate-600">{t('exams.detailModal.loading')}</div>
          ) : error ? (
            <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800">{error}</div>
          ) : data ? (
            <>
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-5 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="text-xs text-slate-500 mb-1 flex flex-wrap items-center gap-x-1.5 gap-y-1">
                      <span>{data.exam.subject_name}</span>
                      <span>·</span>
                      <span className={data.exam.is_published === 1 ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'}>
                        {data.exam.is_published === 1 ? t('exams.detailModal.published') : t('exams.detailModal.draft')}
                      </span>
                      {data.exam.is_owner === false && (
                        <>
                          <span>·</span>
                          <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-800 border border-blue-200 font-medium">
                            {data.exam.creator_name
                              ? t('common.sharedFrom', { name: data.exam.creator_name })
                              : t('common.sharedBadge')}{' '}
                            · {data.exam.permission === 'edit' ? t('common.canEdit') : t('common.viewOnly')}
                          </span>
                        </>
                      )}
                    </div>
                    <h4 className="font-display text-xl font-bold text-slate-900">{data.exam.title}</h4>
                    {data.exam.description && (
                      <p className="text-sm text-slate-600 mt-1">{data.exam.description}</p>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-200 text-xs">
                  <div>
                    <p className="text-slate-500">{t('exams.detailModal.questionsLabel')}</p>
                    <p className="font-mono font-semibold text-slate-900 mt-0.5">
                      {t('common.units.questions', { count: data.questions.length })}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">{t('exams.detailModal.durationLabel')}</p>
                    <p className="font-mono font-semibold text-slate-900 mt-0.5">
                      {t('common.units.minutes', { count: data.exam.duration_min })}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">{t('exams.detailModal.maxAttemptsLabel')}</p>
                    <p className="font-mono font-semibold text-slate-900 mt-0.5">
                      {t('common.units.attempts', { count: data.exam.max_attempts })}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">{t('exams.detailModal.scopeLabel')}</p>
                    <p className="font-medium text-slate-900 mt-0.5">
                      {data.exam.is_public === 1 || !data.exam.assigned_classes || data.exam.assigned_classes.length === 0
                        ? t('exams.detailModal.publicScope')
                        : data.exam.assigned_classes.map((c) => c.code).join(', ')}
                    </p>
                  </div>
                </div>

                <div className="text-xs text-slate-600 flex flex-wrap gap-x-4 gap-y-1.5 pt-1 items-center">
                  <span>
                    {t('exams.detailModal.openAtLabel')}{' '}
                    {data.exam.start_at ? formatDateTime(data.exam.start_at) : t('common.unrestricted')}
                  </span>
                  <span>
                    {t('exams.detailModal.closeAtLabel')}{' '}
                    {data.exam.end_at ? formatDateTime(data.exam.end_at) : t('common.unrestricted')}
                  </span>
                  <span>
                    {t('exams.detailModal.passScoreLabel')}{' '}
                    <strong className="font-mono text-slate-900">
                      {data.exam.pass_score !== null && data.exam.pass_score !== undefined
                        ? `${data.exam.pass_score}/10`
                        : '5/10'}
                    </strong>
                  </span>
                  {data.exam.has_password && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800 font-medium">
                      <Lock className="w-3 h-3" />
                      <span>{t('exams.detailModal.passwordProtected')}</span>
                    </span>
                  )}
                  <span>
                    {t('exams.detailModal.shuffleQuestionsLabel')}{' '}
                    {data.exam.shuffle_questions === 1 ? t('common.yes') : t('common.no')}
                  </span>
                  <span>
                    {t('exams.detailModal.shuffleOptionsLabel')}{' '}
                    {data.exam.shuffle_options === 1 ? t('common.yes') : t('common.no')}
                  </span>
                  <span>
                    {t('exams.detailModal.showScoreLabel')}{' '}
                    {Number(data.exam.show_score_after_submit ?? 1) === 1 ? t('common.yes') : t('common.no')}
                  </span>
                  <span>
                    {t('exams.detailModal.reviewModeLabel')}{' '}
                    {t(
                      `examBuilder.reviewModes.${
                        data.exam.review_mode || (data.exam.allow_review === 1 ? 'after_submit' : 'never')
                      }`
                    )}
                  </span>
                  <span>
                    {t('exams.detailModal.scoreModeLabel')}{' '}
                    <strong>
                      {t(
                        `examBuilder.scoreModes.${
                          data.exam.score_mode === 'latest' || data.exam.score_mode === 'average'
                            ? data.exam.score_mode
                            : 'highest'
                        }`
                      )}
                    </strong>
                  </span>
                </div>

                {(data.exam.is_public === 1 || !data.exam.assigned_classes || data.exam.assigned_classes.length === 0) && (
                  <div className="pt-2 border-t border-slate-200 flex flex-wrap items-center gap-2 text-xs">
                    <span className="text-slate-500">{t('exams.detailModal.publicLinkLabel')}</span>
                    <code className="px-2 py-1 rounded bg-white border border-slate-200 font-mono text-[11px] text-slate-800">
                      {buildOriginUrl(`/?examId=${data.exam.id}`)}
                    </code>
                    <button
                      type="button"
                      onClick={() => {
                        const url = buildOriginUrl(`/?examId=${data.exam.id}`);
                        navigator.clipboard?.writeText(url).catch(() => {});
                        setCopiedLink(true);
                        window.setTimeout(() => setCopiedLink(false), 2000);
                      }}
                      className="px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-medium inline-flex items-center gap-1"
                    >
                      {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedLink ? t('examBuilder.targetAudience.copied') : t('examBuilder.targetAudience.copyLink')}</span>
                    </button>
                  </div>
                )}
              </div>

              {actionError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                  {actionError}
                </div>
              )}

              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h5 className="font-display text-sm font-bold text-slate-900">
                    {t('exams.detailModal.questionList', { count: data.questions.length })}
                  </h5>
                  {effectiveCanEdit && (
                    <button
                      type="button"
                      onClick={() => {
                        setActionError('');
                        setEditingQuestion(null);
                        setShowQuestionForm(true);
                      }}
                      className="px-3 py-1.5 text-xs font-medium bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg inline-flex items-center gap-1.5"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{t('exams.detailModal.addQuestionBtn')}</span>
                    </button>
                  )}
                </div>

                {data.questions.map((q, idx) => {
                  const qt = normalizeQuestionTypeClient(q.question_type);
                  const isOptType = isOptionBasedQuestionType(qt);
                  const cfg = normalizeAnswerConfigForView(q.answer_config);
                  const prevHeader =
                    idx > 0 ? normalizeAnswerConfigForView(data.questions[idx - 1].answer_config).section_header || '' : '';
                  const showSectionBanner = cfg.section_header && cfg.section_header !== prevHeader;
                  return (
                    <React.Fragment key={q.id}>
                      {showSectionBanner && (
                        <div className="px-3.5 py-2.5 rounded-lg bg-slate-100 border border-slate-200 text-xs sm:text-sm font-semibold text-slate-800">
                          {cfg.section_header}
                        </div>
                      )}
                      <div className="border border-slate-200 rounded-xl p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                          <span className="flex flex-wrap items-center gap-1.5">
                            <strong className="text-slate-900">
                              {t('exams.detailModal.questionPrefix', { num: idx + 1 })}
                            </strong>
                            <span
                              className={`px-1.5 py-0.5 text-[10px] font-medium rounded border ${getQuestionTypeBadgeClasses(qt)}`}
                            >
                              {t(`questionBank.types.${qt}`)}
                            </span>
                            <span>· {q.topic} · {DIFF_LABELS[q.difficulty] || q.difficulty}</span>
                          </span>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono tabular-nums">
                              {t('exams.detailModal.points', { points: q.points })}
                            </span>
                            {effectiveCanEdit && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActionError('');
                                    setEditingQuestion(q);
                                    setShowQuestionForm(true);
                                  }}
                                  className="px-2 py-1 text-[11px] font-medium border border-slate-200 rounded hover:bg-slate-50 text-slate-700 inline-flex items-center gap-1"
                                >
                                  <Edit3 className="w-3 h-3" />
                                  <span>{t('common.edit')}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActionError('');
                                    setConfirmDeleteQuestion(q);
                                  }}
                                  className="px-2 py-1 text-[11px] font-medium border border-slate-200 rounded hover:bg-red-50 hover:text-red-700 hover:border-red-200 text-slate-600 inline-flex items-center gap-1"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  <span>{t('common.delete')}</span>
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                        <div className="text-sm text-slate-900 leading-relaxed">
                          <MathText text={q.content} />
                        </div>
                        {q.image_url && (
                          <div className="border border-slate-200 rounded-lg overflow-hidden bg-slate-50 max-w-md">
                            <img
                              src={resolveAssetUrl(q.image_url)}
                              alt={t('exams.detailModal.imageAlt', { num: idx + 1 })}
                              referrerPolicy="no-referrer"
                              className="w-full h-auto max-h-56 object-contain"
                            />
                          </div>
                        )}
                        {isOptType ? (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {q.options.map((opt, oIdx) => {
                              const isCorrect = Boolean(opt.is_correct);
                              return (
                                <div
                                  key={opt.id || oIdx}
                                  className={`px-3 py-2 rounded-lg border text-xs sm:text-sm flex items-start gap-2 ${
                                    isCorrect
                                      ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                                      : 'bg-white border-slate-200 text-slate-700'
                                  }`}
                                >
                                  <span className="font-mono font-semibold shrink-0">
                                    {OPTION_LETTERS[oIdx] || oIdx + 1}.
                                  </span>
                                  <span className="flex-1">
                                    <MathText text={opt.content} />
                                  </span>
                                  {isCorrect && <Check className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />}
                                </div>
                              );
                            })}
                          </div>
                        ) : qt === 'true_false_group' ? (
                          <div className="space-y-1.5">
                            {(cfg.statements || []).map((st) => (
                              <div
                                key={st.key}
                                className="px-3 py-2 rounded-lg border border-slate-200 bg-slate-50/70 text-xs sm:text-sm flex items-center justify-between gap-3"
                              >
                                <div className="flex items-start gap-2 min-w-0 flex-1">
                                  <span className="font-mono font-semibold text-teal-800 shrink-0">{st.key})</span>
                                  <span className="text-slate-800">
                                    <MathText text={st.text} />
                                  </span>
                                </div>
                                <span
                                  className={`px-2 py-0.5 rounded text-[11px] font-semibold shrink-0 ${
                                    st.correct
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : 'bg-rose-100 text-rose-800'
                                  }`}
                                >
                                  {st.correct ? t('examWorkspace.trueBtn') : t('examWorkspace.falseBtn')}
                                </span>
                              </div>
                            ))}
                          </div>
                        ) : qt === 'fill_blank' ? (
                          <div className="p-3 rounded-lg bg-amber-50/70 border border-amber-200 space-y-1 text-xs">
                            {(cfg.blanks || []).map((b, bIdx) => (
                              <div key={bIdx}>
                                <span className="font-semibold text-amber-900 mr-1.5">
                                  {t('questionBank.fillBlankSlot', { num: bIdx + 1 })}
                                </span>
                                <span>{(b.answers || []).join(' | ')}</span>
                              </div>
                            ))}
                          </div>
                        ) : qt === 'short_answer' ? (
                          <div className="p-3 rounded-lg bg-violet-50/70 border border-violet-200 text-xs">
                            <span className="font-semibold text-violet-900 mr-1.5">
                              {t('questionBank.shortAnswerAccepted')}
                            </span>
                            <span>{(cfg.accepted_answers || []).join(' | ')}</span>
                          </div>
                        ) : (
                          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700">
                            {cfg.sample_answer ? (
                              <>
                                <span className="font-semibold text-slate-800 mr-1.5">
                                  {t('questionBank.essaySampleLabel')}
                                </span>
                                <MathText text={cfg.sample_answer} />
                              </>
                            ) : (
                              <span className="italic text-slate-500">{t('questionBank.essayNoSample')}</span>
                            )}
                          </div>
                        )}
                        {q.explanation && (
                          <div className="pt-2 border-t border-slate-100 text-xs text-slate-600">
                            <span className="font-semibold text-slate-700">{t('exams.detailModal.explanation')} </span>
                            <MathText text={q.explanation} />
                          </div>
                        )}
                      </div>
                    </React.Fragment>
                  );
                })}
              </div>
            </>
          ) : null}
        </div>

        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50/70 flex justify-end gap-3 shrink-0 rounded-b-xl">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium border border-slate-300 bg-white rounded-lg text-slate-700 hover:bg-slate-50"
          >
            {t('common.close')}
          </button>
          {data && effectiveCanEdit && (
            <button
              type="button"
              onClick={() => {
                const id = data.exam.id;
                onClose();
                onEdit(id);
              }}
              className="px-4 py-2 text-sm font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800 flex items-center gap-2"
            >
              <Edit3 className="w-4 h-4" />
              <span>{t('exams.detailModal.editBtn')}</span>
            </button>
          )}
        </div>
      </div>

      {data && (
        <QuestionFormModal
          open={showQuestionForm}
          question={editingQuestion}
          examId={data.exam.id}
          onClose={() => {
            setShowQuestionForm(false);
            setEditingQuestion(null);
          }}
          onSaved={async () => {
            setShowQuestionForm(false);
            setEditingQuestion(null);
            await loadDetail(data.exam.id);
            onChanged?.();
          }}
        />
      )}

      <ConfirmDeleteDialog
        isOpen={Boolean(confirmDeleteQuestion)}
        title={t('confirmDelete.items.examQuestionTitle')}
        itemName={
          confirmDeleteQuestion
            ? t('confirmDelete.items.examQuestionName', {
                name: `${confirmDeleteQuestion.content.slice(0, 70)}${confirmDeleteQuestion.content.length > 70 ? '...' : ''}`,
              })
            : undefined
        }
        warningText={t('confirmDelete.cannotUndoWarning')}
        onCancel={() => setConfirmDeleteQuestion(null)}
        onConfirm={async () => {
          if (!confirmDeleteQuestion) return;
          await handleDeleteQuestion(confirmDeleteQuestion.id);
        }}
      />
    </div>
  );
};
