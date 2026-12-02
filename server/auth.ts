import 'dotenv/config';
import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { normalizeBasePath } from '../shared/basePath.ts';
import { db } from './db.ts';

const SESSION_SECRET = (process.env.SESSION_SECRET || '').trim() || crypto.randomBytes(32).toString('hex');
export const SESSION_COOKIE_NAME = 'ntpexion_session';

export type UserRole = 'admin' | 'teacher' | 'student';
export type UserStatus = 'active' | 'pending' | 'rejected';

export interface AuthUser {
  id: number;
  username: string;
  full_name: string;
  email: string;
  phone: string;
  avatar_url: string;
  birth_date: string;
  bio: string;
  unit: string;
  preferences_json: string;
  role: UserRole;
  status: UserStatus;
  created_at: string;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthUser;
}

interface TokenPayload {
  uid: number;
  iat: number;
  exp: number;
}

export function isHttpsRequest(req: Request): boolean {
  const override = (process.env.COOKIE_SECURE || '').trim().toLowerCase();
  if (override === 'true') return true;
  if (override === 'false') return false;
  if (req.secure) return true;
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  return forwardedProto === 'https';
}

function getSessionCookiePath(): string {
  const base = normalizeBasePath(process.env.BASE_PATH);
  return base || '/';
}

export function parseCookieHeader(cookieHeader: string | undefined, cookieName: string): string | null {
  if (!cookieHeader) return null;
  const pairs = cookieHeader.split(';');
  for (const part of pairs) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    if (key !== cookieName) continue;
    const rawVal = part.slice(eqIdx + 1).trim();
    if (!rawVal) return null;
    try {
      return decodeURIComponent(rawVal);
    } catch {
      return rawVal;
    }
  }
  return null;
}

export function setSessionCookie(req: Request, res: Response, token: string, ttlSeconds = 60 * 60 * 24): void {
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttpsRequest(req),
    path: getSessionCookiePath(),
    maxAge: ttlSeconds * 1000,
  });
}

export function clearSessionCookie(req: Request, res: Response): void {
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttpsRequest(req),
    path: getSessionCookiePath(),
  });
}

function verifySameOriginForCookieMutation(req: Request): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return true;
  }
  const expectedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (!expectedHost) return true;

  const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  if (origin) {
    try {
      return new URL(origin).host.toLowerCase() === expectedHost;
    } catch {
      return false;
    }
  }

  const referer = typeof req.headers.referer === 'string' ? req.headers.referer.trim() : '';
  if (referer) {
    try {
      return new URL(referer).host.toLowerCase() === expectedHost;
    } catch {
      return false;
    }
  }

  return true;
}

export function signToken(userId: number, ttlSeconds = 60 * 60 * 24): string {
  const now = Math.floor(Date.now() / 1000);
  const payload: TokenPayload = {
    uid: userId,
    iat: now,
    exp: now + ttlSeconds,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payloadB64).digest('base64url');
  return `${payloadB64}.${sig}`;
}

export function verifyToken(token: string): TokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(payloadB64).digest('base64url');

  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as TokenPayload;
    if (!parsed || typeof parsed.uid !== 'number' || typeof parsed.exp !== 'number') {
      return null;
    }
    if (Math.floor(Date.now() / 1000) > parsed.exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  let token = '';
  let fromCookie = false;

  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.slice('Bearer '.length).trim();
  } else {
    const cookieToken = parseCookieHeader(req.headers.cookie, SESSION_COOKIE_NAME);
    if (cookieToken) {
      token = cookieToken;
      fromCookie = true;
    }
  }

  if (!token) {
    res.status(401).json({ code: 'AUTH_REQUIRED', error: 'Vui lòng đăng nhập để tiếp tục.' });
    return;
  }
  if (fromCookie && !verifySameOriginForCookieMutation(req)) {
    res.status(403).json({ code: 'AUTH_FORBIDDEN', error: 'Yêu cầu không hợp lệ do khác nguồn gốc (Origin).' });
    return;
  }

  const payload = verifyToken(token);
  if (!payload) {
    res.status(401).json({ code: 'AUTH_INVALID_TOKEN', error: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.' });
    return;
  }

  const user = db
    .prepare(
      'SELECT id, username, full_name, email, phone, avatar_url, birth_date, bio, unit, preferences_json, role, status, created_at FROM users WHERE id = ?'
    )
    .get(payload.uid) as AuthUser | undefined;

  if (!user) {
    res.status(401).json({ code: 'AUTH_ACCOUNT_NOT_FOUND', error: 'Tài khoản không còn tồn tại.' });
    return;
  }
  if (user.status !== 'active') {
    res.status(403).json({
      code: 'AUTH_ACCOUNT_INACTIVE',
      error: 'Tài khoản đang chờ Quản trị viên phê duyệt hoặc đã bị vô hiệu hóa.',
    });
    return;
  }

  req.user = user;
  next();
}

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ code: 'AUTH_REQUIRED', error: 'Chưa xác thực người dùng.' });
      return;
    }
    if (!allowedRoles.includes(req.user.role)) {
      res.status(403).json({ code: 'AUTH_FORBIDDEN', error: 'Bạn không có quyền thực hiện thao tác này.' });
      return;
    }
    next();
  };
}

export function sanitizeImageUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/src/assets/')) return trimmed;
  if (/^\/api\/question-images\/[a-zA-Z0-9_]+\.(png|jpe?g|gif|webp|bmp)$/i.test(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}
