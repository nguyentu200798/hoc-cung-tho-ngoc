import assert from 'node:assert/strict';
import test from 'node:test';
import type { ReviewQuizAttempt, ReviewQuizQuestion, StudentRecord, TeamScore } from '../types/classroom';
import {
  buildMostMissedQuestionStats,
  buildQuizLeaderboard,
  buildTeacherStudentProgress,
  calculateReviewScore,
  formatDurationVietnamese,
  normalizeFourTeams,
  sanitizeExternalHttpUrl,
} from './reviewQuizEngine';

test('normalizeFourTeams preserves teams 1-4 scores, normalizes legacy names, and excludes extra teams', () => {
  const existing: TeamScore[] = [
    { teamId: 1, name: 'Nhóm 1', nameEn: 'Group 1', points: 45 },
    { teamId: 2, name: 'Tổ 2', nameEn: 'Team 2', points: 30 },
    { teamId: 3, name: 'Nhóm 3', nameEn: 'Group 3', points: 25 },
    { teamId: 4, name: 'Tổ 4', nameEn: 'Team 4', points: 50 },
    { teamId: 5 as unknown as TeamScore['teamId'], name: 'Nhóm 5', nameEn: 'Group 5', points: 99 },
    { teamId: 6 as unknown as TeamScore['teamId'], name: 'Nhóm 6', nameEn: 'Group 6', points: 88 },
  ];
  const normalized = normalizeFourTeams(existing);
  assert.equal(normalized.length, 4);
  assert.deepEqual(
    normalized.map((t) => [t.teamId, t.name, t.nameEn, t.points]),
    [
      [1, 'Tổ 1', 'Team 1', 45],
      [2, 'Tổ 2', 'Team 2', 30],
      [3, 'Tổ 3', 'Team 3', 25],
      [4, 'Tổ 4', 'Team 4', 50],
    ]
  );
});

test('sanitizeExternalHttpUrl allows http/https and rejects javascript/data URLs', () => {
  assert.equal(sanitizeExternalHttpUrl('https://azota.vn/de-thi/123'), 'https://azota.vn/de-thi/123');
  assert.equal(sanitizeExternalHttpUrl('http://example.com/test'), 'http://example.com/test');
  assert.equal(sanitizeExternalHttpUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeExternalHttpUrl('data:text/html,<script>alert(1)</script>'), '');
  assert.equal(sanitizeExternalHttpUrl('   '), '');
});

test('calculateReviewScore computes 0-10 score, percentage, and badges accurately', () => {
  assert.deepEqual(calculateReviewScore(10, 10), { score: 10, percentage: 100, badge: 'vang' });
  assert.deepEqual(calculateReviewScore(8, 10), { score: 8, percentage: 80, badge: 'bac' });
  assert.deepEqual(calculateReviewScore(6, 10), { score: 6, percentage: 60, badge: 'dong' });
  assert.deepEqual(calculateReviewScore(4, 10), { score: 4, percentage: 40, badge: 'co-gang' });
});

test('formatDurationVietnamese formats seconds and minutes cleanly', () => {
  assert.equal(formatDurationVietnamese(42), '42 giây');
  assert.equal(formatDurationVietnamese(120), '2 phút 00 giây');
  assert.equal(formatDurationVietnamese(125), '2 phút 05 giây');
});

test('buildQuizLeaderboard ranks by highest score per student and ignores wrong-review attempts', () => {
  const attempts: ReviewQuizAttempt[] = [
    {
      id: 'a1',
      quizId: 'q1',
      quizTitle: 'Toán tuần 10',
      subjectId: 'toan',
      studentName: 'Nguyễn An',
      correctCount: 6,
      wrongCount: 4,
      totalCount: 10,
      score: 6,
      percentage: 60,
      durationSeconds: 90,
      badge: 'dong',
      isWrongReviewMode: false,
      wrongQuestionIds: ['q-1', 'q-2'],
      questionOutcomes: [],
      submittedAt: '2026-12-01T08:00:00Z',
    },
    {
      id: 'a2',
      quizId: 'q1',
      quizTitle: 'Toán tuần 10',
      subjectId: 'toan',
      studentName: 'Nguyễn An',
      correctCount: 9,
      wrongCount: 1,
      totalCount: 10,
      score: 9,
      percentage: 90,
      durationSeconds: 70,
      badge: 'vang',
      isWrongReviewMode: false,
      wrongQuestionIds: ['q-2'],
      questionOutcomes: [],
      submittedAt: '2026-12-01T08:10:00Z',
    },
    {
      id: 'a3',
      quizId: 'q1',
      quizTitle: 'Toán tuần 10',
      subjectId: 'toan',
      studentName: 'Trần Bình',
      correctCount: 9,
      wrongCount: 1,
      totalCount: 10,
      score: 9,
      percentage: 90,
      durationSeconds: 50,
      badge: 'vang',
      isWrongReviewMode: false,
      wrongQuestionIds: ['q-1'],
      questionOutcomes: [],
      submittedAt: '2026-12-01T08:15:00Z',
    },
    {
      id: 'a4',
      quizId: 'q1',
      quizTitle: 'Toán tuần 10',
      subjectId: 'toan',
      studentName: 'Lê Chi',
      correctCount: 2,
      wrongCount: 0,
      totalCount: 2,
      score: 10,
      percentage: 100,
      durationSeconds: 15,
      badge: 'vang',
      isWrongReviewMode: true,
      wrongQuestionIds: [],
      questionOutcomes: [],
      submittedAt: '2026-12-01T08:20:00Z',
    },
  ];

  const board = buildQuizLeaderboard(attempts, 'q1');
  assert.equal(board.length, 2);
  // Same highest score (9), faster duration (50s vs 70s) ranks first
  assert.equal(board[0].studentName, 'Trần Bình');
  assert.equal(board[0].bestScore, 9);
  assert.equal(board[1].studentName, 'Nguyễn An');
  assert.equal(board[1].bestScore, 9);
  assert.equal(board[1].attemptCount, 2);
});

test('buildTeacherStudentProgress tracks completed, not completed, latest score, and highest score', () => {
  const students: StudentRecord[] = [
    { id: 's1', name: 'Nguyễn An', teamId: 1, bonusStars: 0 },
    { id: 's2', name: 'Trần Bình', teamId: 2, bonusStars: 0 },
  ];
  const attempts: ReviewQuizAttempt[] = [
    {
      id: 'a1',
      quizId: 'q1',
      quizTitle: 'Đề 1',
      subjectId: 'toan',
      studentName: 'Nguyễn An',
      correctCount: 9,
      wrongCount: 1,
      totalCount: 10,
      score: 9,
      percentage: 90,
      durationSeconds: 80,
      badge: 'vang',
      isWrongReviewMode: false,
      wrongQuestionIds: ['q-2'],
      questionOutcomes: [
        { questionId: 'q-1', isCorrect: true },
        { questionId: 'q-2', isCorrect: false },
      ],
      submittedAt: '2026-12-01T08:00:00Z',
    },
    {
      id: 'a2',
      quizId: 'q1',
      quizTitle: 'Đề 1',
      subjectId: 'toan',
      studentName: 'Nguyễn An',
      correctCount: 7,
      wrongCount: 3,
      totalCount: 10,
      score: 7,
      percentage: 70,
      durationSeconds: 60,
      badge: 'dong',
      isWrongReviewMode: false,
      wrongQuestionIds: ['q-2'],
      questionOutcomes: [
        { questionId: 'q-1', isCorrect: true },
        { questionId: 'q-2', isCorrect: false },
      ],
      submittedAt: '2026-12-01T09:00:00Z',
    },
  ];

  const rows = buildTeacherStudentProgress(students, attempts, 'q1');
  const an = rows.find((r) => r.studentName === 'Nguyễn An')!;
  const binh = rows.find((r) => r.studentName === 'Trần Bình')!;

  assert.equal(an.completed, true);
  assert.equal(an.attemptCount, 2);
  assert.equal(an.bestScore, 9);
  assert.equal(an.latestScore, 7);
  assert.equal(an.latestCorrectCount, 7);
  assert.equal(an.latestWrongCount, 3);

  assert.equal(binh.completed, false);
  assert.equal(binh.attemptCount, 0);

  const questions: ReviewQuizQuestion[] = [
    { id: 'q-1', prompt: '2 + 2 = ?', options: ['3', '4', '5'], correctIndex: 1, level: 1, topic: 'Cộng' },
    { id: 'q-2', prompt: '7 x 8 = ?', options: ['54', '56', '58'], correctIndex: 1, level: 2, topic: 'Nhân' },
  ];
  const missed = buildMostMissedQuestionStats(questions, attempts, 'q1');
  assert.equal(missed.length, 1);
  assert.equal(missed[0].questionId, 'q-2');
  assert.equal(missed[0].wrongCount, 2);
  assert.equal(missed[0].wrongRate, 100);
});
