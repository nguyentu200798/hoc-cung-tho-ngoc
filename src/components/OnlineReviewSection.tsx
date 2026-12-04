import {
  Award,
  ExternalLink,
  Link2,
  Play,
  RefreshCw,
  Shuffle,
  Sparkles,
  Trophy,
  UserCheck,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type {
  ReviewAssignmentLink,
  ReviewQuizAttempt,
  ReviewQuizSummary,
  SubjectItem,
} from '../types/classroom';
import {
  BADGE_META,
  buildQuizLeaderboard,
  formatDurationVietnamese,
} from '../utils/reviewQuizEngine';
import { OnlineQuizPlayer } from './OnlineQuizPlayer';

interface OnlineReviewSectionProps {
  subject: SubjectItem;
  quizzes: ReviewQuizSummary[];
  attempts: ReviewQuizAttempt[];
  reviewLinks: ReviewAssignmentLink[];
  currentStudentName: string;
  onOpenStudentPicker: () => void;
}

export function OnlineReviewSection({
  subject,
  quizzes,
  attempts,
  reviewLinks,
  currentStudentName,
  onOpenStudentPicker,
}: OnlineReviewSectionProps) {
  const [activeQuiz, setActiveQuiz] = useState<ReviewQuizSummary | null>(null);
  const [retryIds, setRetryIds] = useState<string[] | undefined>(undefined);
  const [leaderboardQuizId, setLeaderboardQuizId] = useState<string | null>(null);

  const publishedQuizzes = useMemo(
    () => quizzes.filter((q) => q.subjectId === subject.id && q.published),
    [quizzes, subject.id]
  );

  const subjectLinks = useMemo(
    () => reviewLinks.filter((l) => l.subjectId === subject.id),
    [reviewLinks, subject.id]
  );

  const effectiveLeaderboardQuizId =
    leaderboardQuizId && publishedQuizzes.some((q) => q.id === leaderboardQuizId)
      ? leaderboardQuizId
      : publishedQuizzes[0]?.id ?? null;

  const leaderboardQuiz =
    publishedQuizzes.find((q) => q.id === effectiveLeaderboardQuizId) ?? null;

  const leaderboardEntries = useMemo(
    () =>
      effectiveLeaderboardQuizId
        ? buildQuizLeaderboard(attempts, effectiveLeaderboardQuizId)
        : [],
    [attempts, effectiveLeaderboardQuizId]
  );

  const top3 = leaderboardEntries.slice(0, 3);

  const handleStartQuiz = (quiz: ReviewQuizSummary, wrongIds?: string[]) => {
    if (!currentStudentName.trim()) {
      onOpenStudentPicker();
      return;
    }
    setRetryIds(wrongIds && wrongIds.length > 0 ? wrongIds : undefined);
    setActiveQuiz(quiz);
  };

  if (activeQuiz && currentStudentName) {
    return (
      <OnlineQuizPlayer
        quiz={activeQuiz}
        studentName={currentStudentName}
        initialRetryQuestionIds={retryIds}
        onClose={() => {
          setActiveQuiz(null);
          setRetryIds(undefined);
        }}
        onViewLeaderboard={(qId) => {
          setActiveQuiz(null);
          setRetryIds(undefined);
          setLeaderboardQuizId(qId);
        }}
      />
    );
  }

  return (
    <div className="mt-6 space-y-6">
      {/* Student Identity Strip — Choose from roster, no signup/login */}
      <div className="glass-panel flex flex-wrap items-center justify-between gap-3 rounded-3xl px-5 py-4">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-purple-100 text-[#7d26c9]">
            <UserCheck className="h-5 w-5" />
          </div>
          <div>
            {currentStudentName ? (
              <>
                <p className="text-sm font-extrabold text-[#4f1d4b]">
                  Bạn nhỏ đang ôn tập:{' '}
                  <span className="text-[#7d26c9]">{currentStudentName}</span>
                </p>
                <p className="text-xs font-semibold text-[#6b4869]">
                  Không cần đăng ký hay mật khẩu — chọn đề bên dưới để bắt đầu làm bài ngay!
                </p>
              </>
            ) : (
              <>
                <p className="text-sm font-extrabold text-[#4f1d4b]">
                  Chọn tên của con trong danh sách lớp 3.17
                </p>
                <p className="text-xs font-semibold text-[#6b4869]">
                  Chỉ cần chọn đúng tên mình là có thể làm bài và ghi danh lên Top 3!
                </p>
              </>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenStudentPicker}
          className="btn-violet min-h-[42px] cursor-pointer rounded-2xl px-4 py-2 text-xs font-extrabold sm:text-sm"
        >
          {currentStudentName ? 'Đổi tên học sinh' : 'Chọn tên ngay →'}
        </button>
      </div>

      {/* Teacher-Assigned External Review Links */}
      {subjectLinks.length > 0 && (
        <section className="glass-panel rounded-3xl p-5 sm:p-6">
          <h2 className="flex items-center gap-2 font-display text-lg font-extrabold text-[#4f1d4b] sm:text-xl">
            <Link2 className="h-5 w-5 text-[#7d26c9]" />
            <span>Bài ôn tập cô giao qua đường link · External Review Links</span>
          </h2>
          <p className="mt-1 text-xs font-semibold text-[#6b4869]">
            Bấm vào thẻ bên dưới để chuyển sang trang ôn tập do cô Tú giao cho môn {subject.name}.
          </p>

          <div className="mt-4 grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            {subjectLinks.map((link) => (
              <div
                key={link.id}
                className="flex flex-col justify-between gap-3 rounded-2xl border border-purple-200/80 bg-white/85 p-4 shadow-xs transition-all hover:-translate-y-0.5 hover:shadow-md"
              >
                <div>
                  <h3 className="font-display text-base font-extrabold text-[#4f1d4b]">
                    {link.title}
                  </h3>
                  {link.note && (
                    <p className="mt-1 text-xs font-semibold text-[#6b4869]">{link.note}</p>
                  )}
                  <p className="mt-1.5 truncate text-[11px] font-bold text-[#7d26c9]/80">
                    {link.url}
                  </p>
                </div>

                <a
                  href={link.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn-violet inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-extrabold sm:text-sm"
                >
                  <span>Mở link tham gia ôn tập</span>
                  <ExternalLink className="h-4 w-4" />
                </a>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Published Online Review Quizzes */}
      <section className="glass-panel rounded-3xl p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 font-display text-lg font-extrabold text-[#4f1d4b] sm:text-xl">
              <Sparkles className="h-5 w-5 text-[#7d26c9]" />
              <span>Đề ôn tập trực tuyến · Môn {subject.name}</span>
            </h2>
            <p className="mt-0.5 text-xs font-semibold text-[#6b4869]">
              Làm bài trực tiếp, có âm thanh đúng/sai, tự động chấm điểm và lưu điểm cao nhất lên bảng xếp hạng.
            </p>
          </div>
        </div>

        {publishedQuizzes.length === 0 ? (
          <div className="mt-4 rounded-2xl border border-dashed border-purple-300 bg-white/65 px-5 py-7 text-center">
            <p className="text-sm font-extrabold text-[#4f1d4b]">
              Chưa có đề ôn tập trực tuyến nào được công bố cho môn {subject.name}.
            </p>
            <p className="mt-1 text-xs font-semibold text-[#6b4869]">
              Cô Tú có thể vào mục Giáo viên → Ôn tập trực tuyến để tạo đề mới hoặc nhập nhanh từ Word / Excel nhé!
            </p>
          </div>
        ) : (
          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
            {publishedQuizzes.map((quiz) => {
              const quizAttempts = attempts.filter((a) => a.quizId === quiz.id);
              const myAttempts = currentStudentName
                ? quizAttempts
                    .filter(
                      (a) =>
                        a.studentName.trim().toLowerCase() ===
                        currentStudentName.trim().toLowerCase()
                    )
                    .sort((a, b) => b.submittedAt.localeCompare(a.submittedAt))
                : [];
              const bestMine =
                myAttempts.length > 0
                  ? [...myAttempts].sort((a, b) => b.score - a.score)[0]
                  : null;
              const latestMine = myAttempts[0] ?? null;

              return (
                <article
                  key={quiz.id}
                  className="flex flex-col justify-between rounded-3xl border border-white/95 bg-white/85 p-5 shadow-sm transition-all hover:shadow-md"
                >
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="rounded-full bg-purple-100 px-3 py-1 text-[11px] font-extrabold text-[#62335f]">
                        {quiz.topic || 'Ôn tập'}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-extrabold text-amber-800 tabular-nums">
                        {quiz.mode === 'random' ? (
                          <>
                            <Shuffle className="h-3 w-3" />
                            Bốc {quiz.questionCount}/{quiz.totalQuestions} câu
                          </>
                        ) : (
                          <>{quiz.totalQuestions} câu hỏi</>
                        )}
                      </span>
                    </div>

                    <h3 className="font-display mt-3 text-lg font-extrabold text-[#4f1d4b]">
                      {quiz.title}
                    </h3>
                    {quiz.description && (
                      <p className="mt-1 text-xs font-semibold text-[#6b4869]">
                        {quiz.description}
                      </p>
                    )}

                    <div className="mt-3 flex flex-wrap gap-1.5 text-[11px] font-bold">
                      {quiz.level1Count > 0 && (
                        <span className="rounded-lg bg-emerald-50 px-2 py-0.5 text-emerald-800">
                          Mức 1: {quiz.level1Count}
                        </span>
                      )}
                      {quiz.level2Count > 0 && (
                        <span className="rounded-lg bg-amber-50 px-2 py-0.5 text-amber-800">
                          Mức 2: {quiz.level2Count}
                        </span>
                      )}
                      {quiz.level3Count > 0 && (
                        <span className="rounded-lg bg-rose-50 px-2 py-0.5 text-rose-800">
                          Mức 3: {quiz.level3Count}
                        </span>
                      )}
                      <span className="rounded-lg bg-purple-50 px-2 py-0.5 text-[#62335f] tabular-nums">
                        {quizAttempts.length} lượt làm
                      </span>
                    </div>

                    {bestMine && (
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-200 bg-emerald-50/80 px-3.5 py-2 text-xs font-extrabold text-emerald-900">
                        <span>
                          {BADGE_META[bestMine.badge].emoji} Điểm cao nhất của con:{' '}
                          <span className="tabular-nums">{bestMine.score}/10</span>
                        </span>
                        <span className="text-[11px] font-bold opacity-85 tabular-nums">
                          {myAttempts.length} lần làm
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleStartQuiz(quiz)}
                      className="btn-violet inline-flex min-h-[44px] flex-1 cursor-pointer items-center justify-center gap-2 rounded-2xl px-4 py-2 text-sm font-extrabold"
                    >
                      <Play className="h-4 w-4 fill-current" />
                      <span>{bestMine ? 'Làm lại đề này' : 'Bắt đầu làm bài'}</span>
                    </button>

                    {latestMine && latestMine.wrongQuestionIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => handleStartQuiz(quiz, latestMine.wrongQuestionIds)}
                        className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-2xl border border-amber-300 bg-amber-100 px-3.5 py-2 text-xs font-extrabold text-amber-900 hover:bg-amber-200"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        <span>Ôn {latestMine.wrongQuestionIds.length} câu sai</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setLeaderboardQuizId(quiz.id)}
                      className={`inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-2xl border px-3.5 py-2 text-xs font-extrabold transition-colors ${
                        effectiveLeaderboardQuizId === quiz.id
                          ? 'border-purple-400 bg-purple-100 text-[#4f1d4b]'
                          : 'border-purple-200 bg-white text-[#62335f] hover:bg-purple-50'
                      }`}
                    >
                      <Trophy className="h-3.5 w-3.5 text-amber-500" />
                      <span>Top 3</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Leaderboard, Badges & Top 3 Podium */}
      {leaderboardQuiz && (
        <section className="glass-panel rounded-3xl p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 font-display text-lg font-extrabold text-[#4f1d4b] sm:text-xl">
                <Trophy className="h-5 w-5 text-amber-500" />
                <span>Bảng xếp hạng &amp; Vinh danh Top 3</span>
              </h2>
              <p className="mt-0.5 text-xs font-semibold text-[#6b4869]">
                Xếp hạng theo điểm cao nhất của mỗi bạn · Đề:{' '}
                <strong className="text-[#4f1d4b]">{leaderboardQuiz.title}</strong>
              </p>
            </div>

            {publishedQuizzes.length > 1 && (
              <select
                aria-label="Chọn đề để xem bảng xếp hạng"
                value={leaderboardQuiz.id}
                onChange={(e) => setLeaderboardQuizId(e.target.value)}
                className="rounded-xl border border-purple-200 bg-white px-3 py-2 text-xs font-extrabold text-[#4f1d4b]"
              >
                {publishedQuizzes.map((q) => (
                  <option key={q.id} value={q.id}>
                    {q.title}
                  </option>
                ))}
              </select>
            )}
          </div>

          {leaderboardEntries.length === 0 ? (
            <p className="mt-4 rounded-2xl bg-white/70 px-4 py-5 text-center text-sm font-bold text-[#6b4869]">
              Chưa có bạn nào hoàn thành đề này. Hãy là người đầu tiên ghi danh lên Top 3 nhé!
            </p>
          ) : (
            <>
              {/* Top 3 Vinh danh Podium */}
              <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
                {top3.map((entry, idx) => {
                  const medal = idx === 0 ? '🥇' : idx === 1 ? '🥈' : '🥉';
                  const rankTitle =
                    idx === 0 ? 'Hạng Nhất' : idx === 1 ? 'Hạng Nhì' : 'Hạng Ba';
                  const cardTone =
                    idx === 0
                      ? 'border-amber-300 bg-gradient-to-b from-amber-50 to-white ring-2 ring-amber-200'
                      : idx === 1
                        ? 'border-slate-300 bg-gradient-to-b from-slate-50 to-white'
                        : 'border-orange-200 bg-gradient-to-b from-orange-50 to-white';
                  const badge = BADGE_META[entry.bestBadge];

                  return (
                    <div
                      key={entry.studentName}
                      className={`flex flex-col items-center rounded-3xl border-2 p-4 text-center shadow-sm ${cardTone}`}
                    >
                      <span className="text-3xl" aria-hidden="true">
                        {medal}
                      </span>
                      <span className="mt-1 text-[11px] font-extrabold tracking-wide text-[#7d26c9] uppercase">
                        {rankTitle}
                      </span>
                      <p className="font-display mt-1 text-base font-extrabold text-[#4f1d4b]">
                        {entry.studentName}
                      </p>
                      <p className="font-display mt-1 text-2xl font-extrabold text-[#7d26c9] tabular-nums">
                        {entry.bestScore}/10
                      </p>
                      <span
                        className={`mt-1.5 inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-extrabold ${badge.colorClass}`}
                      >
                        {badge.emoji} {badge.label.split('·')[0].trim()}
                      </span>
                      <p className="mt-1.5 text-[11px] font-semibold text-[#6b4869] tabular-nums">
                        ⏱ {formatDurationVietnamese(entry.bestDurationSeconds)} ·{' '}
                        {entry.attemptCount} lần làm
                      </p>
                    </div>
                  );
                })}
              </div>

              {/* Full Ranked Table */}
              <div className="mt-5 overflow-x-auto rounded-2xl border border-purple-100 bg-white/85">
                <table className="w-full min-w-[520px] text-left text-xs sm:text-sm">
                  <thead>
                    <tr className="border-b border-purple-100 bg-purple-50/70 text-[#5b2358]">
                      <th className="px-3.5 py-2.5 font-extrabold">Hạng</th>
                      <th className="px-3.5 py-2.5 font-extrabold">Học sinh</th>
                      <th className="px-3.5 py-2.5 font-extrabold">Điểm cao nhất</th>
                      <th className="px-3.5 py-2.5 font-extrabold">Huy hiệu</th>
                      <th className="px-3.5 py-2.5 font-extrabold">Thời gian</th>
                      <th className="px-3.5 py-2.5 font-extrabold">Số lần</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-purple-100/70">
                    {leaderboardEntries.map((entry, idx) => {
                      const isMe =
                        Boolean(currentStudentName) &&
                        entry.studentName.trim().toLowerCase() ===
                          currentStudentName.trim().toLowerCase();
                      const badge = BADGE_META[entry.bestBadge];
                      return (
                        <tr
                          key={entry.studentName}
                          className={isMe ? 'bg-amber-50/75 font-extrabold' : ''}
                        >
                          <td className="px-3.5 py-2.5 font-extrabold text-[#4f1d4b] tabular-nums">
                            {idx === 0 ? '🥇 1' : idx === 1 ? '🥈 2' : idx === 2 ? '🥉 3' : idx + 1}
                          </td>
                          <td className="px-3.5 py-2.5 font-extrabold text-[#4f1d4b]">
                            {entry.studentName}
                            {isMe && (
                              <span className="ml-1.5 rounded-full bg-purple-600 px-2 py-0.5 text-[10px] font-bold text-white">
                                Bạn
                              </span>
                            )}
                          </td>
                          <td className="px-3.5 py-2.5 font-extrabold text-[#7d26c9] tabular-nums">
                            {entry.bestScore}/10
                          </td>
                          <td className="px-3.5 py-2.5">
                            <span
                              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-bold ${badge.colorClass}`}
                            >
                              <Award className="h-3 w-3" />
                              {badge.emoji} {badge.label.split('·')[0].trim()}
                            </span>
                          </td>
                          <td className="px-3.5 py-2.5 font-semibold text-[#6b4869] tabular-nums">
                            {formatDurationVietnamese(entry.bestDurationSeconds)}
                          </td>
                          <td className="px-3.5 py-2.5 font-bold text-[#4f1d4b] tabular-nums">
                            {entry.attemptCount}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
}
