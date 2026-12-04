import crypto from 'node:crypto';
import {
  commitFirestoreWrites,
  getFirestoreDoc,
} from './firestoreRest.js';

export const TEACHER_SESSION_COOKIE_NAME = 'tho_may_teacher_session';
export const TEACHER_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const TEACHER_SESSION_TTL_SEC = Math.floor(TEACHER_SESSION_TTL_MS / 1000);
export const MIN_TEACHER_PASSWORD_LENGTH = 4;

const SCRYPT_KEY_LEN = 64;
const OPAQUE_TOKEN_PREFIX = 'ts.';
const RUNTIME_FALLBACK_SESSION_SECRET = crypto.randomBytes(32).toString('hex');

const opaqueSessionCache = new Map<string, number>();

function rememberOpaqueSession(tokenHash: string, expiresAt: number): void {
  if (opaqueSessionCache.size > 500) {
    opaqueSessionCache.clear();
  }
  opaqueSessionCache.set(tokenHash, expiresAt);
}

/** Thrown when a deployed environment is missing required teacher auth settings. */
export class TeacherAuthConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TeacherAuthConfigError';
  }
}

function sha256Buffer(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function hashTeacherPassword(password: string): string {
  const cleaned = password.trim();
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(cleaned, salt, SCRYPT_KEY_LEN).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyScryptPasswordHash(
  submittedPassword: string,
  storedHash: string
): boolean {
  if (typeof submittedPassword !== 'string' || typeof storedHash !== 'string') {
    return false;
  }
  const cleaned = submittedPassword.trim();
  if (!cleaned) return false;

  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, saltHex, hashHex] = parts;
  if (!/^[a-f0-9]{32,64}$/.test(saltHex) || !/^[a-f0-9]{64,128}$/.test(hashHex)) {
    return false;
  }

  try {
    const expectedBuf = Buffer.from(hashHex, 'hex');
    const derivedBuf = crypto.scryptSync(cleaned, saltHex, expectedBuf.length);
    if (derivedBuf.length !== expectedBuf.length) return false;
    return crypto.timingSafeEqual(derivedBuf, expectedBuf);
  } catch {
    return false;
  }
}

export function hasConfiguredEnvPassword(overridePassword?: string): boolean {
  return (overridePassword ?? process.env.TEACHER_PASSWORD ?? '').trim().length > 0;
}

export function hasConfiguredEnvSessionSecret(overrideSecret?: string): boolean {
  return (overrideSecret ?? process.env.TEACHER_SESSION_SECRET ?? '').trim().length >= 16;
}

export function verifyTeacherPassword(
  submittedPassword: string,
  overridePassword?: string
): boolean {
  if (typeof submittedPassword !== 'string') return false;
  const cleaned = submittedPassword.trim();
  if (!cleaned) return false;

  const expected = (overridePassword ?? process.env.TEACHER_PASSWORD ?? '').trim();
  if (!expected) return false;

  const candidateDigest = sha256Buffer(cleaned);
  const expectedDigest = sha256Buffer(expected);
  return crypto.timingSafeEqual(candidateDigest, expectedDigest);
}

export function resolveSessionSecret(overrideSecret?: string): string {
  const configured = (overrideSecret ?? process.env.TEACHER_SESSION_SECRET ?? '').trim();
  if (configured.length >= 16) {
    return configured;
  }
  return RUNTIME_FALLBACK_SESSION_SECRET;
}

interface TeacherSessionPayload {
  role: 'teacher';
  iat: number;
  exp: number;
}

function signPayload(encodedPayload: string, secret: string): string {
  return crypto
    .createHmac('sha256', secret)
    .update(encodedPayload, 'utf8')
    .digest('base64url');
}

export function createTeacherSessionToken(
  nowMs = Date.now(),
  secret = resolveSessionSecret()
): string {
  const payload: TeacherSessionPayload = {
    role: 'teacher',
    iat: nowMs,
    exp: nowMs + TEACHER_SESSION_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = signPayload(encoded, secret);
  return `${encoded}.${sig}`;
}

export function verifyTeacherSessionToken(
  token: string | undefined | null,
  nowMs = Date.now(),
  secret = resolveSessionSecret()
): boolean {
  if (!token || typeof token !== 'string') return false;
  if (token.startsWith(OPAQUE_TOKEN_PREFIX)) return false;
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return false;

  const encoded = token.slice(0, dotIdx);
  const providedSig = token.slice(dotIdx + 1);
  if (!encoded || !providedSig) return false;

  const expectedSig = signPayload(encoded, secret);
  const providedBuf = Buffer.from(providedSig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }
  if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) {
    return false;
  }

  try {
    const decoded = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as Partial<TeacherSessionPayload>;
    if (decoded.role !== 'teacher') return false;
    if (typeof decoded.exp !== 'number' || !Number.isFinite(decoded.exp)) return false;
    return decoded.exp > nowMs;
  } catch {
    return false;
  }
}

export interface TeacherAuthStatus {
  configured: boolean;
  source: 'env' | 'firestore' | 'none';
}

export interface TeacherAuthStore {
  getPasswordHash: () => Promise<string | null>;
  claimPasswordHash: (passwordHash: string) => Promise<void>;
  saveSessionHash: (tokenHash: string, expiresAt: number) => Promise<void>;
  getSessionExpiresAt: (tokenHash: string) => Promise<number | null>;
  deleteSessionHash: (tokenHash: string) => Promise<void>;
}

const firestoreTeacherAuthStore: TeacherAuthStore = {
  async getPasswordHash() {
    const doc = await getFirestoreDoc<{ passwordHash?: unknown }>('teacher_auth', 'main');
    return typeof doc?.passwordHash === 'string' && doc.passwordHash.startsWith('scrypt$')
      ? doc.passwordHash
      : null;
  },
  async claimPasswordHash(passwordHash: string) {
    await commitFirestoreWrites([
      {
        type: 'set',
        collectionId: 'teacher_auth',
        docId: 'main',
        data: { passwordHash },
        serverTimestampFields: ['createdAt', 'updatedAt'],
        createOnly: true,
      },
    ]);
  },
  async saveSessionHash(tokenHash: string, expiresAt: number) {
    await commitFirestoreWrites([
      {
        type: 'set',
        collectionId: 'teacher_sessions',
        docId: tokenHash,
        data: { expiresAt: Math.floor(expiresAt) },
        serverTimestampFields: ['createdAt'],
      },
    ]);
  },
  async getSessionExpiresAt(tokenHash: string) {
    const doc = await getFirestoreDoc<{ expiresAt?: unknown }>('teacher_sessions', tokenHash);
    return typeof doc?.expiresAt === 'number' && Number.isFinite(doc.expiresAt)
      ? doc.expiresAt
      : null;
  },
  async deleteSessionHash(tokenHash: string) {
    await commitFirestoreWrites([
      {
        type: 'delete',
        collectionId: 'teacher_sessions',
        docId: tokenHash,
      },
    ]);
  },
};

export async function getTeacherAuthStatus(
  store: TeacherAuthStore = firestoreTeacherAuthStore
): Promise<TeacherAuthStatus> {
  if (hasConfiguredEnvPassword()) {
    return { configured: true, source: 'env' };
  }
  const storedHash = await store.getPasswordHash();
  if (storedHash) {
    return { configured: true, source: 'firestore' };
  }
  return { configured: false, source: 'none' };
}

export async function verifySubmittedTeacherPassword(
  submittedPassword: string,
  store: TeacherAuthStore = firestoreTeacherAuthStore
): Promise<{ valid: boolean; needsSetup: boolean }> {
  if (hasConfiguredEnvPassword()) {
    return {
      valid: verifyTeacherPassword(submittedPassword),
      needsSetup: false,
    };
  }
  const storedHash = await store.getPasswordHash();
  if (!storedHash) {
    return { valid: false, needsSetup: true };
  }
  return {
    valid: verifyScryptPasswordHash(submittedPassword, storedHash),
    needsSetup: false,
  };
}

export async function claimFirstRunTeacherPassword(
  chosenPassword: string,
  store: TeacherAuthStore = firestoreTeacherAuthStore
): Promise<{ ok: true } | { ok: false; reason: 'invalid' | 'already_configured' }> {
  const cleaned = typeof chosenPassword === 'string' ? chosenPassword.trim() : '';
  if (cleaned.length < MIN_TEACHER_PASSWORD_LENGTH || cleaned.length > 100) {
    return { ok: false, reason: 'invalid' };
  }
  if (hasConfiguredEnvPassword()) {
    return { ok: false, reason: 'already_configured' };
  }
  const existing = await store.getPasswordHash();
  if (existing) {
    return { ok: false, reason: 'already_configured' };
  }
  const passwordHash = hashTeacherPassword(cleaned);
  try {
    await store.claimPasswordHash(passwordHash);
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('ALREADY_EXISTS') || msg.includes('409') || msg.includes('FAILED_PRECONDITION')) {
      return { ok: false, reason: 'already_configured' };
    }
    throw err;
  }
}

export async function createTeacherAuthSession(
  nowMs = Date.now(),
  store: TeacherAuthStore = firestoreTeacherAuthStore
): Promise<string> {
  // Fast stateless HMAC cookie when explicit TEACHER_SESSION_SECRET is configured
  if (hasConfiguredEnvSessionSecret()) {
    return createTeacherSessionToken(nowMs);
  }

  // Cross-instance serverless-safe opaque session token (only SHA-256 hash stored in Firestore)
  const rawRandom = crypto.randomBytes(32).toString('base64url');
  const token = `${OPAQUE_TOKEN_PREFIX}${rawRandom}`;
  const tokenHash = sha256Hex(token);
  const expiresAt = nowMs + TEACHER_SESSION_TTL_MS;

  await store.saveSessionHash(tokenHash, expiresAt);
  rememberOpaqueSession(tokenHash, expiresAt);
  return token;
}

export async function verifyTeacherAuthSession(
  token: string | undefined | null,
  nowMs = Date.now(),
  store: TeacherAuthStore = firestoreTeacherAuthStore
): Promise<boolean> {
  if (!token || typeof token !== 'string') return false;

  if (!token.startsWith(OPAQUE_TOKEN_PREFIX)) {
    return verifyTeacherSessionToken(token, nowMs);
  }

  const tokenHash = sha256Hex(token);
  const cachedExp = opaqueSessionCache.get(tokenHash);
  if (cachedExp !== undefined) {
    if (cachedExp > nowMs) return true;
    opaqueSessionCache.delete(tokenHash);
    return false;
  }

  try {
    const expiresAt = await store.getSessionExpiresAt(tokenHash);
    if (expiresAt !== null && expiresAt > nowMs) {
      rememberOpaqueSession(tokenHash, expiresAt);
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

export async function revokeTeacherAuthSession(
  token: string | undefined | null,
  store: TeacherAuthStore = firestoreTeacherAuthStore
): Promise<void> {
  if (!token || typeof token !== 'string' || !token.startsWith(OPAQUE_TOKEN_PREFIX)) {
    return;
  }
  const tokenHash = sha256Hex(token);
  opaqueSessionCache.delete(tokenHash);
  try {
    await store.deleteSessionHash(tokenHash);
  } catch {
    // Ignore cleanup errors on logout
  }
}

export function parseCookieValue(
  cookieHeader: string | undefined,
  cookieName: string
): string | null {
  if (!cookieHeader || typeof cookieHeader !== 'string') return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    if (key !== cookieName) continue;
    const rawValue = part.slice(eqIdx + 1).trim();
    try {
      return decodeURIComponent(rawValue);
    } catch {
      return rawValue;
    }
  }
  return null;
}

export function buildTeacherSessionCookieHeader(
  token: string,
  isHttps: boolean,
  clear = false
): string {
  const securityFlags = isHttps ? 'SameSite=None; Secure; Partitioned' : 'SameSite=Lax';
  if (clear) {
    return `${TEACHER_SESSION_COOKIE_NAME}=; Path=/; HttpOnly; Max-Age=0; ${securityFlags}`;
  }
  return `${TEACHER_SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; Max-Age=${TEACHER_SESSION_TTL_SEC}; ${securityFlags}`;
}

export function isTrustedWebOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  const host = request.headers.get('x-forwarded-host') || request.headers.get('host');
  if (!host) {
    try {
      const reqUrl = new URL(request.url);
      return new URL(origin).host.toLowerCase() === reqUrl.host.toLowerCase();
    } catch {
      return true;
    }
  }
  try {
    const parsed = new URL(origin);
    const allowedHosts = host
      .split(',')
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean);
    return allowedHosts.includes(parsed.host.toLowerCase());
  } catch {
    return false;
  }
}
