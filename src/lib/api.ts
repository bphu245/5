import type { AppLanguage } from '../types.ts';
import { withBasePath } from './basePath.ts';

const TOKEN_STORAGE_KEY = 'ntpexion_auth_token';

function resolveApiUrl(url: string): string {
  if (url.startsWith('/') && !url.startsWith('//')) {
    return withBasePath(url);
  }
  return url;
}

let memoryToken: string | null = null;
let currentApiLanguage: AppLanguage = 'vi';

export class ApiError extends Error {
  status: number;
  code?: string;
  data?: unknown;

  constructor(message: string, status = 500, code?: string, data?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

export function setApiLanguage(lang: AppLanguage): void {
  currentApiLanguage = lang;
}

export function getAuthToken(): string | null {
  if (memoryToken) return memoryToken;
  try {
    const stored = localStorage.getItem(TOKEN_STORAGE_KEY);
    if (stored) {
      memoryToken = stored;
      return stored;
    }
  } catch {
    // Ignore storage restriction
  }
  return null;
}

export function setAuthToken(token: string | null): void {
  memoryToken = token ? token.trim() : null;
  try {
    if (memoryToken) {
      localStorage.setItem(TOKEN_STORAGE_KEY, memoryToken);
    } else {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage restriction
  }
}

async function parseErrorResponse(res: Response): Promise<ApiError> {
  let payload: Record<string, unknown> | null = null;
  try {
    const text = await res.text();
    if (text) {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === 'object') {
        payload = parsed as Record<string, unknown>;
      }
    }
  } catch {
    // Non-JSON error body
  }

  const message =
    (payload && typeof payload.error === 'string' && payload.error) ||
    (payload && typeof payload.message === 'string' && payload.message) ||
    res.statusText ||
    `HTTP ${res.status}`;
  const code = payload && typeof payload.code === 'string' ? payload.code : undefined;

  return new ApiError(message, res.status, code, payload ?? undefined);
}

function buildHeaders(extra?: HeadersInit, includeJsonContentType = false): Headers {
  const headers = new Headers(extra);
  const token = getAuthToken();
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (!headers.has('X-App-Language')) {
    headers.set('X-App-Language', currentApiLanguage);
  }
  if (includeJsonContentType && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return headers;
}

export async function apiFetch<T = unknown>(url: string, init: RequestInit = {}): Promise<T> {
  const isStringBody = typeof init.body === 'string';
  const headers = buildHeaders(init.headers, isStringBody);

  const res = await fetch(resolveApiUrl(url), {
    credentials: 'same-origin',
    ...init,
    headers,
  });

  if (!res.ok) {
    throw await parseErrorResponse(res);
  }

  if (res.status === 204) {
    return undefined as T;
  }

  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    const text = await res.text();
    if (!text) return undefined as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      return text as unknown as T;
    }
  }

  return (await res.json()) as T;
}

export async function apiUpload<T = unknown>(
  url: string,
  formData: FormData,
  method: 'POST' | 'PUT' | 'PATCH' = 'POST',
  signal?: AbortSignal
): Promise<T> {
  const headers = buildHeaders(undefined, false);

  const res = await fetch(resolveApiUrl(url), {
    method,
    headers,
    body: formData,
    credentials: 'same-origin',
    signal,
  });

  if (!res.ok) {
    throw await parseErrorResponse(res);
  }

  const text = await res.text();
  if (!text) return undefined as T;
  return JSON.parse(text) as T;
}

function extractFilenameFromHeader(disposition: string | null): string | null {
  if (!disposition) return null;
  const utfMatch = disposition.match(/filename\*=UTF-8''([^;]+)/i);
  if (utfMatch?.[1]) {
    try {
      return decodeURIComponent(utfMatch[1].trim());
    } catch {
      return utfMatch[1].trim();
    }
  }
  const plainMatch = disposition.match(/filename="?([^";]+)"?/i);
  return plainMatch?.[1]?.trim() || null;
}

export async function downloadWithAuth(url: string, fallbackFilename = 'download'): Promise<void> {
  const headers = buildHeaders(undefined, false);
  const res = await fetch(resolveApiUrl(url), { method: 'GET', headers, credentials: 'same-origin' });

  if (!res.ok) {
    throw await parseErrorResponse(res);
  }

  const blob = await res.blob();
  const headerName = extractFilenameFromHeader(res.headers.get('content-disposition'));
  const filename = headerName || fallbackFilename;

  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}
