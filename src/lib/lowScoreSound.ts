import type { UserRole } from '../types.ts';
import { withBasePath } from './basePath.ts';

export const LOW_SCORE_SOUND_SRC = '/sounds/cat-laugh.mp3';
export const LOW_SCORE_SOUND_VOLUME = 0.10;
export const LOW_SCORE_SOUND_STORAGE_KEY_PREFIX = 'khaothi_low_score_sound';

let cachedAudio: HTMLAudioElement | null = null;

export function getLowScoreSoundStorageKey(userId?: number | null): string {
  return typeof userId === 'number' && Number.isFinite(userId)
    ? `${LOW_SCORE_SOUND_STORAGE_KEY_PREFIX}_${userId}`
    : LOW_SCORE_SOUND_STORAGE_KEY_PREFIX;
}

export function getLowScoreSoundPreference(
  userId?: number | null,
  storage?: Pick<Storage, 'getItem'> | null
): boolean {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    if (!store) return true;
    const raw = store.getItem(getLowScoreSoundStorageKey(userId));
    if (raw === null) return true;
    return raw !== 'false' && raw !== '0';
  } catch {
    return true;
  }
}

export function setLowScoreSoundPreference(
  enabled: boolean,
  userId?: number | null,
  storage?: Pick<Storage, 'setItem'> | null
): void {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    if (!store) return;
    store.setItem(getLowScoreSoundStorageKey(userId), enabled ? 'true' : 'false');
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

function getOrCreateAudio(): HTMLAudioElement | null {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') {
    return null;
  }
  try {
    if (!cachedAudio) {
      cachedAudio = new Audio(withBasePath(LOW_SCORE_SOUND_SRC));
      cachedAudio.preload = 'auto';
      cachedAudio.volume = LOW_SCORE_SOUND_VOLUME;
    }
    return cachedAudio;
  } catch {
    return null;
  }
}

export function preloadLowScoreSound(): void {
  const audio = getOrCreateAudio();
  if (!audio) return;
  try {
    audio.preload = 'auto';
    audio.volume = LOW_SCORE_SOUND_VOLUME;
    if (audio.readyState === 0 && typeof audio.load === 'function') {
      audio.load();
    }
  } catch {
    // Ignore audio preload errors
  }
}

export function playLowScoreSound(): void {
  const audio = getOrCreateAudio();
  if (!audio) return;
  try {
    audio.pause();
    audio.currentTime = 0;
  } catch {
    // Ignore seek errors on unbuffered elements
  }
  try {
    audio.volume = LOW_SCORE_SOUND_VOLUME;
    const playPromise = audio.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        // Ignore browser autoplay block errors cleanly
      });
    }
  } catch {
    // Ignore synchronous play errors cleanly
  }
}

export interface LowScoreSoundCheckParams {
  role?: UserRole;
  justSubmitted: boolean;
  scoreHidden?: boolean;
  score10: number;
  passThreshold: number;
  enabled: boolean;
}

export function shouldTriggerLowScoreSound({
  role,
  justSubmitted,
  scoreHidden,
  score10,
  passThreshold,
  enabled,
}: LowScoreSoundCheckParams): boolean {
  if (role !== 'student') return false;
  if (!justSubmitted) return false;
  if (scoreHidden) return false;
  if (!enabled) return false;
  if (!Number.isFinite(score10) || !Number.isFinite(passThreshold)) return false;
  return score10 < passThreshold;
}
