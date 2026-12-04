import { INITIAL_TEAMS } from '../data/classroomSeed';
import type {
  ReviewBadgeId,
  ReviewLeaderboardEntry,
  ReviewQuizAttempt,
  ReviewQuizQuestion,
  StudentRecord,
  TeamId,
  TeamScore,
} from '../types/classroom';

export const FOUR_TEAM_IDS: TeamId[] = [1, 2, 3, 4];

export function normalizeFourTeams(incoming: TeamScore[]): TeamScore[] {
  const byId = new Map<number, TeamScore>();
  for (const t of incoming) {
    const idNum = Number(t.teamId);
    if (idNum >= 1 && idNum <= 4) {
      byId.set(idNum, t);
    }
  }
  return FOUR_TEAM_IDS.map((teamId) => {
    const existing = byId.get(teamId);
    const seed = INITIAL_TEAMS.find((s) => s.teamId === teamId) ?? {
      teamId,
      name: `Tổ ${teamId}`,
      nameEn: `Team ${teamId}`,
      points: 0,
    };
    if (!existing) return { ...seed };
    const rawName = (existing.name || '').trim();
    const rawNameEn = (existing.nameEn || '').trim();
    const normalizedName =
      !rawName || /^nh[óo]m\s*\d+$/i.test(rawName) ? seed.name : rawName;
    const normalizedNameEn =
      !rawNameEn || /^group\s*\d+$/i.test(rawNameEn) ? seed.nameEn : rawNameEn;
    return {
      teamId,
      name: normalizedName,
      nameEn: normalizedNameEn,
      points: Math.max(0, Math.round(Number(existing.points) || 0)),
    };
  });
}

export function sanitizeExternalHttpUrl(raw: string | undefined | null): string {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return '';
  const withProtocol = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : /^[a-z][a-z0-9+.-]*:/i.test(trimmed)
      ? ''
      : `https://${trimmed}`;
  if (!withProtocol) return '';
  try {
    const parsed = new URL(withProtocol);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    return parsed.toString();
  } catch {
    return '';
  }
}

export function calculateReviewScore(
  correctCount: number,
  totalCount: number
): { score: number; percentage: number; badge: ReviewBadgeId } {
  const safeTotal = Math.max(1, Math.round(totalCount));
  const safeCorrect = Math.max(0, Math.min(safeTotal, Math.round(correctCount)));
  const rawScore = (safeCorrect / safeTotal) * 10;
  const score = Math.round(rawScore * 10) / 10;
  const percentage = Math.round((safeCorrect / safeTotal) * 100);

  let badge: ReviewBadgeId = 'co-gang';
  if (score >= 9) badge = 'vang';
  else if (score >= 7.5) badge = 'bac';
  else if (score >= 5) badge = 'dong';

  return { score, percentage, badge };
}

export const BADGE_META: Record<
  ReviewBadgeId,
  { label: string; labelEn: string; emoji: string; colorClass: string }
> = {
  vang: {
    label: 'Huy hiệu Vàng · Xuất sắc',
    labelEn: 'Gold Badge',
    emoji: '🥇',
    colorClass: 'bg-amber-100 text-amber-900 border-amber-300',
  },
  bac: {
    label: 'Huy hiệu Bạc · Giỏi',
    labelEn: 'Silver Badge',
    emoji: '🥈',
    colorClass: 'bg-slate-100 text-slate-800 border-slate-300',
  },
  dong: {
    label: 'Huy hiệu Đồng · Hoàn thành tốt',
    labelEn: 'Bronze Badge',
    emoji: '🥉',
    colorClass: 'bg-orange-100 text-orange-900 border-orange-300',
  },
  'co-gang': {
    label: 'Huy hiệu Cố gắng',
    labelEn: 'Keep Trying',
    emoji: '🌟',
    colorClass: 'bg-purple-100 text-purple-900 border-purple-200',
  },
};

export function formatDurationVietnamese(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  if (mins === 0) return `${secs} giây`;
  return `${mins} phút ${secs < 10 ? '0' : ''}${secs} giây`;
}

/**
 * Ranks students for a specific quiz based on each student's HIGHEST score.
 * Ties broken by shorter duration on best attempt, then fewer attempts, then earlier submission.
 */
export function buildQuizLeaderboard(
  attempts: ReviewQuizAttempt[],
  quizId?: string
): ReviewLeaderboardEntry[] {
  const filtered = attempts.filter(
    (a) => !a.isWrongReviewMode && (!quizId || a.quizId === quizId)
  );

  const byStudent = new Map<string, ReviewQuizAttempt[]>();
  for (const att of filtered) {
    const key = att.studentName.trim().toLowerCase();
    if (!key) continue;
    const list = byStudent.get(key) ?? [];
    list.push(att);
    byStudent.set(key, list);
  }

  const entries: ReviewLeaderboardEntry[] = [];

  for (const list of byStudent.values()) {
    const sortedLatest = [...list].sort((a, b) =>
      b.submittedAt.localeCompare(a.submittedAt)
    );
    const latest = sortedLatest[0];

    const sortedBest = [...list].sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.durationSeconds !== b.durationSeconds) {
        return a.durationSeconds - b.durationSeconds;
      }
      return a.submittedAt.localeCompare(b.submittedAt);
    });
    const best = sortedBest[0];

    entries.push({
      studentName: latest.studentName,
      bestScore: best.score,
      bestCorrectCount: best.correctCount,
      bestTotalCount: best.totalCount,
      bestDurationSeconds: best.durationSeconds,
      bestBadge: best.badge,
      latestScore: latest.score,
      latestCorrectCount: latest.correctCount,
      latestWrongCount: latest.wrongCount,
      latestSubmittedAt: latest.submittedAt,
      attemptCount: list.length,
    });
  }

  return entries.sort((a, b) => {
    if (b.bestScore !== a.bestScore) return b.bestScore - a.bestScore;
    if (a.bestDurationSeconds !== b.bestDurationSeconds) {
      return a.bestDurationSeconds - b.bestDurationSeconds;
    }
    return a.studentName.localeCompare(b.studentName, 'vi');
  });
}

export interface StudentQuizProgressRow {
  studentName: string;
  completed: boolean;
  attemptCount: number;
  latestScore: number | null;
  bestScore: number | null;
  latestCorrectCount: number;
  latestWrongCount: number;
  latestTotalCount: number;
  bestDurationSeconds: number | null;
  bestBadge: ReviewBadgeId | null;
  latestSubmittedAt: string | null;
}

export function buildTeacherStudentProgress(
  roster: StudentRecord[],
  attempts: ReviewQuizAttempt[],
  quizId: string
): StudentQuizProgressRow[] {
  const leaderboard = buildQuizLeaderboard(attempts, quizId);
  const byNormName = new Map<string, ReviewLeaderboardEntry>();
  for (const entry of leaderboard) {
    byNormName.set(entry.studentName.trim().toLowerCase(), entry);
  }

  const seen = new Set<string>();
  const rows: StudentQuizProgressRow[] = [];

  for (const st of roster) {
    const key = st.name.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const stats = byNormName.get(key);
    if (stats) {
      rows.push({
        studentName: st.name,
        completed: true,
        attemptCount: stats.attemptCount,
        latestScore: stats.latestScore,
        bestScore: stats.bestScore,
        latestCorrectCount: stats.latestCorrectCount,
        latestWrongCount: stats.latestWrongCount,
        latestTotalCount: stats.latestCorrectCount + stats.latestWrongCount,
        bestDurationSeconds: stats.bestDurationSeconds,
        bestBadge: stats.bestBadge,
        latestSubmittedAt: stats.latestSubmittedAt,
      });
    } else {
      rows.push({
        studentName: st.name,
        completed: false,
        attemptCount: 0,
        latestScore: null,
        bestScore: null,
        latestCorrectCount: 0,
        latestWrongCount: 0,
        latestTotalCount: 0,
        bestDurationSeconds: null,
        bestBadge: null,
        latestSubmittedAt: null,
      });
    }
  }

  // Include any student who submitted a quiz but is no longer in roster
  for (const entry of leaderboard) {
    const key = entry.studentName.trim().toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({
      studentName: entry.studentName,
      completed: true,
      attemptCount: entry.attemptCount,
      latestScore: entry.latestScore,
      bestScore: entry.bestScore,
      latestCorrectCount: entry.latestCorrectCount,
      latestWrongCount: entry.latestWrongCount,
      latestTotalCount: entry.latestCorrectCount + entry.latestWrongCount,
      bestDurationSeconds: entry.bestDurationSeconds,
      bestBadge: entry.bestBadge,
      latestSubmittedAt: entry.latestSubmittedAt,
    });
  }

  return rows.sort((a, b) => {
    if (a.completed !== b.completed) return a.completed ? -1 : 1;
    if ((b.bestScore ?? -1) !== (a.bestScore ?? -1)) {
      return (b.bestScore ?? -1) - (a.bestScore ?? -1);
    }
    return a.studentName.localeCompare(b.studentName, 'vi');
  });
}

export interface MissedQuestionStat {
  questionId: string;
  prompt: string;
  topic: string;
  level: 1 | 2 | 3;
  totalAttempts: number;
  wrongCount: number;
  wrongRate: number;
}

export function buildMostMissedQuestionStats(
  questions: ReviewQuizQuestion[],
  attempts: ReviewQuizAttempt[],
  quizId: string
): MissedQuestionStat[] {
  const quizAttempts = attempts.filter((a) => a.quizId === quizId);
  const statsMap = new Map<string, { total: number; wrong: number }>();

  for (const att of quizAttempts) {
    if (Array.isArray(att.questionOutcomes) && att.questionOutcomes.length > 0) {
      for (const outcome of att.questionOutcomes) {
        const cur = statsMap.get(outcome.questionId) ?? { total: 0, wrong: 0 };
        cur.total += 1;
        if (!outcome.isCorrect) cur.wrong += 1;
        statsMap.set(outcome.questionId, cur);
      }
    } else if (Array.isArray(att.wrongQuestionIds)) {
      for (const qId of att.wrongQuestionIds) {
        const cur = statsMap.get(qId) ?? { total: 0, wrong: 0 };
        cur.total += 1;
        cur.wrong += 1;
        statsMap.set(qId, cur);
      }
    }
  }

  return questions
    .map((q) => {
      const s = statsMap.get(q.id) ?? { total: 0, wrong: 0 };
      const wrongRate = s.total > 0 ? Math.round((s.wrong / s.total) * 100) : 0;
      return {
        questionId: q.id,
        prompt: q.prompt,
        topic: q.topic,
        level: q.level,
        totalAttempts: s.total,
        wrongCount: s.wrong,
        wrongRate,
      };
    })
    .filter((item) => item.wrongCount > 0)
    .sort((a, b) => {
      if (b.wrongCount !== a.wrongCount) return b.wrongCount - a.wrongCount;
      return b.wrongRate - a.wrongRate;
    });
}
