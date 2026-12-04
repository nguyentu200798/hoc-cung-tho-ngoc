import express from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  deployUploadedZipGame,
  sanitizeGameId,
} from './src/server/zipGameDeployer.ts';
import {
  extractWordDocumentPreview,
  resolveMimeTypeForServedFile,
  sanitizeAttachmentId,
  storeUploadedLessonAttachment,
} from './src/server/lessonAttachmentStore.ts';
import {
  buildTeacherSessionCookieHeader,
  claimFirstRunTeacherPassword,
  createTeacherAuthSession,
  getTeacherAuthStatus,
  MIN_TEACHER_PASSWORD_LENGTH,
  parseCookieValue,
  revokeTeacherAuthSession,
  TEACHER_SESSION_COOKIE_NAME,
  verifySubmittedTeacherPassword,
  verifyTeacherAuthSession,
} from './src/server/teacherAuth.ts';
import {
  loadQuizMediaImage,
  QUIZ_MEDIA_ID_REGEX,
  saveQuizMediaImage,
} from './src/server/quizMediaStore.ts';
import {
  commitFirestoreWrites,
  getFirestoreDoc,
  listPublicCollection,
} from './src/server/firestoreRest.ts';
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
} from './src/server/reviewQuizService.ts';
import type {
  ReviewQuizAttempt,
  ReviewQuizQuestion,
  ReviewQuizSummary,
  StudentRecord,
} from './src/types/classroom.ts';

const PORT = 3000;
const ROOT_DIR = process.cwd();
const GAMES_RUNTIME_DIR = path.join(ROOT_DIR, 'uploaded_games');
const LESSON_FILES_DIR = path.join(ROOT_DIR, 'uploaded_lessons');

function isHttpsRequest(req: express.Request): boolean {
  const forwardedProto = String(req.headers['x-forwarded-proto'] ?? '');
  return req.secure || forwardedProto.split(',')[0]?.trim().toLowerCase() === 'https';
}

function isTrustedOrigin(req: express.Request): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  if (!host) return true;
  try {
    const parsed = new URL(origin);
    const allowedHosts = String(host)
      .split(',')
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean);
    return allowedHosts.includes(parsed.host.toLowerCase());
  } catch {
    return false;
  }
}

async function requireTeacherSession(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'HEAD' && !isTrustedOrigin(req)) {
    res.status(403).json({
      ok: false,
      error: 'Nguồn yêu cầu không hợp lệ.',
    });
    return;
  }
  const token = parseCookieValue(req.headers.cookie, TEACHER_SESSION_COOKIE_NAME);
  const authenticated = await verifyTeacherAuthSession(token);
  if (!authenticated) {
    res.status(401).json({
      ok: false,
      error: 'Vui lòng đăng nhập chế độ Giáo viên để thực hiện thao tác này.',
    });
    return;
  }
  next();
}

async function startServer() {
  await fs.mkdir(GAMES_RUNTIME_DIR, { recursive: true });
  await fs.mkdir(LESSON_FILES_DIR, { recursive: true });

  const submittedAttemptIds = new Set<string>();
  const markAttemptSubmitted = (attemptId: string) => {
    if (submittedAttemptIds.size > 5000) {
      submittedAttemptIds.clear();
    }
    submittedAttemptIds.add(attemptId);
  };

  const app = express();
  app.set('trust proxy', 1);

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/teacher/session', async (req, res) => {
    let authenticated = false;
    let needsSetup = false;
    try {
      const status = await getTeacherAuthStatus();
      needsSetup = !status.configured;
      if (!needsSetup) {
        const token = parseCookieValue(req.headers.cookie, TEACHER_SESSION_COOKIE_NAME);
        authenticated = await verifyTeacherAuthSession(token);
      }
    } catch (err) {
      console.error('Teacher session check error:', err);
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, authenticated, needsSetup });
  });

  app.post('/api/teacher/setup', express.json({ limit: '16kb' }), async (req, res) => {
    if (!isTrustedOrigin(req)) {
      res.status(403).json({
        ok: false,
        authenticated: false,
        error: 'Nguồn yêu cầu không hợp lệ.',
      });
      return;
    }

    const password =
      req.body && typeof req.body === 'object' && 'password' in req.body
        ? String((req.body as { password?: unknown }).password ?? '')
        : '';

    if (!password.trim()) {
      res.status(400).json({
        ok: false,
        authenticated: false,
        needsSetup: true,
        error: 'Vui lòng nhập mật khẩu giáo viên.',
      });
      return;
    }

    try {
      const result = await claimFirstRunTeacherPassword(password);
      if (!result.ok) {
        if (result.reason === 'invalid') {
          res.status(400).json({
            ok: false,
            authenticated: false,
            needsSetup: true,
            error: `Mật khẩu giáo viên cần có ít nhất ${MIN_TEACHER_PASSWORD_LENGTH} ký tự.`,
          });
          return;
        }
        res.status(409).json({
          ok: false,
          authenticated: false,
          needsSetup: false,
          error:
            'Mật khẩu giáo viên đã được thiết lập trước đó. Vui lòng nhập mật khẩu để đăng nhập.',
        });
        return;
      }

      const token = await createTeacherAuthSession();
      res.setHeader(
        'Set-Cookie',
        buildTeacherSessionCookieHeader(token, isHttpsRequest(req), false)
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, authenticated: true, needsSetup: false });
    } catch (err) {
      res.status(500).json({
        ok: false,
        authenticated: false,
        error:
          err instanceof Error
            ? err.message
            : 'Không thể thiết lập mật khẩu giáo viên. Vui lòng thử lại.',
      });
    }
  });

  app.post('/api/teacher/login', express.json({ limit: '16kb' }), async (req, res) => {
    if (!isTrustedOrigin(req)) {
      res.status(403).json({
        ok: false,
        authenticated: false,
        error: 'Nguồn yêu cầu không hợp lệ.',
      });
      return;
    }

    const password =
      req.body && typeof req.body === 'object' && 'password' in req.body
        ? String((req.body as { password?: unknown }).password ?? '')
        : '';

    if (!password.trim()) {
      res.status(400).json({
        ok: false,
        authenticated: false,
        error: 'Vui lòng nhập mật khẩu giáo viên.',
      });
      return;
    }

    try {
      const check = await verifySubmittedTeacherPassword(password);
      if (check.needsSetup) {
        res.status(409).json({
          ok: false,
          authenticated: false,
          needsSetup: true,
          error: 'Chưa thiết lập mật khẩu giáo viên. Cô hãy tạo mật khẩu mới ngay bên dưới nhé!',
        });
        return;
      }

      if (!check.valid) {
        res.status(401).json({
          ok: false,
          authenticated: false,
          needsSetup: false,
          error: 'Mật khẩu chưa đúng. Vui lòng kiểm tra lại và thử lại.',
        });
        return;
      }

      const token = await createTeacherAuthSession();
      res.setHeader(
        'Set-Cookie',
        buildTeacherSessionCookieHeader(token, isHttpsRequest(req), false)
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, authenticated: true, needsSetup: false });
    } catch (err) {
      res.status(500).json({
        ok: false,
        authenticated: false,
        error:
          err instanceof Error
            ? err.message
            : 'Không thể kiểm tra mật khẩu giáo viên. Vui lòng thử lại.',
      });
    }
  });

  app.post('/api/teacher/logout', async (req, res) => {
    if (!isTrustedOrigin(req)) {
      res.status(403).json({
        ok: false,
        authenticated: false,
        error: 'Nguồn yêu cầu không hợp lệ.',
      });
      return;
    }
    const token = parseCookieValue(req.headers.cookie, TEACHER_SESSION_COOKIE_NAME);
    await revokeTeacherAuthSession(token);
    res.setHeader(
      'Set-Cookie',
      buildTeacherSessionCookieHeader('', isHttpsRequest(req), true)
    );
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, authenticated: false });
  });

  // =========================================================================
  // Online Review Quiz APIs (Teacher Admin - Protected by HttpOnly Session)
  // =========================================================================

  app.get(
    '/api/teacher/review-quizzes/sample-template',
    requireTeacherSession,
    async (_req, res) => {
      try {
        const buffer = await buildSampleTemplateXlsxBuffer();
        res.setHeader(
          'Content-Type',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        );
        res.setHeader(
          'Content-Disposition',
          'attachment; filename="mau-nhap-cau-hoi-tho-may.xlsx"'
        );
        res.setHeader('Cache-Control', 'no-store');
        res.send(buffer);
      } catch (err) {
        res.status(500).json({
          ok: false,
          error:
            err instanceof Error
              ? err.message
              : 'Không thể tạo tệp Excel mẫu.',
        });
      }
    }
  );

  app.post(
    '/api/teacher/review-quizzes/parse-file',
    requireTeacherSession,
    express.raw({
      type: () => true,
      limit: '15mb',
    }),
    async (req, res) => {
      try {
        const fileName = String(req.query.fileName ?? 'cau-hoi.docx');
        const defaultTopic = String(req.query.defaultTopic ?? '').trim();
        const rawLevel = Number(req.query.defaultLevel ?? 1);
        const defaultLevel = rawLevel === 2 ? 2 : rawLevel === 3 ? 3 : 1;
        const bodyBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);

        const parsed = await parseUploadedQuizFile({
          buffer: bodyBuf,
          fileName,
          defaults: {
            defaultTopic: defaultTopic || undefined,
            defaultLevel,
          },
          onSaveEmbeddedImage: saveQuizMediaImage,
        });

        res.setHeader('Cache-Control', 'no-store');
        res.json({ ok: true, ...parsed });
      } catch (err) {
        res.status(422).json({
          ok: false,
          error:
            err instanceof Error
              ? err.message
              : 'Không thể phân tích tệp câu hỏi tải lên.',
        });
      }
    }
  );

  app.post(
    '/api/teacher/review-quizzes/upload-image',
    requireTeacherSession,
    express.json({ limit: '1.2mb' }),
    async (req, res) => {
      try {
        const rawDataUrl =
          req.body && typeof req.body === 'object' && 'dataUrl' in req.body
            ? String((req.body as { dataUrl?: unknown }).dataUrl ?? '')
            : '';
        const url = await saveQuizMediaImage({ dataUrl: rawDataUrl });
        res.setHeader('Cache-Control', 'no-store');
        res.json({ ok: true, url });
      } catch (err) {
        res.status(422).json({
          ok: false,
          error:
            err instanceof Error
              ? err.message
              : 'Không thể tải hình ảnh đáp án lên máy chủ.',
        });
      }
    }
  );

  app.get('/api/quiz-media/:mediaId', async (req, res) => {
    try {
      const mediaId = String(req.params.mediaId ?? '');
      if (!QUIZ_MEDIA_ID_REGEX.test(mediaId)) {
        res.status(400).send('Mã hình ảnh không hợp lệ.');
        return;
      }

      const entry = await loadQuizMediaImage(mediaId);
      if (!entry) {
        res.status(404).send('Không tìm thấy hình ảnh câu hỏi.');
        return;
      }

      res.setHeader('Content-Type', entry.mimeType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.send(entry.buffer);
    } catch {
      res.status(404).send('Không tìm thấy hình ảnh câu hỏi.');
    }
  });

  app.get(
    '/api/teacher/review-quizzes/:quizId',
    requireTeacherSession,
    async (req, res) => {
      try {
        const quizId = sanitizeQuizId(req.params.quizId);
        const [quizDoc, bankDoc] = await Promise.all([
          getFirestoreDoc<Record<string, unknown>>('review_quizzes', quizId),
          getFirestoreDoc<Record<string, unknown>>('review_quiz_banks', quizId),
        ]);
        if (!quizDoc || !bankDoc) {
          res.status(404).json({ ok: false, error: 'Không tìm thấy đề ôn tập.' });
          return;
        }
        const questions = Array.isArray(bankDoc.questions)
          ? (bankDoc.questions as ReviewQuizQuestion[])
          : [];
        res.setHeader('Cache-Control', 'no-store');
        res.json({
          ok: true,
          quiz: {
            ...quizDoc,
            id: quizId,
            questions,
          },
        });
      } catch (err) {
        res.status(500).json({
          ok: false,
          error:
            err instanceof Error
              ? err.message
              : 'Không thể tải chi tiết đề ôn tập.',
        });
      }
    }
  );

  app.post(
    '/api/teacher/review-quizzes',
    requireTeacherSession,
    express.json({ limit: '2mb' }),
    async (req, res) => {
      try {
        const validated = validateQuizInput(req.body);
        const quizId = generateQuizId();

        await commitFirestoreWrites([
          {
            type: 'set',
            collectionId: 'review_quizzes',
            docId: quizId,
            data: {
              isPublic: true,
              ...validated.summary,
            },
            serverTimestampFields: ['createdAt', 'updatedAt'],
          },
          {
            type: 'set',
            collectionId: 'review_quiz_banks',
            docId: quizId,
            data: {
              quizId,
              questions: validated.questions,
            },
            serverTimestampFields: ['updatedAt'],
          },
        ]);

        res.setHeader('Cache-Control', 'no-store');
        res.status(201).json({
          ok: true,
          quizId,
          quiz: {
            id: quizId,
            ...validated.summary,
            questions: validated.questions,
          },
        });
      } catch (err) {
        res.status(400).json({
          ok: false,
          error:
            err instanceof Error
              ? err.message
              : 'Không thể tạo đề ôn tập mới.',
        });
      }
    }
  );

  app.put(
    '/api/teacher/review-quizzes/:quizId',
    requireTeacherSession,
    express.json({ limit: '2mb' }),
    async (req, res) => {
      try {
        const quizId = sanitizeQuizId(req.params.quizId);
        const existing = await getFirestoreDoc<Record<string, unknown>>(
          'review_quizzes',
          quizId
        );
        if (!existing) {
          res.status(404).json({ ok: false, error: 'Không tìm thấy đề ôn tập để cập nhật.' });
          return;
        }
        const validated = validateQuizInput(req.body);

        await commitFirestoreWrites([
          {
            type: 'patch',
            collectionId: 'review_quizzes',
            docId: quizId,
            data: {
              ...validated.summary,
            },
            serverTimestampFields: ['updatedAt'],
          },
          {
            type: 'patch',
            collectionId: 'review_quiz_banks',
            docId: quizId,
            data: {
              questions: validated.questions,
            },
            serverTimestampFields: ['updatedAt'],
          },
        ]);

        res.setHeader('Cache-Control', 'no-store');
        res.json({
          ok: true,
          quizId,
          quiz: {
            id: quizId,
            ...validated.summary,
            questions: validated.questions,
          },
        });
      } catch (err) {
        res.status(400).json({
          ok: false,
          error:
            err instanceof Error
              ? err.message
              : 'Không thể cập nhật đề ôn tập.',
        });
      }
    }
  );

  app.patch(
    '/api/teacher/review-quizzes/:quizId/publish',
    requireTeacherSession,
    express.json({ limit: '16kb' }),
    async (req, res) => {
      try {
        const quizId = sanitizeQuizId(req.params.quizId);
        const published = Boolean(
          req.body && typeof req.body === 'object'
            ? (req.body as { published?: unknown }).published
            : false
        );

        await commitFirestoreWrites([
          {
            type: 'patch',
            collectionId: 'review_quizzes',
            docId: quizId,
            data: { published },
            serverTimestampFields: ['updatedAt'],
          },
        ]);

        res.setHeader('Cache-Control', 'no-store');
        res.json({ ok: true, quizId, published });
      } catch (err) {
        res.status(400).json({
          ok: false,
          error:
            err instanceof Error
              ? err.message
              : 'Không thể thay đổi trạng thái công bố của đề ôn tập.',
        });
      }
    }
  );

  app.delete(
    '/api/teacher/review-quizzes/:quizId',
    requireTeacherSession,
    async (req, res) => {
      try {
        const quizId = sanitizeQuizId(req.params.quizId);
        await commitFirestoreWrites([
          { type: 'delete', collectionId: 'review_quizzes', docId: quizId },
          { type: 'delete', collectionId: 'review_quiz_banks', docId: quizId },
        ]);
        res.setHeader('Cache-Control', 'no-store');
        res.json({ ok: true, quizId });
      } catch (err) {
        res.status(500).json({
          ok: false,
          error:
            err instanceof Error ? err.message : 'Không thể xóa đề ôn tập.',
        });
      }
    }
  );

  app.get(
    '/api/teacher/review-quizzes/:quizId/export-excel',
    requireTeacherSession,
    async (req, res) => {
      try {
        const quizId = sanitizeQuizId(req.params.quizId);
        const [quizDoc, bankDoc, studentDocs, attemptDocs] = await Promise.all([
          getFirestoreDoc<Record<string, unknown>>('review_quizzes', quizId),
          getFirestoreDoc<Record<string, unknown>>('review_quiz_banks', quizId),
          listPublicCollection<Record<string, unknown>>('students'),
          listPublicCollection<Record<string, unknown>>('review_attempts', {
            field: 'quizId',
            value: quizId,
          }),
        ]);

        if (!quizDoc || !bankDoc) {
          res.status(404).json({ ok: false, error: 'Không tìm thấy đề ôn tập.' });
          return;
        }

        const quiz = quizDoc as unknown as ReviewQuizSummary;
        const questions = Array.isArray(bankDoc.questions)
          ? (bankDoc.questions as ReviewQuizQuestion[])
          : [];
        const roster: StudentRecord[] = studentDocs.map((s) => ({
          id: s.id,
          name: String(s.name ?? ''),
          bonusStars: Number(s.bonusStars ?? 0),
        }));
        const attempts: ReviewQuizAttempt[] = attemptDocs.map((a) => ({
          id: a.id,
          quizId: String(a.quizId ?? quizId),
          quizTitle: String(a.quizTitle ?? quiz.title),
          subjectId: (a.subjectId as ReviewQuizAttempt['subjectId']) ?? quiz.subjectId,
          studentName: String(a.studentName ?? ''),
          correctCount: Number(a.correctCount ?? 0),
          wrongCount: Number(a.wrongCount ?? 0),
          totalCount: Number(a.totalCount ?? 1),
          score: Number(a.score ?? 0),
          percentage: Number(a.percentage ?? 0),
          durationSeconds: Number(a.durationSeconds ?? 0),
          badge: (a.badge as ReviewQuizAttempt['badge']) ?? 'co-gang',
          wrongQuestionIds: Array.isArray(a.wrongQuestionIds)
            ? a.wrongQuestionIds.map(String)
            : [],
          questionOutcomes: Array.isArray(a.questionOutcomes)
            ? (a.questionOutcomes as ReviewQuizAttempt['questionOutcomes'])
            : [],
          submittedAt: String(a.submittedAt ?? ''),
        }));

        const xlsxBuffer = await buildQuizExportXlsxBuffer({
          quiz,
          questions,
          roster,
          attempts,
        });

        const safeSlug = quiz.title
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/đ/gi, 'd')
          .replace(/[^a-zA-Z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .toLowerCase()
          .slice(0, 48) || 'ket-qua-on-tap';

        res.setHeader(
          'Content-Type',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        );
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="ket-qua-${safeSlug}.xlsx"`
        );
        res.setHeader('Cache-Control', 'no-store');
        res.send(xlsxBuffer);
      } catch (err) {
        res.status(500).json({
          ok: false,
          error:
            err instanceof Error
              ? err.message
              : 'Không thể xuất báo cáo Excel.',
        });
      }
    }
  );

  // =========================================================================
  // Online Review Quiz APIs (Student Runtime - Server-Side Grading)
  // =========================================================================

  app.post(
    '/api/review-quizzes/start',
    express.json({ limit: '64kb' }),
    async (req, res) => {
      try {
        const body = (req.body ?? {}) as {
          quizId?: unknown;
          studentName?: unknown;
          retryQuestionIds?: unknown;
        };
        const quizId = sanitizeQuizId(String(body.quizId ?? ''));
        const studentName = String(body.studentName ?? '').trim();
        const retryQuestionIds = Array.isArray(body.retryQuestionIds)
          ? body.retryQuestionIds.map(String).slice(0, 200)
          : undefined;

        const [quizDoc, bankDoc] = await Promise.all([
          getFirestoreDoc<Record<string, unknown>>('review_quizzes', quizId),
          getFirestoreDoc<Record<string, unknown>>('review_quiz_banks', quizId),
        ]);

        if (!quizDoc || !bankDoc) {
          res.status(404).json({ ok: false, error: 'Không tìm thấy đề ôn tập này.' });
          return;
        }
        if (!quizDoc.published) {
          res.status(403).json({
            ok: false,
            error: 'Đề ôn tập này đang ở chế độ nháp, chưa công bố.',
          });
          return;
        }

        const quiz = quizDoc as unknown as ReviewQuizSummary;
        const questions = Array.isArray(bankDoc.questions)
          ? (bankDoc.questions as ReviewQuizQuestion[])
          : [];

        const session = buildQuizSession({
          quiz,
          questions,
          studentName,
          retryQuestionIds,
        });

        res.setHeader('Cache-Control', 'no-store');
        res.json({ ok: true, session });
      } catch (err) {
        res.status(400).json({
          ok: false,
          error:
            err instanceof Error
              ? err.message
              : 'Không thể bắt đầu phiên làm bài ôn tập.',
        });
      }
    }
  );

  app.post(
    '/api/review-quizzes/check-answer',
    express.json({ limit: '32kb' }),
    async (req, res) => {
      try {
        const body = (req.body ?? {}) as {
          attemptToken?: unknown;
          questionId?: unknown;
          selectedIndex?: unknown;
        };
        const tokenPayload = verifyAttemptToken(String(body.attemptToken ?? ''));
        if (!tokenPayload) {
          res.status(401).json({
            ok: false,
            error: 'Phiên làm bài đã hết hạn hoặc không hợp lệ.',
          });
          return;
        }

        const bankDoc = await getFirestoreDoc<Record<string, unknown>>(
          'review_quiz_banks',
          tokenPayload.quizId
        );
        if (!bankDoc || !Array.isArray(bankDoc.questions)) {
          res.status(404).json({ ok: false, error: 'Không tìm thấy ngân hàng câu hỏi.' });
          return;
        }

        const result = checkSingleAnswer({
          tokenPayload,
          questions: bankDoc.questions as ReviewQuizQuestion[],
          questionId: String(body.questionId ?? ''),
          selectedIndex: Number(body.selectedIndex),
        });

        res.setHeader('Cache-Control', 'no-store');
        res.json({ ok: true, ...result });
      } catch (err) {
        res.status(400).json({
          ok: false,
          error:
            err instanceof Error ? err.message : 'Không thể kiểm tra đáp án.',
        });
      }
    }
  );

  app.post(
    '/api/review-quizzes/submit',
    express.json({ limit: '128kb' }),
    async (req, res) => {
      try {
        const body = (req.body ?? {}) as {
          attemptToken?: unknown;
          answers?: unknown;
        };
        const tokenPayload = verifyAttemptToken(String(body.attemptToken ?? ''));
        if (!tokenPayload) {
          res.status(401).json({
            ok: false,
            error: 'Phiên làm bài không hợp lệ hoặc đã hết hạn. Con hãy làm lại nhé!',
          });
          return;
        }

        if (submittedAttemptIds.has(tokenPayload.attemptId)) {
          res.status(409).json({
            ok: false,
            error: 'Lượt làm bài này đã được nộp và chấm điểm rồi.',
          });
          return;
        }

        const bankDoc = await getFirestoreDoc<Record<string, unknown>>(
          'review_quiz_banks',
          tokenPayload.quizId
        );
        if (!bankDoc || !Array.isArray(bankDoc.questions)) {
          res.status(404).json({ ok: false, error: 'Không tìm thấy ngân hàng câu hỏi.' });
          return;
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

        // Save immutable history record to Firestore unless this was a targeted wrong-question review session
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

        res.setHeader('Cache-Control', 'no-store');
        res.json({ ok: true, result: graded });
      } catch (err) {
        res.status(500).json({
          ok: false,
          error:
            err instanceof Error
              ? err.message
              : 'Không thể chấm điểm và lưu kết quả bài làm.',
        });
      }
    }
  );

  // Upload lesson attachment (image, pdf, docx, doc)
  app.post(
    '/api/lessons/upload-attachment',
    express.raw({
      type: () => true,
      limit: '25mb',
    }),
    async (req, res) => {
      try {
        const fileName = String(req.query.fileName ?? 'tai-lieu');
        const mimeType = String(req.query.mimeType ?? req.headers['content-type'] ?? '');
        const bodyBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);

        const attachment = await storeUploadedLessonAttachment({
          buffer: bodyBuf,
          fileName,
          mimeType,
          storageRootDir: LESSON_FILES_DIR,
        });

        res.json({ ok: true, attachment });
      } catch (err) {
        res.status(422).json({
          ok: false,
          error:
            err instanceof Error
              ? err.message
              : 'Không thể tải tệp đính kèm lên máy chủ.',
        });
      }
    }
  );

  // Serve lesson attachments safely (inline preview or download)
  app.get('/lesson-files/:attachmentId/:fileName', async (req, res) => {
    try {
      const safeId = sanitizeAttachmentId(req.params.attachmentId);
      const safeName = path.basename(req.params.fileName);
      const targetDir = path.resolve(LESSON_FILES_DIR, safeId);
      const targetFile = path.resolve(targetDir, safeName);

      if (!targetFile.startsWith(targetDir + path.sep)) {
        res.status(400).send('Đường dẫn tệp không hợp lệ.');
        return;
      }

      await fs.access(targetFile);
      res.setHeader('Content-Type', resolveMimeTypeForServedFile(safeName));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');

      if (req.query.download === '1') {
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="${safeName.replace(/"/g, '')}"`
        );
      } else {
        res.setHeader(
          'Content-Disposition',
          `inline; filename="${safeName.replace(/"/g, '')}"`
        );
      }

      res.sendFile(targetFile);
    } catch {
      res.status(404).send('Không tìm thấy tệp tài liệu bài học.');
    }
  });

  // Extract inline HTML/text preview for Word (.docx, .doc) lesson attachments
  app.get('/api/lessons/doc-preview/:attachmentId/:fileName', async (req, res) => {
    try {
      const safeId = sanitizeAttachmentId(req.params.attachmentId);
      const safeName = path.basename(req.params.fileName);
      const targetDir = path.resolve(LESSON_FILES_DIR, safeId);
      const targetFile = path.resolve(targetDir, safeName);

      if (!targetFile.startsWith(targetDir + path.sep)) {
        res.status(400).json({ ok: false, error: 'Đường dẫn tệp không hợp lệ.' });
        return;
      }

      await fs.access(targetFile);
      const preview = await extractWordDocumentPreview(targetFile);
      res.json({ ok: true, ...preview });
    } catch (err) {
      res.status(422).json({
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'Không thể đọc nội dung tài liệu để xem trực tiếp.',
      });
    }
  });

  // Upload, extract, inspect, build (if Vite/React source), and deploy ZIP game
  app.post(
    '/api/games/upload-zip',
    express.raw({
      type: ['application/zip', 'application/octet-stream'],
      limit: '60mb',
    }),
    async (req, res) => {
      try {
        const rawGameId = String(req.query.gameId ?? `cloud-game-${Date.now()}`);
        const fileName = String(req.query.fileName ?? 'game.zip');

        let safeId: string;
        try {
          safeId = sanitizeGameId(rawGameId);
        } catch (err) {
          res.status(400).json({
            ok: false,
            error: err instanceof Error ? err.message : 'Mã trò chơi không hợp lệ.',
          });
          return;
        }

        const bodyBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        if (bodyBuf.byteLength === 0) {
          res.status(400).json({
            ok: false,
            error: 'Không nhận được dữ liệu tệp ZIP tải lên.',
          });
          return;
        }

        const deployed = await deployUploadedZipGame({
          zipBuffer: bodyBuf,
          gameId: safeId,
          fileName,
          runtimeRootDir: GAMES_RUNTIME_DIR,
        });

        res.json({
          ok: true,
          ...deployed,
        });
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Không thể giải nén hoặc khởi chạy file ZIP vừa tải lên.';
        res.status(422).json({
          ok: false,
          error: msg,
        });
      }
    }
  );

  // Serve extracted & built static game directories at /games-runtime/:gameId/...
  app.use('/games-runtime/:gameId', async (req, res, next) => {
    try {
      const safeId = sanitizeGameId(req.params.gameId);
      const gameDir = path.join(GAMES_RUNTIME_DIR, safeId);
      await fs.access(gameDir);

      // Disable stale caching so updated game builds reflect immediately
      res.setHeader('Cache-Control', 'no-store');
      return express.static(gameDir, { index: ['index.html', 'index.htm'] })(
        req,
        res,
        next
      );
    } catch {
      res.status(404).send('Trò chơi chưa được triển khai trên máy chủ.');
    }
  });

  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Tho May Learning World server running at http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
