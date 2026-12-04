import crypto from 'node:crypto';
import mammoth from 'mammoth';
import WordExtractor from 'word-extractor';
import type {
  QuizDifficultyLevel,
  ReviewBadgeId,
  ReviewQuestionOutcome,
  ReviewQuizAttempt,
  ReviewQuizFull,
  ReviewQuizMode,
  ReviewQuizQuestion,
  ReviewQuizSummary,
  SanitizedQuizQuestion,
  StudentRecord,
  SubjectId,
} from '../types/classroom.js';
import {
  parseBulkQuizText,
  parseCsvToRows,
  parseQuizRowsFromTable,
  sanitizeQuizImageUrl,
  type BulkParseDefaults,
  type BulkParseResult,
} from '../utils/quizImportParser.js';
import {
  BADGE_META,
  buildMostMissedQuestionStats,
  buildTeacherStudentProgress,
  calculateReviewScore,
  formatDurationVietnamese,
} from '../utils/reviewQuizEngine.js';
import { resolveSessionSecret } from './teacherAuth.js';
import { buildXlsxBuffer, parseXlsxFirstSheetRows } from './xlsxCodec.js';

const VALID_SUBJECT_IDS = new Set<SubjectId>([
  'toan',
  'tieng-viet',
  'tieng-anh',
  'cong-nghe',
  'tin-hoc',
  'tnxh',
  'dao-duc',
  'mi-thuat',
  'am-nhac',
  'the-duc',
  'hdtn',
]);

export const ATTEMPT_TOKEN_TTL_MS = 4 * 60 * 60 * 1000;

export interface AttemptTokenQuestionRef {
  id: string;
  /** optionOrder[shuffledIdx] = originalIdx in ReviewQuizQuestion.options */
  optionOrder: number[];
}

export interface AttemptTokenPayload {
  attemptId: string;
  quizId: string;
  quizTitle: string;
  subjectId: SubjectId;
  studentName: string;
  startedAt: number;
  exp: number;
  isWrongReviewMode: boolean;
  items: AttemptTokenQuestionRef[];
}

export interface StartQuizSessionResponse {
  attemptId: string;
  attemptToken: string;
  quizId: string;
  quizTitle: string;
  subjectId: SubjectId;
  studentName: string;
  isWrongReviewMode: boolean;
  startedAt: number;
  questions: SanitizedQuizQuestion[];
}

export interface GradedQuizSubmission {
  attemptId: string;
  quizId: string;
  quizTitle: string;
  subjectId: SubjectId;
  studentName: string;
  isWrongReviewMode: boolean;
  correctCount: number;
  wrongCount: number;
  totalCount: number;
  score: number;
  percentage: number;
  durationSeconds: number;
  badge: ReviewBadgeId;
  wrongQuestionIds: string[];
  questionOutcomes: ReviewQuestionOutcome[];
  submittedAt: string;
  serverSig: string;
}

export function sanitizeQuizId(raw: string): string {
  const clean = raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  if (!clean) {
    throw new Error('Mã đề ôn tập không hợp lệ.');
  }
  return clean;
}

export function generateQuizId(): string {
  const rand = crypto.randomBytes(4).toString('hex');
  return `rquiz-${Date.now()}-${rand}`;
}

export function generateAttemptId(): string {
  const rand = crypto.randomBytes(5).toString('hex');
  return `ratt-${Date.now()}-${rand}`;
}

function hmacSign(data: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(data, 'utf8').digest('base64url');
}

export function signAttemptToken(
  payload: AttemptTokenPayload,
  secret = resolveSessionSecret()
): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = hmacSign(`quiz-attempt:${encoded}`, secret);
  return `${encoded}.${sig}`;
}

export function verifyAttemptToken(
  token: string | undefined | null,
  nowMs = Date.now(),
  secret = resolveSessionSecret()
): AttemptTokenPayload | null {
  if (!token || typeof token !== 'string') return null;
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;

  const encoded = token.slice(0, dotIdx);
  const providedSig = token.slice(dotIdx + 1);
  if (!encoded || !providedSig) return null;

  const expectedSig = hmacSign(`quiz-attempt:${encoded}`, secret);
  const providedBuf = Buffer.from(providedSig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (providedBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) return null;

  try {
    const decoded = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as Partial<AttemptTokenPayload>;
    if (
      !decoded.attemptId ||
      !decoded.quizId ||
      !decoded.studentName ||
      !decoded.subjectId ||
      !Array.isArray(decoded.items) ||
      typeof decoded.startedAt !== 'number' ||
      typeof decoded.exp !== 'number'
    ) {
      return null;
    }
    if (decoded.exp <= nowMs) return null;
    return decoded as AttemptTokenPayload;
  } catch {
    return null;
  }
}

export function signAttemptRecord(
  record: {
    attemptId: string;
    quizId: string;
    studentName: string;
    correctCount: number;
    totalCount: number;
    score: number;
    durationSeconds: number;
    submittedAt: string;
  },
  secret = resolveSessionSecret()
): string {
  const canonical = [
    record.attemptId,
    record.quizId,
    record.studentName,
    record.correctCount,
    record.totalCount,
    record.score,
    record.durationSeconds,
    record.submittedAt,
  ].join('|');
  return crypto
    .createHmac('sha256', secret)
    .update(`attempt-record:${canonical}`, 'utf8')
    .digest('hex');
}

function clampString(value: unknown, maxLen: number, fallback = ''): string {
  const str = String(value ?? fallback).trim();
  return str.slice(0, maxLen);
}

export interface ValidatedQuizPayload {
  summary: Omit<ReviewQuizSummary, 'id' | 'createdAt' | 'updatedAt'>;
  questions: ReviewQuizQuestion[];
}

export function validateQuizInput(body: unknown): ValidatedQuizPayload {
  if (!body || typeof body !== 'object') {
    throw new Error('Dữ liệu đề ôn tập không hợp lệ.');
  }
  const data = body as Record<string, unknown>;
  const subjectId = String(data.subjectId ?? '') as SubjectId;
  if (!VALID_SUBJECT_IDS.has(subjectId)) {
    throw new Error('Môn học không hợp lệ.');
  }

  const title = clampString(data.title, 160);
  if (!title) {
    throw new Error('Vui lòng nhập tên đề ôn tập.');
  }

  const topic = clampString(data.topic, 120, 'Ôn tập tổng hợp');
  const description = clampString(data.description, 400, '');
  const mode: ReviewQuizMode = data.mode === 'random' ? 'random' : 'fixed';
  const shuffleQuestions = Boolean(data.shuffleQuestions);
  const shuffleOptions = Boolean(data.shuffleOptions);
  const published = Boolean(data.published);

  if (!Array.isArray(data.questions) || data.questions.length === 0) {
    throw new Error('Đề ôn tập cần có ít nhất 1 câu hỏi.');
  }
  if (data.questions.length > 200) {
    throw new Error('Mỗi đề ôn tập tối đa 200 câu hỏi.');
  }

  const seenIds = new Set<string>();
  const questions: ReviewQuizQuestion[] = data.questions.map((rawQ, idx) => {
    if (!rawQ || typeof rawQ !== 'object') {
      throw new Error(`Câu hỏi số ${idx + 1} không hợp lệ.`);
    }
    const q = rawQ as Record<string, unknown>;
    const promptImage = sanitizeQuizImageUrl(q.promptImage);
    let prompt = clampString(q.prompt, 400);
    if (!prompt && promptImage) {
      prompt = 'Quan sát hình ảnh và chọn đáp án đúng:';
    }
    if (!prompt) {
      throw new Error(`Câu hỏi số ${idx + 1} đang để trống nội dung.`);
    }

    const rawOptions = Array.isArray(q.options) ? q.options : [];
    const rawOptionImages = Array.isArray(q.optionImages) ? q.optionImages : [];
    const slotCount = Math.min(4, Math.max(rawOptions.length, rawOptionImages.length));

    const keptSlots: Array<{ origIdx: number; text: string; imageUrl: string }> = [];
    for (let s = 0; s < slotCount; s++) {
      const text = clampString(rawOptions[s], 220);
      const imageUrl = sanitizeQuizImageUrl(rawOptionImages[s]);
      if (text.length > 0 || imageUrl.length > 0) {
        keptSlots.push({ origIdx: s, text, imageUrl });
      }
    }

    if (keptSlots.length < 2) {
      throw new Error(`Câu hỏi số ${idx + 1} cần có ít nhất 2 phương án trả lời.`);
    }

    const options = keptSlots.map((slot) => slot.text);
    const optionImages = keptSlots.map((slot) => slot.imageUrl);
    const hasAnyOptionImage = optionImages.some((url) => url.length > 0);

    const rawCorrect = Number(q.correctIndex);
    const remappedCorrect = Number.isInteger(rawCorrect)
      ? keptSlots.findIndex((slot) => slot.origIdx === rawCorrect)
      : -1;
    const correctIndex =
      remappedCorrect >= 0
        ? remappedCorrect
        : Number.isInteger(rawCorrect) && rawCorrect >= 0 && rawCorrect < options.length
        ? rawCorrect
        : 0;

    const rawLevel = Number(q.level);
    const level: QuizDifficultyLevel =
      rawLevel === 2 ? 2 : rawLevel === 3 ? 3 : 1;

    let qId = clampString(q.id, 48).replace(/[^a-zA-Z0-9_-]/g, '');
    if (!qId || seenIds.has(qId)) {
      qId = `q-${idx + 1}-${crypto.randomBytes(3).toString('hex')}`;
    }
    seenIds.add(qId);

    const qTopic = clampString(q.topic, 100, topic || 'Tổng hợp');
    const explanation = clampString(q.explanation, 300);

    return {
      id: qId,
      prompt,
      ...(promptImage ? { promptImage } : {}),
      options,
      ...(hasAnyOptionImage ? { optionImages } : {}),
      correctIndex,
      level,
      topic: qTopic,
      ...(explanation ? { explanation } : {}),
    };
  });

  const totalQuestions = questions.length;
  const rawQuestionCount = Number(data.questionCount);
  const questionCount =
    mode === 'random' && Number.isFinite(rawQuestionCount) && rawQuestionCount >= 1
      ? Math.min(totalQuestions, Math.min(100, Math.round(rawQuestionCount)))
      : Math.min(100, totalQuestions);

  const level1Count = questions.filter((q) => q.level === 1).length;
  const level2Count = questions.filter((q) => q.level === 2).length;
  const level3Count = questions.filter((q) => q.level === 3).length;

  return {
    summary: {
      subjectId,
      title,
      topic,
      description,
      mode,
      questionCount,
      totalQuestions,
      level1Count,
      level2Count,
      level3Count,
      shuffleQuestions,
      shuffleOptions,
      published,
    },
    questions,
  };
}

function shuffleArray<T>(items: T[], rng: () => number = Math.random): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function buildQuizSession(params: {
  quiz: ReviewQuizSummary;
  questions: ReviewQuizQuestion[];
  studentName: string;
  retryQuestionIds?: string[];
  nowMs?: number;
  rng?: () => number;
  secret?: string;
}): StartQuizSessionResponse {
  const {
    quiz,
    questions,
    studentName,
    retryQuestionIds,
    nowMs = Date.now(),
    rng = Math.random,
    secret = resolveSessionSecret(),
  } = params;

  const cleanStudent = clampString(studentName, 100);
  if (!cleanStudent) {
    throw new Error('Vui lòng chọn tên học sinh trước khi làm bài.');
  }

  let selected: ReviewQuizQuestion[] = [];
  let isWrongReviewMode = false;

  if (Array.isArray(retryQuestionIds) && retryQuestionIds.length > 0) {
    const retrySet = new Set(retryQuestionIds.map(String));
    selected = questions.filter((q) => retrySet.has(q.id));
    if (selected.length > 0) {
      isWrongReviewMode = true;
    }
  }

  if (selected.length === 0) {
    if (quiz.mode === 'random') {
      const targetCount = Math.min(questions.length, Math.max(1, quiz.questionCount));
      selected = shuffleArray(questions, rng).slice(0, targetCount);
    } else {
      selected = [...questions];
      if (quiz.shuffleQuestions) {
        selected = shuffleArray(selected, rng);
      }
    }
  } else if (quiz.shuffleQuestions) {
    selected = shuffleArray(selected, rng);
  }

  const tokenItems: AttemptTokenQuestionRef[] = [];
  const sanitizedQuestions: SanitizedQuizQuestion[] = [];

  for (const q of selected) {
    const baseIndices = q.options.map((_, idx) => idx);
    const optionOrder = quiz.shuffleOptions
      ? shuffleArray(baseIndices, rng)
      : baseIndices;

    tokenItems.push({
      id: q.id,
      optionOrder,
    });

    const hasOptionImages =
      Array.isArray(q.optionImages) && q.optionImages.some((url) => Boolean(url));

    sanitizedQuestions.push({
      id: q.id,
      prompt: q.prompt,
      ...(q.promptImage ? { promptImage: q.promptImage } : {}),
      options: optionOrder.map((origIdx) => q.options[origIdx] ?? ''),
      ...(hasOptionImages
        ? { optionImages: optionOrder.map((origIdx) => q.optionImages?.[origIdx] ?? '') }
        : {}),
      level: q.level,
      topic: q.topic,
    });
  }

  const attemptId = generateAttemptId();
  const payload: AttemptTokenPayload = {
    attemptId,
    quizId: quiz.id,
    quizTitle: quiz.title,
    subjectId: quiz.subjectId,
    studentName: cleanStudent,
    startedAt: nowMs,
    exp: nowMs + ATTEMPT_TOKEN_TTL_MS,
    isWrongReviewMode,
    items: tokenItems,
  };

  const attemptToken = signAttemptToken(payload, secret);

  return {
    attemptId,
    attemptToken,
    quizId: quiz.id,
    quizTitle: quiz.title,
    subjectId: quiz.subjectId,
    studentName: cleanStudent,
    isWrongReviewMode,
    startedAt: nowMs,
    questions: sanitizedQuestions,
  };
}

export function checkSingleAnswer(params: {
  tokenPayload: AttemptTokenPayload;
  questions: ReviewQuizQuestion[];
  questionId: string;
  selectedIndex: number;
}): {
  isCorrect: boolean;
  correctIndex: number;
  explanation?: string;
} {
  const { tokenPayload, questions, questionId, selectedIndex } = params;
  const itemRef = tokenPayload.items.find((it) => it.id === questionId);
  if (!itemRef) {
    throw new Error('Câu hỏi không thuộc lượt làm bài hiện tại.');
  }
  const question = questions.find((q) => q.id === questionId);
  if (!question) {
    throw new Error('Không tìm thấy câu hỏi trong ngân hàng đề.');
  }

  const correctShuffledIndex = itemRef.optionOrder.indexOf(question.correctIndex);
  const safeSelected = Number(selectedIndex);
  const isCorrect =
    Number.isInteger(safeSelected) &&
    safeSelected >= 0 &&
    safeSelected < itemRef.optionOrder.length &&
    safeSelected === correctShuffledIndex;

  return {
    isCorrect,
    correctIndex: correctShuffledIndex >= 0 ? correctShuffledIndex : 0,
    explanation: question.explanation,
  };
}

export function gradeQuizSubmission(params: {
  tokenPayload: AttemptTokenPayload;
  questions: ReviewQuizQuestion[];
  answers: Record<string, number>;
  nowMs?: number;
  secret?: string;
}): GradedQuizSubmission {
  const {
    tokenPayload,
    questions,
    answers,
    nowMs = Date.now(),
    secret = resolveSessionSecret(),
  } = params;

  const byId = new Map<string, ReviewQuizQuestion>();
  for (const q of questions) {
    byId.set(q.id, q);
  }

  let correctCount = 0;
  let wrongCount = 0;
  const wrongQuestionIds: string[] = [];
  const questionOutcomes: ReviewQuestionOutcome[] = [];

  for (const itemRef of tokenPayload.items) {
    const q = byId.get(itemRef.id);
    if (!q) continue;
    const rawSelected = answers[itemRef.id];
    const selectedShuffledIdx =
      typeof rawSelected === 'number' && Number.isInteger(rawSelected)
        ? rawSelected
        : -1;
    const originalSelectedIdx =
      selectedShuffledIdx >= 0 && selectedShuffledIdx < itemRef.optionOrder.length
        ? itemRef.optionOrder[selectedShuffledIdx]
        : -1;

    const isCorrect = originalSelectedIdx === q.correctIndex;
    if (isCorrect) {
      correctCount += 1;
    } else {
      wrongCount += 1;
      wrongQuestionIds.push(q.id);
    }
    questionOutcomes.push({
      questionId: q.id,
      isCorrect,
    });
  }

  const totalCount = Math.max(1, correctCount + wrongCount);
  const { score, percentage, badge } = calculateReviewScore(correctCount, totalCount);
  const durationSeconds = Math.max(
    1,
    Math.min(14400, Math.round((nowMs - tokenPayload.startedAt) / 1000))
  );
  const submittedAt = new Date(nowMs).toISOString();

  const serverSig = signAttemptRecord(
    {
      attemptId: tokenPayload.attemptId,
      quizId: tokenPayload.quizId,
      studentName: tokenPayload.studentName,
      correctCount,
      totalCount,
      score,
      durationSeconds,
      submittedAt,
    },
    secret
  );

  return {
    attemptId: tokenPayload.attemptId,
    quizId: tokenPayload.quizId,
    quizTitle: tokenPayload.quizTitle,
    subjectId: tokenPayload.subjectId,
    studentName: tokenPayload.studentName,
    isWrongReviewMode: tokenPayload.isWrongReviewMode,
    correctCount,
    wrongCount,
    totalCount,
    score,
    percentage,
    durationSeconds,
    badge,
    wrongQuestionIds,
    questionOutcomes,
    submittedAt,
    serverSig,
  };
}

export type SaveEmbeddedQuizImageFn = (params: {
  mimeType: string;
  dataUrl: string;
}) => Promise<string>;

function stripHtmlTagsBasic(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function parsePureOptionLabelCell(cellHtml: string): {
  letter: string;
  emphasized: boolean;
} | null {
  const plain = stripHtmlTagsBasic(cellHtml);
  const match = plain.match(/^(\*?)\s*([A-D])\s*[\.\)\:\-]?\s*$/i);
  if (!match) return null;
  const hasStar = Boolean(match[1]);
  const hasEmphasisTag = /<(strong|b|u)\b[^>]*>/i.test(cellHtml);
  return {
    letter: match[2].toUpperCase(),
    emphasized: hasStar || hasEmphasisTag,
  };
}

function normalizeWordOptionTables(html: string): string {
  return html.replace(/<table\b[^>]*>([\s\S]*?)<\/table>/gi, (tableMatch, tableBody: string) => {
    const rowMatches = [...tableBody.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)];
    if (rowMatches.length === 0) return tableMatch;

    const rows = rowMatches.map((rm) =>
      [...rm[1].matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi)].map((cm) => cm[1])
    );

    // Case 1: 2-column vertical table where col 0 is option label (A/B/C/D) and col 1 is content/image
    const allTwoColLabels =
      rows.length >= 2 &&
      rows.length <= 4 &&
      rows.every((r) => r.length === 2 && parsePureOptionLabelCell(r[0]) !== null);
    if (allTwoColLabels) {
      const lines = rows.map((r) => {
        const label = parsePureOptionLabelCell(r[0])!;
        const content = stripHtmlTagsBasic(r[1]);
        return `<p>${label.emphasized ? '*' : ''}${label.letter}. ${content}</p>`;
      });
      return `\n${lines.join('\n')}\n`;
    }

    // Case 2: Row pairs where row i is option labels (A | B | C [| D]) and row i+1 is images/values
    const outputChunks: string[] = [];
    let handledAnyPair = false;
    let i = 0;
    while (i < rows.length) {
      const cur = rows[i];
      const next = rows[i + 1];
      if (
        cur.length >= 2 &&
        cur.length <= 4 &&
        next &&
        next.length === cur.length &&
        cur.every((cell) => parsePureOptionLabelCell(cell) !== null) &&
        !next.every((cell) => parsePureOptionLabelCell(cell) !== null)
      ) {
        handledAnyPair = true;
        for (let c = 0; c < cur.length; c++) {
          const label = parsePureOptionLabelCell(cur[c])!;
          const content = stripHtmlTagsBasic(next[c]);
          outputChunks.push(`<p>${label.emphasized ? '*' : ''}${label.letter}. ${content}</p>`);
        }
        i += 2;
        continue;
      }

      // Case 3: Single row where cells contain A. [IMG:...] | B. [IMG:...] | C. [IMG:...]
      const cellStartsWithOption =
        cur.length >= 2 &&
        cur.length <= 4 &&
        cur.every((cell) => /^\*?\s*[A-D]\s*[\.\)\:\-]/i.test(stripHtmlTagsBasic(cell)));
      if (cellStartsWithOption) {
        handledAnyPair = true;
        for (const cell of cur) {
          outputChunks.push(`<p>${cell}</p>`);
        }
        i += 1;
        continue;
      }

      outputChunks.push(`<p>${cur.join('   ')}</p>`);
      i += 1;
    }

    return handledAnyPair ? `\n${outputChunks.join('\n')}\n` : tableMatch;
  });
}

export async function htmlToQuizTextWithImages(
  html: string,
  onSaveEmbeddedImage?: SaveEmbeddedQuizImageFn
): Promise<string> {
  // 1. Replace every <img src="..."> with safe [IMG:...] tokens (persisting embedded data URLs when callback is provided)
  const imgRegex = /<img\b[^>]*\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)')[^>]*>/gi;
  let withImages = '';
  let lastIndex = 0;

  for (const match of html.matchAll(imgRegex)) {
    const matchIndex = match.index ?? 0;
    withImages += html.slice(lastIndex, matchIndex);
    lastIndex = matchIndex + match[0].length;

    const rawSrc = (match[1] ?? match[2] ?? '').trim();
    const dataUriMatch = rawSrc.match(
      /^data:(image\/(?:png|jpeg|jpg|webp|gif|bmp));base64,([a-zA-Z0-9+/=\s]+)$/i
    );

    if (dataUriMatch) {
      const normalizedMime =
        dataUriMatch[1].toLowerCase() === 'image/jpg'
          ? 'image/jpeg'
          : dataUriMatch[1].toLowerCase();
      const compactB64 = dataUriMatch[2].replace(/\s+/g, '');
      const dataUrl = `data:${normalizedMime};base64,${compactB64}`;
      if (dataUrl.length <= 750_000) {
        if (onSaveEmbeddedImage) {
          try {
            const savedUrl = await onSaveEmbeddedImage({
              mimeType: normalizedMime,
              dataUrl,
            });
            withImages += ` [IMG:${savedUrl}] `;
            continue;
          } catch {
            // Skip oversized/invalid embedded image cleanly
            continue;
          }
        }
        withImages += ` [IMG:${dataUrl}] `;
      }
      continue;
    }

    const safeExternal = sanitizeQuizImageUrl(rawSrc);
    if (safeExternal) {
      withImages += ` [IMG:${safeExternal}] `;
    }
  }
  withImages += html.slice(lastIndex);

  // 2. Normalize Word option tables (2-row A/B/C + images, 1-row A/B/C cells, 2-col label + image)
  const normalizedTables = normalizeWordOptionTables(withImages);

  // 3. Detect bold or underlined option labels like <strong>A. ...</strong> or <u>B</u>)
  let processed = normalizedTables
    .replace(/<(strong|b|u)\b[^>]*>\s*([A-D]\s*[\.\)\:\-])/gi, '<$1>*$2')
    .replace(/<(strong|b|u)\b[^>]*>\s*([A-D])\s*<\/\1>\s*([\.\)\:\-])/gi, '*$2$3')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/t[hd]>\s*<t[hd][^>]*>/gi, '   ')
    .replace(/<[^>]+>/g, '');

  processed = processed
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");

  return processed;
}

export async function parseUploadedQuizFile(params: {
  buffer: Buffer;
  fileName: string;
  defaults?: BulkParseDefaults;
  onSaveEmbeddedImage?: SaveEmbeddedQuizImageFn;
}): Promise<BulkParseResult> {
  const { buffer, fileName, defaults = {}, onSaveEmbeddedImage } = params;
  const ext = fileName.toLowerCase().split('.').pop() ?? '';

  if (buffer.byteLength === 0) {
    throw new Error('Tệp tải lên đang trống.');
  }

  if (ext === 'xlsx') {
    const rows = await parseXlsxFirstSheetRows(buffer);
    return parseQuizRowsFromTable(rows, defaults);
  }

  if (ext === 'csv') {
    const text = buffer.toString('utf8');
    const rows = parseCsvToRows(text);
    return parseQuizRowsFromTable(rows, defaults);
  }

  if (ext === 'docx') {
    const htmlRes = await mammoth.convertToHtml({ buffer });
    const textWithHints = await htmlToQuizTextWithImages(
      htmlRes.value ?? '',
      onSaveEmbeddedImage
    );
    const parsed = parseBulkQuizText(textWithHints, defaults);
    if (parsed.questions.length > 0) return parsed;
    const rawRes = await mammoth.extractRawText({ buffer });
    return parseBulkQuizText(rawRes.value ?? '', defaults);
  }

  if (ext === 'doc') {
    const extractor = new WordExtractor();
    const extracted = await extractor.extract(buffer);
    const bodyText = extracted.getBody() ?? '';
    return parseBulkQuizText(bodyText, defaults);
  }

  if (ext === 'txt') {
    return parseBulkQuizText(buffer.toString('utf8'), defaults);
  }

  throw new Error(
    'Định dạng tệp chưa hỗ trợ. Vui lòng chọn tệp Word (.docx, .doc), Excel (.xlsx, .csv) hoặc văn bản (.txt).'
  );
}

export async function buildQuizExportXlsxBuffer(params: {
  quiz: ReviewQuizSummary | ReviewQuizFull;
  questions: ReviewQuizQuestion[];
  roster: StudentRecord[];
  attempts: ReviewQuizAttempt[];
}): Promise<Buffer> {
  const { quiz, questions, roster, attempts } = params;
  const progressRows = buildTeacherStudentProgress(roster, attempts, quiz.id);
  const quizAttempts = attempts
    .filter((a) => a.quizId === quiz.id)
    .sort((a, b) => b.submittedAt.localeCompare(a.submittedAt));
  const missedStats = buildMostMissedQuestionStats(questions, attempts, quiz.id);

  const summarySheetRows: Array<Array<string | number>> = [
    [
      'STT',
      'Họ và tên học sinh',
      'Trạng thái',
      'Số lần làm',
      'Đúng (gần nhất)',
      'Sai (gần nhất)',
      'Điểm gần nhất',
      'Điểm cao nhất',
      'Huy hiệu cao nhất',
      'Thời gian tốt nhất',
    ],
    ...progressRows.map((row, idx) => [
      idx + 1,
      row.studentName,
      row.completed ? 'Đã làm' : 'Chưa làm',
      row.attemptCount,
      row.completed ? row.latestCorrectCount : '',
      row.completed ? row.latestWrongCount : '',
      row.latestScore !== null ? row.latestScore : '',
      row.bestScore !== null ? row.bestScore : '',
      row.bestBadge ? BADGE_META[row.bestBadge].label : '',
      row.bestDurationSeconds !== null
        ? formatDurationVietnamese(row.bestDurationSeconds)
        : '',
    ]),
  ];

  const historySheetRows: Array<Array<string | number>> = [
    [
      'STT',
      'Họ và tên học sinh',
      'Số câu đúng',
      'Số câu sai',
      'Tổng số câu',
      'Điểm số',
      'Tỷ lệ đúng (%)',
      'Thời gian làm bài',
      'Huy hiệu',
      'Thời điểm nộp bài',
    ],
    ...quizAttempts.map((att, idx) => [
      idx + 1,
      att.studentName,
      att.correctCount,
      att.wrongCount,
      att.totalCount,
      att.score,
      att.percentage,
      formatDurationVietnamese(att.durationSeconds),
      BADGE_META[att.badge]?.label ?? att.badge,
      att.submittedAt,
    ]),
  ];

  const missedSheetRows: Array<Array<string | number>> = [
    [
      'STT',
      'Nội dung câu hỏi',
      'Chủ đề',
      'Mức độ',
      'Số lượt trả lời sai',
      'Tổng lượt trả lời',
      'Tỷ lệ sai (%)',
    ],
    ...missedStats.map((st, idx) => [
      idx + 1,
      st.prompt,
      st.topic,
      `Mức ${st.level}`,
      st.wrongCount,
      st.totalAttempts,
      st.wrongRate,
    ]),
  ];

  return buildXlsxBuffer([
    { name: 'Tong hop hoc sinh', rows: summarySheetRows },
    { name: 'Lich su lam bai', rows: historySheetRows },
    { name: 'Cau hoi hay sai', rows: missedSheetRows },
  ]);
}

export async function buildSampleTemplateXlsxBuffer(): Promise<Buffer> {
  return buildXlsxBuffer([
    {
      name: 'Mau cau hoi',
      rows: [
        [
          'Câu hỏi',
          'Phương án A',
          'Phương án B',
          'Phương án C',
          'Phương án D',
          'Đáp án đúng',
          'Mức độ',
          'Chủ đề',
          'Giải thích',
        ],
        [
          'Kết quả của phép tính 7 x 8 là bao nhiêu?',
          '54',
          '56',
          '58',
          '64',
          'B',
          1,
          'Bảng nhân 7',
          '7 nhân 8 bằng 56.',
        ],
        [
          'Số liền sau của số 999 là số nào?',
          '998',
          '1000',
          '1001',
          '',
          'B',
          1,
          'Số đến 1000',
          '999 cộng thêm 1 bằng 1000.',
        ],
        [
          'Một hình vuông có cạnh dài 6 cm. Chu vi hình vuông đó là:',
          '12 cm',
          '24 cm',
          '36 cm',
          '18 cm',
          'B',
          2,
          'Hình học',
          'Chu vi hình vuông = cạnh x 4 = 6 x 4 = 24 cm.',
        ],
      ],
    },
  ]);
}
