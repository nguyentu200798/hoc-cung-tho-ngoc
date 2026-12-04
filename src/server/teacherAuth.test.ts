import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTeacherSessionCookieHeader,
  claimFirstRunTeacherPassword,
  createTeacherAuthSession,
  createTeacherSessionToken,
  hashTeacherPassword,
  parseCookieValue,
  revokeTeacherAuthSession,
  TEACHER_SESSION_COOKIE_NAME,
  TEACHER_SESSION_TTL_MS,
  type TeacherAuthStore,
  verifyScryptPasswordHash,
  verifySubmittedTeacherPassword,
  verifyTeacherAuthSession,
  verifyTeacherPassword,
  verifyTeacherSessionToken,
} from './teacherAuth';

function createInMemoryAuthStore(): TeacherAuthStore {
  let passwordHash: string | null = null;
  const sessions = new Map<string, number>();
  return {
    async getPasswordHash() {
      return passwordHash;
    },
    async claimPasswordHash(hash: string) {
      if (passwordHash) {
        throw new Error('ALREADY_EXISTS');
      }
      passwordHash = hash;
    },
    async saveSessionHash(tokenHash: string, expiresAt: number) {
      sessions.set(tokenHash, expiresAt);
    },
    async getSessionExpiresAt(tokenHash: string) {
      return sessions.get(tokenHash) ?? null;
    },
    async deleteSessionHash(tokenHash: string) {
      sessions.delete(tokenHash);
    },
  };
}

test('verifyTeacherPassword checks configured override password safely', () => {
  assert.equal(verifyTeacherPassword('custom-pass', 'custom-pass'), true);
  assert.equal(verifyTeacherPassword('  custom-pass  ', 'custom-pass'), true);
  assert.equal(verifyTeacherPassword('wrong-password', 'custom-pass'), false);
  assert.equal(verifyTeacherPassword('', 'custom-pass'), false);
  assert.equal(verifyTeacherPassword('   ', 'custom-pass'), false);
  assert.equal(verifyTeacherPassword('anything', ''), false);
});

test('hashTeacherPassword and verifyScryptPasswordHash use unique salted scrypt hashes', () => {
  const hashA = hashTeacherPassword('1234');
  const hashB = hashTeacherPassword('1234');
  assert.match(hashA, /^scrypt\$[a-f0-9]{32}\$[a-f0-9]{128}$/);
  assert.notEqual(hashA, hashB);

  assert.equal(verifyScryptPasswordHash('1234', hashA), true);
  assert.equal(verifyScryptPasswordHash('  1234  ', hashA), true);
  assert.equal(verifyScryptPasswordHash('4321', hashA), false);
  assert.equal(verifyScryptPasswordHash('', hashA), false);
  assert.equal(verifyScryptPasswordHash('1234', 'invalid-hash'), false);
});

test('claimFirstRunTeacherPassword locks after first claim and verifies via store', async () => {
  const savedEnv = process.env.TEACHER_PASSWORD;
  delete process.env.TEACHER_PASSWORD;
  try {
    const store = createInMemoryAuthStore();

    const before = await verifySubmittedTeacherPassword('1234', store);
    assert.deepEqual(before, { valid: false, needsSetup: true });

    const tooShort = await claimFirstRunTeacherPassword('123', store);
    assert.deepEqual(tooShort, { ok: false, reason: 'invalid' });

    const claimed = await claimFirstRunTeacherPassword('1234', store);
    assert.deepEqual(claimed, { ok: true });

    const secondClaim = await claimFirstRunTeacherPassword('9999', store);
    assert.deepEqual(secondClaim, { ok: false, reason: 'already_configured' });

    assert.deepEqual(await verifySubmittedTeacherPassword('1234', store), {
      valid: true,
      needsSetup: false,
    });
    assert.deepEqual(await verifySubmittedTeacherPassword('9999', store), {
      valid: false,
      needsSetup: false,
    });
  } finally {
    if (savedEnv === undefined) delete process.env.TEACHER_PASSWORD;
    else process.env.TEACHER_PASSWORD = savedEnv;
  }
});

test('teacher stateless session tokens validate signatures, expiration, and reject tampering', () => {
  const now = 1_700_000_000_000;
  const secret = 'test-session-secret-key-12345';
  const token = createTeacherSessionToken(now, secret);

  assert.equal(verifyTeacherSessionToken(token, now + 1000, secret), true);
  assert.equal(
    verifyTeacherSessionToken(token, now + TEACHER_SESSION_TTL_MS + 1, secret),
    false
  );
  assert.equal(verifyTeacherSessionToken(`${token}tampered`, now + 1000, secret), false);
  assert.equal(verifyTeacherSessionToken(token, now + 1000, 'different-secret-key'), false);
  assert.equal(verifyTeacherSessionToken(null, now, secret), false);
});

test('opaque teacher auth sessions persist via store, expire, and revoke on logout', async () => {
  const savedSecret = process.env.TEACHER_SESSION_SECRET;
  delete process.env.TEACHER_SESSION_SECRET;
  try {
    const store = createInMemoryAuthStore();
    const now = 1_750_000_000_000;
    const token = await createTeacherAuthSession(now, store);
    assert.ok(token.startsWith('ts.'));

    assert.equal(await verifyTeacherAuthSession(token, now + 1000, store), true);
    assert.equal(
      await verifyTeacherAuthSession(token, now + TEACHER_SESSION_TTL_MS + 1, store),
      false
    );

    await revokeTeacherAuthSession(token, store);
    assert.equal(await verifyTeacherAuthSession(token, now + 1000, store), false);
  } finally {
    if (savedSecret === undefined) delete process.env.TEACHER_SESSION_SECRET;
    else process.env.TEACHER_SESSION_SECRET = savedSecret;
  }
});

test('parseCookieValue and buildTeacherSessionCookieHeader handle HTTP/HTTPS cookies safely', () => {
  const token = 'abc.def';
  const httpsCookie = buildTeacherSessionCookieHeader(token, true);
  assert.match(httpsCookie, /HttpOnly/);
  assert.match(httpsCookie, /SameSite=None; Secure; Partitioned/);

  const httpCookie = buildTeacherSessionCookieHeader(token, false);
  assert.match(httpCookie, /HttpOnly/);
  assert.match(httpCookie, /SameSite=Lax/);
  assert.doesNotMatch(httpCookie, /Secure/);

  const cleared = buildTeacherSessionCookieHeader('', true, true);
  assert.match(cleared, /Max-Age=0/);

  const parsed = parseCookieValue(
    `foo=bar; ${TEACHER_SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; theme=sky`,
    TEACHER_SESSION_COOKIE_NAME
  );
  assert.equal(parsed, token);
});
