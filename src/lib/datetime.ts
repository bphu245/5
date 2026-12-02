export interface Gmt7Parts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  hour: number; // 0-23
  minute: number; // 0-59
}

const GMT7_OFFSET_MS = 7 * 60 * 60 * 1000;

export function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0');
}

export function getDaysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function toEpochMs(input?: string | number | Date | null): number | null {
  if (input === null || input === undefined || input === '') return null;
  if (input instanceof Date) {
    const ms = input.getTime();
    return Number.isNaN(ms) ? null : ms;
  }
  if (typeof input === 'number') {
    return Number.isFinite(input) ? input : null;
  }
  const raw = String(input).trim();
  if (!raw) return null;
  // SQLite UTC timestamp format: YYYY-MM-DD HH:MM:SS
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(raw)) {
    const ms = Date.parse(raw.replace(' ', 'T') + 'Z');
    return Number.isNaN(ms) ? null : ms;
  }
  const ms = Date.parse(raw);
  return Number.isNaN(ms) ? null : ms;
}

export function getGmt7NowParts(nowMs: number = Date.now()): Gmt7Parts {
  const shifted = new Date(nowMs + GMT7_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
  };
}

export function isoToGmt7Parts(iso?: string | null): Gmt7Parts | null {
  const ms = toEpochMs(iso);
  if (ms === null) return null;
  const shifted = new Date(ms + GMT7_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
  };
}

export function gmt7PartsToIso(parts: Gmt7Parts): string | null {
  const { year, month, day, hour, minute } = parts;
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    !Number.isInteger(hour) ||
    !Number.isInteger(minute)
  ) {
    return null;
  }
  if (month < 1 || month > 12 || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    return null;
  }
  const maxDay = getDaysInMonth(year, month);
  if (day < 1 || day > maxDay) {
    return null;
  }
  const utcMs = Date.UTC(year, month - 1, day, hour, minute, 0, 0) - GMT7_OFFSET_MS;
  return new Date(utcMs).toISOString();
}

export function formatGmt7InputString(iso?: string | null): string {
  const parts = isoToGmt7Parts(iso);
  if (!parts) return '';
  return `${pad2(parts.day)}/${pad2(parts.month)}/${parts.year} ${pad2(parts.hour)}:${pad2(parts.minute)}`;
}

export function parseGmt7InputString(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // dd/mm/yyyy HH:mm or dd-mm-yyyy HH:mm
  const dmyHm = trimmed.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})\s+(\d{1,2}):(\d{1,2})$/);
  if (dmyHm) {
    return gmt7PartsToIso({
      day: Number(dmyHm[1]),
      month: Number(dmyHm[2]),
      year: Number(dmyHm[3]),
      hour: Number(dmyHm[4]),
      minute: Number(dmyHm[5]),
    });
  }

  // dd/mm/yyyy (defaults to 00:00 GMT+7)
  const dmy = trimmed.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) {
    return gmt7PartsToIso({
      day: Number(dmy[1]),
      month: Number(dmy[2]),
      year: Number(dmy[3]),
      hour: 0,
      minute: 0,
    });
  }

  // yyyy-mm-dd HH:mm or yyyy-mm-ddTHH:mm
  const ymdHm = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})[T\s](\d{1,2}):(\d{1,2})$/);
  if (ymdHm) {
    return gmt7PartsToIso({
      year: Number(ymdHm[1]),
      month: Number(ymdHm[2]),
      day: Number(ymdHm[3]),
      hour: Number(ymdHm[4]),
      minute: Number(ymdHm[5]),
    });
  }

  // ISO with timezone
  if (/Z|[+-]\d{2}:?\d{2}$/.test(trimmed)) {
    const ms = Date.parse(trimmed);
    return Number.isNaN(ms) ? null : new Date(ms).toISOString();
  }

  return null;
}

export function formatGmt7DateTime(input?: string | number | Date | null): string {
  const ms = toEpochMs(input);
  if (ms === null) return '';
  const shifted = new Date(ms + GMT7_OFFSET_MS);
  return `${pad2(shifted.getUTCDate())}/${pad2(shifted.getUTCMonth() + 1)}/${shifted.getUTCFullYear()} ${pad2(
    shifted.getUTCHours()
  )}:${pad2(shifted.getUTCMinutes())}`;
}

export function formatGmt7Time(input?: string | number | Date | null): string {
  const ms = toEpochMs(input);
  if (ms === null) return '';
  const shifted = new Date(ms + GMT7_OFFSET_MS);
  return `${pad2(shifted.getUTCHours())}:${pad2(shifted.getUTCMinutes())}`;
}

export function getGmt7DayKey(input?: string | number | Date | null): string {
  const ms = toEpochMs(input);
  if (ms === null) return '';
  const shifted = new Date(ms + GMT7_OFFSET_MS);
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}`;
}

export function formatCountdownParts(
  targetMs: number,
  nowMs: number
): { days: number; hours: number; minutes: number; seconds: number } {
  const diffSec = Math.max(0, Math.floor((targetMs - nowMs) / 1000));
  const days = Math.floor(diffSec / 86400);
  const hours = Math.floor((diffSec % 86400) / 3600);
  const minutes = Math.floor((diffSec % 3600) / 60);
  const seconds = diffSec % 60;
  return { days, hours, minutes, seconds };
}

export function validateExamDateWindowCode(
  startAt?: string | null,
  endAt?: string | null,
  durationMin?: number | string | null
): 'end_before_start' | 'window_shorter_than_duration' | null {
  const startMs = toEpochMs(startAt);
  const endMs = toEpochMs(endAt);
  if (startMs === null || endMs === null) return null;
  if (endMs <= startMs) return 'end_before_start';
  const dur = Number(durationMin);
  if (Number.isFinite(dur) && dur > 0 && endMs - startMs < dur * 60 * 1000) {
    return 'window_shorter_than_duration';
  }
  return null;
}
