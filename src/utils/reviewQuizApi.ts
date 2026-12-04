import type {
  QuizDifficultyLevel,
  ReviewBadgeId,
  ReviewQuestionOutcome,
  ReviewQuizFull,
  ReviewQuizMode,
  ReviewQuizQuestion,
  SanitizedQuizQuestion,
  SubjectId,
} from '../types/classroom';

export interface SaveReviewQuizPayload {
  subjectId: SubjectId;
  title: string;
  topic: string;
  description: string;
  mode: ReviewQuizMode;
  questionCount: number;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  published: boolean;
  questions: ReviewQuizQuestion[];
}

export interface QuizSessionStartResult {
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

export interface QuizSingleCheckResult {
  isCorrect: boolean;
  correctIndex: number;
  explanation?: string;
}

export interface QuizSubmitGradedResult {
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

async function parseJsonOrThrow<T>(res: Response, fallbackMessage: string): Promise<T> {
  const data = (await res.json().catch(() => null)) as
    | ({ ok?: boolean; error?: string } & T)
    | null;
  if (!res.ok || !data || data.ok === false) {
    throw new Error(data?.error || fallbackMessage);
  }
  return data;
}

export async function fetchTeacherQuizDetail(quizId: string): Promise<ReviewQuizFull> {
  const res = await fetch(`/api/teacher/review-quizzes/${encodeURIComponent(quizId)}`, {
    method: 'GET',
    credentials: 'include',
  });
  const data = await parseJsonOrThrow<{ quiz: ReviewQuizFull }>(
    res,
    'Không thể tải chi tiết đề ôn tập.'
  );
  return data.quiz;
}

export async function createTeacherReviewQuiz(
  payload: SaveReviewQuizPayload
): Promise<ReviewQuizFull> {
  const res = await fetch('/api/teacher/review-quizzes', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await parseJsonOrThrow<{ quiz: ReviewQuizFull }>(
    res,
    'Không thể tạo đề ôn tập mới.'
  );
  return data.quiz;
}

export async function updateTeacherReviewQuiz(
  quizId: string,
  payload: SaveReviewQuizPayload
): Promise<ReviewQuizFull> {
  const res = await fetch(`/api/teacher/review-quizzes/${encodeURIComponent(quizId)}`, {
    method: 'PUT',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await parseJsonOrThrow<{ quiz: ReviewQuizFull }>(
    res,
    'Không thể cập nhật đề ôn tập.'
  );
  return data.quiz;
}

export async function setTeacherReviewQuizPublished(
  quizId: string,
  published: boolean
): Promise<void> {
  const res = await fetch(
    `/api/teacher/review-quizzes/${encodeURIComponent(quizId)}/publish`,
    {
      method: 'PATCH',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ published }),
    }
  );
  await parseJsonOrThrow(res, 'Không thể thay đổi trạng thái công bố.');
}

export async function deleteTeacherReviewQuiz(quizId: string): Promise<void> {
  const res = await fetch(`/api/teacher/review-quizzes/${encodeURIComponent(quizId)}`, {
    method: 'DELETE',
    credentials: 'include',
  });
  await parseJsonOrThrow(res, 'Không thể xóa đề ôn tập.');
}

export async function uploadAndParseQuizFile(params: {
  file: File;
  defaultTopic?: string;
  defaultLevel?: QuizDifficultyLevel;
}): Promise<{ questions: ReviewQuizQuestion[]; warnings: string[] }> {
  const qs = new URLSearchParams({
    fileName: params.file.name,
    defaultTopic: params.defaultTopic ?? '',
    defaultLevel: String(params.defaultLevel ?? 1),
  });
  const res = await fetch(`/api/teacher/review-quizzes/parse-file?${qs.toString()}`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: params.file,
  });
  return parseJsonOrThrow<{ questions: ReviewQuizQuestion[]; warnings: string[] }>(
    res,
    'Không thể phân tích tệp câu hỏi.'
  );
}

export async function uploadTeacherQuizImage(dataUrl: string): Promise<string> {
  const res = await fetch('/api/teacher/review-quizzes/upload-image', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ dataUrl }),
  });
  const data = await parseJsonOrThrow<{ url: string }>(
    res,
    'Không thể tải hình ảnh đáp án lên máy chủ.'
  );
  return data.url;
}

function triggerBrowserBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 10_000);
}

export async function downloadTeacherSampleTemplate(): Promise<void> {
  const { buildSampleTemplateXlsxBytes } = await import('./sampleTemplateXlsx');
  const bytes = await buildSampleTemplateXlsxBytes();
  const arrayBuf = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength
  ) as ArrayBuffer;
  const blob = new Blob([arrayBuf], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  triggerBrowserBlobDownload(blob, 'mau-nhap-cau-hoi-tho-may.xlsx');
}

export async function downloadTeacherQuizExcelReport(
  quizId: string,
  fileLabel: string
): Promise<void> {
  const res = await fetch(
    `/api/teacher/review-quizzes/${encodeURIComponent(quizId)}/export-excel`,
    {
      method: 'GET',
      credentials: 'include',
    }
  );
  if (!res.ok) {
    const errBody = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(errBody?.error || 'Không thể xuất kết quả ra Excel.');
  }
  const blob = await res.blob();
  const safeName =
    fileLabel
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/gi, 'd')
      .replace(/[^a-zA-Z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase()
      .slice(0, 48) || 'ket-qua-on-tap';
  triggerBrowserBlobDownload(blob, `ket-qua-${safeName}.xlsx`);
}

export async function startStudentReviewQuiz(params: {
  quizId: string;
  studentName: string;
  retryQuestionIds?: string[];
}): Promise<QuizSessionStartResult> {
  const res = await fetch('/api/review-quizzes/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await parseJsonOrThrow<{ session: QuizSessionStartResult }>(
    res,
    'Không thể mở đề ôn tập.'
  );
  return data.session;
}

export async function checkStudentReviewAnswer(params: {
  attemptToken: string;
  questionId: string;
  selectedIndex: number;
}): Promise<QuizSingleCheckResult> {
  const res = await fetch('/api/review-quizzes/check-answer', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow<QuizSingleCheckResult>(res, 'Không thể kiểm tra câu trả lời.');
}

export async function submitStudentReviewQuiz(params: {
  attemptToken: string;
  answers: Record<string, number>;
}): Promise<QuizSubmitGradedResult> {
  const res = await fetch('/api/review-quizzes/submit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await parseJsonOrThrow<{ result: QuizSubmitGradedResult }>(
    res,
    'Không thể nộp bài và chấm điểm.'
  );
  return data.result;
}
