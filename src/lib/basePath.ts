import {
  normalizeBasePath,
  stripBasePath as stripBasePathWith,
  withBasePath as withBasePathWith,
} from '../../shared/basePath.ts';

export function getBasePath(): string {
  const raw =
    typeof import.meta !== 'undefined'
      ? (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL
      : undefined;
  return normalizeBasePath(raw || '/');
}

export function withBasePath(targetPath: string): string {
  return withBasePathWith(targetPath, getBasePath());
}

export function stripBasePath(pathname: string): string {
  return stripBasePathWith(pathname, getBasePath());
}

export function getAppPathname(): string {
  return typeof window !== 'undefined' ? stripBasePath(window.location.pathname) : '/';
}

export function buildOriginUrl(appPathAndSearch: string): string {
  const prefixed = withBasePath(appPathAndSearch);
  if (typeof window === 'undefined') return prefixed;
  return `${window.location.origin}${prefixed}`;
}

export function resolveAssetUrl(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  if (/^(https?:|data:|blob:|\/\/)/i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('/')) return withBasePath(trimmed);
  return trimmed;
}
