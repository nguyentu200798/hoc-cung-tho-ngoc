// Web-standard (Request -> Response) handlers for the teacher auth API.
// Shared by Vercel Functions (/api/teacher/*) and server-side tests.
import {
  buildTeacherSessionCookieHeader,
  claimFirstRunTeacherPassword,
  createTeacherAuthSession,
  getTeacherAuthStatus,
  isTrustedWebOrigin,
  MIN_TEACHER_PASSWORD_LENGTH,
  parseCookieValue,
  revokeTeacherAuthSession,
  TEACHER_SESSION_COOKIE_NAME,
  type TeacherAuthStore,
  verifySubmittedTeacherPassword,
  verifyTeacherAuthSession,
} from './teacherAuth.js';

const MISSING_PASSWORD_MESSAGE = 'Vui lòng nhập mật khẩu giáo viên.';
const WRONG_PASSWORD_MESSAGE = 'Mật khẩu chưa đúng. Vui lòng kiểm tra lại và thử lại.';
const NEEDS_SETUP_MESSAGE =
  'Chưa thiết lập mật khẩu giáo viên. Cô hãy tạo mật khẩu mới ngay bên dưới nhé!';
const ALREADY_SETUP_MESSAGE =
  'Mật khẩu giáo viên đã được thiết lập trước đó. Vui lòng nhập mật khẩu để đăng nhập.';
const INVALID_SETUP_PASSWORD_MESSAGE = `Mật khẩu giáo viên cần có ít nhất ${MIN_TEACHER_PASSWORD_LENGTH} ký tự.`;
const INVALID_ORIGIN_MESSAGE = 'Nguồn yêu cầu không hợp lệ.';

function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

function isHttpsRequest(request: Request): boolean {
  const forwardedProto = (request.headers.get('x-forwarded-proto') ?? '')
    .split(',')[0]
    ?.trim()
    .toLowerCase();
  if (forwardedProto) return forwardedProto === 'https';
  try {
    return new URL(request.url).protocol === 'https:';
  } catch {
    return false;
  }
}

async function readSubmittedPassword(request: Request): Promise<string> {
  try {
    const body: unknown = await request.json();
    if (body && typeof body === 'object' && 'password' in body) {
      const raw = (body as { password?: unknown }).password;
      return typeof raw === 'string' ? raw : '';
    }
  } catch {
    // Malformed or empty JSON body: treat as missing password
  }
  return '';
}

export async function handleTeacherSession(
  request: Request,
  store?: TeacherAuthStore
): Promise<Response> {
  let authenticated = false;
  let needsSetup = false;
  try {
    const status = await getTeacherAuthStatus(store);
    needsSetup = !status.configured;
    if (!needsSetup) {
      const token = parseCookieValue(
        request.headers.get('cookie') ?? undefined,
        TEACHER_SESSION_COOKIE_NAME
      );
      authenticated = await verifyTeacherAuthSession(token, Date.now(), store);
    }
  } catch (err) {
    console.error('Teacher session check error:', err);
    authenticated = false;
  }
  return jsonResponse({ ok: true, authenticated, needsSetup });
}

export async function handleTeacherLogin(
  request: Request,
  store?: TeacherAuthStore
): Promise<Response> {
  if (!isTrustedWebOrigin(request)) {
    return jsonResponse(
      { ok: false, authenticated: false, error: INVALID_ORIGIN_MESSAGE },
      403
    );
  }

  const password = await readSubmittedPassword(request);
  if (!password.trim()) {
    return jsonResponse(
      { ok: false, authenticated: false, error: MISSING_PASSWORD_MESSAGE },
      400
    );
  }

  const check = await verifySubmittedTeacherPassword(password, store);
  if (check.needsSetup) {
    return jsonResponse(
      {
        ok: false,
        authenticated: false,
        needsSetup: true,
        error: NEEDS_SETUP_MESSAGE,
      },
      409
    );
  }

  if (!check.valid) {
    return jsonResponse(
      { ok: false, authenticated: false, needsSetup: false, error: WRONG_PASSWORD_MESSAGE },
      401
    );
  }

  const token = await createTeacherAuthSession(Date.now(), store);
  return jsonResponse({ ok: true, authenticated: true, needsSetup: false }, 200, {
    'Set-Cookie': buildTeacherSessionCookieHeader(token, isHttpsRequest(request), false),
  });
}

export async function handleTeacherSetup(
  request: Request,
  store?: TeacherAuthStore
): Promise<Response> {
  if (!isTrustedWebOrigin(request)) {
    return jsonResponse(
      { ok: false, authenticated: false, error: INVALID_ORIGIN_MESSAGE },
      403
    );
  }

  const password = await readSubmittedPassword(request);
  if (!password.trim()) {
    return jsonResponse(
      { ok: false, authenticated: false, error: MISSING_PASSWORD_MESSAGE },
      400
    );
  }

  const result = await claimFirstRunTeacherPassword(password, store);
  if (!result.ok) {
    if (result.reason === 'invalid') {
      return jsonResponse(
        {
          ok: false,
          authenticated: false,
          needsSetup: true,
          error: INVALID_SETUP_PASSWORD_MESSAGE,
        },
        400
      );
    }
    return jsonResponse(
      {
        ok: false,
        authenticated: false,
        needsSetup: false,
        error: ALREADY_SETUP_MESSAGE,
      },
      409
    );
  }

  const token = await createTeacherAuthSession(Date.now(), store);
  return jsonResponse({ ok: true, authenticated: true, needsSetup: false }, 200, {
    'Set-Cookie': buildTeacherSessionCookieHeader(token, isHttpsRequest(request), false),
  });
}

export async function handleTeacherLogout(
  request: Request,
  store?: TeacherAuthStore
): Promise<Response> {
  if (!isTrustedWebOrigin(request)) {
    return jsonResponse(
      { ok: false, authenticated: false, error: INVALID_ORIGIN_MESSAGE },
      403
    );
  }

  const token = parseCookieValue(
    request.headers.get('cookie') ?? undefined,
    TEACHER_SESSION_COOKIE_NAME
  );
  await revokeTeacherAuthSession(token, store);

  return jsonResponse({ ok: true, authenticated: false }, 200, {
    'Set-Cookie': buildTeacherSessionCookieHeader('', isHttpsRequest(request), true),
  });
}
