import { AlertTriangle, Clock, Loader2, Trash2, X } from 'lucide-react';
import React, { useEffect } from 'react';
import { useDeleteWithCountdown } from '../hooks/useDeleteWithCountdown.ts';
import { useTranslation } from '../i18n/index.tsx';

export interface ConfirmDeleteDialogSecondaryAction {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  icon?: React.ReactNode;
}

export interface ConfirmDeleteDialogProps {
  isOpen: boolean;
  itemName?: string;
  title?: string;
  question?: string;
  description?: React.ReactNode;
  warningText?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  executingLabel?: string;
  countdownDuration?: number;
  tone?: 'danger' | 'warning';
  icon?: React.ReactNode;
  error?: string | null;
  secondaryAction?: ConfirmDeleteDialogSecondaryAction;
  maxWidthClass?: string;
  onCancel: () => void;
  onConfirm: () => void | Promise<void>;
}

export const ConfirmDeleteDialog: React.FC<ConfirmDeleteDialogProps> = ({
  isOpen,
  itemName,
  title,
  question,
  description,
  warningText,
  confirmLabel,
  cancelLabel,
  executingLabel,
  countdownDuration = 5,
  tone = 'danger',
  icon,
  error,
  secondaryAction,
  maxWidthClass = 'max-w-md',
  onCancel,
  onConfirm,
}) => {
  const { t } = useTranslation();

  const {
    isCounting,
    isExecuting,
    secondsLeft,
    progressPercent,
    internalError,
    startCountdown,
    cancel,
  } = useDeleteWithCountdown({
    isOpen,
    durationSeconds: countdownDuration,
    onConfirm,
    onCancel,
  });

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        cancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, cancel]);

  if (!isOpen) return null;

  const isWarning = tone === 'warning';
  const resolvedTitle = title || t('confirmDelete.title');
  const resolvedQuestion =
    question ||
    (itemName
      ? t('confirmDelete.question', { name: itemName })
      : t('confirmDelete.questionGeneric'));
  const resolvedConfirmLabel = confirmLabel || t('confirmDelete.confirmBtn');
  const resolvedCancelLabel = cancelLabel || t('confirmDelete.cancelBtn');
  const resolvedExecutingLabel = executingLabel || t('confirmDelete.executing');
  const displayError = error || internalError;
  const countdownSteps = Array.from({ length: countdownDuration }, (_, i) => countdownDuration - i);
  const confirmDisabled = isCounting || isExecuting;

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-900/60 dark:bg-slate-950/75 backdrop-blur-[1px] flex items-center justify-center p-4"
      onClick={cancel}
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-delete-dialog-title"
    >
      <div
        className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl ${maxWidthClass} w-full p-5 sm:p-6 space-y-4 shadow-xl text-slate-900 dark:text-slate-100`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span
              className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
                isWarning
                  ? 'bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-800 text-amber-600 dark:text-amber-400'
                  : 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400'
              }`}
            >
              {icon || (isWarning ? <AlertTriangle className="w-5 h-5" /> : <Trash2 className="w-5 h-5" />)}
            </span>
            <h3
              id="confirm-delete-dialog-title"
              className="font-display text-lg font-bold text-slate-900 dark:text-slate-100 leading-snug break-words"
            >
              {resolvedTitle}
            </h3>
          </div>
          <button
            type="button"
            disabled={isExecuting}
            onClick={cancel}
            className="p-1.5 text-slate-400 hover:text-slate-700 dark:text-slate-500 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg disabled:opacity-40 transition-colors"
            aria-label={t('common.close')}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="space-y-2.5 text-sm">
          <p className="font-medium text-slate-800 dark:text-slate-100 leading-relaxed break-words">
            {resolvedQuestion}
          </p>

          {description && (
            <div className="text-slate-600 dark:text-slate-300 leading-relaxed">{description}</div>
          )}

          {warningText && (
            <div className="rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/80 px-3 py-2 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
              <span>{warningText}</span>
            </div>
          )}
        </div>

        {(isCounting || isExecuting) && (
          <div
            className={`rounded-xl border p-3.5 space-y-2.5 ${
              isWarning
                ? 'bg-amber-50/90 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800'
                : 'bg-rose-50/90 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800'
            }`}
            aria-live="polite"
          >
            <div className="flex items-center justify-between gap-2 text-xs sm:text-sm font-semibold">
              <div
                className={`flex items-center gap-2 flex-wrap ${
                  isWarning
                    ? 'text-amber-800 dark:text-amber-200'
                    : 'text-rose-800 dark:text-rose-200'
                }`}
              >
                {isExecuting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    <span>{resolvedExecutingLabel}</span>
                  </>
                ) : (
                  <>
                    <Clock className="w-4 h-4 shrink-0" />
                    <span>{t('confirmDelete.countdownPrefix')}</span>
                    <span className="inline-flex items-center gap-1 font-mono">
                      {countdownSteps.map((step) => {
                        const isActive = step === secondsLeft;
                        const isElapsed = step > secondsLeft;
                        return (
                          <span
                            key={step}
                            className={`transition-colors ${
                              isActive
                                ? isWarning
                                  ? 'text-amber-700 dark:text-amber-300 font-extrabold scale-110'
                                  : 'text-rose-700 dark:text-rose-300 font-extrabold scale-110'
                                : isElapsed
                                  ? 'opacity-35 line-through'
                                  : 'opacity-75'
                            }`}
                          >
                            {step}...
                          </span>
                        );
                      })}
                    </span>
                  </>
                )}
              </div>

              {isCounting && (
                <span
                  className={`px-2 py-0.5 rounded-full text-xs font-mono font-bold shrink-0 ${
                    isWarning
                      ? 'bg-amber-200/80 dark:bg-amber-900 text-amber-900 dark:text-amber-100'
                      : 'bg-rose-200/80 dark:bg-rose-900 text-rose-900 dark:text-rose-100'
                  }`}
                >
                  {secondsLeft}s
                </span>
              )}
            </div>

            <div
              className={`w-full h-2 rounded-full overflow-hidden ${
                isWarning
                  ? 'bg-amber-200/70 dark:bg-amber-900/60'
                  : 'bg-rose-200/70 dark:bg-rose-900/60'
              }`}
              role="progressbar"
              aria-label={t('confirmDelete.progressAria')}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(progressPercent)}
            >
              <div
                className={`h-full rounded-full ${
                  isWarning
                    ? 'bg-amber-600 dark:bg-amber-500'
                    : 'bg-rose-600 dark:bg-rose-500'
                }`}
                style={{ width: `${progressPercent}%` }}
              />
            </div>

            {isCounting && (
              <p className="text-[11px] text-slate-600 dark:text-slate-300">
                {t('confirmDelete.cancelHint')}
              </p>
            )}
          </div>
        )}

        {displayError && (
          <div className="rounded-lg bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
            {displayError}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          {secondaryAction && !isCounting && !isExecuting && (
            <button
              type="button"
              disabled={secondaryAction.disabled}
              onClick={secondaryAction.onClick}
              className="px-3.5 py-2 text-sm font-medium border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-900/50 text-amber-800 dark:text-amber-200 rounded-lg inline-flex items-center gap-1.5 disabled:opacity-50 mr-auto"
            >
              {secondaryAction.icon}
              <span>{secondaryAction.label}</span>
            </button>
          )}

          <button
            type="button"
            disabled={isExecuting}
            onClick={cancel}
            className={`px-4 py-2 text-sm font-medium border rounded-lg transition-colors disabled:opacity-50 ${
              isCounting
                ? 'border-slate-400 dark:border-slate-500 bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 hover:bg-slate-200 dark:hover:bg-slate-700 font-semibold'
                : 'border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            {resolvedCancelLabel}
          </button>

          <button
            type="button"
            disabled={confirmDisabled}
            onClick={startCountdown}
            className={`px-4 py-2 text-sm font-medium text-white rounded-lg inline-flex items-center gap-1.5 transition-colors disabled:opacity-60 disabled:cursor-not-allowed ${
              isWarning
                ? 'bg-amber-600 hover:bg-amber-700 dark:bg-amber-600 dark:hover:bg-amber-500'
                : 'bg-rose-600 hover:bg-rose-700 dark:bg-rose-600 dark:hover:bg-rose-500'
            }`}
          >
            {isExecuting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{resolvedExecutingLabel}</span>
              </>
            ) : isCounting ? (
              <>
                <Clock className="w-4 h-4" />
                <span>{t('confirmDelete.countingBtn', { seconds: secondsLeft })}</span>
              </>
            ) : (
              <>
                {icon || <Trash2 className="w-4 h-4" />}
                <span>{resolvedConfirmLabel}</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
