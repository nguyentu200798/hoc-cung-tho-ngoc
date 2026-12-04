// Web-standard (Request -> Response) handlers for Online Review Quizzes & Quiz Media.
// Used by Vercel Functions (/api/teacher/review-quizzes/*, /api/review-quizzes/*, /api/quiz-media/*).
import type {
  ReviewQuizAttempt,
  ReviewQuizQuestion,
  ReviewQuizSummary,
  StudentRecord,
} from '../types/classroom.js';
import {
  commitFirestoreWrites,
  getFirestoreDoc,
  listPublicCollection,
} from './firestoreRest.js';
import {
  loadQuizMediaImage,
  QUIZ_MEDIA_ID_REGEX,
  saveQuizMediaImage,
} from './quizMediaStore.js';
import {
  buildQuizExportXlsxBuffer,
  buildQuizSession,
  buildSampleTemplateXlsxBuffer,
  checkSingleAnswer,
  generateQuizId,
  gradeQuizSubmission,
  parseUploadedQuizFile,
  sanitizeQuizId,
  validateQuizInput,
  verifyAttemptToken,
} from './reviewQuizService.js';
import {
  isTrustedWebOrigin,
  parseCookieValue,
  TEACHER_SESSION_COOKIE_NAME,
  verifyTeacherAuthSession,
} from './teacherAuth.js';

const submittedAttemptIds = new Set<string>();
function markAttemptSubmitted(attemptId: string): void {
  if (submittedAttemptIds.size > 5000) {
    submittedAttemptIds.clear();
  }
  submittedAttemptIds.add(attemptId);
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

async function requireTeacherWebSession(request: Request): Promise<Response | null> {
  const method = request.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD' && !isTrustedWebOrigin(request)) {
    return jsonResponse({ ok: false, error: 'Nguồn yêu cầu không hợp lệ.' }, 403);
  }
  const token = parseCookieValue(
    request.headers.get('cookie') ?? undefined,
    TEACHER_SESSION_COOKIE_NAME
  );
  const ok = await verifyTeacherAuthSession(token);
  if (!ok) {
    return jsonResponse(
      { ok: false, error: 'Vui lòng đăng nhập chế độ Giáo viên để thực hiện thao tác này.' },
      401
    );
  }
  return null;
}

export async function handleTeacherCreateQuizWeb(request: Request): Promise<Response> {
  const authErr = await requireTeacherWebSession(request);
  if (authErr) return authErr;

  try {
    const body: unknown = await request.json();
    const { summary, questions } = validateQuizInput(body);
    const quizId = generateQuizId();

    await commitFirestoreWrites([
      {
        type: 'set',
        collectionId: 'review_quizzes',
        docId: quizId,
        data: {
          isPublic: true,
          ...summary,
        },
        serverTimestampFields: ['createdAt', 'updatedAt'],
      },
      {
        type: 'set',
        collectionId: 'review_quiz_banks',
        docId: quizId,
        data: {
          quizId,
          questions,
        },
        serverTimestampFields: ['updatedAt'],
      },
    ]);

    const nowIso = new Date().toISOString();
    return jsonResponse(
      {
        ok: true,
        quiz: {
          id: quizId,
          ...summary,
          questions,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
      },
      201
    );
  } catch (err) {
    return jsonResponse(
      {
        ok: false,
        error: err instanceof Error ? err.message : 'Không thể tạo đề ôn tập mới.',
      },
      400
    );
  }
}

export async function handleTeacherQuizSlugWeb(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const prefix = '/api/teacher/review-quizzes/';
  const tail = url.pathname.startsWith(prefix)
    ? url.pathname.slice(prefix.length).replace(/\/+$/, '')
    : '';
  const segments = tail
    .split('/')
    .map((s) => decodeURIComponent(s))
    .filter(Boolean);
  const method = request.method.toUpperCase();

  // GET /api/teacher/review-quizzes/sample-template (non-sensitive static sample workbook)
  if (method === 'GET' && segments.length === 1 && segments[0] === 'sample-template') {
    try {
      const buffer = await buildSampleTemplateXlsxBuffer();
      return new Response(new Uint8Array(buffer), {
        status: 200,
        headers: {
          'Content-Type':
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': 'attachment; filename="mau-nhap-cau-hoi-tho-may.xlsx"',
          'Cache-Control': 'no-store',
        },
      });
    } catch (err) {
      return jsonResponse(
        {
          ok: false,
          error: err instanceof Error ? err.message : 'Không thể tạo tệp Excel mẫu.',
        },
        500
      );
    }
  }

  const authErr = await requireTeacherWebSession(request);
  if (authErr) return authErr;

  // POST /api/teacher/review-quizzes/parse-file
  if (method === 'POST' && segments.length === 1 && segments[0] === 'parse-file') {
    try {
      const fileName = url.searchParams.get('fileName') ?? 'cau-hoi.docx';
      const defaultTopic = (url.searchParams.get('defaultTopic') ?? '').trim();
      const rawLevel = Number(url.searchParams.get('defaultLevel') ?? 1);
      const defaultLevel = rawLevel === 2 ? 2 : rawLevel === 3 ? 3 : 1;
      const bodyBuf = Buffer.from(await request.arrayBuffer());

      const parsed = await parseUploadedQuizFile({
        buffer: bodyBuf,
        fileName,
        defaults: {
          defaultTopic: defaultTopic || undefined,
          defaultLevel,
        },
        onSaveEmbeddedImage: saveQuizMediaImage,
      });

      return jsonResponse({ ok: true, ...parsed }, 200);
    } catch (err) {
      return jsonResponse(
        {
          ok: false,
          error:
            err instanceof Error
              ? err.message
              : 'Không thể phân tích tệp câu hỏi tải lên.',
        },
        422
      );
    }
  }

  // POST /api/teacher/review-quizzes/upload-image
  if (method === 'POST' && segments.length === 1 && segments[0] === 'upload-image') {
    try {
      const body = (await request.json().catch(() => null)) as { dataUrl?: unknown } | null;
      const rawDataUrl = typeof body?.dataUrl === 'string' ? body.dataUrl : '';
      const mediaUrl = await saveQuizMediaImage({ dataUrl: rawDataUrl });
      return jsonResponse({ ok: true, url: mediaUrl }, 200);
    } catch (err) {
      return jsonResponse(
        {
          ok: false,
          error:
            err instanceof Error
              ? err.message
              : 'Không thể tải hình ảnh đáp án lên máy chủ.',
        },
        422
      );
    }
  }

  // GET /api/teacher/review-quizzes/:quizId
  if (method === 'GET' && segments.length === 1) {
    try {
      const quizId = sanitizeQuizId(segments[0]);
      const [quizDoc, bankDoc] = await Promise.all([
        getFirestoreDoc<Record<string, unknown>>('review_quizzes', quizId),
        getFirestoreDoc<Record<string, unknown>>('review_quiz_banks', quizId),
      ]);
      if (!quizDoc || !bankDoc) {
        return jsonResponse({ ok: false, error: 'Không tìm thấy đề ôn tập.' }, 404);
      }
      const questions = Array.isArray(bankDoc.questions)
        ? (bankDoc.questions as ReviewQuizQuestion[])
        : [];
      return jsonResponse({
        ok: true,
        quiz: {
          ...quizDoc,
          id: quizId,
          questions,
        },
      });
    } catch (err) {
      return jsonResponse(
        {
          ok: false,
          error: err instanceof Error ? err.message : 'Không thể tải chi tiết đề ôn tập.',
        },
        400
      );
    }
  }

  // PUT /api/teacher/review-quizzes/:quizId
  if (method === 'PUT' && segments.length === 1) {
    try {
      const quizId = sanitizeQuizId(segments[0]);
      const existing = await getFirestoreDoc<Record<string, unknown>>('review_quizzes', quizId);
      if (!existing) {
        return jsonResponse({ ok: false, error: 'Không tìm thấy đề ôn tập cần sửa.' }, 404);
      }
      const body: unknown = await request.json();
      const { summary, questions } = validateQuizInput(body);

      await commitFirestoreWrites([
        {
          type: 'patch',
          collectionId: 'review_quizzes',
          docId: quizId,
          data: {
            ...summary,
          },
          serverTimestampFields: ['updatedAt'],
        },
        {
          type: 'patch',
          collectionId: 'review_quiz_banks',
          docId: quizId,
          data: {
            questions,
          },
          serverTimestampFields: ['updatedAt'],
        },
      ]);

      return jsonResponse({
        ok: true,
        quiz: {
          ...existing,
          id: quizId,
          ...summary,
          questions,
          updatedAt: new Date().toISOString(),
        },
      });
    } catch (err) {
      return jsonResponse(
        {
          ok: false,
          error: err instanceof Error ? err.message : 'Không thể cập nhật đề ôn tập.',
        },
        400
      );
    }
  }

  // DELETE /api/teacher/review-quizzes/:quizId
  if (method === 'DELETE' && segments.length === 1) {
    try {
      const quizId = sanitizeQuizId(segments[0]);
      await commitFirestoreWrites([
        { type: 'delete', collectionId: 'review_quizzes', docId: quizId },
        { type: 'delete', collectionId: 'review_quiz_banks', docId: quizId },
      ]);
      return jsonResponse({ ok: true });
    } catch (err) {
      return jsonResponse(
        {
          ok: false,
          error: err instanceof Error ? err.message : 'Không thể xóa đề ôn tập.',
        },
        400
      );
    }
  }

  // PATCH /api/teacher/review-quizzes/:quizId/publish
  if (method === 'PATCH' && segments.length === 2 && segments[1] === 'publish') {
    try {
      const quizId = sanitizeQuizId(segments[0]);
      const body = (await request.json().catch(() => null)) as { published?: unknown } | null;
      const published = Boolean(body?.published);
      await commitFirestoreWrites([
        {
          type: 'patch',
          collectionId: 'review_quizzes',
          docId: quizId,
          data: { published },
          serverTimestampFields: ['updatedAt'],
        },
      ]);
      return jsonResponse({ ok: true, published });
    } catch (err) {
      return jsonResponse(
        {
          ok: false,
          error:
            err instanceof Error ? err.message : 'Không thể cập nhật trạng thái công bố.',
        },
        400
      );
    }
  }

  // GET /api/teacher/review-quizzes/:quizId/export-excel
  if (method === 'GET' && segments.length === 2 && segments[1] === 'export-excel') {
    try {
      const quizId = sanitizeQuizId(segments[0]);
      const [quizDoc, bankDoc, rosterDocs, attemptDocs] = await Promise.all([
        getFirestoreDoc<Record<string, unknown>>('review_quizzes', quizId),
        getFirestoreDoc<Record<string, unknown>>('review_quiz_banks', quizId),
        listPublicCollection<Record<string, unknown>>('students'),
        listPublicCollection<Record<string, unknown>>('review_attempts', {
          field: 'quizId',
          value: quizId,
        }),
      ]);

      if (!quizDoc || !bankDoc) {
        return jsonResponse({ ok: false, error: 'Không tìm thấy đề ôn tập.' }, 404);
      }

      const roster: StudentRecord[] = rosterDocs
        .map((d) => ({
          id: d.id,
          name: String(d.name ?? ''),
          teamId: Math.min(4, Math.max(1, Number(d.teamId ?? 1))) as StudentRecord['teamId'],
          bonusStars: Number(d.bonusStars ?? 0),
        }))
        .filter((s) => s.name.length > 0);

      const attempts: ReviewQuizAttempt[] = attemptDocs.map((d) => ({
        id: d.id,
        quizId: String(d.quizId ?? quizId),
        quizTitle: String(d.quizTitle ?? quizDoc.title ?? ''),
        subjectId: String(d.subjectId ?? quizDoc.subjectId ?? 'toan') as ReviewQuizAttempt['subjectId'],
        studentName: String(d.studentName ?? ''),
        correctCount: Number(d.correctCount ?? 0),
        wrongCount: Number(d.wrongCount ?? 0),
        totalCount: Number(d.totalCount ?? 1),
        score: Number(d.score ?? 0),
        percentage: Number(d.percentage ?? 0),
        durationSeconds: Number(d.durationSeconds ?? 0),
        badge: String(d.badge ?? 'co-gang') as ReviewQuizAttempt['badge'],
        wrongQuestionIds: Array.isArray(d.wrongQuestionIds) ? d.wrongQuestionIds.map(String) : [],
        questionOutcomes: Array.isArray(d.questionOutcomes)
          ? (d.questionOutcomes as ReviewQuizAttempt['questionOutcomes'])
          : [],
        submittedAt: String(d.submittedAt ?? ''),
      }));

      const questions = Array.isArray(bankDoc.questions)
        ? (bankDoc.questions as ReviewQuizQuestion[])
        : [];

      const buffer = await buildQuizExportXlsxBuffer({
        quiz: quizDoc as unknown as ReviewQuizSummary,
        questions,
        roster,
        attempts,
      });

      const safeFileSlug =
        String(quizDoc.title ?? 'ket-qua')
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/đ/gi, 'd')
          .replace(/[^a-zA-Z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .toLowerCase()
          .slice(0, 48) || 'ket-qua';

      return new Response(new Uint8Array(buffer), {
        status: 200,
        headers: {
          'Content-Type':
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename="ket-qua-${safeFileSlug}.xlsx"`,
          'Cache-Control': 'no-store',
        },
      });
    } catch (err) {
      return jsonResponse(
        {
          ok: false,
          error:
            err instanceof Error ? err.message : 'Không thể xuất kết quả ra tệp Excel.',
        },
        500
      );
    }
  }

  return jsonResponse({ ok: false, error: 'Đường dẫn API không tồn tại.' }, 404);
}

export async function handleStudentQuizActionWeb(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const action = url.pathname.split('/').filter(Boolean).pop() ?? '';

  if (action === 'start') {
    try {
      const body = (await request.json().catch(() => ({}))) as {
        quizId?: unknown;
        studentName?: unknown;
        retryQuestionIds?: unknown;
      };
      const quizId = sanitizeQuizId(String(body.quizId ?? ''));
      const studentName = String(body.studentName ?? '').trim();
      const retryQuestionIds = Array.isArray(body.retryQuestionIds)
        ? body.retryQuestionIds.map((id) => String(id))
        : undefined;

      const [quizDoc, bankDoc] = await Promise.all([
        getFirestoreDoc<Record<string, unknown>>('review_quizzes', quizId),
        getFirestoreDoc<Record<string, unknown>>('review_quiz_banks', quizId),
      ]);

      if (!quizDoc || !bankDoc) {
        return jsonResponse({ ok: false, error: 'Không tìm thấy đề ôn tập này.' }, 404);
      }
      if (!quizDoc.published) {
        return jsonResponse(
          { ok: false, error: 'Đề ôn tập này chưa được cô giáo công bố.' },
          403
        );
      }

      const questions = Array.isArray(bankDoc.questions)
        ? (bankDoc.questions as ReviewQuizQuestion[])
        : [];
      if (questions.length === 0) {
        return jsonResponse({ ok: false, error: 'Đề ôn tập chưa có câu hỏi nào.' }, 400);
      }

      const session = buildQuizSession({
        quiz: {
          ...(quizDoc as unknown as ReviewQuizSummary),
          id: quizId,
        },
        questions,
        studentName,
        retryQuestionIds,
      });

      return jsonResponse({ ok: true, session }, 200);
    } catch (err) {
      return jsonResponse(
        {
          ok: false,
          error:
            err instanceof Error
              ? err.message
              : 'Không thể bắt đầu phiên làm bài ôn tập.',
        },
        400
      );
    }
  }

  if (action === 'check-answer') {
    try {
      const body = (await request.json().catch(() => ({}))) as {
        attemptToken?: unknown;
        questionId?: unknown;
        selectedIndex?: unknown;
      };
      const tokenPayload = verifyAttemptToken(String(body.attemptToken ?? ''));
      if (!tokenPayload) {
        return jsonResponse(
          { ok: false, error: 'Phiên làm bài đã hết hạn hoặc không hợp lệ.' },
          401
        );
      }

      const bankDoc = await getFirestoreDoc<Record<string, unknown>>(
        'review_quiz_banks',
        tokenPayload.quizId
      );
      if (!bankDoc || !Array.isArray(bankDoc.questions)) {
        return jsonResponse({ ok: false, error: 'Không tìm thấy ngân hàng câu hỏi.' }, 404);
      }

      const result = checkSingleAnswer({
        tokenPayload,
        questions: bankDoc.questions as ReviewQuizQuestion[],
        questionId: String(body.questionId ?? ''),
        selectedIndex: Number(body.selectedIndex),
      });

      return jsonResponse({ ok: true, ...result }, 200);
    } catch (err) {
      return jsonResponse(
        {
          ok: false,
          error: err instanceof Error ? err.message : 'Không thể kiểm tra đáp án.',
        },
        400
      );
    }
  }

  if (action === 'submit') {
    try {
      const body = (await request.json().catch(() => ({}))) as {
        attemptToken?: unknown;
        answers?: unknown;
      };
      const tokenPayload = verifyAttemptToken(String(body.attemptToken ?? ''));
      if (!tokenPayload) {
        return jsonResponse(
          {
            ok: false,
            error: 'Phiên làm bài không hợp lệ hoặc đã hết hạn. Con hãy làm lại nhé!',
          },
          401
        );
      }

      if (submittedAttemptIds.has(tokenPayload.attemptId)) {
        return jsonResponse(
          { ok: false, error: 'Lượt làm bài này đã được nộp và chấm điểm rồi.' },
          409
        );
      }

      const bankDoc = await getFirestoreDoc<Record<string, unknown>>(
        'review_quiz_banks',
        tokenPayload.quizId
      );
      if (!bankDoc || !Array.isArray(bankDoc.questions)) {
        return jsonResponse({ ok: false, error: 'Không tìm thấy ngân hàng câu hỏi.' }, 404);
      }

      const rawAnswers =
        body.answers && typeof body.answers === 'object'
          ? (body.answers as Record<string, unknown>)
          : {};
      const cleanAnswers: Record<string, number> = {};
      for (const [qId, val] of Object.entries(rawAnswers)) {
        const num = Number(val);
        if (Number.isInteger(num) && num >= 0 && num <= 3) {
          cleanAnswers[qId] = num;
        }
      }

      const graded = gradeQuizSubmission({
        tokenPayload,
        questions: bankDoc.questions as ReviewQuizQuestion[],
        answers: cleanAnswers,
      });

      if (!graded.isWrongReviewMode) {
        await commitFirestoreWrites([
          {
            type: 'set',
            collectionId: 'review_attempts',
            docId: graded.attemptId,
            data: {
              isPublic: true,
              quizId: graded.quizId,
              quizTitle: graded.quizTitle,
              subjectId: graded.subjectId,
              studentName: graded.studentName,
              correctCount: graded.correctCount,
              wrongCount: graded.wrongCount,
              totalCount: graded.totalCount,
              score: graded.score,
              percentage: graded.percentage,
              durationSeconds: graded.durationSeconds,
              badge: graded.badge,
              wrongQuestionIds: graded.wrongQuestionIds,
              questionOutcomes: graded.questionOutcomes,
              submittedAt: graded.submittedAt,
              serverSig: graded.serverSig,
            },
            serverTimestampFields: ['createdAt'],
          },
        ]);
      }

      markAttemptSubmitted(tokenPayload.attemptId);
      return jsonResponse({ ok: true, result: graded }, 200);
    } catch (err) {
      return jsonResponse(
        {
          ok: false,
          error:
            err instanceof Error
              ? err.message
              : 'Không thể chấm điểm và lưu kết quả bài làm.',
        },
        500
      );
    }
  }

  return jsonResponse({ ok: false, error: 'Đường dẫn API không tồn tại.' }, 404);
}

export async function handleQuizMediaGetWeb(request: Request): Promise<Response> {
  try {
    const url = new URL(request.url);
    const mediaId = decodeURIComponent(url.pathname.split('/').filter(Boolean).pop() ?? '');
    if (!QUIZ_MEDIA_ID_REGEX.test(mediaId)) {
      return new Response('Mã hình ảnh không hợp lệ.', { status: 400 });
    }
    const entry = await loadQuizMediaImage(mediaId);
    if (!entry) {
      return new Response('Không tìm thấy hình ảnh câu hỏi.', { status: 404 });
    }
    return new Response(new Uint8Array(entry.buffer), {
      status: 200,
      headers: {
        'Content-Type': entry.mimeType,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'public, max-age=31536000, immutable',
      },
    });
  } catch {
    return new Response('Không tìm thấy hình ảnh câu hỏi.', { status: 404 });
  }
}
