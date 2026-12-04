import {
  ArrowLeft,
  ArrowRight,
  Award,
  CheckCircle2,
  Clock,
  Loader2,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trophy,
  Volume2,
  VolumeX,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ASSETS } from '../data/classroomSeed';
import type { ReviewQuizSummary } from '../types/classroom';
import {
  checkStudentReviewAnswer,
  startStudentReviewQuiz,
  submitStudentReviewQuiz,
  type QuizSessionStartResult,
  type QuizSingleCheckResult,
  type QuizSubmitGradedResult,
} from '../utils/reviewQuizApi';
import {
  BADGE_META,
  formatDurationVietnamese,
} from '../utils/reviewQuizEngine';
import {
  playCelebrationSound,
  playCorrectSound,
  playWrongSound,
} from '../utils/quizSound';

interface OnlineQuizPlayerProps {
  quiz: ReviewQuizSummary;
  studentName: string;
  initialRetryQuestionIds?: string[];
  onClose: () => void;
  onViewLeaderboard: (quizId: string) => void;
}

const OPTION_LABELS = ['A', 'B', 'C', 'D'] as const;

const LEVEL_STYLES: Record<1 | 2 | 3, { label: string; cls: string }> = {
  1: { label: 'Mức 1 · Nhận biết', cls: 'bg-emerald-100 text-emerald-800' },
  2: { label: 'Mức 2 · Thông hiểu', cls: 'bg-amber-100 text-amber-900' },
  3: { label: 'Mức 3 · Vận dụng', cls: 'bg-rose-100 text-rose-800' },
};

export function OnlineQuizPlayer({
  quiz,
  studentName,
  initialRetryQuestionIds,
  onClose,
  onViewLeaderboard,
}: OnlineQuizPlayerProps) {
  const [session, setSession] = useState<QuizSessionStartResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [currentIdx, setCurrentIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkResult, setCheckResult] = useState<QuizSingleCheckResult | null>(null);
  const [liveCorrectCount, setLiveCorrectCount] = useState(0);

  const [submitting, setSubmitting] = useState(false);
  const [finalResult, setFinalResult] = useState<QuizSubmitGradedResult | null>(null);

  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [muted, setMuted] = useState(false);

  const initSession = useCallback(
    async (retryIds?: string[]) => {
      setLoading(true);
      setError('');
      setSession(null);
      setCurrentIdx(0);
      setAnswers({});
      setSelectedIndex(null);
      setCheckResult(null);
      setLiveCorrectCount(0);
      setFinalResult(null);
      setElapsedSeconds(0);

      try {
        const started = await startStudentReviewQuiz({
          quizId: quiz.id,
          studentName,
          retryQuestionIds: retryIds,
        });
        setSession(started);
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Không thể mở đề ôn tập lúc này.'
        );
      } finally {
        setLoading(false);
      }
    },
    [quiz.id, studentName]
  );

  useEffect(() => {
    void initSession(initialRetryQuestionIds);
  }, [initSession, initialRetryQuestionIds]);

  useEffect(() => {
    if (!session || finalResult) return;
    const timer = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [session, finalResult]);

  const handleSelectOption = async (optionIdx: number) => {
    if (!session || selectedIndex !== null || checking) return;
    const currentQ = session.questions[currentIdx];
    if (!currentQ) return;

    setSelectedIndex(optionIdx);
    setChecking(true);
    setAnswers((prev) => ({ ...prev, [currentQ.id]: optionIdx }));

    try {
      const checked = await checkStudentReviewAnswer({
        attemptToken: session.attemptToken,
        questionId: currentQ.id,
        selectedIndex: optionIdx,
      });
      setCheckResult(checked);
      if (checked.isCorrect) {
        setLiveCorrectCount((prev) => prev + 1);
        playCorrectSound(muted);
      } else {
        playWrongSound(muted);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Không thể kiểm tra câu trả lời.'
      );
      setSelectedIndex(null);
    } finally {
      setChecking(false);
    }
  };

  const handleNextOrSubmit = async () => {
    if (!session || selectedIndex === null || !checkResult) return;

    if (currentIdx + 1 < session.questions.length) {
      setCurrentIdx((prev) => prev + 1);
      setSelectedIndex(null);
      setCheckResult(null);
      return;
    }

    setSubmitting(true);
    setError('');
    try {
      const graded = await submitStudentReviewQuiz({
        attemptToken: session.attemptToken,
        answers,
      });
      setFinalResult(graded);
      playCelebrationSound(muted);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Không thể nộp bài lúc này. Con thử lại nhé!'
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-[780px] px-4 py-10">
        <div className="glass-panel flex flex-col items-center justify-center rounded-[2rem] px-6 py-12 text-center">
          <img
            src={ASSETS.thoMayMascot}
            alt="Thỏ Mây đang chuẩn bị đề"
            referrerPolicy="no-referrer"
            className="h-24 w-auto animate-bounce object-contain"
          />
          <div className="mt-4 flex items-center gap-2 text-base font-extrabold text-[#4f1d4b]">
            <Loader2 className="h-5 w-5 animate-spin text-[#7d26c9]" />
            <span>Thỏ Mây đang chuẩn bị đề ôn tập cho {studentName}...</span>
          </div>
        </div>
      </div>
    );
  }

  if (error && !session) {
    return (
      <div className="mx-auto max-w-[780px] px-4 py-8">
        <div className="glass-panel rounded-[2rem] p-6 text-center">
          <p className="text-base font-extrabold text-rose-700">{error}</p>
          <div className="mt-5 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={() => void initSession(initialRetryQuestionIds)}
              className="btn-violet cursor-pointer rounded-2xl px-6 py-2.5 text-sm font-extrabold"
            >
              Thử lại
            </button>
            <button
              type="button"
              onClick={onClose}
              className="cursor-pointer rounded-2xl bg-white px-6 py-2.5 text-sm font-extrabold text-[#4f1d4b] shadow-xs hover:bg-purple-50"
            >
              Quay lại môn học
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (finalResult) {
    const badgeInfo = BADGE_META[finalResult.badge];
    const hasWrong = finalResult.wrongQuestionIds.length > 0;

    return (
      <div className="mx-auto max-w-[820px] px-3.5 pt-4 pb-12 sm:px-5">
        <section className="glass-panel relative overflow-hidden rounded-[2rem] p-6 text-center sm:p-9">
          <div className="flex flex-col items-center">
            <img
              src={ASSETS.thoMayMascot}
              alt="Thỏ Mây chúc mừng"
              referrerPolicy="no-referrer"
              className="sticker-shadow h-24 w-auto object-contain sm:h-28"
            />
            <span
              className={`mt-3 inline-flex items-center gap-1.5 rounded-full border px-4 py-1.5 text-sm font-extrabold shadow-xs ${badgeInfo.colorClass}`}
            >
              <span aria-hidden="true">{badgeInfo.emoji}</span>
              <span>{badgeInfo.label}</span>
            </span>

            <h2 className="font-display mt-3 text-2xl font-extrabold text-[#4f1d4b] sm:text-3xl">
              {finalResult.isWrongReviewMode
                ? 'Con đã ôn lại các câu sai xong rồi!'
                : finalResult.score >= 8
                  ? 'Tuyệt vời lắm, con làm bài xuất sắc!'
                  : 'Cố gắng rất tốt! Con tiếp tục luyện tập nhé!'}
            </h2>
            <p className="mt-1 text-sm font-bold text-[#6b4869]">
              {finalResult.studentName} · {finalResult.quizTitle}
            </p>
          </div>

          <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-2xl border border-purple-200/80 bg-white/85 p-4 shadow-xs">
              <p className="text-xs font-bold text-[#6b4869]">Điểm số</p>
              <p className="font-display mt-1 text-3xl font-extrabold text-[#7d26c9] tabular-nums">
                {finalResult.score}/10
              </p>
            </div>
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/85 p-4 shadow-xs">
              <p className="text-xs font-bold text-emerald-700">Câu đúng</p>
              <p className="font-display mt-1 text-3xl font-extrabold text-emerald-700 tabular-nums">
                {finalResult.correctCount}
              </p>
            </div>
            <div className="rounded-2xl border border-rose-200 bg-rose-50/85 p-4 shadow-xs">
              <p className="text-xs font-bold text-rose-700">Câu sai</p>
              <p className="font-display mt-1 text-3xl font-extrabold text-rose-700 tabular-nums">
                {finalResult.wrongCount}
              </p>
            </div>
            <div className="rounded-2xl border border-amber-200 bg-amber-50/85 p-4 shadow-xs">
              <p className="text-xs font-bold text-amber-800">Thời gian</p>
              <p className="font-display mt-1 text-lg font-extrabold text-amber-900 tabular-nums sm:text-xl">
                {formatDurationVietnamese(finalResult.durationSeconds)}
              </p>
            </div>
          </div>

          <p className="mt-4 text-xs font-extrabold text-emerald-700">
            {finalResult.isWrongReviewMode
              ? '✓ Chế độ ôn câu sai không làm thay đổi điểm cao nhất của con trên bảng xếp hạng.'
              : '✓ Hệ thống máy chủ đã chấm điểm và lưu vào lịch sử làm bài (không ghi đè kết quả cũ).'}
          </p>

          <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
            {hasWrong && (
              <button
                type="button"
                onClick={() => void initSession(finalResult.wrongQuestionIds)}
                className="inline-flex min-h-[46px] cursor-pointer items-center gap-2 rounded-2xl border-2 border-amber-400 bg-amber-400 px-5 py-2.5 text-sm font-extrabold text-[#4f1d4b] shadow-sm transition-transform hover:-translate-y-0.5 hover:bg-amber-300"
              >
                <RefreshCw className="h-4 w-4" />
                <span>Ôn lại các câu sai ({finalResult.wrongQuestionIds.length} câu)</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void initSession(undefined)}
              className="btn-violet inline-flex min-h-[46px] cursor-pointer items-center gap-2 rounded-2xl px-6 py-2.5 text-sm font-extrabold"
            >
              <RotateCcw className="h-4 w-4" />
              <span>Làm lại toàn bộ đề</span>
            </button>

            <button
              type="button"
              onClick={() => onViewLeaderboard(quiz.id)}
              className="inline-flex min-h-[46px] cursor-pointer items-center gap-2 rounded-2xl border border-purple-200 bg-white px-5 py-2.5 text-sm font-extrabold text-[#5b2358] shadow-xs hover:bg-purple-50"
            >
              <Trophy className="h-4 w-4 text-amber-500" />
              <span>Bảng xếp hạng &amp; Top 3</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="inline-flex min-h-[46px] cursor-pointer items-center gap-1.5 rounded-2xl bg-white/75 px-5 py-2.5 text-sm font-extrabold text-[#6b4869] hover:bg-white"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>Quay lại</span>
            </button>
          </div>
        </section>
      </div>
    );
  }

  if (!session) return null;

  const currentQ = session.questions[currentIdx];
  const progressPct = Math.round(((currentIdx + 1) / session.questions.length) * 100);
  const levelInfo = LEVEL_STYLES[currentQ.level] ?? LEVEL_STYLES[1];

  return (
    <div className="mx-auto max-w-[820px] px-3.5 pt-4 pb-12 sm:px-5">
      {/* Top controls */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <button
          type="button"
          onClick={onClose}
          className="inline-flex min-h-[42px] cursor-pointer items-center gap-1.5 rounded-full bg-white/80 px-4 py-1.5 text-xs font-extrabold text-[#62335f] shadow-xs hover:bg-white sm:text-sm"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Thoát đề</span>
        </button>

        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/85 px-3.5 py-1.5 text-xs font-extrabold text-[#4f1d4b] shadow-xs tabular-nums">
            <Clock className="h-3.5 w-3.5 text-[#7d26c9]" />
            {formatDurationVietnamese(elapsedSeconds)}
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100/90 px-3 py-1.5 text-xs font-extrabold text-emerald-800 tabular-nums">
            <Award className="h-3.5 w-3.5" />
            Đúng: {liveCorrectCount}
          </span>
          <button
            type="button"
            onClick={() => setMuted((prev) => !prev)}
            aria-label={muted ? 'Bật âm thanh' : 'Tắt âm thanh'}
            className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-full bg-white/85 text-[#5b2358] shadow-xs hover:bg-white"
          >
            {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {/* Progress Bar */}
      <div className="mt-4">
        <div className="flex items-center justify-between text-xs font-extrabold text-[#4f1d4b]">
          <span>
            {session.isWrongReviewMode ? '🔁 Ôn lại câu sai · ' : ''}
            {session.quizTitle}
          </span>
          <span className="tabular-nums">
            Câu {currentIdx + 1} / {session.questions.length} ({progressPct}%)
          </span>
        </div>
        <div className="mt-1.5 h-3.5 w-full overflow-hidden rounded-full bg-white/75 p-0.5 shadow-inner">
          <div
            className="h-full rounded-full bg-gradient-to-r from-[#ff6db3] via-[#9333ea] to-[#6366f1] transition-all duration-500 ease-out"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>

      {/* Question Card */}
      <section className="glass-panel mt-5 rounded-[2rem] p-5 sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`rounded-full px-3 py-1 text-xs font-extrabold ${levelInfo.cls}`}>
              {levelInfo.label}
            </span>
            {currentQ.topic && (
              <span className="rounded-full bg-purple-100/90 px-3 py-1 text-xs font-bold text-[#62335f]">
                {currentQ.topic}
              </span>
            )}
          </div>
          <span className="text-xs font-extrabold text-[#7d26c9]">
            Học sinh: {studentName}
          </span>
        </div>

        <h2 className="font-display mt-5 text-xl leading-snug font-extrabold text-[#4f1d4b] sm:text-2xl">
          Câu {currentIdx + 1}: {currentQ.prompt}
        </h2>

        {currentQ.promptImage && (
          <div className="mt-4 flex justify-center">
            <img
              src={currentQ.promptImage}
              alt={`Hình ảnh minh họa câu ${currentIdx + 1}`}
              className="max-h-60 w-auto max-w-full rounded-2xl border border-purple-100 bg-white/95 object-contain p-2 shadow-xs"
            />
          </div>
        )}

        {error && (
          <p role="alert" className="mt-3 rounded-xl bg-rose-50 px-4 py-2 text-xs font-bold text-rose-700">
            {error}
          </p>
        )}

        {(() => {
          const hasImageOptions = Boolean(currentQ.optionImages?.some(Boolean));
          const gridClass =
            hasImageOptions && currentQ.options.length === 3
              ? 'mt-6 grid grid-cols-1 gap-3.5 sm:grid-cols-3'
              : 'mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2';

          return (
            <div className={gridClass}>
              {currentQ.options.map((optText, idx) => {
                const letter = OPTION_LABELS[idx] ?? String(idx + 1);
                const optImage = currentQ.optionImages?.[idx] ?? '';
                const isPicked = selectedIndex === idx;
                const isAnswered = checkResult !== null;
                const isCorrectOption = isAnswered && checkResult.correctIndex === idx;

                let cardStyle =
                  'border-white/95 bg-white/85 text-[#4f1d4b] hover:-translate-y-0.5 hover:border-purple-400 hover:bg-white';
                let badgeStyle = 'bg-purple-100 text-[#62335f]';

                if (isAnswered) {
                  if (isCorrectOption) {
                    cardStyle =
                      'border-emerald-500 bg-emerald-500 text-white shadow-lg scale-[1.01]';
                    badgeStyle = 'bg-white/25 text-white';
                  } else if (isPicked) {
                    cardStyle = 'border-rose-500 bg-rose-500 text-white shadow-md';
                    badgeStyle = 'bg-white/25 text-white';
                  } else {
                    cardStyle = 'border-white/50 bg-white/55 text-[#7d4e78] opacity-65';
                  }
                } else if (isPicked && checking) {
                  cardStyle = 'border-purple-500 bg-purple-100 text-[#4f1d4b]';
                }

                if (hasImageOptions) {
                  return (
                    <button
                      key={`${currentQ.id}-opt-${idx}`}
                      type="button"
                      disabled={selectedIndex !== null || checking}
                      onClick={() => void handleSelectOption(idx)}
                      aria-label={
                        optText
                          ? `Phương án ${letter}: ${optText}`
                          : `Phương án ${letter} bằng hình ảnh`
                      }
                      className={`flex cursor-pointer flex-col items-stretch gap-2.5 rounded-2xl border-2 p-3 text-left transition-all duration-200 disabled:cursor-default ${cardStyle}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-sm font-extrabold ${badgeStyle}`}
                        >
                          {letter}
                        </span>
                        {isAnswered && isCorrectOption && (
                          <CheckCircle2 className="h-5 w-5 shrink-0 text-white" />
                        )}
                        {isAnswered && isPicked && !isCorrectOption && (
                          <XCircle className="h-5 w-5 shrink-0 text-white" />
                        )}
                      </div>

                      {optImage ? (
                        <div className="flex h-36 w-full items-center justify-center overflow-hidden rounded-xl bg-white p-2 shadow-inner sm:h-40">
                          <img
                            src={optImage}
                            alt={optText || `Hình ảnh đáp án ${letter}`}
                            className="max-h-full max-w-full object-contain"
                          />
                        </div>
                      ) : null}

                      {optText && (
                        <span className="text-center text-sm leading-snug font-extrabold sm:text-base">
                          {optText}
                        </span>
                      )}
                    </button>
                  );
                }

                return (
                  <button
                    key={`${currentQ.id}-opt-${idx}`}
                    type="button"
                    disabled={selectedIndex !== null || checking}
                    onClick={() => void handleSelectOption(idx)}
                    className={`flex min-h-[60px] cursor-pointer items-center gap-3 rounded-2xl border-2 px-4 py-3.5 text-left transition-all duration-200 disabled:cursor-default ${cardStyle}`}
                  >
                    <span
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-base font-extrabold ${badgeStyle}`}
                    >
                      {letter}
                    </span>
                    <span className="flex-1 text-base leading-snug font-extrabold">
                      {optText}
                    </span>
                    {isAnswered && isCorrectOption && (
                      <CheckCircle2 className="h-5 w-5 shrink-0 text-white" />
                    )}
                    {isAnswered && isPicked && !isCorrectOption && (
                      <XCircle className="h-5 w-5 shrink-0 text-white" />
                    )}
                  </button>
                );
              })}
            </div>
          );
        })()}

        {/* Immediate feedback & next button */}
        {checkResult && (
          <div
            className={`mt-6 flex flex-col items-start justify-between gap-4 rounded-2xl border-2 p-4 sm:flex-row sm:items-center ${
              checkResult.isCorrect
                ? 'border-emerald-300 bg-emerald-50/95 text-emerald-900'
                : 'border-rose-300 bg-rose-50/95 text-rose-900'
            }`}
          >
            <div className="flex items-start gap-3">
              <div className="mt-0.5 shrink-0">
                {checkResult.isCorrect ? (
                  <Sparkles className="h-6 w-6 text-emerald-600" />
                ) : (
                  <XCircle className="h-6 w-6 text-rose-600" />
                )}
              </div>
              <div>
                <p className="text-sm font-extrabold sm:text-base">
                  {checkResult.isCorrect
                    ? 'Chính xác! Thỏ Mây khen con giỏi lắm! 🌟'
                    : `Chưa đúng rồi! Đáp án đúng là ${OPTION_LABELS[checkResult.correctIndex] ?? 'A'}.`}
                </p>
                {checkResult.explanation && (
                  <p className="mt-1 text-xs font-semibold opacity-90 sm:text-sm">
                    💡 {checkResult.explanation}
                  </p>
                )}
              </div>
            </div>

            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleNextOrSubmit()}
              className="btn-violet inline-flex min-h-[46px] w-full shrink-0 cursor-pointer items-center justify-center gap-2 rounded-2xl px-6 py-2.5 text-sm font-extrabold sm:w-auto"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Đang chấm điểm...</span>
                </>
              ) : currentIdx + 1 < session.questions.length ? (
                <>
                  <span>Câu tiếp theo</span>
                  <ArrowRight className="h-4 w-4" />
                </>
              ) : (
                <>
                  <span>Nộp bài &amp; Xem điểm</span>
                  <Award className="h-4 w-4" />
                </>
              )}
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
