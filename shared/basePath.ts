export function normalizeBasePath(raw?: string | null): string {
  if (!raw) return '';
  const trimmed = String(raw).trim();
  if (!trimmed || trimmed === '/') return '';
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  const withoutTrailing = withLeading.replace(/\/+$/, '');
  return withoutTrailing === '/' ? '' : withoutTrailing;
}

export function withBasePath(targetPath: string, rawBasePath?: string | null): string {
  const base = normalizeBasePath(rawBasePath);
  const pathStr = String(targetPath || '');
  if (!base) {
    if (!pathStr) return '/';
    return pathStr.startsWith('/') ? pathStr : `/${pathStr}`;
  }
  if (!pathStr || pathStr === '/') {
    return `${base}/`;
  }
  const normalizedTarget = pathStr.startsWith('/') ? pathStr : `/${pathStr}`;
  if (
    normalizedTarget === base ||
    normalizedTarget.startsWith(`${base}/`) ||
    normalizedTarget.startsWith(`${base}?`)
  ) {
    return normalizedTarget;
  }
  return `${base}${normalizedTarget}`;
}

export function stripBasePath(pathname: string, rawBasePath?: string | null): string {
  const base = normalizeBasePath(rawBasePath);
  const raw = String(pathname || '/');
  if (!base) {
    return raw.startsWith('/') ? raw : `/${raw}`;
  }
  if (raw === base || raw === `${base}/`) {
    return '/';
  }
  if (raw.startsWith(`${base}/`)) {
    return raw.slice(base.length) || '/';
  }
  return raw.startsWith('/') ? raw : `/${raw}`;
}
