import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  Clock,
  Flag,
  LayoutList,
  Maximize2,
  Rows3,
  Send,
  ShieldAlert,
  Wifi,
  WifiOff,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from '../i18n/index.tsx';
import { apiFetch } from '../lib/api.ts';
import { resolveAssetUrl } from '../lib/basePath.ts';
import {
  exitFullscreenSafe,
  isCurrentlyFullscreen,
  isFullscreenSupported,
  lockProctorKeys,
  requestFullscreenSafe,
  unlockProctorKeys,
} from '../lib/fullscreen.ts';
import { preloadLowScoreSound } from '../lib/lowScoreSound.ts';
import {
  getQuestionBlankCount,
  getQuestionTypeBadgeClasses,
  isAttemptQuestionAnswered,
  isAttemptQuestionPartiallyAnswered,
  isOptionBasedQuestionType,
  normalizeQuestionTypeClient,
  parseFillBlankAnswerText,
  parseTrueFalseAnswers,
  serializeFillBlankValues,
} from '../lib/questionTypes.ts';
import type { AttemptDetailResponse, AttemptQuestion, ViolationWeights } from '../types.ts';
import { MathText } from './MathText.tsx';

interface ExamWorkspaceProps {
  attemptId: number;
  onFinished: (attemptId: number, meta?: { justSubmitted?: boolean }) => void;
  onExit: () => void;
}

interface BehaviorResponse {
  ok: boolean;
  deduplicated?: boolean;
  log_id?: number;
  violation_count?: number;
  weighted_violations?: number;
  event_weight?: number;
  is_flagged?: boolean;
  action_triggered?: string | null;
  auto_submit_reason?: string | null;
  submitted?: boolean;
  free_warnings?: number;
  penalty_per_violation?: number;
  violation_weights?: ViolationWeights;
  auto_submit_enabled?: boolean;
  auto_submit_threshold?: number;
  current_penalty?: number;
}

const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

export const ExamWorkspace: React.FC<ExamWorkspaceProps> = ({ attemptId, onFinished, onExit }) => {
  const { t, formatTime, translateError } = useTranslation();
  const [data, setData] = useState<AttemptDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [currentIdx, setCurrentIdx] = useState(0);
  const [viewMode, setViewMode] = useState<'single' | 'all'>('single');
  const [answers, setAnswers] = useState<Record<number, number | null>>({});
  const [multiAnswers, setMultiAnswers] = useState<Record<number, number[]>>({});
  const [textAnswers, setTextAnswers] = useState<Record<number, string>>({});
  const [trueFalseAnswers, setTrueFalseAnswers] = useState<
    Record<number, [boolean | null, boolean | null, boolean | null, boolean | null]>
  >({});
  const [flagged, setFlagged] = useState<Record<number, boolean>>(() => {
    try {
      const raw = sessionStorage.getItem(`khaothi_flagged_${attemptId}`);
      return raw ? (JSON.parse(raw) as Record<number, boolean>) : {};
    } catch {
      return {};
    }
  });
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [lastSavedTime, setLastSavedTime] = useState('');
  const [remainingSec, setRemainingSec] = useState<number | null>(null);
  const [showConfirmSubmit, setShowConfirmSubmit] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [isOnline, setIsOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);

  // Proctoring & lockdown state
  const [violationCount, setViolationCount] = useState(0);
  const [weightedViolations, setWeightedViolations] = useState(0);
  const [freeWarnings, setFreeWarnings] = useState(3);
  const [penaltyPerViolation, setPenaltyPerViolation] = useState(1);
  const [autoSubmitEnabled, setAutoSubmitEnabled] = useState(false);
  const [autoSubmitThreshold, setAutoSubmitThreshold] = useState(5);
  const [isFlaggedAttempt, setIsFlaggedAttempt] = useState(false);
  const [breakdown, setBreakdown] = useState({
    fullscreen_exit: 0,
    tab_switch: 0,
    window_blur: 0,
    copy_attempt: 0,
    paste_attempt: 0,
    context_menu: 0,
  });
  const [fullscreenGate, setFullscreenGate] = useState<'none' | 'reload_needed' | 'exited_violation'>('none');
  const [fullscreenError, setFullscreenError] = useState('');
  const [tabMasked, setTabMasked] = useState(false);
  const [thresholdNotice, setThresholdNotice] = useState('');
  const [contextBlockedNotice, setContextBlockedNotice] = useState('');
  const [violationAlert, setViolationAlert] = useState<{
    eventType: 'fullscreen_exit' | 'tab_switch' | 'window_blur' | 'copy_attempt' | 'paste_attempt' | 'context_menu';
    count: number;
    remaining: number;
    max: number;
    time: string;
  } | null>(null);
  const [autoSubmittingViolation, setAutoSubmittingViolation] = useState(false);

  const fsSupported = useMemo(() => isFullscreenSupported(), []);

  const serverOffsetRef = useRef(0);
  const autoSubmittedRef = useRef(false);
  const isExitingRef = useRef(false);
  const lastLogRef = useRef<Record<string, number>>({});
  const lastIncidentTsRef = useRef(0);
  const monitoringGraceUntilRef = useRef(0);
  const fullscreenGateRef = useRef<'none' | 'reload_needed' | 'exited_violation'>('none');
  const pendingBlurTimerRef = useRef<number | null>(null);
  const contextToastTimerRef = useRef<number | null>(null);
  const violationAlertTimerRef = useRef<number | null>(null);
  const textSaveTimersRef = useRef<Record<number, number>>({});
  const pendingTextQueueRef = useRef<Record<number, string>>({});
  const trueFalseAnswersRef = useRef<
    Record<number, [boolean | null, boolean | null, boolean | null, boolean | null]>
  >({});
  const questionTimesMsRef = useRef<Record<number, number>>({});
  const dirtyQuestionTimesRef = useRef<Set<number>>(new Set());
  const activeTimeTrackRef = useRef<{ questionId: number; startedAt: number } | null>(null);
  const activeLeaveRef = useRef<{
    type: 'fullscreen_exit' | 'tab_switch' | 'window_blur';
    startedAt: number;
    logId: number | null;
  } | null>(null);

  const commitActiveQuestionTime = useCallback(() => {
    const active = activeTimeTrackRef.current;
    if (!active) return;
    const now = Date.now();
    const elapsedMs = Math.max(0, Math.min(3600000, now - active.startedAt));
    active.startedAt = now;
    if (elapsedMs > 0) {
      questionTimesMsRef.current[active.questionId] =
        (questionTimesMsRef.current[active.questionId] || 0) + elapsedMs;
      dirtyQuestionTimesRef.current.add(active.questionId);
    }
  }, []);

  const getQuestionTimeSec = useCallback((questionId: number): number => {
    return Math.max(0, Math.round((questionTimesMsRef.current[questionId] || 0) / 1000));
  }, []);

  const flushQuestionTimes = useCallback(
    async (allQuestions = false) => {
      commitActiveQuestionTime();
      const ids = allQuestions
        ? Object.keys(questionTimesMsRef.current).map(Number)
        : Array.from(dirtyQuestionTimesRef.current);
      if (ids.length === 0) return;
      const times = ids
        .map((qId) => ({
          question_id: qId,
          time_spent_sec: Math.max(0, Math.round((questionTimesMsRef.current[qId] || 0) / 1000)),
        }))
        .filter((item) => item.time_spent_sec > 0);
      if (times.length === 0) {
        for (const id of ids) dirtyQuestionTimesRef.current.delete(id);
        return;
      }
      for (const id of ids) dirtyQuestionTimesRef.current.delete(id);
      await apiFetch(`/api/attempts/${attemptId}/question-times`, {
        method: 'PUT',
        body: JSON.stringify({ times }),
      }).catch(() => {
        for (const tItem of times) dirtyQuestionTimesRef.current.add(tItem.question_id);
      });
    },
    [attemptId, commitActiveQuestionTime]
  );

  const updateFullscreenGate = useCallback((next: 'none' | 'reload_needed' | 'exited_violation') => {
    fullscreenGateRef.current = next;
    setFullscreenGate(next);
  }, []);

  const cleanupLockdown = useCallback(() => {
    isExitingRef.current = true;
    if (pendingBlurTimerRef.current !== null) {
      window.clearTimeout(pendingBlurTimerRef.current);
      pendingBlurTimerRef.current = null;
    }
    if (contextToastTimerRef.current !== null) {
      window.clearTimeout(contextToastTimerRef.current);
      contextToastTimerRef.current = null;
    }
    if (violationAlertTimerRef.current !== null) {
      window.clearTimeout(violationAlertTimerRef.current);
      violationAlertTimerRef.current = null;
    }
    for (const timerId of Object.values(textSaveTimersRef.current)) {
      window.clearTimeout(timerId);
    }
    textSaveTimersRef.current = {};
    unlockProctorKeys();
    void exitFullscreenSafe();
  }, []);

  const finishSafely = useCallback(
    (targetAttemptId: number, justSubmitted = true) => {
      cleanupLockdown();
      onFinished(targetAttemptId, { justSubmitted });
    },
    [cleanupLockdown, onFinished]
  );

  const exitSafely = useCallback(() => {
    cleanupLockdown();
    onExit();
  }, [cleanupLockdown, onExit]);

  useEffect(() => {
    return () => {
      cleanupLockdown();
    };
  }, [cleanupLockdown]);

  useEffect(() => {
    preloadLowScoreSound();
  }, [attemptId]);

  useEffect(() => {
    try {
      sessionStorage.setItem(`khaothi_flagged_${attemptId}`, JSON.stringify(flagged));
    } catch {
      // ignore storage quota errors
    }
  }, [attemptId, flagged]);

  const loadAttempt = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<AttemptDetailResponse>(`/api/attempts/${attemptId}`);
      if (res.attempt.status !== 'in_progress') {
        finishSafely(attemptId, false);
        return;
      }
      serverOffsetRef.current = Date.parse(res.server_now) - Date.now();
      const initialAnswers: Record<number, number | null> = {};
      const initialMulti: Record<number, number[]> = {};
      const initialText: Record<number, string> = {};
      const initialTf: Record<number, [boolean | null, boolean | null, boolean | null, boolean | null]> = {};
      const initialTimesMs: Record<number, number> = {};
      for (const q of res.questions) {
        initialAnswers[q.id] = q.selected_option_id;
        initialMulti[q.id] = Array.isArray(q.selected_option_ids) ? q.selected_option_ids : [];
        initialText[q.id] = typeof q.answer_text === 'string' ? q.answer_text : '';
        if (normalizeQuestionTypeClient(q.question_type) === 'true_false_group') {
          initialTf[q.id] = parseTrueFalseAnswers(q);
        }
        initialTimesMs[q.id] = Math.max(0, Number(q.time_spent_sec || 0) * 1000);
      }
      questionTimesMsRef.current = initialTimesMs;
      dirtyQuestionTimesRef.current.clear();
      trueFalseAnswersRef.current = initialTf;
      setAnswers(initialAnswers);
      setMultiAnswers(initialMulti);
      setTextAnswers(initialText);
      setTrueFalseAnswers(initialTf);
      setViolationCount(res.attempt.violation_count ?? 0);
      setWeightedViolations(res.attempt.weighted_violations ?? res.attempt.violation_count ?? 0);
      if (typeof res.attempt.free_warnings === 'number') {
        setFreeWarnings(res.attempt.free_warnings);
      }
      if (typeof res.attempt.penalty_per_violation === 'number') {
        setPenaltyPerViolation(res.attempt.penalty_per_violation);
      }
      if (typeof res.attempt.auto_submit_enabled === 'boolean') {
        setAutoSubmitEnabled(res.attempt.auto_submit_enabled);
      }
      if (typeof res.attempt.auto_submit_threshold === 'number') {
        setAutoSubmitThreshold(res.attempt.auto_submit_threshold);
      }
      setIsFlaggedAttempt(Boolean(res.attempt.is_flagged));
      setBreakdown({
        fullscreen_exit: res.attempt.violation_breakdown?.fullscreen_exit ?? 0,
        tab_switch: res.attempt.violation_breakdown?.tab_switch ?? 0,
        window_blur: res.attempt.violation_breakdown?.window_blur ?? 0,
        copy_attempt: res.attempt.violation_breakdown?.copy_attempt ?? 0,
        paste_attempt: res.attempt.violation_breakdown?.paste_attempt ?? 0,
        context_menu: res.attempt.violation_breakdown?.context_menu ?? 0,
      });

      const reqFs = res.attempt.require_fullscreen !== false;
      const blkTab = res.attempt.block_tab_key !== false;
      if (reqFs && fsSupported) {
        if (isCurrentlyFullscreen()) {
          monitoringGraceUntilRef.current = Date.now() + 1200;
          updateFullscreenGate('none');
          void lockProctorKeys(blkTab);
        } else {
          updateFullscreenGate('reload_needed');
        }
      } else {
        monitoringGraceUntilRef.current = Date.now() + 1200;
        updateFullscreenGate('none');
      }

      setData(res);
    } catch (err) {
      setError(translateError(err, 'examWorkspace.loadError'));
    } finally {
      setLoading(false);
    }
  }, [attemptId, finishSafely, fsSupported, translateError, updateFullscreenGate]);

  useEffect(() => {
    loadAttempt();
  }, [loadAttempt]);

  const requireFullscreen = data ? data.attempt.require_fullscreen !== false : true;
  const blockCopyContext = data ? data.attempt.block_copy_context !== false : true;
  const blockTabKey = data ? data.attempt.block_tab_key !== false : true;
  const maxViolations = data ? Math.max(1, data.attempt.max_violations ?? 3) : 3;

  const flushPendingTextAnswers = useCallback(async () => {
    commitActiveQuestionTime();
    for (const timerId of Object.values(textSaveTimersRef.current)) {
      window.clearTimeout(timerId);
    }
    textSaveTimersRef.current = {};
    const entries = Object.entries(pendingTextQueueRef.current);
    pendingTextQueueRef.current = {};
    if (entries.length === 0) return;
    await Promise.all(
      entries.map(([qIdStr, val]) => {
        const qId = Number(qIdStr);
        return apiFetch(`/api/attempts/${attemptId}/answer`, {
          method: 'PUT',
          body: JSON.stringify({
            question_id: qId,
            answer_text: val,
            time_spent_sec: getQuestionTimeSec(qId),
          }),
        }).catch(() => undefined);
      })
    );
  }, [attemptId, commitActiveQuestionTime, getQuestionTimeSec]);

  const submitExam = useCallback(async () => {
    if (submitting) return;
    setSubmitting(true);
    isExitingRef.current = true;
    try {
      commitActiveQuestionTime();
      activeTimeTrackRef.current = null;
      await flushPendingTextAnswers();
      await flushQuestionTimes(true);
      await apiFetch(`/api/attempts/${attemptId}/submit`, { method: 'POST' });
      finishSafely(attemptId);
    } catch (err) {
      isExitingRef.current = false;
      setError(translateError(err, 'examWorkspace.submitError'));
      setSubmitting(false);
    }
  }, [attemptId, commitActiveQuestionTime, finishSafely, flushPendingTextAnswers, flushQuestionTimes, submitting, translateError]);

  // Countdown synchronized with server_now
  useEffect(() => {
    if (!data) return;
    const deadlineMs = Date.parse(data.attempt.deadline_at);

    const tick = () => {
      const estimatedServerNow = Date.now() + serverOffsetRef.current;
      const diffSec = Math.max(0, Math.floor((deadlineMs - estimatedServerNow) / 1000));
      setRemainingSec(diffSec);
      if (diffSec === 0 && !autoSubmittedRef.current) {
        autoSubmittedRef.current = true;
        submitExam();
      }
    };

    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [data, submitExam]);

  const showContextBlockedToast = useCallback(() => {
    setContextBlockedNotice(t('examWorkspace.proctoring.contextBlockedNotice'));
    if (contextToastTimerRef.current !== null) {
      window.clearTimeout(contextToastTimerRef.current);
    }
    contextToastTimerRef.current = window.setTimeout(() => {
      setContextBlockedNotice('');
      contextToastTimerRef.current = null;
    }, 2400);
  }, [t]);

  const finalizeActiveLeaveDuration = useCallback(
    (expectedTypes?: Array<'fullscreen_exit' | 'tab_switch' | 'window_blur'>) => {
      const currentLeave = activeLeaveRef.current;
      if (!currentLeave) return;
      if (expectedTypes && !expectedTypes.includes(currentLeave.type)) return;

      const elapsedSec = Math.max(1, Math.round((Date.now() - currentLeave.startedAt) / 1000));
      const logId = currentLeave.logId;
      activeLeaveRef.current = null;
      if (logId) {
        apiFetch(`/api/attempts/${attemptId}/behavior/${logId}`, {
          method: 'PATCH',
          body: JSON.stringify({ duration_sec: elapsedSec }),
        }).catch(() => {
          // Silent ignore if network unavailable
        });
      }
    },
    [attemptId]
  );

  const triggerViolationAlertBanner = useCallback(
    (
      eventType: 'fullscreen_exit' | 'tab_switch' | 'window_blur' | 'copy_attempt' | 'paste_attempt' | 'context_menu',
      vCount: number
    ) => {
      const remaining = Math.max(0, maxViolations - vCount);
      setViolationAlert({
        eventType,
        count: vCount,
        remaining,
        max: maxViolations,
        time: formatTime(new Date()),
      });
      if (violationAlertTimerRef.current !== null) {
        window.clearTimeout(violationAlertTimerRef.current);
      }
      violationAlertTimerRef.current = window.setTimeout(() => {
        setViolationAlert(null);
        violationAlertTimerRef.current = null;
      }, 9000);
    },
    [formatTime, maxViolations]
  );

  // Send behavior event to server & update proctoring state
  const sendBehaviorEvent = useCallback(
    (
      eventType:
        | 'fullscreen_exit'
        | 'tab_switch'
        | 'window_blur'
        | 'offline'
        | 'online'
        | 'copy_attempt'
        | 'paste_attempt'
        | 'context_menu',
      details = ''
    ) => {
      if (isExitingRef.current || autoSubmittedRef.current) return;

      const isFocusLeave =
        eventType === 'fullscreen_exit' || eventType === 'tab_switch' || eventType === 'window_blur';
      const isActionViolation =
        eventType === 'copy_attempt' || eventType === 'paste_attempt' || eventType === 'context_menu';
      const isViolation = isFocusLeave || isActionViolation;

      const now = Date.now();
      if (isFocusLeave) {
        if (now - lastIncidentTsRef.current < 2000) {
          return;
        }
        lastIncidentTsRef.current = now;
        activeLeaveRef.current = {
          type: eventType,
          startedAt: now,
          logId: null,
        };
      } else if (isActionViolation) {
        const last = lastLogRef.current[eventType] || 0;
        if (now - last < 600) return;
        lastLogRef.current[eventType] = now;
      } else {
        const last = lastLogRef.current[eventType] || 0;
        if (now - last < 2000) return;
        lastLogRef.current[eventType] = now;
      }

      apiFetch<BehaviorResponse>(`/api/attempts/${attemptId}/behavior`, {
        method: 'POST',
        body: JSON.stringify({ event_type: eventType, details }),
      })
        .then((res) => {
          if (res.log_id && activeLeaveRef.current && activeLeaveRef.current.type === eventType) {
            activeLeaveRef.current.logId = res.log_id;
          }
          const nextFree = typeof res.free_warnings === 'number' ? res.free_warnings : freeWarnings;
          const nextPenaltyUnit =
            typeof res.penalty_per_violation === 'number' ? res.penalty_per_violation : penaltyPerViolation;
          if (typeof res.free_warnings === 'number') setFreeWarnings(res.free_warnings);
          if (typeof res.penalty_per_violation === 'number') setPenaltyPerViolation(res.penalty_per_violation);
          if (typeof res.auto_submit_enabled === 'boolean') setAutoSubmitEnabled(res.auto_submit_enabled);
          if (typeof res.auto_submit_threshold === 'number') setAutoSubmitThreshold(res.auto_submit_threshold);

          if (typeof res.violation_count === 'number') {
            setViolationCount(res.violation_count);
          }
          if (typeof res.weighted_violations === 'number') {
            setWeightedViolations(res.weighted_violations);
          } else if (typeof res.violation_count === 'number') {
            setWeightedViolations(res.violation_count);
          }
          if (typeof res.is_flagged === 'boolean') {
            setIsFlaggedAttempt(res.is_flagged);
          }
          if (isViolation && !res.deduplicated) {
            setBreakdown((prev) => ({
              ...prev,
              [eventType]: prev[eventType] + 1,
            }));
          }

          if (res.submitted) {
            autoSubmittedRef.current = true;
            setAutoSubmittingViolation(true);
            cleanupLockdown();
            window.setTimeout(() => {
              finishSafely(attemptId);
            }, 1400);
            return;
          }

          if (isViolation && typeof res.violation_count === 'number' && !res.deduplicated) {
            const vCount = res.violation_count;
            const nextWeighted =
              typeof res.weighted_violations === 'number' ? res.weighted_violations : vCount;
            triggerViolationAlertBanner(eventType, vCount);

            const currentPenaltyPts =
              typeof res.current_penalty === 'number'
                ? res.current_penalty
                : Math.round(Math.max(0, nextWeighted - nextFree) * nextPenaltyUnit * 100) / 100;

            if (nextWeighted > nextFree && nextPenaltyUnit > 0) {
              setThresholdNotice(t('examWorkspace.proctoring.deductedWarning', { points: currentPenaltyPts }));
            } else if (nextWeighted >= nextFree && nextFree > 0 && nextPenaltyUnit > 0) {
              setThresholdNotice(
                t('examWorkspace.proctoring.lastFreeWarning', {
                  free: nextFree,
                  penalty: nextPenaltyUnit,
                })
              );
            } else if (res.action_triggered === 'flag') {
              setThresholdNotice(t('examWorkspace.proctoring.flaggedThresholdAlert', { max: maxViolations }));
            } else if (res.action_triggered === 'warn') {
              setThresholdNotice(
                t('examWorkspace.proctoring.warnThresholdAlert', {
                  count: vCount,
                  max: maxViolations,
                })
              );
            }
          }
        })
        .catch(() => {
          if (isViolation) {
            triggerViolationAlertBanner(eventType, violationCount + 1);
          }
        });
    },
    [
      attemptId,
      cleanupLockdown,
      finishSafely,
      freeWarnings,
      maxViolations,
      penaltyPerViolation,
      t,
      triggerViolationAlertBanner,
      violationCount,
    ]
  );

  // Re-enter fullscreen handler (from reload overlay or violation exit overlay)
  const handleEnterFullscreen = useCallback(async () => {
    setFullscreenError('');
    monitoringGraceUntilRef.current = Date.now() + 1500;
    const ok = await requestFullscreenSafe();
    if (ok) {
      monitoringGraceUntilRef.current = Date.now() + 1200;
      await lockProctorKeys(blockTabKey);
      updateFullscreenGate('none');
      finalizeActiveLeaveDuration(['fullscreen_exit', 'tab_switch', 'window_blur']);
    } else {
      monitoringGraceUntilRef.current = 0;
      setFullscreenError(t('examWorkspace.proctoring.fullscreenFailed'));
    }
  }, [blockTabKey, finalizeActiveLeaveDuration, t, updateFullscreenGate]);

  // Monitor fullscreenchange, visibilitychange, window.blur/focus, online/offline
  useEffect(() => {
    if (!data || data.attempt.status !== 'in_progress') return;

    const onFullscreenChange = () => {
      if (isExitingRef.current || autoSubmittedRef.current) return;
      if (!requireFullscreen || !fsSupported) return;

      if (isCurrentlyFullscreen()) {
        monitoringGraceUntilRef.current = Date.now() + 1200;
        void lockProctorKeys(blockTabKey);
        updateFullscreenGate('none');
        setFullscreenError('');
        finalizeActiveLeaveDuration(['fullscreen_exit', 'tab_switch', 'window_blur']);
      } else {
        if (pendingBlurTimerRef.current !== null) {
          window.clearTimeout(pendingBlurTimerRef.current);
          pendingBlurTimerRef.current = null;
        }
        // Only count as a violation if they had actively been in the exam (not initial reload gate)
        if (fullscreenGateRef.current === 'none') {
          sendBehaviorEvent('fullscreen_exit', t('examWorkspace.behavior.fullscreenExit'));
          updateFullscreenGate('exited_violation');
        }
      }
    };

    const onVisibility = () => {
      if (isExitingRef.current || autoSubmittedRef.current) return;
      if (fullscreenGateRef.current !== 'none') return;
      if (document.hidden) {
        if (pendingBlurTimerRef.current !== null) {
          window.clearTimeout(pendingBlurTimerRef.current);
          pendingBlurTimerRef.current = null;
        }
        setTabMasked(true);
        sendBehaviorEvent('tab_switch', t('examWorkspace.behavior.tabSwitch'));
      } else {
        setTabMasked(false);
        if (!requireFullscreen || !fsSupported || isCurrentlyFullscreen()) {
          finalizeActiveLeaveDuration(['tab_switch', 'window_blur']);
        }
      }
    };

    const onBlur = () => {
      if (isExitingRef.current || autoSubmittedRef.current) return;
      if (fullscreenGateRef.current !== 'none') return;
      if (Date.now() < monitoringGraceUntilRef.current) return;
      if (pendingBlurTimerRef.current !== null) {
        window.clearTimeout(pendingBlurTimerRef.current);
      }
      // Defer 240ms so fullscreenchange or visibilitychange takes root-cause priority
      pendingBlurTimerRef.current = window.setTimeout(() => {
        pendingBlurTimerRef.current = null;
        if (isExitingRef.current || autoSubmittedRef.current) return;
        if (fullscreenGateRef.current !== 'none') return;
        if (Date.now() < monitoringGraceUntilRef.current) return;
        if (document.hidden) return;
        if (requireFullscreen && fsSupported && !isCurrentlyFullscreen()) return;
        sendBehaviorEvent('window_blur', t('examWorkspace.behavior.windowBlur'));
      }, 240);
    };

    const onFocus = () => {
      if (pendingBlurTimerRef.current !== null) {
        window.clearTimeout(pendingBlurTimerRef.current);
        pendingBlurTimerRef.current = null;
      }
      if (!document.hidden && (!requireFullscreen || !fsSupported || isCurrentlyFullscreen())) {
        finalizeActiveLeaveDuration(['window_blur', 'tab_switch']);
      }
    };

    const onOffline = () => {
      setIsOnline(false);
      sendBehaviorEvent('offline', t('examWorkspace.behavior.offline'));
    };

    const onOnline = () => {
      setIsOnline(true);
      sendBehaviorEvent('online', t('examWorkspace.behavior.online'));
    };

    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.addEventListener('webkitfullscreenchange', onFullscreenChange);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);

    return () => {
      if (pendingBlurTimerRef.current !== null) {
        window.clearTimeout(pendingBlurTimerRef.current);
        pendingBlurTimerRef.current = null;
      }
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', onFullscreenChange);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, [
    blockTabKey,
    data,
    finalizeActiveLeaveDuration,
    fsSupported,
    requireFullscreen,
    sendBehaviorEvent,
    t,
    updateFullscreenGate,
  ]);

  // Lockdown event blockers: contextmenu, copy/cut/paste, devtools/save/print/tab/F11/F12, beforeunload
  useEffect(() => {
    if (!data || data.attempt.status !== 'in_progress') return;

    const onContextMenu = (e: MouseEvent) => {
      if (!blockCopyContext) return;
      e.preventDefault();
      showContextBlockedToast();
      sendBehaviorEvent('context_menu', t('examWorkspace.behavior.contextMenu'));
    };

    const onCopyOrCut = (e: ClipboardEvent) => {
      if (!blockCopyContext) return;
      e.preventDefault();
      showContextBlockedToast();
      sendBehaviorEvent('copy_attempt', t('examWorkspace.behavior.copyAttempt'));
    };

    const onPaste = (e: ClipboardEvent) => {
      if (!blockCopyContext) return;
      e.preventDefault();
      showContextBlockedToast();
      sendBehaviorEvent('paste_attempt', t('examWorkspace.behavior.pasteAttempt'));
    };

    const isProctorLockedKey = (e: KeyboardEvent) => {
      const code = e.code || '';
      const key = e.key || '';
      if (
        key === 'Escape' ||
        code === 'Escape' ||
        key === 'F11' ||
        code === 'F11' ||
        key === 'F12' ||
        code === 'F12' ||
        key === 'Meta' ||
        key === 'OS' ||
        code === 'MetaLeft' ||
        code === 'MetaRight' ||
        code === 'OSLeft' ||
        code === 'OSRight'
      ) {
        return true;
      }
      if (blockTabKey && (key === 'Tab' || code === 'Tab')) {
        return true;
      }
      return false;
    };

    const onLockdownKeyDown = (e: KeyboardEvent) => {
      if (isExitingRef.current) return;
      const lower = e.key.toLowerCase();
      const hasModifier = e.ctrlKey || e.metaKey;

      // Block Tab, Win/Meta, Escape, F11, F12
      if (isProctorLockedKey(e)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }

      // Block DevTools / View Source / Save / Print
      if (hasModifier && e.shiftKey && ['i', 'j', 'c', 'k'].includes(lower)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (hasModifier && !e.shiftKey && ['u', 's', 'p'].includes(lower)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }

      // Block Copy / Cut / Paste shortcuts when configured
      if (blockCopyContext && hasModifier && !e.shiftKey && ['c', 'x', 'v'].includes(lower)) {
        e.preventDefault();
        e.stopPropagation();
        showContextBlockedToast();
        if (lower === 'c' || lower === 'x') {
          sendBehaviorEvent('copy_attempt', t('examWorkspace.behavior.copyAttempt'));
        } else if (lower === 'v') {
          sendBehaviorEvent('paste_attempt', t('examWorkspace.behavior.pasteAttempt'));
        }
      }
    };

    const onLockdownKeyUp = (e: KeyboardEvent) => {
      if (isExitingRef.current) return;
      if (isProctorLockedKey(e)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (isExitingRef.current || autoSubmittedRef.current) return;
      e.preventDefault();
      e.returnValue = '';
    };

    document.addEventListener('contextmenu', onContextMenu);
    document.addEventListener('copy', onCopyOrCut);
    document.addEventListener('cut', onCopyOrCut);
    document.addEventListener('paste', onPaste);
    window.addEventListener('keydown', onLockdownKeyDown, true);
    window.addEventListener('keyup', onLockdownKeyUp, true);
    window.addEventListener('beforeunload', onBeforeUnload);

    return () => {
      document.removeEventListener('contextmenu', onContextMenu);
      document.removeEventListener('copy', onCopyOrCut);
      document.removeEventListener('cut', onCopyOrCut);
      document.removeEventListener('paste', onPaste);
      window.removeEventListener('keydown', onLockdownKeyDown, true);
      window.removeEventListener('keyup', onLockdownKeyUp, true);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [blockCopyContext, blockTabKey, data, sendBehaviorEvent, showContextBlockedToast, t]);

  const handleSelectOption = useCallback(
    async (questionId: number, optionId: number) => {
      commitActiveQuestionTime();
      setAnswers((prev) => ({ ...prev, [questionId]: optionId }));
      setSaveState('saving');
      try {
        await apiFetch(`/api/attempts/${attemptId}/answer`, {
          method: 'PUT',
          body: JSON.stringify({
            question_id: questionId,
            option_id: optionId,
            time_spent_sec: getQuestionTimeSec(questionId),
          }),
        });
        dirtyQuestionTimesRef.current.delete(questionId);
        setSaveState('saved');
        setLastSavedTime(formatTime(new Date()));
      } catch (err) {
        setSaveState('error');
        const code = (err as { code?: string })?.code;
        if (code === 'ATTEMPT_EXPIRED' || (err instanceof Error && err.message.includes('hết thời gian'))) {
          finishSafely(attemptId);
        }
      }
    },
    [attemptId, commitActiveQuestionTime, finishSafely, formatTime, getQuestionTimeSec]
  );

  const handleToggleMultiOption = useCallback(
    async (questionId: number, optionId: number) => {
      commitActiveQuestionTime();
      let nextIds: number[] = [];
      setMultiAnswers((prev) => {
        const current = prev[questionId] || [];
        nextIds = current.includes(optionId)
          ? current.filter((id) => id !== optionId)
          : [...current, optionId];
        return { ...prev, [questionId]: nextIds };
      });
      setSaveState('saving');
      try {
        await apiFetch(`/api/attempts/${attemptId}/answer`, {
          method: 'PUT',
          body: JSON.stringify({
            question_id: questionId,
            selected_option_ids: nextIds,
            time_spent_sec: getQuestionTimeSec(questionId),
          }),
        });
        dirtyQuestionTimesRef.current.delete(questionId);
        setSaveState('saved');
        setLastSavedTime(formatTime(new Date()));
      } catch (err) {
        setSaveState('error');
        const code = (err as { code?: string })?.code;
        if (code === 'ATTEMPT_EXPIRED' || (err instanceof Error && err.message.includes('hết thời gian'))) {
          finishSafely(attemptId);
        }
      }
    },
    [attemptId, commitActiveQuestionTime, finishSafely, formatTime, getQuestionTimeSec]
  );

  const handleSelectTrueFalseSub = useCallback(
    async (questionId: number, subIndex: number, value: boolean) => {
      commitActiveQuestionTime();
      const prevArr = trueFalseAnswersRef.current[questionId] ?? [null, null, null, null];
      const nextArr: [boolean | null, boolean | null, boolean | null, boolean | null] = [
        prevArr[0] ?? null,
        prevArr[1] ?? null,
        prevArr[2] ?? null,
        prevArr[3] ?? null,
      ];
      nextArr[subIndex] = value;
      trueFalseAnswersRef.current = { ...trueFalseAnswersRef.current, [questionId]: nextArr };
      setTrueFalseAnswers((prev) => ({ ...prev, [questionId]: nextArr }));
      setSaveState('saving');
      try {
        await apiFetch(`/api/attempts/${attemptId}/answer`, {
          method: 'PUT',
          body: JSON.stringify({
            question_id: questionId,
            true_false_answers: nextArr,
            time_spent_sec: getQuestionTimeSec(questionId),
          }),
        });
        dirtyQuestionTimesRef.current.delete(questionId);
        setSaveState('saved');
        setLastSavedTime(formatTime(new Date()));
      } catch (err) {
        setSaveState('error');
        const code = (err as { code?: string })?.code;
        if (code === 'ATTEMPT_EXPIRED' || (err instanceof Error && err.message.includes('hết thời gian'))) {
          finishSafely(attemptId);
        }
      }
    },
    [attemptId, commitActiveQuestionTime, finishSafely, formatTime, getQuestionTimeSec]
  );

  const flushTextAnswer = useCallback(
    async (questionId: number, explicitValue?: string) => {
      commitActiveQuestionTime();
      const timerId = textSaveTimersRef.current[questionId];
      if (timerId !== undefined) {
        window.clearTimeout(timerId);
        delete textSaveTimersRef.current[questionId];
      }
      const value =
        explicitValue !== undefined
          ? explicitValue
          : pendingTextQueueRef.current[questionId] ?? textAnswers[questionId] ?? '';
      delete pendingTextQueueRef.current[questionId];

      setSaveState('saving');
      try {
        await apiFetch(`/api/attempts/${attemptId}/answer`, {
          method: 'PUT',
          body: JSON.stringify({
            question_id: questionId,
            answer_text: value,
            time_spent_sec: getQuestionTimeSec(questionId),
          }),
        });
        dirtyQuestionTimesRef.current.delete(questionId);
        setSaveState('saved');
        setLastSavedTime(formatTime(new Date()));
      } catch (err) {
        setSaveState('error');
        const code = (err as { code?: string })?.code;
        if (code === 'ATTEMPT_EXPIRED' || (err instanceof Error && err.message.includes('hết thời gian'))) {
          finishSafely(attemptId);
        }
      }
    },
    [attemptId, commitActiveQuestionTime, finishSafely, formatTime, getQuestionTimeSec, textAnswers]
  );

  const handleTextAnswerChange = useCallback(
    (questionId: number, value: string) => {
      setTextAnswers((prev) => ({ ...prev, [questionId]: value }));
      pendingTextQueueRef.current[questionId] = value;
      const existing = textSaveTimersRef.current[questionId];
      if (existing !== undefined) {
        window.clearTimeout(existing);
      }
      textSaveTimersRef.current[questionId] = window.setTimeout(() => {
        void flushTextAnswer(questionId, value);
      }, 450);
    },
    [flushTextAnswer]
  );

  const questions = data?.questions || [];
  const currentQuestion = questions[currentIdx];
  const isContentMasked = fullscreenGate !== 'none' || tabMasked || autoSubmittingViolation;

  // Track active question time and sync periodically
  useEffect(() => {
    commitActiveQuestionTime();
    if (!data || data.attempt.status !== 'in_progress' || isContentMasked || !currentQuestion || isExitingRef.current) {
      activeTimeTrackRef.current = null;
      return;
    }
    activeTimeTrackRef.current = {
      questionId: currentQuestion.id,
      startedAt: Date.now(),
    };
  }, [commitActiveQuestionTime, currentQuestion?.id, data, isContentMasked]);

  useEffect(() => {
    if (!data || data.attempt.status !== 'in_progress') return;
    const syncTimer = window.setInterval(() => {
      if (!isExitingRef.current) {
        void flushQuestionTimes(false);
      }
    }, 12000);
    return () => {
      window.clearInterval(syncTimer);
    };
  }, [data, flushQuestionTimes]);

  // Keyboard shortcuts (only in single-question mode, outside text inputs, and when content is unlocked)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isContentMasked || showConfirmSubmit || !currentQuestion || viewMode !== 'single') return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        target?.isContentEditable
      ) {
        return;
      }
      const qt = normalizeQuestionTypeClient(currentQuestion.question_type);
      if (e.key === 'ArrowRight') {
        setCurrentIdx((i) => Math.min(questions.length - 1, i + 1));
      } else if (e.key === 'ArrowLeft') {
        setCurrentIdx((i) => Math.max(0, i - 1));
      } else if (['1', '2', '3', '4'].includes(e.key) && (qt === 'single_choice' || qt === 'true_false')) {
        const optIdx = Number(e.key) - 1;
        const opt = currentQuestion.options[optIdx];
        if (opt) {
          handleSelectOption(currentQuestion.id, opt.id);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [currentQuestion, handleSelectOption, isContentMasked, questions.length, showConfirmSubmit, viewMode]);

  const handleJumpToQuestion = (idx: number, qId: number) => {
    setCurrentIdx(idx);
    if (viewMode === 'all') {
      const el = document.getElementById(`exam-q-${qId}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
  };

  const answeredCount = useMemo(
    () =>
      questions.filter((q) =>
        isAttemptQuestionAnswered({
          question_type: q.question_type,
          selected_option_id: answers[q.id] ?? null,
          selected_option_ids: multiAnswers[q.id] || [],
          answer_text: textAnswers[q.id] || '',
          true_false_answers: trueFalseAnswers[q.id],
        })
      ).length,
    [answers, multiAnswers, questions, textAnswers, trueFalseAnswers]
  );

  const partiallyAnsweredCount = useMemo(
    () =>
      questions.filter(
        (q) =>
          !isAttemptQuestionAnswered({
            question_type: q.question_type,
            selected_option_id: answers[q.id] ?? null,
            selected_option_ids: multiAnswers[q.id] || [],
            answer_text: textAnswers[q.id] || '',
            true_false_answers: trueFalseAnswers[q.id],
          }) &&
          isAttemptQuestionPartiallyAnswered({
            question_type: q.question_type,
            true_false_answers: trueFalseAnswers[q.id],
          })
      ).length,
    [answers, multiAnswers, questions, textAnswers, trueFalseAnswers]
  );

  const hasTrueFalseGroupQuestions = useMemo(
    () => questions.some((q) => normalizeQuestionTypeClient(q.question_type) === 'true_false_group'),
    [questions]
  );

  const renderQuestionAnswerArea = (q: AttemptQuestion, qIdx: number, compact = false) => {
    const qt = normalizeQuestionTypeClient(q.question_type);

    if (qt === 'true_false_group') {
      const statements =
        Array.isArray(q.answer_config?.statements) && q.answer_config!.statements!.length > 0
          ? q.answer_config!.statements!
          : (['a', 'b', 'c', 'd'] as const).map((k) => ({ key: k, text: '', correct: false }));
      const selectedArr = trueFalseAnswers[q.id] ?? [null, null, null, null];
      return (
        <div className="space-y-2.5">
          <p className="text-xs font-medium text-teal-800">{t('examWorkspace.trueFalseGroupHint')}</p>
          <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden bg-white">
            {statements.map((st, sIdx) => {
              const chosen = selectedArr[sIdx];
              return (
                <div
                  key={st.key || sIdx}
                  className={`${compact ? 'px-3.5 py-3' : 'px-4 py-3.5'} flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                    chosen === true
                      ? 'bg-emerald-50/40'
                      : chosen === false
                        ? 'bg-red-50/35'
                        : 'bg-white'
                  }`}
                >
                  <div className="flex items-start gap-2.5 flex-1 min-w-0">
                    <span className="font-mono text-xs sm:text-sm font-bold text-slate-700 mt-0.5 shrink-0">
                      {st.key || ['a', 'b', 'c', 'd'][sIdx]})
                    </span>
                    <span className="text-sm sm:text-base text-slate-900 leading-relaxed flex-1">
                      <MathText text={st.text} />
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                    <button
                      type="button"
                      onClick={() => {
                        if (compact) setCurrentIdx(qIdx);
                        void handleSelectTrueFalseSub(q.id, sIdx, true);
                      }}
                      className={`px-3.5 py-1.5 text-xs sm:text-sm font-semibold rounded-lg border transition-colors min-w-[76px] ${
                        chosen === true
                          ? 'bg-emerald-600 border-emerald-600 text-white shadow-xs'
                          : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {t('examWorkspace.trueBtn')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (compact) setCurrentIdx(qIdx);
                        void handleSelectTrueFalseSub(q.id, sIdx, false);
                      }}
                      className={`px-3.5 py-1.5 text-xs sm:text-sm font-semibold rounded-lg border transition-colors min-w-[76px] ${
                        chosen === false
                          ? 'bg-red-600 border-red-600 text-white shadow-xs'
                          : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {t('examWorkspace.falseBtn')}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      );
    }

    if (qt === 'multiple_choice') {
      const selectedIds = multiAnswers[q.id] || [];
      return (
        <div className="space-y-2.5">
          <p className="text-xs font-medium text-indigo-700">{t('examWorkspace.multipleChoiceHint')}</p>
          {q.options.map((opt, oIdx) => {
            const isSelected = selectedIds.includes(opt.id);
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  if (compact) setCurrentIdx(qIdx);
                  handleToggleMultiOption(q.id, opt.id);
                }}
                className={`w-full text-left ${compact ? 'p-3.5' : 'p-4 min-h-[52px]'} rounded-xl border transition-colors flex items-start gap-3.5 ${
                  isSelected
                    ? 'bg-indigo-50/70 border-indigo-600 text-slate-900'
                    : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50 text-slate-800'
                }`}
              >
                <span
                  className={`w-6 h-6 rounded-md border flex items-center justify-center shrink-0 mt-0.5 ${
                    isSelected
                      ? 'bg-indigo-700 border-indigo-700 text-white'
                      : 'bg-white border-slate-300 text-transparent'
                  }`}
                >
                  <Check className="w-3.5 h-3.5" />
                </span>
                <span className="font-mono text-xs font-semibold text-slate-500 mt-1 shrink-0">
                  {OPTION_LETTERS[oIdx] || oIdx + 1}.
                </span>
                <span className="text-sm sm:text-base leading-relaxed flex-1">
                  <MathText text={opt.content} />
                </span>
              </button>
            );
          })}
        </div>
      );
    }

    if (qt === 'fill_blank') {
      const blankCount = getQuestionBlankCount(q);
      const values = parseFillBlankAnswerText(textAnswers[q.id] || '', blankCount);
      return (
        <div className="space-y-3">
          <p className="text-xs font-medium text-slate-600">{t('examWorkspace.fillBlankHint')}</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {Array.from({ length: blankCount }).map((_, bIdx) => (
              <div key={bIdx} className="space-y-1">
                <label className="block text-xs font-semibold text-slate-700">
                  {t('examWorkspace.fillBlankSlotLabel', { num: bIdx + 1 })}
                </label>
                <input
                  type="text"
                  value={values[bIdx] || ''}
                  onFocus={() => {
                    if (compact) setCurrentIdx(qIdx);
                  }}
                  onChange={(e) => {
                    const nextValues = [...values];
                    nextValues[bIdx] = e.target.value;
                    handleTextAnswerChange(q.id, serializeFillBlankValues(nextValues));
                  }}
                  onBlur={() => {
                    void flushTextAnswer(q.id);
                  }}
                  placeholder={t('examWorkspace.fillBlankInputPlaceholder')}
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            ))}
          </div>
        </div>
      );
    }

    if (qt === 'short_answer') {
      return (
        <div>
          <input
            type="text"
            value={textAnswers[q.id] || ''}
            onFocus={() => {
              if (compact) setCurrentIdx(qIdx);
            }}
            onChange={(e) => handleTextAnswerChange(q.id, e.target.value)}
            onBlur={() => {
              void flushTextAnswer(q.id);
            }}
            placeholder={t('examWorkspace.shortAnswerPlaceholder')}
            className="w-full px-4 py-3 text-sm sm:text-base bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </div>
      );
    }

    if (qt === 'essay') {
      return (
        <div className="space-y-2">
          <textarea
            rows={compact ? 5 : 7}
            value={textAnswers[q.id] || ''}
            onFocus={() => {
              if (compact) setCurrentIdx(qIdx);
            }}
            onChange={(e) => handleTextAnswerChange(q.id, e.target.value)}
            onBlur={() => {
              void flushTextAnswer(q.id);
            }}
            placeholder={t('examWorkspace.essayPlaceholder')}
            className="w-full px-4 py-3 text-sm sm:text-base bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600 leading-relaxed"
          />
          <p className="text-xs text-slate-500">{t('examWorkspace.essayManualNote')}</p>
        </div>
      );
    }

    // single_choice or true_false
    return (
      <div className={compact ? 'space-y-2.5' : 'space-y-3'}>
        {q.options.map((opt, oIdx) => {
          const isSelected = answers[q.id] === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => {
                if (compact) setCurrentIdx(qIdx);
                handleSelectOption(q.id, opt.id);
              }}
              className={`w-full text-left ${compact ? 'p-3.5' : 'p-4 min-h-[52px]'} rounded-xl border transition-colors flex items-start gap-3.5 ${
                isSelected
                  ? 'bg-blue-50/70 border-blue-600 text-slate-900'
                  : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50 text-slate-800'
              }`}
            >
              <span
                className={`w-7 h-7 rounded-lg text-xs font-mono font-semibold flex items-center justify-center shrink-0 mt-0.5 ${
                  isSelected ? 'bg-blue-700 text-white' : 'bg-slate-100 text-slate-700'
                }`}
              >
                {OPTION_LETTERS[oIdx] || oIdx + 1}
              </span>
              <span className="text-sm sm:text-base leading-relaxed flex-1">
                <MathText text={opt.content} />
              </span>
              {isSelected && <Check className="w-4 h-4 text-blue-700 shrink-0 mt-1.5" />}
            </button>
          );
        })}
      </div>
    );
  };

  const formatTimer = (sec: number | null) => {
    if (sec === null) return '--:--';
    const hrs = Math.floor(sec / 3600);
    const mins = Math.floor((sec % 3600) / 60);
    const secs = sec % 60;
    const pad = (n: number) => String(n).padStart(2, '0');
    return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="bg-white border border-slate-200 rounded-xl p-8 max-w-md w-full text-center">
          <p className="text-sm font-medium text-slate-700">{t('examWorkspace.loading')}</p>
        </div>
      </div>
    );
  }

  if (error || !data || !currentQuestion) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="bg-white border border-slate-200 rounded-xl p-8 max-w-md w-full">
          <h2 className="font-display text-lg font-bold text-slate-900 mb-2">{t('examWorkspace.errorTitle')}</h2>
          <p className="text-sm text-red-700 mb-5">{error || t('examWorkspace.emptyData')}</p>
          <button
            type="button"
            onClick={exitSafely}
            className="px-4 py-2 text-sm font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800"
          >
            {t('examWorkspace.backToList')}
          </button>
        </div>
      </div>
    );
  }

  const isUrgent = remainingSec !== null && remainingSec <= 60;
  const isWarning = remainingSec !== null && remainingSec <= 300 && remainingSec > 60;
  const currentPenalty =
    Math.round(Math.max(0, weightedViolations - freeWarnings) * penaltyPerViolation * 100) / 100;
  const isPenaltyActive = weightedViolations > freeWarnings;
  const isLastFreeWarning = weightedViolations >= freeWarnings && !isPenaltyActive && freeWarnings > 0;

  return (
    <div
      className={`min-h-screen bg-slate-50 flex flex-col ${blockCopyContext ? 'select-none' : ''}`}
      onDragStart={(e) => {
        if (blockCopyContext) e.preventDefault();
      }}
    >
      {/* Top Exam Bar */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
        <div className="max-w-[1360px] mx-auto px-4 sm:px-6 py-3 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="text-xs text-slate-500 truncate">
              <span>{data.attempt.subject_name}</span>
              <span aria-hidden="true" className="mx-1.5">·</span>
              <span>{t('examWorkspace.studentLabel', { name: data.attempt.student_name })}</span>
            </div>
            <h1 className="font-display text-base sm:text-lg font-bold text-slate-900 truncate">
              {data.attempt.exam_title}
            </h1>
          </div>

          <div className="flex items-center gap-2.5 sm:gap-4 shrink-0">
            {/* Connection & Auto-save state */}
            <div className="hidden md:flex items-center gap-2 text-xs text-slate-600">
              {isOnline ? (
                <Wifi className="w-4 h-4 text-emerald-600" />
              ) : (
                <WifiOff className="w-4 h-4 text-red-600" />
              )}
              <span>
                {!isOnline
                  ? t('examWorkspace.offline')
                  : saveState === 'saving'
                    ? t('examWorkspace.saving')
                    : saveState === 'error'
                      ? t('examWorkspace.saveError')
                      : saveState === 'saved'
                        ? t('examWorkspace.savedAt', { time: lastSavedTime })
                        : t('examWorkspace.autosaveOn')}
              </span>
            </div>

            {/* Compact Violation Counter Badge */}
            <div
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-mono font-semibold tabular-nums whitespace-nowrap ${
                isPenaltyActive
                  ? 'bg-red-50 border-red-300 text-red-700'
                  : violationCount > 0
                    ? 'bg-amber-50 border-amber-300 text-amber-800'
                    : 'bg-slate-100 border-slate-200 text-slate-700'
              }`}
              title={t('examWorkspace.monitorTitle')}
            >
              <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
              <span>
                {t('examWorkspace.proctoring.violationCounter', { count: violationCount })}
                {isPenaltyActive && currentPenalty > 0 ? ` (-${currentPenalty})` : ''}
              </span>
            </div>

            {/* Countdown Timer */}
            <div
              className={`flex items-center gap-2 px-3 py-1.5 rounded-lg border font-mono text-sm font-semibold tabular-nums whitespace-nowrap ${
                isUrgent
                  ? 'bg-red-50 border-red-300 text-red-700'
                  : isWarning
                    ? 'bg-amber-50 border-amber-300 text-amber-800'
                    : 'bg-slate-100 border-slate-200 text-slate-900'
              }`}
            >
              <Clock className="w-4 h-4 shrink-0" />
              <span>{formatTimer(remainingSec)}</span>
              {isUrgent && <span className="font-sans text-xs font-medium">{t('examWorkspace.urgent')}</span>}
            </div>

            <button
              type="button"
              onClick={() => setShowConfirmSubmit(true)}
              className="px-4 py-2 text-sm font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg transition-colors flex items-center gap-2 whitespace-nowrap shrink-0"
            >
              <Send className="w-4 h-4" />
              <span>{t('examWorkspace.submitExam')}</span>
            </button>
          </div>
        </div>

        {/* Prominent Violation Warning Banner */}
        {violationAlert && (
          <div className="border-t border-red-300 bg-red-50 px-4 sm:px-6 py-2.5" role="alert">
            <div className="max-w-[1360px] mx-auto flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
              <div className="flex items-center gap-2 text-red-800 font-semibold">
                <ShieldAlert className="w-4 h-4 text-red-600 shrink-0" />
                <span>
                  {t('examWorkspace.proctoring.violationBannerTitle', {
                    type: t(`examWorkspace.proctoring.eventTypes.${violationAlert.eventType}`),
                    time: violationAlert.time,
                  })}
                </span>
              </div>
              <div className="flex items-center gap-3">
                <span className="font-mono text-xs font-bold px-2.5 py-0.5 rounded-md bg-white border border-red-200 text-red-700 tabular-nums">
                  {t('examWorkspace.proctoring.remainingViolationsLabel', {
                    remaining: violationAlert.remaining,
                    max: violationAlert.max,
                  })}
                </span>
                <button
                  type="button"
                  onClick={() => setViolationAlert(null)}
                  className="text-xs text-red-600 hover:text-red-900 font-medium underline"
                >
                  {t('common.close')}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Non-blocking notices bar */}
        {( (requireFullscreen && !fsSupported) || thresholdNotice || contextBlockedNotice ) && (
          <div className="border-t border-slate-200 bg-slate-50 px-4 sm:px-6 py-2">
            <div className="max-w-[1360px] mx-auto flex flex-wrap items-center justify-between gap-2 text-xs">
              {requireFullscreen && !fsSupported && (
                <span className="text-amber-800 font-medium">
                  {t('examWorkspace.proctoring.mobileUnsupportedBanner')}
                </span>
              )}
              {thresholdNotice && (
                <span className="text-red-700 font-semibold">{thresholdNotice}</span>
              )}
              {contextBlockedNotice && (
                <span className="text-slate-600 font-medium">{contextBlockedNotice}</span>
              )}
            </div>
          </div>
        )}
      </header>

      {/* Main Split Exam Area — questions are unmounted while fullscreen/focus gate is active */}
      {isContentMasked ? (
        <main className="flex-1 max-w-[1360px] w-full mx-auto px-4 sm:px-6 py-12 flex items-center justify-center">
          <div className="bg-white border border-slate-200 rounded-2xl p-8 max-w-lg w-full text-center shadow-sm">
            <div className="w-12 h-12 rounded-xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center mx-auto mb-4">
              {autoSubmittingViolation ? (
                <ShieldAlert className="w-6 h-6 text-red-700" />
              ) : (
                <Maximize2 className="w-6 h-6" />
              )}
            </div>

            {autoSubmittingViolation ? (
              <>
                <h2 className="font-display text-lg font-bold text-red-700 mb-2">
                  {t('examWorkspace.proctoring.autoSubmittingAlert', { max: maxViolations })}
                </h2>
                <p className="text-sm text-slate-600">{t('examWorkspace.submitting')}</p>
              </>
            ) : fullscreenGate === 'exited_violation' ? (
              <>
                <h2 className="font-display text-lg font-bold text-slate-900 mb-2">
                  {t('examWorkspace.proctoring.exitTitle')}
                </h2>
                <p className="text-sm text-slate-600 mb-5 leading-relaxed">
                  {t('examWorkspace.proctoring.exitDesc')}
                </p>
                {fullscreenError && (
                  <p className="text-xs text-red-700 mb-4">{fullscreenError}</p>
                )}
                <button
                  type="button"
                  onClick={handleEnterFullscreen}
                  className="px-5 py-2.5 text-sm font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg inline-flex items-center gap-2"
                >
                  <Maximize2 className="w-4 h-4" />
                  <span>{t('examWorkspace.proctoring.exitBtn')}</span>
                </button>
              </>
            ) : (
              <>
                <h2 className="font-display text-lg font-bold text-slate-900 mb-2">
                  {t('examWorkspace.proctoring.reloadTitle')}
                </h2>
                <p className="text-sm text-slate-600 mb-5 leading-relaxed">
                  {t('examWorkspace.proctoring.reloadDesc')}
                </p>
                {fullscreenError && (
                  <p className="text-xs text-red-700 mb-4">{fullscreenError}</p>
                )}
                <button
                  type="button"
                  onClick={handleEnterFullscreen}
                  className="px-5 py-2.5 text-sm font-medium bg-blue-700 hover:bg-blue-800 text-white rounded-lg inline-flex items-center gap-2"
                >
                  <Maximize2 className="w-4 h-4" />
                  <span>{t('examWorkspace.proctoring.reloadBtn')}</span>
                </button>
              </>
            )}
          </div>
        </main>
      ) : (
        <main className="flex-1 max-w-[1360px] w-full mx-auto px-4 sm:px-6 py-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: Question Stage */}
          <section className="lg:col-span-8 space-y-4">
            {/* View Mode Switcher Bar */}
            <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs text-slate-600">
                {t('examWorkspace.viewModeLabel')}{' '}
                <strong className="text-slate-900">
                  {viewMode === 'single' ? t('examWorkspace.viewModeSingle') : t('examWorkspace.viewModeAll')}
                </strong>
              </span>
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => setViewMode('single')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md flex items-center gap-1.5 transition-colors ${
                    viewMode === 'single' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  <Rows3 className="w-3.5 h-3.5" />
                  <span>{t('examWorkspace.singleBtn')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('all')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md flex items-center gap-1.5 transition-colors ${
                    viewMode === 'all' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  <LayoutList className="w-3.5 h-3.5" />
                  <span>{t('examWorkspace.allBtn')}</span>
                </button>
              </div>
            </div>

            {viewMode === 'single' ? (
              (() => {
                const currentQt = normalizeQuestionTypeClient(currentQuestion.question_type);
                return (
                  <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
                    <div className="flex flex-wrap items-center justify-between gap-4 pb-4 mb-6 border-b border-slate-200">
                      <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
                        <span className="font-display font-bold text-slate-900">
                          {t('examWorkspace.questionProgress', { current: currentIdx + 1, total: questions.length })}
                        </span>
                        <span className={`px-2 py-0.5 text-[11px] font-medium rounded-md border ${getQuestionTypeBadgeClasses(currentQt)}`}>
                          {t(`questionBank.types.${currentQt}`)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{t('examWorkspace.topicLabel', { topic: currentQuestion.topic })}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {t('examWorkspace.pointsLabel', { points: currentQuestion.points })}
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          setFlagged((prev) => ({
                            ...prev,
                            [currentQuestion.id]: !prev[currentQuestion.id],
                          }))
                        }
                        className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors flex items-center gap-1.5 whitespace-nowrap ${
                          flagged[currentQuestion.id]
                            ? 'bg-amber-50 border-amber-300 text-amber-800'
                            : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        <Flag className="w-3.5 h-3.5" />
                        <span>{flagged[currentQuestion.id] ? t('examWorkspace.flaggedActive') : t('examWorkspace.flagBtn')}</span>
                      </button>
                    </div>

                    {currentQuestion.answer_config?.section_header && (
                      <div className="mb-4 px-3.5 py-2.5 rounded-lg bg-slate-100/80 border border-slate-200 text-xs sm:text-sm font-semibold text-slate-800 leading-relaxed">
                        {currentQuestion.answer_config.section_header}
                      </div>
                    )}

                    <div className="text-base sm:text-lg text-slate-900 leading-relaxed mb-6">
                      <MathText text={currentQuestion.content} />
                    </div>

                    {currentQuestion.image_url && (
                      <div className="mb-6 border border-slate-200 rounded-lg overflow-hidden bg-slate-50 max-w-lg">
                        <img
                          src={resolveAssetUrl(currentQuestion.image_url)}
                          alt={t('examWorkspace.imageAlt', { num: currentIdx + 1 })}
                          referrerPolicy="no-referrer"
                          className="w-full h-auto max-h-72 object-contain"
                        />
                      </div>
                    )}

                    {renderQuestionAnswerArea(currentQuestion, currentIdx, false)}

                    <div className="mt-8 pt-5 border-t border-slate-200 flex items-center justify-between gap-4">
                      <button
                        type="button"
                        disabled={currentIdx === 0}
                        onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
                        className="px-4 py-2 text-sm font-medium border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50 disabled:opacity-40 flex items-center gap-2 whitespace-nowrap"
                      >
                        <ArrowLeft className="w-4 h-4" />
                        <span>{t('examWorkspace.prevQuestion')}</span>
                      </button>

                      <span className="hidden sm:inline text-xs text-slate-500">
                        {isOptionBasedQuestionType(currentQt) && currentQt !== 'multiple_choice'
                          ? t('examWorkspace.shortcutsHint')
                          : t('examWorkspace.shortcutsHintArrowsOnly')}
                      </span>

                      <button
                        type="button"
                        disabled={currentIdx === questions.length - 1}
                        onClick={() => setCurrentIdx((i) => Math.min(questions.length - 1, i + 1))}
                        className="px-4 py-2 text-sm font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-40 flex items-center gap-2 whitespace-nowrap"
                      >
                        <span>{t('examWorkspace.nextQuestion')}</span>
                        <ArrowRight className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })()
            ) : (
              <div className="space-y-4">
                {questions.map((q, qIdx) => {
                  const qt = normalizeQuestionTypeClient(q.question_type);
                  const secHeader = (q.answer_config?.section_header || '').trim();
                  const prevSecHeader =
                    qIdx > 0 ? (questions[qIdx - 1].answer_config?.section_header || '').trim() : '';
                  const showSecBanner = Boolean(secHeader && secHeader !== prevSecHeader);
                  return (
                    <React.Fragment key={q.id}>
                      {showSecBanner && (
                        <div className="px-4 py-2.5 rounded-xl bg-slate-100 border border-slate-200 text-xs sm:text-sm font-semibold text-slate-800 leading-relaxed">
                          {secHeader}
                        </div>
                      )}
                      <div
                        id={`exam-q-${q.id}`}
                        className="bg-white border border-slate-200 rounded-xl p-6 scroll-mt-24"
                      >
                      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 mb-4 border-b border-slate-100">
                        <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
                          <span className="font-display font-bold text-slate-900">
                            {t('examWorkspace.questionSingle', { num: qIdx + 1 })}
                          </span>
                          <span className={`px-2 py-0.5 text-[11px] font-medium rounded-md border ${getQuestionTypeBadgeClasses(qt)}`}>
                            {t(`questionBank.types.${qt}`)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{t('examWorkspace.topicLabel', { topic: q.topic })}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">{t('examWorkspace.pointsLabel', { points: q.points })}</span>
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            setFlagged((prev) => ({
                              ...prev,
                              [q.id]: !prev[q.id],
                            }))
                          }
                          className={`px-3 py-1 text-xs font-medium rounded-lg border transition-colors flex items-center gap-1.5 whitespace-nowrap ${
                            flagged[q.id]
                              ? 'bg-amber-50 border-amber-300 text-amber-800'
                              : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          <Flag className="w-3.5 h-3.5" />
                          <span>{flagged[q.id] ? t('examWorkspace.flaggedShort') : t('examWorkspace.flagBtn')}</span>
                        </button>
                      </div>

                      <div className="text-base text-slate-900 leading-relaxed mb-4">
                        <MathText text={q.content} />
                      </div>

                      {q.image_url && (
                        <div className="mb-4 border border-slate-200 rounded-lg overflow-hidden bg-slate-50 max-w-lg">
                          <img
                            src={resolveAssetUrl(q.image_url)}
                            alt={t('examWorkspace.imageAlt', { num: qIdx + 1 })}
                            referrerPolicy="no-referrer"
                            className="w-full h-auto max-h-72 object-contain"
                          />
                        </div>
                      )}

                      {renderQuestionAnswerArea(q, qIdx, true)}
                      </div>
                    </React.Fragment>
                  );
                })}
              </div>
            )}
          </section>

          {/* Right: Question Navigator & Integrity Log Notice */}
          <aside className="lg:col-span-4 space-y-4 lg:sticky lg:top-20">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between mb-4">
                <h2 className="font-display text-sm font-bold text-slate-900">{t('examWorkspace.paletteTitle')}</h2>
                <span className="text-xs font-mono tabular-nums text-slate-600">
                  {t('examWorkspace.answeredProgress', { answered: answeredCount, total: questions.length })}
                </span>
              </div>

              <div className="grid grid-cols-5 sm:grid-cols-6 lg:grid-cols-5 gap-2 mb-5">
                {questions.map((q, idx) => {
                  const isCurrent = idx === currentIdx;
                  const isAnswered = isAttemptQuestionAnswered({
                    question_type: q.question_type,
                    selected_option_id: answers[q.id] ?? null,
                    selected_option_ids: multiAnswers[q.id] || [],
                    answer_text: textAnswers[q.id] || '',
                    true_false_answers: trueFalseAnswers[q.id],
                  });
                  const isPartial =
                    !isAnswered &&
                    isAttemptQuestionPartiallyAnswered({
                      question_type: q.question_type,
                      true_false_answers: trueFalseAnswers[q.id],
                    });
                  const isFlagged = Boolean(flagged[q.id]);

                  let style = 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50';
                  if (isFlagged) {
                    style = 'bg-amber-50 border-amber-400 text-amber-900';
                  } else if (isAnswered) {
                    style = 'bg-blue-700 border-blue-700 text-white';
                  } else if (isPartial) {
                    style = 'bg-teal-50 border-teal-400 text-teal-900';
                  }

                  return (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => handleJumpToQuestion(idx, q.id)}
                      className={`h-10 rounded-lg border text-xs font-mono font-semibold tabular-nums transition-colors relative ${style} ${
                        isCurrent ? 'ring-2 ring-blue-600 ring-offset-1' : ''
                      }`}
                    >
                      {idx + 1}
                    </button>
                  );
                })}
              </div>

              <div className="space-y-2 pt-4 border-t border-slate-200 text-xs text-slate-600">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-2">
                    <span className="w-3 h-3 rounded bg-blue-700 inline-block" />
                    <span>{t('examWorkspace.legendAnswered')}</span>
                  </span>
                  <span className="font-mono tabular-nums">{answeredCount}</span>
                </div>
                {(hasTrueFalseGroupQuestions || partiallyAnsweredCount > 0) && (
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-2">
                      <span className="w-3 h-3 rounded bg-teal-100 border border-teal-400 inline-block" />
                      <span>{t('examWorkspace.legendPartial')}</span>
                    </span>
                    <span className="font-mono tabular-nums">{partiallyAnsweredCount}</span>
                  </div>
                )}
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-2">
                    <span className="w-3 h-3 rounded bg-amber-100 border border-amber-400 inline-block" />
                    <span>{t('examWorkspace.legendFlagged')}</span>
                  </span>
                  <span className="font-mono tabular-nums">
                    {questions.filter((q) => flagged[q.id]).length}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-2">
                    <span className="w-3 h-3 rounded bg-white border border-slate-300 inline-block" />
                    <span>{t('examWorkspace.legendUnanswered')}</span>
                  </span>
                  <span className="font-mono tabular-nums">
                    {Math.max(0, questions.length - answeredCount - partiallyAnsweredCount)}
                  </span>
                </div>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5 text-xs text-slate-600 leading-relaxed space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold text-slate-900">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>{t('examWorkspace.monitorTitle')}</span>
                </div>
                {isFlaggedAttempt && (
                  <span className="px-2 py-0.5 rounded bg-red-50 border border-red-200 text-red-700 font-semibold text-[11px]">
                    {t('examWorkspace.proctoring.flaggedBadge')}
                  </span>
                )}
              </div>

              <p>{t('examWorkspace.monitorDesc')}</p>

              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] font-medium text-slate-700 space-y-1">
                <p>
                  {t('examWorkspace.proctoring.penaltyRuleText', {
                    free: freeWarnings,
                    next: freeWarnings + 1,
                    penalty: penaltyPerViolation,
                  })}
                </p>
                {autoSubmitEnabled && (
                  <p className="text-rose-700 font-semibold">
                    {t('examWorkspace.proctoring.autoSubmitThresholdText', { threshold: autoSubmitThreshold })}
                  </p>
                )}
              </div>

              <div className="pt-2 border-t border-slate-100 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`font-mono font-bold text-xs tabular-nums ${
                      isPenaltyActive
                        ? 'text-red-700'
                        : violationCount > 0 || weightedViolations > 0
                          ? 'text-amber-800'
                          : 'text-slate-700'
                    }`}
                  >
                    {t('examWorkspace.proctoring.violationCounter', { count: violationCount })}
                  </span>
                  {freeWarnings > 0 && (
                    <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                      ({Math.min(weightedViolations, freeWarnings)}/{freeWarnings})
                    </span>
                  )}
                </div>

                {weightedViolations !== violationCount && (
                  <p className="text-[11px] font-mono text-slate-600 tabular-nums">
                    {t('examWorkspace.proctoring.weightedCounter', {
                      weighted: Number(weightedViolations.toFixed(2)),
                    })}
                  </p>
                )}

                {isLastFreeWarning && penaltyPerViolation > 0 && (
                  <p className="p-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 font-semibold text-[11px]">
                    {t('examWorkspace.proctoring.lastFreeWarning', {
                      free: freeWarnings,
                      penalty: penaltyPerViolation,
                    })}
                  </p>
                )}

                {isPenaltyActive && currentPenalty > 0 && (
                  <p className="p-2 rounded-lg bg-red-50 border border-red-200 text-red-700 font-semibold text-[11px]">
                    {t('examWorkspace.proctoring.deductedWarning', { points: currentPenalty })}
                  </p>
                )}

                {violationCount > 0 && (
                  <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] font-mono text-slate-500 pt-0.5">
                    <span>{t('examWorkspace.proctoring.breakdownFullscreen', { count: breakdown.fullscreen_exit })}</span>
                    <span>{t('examWorkspace.proctoring.breakdownTab', { count: breakdown.tab_switch })}</span>
                    <span>{t('examWorkspace.proctoring.breakdownBlur', { count: breakdown.window_blur })}</span>
                    <span>{t('examWorkspace.proctoring.breakdownCopy', { count: breakdown.copy_attempt })}</span>
                    <span>{t('examWorkspace.proctoring.breakdownPaste', { count: breakdown.paste_attempt })}</span>
                    <span>{t('examWorkspace.proctoring.breakdownContext', { count: breakdown.context_menu })}</span>
                  </div>
                )}
              </div>
            </div>
          </aside>
        </main>
      )}

      {/* Confirm Submit Modal */}
      {showConfirmSubmit && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6">
            <h3 className="font-display text-lg font-bold text-slate-900 mb-2">
              {t('examWorkspace.confirmSubmitTitle')}
            </h3>
            <p className="text-sm text-slate-600 mb-4 leading-relaxed">
              {t('examWorkspace.confirmAnsweredPrefix')}{' '}
              <strong className="text-slate-900 font-mono tabular-nums">{answeredCount}/{questions.length}</strong>{' '}
              {t('examWorkspace.confirmAnsweredSuffix')}
              {answeredCount < questions.length
                ? ` ${t('examWorkspace.unansweredCount', { count: questions.length - answeredCount })}`
                : ` ${t('examWorkspace.allAnsweredNote')}`}
            </p>
            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setShowConfirmSubmit(false)}
                className="px-4 py-2 text-sm font-medium border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50"
              >
                {t('examWorkspace.continueBtn')}
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={submitExam}
                className="px-4 py-2 text-sm font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800 disabled:opacity-60"
              >
                {submitting ? t('examWorkspace.submitting') : t('examWorkspace.confirmSubmitBtn')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
