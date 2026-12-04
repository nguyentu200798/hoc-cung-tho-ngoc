import test from 'node:test';
import assert from 'node:assert/strict';
import {
  handleTeacherLogin,
  handleTeacherLogout,
  handleTeacherSession,
  handleTeacherSetup,
} from './teacherAuthRoutes';
import {
  TEACHER_SESSION_COOKIE_NAME,
  type TeacherAuthStore,
} from './teacherAuth';

const BASE = 'https://class.example.test';
const ENV_KEYS = ['VERCEL', 'TEACHER_PASSWORD', 'TEACHER_SESSION_SECRET'] as const;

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

function withEnv(
  vars: Partial<Record<(typeof ENV_KEYS)[number], string>>,
  fn: () => Promise<void>
) {
  return async () => {
    const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
    for (const k of ENV_KEYS) delete process.env[k];
    Object.assign(process.env, vars);
    try {
      await fn();
    } finally {
      for (const k of ENV_KEYS) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
      }
    }
  };
}

function postJsonRequest(
  path: string,
  body: string,
  extraHeaders: Record<string, string> = {}
): Request {
  return new Request(`${BASE}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      origin: BASE,
      ...extraHeaders,
    },
    body,
  });
}

function sessionRequest(cookie?: string): Request {
  return new Request(`${BASE}/api/teacher/session`, {
    headers: cookie ? { cookie } : {},
  });
}

const configured = {
  VERCEL: '1',
  TEACHER_PASSWORD: 'route-test-password',
  TEACHER_SESSION_SECRET: 'route-test-session-secret-0123456789',
};

test(
  'login with configured env password sets a session cookie that session route accepts',
  withEnv(configured, async () => {
    const store = createInMemoryAuthStore();
    const res = await handleTeacherLogin(
      postJsonRequest('/api/teacher/login', JSON.stringify({ password: 'route-test-password' })),
      store
    );
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), {
      ok: true,
      authenticated: true,
      needsSetup: false,
    });

    const setCookie = res.headers.get('set-cookie') ?? '';
    assert.match(setCookie, /HttpOnly/);
    assert.match(setCookie, /Secure/);
    assert.match(setCookie, /Partitioned/);
    const cookiePair = setCookie.split(';')[0];
    assert.ok(cookiePair.startsWith(`${TEACHER_SESSION_COOKIE_NAME}=`));

    const session = await handleTeacherSession(sessionRequest(cookiePair), store);
    assert.deepEqual(await session.json(), {
      ok: true,
      authenticated: true,
      needsSetup: false,
    });

    // Setup is locked when env password is configured
    const setupRes = await handleTeacherSetup(
      postJsonRequest('/api/teacher/setup', JSON.stringify({ password: '1234' })),
      store
    );
    assert.equal(setupRes.status, 409);
  })
);

test(
  'login rejects wrong, missing, non-string, and malformed passwords with JSON errors',
  withEnv(configured, async () => {
    const store = createInMemoryAuthStore();
    const wrong = await handleTeacherLogin(
      postJsonRequest('/api/teacher/login', JSON.stringify({ password: 'nope' })),
      store
    );
    assert.equal(wrong.status, 401);
    assert.equal(wrong.headers.get('set-cookie'), null);

    const empty = await handleTeacherLogin(
      postJsonRequest('/api/teacher/login', JSON.stringify({ password: '  ' })),
      store
    );
    assert.equal(empty.status, 400);

    const nonString = await handleTeacherLogin(
      postJsonRequest('/api/teacher/login', JSON.stringify({ password: { a: 1 } })),
      store
    );
    assert.equal(nonString.status, 400);

    const malformed = await handleTeacherLogin(
      postJsonRequest('/api/teacher/login', '{bad'),
      store
    );
    assert.equal(malformed.status, 400);
    assert.equal((await malformed.json()).authenticated, false);
  })
);

test(
  'on Vercel without env vars, first-run setup claims password once, issues opaque session, and supports login + logout',
  withEnv({ VERCEL: '1' }, async () => {
    const store = createInMemoryAuthStore();

    // 1. Initial session check indicates setup is required
    const initialSession = await handleTeacherSession(sessionRequest(), store);
    assert.equal(initialSession.status, 200);
    assert.deepEqual(await initialSession.json(), {
      ok: true,
      authenticated: false,
      needsSetup: true,
    });

    // 2. Login before setup tells client to complete setup (409) instead of 503 error
    const preSetupLogin = await handleTeacherLogin(
      postJsonRequest('/api/teacher/login', JSON.stringify({ password: '1234' })),
      store
    );
    assert.equal(preSetupLogin.status, 409);
    assert.equal((await preSetupLogin.json()).needsSetup, true);

    // 3. Setup rejects short passwords
    const tooShort = await handleTeacherSetup(
      postJsonRequest('/api/teacher/setup', JSON.stringify({ password: '12' })),
      store
    );
    assert.equal(tooShort.status, 400);

    // 4. First-run setup succeeds with chosen password (e.g. 1234) and returns session cookie
    const setupRes = await handleTeacherSetup(
      postJsonRequest('/api/teacher/setup', JSON.stringify({ password: '1234' })),
      store
    );
    assert.equal(setupRes.status, 200);
    assert.deepEqual(await setupRes.json(), {
      ok: true,
      authenticated: true,
      needsSetup: false,
    });
    const setupCookie = (setupRes.headers.get('set-cookie') ?? '').split(';')[0];
    assert.ok(setupCookie.startsWith(`${TEACHER_SESSION_COOKIE_NAME}=`));

    // 5. Second setup attempt is permanently locked (409)
    const secondSetup = await handleTeacherSetup(
      postJsonRequest('/api/teacher/setup', JSON.stringify({ password: '9999' })),
      store
    );
    assert.equal(secondSetup.status, 409);

    // 6. Session route accepts the opaque session cookie
    const authedSession = await handleTeacherSession(sessionRequest(setupCookie), store);
    assert.deepEqual(await authedSession.json(), {
      ok: true,
      authenticated: true,
      needsSetup: false,
    });

    // 7. Subsequent login with 1234 works and wrong password fails
    const wrongLogin = await handleTeacherLogin(
      postJsonRequest('/api/teacher/login', JSON.stringify({ password: 'wrong' })),
      store
    );
    assert.equal(wrongLogin.status, 401);

    const goodLogin = await handleTeacherLogin(
      postJsonRequest('/api/teacher/login', JSON.stringify({ password: '1234' })),
      store
    );
    assert.equal(goodLogin.status, 200);
    const loginCookie = (goodLogin.headers.get('set-cookie') ?? '').split(';')[0];

    // 8. Logout revokes the opaque session and clears the cookie
    const logoutRes = await handleTeacherLogout(
      new Request(`${BASE}/api/teacher/logout`, {
        method: 'POST',
        headers: { origin: BASE, cookie: loginCookie },
      }),
      store
    );
    assert.equal(logoutRes.status, 200);
    assert.match(logoutRes.headers.get('set-cookie') ?? '', /Max-Age=0/);

    const afterLogout = await handleTeacherSession(sessionRequest(loginCookie), store);
    assert.deepEqual(await afterLogout.json(), {
      ok: true,
      authenticated: false,
      needsSetup: false,
    });
  })
);

test(
  'a stateless cookie signed with a different secret is rejected',
  withEnv(configured, async () => {
    const store = createInMemoryAuthStore();
    const res = await handleTeacherLogin(
      postJsonRequest('/api/teacher/login', JSON.stringify({ password: 'route-test-password' })),
      store
    );
    const cookiePair = (res.headers.get('set-cookie') ?? '').split(';')[0];
    process.env.TEACHER_SESSION_SECRET = 'a-completely-different-secret-value';
    const session = await handleTeacherSession(sessionRequest(cookiePair), store);
    assert.deepEqual(await session.json(), {
      ok: true,
      authenticated: false,
      needsSetup: false,
    });
  })
);

test(
  'cross-origin POST requests to teacher auth endpoints are rejected with 403',
  withEnv(configured, async () => {
    const store = createInMemoryAuthStore();
    const res = await handleTeacherLogin(
      postJsonRequest(
        '/api/teacher/login',
        JSON.stringify({ password: 'route-test-password' }),
        { origin: 'https://evil.example.net' }
      ),
      store
    );
    assert.equal(res.status, 403);
    assert.equal(res.headers.get('set-cookie'), null);
  })
);
