import assert from 'node:assert/strict';
import test from 'node:test';
import type { ReviewQuizQuestion, ReviewQuizSummary } from '../types/classroom';
import { parseBulkQuizText } from '../utils/quizImportParser';
import {
  buildQuizSession,
  checkSingleAnswer,
  gradeQuizSubmission,
  htmlToQuizTextWithImages,
  validateQuizInput,
  verifyAttemptToken,
} from './reviewQuizService';

const TEST_SECRET = 'unit-test-secret-key-317';

const SAMPLE_QUESTIONS: ReviewQuizQuestion[] = [
  {
    id: 'q1',
    prompt: '6 x 7 = ?',
    options: ['36', '42', '48'],
    correctIndex: 1,
    level: 1,
    topic: 'Bảng nhân 6',
    explanation: '6 nhân 7 bằng 42',
  },
  {
    id: 'q2',
    prompt: '8 x 9 = ?',
    options: ['64', '70', '72'],
    correctIndex: 2,
    level: 2,
    topic: 'Bảng nhân 8',
    explanation: '8 nhân 9 bằng 72',
  },
  {
    id: 'q3',
    prompt: '100 - 37 = ?',
    options: ['63', '73', '67'],
    correctIndex: 0,
    level: 2,
    topic: 'Phép trừ',
  },
];

const SAMPLE_QUIZ: ReviewQuizSummary = {
  id: 'quiz-test-1',
  subjectId: 'toan',
  title: 'Đề ôn Toán tuần 12',
  description: 'Ôn bảng nhân và phép trừ',
  topic: 'Bảng nhân',
  mode: 'fixed',
  questionCount: 3,
  totalQuestions: 3,
  level1Count: 1,
  level2Count: 2,
  level3Count: 0,
  shuffleQuestions: true,
  shuffleOptions: true,
  published: true,
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
};

test('validateQuizInput rejects invalid quiz and accepts valid payload', () => {
  assert.throws(() => validateQuizInput({ title: '', subjectId: 'toan', questions: [] }));

  const valid = validateQuizInput({
    subjectId: 'toan',
    title: 'Đề ôn tập Toán',
    mode: 'random',
    questionCount: 2,
    shuffleQuestions: true,
    shuffleOptions: true,
    isPublished: true,
    questions: SAMPLE_QUESTIONS,
  });

  assert.equal(valid.summary.subjectId, 'toan');
  assert.equal(valid.questions.length, 3);
  assert.equal(valid.summary.questionCount, 2);
});

test('buildQuizSession strips correctIndex, signs token, and grades shuffled answers accurately', () => {
  let seed = 0.25;
  const deterministicRng = () => {
    seed = (seed * 9301 + 49297) % 233280;
    return seed / 233280;
  };

  const startedAt = 1_760_000_000_000;
  const session = buildQuizSession({
    quiz: SAMPLE_QUIZ,
    questions: SAMPLE_QUESTIONS,
    studentName: 'Nguyễn Minh Anh',
    nowMs: startedAt,
    rng: deterministicRng,
    secret: TEST_SECRET,
  });

  // Never expose correctIndex to the student client
  for (const q of session.questions) {
    assert.equal('correctIndex' in q, false);
  }

  // Tampered token must fail verification
  assert.equal(verifyAttemptToken(`${session.attemptToken}tampered`, startedAt + 1000, TEST_SECRET), null);

  const tokenPayload = verifyAttemptToken(session.attemptToken, startedAt + 1000, TEST_SECRET);
  assert.ok(tokenPayload, 'Valid attempt token should verify');

  // Answer first 2 questions correctly using shuffled indices, 3rd question wrongly
  const answers: Record<string, number> = {};
  for (let i = 0; i < session.questions.length; i += 1) {
    const q = session.questions[i];
    const bankQ = SAMPLE_QUESTIONS.find((b) => b.id === q.id)!;
    const correctOptionText = bankQ.options[bankQ.correctIndex];
    const shuffledCorrectIdx = q.options.indexOf(correctOptionText);
    assert.ok(shuffledCorrectIdx >= 0);

    const checkRes = checkSingleAnswer({
      tokenPayload,
      questions: SAMPLE_QUESTIONS,
      questionId: q.id,
      selectedIndex: shuffledCorrectIdx,
    });
    assert.equal(checkRes.isCorrect, true);
    assert.equal(checkRes.correctIndex, shuffledCorrectIdx);

    answers[q.id] = i < 2 ? shuffledCorrectIdx : (shuffledCorrectIdx + 1) % q.options.length;
  }

  const graded = gradeQuizSubmission({
    tokenPayload,
    questions: SAMPLE_QUESTIONS,
    answers,
    nowMs: startedAt + 45_000,
    secret: TEST_SECRET,
  });

  assert.equal(graded.correctCount, 2);
  assert.equal(graded.wrongCount, 1);
  assert.equal(graded.totalCount, 3);
  assert.equal(graded.durationSeconds, 45);
  assert.equal(graded.wrongQuestionIds.length, 1);
  assert.ok(graded.serverSig.length > 20);
});

test('buildQuizSession supports random draw and wrong-question retry mode', () => {
  const randomQuiz: ReviewQuizSummary = {
    ...SAMPLE_QUIZ,
    mode: 'random',
    questionCount: 2,
  };
  const randomSession = buildQuizSession({
    quiz: randomQuiz,
    questions: SAMPLE_QUESTIONS,
    studentName: 'Lê Thảo Vy',
    secret: TEST_SECRET,
  });
  assert.equal(randomSession.questions.length, 2);
  assert.equal(randomSession.isWrongReviewMode, false);

  const retrySession = buildQuizSession({
    quiz: randomQuiz,
    questions: SAMPLE_QUESTIONS,
    studentName: 'Lê Thảo Vy',
    retryQuestionIds: ['q2'],
    secret: TEST_SECRET,
  });
  assert.equal(retrySession.isWrongReviewMode, true);
  assert.equal(retrySession.questions.length, 1);
  assert.equal(retrySession.questions[0].id, 'q2');
});

test('validateQuizInput accepts image-only options, preserves promptImage, and remaps correctIndex cleanly', () => {
  const valid = validateQuizInput({
    subjectId: 'mi-thuat',
    title: 'Nhận diện hình khối',
    mode: 'fixed',
    shuffleQuestions: false,
    shuffleOptions: true,
    published: true,
    questions: [
      {
        id: 'img-q1',
        prompt: 'Hình nào là hình tam giác?',
        promptImage: '/api/quiz-media/qm-prompt001',
        options: ['', '', '', ''],
        optionImages: [
          '/api/quiz-media/qm-circle01',
          '',
          '/api/quiz-media/qm-tri00001',
          '/api/quiz-media/qm-square01',
        ],
        correctIndex: 2,
        level: 1,
        topic: 'Hình học',
      },
    ],
  });

  assert.equal(valid.questions.length, 1);
  // Empty slot at index 1 was removed, so original index 2 remaps to index 1!
  assert.deepEqual(valid.questions[0].optionImages, [
    '/api/quiz-media/qm-circle01',
    '/api/quiz-media/qm-tri00001',
    '/api/quiz-media/qm-square01',
  ]);
  assert.deepEqual(valid.questions[0].options, ['', '', '']);
  assert.equal(valid.questions[0].correctIndex, 1);
  assert.equal(valid.questions[0].promptImage, '/api/quiz-media/qm-prompt001');
});

test('buildQuizSession shuffles optionImages in lockstep with options and grades image-only choices accurately', () => {
  const imageQuestion: ReviewQuizQuestion = {
    id: 'img-lockstep-1',
    prompt: 'Đâu là lá cờ Việt Nam?',
    promptImage: '/api/quiz-media/qm-stem0001',
    options: ['', '', ''],
    optionImages: [
      '/api/quiz-media/qm-flagA001',
      '/api/quiz-media/qm-flagB002',
      '/api/quiz-media/qm-flagC003',
    ],
    correctIndex: 1,
    level: 1,
    topic: 'Tự nhiên xã hội',
  };

  let seed = 0.42;
  const deterministicRng = () => {
    seed = (seed * 9301 + 49297) % 233280;
    return seed / 233280;
  };

  const session = buildQuizSession({
    quiz: { ...SAMPLE_QUIZ, shuffleOptions: true, shuffleQuestions: false },
    questions: [imageQuestion],
    studentName: 'Trần Bảo An',
    nowMs: 1_760_000_000_000,
    rng: deterministicRng,
    secret: TEST_SECRET,
  });

  assert.equal(session.questions.length, 1);
  const sq = session.questions[0];
  assert.equal(sq.promptImage, '/api/quiz-media/qm-stem0001');
  assert.equal(sq.optionImages?.length, 3);

  const shuffledCorrectIdx = sq.optionImages!.indexOf('/api/quiz-media/qm-flagB002');
  assert.ok(shuffledCorrectIdx >= 0);

  const tokenPayload = verifyAttemptToken(session.attemptToken, 1_760_000_001_000, TEST_SECRET)!;
  const check = checkSingleAnswer({
    tokenPayload,
    questions: [imageQuestion],
    questionId: sq.id,
    selectedIndex: shuffledCorrectIdx,
  });
  assert.equal(check.isCorrect, true);
  assert.equal(check.correctIndex, shuffledCorrectIdx);
});

test('htmlToQuizTextWithImages extracts embedded Word data URI images across 2-row option tables and multi-line paragraphs', async () => {
  const fakePng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const wordHtml = `
    <p>Câu 1: Hình nào có 4 cạnh bằng nhau?</p>
    <table>
      <tr><td>A</td><td><strong>B</strong></td><td>C</td></tr>
      <tr>
        <td><img src="data:image/png;base64,${fakePng}" /></td>
        <td><img src="data:image/jpeg;base64,${fakePng}" /></td>
        <td><img src="data:image/webp;base64,${fakePng}" /></td>
      </tr>
    </table>
    <p>Câu 2: Quan sát hình và chọn đáp án đúng:</p>
    <p><img src="data:image/png;base64,${fakePng}" /></p>
    <p>A. <img src="data:image/png;base64,${fakePng}" /></p>
    <p>B. <img src="data:image/png;base64,${fakePng}" /></p>
    <p><u>C.</u> <img src="data:image/png;base64,${fakePng}" /></p>
  `;

  let counter = 0;
  const savedMimes: string[] = [];
  const extractedText = await htmlToQuizTextWithImages(wordHtml, async ({ mimeType }) => {
    counter += 1;
    savedMimes.push(mimeType);
    return `/api/quiz-media/qm-testimg${counter}`;
  });

  assert.equal(counter, 7);
  assert.deepEqual(savedMimes.slice(0, 3), ['image/png', 'image/jpeg', 'image/webp']);

  const parsed = parseBulkQuizText(extractedText, { defaultTopic: 'Toán hình', defaultLevel: 1 });
  assert.equal(parsed.questions.length, 2);

  // Q1 from 2-row Word table with bold B
  assert.deepEqual(parsed.questions[0].optionImages, [
    '/api/quiz-media/qm-testimg1',
    '/api/quiz-media/qm-testimg2',
    '/api/quiz-media/qm-testimg3',
  ]);
  assert.equal(parsed.questions[0].correctIndex, 1);

  // Q2 with prompt image + underlined C
  assert.equal(parsed.questions[1].promptImage, '/api/quiz-media/qm-testimg4');
  assert.deepEqual(parsed.questions[1].optionImages, [
    '/api/quiz-media/qm-testimg5',
    '/api/quiz-media/qm-testimg6',
    '/api/quiz-media/qm-testimg7',
  ]);
  assert.equal(parsed.questions[1].correctIndex, 2);
});

