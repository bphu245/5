interface FullscreenDocument extends Document {
  webkitFullscreenEnabled?: boolean;
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
}

interface FullscreenElement extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
}

interface KeyboardNavigator extends Navigator {
  keyboard?: {
    lock?: (keyCodes?: string[]) => Promise<void>;
    unlock?: () => void;
  };
}

export function isFullscreenSupported(): boolean {
  if (typeof document === 'undefined') return false;
  const doc = document as FullscreenDocument;
  const el = document.documentElement as FullscreenElement;
  const enabled = Boolean(doc.fullscreenEnabled || doc.webkitFullscreenEnabled);
  const hasRequest = typeof el?.requestFullscreen === 'function' || typeof el?.webkitRequestFullscreen === 'function';
  return enabled && hasRequest;
}

export function isCurrentlyFullscreen(): boolean {
  if (typeof document === 'undefined') return false;
  const doc = document as FullscreenDocument;
  return Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);
}

export async function requestFullscreenSafe(target?: HTMLElement): Promise<boolean> {
  if (typeof document === 'undefined') return false;
  if (isCurrentlyFullscreen()) return true;
  const el = (target || document.documentElement) as FullscreenElement;
  try {
    if (typeof el.requestFullscreen === 'function') {
      await el.requestFullscreen();
      return isCurrentlyFullscreen();
    }
    if (typeof el.webkitRequestFullscreen === 'function') {
      await el.webkitRequestFullscreen();
      return isCurrentlyFullscreen();
    }
  } catch {
    return false;
  }
  return false;
}

export async function exitFullscreenSafe(): Promise<void> {
  if (typeof document === 'undefined') return;
  if (!isCurrentlyFullscreen()) return;
  const doc = document as FullscreenDocument;
  try {
    if (typeof doc.exitFullscreen === 'function') {
      await doc.exitFullscreen();
    } else if (typeof doc.webkitExitFullscreen === 'function') {
      await doc.webkitExitFullscreen();
    }
  } catch {
    // Ignore errors when exiting fullscreen
  }
}

export async function lockProctorKeys(blockTabKey = true): Promise<void> {
  if (typeof navigator === 'undefined') return;
  const nav = navigator as KeyboardNavigator;
  if (!nav.keyboard || typeof nav.keyboard.lock !== 'function') return;
  try {
    const keys = blockTabKey ? ['Escape', 'Tab'] : ['Escape'];
    await nav.keyboard.lock(keys);
  } catch {
    // Keyboard Lock API may not be supported or allowed in iframe/browser
  }
}

export function unlockProctorKeys(): void {
  if (typeof navigator === 'undefined') return;
  const nav = navigator as KeyboardNavigator;
  try {
    nav.keyboard?.unlock?.();
  } catch {
    // Ignore errors
  }
}
