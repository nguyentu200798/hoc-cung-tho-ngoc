export const MIN_TEACHER_PASSWORD_LENGTH = 4;

export interface TeacherSessionState {
  authenticated: boolean;
  needsSetup: boolean;
}

export interface TeacherLoginResponse {
  ok: boolean;
  authenticated: boolean;
  needsSetup?: boolean;
  error?: string;
}

export function validateTeacherPasswordInput(rawPassword: string): string | null {
  if (!rawPassword || !rawPassword.trim()) {
    return 'Vui lòng nhập mật khẩu giáo viên.';
  }
  return null;
}

export function validateTeacherSetupPasswordInput(
  rawPassword: string,
  confirmPassword: string
): string | null {
  const cleaned = (rawPassword ?? '').trim();
  const confirmCleaned = (confirmPassword ?? '').trim();
  if (!cleaned) {
    return 'Vui lòng nhập mật khẩu giáo viên muốn đặt.';
  }
  if (cleaned.length < MIN_TEACHER_PASSWORD_LENGTH) {
    return `Mật khẩu giáo viên cần có ít nhất ${MIN_TEACHER_PASSWORD_LENGTH} ký tự.`;
  }
  if (cleaned.length > 100) {
    return 'Mật khẩu quá dài (tối đa 100 ký tự).';
  }
  if (cleaned !== confirmCleaned) {
    return 'Mật khẩu xác nhận chưa khớp. Cô vui lòng nhập lại giống nhau nhé.';
  }
  return null;
}

export async function checkTeacherSession(): Promise<TeacherSessionState> {
  try {
    const res = await fetch('/api/teacher/session', {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
    });
    if (!res.ok) return { authenticated: false, needsSetup: false };
    const data = (await res.json()) as Partial<TeacherSessionState>;
    return {
      authenticated: Boolean(data.authenticated),
      needsSetup: Boolean(data.needsSetup),
    };
  } catch {
    return { authenticated: false, needsSetup: false };
  }
}

export async function loginTeacherWithPassword(
  password: string
): Promise<TeacherLoginResponse> {
  const validationError = validateTeacherPasswordInput(password);
  if (validationError) {
    return {
      ok: false,
      authenticated: false,
      error: validationError,
    };
  }

  try {
    const res = await fetch('/api/teacher/login', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ password }),
    });

    const data = (await res.json().catch(() => null)) as Partial<TeacherLoginResponse> | null;
    if (res.ok && data?.authenticated) {
      return { ok: true, authenticated: true, needsSetup: false };
    }

    return {
      ok: false,
      authenticated: false,
      needsSetup: Boolean(data?.needsSetup),
      error:
        data?.error ||
        'Mật khẩu chưa đúng. Vui lòng kiểm tra lại và thử lại.',
    };
  } catch {
    return {
      ok: false,
      authenticated: false,
      error: 'Không thể kết nối máy chủ để kiểm tra mật khẩu. Vui lòng thử lại.',
    };
  }
}

export async function setupTeacherPassword(
  password: string,
  confirmPassword: string
): Promise<TeacherLoginResponse> {
  const validationError = validateTeacherSetupPasswordInput(password, confirmPassword);
  if (validationError) {
    return {
      ok: false,
      authenticated: false,
      needsSetup: true,
      error: validationError,
    };
  }

  try {
    const res = await fetch('/api/teacher/setup', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ password }),
    });

    const data = (await res.json().catch(() => null)) as Partial<TeacherLoginResponse> | null;
    if (res.ok && data?.authenticated) {
      return { ok: true, authenticated: true, needsSetup: false };
    }

    return {
      ok: false,
      authenticated: false,
      needsSetup: typeof data?.needsSetup === 'boolean' ? data.needsSetup : undefined,
      error:
        data?.error ||
        'Không thể thiết lập mật khẩu giáo viên. Vui lòng thử lại.',
    };
  } catch {
    return {
      ok: false,
      authenticated: false,
      needsSetup: true,
      error: 'Không thể kết nối máy chủ để lưu mật khẩu. Vui lòng thử lại.',
    };
  }
}

export async function logoutTeacherSession(): Promise<void> {
  try {
    await fetch('/api/teacher/logout', {
      method: 'POST',
      credentials: 'include',
    });
  } catch {
    // Ignore transient network failures during local sign-out
  }
}
