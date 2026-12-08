import crypto from 'node:crypto';
import type {NextFunction, Request, Response} from 'express';
import type {AuthUser, UserRole} from '../src/types/agronomy.ts';

export interface StoredUserRecord {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  passwordSalt: string;
  passwordHash: string;
  tokenVersion: number;
  createdAt: string;
  updatedAt: string;
}

export interface StoredSessionRecord {
  id: string;
  userId: string;
  tokenVersion: number;
  expiresAt: Date;
  lastActiveAt: Date;
  revokedAt: Date | null;
  createdAt: Date;
}

export interface AuthenticatedRequest extends Request {
  authUser?: AuthUser;
  sessionId?: string;
  sessionToken?: string;
  sessionExpiresAt?: string;
  authSource?: 'cookie' | 'bearer';
}

const SCRYPT_KEYLEN = 64;
const SCRYPT_PARAMS: crypto.ScryptOptions = {N: 16384, r: 8, p: 1};

export const SESSION_TTL_SECONDS = 60 * 10; // 10-minute sliding idle timeout
export const SESSION_SLIDE_THROTTLE_MS = 30 * 1000; // Slide DB expiry every 30s on activity
export const SESSION_COOKIE_NAME = 'cosmic_crisp_session';

export function isEnvAdminConfigured(): boolean {
  return Boolean(process.env.ADMIN_INITIAL_PASSWORD?.trim());
}

export function getEnvAdminUsername(): string {
  const raw = process.env.ADMIN_USERNAME?.trim();
  if (raw && /^[a-zA-Z0-9._-]{3,32}$/.test(raw)) {
    return raw;
  }
  return 'admin';
}

export function timingSafeStringEqual(a: string, b: string): boolean {
  const digestA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const digestB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

export function verifyEnvAdminPassword(candidate: string): boolean {
  const configured = process.env.ADMIN_INITIAL_PASSWORD?.trim();
  if (!configured) return false;
  return timingSafeStringEqual(candidate, configured);
}

export function hashPassword(password: string): Promise<{
  salt: string;
  hash: string;
}> {
  return new Promise((resolve, reject) => {
    const salt = crypto.randomBytes(16).toString('hex');
    crypto.scrypt(password, salt, SCRYPT_KEYLEN, SCRYPT_PARAMS, (err, derivedKey) => {
      if (err) {
        reject(err);
        return;
      }
      resolve({salt, hash: derivedKey.toString('hex')});
    });
  });
}

export function verifyPassword(
  password: string,
  salt: string,
  expectedHashHex: string
): Promise<boolean> {
  return new Promise((resolve, reject) => {
    if (!salt || !expectedHashHex) {
      resolve(false);
      return;
    }
    let expectedBuf: Buffer;
    try {
      expectedBuf = Buffer.from(expectedHashHex, 'hex');
    } catch {
      resolve(false);
      return;
    }
    if (expectedBuf.length !== SCRYPT_KEYLEN) {
      resolve(false);
      return;
    }
    crypto.scrypt(password, salt, SCRYPT_KEYLEN, SCRYPT_PARAMS, (err, derivedKey) => {
      if (err) {
        reject(err);
        return;
      }
      if (derivedKey.length !== expectedBuf.length) {
        resolve(false);
        return;
      }
      resolve(crypto.timingSafeEqual(derivedKey, expectedBuf));
    });
  });
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function hashSessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

export function parseCookieHeader(
  cookieHeader: string | undefined
): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const rawVal = part.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(rawVal);
    } catch {
      result[key] = rawVal;
    }
  }
  return result;
}

export function extractSessionToken(
  req: Request
): {token: string; source: 'bearer' | 'cookie'} | null {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) {
      return {token: bearer, source: 'bearer'};
    }
  }

  const cookies = parseCookieHeader(req.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE_NAME]?.trim();
  if (cookieToken) {
    return {token: cookieToken, source: 'cookie'};
  }

  return null;
}

export function setSessionCookie(
  res: Response,
  rawToken: string,
  maxAgeSeconds = SESSION_TTL_SECONDS
): void {
  const maxAge = Math.max(0, Math.floor(maxAgeSeconds));
  res.append(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(
      rawToken
    )}; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=${maxAge}`
  );
}

export function clearSessionCookie(res: Response): void {
  res.append(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`
  );
}

function isMutatingMethod(method: string): boolean {
  const upper = method.toUpperCase();
  return upper !== 'GET' && upper !== 'HEAD' && upper !== 'OPTIONS';
}

export function passesCsrfCheck(req: Request): boolean {
  const expectedHostRaw =
    (typeof req.headers['x-forwarded-host'] === 'string'
      ? req.headers['x-forwarded-host'].split(',')[0]?.trim()
      : undefined) || req.headers.host;

  const originHeader = req.headers.origin;
  if (typeof originHeader === 'string' && originHeader.trim()) {
    try {
      const originHost = new URL(originHeader).host.toLowerCase();
      const targetHost = (expectedHostRaw || '').toLowerCase();
      if (!targetHost || originHost !== targetHost) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  const customHeader = req.headers['x-requested-with'];
  if (
    typeof customHeader === 'string' &&
    customHeader.trim() === 'CosmicCrisp'
  ) {
    return true;
  }

  return false;
}

export function toPublicUser(
  user: StoredUserRecord,
  farmCount?: number
): AuthUser {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    role: user.role,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
    ...(farmCount !== undefined ? {farmCount} : {}),
  };
}

export interface AuthMiddlewareDeps {
  getValidSessionWithUser: (rawToken: string) => Promise<{
    session: StoredSessionRecord;
    user: StoredUserRecord;
  } | null>;
  touchSessionExpiry: (sessionId: string) => Promise<Date | null>;
}

export function createAuthMiddleware(deps: AuthMiddlewareDeps) {
  const requireAuth = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    const extracted = extractSessionToken(req);
    if (!extracted) {
      res.status(401).json({error: 'Authentication required'});
      return;
    }

    if (extracted.source === 'cookie' && isMutatingMethod(req.method)) {
      if (!passesCsrfCheck(req)) {
        res.status(403).json({
          error: 'Request blocked by cross-site request protection.',
        });
        return;
      }
    }

    try {
      const found = await deps.getValidSessionWithUser(extracted.token);
      if (!found) {
        if (extracted.source === 'cookie') {
          clearSessionCookie(res);
        }
        res.status(401).json({
          error: 'Session expired or revoked. Please sign in again.',
        });
        return;
      }

      const {session, user} = found;
      let effectiveExpiresAt = session.expiresAt;
      const elapsedSinceActive = Date.now() - session.lastActiveAt.getTime();

      if (elapsedSinceActive >= SESSION_SLIDE_THROTTLE_MS) {
        const renewed = await deps.touchSessionExpiry(session.id);
        if (renewed) {
          effectiveExpiresAt = renewed;
          if (extracted.source === 'cookie') {
            setSessionCookie(res, extracted.token, SESSION_TTL_SECONDS);
          }
        }
      }

      const expiresIso = effectiveExpiresAt.toISOString();
      res.setHeader('X-Session-Expires-At', expiresIso);
      req.authUser = toPublicUser(user);
      req.sessionId = session.id;
      req.sessionToken = extracted.token;
      req.sessionExpiresAt = expiresIso;
      req.authSource = extracted.source;
      next();
    } catch (err) {
      console.error('[Auth Middleware Error]', err);
      res.status(503).json({
        error: 'Authentication service temporarily unavailable. Please try again.',
      });
    }
  };

  const requireAdmin = (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): void => {
    if (!req.authUser) {
      res.status(401).json({error: 'Authentication required'});
      return;
    }
    if (req.authUser.role !== 'admin') {
      res.status(403).json({error: 'Administrator privileges required'});
      return;
    }
    next();
  };

  return {requireAuth, requireAdmin};
}
