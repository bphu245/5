import { useCallback, useEffect, useRef, useState } from 'react';

export type DeleteCountdownPhase = 'idle' | 'counting' | 'executing';

interface UseDeleteWithCountdownOptions {
  isOpen: boolean;
  durationSeconds?: number;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

export function useDeleteWithCountdown({
  isOpen,
  durationSeconds = 5,
  onConfirm,
  onCancel,
}: UseDeleteWithCountdownOptions) {
  const [phase, setPhase] = useState<DeleteCountdownPhase>('idle');
  const [secondsLeft, setSecondsLeft] = useState<number>(durationSeconds);
  const [progressPercent, setProgressPercent] = useState<number>(0);
  const [internalError, setInternalError] = useState<string | null>(null);

  const intervalRef = useRef<number | null>(null);
  const onConfirmRef = useRef(onConfirm);
  const onCancelRef = useRef(onCancel);
  const phaseRef = useRef<DeleteCountdownPhase>('idle');

  useEffect(() => {
    onConfirmRef.current = onConfirm;
  }, [onConfirm]);

  useEffect(() => {
    onCancelRef.current = onCancel;
  }, [onCancel]);

  const updatePhase = useCallback((next: DeleteCountdownPhase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  const clearTimer = useCallback(() => {
    if (intervalRef.current !== null) {
      window.clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
  }, []);

  const resetState = useCallback(() => {
    clearTimer();
    updatePhase('idle');
    setSecondsLeft(durationSeconds);
    setProgressPercent(0);
    setInternalError(null);
  }, [clearTimer, durationSeconds, updatePhase]);

  useEffect(() => {
    if (!isOpen) {
      resetState();
    }
  }, [isOpen, resetState]);

  useEffect(() => {
    return () => {
      clearTimer();
    };
  }, [clearTimer]);

  const executeDelete = useCallback(async () => {
    clearTimer();
    updatePhase('executing');
    setSecondsLeft(0);
    setProgressPercent(100);
    setInternalError(null);
    try {
      await onConfirmRef.current();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err || '');
      setInternalError(msg || 'Error');
      updatePhase('idle');
      setSecondsLeft(durationSeconds);
      setProgressPercent(0);
    }
  }, [clearTimer, durationSeconds, updatePhase]);

  const startCountdown = useCallback(() => {
    if (phaseRef.current !== 'idle') {
      return;
    }

    clearTimer();
    setInternalError(null);

    if (durationSeconds <= 0) {
      void executeDelete();
      return;
    }

    const totalMs = durationSeconds * 1000;
    const startMs = Date.now();

    updatePhase('counting');
    setSecondsLeft(durationSeconds);
    setProgressPercent(0);

    intervalRef.current = window.setInterval(() => {
      const elapsed = Date.now() - startMs;
      if (elapsed >= totalMs) {
        void executeDelete();
        return;
      }

      const nextProgress = Math.min(100, Math.max(0, (elapsed / totalMs) * 100));
      const nextSeconds = Math.max(1, Math.ceil((totalMs - elapsed) / 1000));
      setProgressPercent(nextProgress);
      setSecondsLeft(nextSeconds);
    }, 50);
  }, [clearTimer, durationSeconds, executeDelete, updatePhase]);

  const cancel = useCallback(() => {
    if (phaseRef.current === 'executing') {
      return;
    }
    resetState();
    onCancelRef.current();
  }, [resetState]);

  return {
    phase,
    isIdle: phase === 'idle',
    isCounting: phase === 'counting',
    isExecuting: phase === 'executing',
    secondsLeft,
    progressPercent,
    internalError,
    startCountdown,
    cancel,
  };
}
