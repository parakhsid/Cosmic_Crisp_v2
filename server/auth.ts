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

export interface SessionTokenPayload {
  sub: string;
  role: UserRole;
  ver: number;
  iat: number;
  exp: number;
}

export interface AuthenticatedRequest extends Request {
  authUser?: AuthUser;
}

const SCRYPT_KEYLEN = 64;
const SCRYPT_PARAMS: crypto.ScryptOptions = {N: 16384, r: 8, p: 1};
const SESSION_TTL_SECONDS = 60 * 60 * 24; // 24 hours

// Ephemeral per-boot fallback secret when SESSION_SECRET is not set
const EPHEMERAL_SESSION_SECRET = crypto.randomBytes(32).toString('hex');

function getSessionSecret(): string {
  const configured = process.env.SESSION_SECRET?.trim();
  return configured && configured.length >= 16
    ? configured
    : EPHEMERAL_SESSION_SECRET;
}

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

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function base64UrlDecodeToString(encoded: string): string {
  const normalized = encoded.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + pad, 'base64').toString('utf8');
}

export function signSessionToken(user: StoredUserRecord): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({alg: 'HS256', typ: 'JWT'}));
  const payload: SessionTokenPayload = {
    sub: user.id,
    role: user.role,
    ver: user.tokenVersion,
    iat: nowSec,
    exp: nowSec + SESSION_TTL_SECONDS,
  };
  const payloadB64 = base64UrlEncode(JSON.stringify(payload));
  const signingInput = `${header}.${payloadB64}`;
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(signingInput)
    .digest();
  return `${signingInput}.${base64UrlEncode(sig)}`;
}

export function verifySessionToken(token: string): SessionTokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  if (!headerB64 || !payloadB64 || !sigB64) return null;

  const signingInput = `${headerB64}.${payloadB64}`;
  const expectedSig = base64UrlEncode(
    crypto
      .createHmac('sha256', getSessionSecret())
      .update(signingInput)
      .digest()
  );

  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  const providedBuf = Buffer.from(sigB64, 'utf8');
  if (
    expectedBuf.length !== providedBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, providedBuf)
  ) {
    return null;
  }

  try {
    const parsed = JSON.parse(base64UrlDecodeToString(payloadB64)) as Partial<SessionTokenPayload>;
    if (
      typeof parsed.sub !== 'string' ||
      (parsed.role !== 'admin' && parsed.role !== 'farmer') ||
      typeof parsed.ver !== 'number' ||
      typeof parsed.exp !== 'number' ||
      typeof parsed.iat !== 'number'
    ) {
      return null;
    }
    const nowSec = Math.floor(Date.now() / 1000);
    if (parsed.exp <= nowSec) {
      return null;
    }
    return parsed as SessionTokenPayload;
  } catch {
    return null;
  }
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

export function createAuthMiddleware(
  getUserById: (id: string) => Promise<StoredUserRecord | null>
) {
  const requireAuth = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({error: 'Authentication required'});
      return;
    }
    const token = authHeader.slice(7).trim();
    if (!token) {
      res.status(401).json({error: 'Authentication required'});
      return;
    }
    const payload = verifySessionToken(token);
    if (!payload) {
      res.status(401).json({error: 'Invalid or expired session token'});
      return;
    }
    const user = await getUserById(payload.sub);
    if (!user || user.tokenVersion !== payload.ver) {
      res.status(401).json({error: 'Session has been revoked. Please sign in again.'});
      return;
    }
    req.authUser = toPublicUser(user);
    next();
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
