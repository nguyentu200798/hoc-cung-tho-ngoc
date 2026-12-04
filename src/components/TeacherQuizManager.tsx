import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Link2,
  Loader2,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { SUBJECTS_DATA } from '../data/classroomSeed';
import type {
  QuizDifficultyLevel,
  ReviewAssignmentLink,
  ReviewQuizAttempt,
  ReviewQuizFull,
  ReviewQuizMode,
  ReviewQuizQuestion,
  ReviewQuizSummary,
  StudentRecord,
  SubjectId,
} from '../types/classroom';
import { compressImageFileToDataUrl } from '../utils/imageCompress';
import { parseBulkQuizText } from '../utils/quizImportParser';
import {
  createTeacherReviewQuiz,
  deleteTeacherReviewQuiz,
  downloadTeacherQuizExcelReport,
  downloadTeacherSampleTemplate,
  fetchTeacherQuizDetail,
  setTeacherReviewQuizPublished,
  updateTeacherReviewQuiz,
  uploadAndParseQuizFile,
  uploadTeacherQuizImage,
} from '../utils/reviewQuizApi';
import {
  BADGE_META,
  buildMostMissedQuestionStats,
  buildTeacherStudentProgress,
  formatDurationVietnamese,
  sanitizeExternalHttpUrl,
} from '../utils/reviewQuizEngine';

interface TeacherQuizManagerProps {
  students: StudentRecord[];
  reviewQuizzes: ReviewQuizSummary[];
  reviewAttempts: ReviewQuizAttempt[];
  reviewLinks: ReviewAssignmentLink[];
  onAddReviewLink: (entry: Omit<ReviewAssignmentLink, 'id' | 'createdAt'>) => Promise<void>;
  onRemoveReviewLink: (linkId: string) => Promise<void>;
  onToast: (msg: string) => void;
  onError: (msg: string) => void;
}

type ManagerSubTab = 'list' | 'editor' | 'analytics' | 'links';

const OPTION_LETTERS = ['A', 'B', 'C', 'D'] as const;

function createEmptyQuestion(defaultTopic = 'Tổng hợp'): ReviewQuizQuestion {
  return {
    id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    prompt: '',
    options: ['', '', ''],
    correctIndex: 0,
    level: 1,
    topic: defaultTopic,
    explanation: '',
  };
}

export function TeacherQuizManager({
  students,
  reviewQuizzes,
  reviewAttempts,
  reviewLinks,
  onAddReviewLink,
  onRemoveReviewLink,
  onToast,
  onError,
}: TeacherQuizManagerProps) {
  const [subTab, setSubTab] = useState<ManagerSubTab>('list');
  const [filterSubject, setFilterSubject] = useState<'all' | SubjectId>('all');

  // Editor state
  const [editingQuizId, setEditingQuizId] = useState<string | null>(null);
  const [subjectId, setSubjectId] = useState<SubjectId>('toan');
  const [title, setTitle] = useState('');
  const [topic, setTopic] = useState('Ôn tập tổng hợp');
  const [description, setDescription] = useState('');
  const [mode, setMode] = useState<ReviewQuizMode>('fixed');
  const [questionCount, setQuestionCount] = useState(10);
  const [shuffleQuestions, setShuffleQuestions] = useState(true);
  const [shuffleOptions, setShuffleOptions] = useState(true);
  const [questions, setQuestions] = useState<ReviewQuizQuestion[]>([]);

  // Bulk import states
  const [pasteText, setPasteText] = useState('');
  const [importDefaultLevel, setImportDefaultLevel] = useState<QuizDifficultyLevel>(1);
  const [importWarnings, setImportWarnings] = useState<string[]>([]);
  const [isParsingFile, setIsParsingFile] = useState(false);
  const [isSavingQuiz, setIsSavingQuiz] = useState(false);
  const [isLoadingEdit, setIsLoadingEdit] = useState(false);
  const [uploadingImageKey, setUploadingImageKey] = useState<string | null>(null);

  // Analytics state
  const [analyticsQuizId, setAnalyticsQuizId] = useState<string>('');
  const [analyticsFilter, setAnalyticsFilter] = useState<'all' | 'done' | 'todo'>('all');
  const [analyticsQuizDetail, setAnalyticsQuizDetail] = useState<ReviewQuizFull | null>(null);
  const [isLoadingAnalytics, setIsLoadingAnalytics] = useState(false);
  const [isExportingExcel, setIsExportingExcel] = useState(false);

  // External Review Link assignment states
  const [linkSubjectId, setLinkSubjectId] = useState<SubjectId>('toan');
  const [linkTitle, setLinkTitle] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [linkNote, setLinkNote] = useState('');
  const [isSavingLink, setIsSavingLink] = useState(false);

  const filteredQuizzes = useMemo(
    () =>
      filterSubject === 'all'
        ? reviewQuizzes
        : reviewQuizzes.filter((q) => q.subjectId === filterSubject),
    [reviewQuizzes, filterSubject]
  );

  const effectiveAnalyticsQuizId =
    analyticsQuizId && reviewQuizzes.some((q) => q.id === analyticsQuizId)
      ? analyticsQuizId
      : reviewQuizzes[0]?.id ?? '';

  const analyticsQuizSummary =
    reviewQuizzes.find((q) => q.id === effectiveAnalyticsQuizId) ?? null;

  useEffect(() => {
    if (subTab !== 'analytics' || !effectiveAnalyticsQuizId) return;
    let active = true;
    setIsLoadingAnalytics(true);
    void fetchTeacherQuizDetail(effectiveAnalyticsQuizId)
      .then((detail) => {
        if (active) setAnalyticsQuizDetail(detail);
      })
      .catch(() => {
        if (active) setAnalyticsQuizDetail(null);
      })
      .finally(() => {
        if (active) setIsLoadingAnalytics(false);
      });
    return () => {
      active = false;
    };
  }, [subTab, effectiveAnalyticsQuizId]);

  const progressRows = useMemo(
    () =>
      effectiveAnalyticsQuizId
        ? buildTeacherStudentProgress(students, reviewAttempts, effectiveAnalyticsQuizId)
        : [],
    [students, reviewAttempts, effectiveAnalyticsQuizId]
  );

  const filteredProgressRows = useMemo(() => {
    if (analyticsFilter === 'done') return progressRows.filter((r) => r.completed);
    if (analyticsFilter === 'todo') return progressRows.filter((r) => !r.completed);
    return progressRows;
  }, [progressRows, analyticsFilter]);

  const missedQuestionStats = useMemo(() => {
    if (!analyticsQuizDetail || !effectiveAnalyticsQuizId) return [];
    return buildMostMissedQuestionStats(
      analyticsQuizDetail.questions,
      reviewAttempts,
      effectiveAnalyticsQuizId
    );
  }, [analyticsQuizDetail, reviewAttempts, effectiveAnalyticsQuizId]);

  const analyticsKpis = useMemo(() => {
    const doneRows = progressRows.filter((r) => r.completed);
    const totalAttempts = reviewAttempts.filter(
      (a) => a.quizId === effectiveAnalyticsQuizId
    ).length;
    const avgBest =
      doneRows.length > 0
        ? Math.round(
            (doneRows.reduce((sum, r) => sum + (r.bestScore ?? 0), 0) / doneRows.length) *
              10
          ) / 10
        : 0;
    return {
      completedCount: doneRows.length,
      totalStudents: progressRows.length,
      notDoneCount: Math.max(0, progressRows.length - doneRows.length),
      totalAttempts,
      avgBest,
    };
  }, [progressRows, reviewAttempts, effectiveAnalyticsQuizId]);

  const resetEditor = () => {
    setEditingQuizId(null);
    setSubjectId('toan');
    setTitle('');
    setTopic('Ôn tập tổng hợp');
    setDescription('');
    setMode('fixed');
    setQuestionCount(10);
    setShuffleQuestions(true);
    setShuffleOptions(true);
    setQuestions([createEmptyQuestion('Ôn tập tổng hợp')]);
    setPasteText('');
    setImportWarnings([]);
  };

  const openCreateEditor = () => {
    resetEditor();
    setSubTab('editor');
  };

  const openEditQuiz = async (quizId: string) => {
    setIsLoadingEdit(true);
    onError('');
    try {
      const detail = await fetchTeacherQuizDetail(quizId);
      setEditingQuizId(detail.id);
      setSubjectId(detail.subjectId);
      setTitle(detail.title);
      setTopic(detail.topic || 'Ôn tập tổng hợp');
      setDescription(detail.description || '');
      setMode(detail.mode);
      setQuestionCount(detail.questionCount);
      setShuffleQuestions(detail.shuffleQuestions);
      setShuffleOptions(detail.shuffleOptions);
      setQuestions(detail.questions.length > 0 ? detail.questions : [createEmptyQuestion(detail.topic)]);
      setImportWarnings([]);
      setPasteText('');
      setSubTab('editor');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Không thể mở đề ôn tập để chỉnh sửa.');
    } finally {
      setIsLoadingEdit(false);
    }
  };

  const handleTogglePublish = async (quiz: ReviewQuizSummary) => {
    try {
      await setTeacherReviewQuizPublished(quiz.id, !quiz.published);
      onToast(
        !quiz.published
          ? `Đã công bố đề "${quiz.title}" cho học sinh làm bài!`
          : `Đã chuyển đề "${quiz.title}" về chế độ nháp.`
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Không thể cập nhật trạng thái công bố.');
    }
  };

  const handleDeleteQuiz = async (quiz: ReviewQuizSummary) => {
    try {
      await deleteTeacherReviewQuiz(quiz.id);
      onToast(`Đã xóa đề ôn tập "${quiz.title}".`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Không thể xóa đề ôn tập.');
    }
  };

  const handleParsePastedText = (replaceExisting: boolean) => {
    if (!pasteText.trim()) {
      onError('Cô vui lòng dán nội dung câu hỏi vào ô văn bản trước nhé.');
      return;
    }
    const parsed = parseBulkQuizText(pasteText, {
      defaultTopic: topic.trim() || 'Tổng hợp',
      defaultLevel: importDefaultLevel,
    });
    setImportWarnings(parsed.warnings);
    if (parsed.questions.length === 0) {
      onError('Chưa nhận diện được câu hỏi hợp lệ từ đoạn văn bản vừa dán.');
      return;
    }
    setQuestions((prev) => {
      const existingNonEmpty = prev.filter(
        (q) =>
          q.prompt.trim().length > 0 ||
          Boolean(q.promptImage) ||
          Boolean(q.optionImages?.some(Boolean))
      );
      return replaceExisting ? parsed.questions : [...existingNonEmpty, ...parsed.questions];
    });
    onToast(`Đã tự động nhận diện ${parsed.questions.length} câu hỏi! Cô hãy kiểm tra lại bên dưới trước khi công bố.`);
  };

  const handleUploadBulkFile = async (file: File | null) => {
    if (!file) return;
    setIsParsingFile(true);
    setImportWarnings([]);
    onError('');
    try {
      const parsed = await uploadAndParseQuizFile({
        file,
        defaultTopic: topic.trim() || 'Tổng hợp',
        defaultLevel: importDefaultLevel,
      });
      setImportWarnings(parsed.warnings);
      if (parsed.questions.length === 0) {
        onError('Không tìm thấy câu hỏi hợp lệ trong tệp vừa tải lên.');
        return;
      }
      setQuestions((prev) => {
        const existingNonEmpty = prev.filter(
          (q) =>
            q.prompt.trim().length > 0 ||
            Boolean(q.promptImage) ||
            Boolean(q.optionImages?.some(Boolean))
        );
        return [...existingNonEmpty, ...parsed.questions];
      });
      if (!title.trim()) {
        setTitle(file.name.replace(/\.(docx|doc|xlsx|csv|txt)$/i, ''));
      }
      const imgCount = parsed.questions.reduce(
        (sum, q) =>
          sum +
          (q.promptImage ? 1 : 0) +
          (q.optionImages?.filter(Boolean).length ?? 0),
        0
      );
      onToast(
        imgCount > 0
          ? `Đã nhập ${parsed.questions.length} câu hỏi (tự động nhận diện ${imgCount} hình ảnh) từ "${file.name}"!`
          : `Đã nhập ${parsed.questions.length} câu hỏi từ "${file.name}"! Cô có thể chỉnh sửa trước khi công bố.`
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Không thể đọc tệp câu hỏi tải lên.');
    } finally {
      setIsParsingFile(false);
    }
  };

  const updateQuestionField = (
    idx: number,
    updater: (q: ReviewQuizQuestion) => ReviewQuizQuestion
  ) => {
    setQuestions((prev) => prev.map((item, i) => (i === idx ? updater(item) : item)));
  };

  const handleUploadPromptImage = async (qIdx: number, file: File | null) => {
    if (!file) return;
    const key = `prompt-${qIdx}`;
    setUploadingImageKey(key);
    onError('');
    try {
      const dataUrl = await compressImageFileToDataUrl(file, 960, 320_000);
      const url = await uploadTeacherQuizImage(dataUrl);
      updateQuestionField(qIdx, (item) => ({
        ...item,
        promptImage: url,
      }));
      onToast(`Đã gắn hình ảnh minh họa cho câu ${qIdx + 1}.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Không thể tải hình ảnh câu hỏi.');
    } finally {
      setUploadingImageKey((cur) => (cur === key ? null : cur));
    }
  };

  const handleUploadOptionImage = async (
    qIdx: number,
    oIdx: number,
    file: File | null
  ) => {
    if (!file) return;
    const key = `opt-${qIdx}-${oIdx}`;
    setUploadingImageKey(key);
    onError('');
    try {
      const dataUrl = await compressImageFileToDataUrl(file, 720, 260_000);
      const url = await uploadTeacherQuizImage(dataUrl);
      updateQuestionField(qIdx, (item) => {
        const nextImages = item.options.map((_, i) => item.optionImages?.[i] ?? '');
        nextImages[oIdx] = url;
        return {
          ...item,
          optionImages: nextImages,
        };
      });
      const letter = OPTION_LETTERS[oIdx] ?? String(oIdx + 1);
      onToast(`Đã gắn hình ảnh cho phương án ${letter} (Câu ${qIdx + 1}).`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Không thể tải hình ảnh đáp án.');
    } finally {
      setUploadingImageKey((cur) => (cur === key ? null : cur));
    }
  };

  const handleRemoveOptionImage = (qIdx: number, oIdx: number) => {
    updateQuestionField(qIdx, (item) => {
      const nextImages = item.options.map((_, i) => item.optionImages?.[i] ?? '');
      nextImages[oIdx] = '';
      const hasAny = nextImages.some(Boolean);
      return {
        ...item,
        optionImages: hasAny ? nextImages : undefined,
      };
    });
  };

  const handleSaveQuiz = async (publishNow: boolean) => {
    const cleanQuestions: ReviewQuizQuestion[] = [];
    for (const q of questions) {
      const promptImg = q.promptImage?.trim() || '';
      const promptText =
        q.prompt.trim() || (promptImg ? 'Quan sát hình ảnh và chọn đáp án đúng:' : '');
      if (!promptText) continue;

      const keptSlots: Array<{ origIdx: number; text: string; imageUrl: string }> = [];
      const slotCount = Math.min(4, Math.max(q.options.length, q.optionImages?.length ?? 0));
      for (let i = 0; i < slotCount; i++) {
        const text = (q.options[i] ?? '').trim();
        const imageUrl = (q.optionImages?.[i] ?? '').trim();
        if (text.length > 0 || imageUrl.length > 0) {
          keptSlots.push({ origIdx: i, text, imageUrl });
        }
      }
      if (keptSlots.length < 2) continue;

      const remappedCorrect = keptSlots.findIndex((s) => s.origIdx === q.correctIndex);
      const optionImages = keptSlots.map((s) => s.imageUrl);
      const hasAnyOptionImg = optionImages.some(Boolean);

      cleanQuestions.push({
        ...q,
        prompt: promptText,
        ...(promptImg ? { promptImage: promptImg } : { promptImage: undefined }),
        options: keptSlots.map((s) => s.text),
        ...(hasAnyOptionImg ? { optionImages } : { optionImages: undefined }),
        correctIndex:
          remappedCorrect >= 0
            ? remappedCorrect
            : Math.min(q.correctIndex, keptSlots.length - 1),
        topic: q.topic.trim() || topic.trim() || 'Tổng hợp',
        explanation: q.explanation?.trim() || undefined,
      });
    }

    if (!title.trim()) {
      onError('Vui lòng nhập tên đề ôn tập.');
      return;
    }
    if (cleanQuestions.length === 0) {
      onError('Cần có ít nhất 1 câu hỏi đầy đủ nội dung và từ 2 phương án trở lên (chữ hoặc hình ảnh).');
      return;
    }

    setIsSavingQuiz(true);
    onError('');
    try {
      const payload = {
        subjectId,
        title: title.trim(),
        topic: topic.trim() || 'Ôn tập tổng hợp',
        description: description.trim(),
        mode,
        questionCount:
          mode === 'random'
            ? Math.min(cleanQuestions.length, Math.max(1, questionCount))
            : cleanQuestions.length,
        shuffleQuestions,
        shuffleOptions,
        published: publishNow,
        questions: cleanQuestions,
      };

      if (editingQuizId) {
        await updateTeacherReviewQuiz(editingQuizId, payload);
        onToast(
          publishNow
            ? `Đã cập nhật và công bố đề "${payload.title}" (${cleanQuestions.length} câu)!`
            : `Đã lưu nháp đề "${payload.title}" (${cleanQuestions.length} câu).`
        );
      } else {
        await createTeacherReviewQuiz(payload);
        onToast(
          publishNow
            ? `Đã tạo và công bố đề "${payload.title}" (${cleanQuestions.length} câu)!`
            : `Đã lưu nháp đề "${payload.title}" (${cleanQuestions.length} câu).`
        );
      }
      setSubTab('list');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Không thể lưu đề ôn tập.');
    } finally {
      setIsSavingQuiz(false);
    }
  };

  const handleExportExcel = async (quiz: ReviewQuizSummary) => {
    setIsExportingExcel(true);
    onError('');
    try {
      await downloadTeacherQuizExcelReport(quiz.id, quiz.title);
      onToast(`Đã xuất file Excel kết quả đề "${quiz.title}"!`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Không thể xuất file Excel.');
    } finally {
      setIsExportingExcel(false);
    }
  };

  const handleAddExternalLink = async (e: React.FormEvent) => {
    e.preventDefault();
    const safeUrl = sanitizeExternalHttpUrl(linkUrl);
    if (!linkTitle.trim() || !safeUrl) {
      onError('Vui lòng nhập tên bài giao và đường link hợp lệ (bắt đầu bằng https:// hoặc http://).');
      return;
    }
    setIsSavingLink(true);
    onError('');
    try {
      await onAddReviewLink({
        subjectId: linkSubjectId,
        title: linkTitle.trim(),
        url: safeUrl,
        note: linkNote.trim(),
      });
      setLinkTitle('');
      setLinkUrl('');
      setLinkNote('');
      onToast('Đã giao đường link ôn tập cho học sinh trong môn học!');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Không thể lưu đường link giao bài.');
    } finally {
      setIsSavingLink(false);
    }
  };

  return (
    <div className="mt-6 space-y-6">
      {/* Sub-navigation bar */}
      <div className="glass-panel flex flex-wrap items-center justify-between gap-2 rounded-3xl p-3">
        <div className="flex flex-wrap gap-2">
          {[
            { id: 'list' as ManagerSubTab, icon: Sparkles, label: `Kho đề ôn tập (${reviewQuizzes.length})` },
            { id: 'editor' as ManagerSubTab, icon: Plus, label: editingQuizId ? 'Đang sửa đề' : 'Tạo đề & Nhập Word/Excel' },
            { id: 'analytics' as ManagerSubTab, icon: BarChart3, label: 'Theo dõi & Xuất Excel' },
            { id: 'links' as ManagerSubTab, icon: Link2, label: `Giao bài qua Link (${reviewLinks.length})` },
          ].map((item) => {
            const Icon = item.icon;
            const active = subTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (item.id === 'editor' && subTab !== 'editor' && !editingQuizId) {
                    openCreateEditor();
                  } else {
                    setSubTab(item.id);
                  }
                }}
                className={`inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-2xl px-4 py-2 text-xs font-extrabold transition-all ${
                  active
                    ? 'btn-violet shadow-sm'
                    : 'bg-white/80 text-[#5b2358] hover:bg-white'
                }`}
              >
                <Icon className="h-4 w-4" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* SUB-TAB 1: QUIZ LIST */}
      {subTab === 'list' && (
        <section className="glass-panel rounded-[1.75rem] p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-xl font-extrabold text-[#4f1d4b]">
                ✨ Quản lý Đề ôn tập trực tuyến
              </h2>
              <p className="mt-0.5 text-xs font-semibold text-[#6b4869]">
                Tạo, chỉnh sửa, công bố đề và theo dõi kết quả đồng bộ trên tất cả thiết bị.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Lọc đề theo môn học"
                value={filterSubject}
                onChange={(e) => setFilterSubject(e.target.value as 'all' | SubjectId)}
                className="rounded-xl border border-purple-200 bg-white px-3 py-2 text-xs font-extrabold text-[#4f1d4b]"
              >
                <option value="all">Tất cả các môn ({reviewQuizzes.length})</option>
                {SUBJECTS_DATA.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={openCreateEditor}
                className="btn-violet inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-extrabold"
              >
                <Plus className="h-4 w-4" />
                <span>Tạo đề mới</span>
              </button>
            </div>
          </div>

          {isLoadingEdit && (
            <div className="mt-4 flex items-center gap-2 text-xs font-extrabold text-[#7d26c9]">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Đang tải ngân hàng câu hỏi...</span>
            </div>
          )}

          {filteredQuizzes.length === 0 ? (
            <div className="mt-5 rounded-2xl border border-dashed border-purple-300 bg-white/70 px-6 py-8 text-center">
              <p className="text-sm font-extrabold text-[#4f1d4b]">
                Chưa có đề ôn tập nào trong mục này.
              </p>
              <p className="mt-1 text-xs font-semibold text-[#6b4869]">
                Bấm &ldquo;Tạo đề mới&rdquo; để soạn hoặc nhập nhanh hàng loạt từ Word, Excel hoặc văn bản!
              </p>
            </div>
          ) : (
            <div className="mt-4 space-y-3">
              {filteredQuizzes.map((quiz) => {
                const subjName =
                  SUBJECTS_DATA.find((s) => s.id === quiz.subjectId)?.name ?? quiz.subjectId;
                const attemptCount = reviewAttempts.filter((a) => a.quizId === quiz.id).length;

                return (
                  <article
                    key={quiz.id}
                    className="flex flex-col justify-between gap-4 rounded-2xl border border-purple-100 bg-white/85 p-4 shadow-xs sm:flex-row sm:items-center"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded-full bg-purple-100 px-2.5 py-0.5 text-[11px] font-extrabold text-[#7d26c9]">
                          {subjName}
                        </span>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-extrabold ${
                            quiz.published
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {quiz.published ? 'Đã công bố' : 'Bản nháp'}
                        </span>
                        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-bold text-slate-700">
                          {quiz.mode === 'random'
                            ? `Ngẫu nhiên ${quiz.questionCount}/${quiz.totalQuestions} câu`
                            : `Đề cố định (${quiz.totalQuestions} câu)`}
                        </span>
                        <span className="rounded-full bg-sky-50 px-2.5 py-0.5 text-[11px] font-bold text-sky-800 tabular-nums">
                          {attemptCount} lượt làm
                        </span>
                      </div>

                      <h3 className="font-display mt-2 text-base font-extrabold text-[#4f1d4b]">
                        {quiz.title}
                      </h3>
                      <p className="mt-0.5 text-xs font-semibold text-[#6b4869]">
                        Chủ đề: {quiz.topic || 'Tổng hợp'} · Mức 1: {quiz.level1Count} | Mức 2:{' '}
                        {quiz.level2Count} | Mức 3: {quiz.level3Count}
                        {quiz.shuffleQuestions ? ' · Đảo câu' : ''}
                        {quiz.shuffleOptions ? ' · Đảo đáp án' : ''}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleTogglePublish(quiz)}
                        className={`inline-flex min-h-[36px] cursor-pointer items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-extrabold ${
                          quiz.published
                            ? 'bg-amber-50 text-amber-900 hover:bg-amber-100'
                            : 'bg-emerald-600 text-white hover:bg-emerald-700'
                        }`}
                      >
                        {quiz.published ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                        <span>{quiz.published ? 'Ẩn nháp' : 'Công bố'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => void openEditQuiz(quiz.id)}
                        className="inline-flex min-h-[36px] cursor-pointer items-center gap-1 rounded-xl bg-purple-100 px-3 py-1.5 text-xs font-extrabold text-[#5b2358] hover:bg-purple-200"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        <span>Sửa</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setAnalyticsQuizId(quiz.id);
                          setSubTab('analytics');
                        }}
                        className="inline-flex min-h-[36px] cursor-pointer items-center gap-1 rounded-xl bg-sky-100 px-3 py-1.5 text-xs font-extrabold text-sky-900 hover:bg-sky-200"
                      >
                        <BarChart3 className="h-3.5 w-3.5" />
                        <span>Kết quả</span>
                      </button>

                      <button
                        type="button"
                        disabled={isExportingExcel}
                        onClick={() => void handleExportExcel(quiz)}
                        className="inline-flex min-h-[36px] cursor-pointer items-center gap-1 rounded-xl bg-emerald-100 px-3 py-1.5 text-xs font-extrabold text-emerald-900 hover:bg-emerald-200"
                      >
                        <FileSpreadsheet className="h-3.5 w-3.5" />
                        <span>Excel</span>
                      </button>

                      <button
                        type="button"
                        aria-label={`Xóa đề ${quiz.title}`}
                        onClick={() => void handleDeleteQuiz(quiz)}
                        className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl bg-rose-50 text-rose-700 hover:bg-rose-100"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* SUB-TAB 2: EDITOR + BULK IMPORT */}
      {subTab === 'editor' && (
        <div className="space-y-6">
          {/* Quiz Settings */}
          <section className="glass-panel rounded-[1.75rem] p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-xl font-extrabold text-[#4f1d4b]">
                {editingQuizId ? '✏️ Chỉnh sửa đề ôn tập' : '📝 Tạo đề ôn tập trực tuyến mới'}
              </h2>
              <button
                type="button"
                onClick={() => setSubTab('list')}
                className="cursor-pointer rounded-full bg-white px-3.5 py-1.5 text-xs font-extrabold text-[#62335f] hover:bg-purple-50"
              >
                ← Danh sách đề
              </button>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <label className="block text-xs font-extrabold text-[#4f1d4b]">
                  Môn học *
                </label>
                <select
                  value={subjectId}
                  onChange={(e) => setSubjectId(e.target.value as SubjectId)}
                  className="mt-1 w-full rounded-xl border border-purple-200 bg-white px-3.5 py-2.5 text-sm font-extrabold text-[#4f1d4b]"
                >
                  {SUBJECTS_DATA.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.englishLabel})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-extrabold text-[#4f1d4b]">
                  Tên đề ôn tập *
                </label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Ví dụ: Ôn tập Tuần 12 - Bảng nhân chia 6 đến 9"
                  className="mt-1 w-full rounded-xl border border-purple-200 bg-white px-3.5 py-2 text-sm font-bold text-[#4f1d4b]"
                />
              </div>

              <div>
                <label className="block text-xs font-extrabold text-[#4f1d4b]">
                  Chủ đề mặc định
                </label>
                <input
                  type="text"
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  placeholder="Ví dụ: Bảng nhân 7, Chính tả..."
                  className="mt-1 w-full rounded-xl border border-purple-200 bg-white px-3.5 py-2 text-sm font-bold text-[#4f1d4b]"
                />
              </div>

              <div>
                <label className="block text-xs font-extrabold text-[#4f1d4b]">
                  Mô tả ngắn cho học sinh
                </label>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Ví dụ: Con đọc kỹ đề trước khi chọn đáp án A, B, C nhé!"
                  className="mt-1 w-full rounded-xl border border-purple-200 bg-white px-3.5 py-2 text-sm font-semibold text-[#4f1d4b]"
                />
              </div>

              <div className="rounded-2xl border border-purple-100 bg-white/80 p-3.5">
                <span className="block text-xs font-extrabold text-[#4f1d4b]">
                  Chế độ chọn câu hỏi
                </span>
                <div className="mt-2 flex flex-wrap items-center gap-3">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-bold text-[#4f1d4b]">
                    <input
                      type="radio"
                      name="quiz-mode"
                      checked={mode === 'fixed'}
                      onChange={() => setMode('fixed')}
                    />
                    <span>Đề cố định (tất cả câu)</span>
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-bold text-[#4f1d4b]">
                    <input
                      type="radio"
                      name="quiz-mode"
                      checked={mode === 'random'}
                      onChange={() => setMode('random')}
                    />
                    <span>Bốc ngẫu nhiên</span>
                  </label>
                </div>
                {mode === 'random' && (
                  <div className="mt-2.5 flex items-center gap-2">
                    <label className="text-xs font-bold text-[#6b4869]">
                      Số câu bốc mỗi lượt:
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={questionCount}
                      onChange={(e) => setQuestionCount(Math.max(1, Number(e.target.value) || 1))}
                      className="w-20 rounded-lg border border-purple-200 bg-white px-2.5 py-1 text-xs font-extrabold text-[#4f1d4b] tabular-nums"
                    />
                  </div>
                )}
              </div>

              <div className="flex flex-col justify-center gap-2.5 rounded-2xl border border-purple-100 bg-white/80 p-3.5">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-extrabold text-[#4f1d4b]">
                  <input
                    type="checkbox"
                    checked={shuffleQuestions}
                    onChange={(e) => setShuffleQuestions(e.target.checked)}
                    className="h-4 w-4 accent-purple-600"
                  />
                  <span>Đảo thứ tự câu hỏi mỗi lần làm bài</span>
                </label>
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-extrabold text-[#4f1d4b]">
                  <input
                    type="checkbox"
                    checked={shuffleOptions}
                    onChange={(e) => setShuffleOptions(e.target.checked)}
                    className="h-4 w-4 accent-purple-600"
                  />
                  <span>Đảo thứ tự các phương án A, B, C, D</span>
                </label>
              </div>
            </div>
          </section>

          {/* Bulk Import Box: Word, Excel, or Paste Text */}
          <section className="glass-panel rounded-[1.75rem] p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="flex items-center gap-2 font-display text-lg font-extrabold text-[#4f1d4b]">
                  <Upload className="h-5 w-5 text-[#7d26c9]" />
                  <span>Nhập câu hỏi hàng loạt từ Word, Excel hoặc Dán văn bản</span>
                </h3>
                <p className="mt-0.5 text-xs font-semibold text-[#6b4869]">
                  Tự động nhận diện câu hỏi, các phương án A, B, C (hoặc D) bằng chữ hoặc hình ảnh nhúng trong Word (.docx) / link ảnh Excel, đáp án đúng, chủ đề và mức độ 1, 2, 3.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-purple-600 px-4 py-2 text-xs font-extrabold text-white shadow-xs hover:bg-purple-700">
                  {isParsingFile ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <FileText className="h-4 w-4" />
                  )}
                  <span>
                    {isParsingFile ? 'Đang phân tích tệp...' : 'Tải file Word / Excel (.docx, .xlsx, .csv)'}
                  </span>
                  <input
                    type="file"
                    accept=".docx,.doc,.xlsx,.csv,.txt"
                    disabled={isParsingFile}
                    onChange={(e) => {
                      const f = e.target.files?.[0] ?? null;
                      void handleUploadBulkFile(f).finally(() => {
                        e.target.value = '';
                      });
                    }}
                    className="sr-only"
                  />
                </label>

                <button
                  type="button"
                  onClick={() =>
                    void downloadTeacherSampleTemplate()
                      .then(() =>
                        onToast('Đã tải tệp Excel mẫu (mau-nhap-cau-hoi-tho-may.xlsx)!')
                      )
                      .catch((err) =>
                        onError(
                          err instanceof Error
                            ? err.message
                            : 'Không thể tải tệp Excel mẫu.'
                        )
                      )
                  }
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-emerald-100 px-3.5 py-2 text-xs font-extrabold text-emerald-900 hover:bg-emerald-200"
                >
                  <Download className="h-4 w-4" />
                  <span>Tải file Excel mẫu</span>
                </button>
              </div>
            </div>

            <div className="mt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="bulk-quiz-paste"
                  className="text-xs font-extrabold text-[#4f1d4b]"
                >
                  Hoặc dán văn bản câu hỏi trực tiếp vào đây:
                </label>
                <div className="flex items-center gap-2 text-xs font-bold text-[#6b4869]">
                  <span>Mức mặc định:</span>
                  <select
                    value={importDefaultLevel}
                    onChange={(e) =>
                      setImportDefaultLevel(Number(e.target.value) as QuizDifficultyLevel)
                    }
                    className="rounded-lg border border-purple-200 bg-white px-2 py-1 text-xs font-extrabold text-[#4f1d4b]"
                  >
                    <option value={1}>Mức 1 (Nhận biết)</option>
                    <option value={2}>Mức 2 (Thông hiểu)</option>
                    <option value={3}>Mức 3 (Vận dụng)</option>
                  </select>
                </div>
              </div>

              <textarea
                id="bulk-quiz-paste"
                rows={6}
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                placeholder={
                  'Ví dụ dán trực tiếp từ Word hoặc chèn link ảnh cho đáp án A, B, C:\nCâu 1: [Mức 1] 7 x 8 bằng bao nhiêu?\nA. 54\n*B. 56\nC. 58\nGiải thích: 7 nhân 8 bằng 56.\n\nCâu 2: [Mức 2] Hình nào là hình vuông?\nA. https://example.com/hinh-tron.png\n*B. https://example.com/hinh-vuong.png\nC. https://example.com/hinh-tam-giac.png\n(Hoặc tải file Word .docx có chèn ảnh trực tiếp ở đáp án A, B, C!)'
                }
                className="mt-1.5 w-full rounded-2xl border border-purple-200 bg-white px-4 py-3 text-xs font-semibold text-[#4f1d4b] placeholder:text-purple-300 sm:text-sm"
              />

              <div className="mt-2.5 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => handleParsePastedText(false)}
                  className="btn-violet cursor-pointer rounded-xl px-4 py-2 text-xs font-extrabold"
                >
                  Tự động nhận diện &amp; Thêm vào danh sách
                </button>
                <button
                  type="button"
                  onClick={() => handleParsePastedText(true)}
                  className="cursor-pointer rounded-xl bg-white px-4 py-2 text-xs font-extrabold text-[#5b2358] shadow-xs hover:bg-purple-50"
                >
                  Nhận diện &amp; Thay thế toàn bộ câu hiện tại
                </button>
              </div>
            </div>

            {importWarnings.length > 0 && (
              <div className="mt-3 rounded-2xl border border-amber-200 bg-amber-50/90 p-3.5 text-xs font-bold text-amber-900">
                <p className="flex items-center gap-1.5 font-extrabold">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>Lưu ý khi nhận diện câu hỏi (cô kiểm tra lại nhé):</span>
                </p>
                <ul className="mt-1.5 list-disc space-y-0.5 pl-5">
                  {importWarnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          {/* Editable Questions Preview & Review */}
          <section className="glass-panel rounded-[1.75rem] p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-lg font-extrabold text-[#4f1d4b]">
                  ✅ Kiểm tra &amp; Chỉnh sửa câu hỏi trước khi công bố ({questions.length} câu)
                </h3>
                <p className="text-xs font-semibold text-[#6b4869]">
                  Chọn đáp án đúng, phân loại chủ đề và mức độ 1, 2, 3 cho từng câu hỏi.
                </p>
              </div>

              <button
                type="button"
                onClick={() =>
                  setQuestions((prev) => [
                    ...prev,
                    createEmptyQuestion(topic.trim() || 'Tổng hợp'),
                  ])
                }
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-purple-100 px-3.5 py-2 text-xs font-extrabold text-[#5b2358] hover:bg-purple-200"
              >
                <Plus className="h-4 w-4" />
                <span>Thêm 1 câu hỏi</span>
              </button>
            </div>

            <div className="mt-4 space-y-4">
              {questions.map((q, qIdx) => (
                <div
                  key={q.id}
                  className="rounded-2xl border border-purple-200/80 bg-white/90 p-4 shadow-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="rounded-full bg-purple-600 px-3 py-0.5 text-xs font-extrabold text-white">
                      Câu {qIdx + 1}
                    </span>

                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        aria-label={`Mức độ câu ${qIdx + 1}`}
                        value={q.level}
                        onChange={(e) =>
                          updateQuestionField(qIdx, (item) => ({
                            ...item,
                            level: Number(e.target.value) as QuizDifficultyLevel,
                          }))
                        }
                        className="rounded-lg border border-purple-200 bg-purple-50/70 px-2.5 py-1 text-xs font-extrabold text-[#4f1d4b]"
                      >
                        <option value={1}>Mức 1 · Nhận biết</option>
                        <option value={2}>Mức 2 · Thông hiểu</option>
                        <option value={3}>Mức 3 · Vận dụng</option>
                      </select>

                      <input
                        type="text"
                        aria-label={`Chủ đề câu ${qIdx + 1}`}
                        value={q.topic}
                        onChange={(e) =>
                          updateQuestionField(qIdx, (item) => ({
                            ...item,
                            topic: e.target.value,
                          }))
                        }
                        placeholder="Chủ đề..."
                        className="w-36 rounded-lg border border-purple-200 bg-white px-2.5 py-1 text-xs font-bold text-[#4f1d4b]"
                      />

                      <button
                        type="button"
                        aria-label={`Xóa câu ${qIdx + 1}`}
                        onClick={() =>
                          setQuestions((prev) => prev.filter((_, i) => i !== qIdx))
                        }
                        className="rounded-lg bg-rose-50 p-1.5 text-rose-700 hover:bg-rose-100"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      aria-label={`Nội dung câu hỏi ${qIdx + 1}`}
                      value={q.prompt}
                      onChange={(e) =>
                        updateQuestionField(qIdx, (item) => ({
                          ...item,
                          prompt: e.target.value,
                        }))
                      }
                      placeholder="Nhập nội dung câu hỏi..."
                      className="min-w-[220px] flex-1 rounded-xl border border-purple-200 bg-white px-3.5 py-2 text-sm font-bold text-[#4f1d4b]"
                    />

                    <label
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-purple-200 bg-purple-50/70 px-3 py-2 text-xs font-extrabold text-[#5b2358] hover:bg-purple-100"
                      title="Gắn hình ảnh minh họa cho câu hỏi"
                    >
                      {uploadingImageKey === `prompt-${qIdx}` ? (
                        <Loader2 className="h-4 w-4 animate-spin text-purple-600" />
                      ) : (
                        <ImageIcon className="h-4 w-4 text-purple-600" />
                      )}
                      <span>{q.promptImage ? 'Đổi ảnh câu hỏi' : 'Ảnh câu hỏi'}</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/gif,image/bmp"
                        disabled={uploadingImageKey !== null}
                        onChange={(e) => {
                          const f = e.target.files?.[0] ?? null;
                          void handleUploadPromptImage(qIdx, f).finally(() => {
                            e.target.value = '';
                          });
                        }}
                        className="sr-only"
                      />
                    </label>
                  </div>

                  {q.promptImage && (
                    <div className="relative mt-2.5 inline-flex max-w-full items-center rounded-xl border border-purple-200 bg-purple-50/40 p-2 pr-8">
                      <img
                        src={q.promptImage}
                        alt={`Hình minh họa câu ${qIdx + 1}`}
                        className="max-h-32 max-w-full rounded-lg bg-white object-contain p-1"
                      />
                      <button
                        type="button"
                        aria-label={`Xóa ảnh câu hỏi ${qIdx + 1}`}
                        onClick={() =>
                          updateQuestionField(qIdx, (item) => ({
                            ...item,
                            promptImage: undefined,
                          }))
                        }
                        className="absolute top-1.5 right-1.5 flex h-6 w-6 cursor-pointer items-center justify-center rounded-full bg-rose-500 text-white shadow-xs hover:bg-rose-600"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}

                  <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {q.options.map((opt, oIdx) => {
                      const letter = OPTION_LETTERS[oIdx] ?? String(oIdx + 1);
                      const isCorrect = q.correctIndex === oIdx;
                      const optImg = q.optionImages?.[oIdx] ?? '';
                      const isUploadingOpt = uploadingImageKey === `opt-${qIdx}-${oIdx}`;
                      return (
                        <div
                          key={`${q.id}-o-${oIdx}`}
                          className={`flex flex-col gap-2 rounded-xl border px-2.5 py-2 ${
                            isCorrect
                              ? 'border-emerald-400 bg-emerald-50/80'
                              : 'border-purple-100 bg-white'
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                updateQuestionField(qIdx, (item) => ({
                                  ...item,
                                  correctIndex: oIdx,
                                }))
                              }
                              aria-label={`Đặt ${letter} là đáp án đúng cho câu ${qIdx + 1}`}
                              className={`flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-xs font-extrabold ${
                                isCorrect
                                  ? 'bg-emerald-600 text-white'
                                  : 'bg-purple-100 text-[#5b2358] hover:bg-purple-200'
                              }`}
                            >
                              {letter}
                            </button>
                            <input
                              type="text"
                              aria-label={`Phương án ${letter} câu ${qIdx + 1}`}
                              value={opt}
                              onChange={(e) =>
                                updateQuestionField(qIdx, (item) => {
                                  const nextOpts = [...item.options];
                                  nextOpts[oIdx] = e.target.value;
                                  return { ...item, options: nextOpts };
                                })
                              }
                              placeholder={
                                optImg
                                  ? `Chú thích ảnh ${letter} (tùy chọn)...`
                                  : `Nội dung phương án ${letter}...`
                              }
                              className="min-w-0 flex-1 bg-transparent text-xs font-bold text-[#4f1d4b] focus:outline-none sm:text-sm"
                            />
                            <label
                              aria-label={`Chọn hình ảnh cho phương án ${letter} câu ${qIdx + 1}`}
                              title={`Tải ảnh cho phương án ${letter}`}
                              className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-purple-50 text-[#7d26c9] hover:bg-purple-100"
                            >
                              {isUploadingOpt ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <ImageIcon className="h-3.5 w-3.5" />
                              )}
                              <input
                                type="file"
                                accept="image/png,image/jpeg,image/webp,image/gif,image/bmp"
                                disabled={uploadingImageKey !== null}
                                onChange={(e) => {
                                  const f = e.target.files?.[0] ?? null;
                                  void handleUploadOptionImage(qIdx, oIdx, f).finally(() => {
                                    e.target.value = '';
                                  });
                                }}
                                className="sr-only"
                              />
                            </label>
                            {isCorrect && (
                              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                            )}
                          </div>

                          {optImg && (
                            <div className="relative flex items-center justify-center rounded-lg border border-purple-100 bg-white p-1.5">
                              <img
                                src={optImg}
                                alt={`Ảnh đáp án ${letter} câu ${qIdx + 1}`}
                                className="max-h-28 w-full rounded-md object-contain"
                              />
                              <button
                                type="button"
                                aria-label={`Xóa ảnh đáp án ${letter} câu ${qIdx + 1}`}
                                onClick={() => handleRemoveOptionImage(qIdx, oIdx)}
                                className="absolute top-1 right-1 flex h-6 w-6 cursor-pointer items-center justify-center rounded-full bg-rose-500 text-white shadow-xs hover:bg-rose-600"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                    <input
                      type="text"
                      value={q.explanation ?? ''}
                      onChange={(e) =>
                        updateQuestionField(qIdx, (item) => ({
                          ...item,
                          explanation: e.target.value,
                        }))
                      }
                      placeholder="Giải thích đáp án (tùy chọn, hiện sau khi học sinh trả lời)..."
                      className="min-w-[220px] flex-1 rounded-xl border border-purple-100 bg-purple-50/40 px-3 py-1.5 text-xs font-semibold text-[#6b4869]"
                    />
                    {q.options.length < 4 ? (
                      <button
                        type="button"
                        onClick={() =>
                          updateQuestionField(qIdx, (item) => ({
                            ...item,
                            options: [...item.options, ''],
                            ...(item.optionImages
                              ? { optionImages: [...item.optionImages, ''] }
                              : {}),
                          }))
                        }
                        className="cursor-pointer rounded-lg bg-purple-50 px-2.5 py-1 text-[11px] font-extrabold text-[#7d26c9] hover:bg-purple-100"
                      >
                        + Thêm đáp án D
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          updateQuestionField(qIdx, (item) => {
                            const nextImages = item.optionImages?.slice(0, 3);
                            return {
                              ...item,
                              options: item.options.slice(0, 3),
                              optionImages: nextImages?.some(Boolean)
                                ? nextImages
                                : undefined,
                              correctIndex: Math.min(item.correctIndex, 2),
                            };
                          })
                        }
                        className="cursor-pointer rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-600 hover:bg-slate-200"
                      >
                        Dùng 3 phương án A-C
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-6 flex flex-wrap items-center justify-end gap-3 border-t border-purple-100 pt-4">
              <button
                type="button"
                disabled={isSavingQuiz}
                onClick={() => void handleSaveQuiz(false)}
                className="cursor-pointer rounded-2xl border border-purple-200 bg-white px-5 py-2.5 text-xs font-extrabold text-[#5b2358] hover:bg-purple-50 disabled:opacity-60 sm:text-sm"
              >
                {isSavingQuiz ? 'Đang lưu...' : 'Lưu nháp (Chưa công bố)'}
              </button>
              <button
                type="button"
                disabled={isSavingQuiz}
                onClick={() => void handleSaveQuiz(true)}
                className="btn-violet cursor-pointer rounded-2xl px-6 py-2.5 text-xs font-extrabold disabled:opacity-60 sm:text-sm"
              >
                {isSavingQuiz ? 'Đang công bố...' : 'Lưu & Công bố ngay cho học sinh ✨'}
              </button>
            </div>
          </section>
        </div>
      )}

      {/* SUB-TAB 3: ANALYTICS, MOST MISSED & EXCEL EXPORT */}
      {subTab === 'analytics' && (
        <div className="space-y-6">
          <section className="glass-panel rounded-[1.75rem] p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-xl font-extrabold text-[#4f1d4b]">
                  📊 Theo dõi kết quả học sinh &amp; Xuất Excel
                </h2>
                <p className="mt-0.5 text-xs font-semibold text-[#6b4869]">
                  Xem học sinh đã làm / chưa làm, số lần làm, điểm gần nhất, điểm cao nhất và câu hỏi hay sai.
                </p>
              </div>

              {analyticsQuizSummary && (
                <button
                  type="button"
                  disabled={isExportingExcel}
                  onClick={() => void handleExportExcel(analyticsQuizSummary)}
                  className="inline-flex min-h-[42px] cursor-pointer items-center gap-2 rounded-2xl bg-emerald-600 px-5 py-2 text-xs font-extrabold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-60 sm:text-sm"
                >
                  {isExportingExcel ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <FileSpreadsheet className="h-4 w-4" />
                  )}
                  <span>Xuất kết quả ra Excel (.xlsx)</span>
                </button>
              )}
            </div>

            {reviewQuizzes.length === 0 ? (
              <p className="mt-4 text-sm font-bold text-[#6b4869]">
                Chưa có đề ôn tập nào để thống kê.
              </p>
            ) : (
              <>
                <div className="mt-4 flex flex-wrap items-center gap-3">
                  <label className="text-xs font-extrabold text-[#4f1d4b]">Chọn đề:</label>
                  <select
                    value={effectiveAnalyticsQuizId}
                    onChange={(e) => setAnalyticsQuizId(e.target.value)}
                    className="min-w-[240px] flex-1 rounded-xl border border-purple-200 bg-white px-3.5 py-2 text-sm font-extrabold text-[#4f1d4b] sm:max-w-md"
                  >
                    {reviewQuizzes.map((q) => {
                      const subjName =
                        SUBJECTS_DATA.find((s) => s.id === q.subjectId)?.name ?? q.subjectId;
                      return (
                        <option key={q.id} value={q.id}>
                          [{subjName}] {q.title}
                        </option>
                      );
                    })}
                  </select>
                </div>

                {/* KPI summary */}
                <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="rounded-2xl bg-emerald-50/90 p-4 text-center">
                    <p className="text-xs font-bold text-emerald-800">Đã làm</p>
                    <p className="font-display mt-1 text-2xl font-extrabold text-emerald-700 tabular-nums">
                      {analyticsKpis.completedCount}/{analyticsKpis.totalStudents}
                    </p>
                  </div>
                  <div className="rounded-2xl bg-rose-50/90 p-4 text-center">
                    <p className="text-xs font-bold text-rose-800">Chưa làm</p>
                    <p className="font-display mt-1 text-2xl font-extrabold text-rose-700 tabular-nums">
                      {analyticsKpis.notDoneCount}
                    </p>
                  </div>
                  <div className="rounded-2xl bg-purple-50/90 p-4 text-center">
                    <p className="text-xs font-bold text-[#62335f]">Tổng lượt làm</p>
                    <p className="font-display mt-1 text-2xl font-extrabold text-[#7d26c9] tabular-nums">
                      {analyticsKpis.totalAttempts}
                    </p>
                  </div>
                  <div className="rounded-2xl bg-amber-50/90 p-4 text-center">
                    <p className="text-xs font-bold text-amber-900">Điểm TB (cao nhất)</p>
                    <p className="font-display mt-1 text-2xl font-extrabold text-amber-800 tabular-nums">
                      {analyticsKpis.avgBest}/10
                    </p>
                  </div>
                </div>

                {/* Filter buttons */}
                <div className="mt-5 flex flex-wrap gap-2">
                  {[
                    { id: 'all' as const, label: `Tất cả (${progressRows.length})` },
                    { id: 'done' as const, label: `Đã làm (${analyticsKpis.completedCount})` },
                    { id: 'todo' as const, label: `Chưa làm (${analyticsKpis.notDoneCount})` },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setAnalyticsFilter(f.id)}
                      className={`cursor-pointer rounded-full px-3.5 py-1.5 text-xs font-extrabold ${
                        analyticsFilter === f.id
                          ? 'bg-purple-600 text-white'
                          : 'bg-white text-[#5b2358] hover:bg-purple-50'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                {/* Student Tracking Table */}
                <div className="mt-3 max-h-[420px] overflow-auto rounded-2xl border border-purple-100 bg-white/90">
                  <table className="w-full min-w-[680px] text-left text-xs sm:text-sm">
                    <thead className="sticky top-0 bg-purple-50 text-[#5b2358]">
                      <tr>
                        <th className="px-3 py-2.5 font-extrabold">STT</th>
                        <th className="px-3 py-2.5 font-extrabold">Học sinh</th>
                        <th className="px-3 py-2.5 font-extrabold">Trạng thái</th>
                        <th className="px-3 py-2.5 font-extrabold">Số lần</th>
                        <th className="px-3 py-2.5 font-extrabold">Đúng / Sai</th>
                        <th className="px-3 py-2.5 font-extrabold">Điểm gần nhất</th>
                        <th className="px-3 py-2.5 font-extrabold">Điểm cao nhất</th>
                        <th className="px-3 py-2.5 font-extrabold">Thời gian</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-purple-100/70">
                      {filteredProgressRows.map((row, idx) => (
                        <tr key={row.studentName}>
                          <td className="px-3 py-2 font-bold text-[#6b4869] tabular-nums">
                            {idx + 1}
                          </td>
                          <td className="px-3 py-2 font-extrabold text-[#4f1d4b]">
                            {row.studentName}
                          </td>
                          <td className="px-3 py-2">
                            <span
                              className={`rounded-full px-2.5 py-0.5 text-[11px] font-extrabold ${
                                row.completed
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-rose-100 text-rose-700'
                              }`}
                            >
                              {row.completed ? 'Đã làm' : 'Chưa làm'}
                            </span>
                          </td>
                          <td className="px-3 py-2 font-bold text-[#4f1d4b] tabular-nums">
                            {row.attemptCount}
                          </td>
                          <td className="px-3 py-2 font-bold tabular-nums">
                            {row.completed ? (
                              <span>
                                <span className="text-emerald-700">{row.latestCorrectCount} đúng</span>
                                {' / '}
                                <span className="text-rose-600">{row.latestWrongCount} sai</span>
                              </span>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="px-3 py-2 font-bold text-[#4f1d4b] tabular-nums">
                            {row.latestScore !== null ? `${row.latestScore}/10` : '—'}
                          </td>
                          <td className="px-3 py-2 font-extrabold text-[#7d26c9] tabular-nums">
                            {row.bestScore !== null ? (
                              <span>
                                {row.bestBadge ? BADGE_META[row.bestBadge].emoji : ''}{' '}
                                {row.bestScore}/10
                              </span>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="px-3 py-2 text-xs font-semibold text-[#6b4869] tabular-nums">
                            {row.bestDurationSeconds !== null
                              ? formatDurationVietnamese(row.bestDurationSeconds)
                              : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>

          {/* Most Missed Questions Statistics */}
          {analyticsQuizSummary && (
            <section className="glass-panel rounded-[1.75rem] p-6">
              <h3 className="flex items-center gap-2 font-display text-lg font-extrabold text-[#4f1d4b]">
                <AlertTriangle className="h-5 w-5 text-rose-500" />
                <span>Thống kê những câu hỏi có nhiều học sinh trả lời sai</span>
              </h3>
              {isLoadingAnalytics ? (
                <p className="mt-3 text-xs font-bold text-[#7d26c9]">
                  Đang tổng hợp thống kê câu sai...
                </p>
              ) : missedQuestionStats.length === 0 ? (
                <p className="mt-3 text-sm font-semibold text-[#6b4869]">
                  Chưa ghi nhận câu trả lời sai nào cho đề này.
                </p>
              ) : (
                <div className="mt-4 space-y-3">
                  {missedQuestionStats.map((item, idx) => (
                    <div
                      key={item.questionId}
                      className="rounded-2xl border border-rose-200/80 bg-white/90 p-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-full bg-rose-100 px-2.5 py-0.5 text-xs font-extrabold text-rose-800">
                            Top {idx + 1} hay sai
                          </span>
                          <span className="rounded-full bg-purple-100 px-2.5 py-0.5 text-[11px] font-bold text-[#62335f]">
                            Mức {item.level} · {item.topic}
                          </span>
                        </div>
                        <span className="text-xs font-extrabold text-rose-700 tabular-nums">
                          {item.wrongCount}/{item.totalAttempts} lượt sai ({item.wrongRate}%)
                        </span>
                      </div>
                      <p className="mt-2 text-sm font-extrabold text-[#4f1d4b]">
                        {item.prompt}
                      </p>
                      <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-rose-100">
                        <div
                          className="h-full rounded-full bg-rose-500"
                          style={{ width: `${Math.min(100, item.wrongRate)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {/* SUB-TAB 4: ASSIGN EXTERNAL REVIEW LINKS */}
      {subTab === 'links' && (
        <div className="space-y-6">
          <section className="glass-panel rounded-[1.75rem] p-6">
            <h2 className="flex items-center gap-2 font-display text-xl font-extrabold text-[#4f1d4b]">
              <Link2 className="h-5 w-5 text-[#7d26c9]" />
              <span>Giao bài ôn tập qua đường link (chuyển sang trang khác)</span>
            </h2>
            <p className="mt-0.5 text-xs font-semibold text-[#6b4869]">
              Chèn đường link Azota, Quizizz, Google Forms, Wordwall... Học sinh vào môn học bấm vào thẻ là chuyển sang link ôn tập ngay!
            </p>

            <form
              onSubmit={(e) => void handleAddExternalLink(e)}
              className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2"
            >
              <div>
                <label className="block text-xs font-extrabold text-[#4f1d4b]">
                  Chọn môn học *
                </label>
                <select
                  value={linkSubjectId}
                  onChange={(e) => setLinkSubjectId(e.target.value as SubjectId)}
                  className="mt-1 w-full rounded-xl border border-purple-200 bg-white px-3.5 py-2.5 text-sm font-extrabold text-[#4f1d4b]"
                >
                  {SUBJECTS_DATA.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.englishLabel})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-extrabold text-[#4f1d4b]">
                  Tiêu đề bài giao *
                </label>
                <input
                  type="text"
                  value={linkTitle}
                  onChange={(e) => setLinkTitle(e.target.value)}
                  placeholder="Ví dụ: Phiếu ôn tập cuối tuần trên Quizizz"
                  className="mt-1 w-full rounded-xl border border-purple-200 bg-white px-3.5 py-2 text-sm font-bold text-[#4f1d4b]"
                />
              </div>

              <div className="md:col-span-2">
                <label className="block text-xs font-extrabold text-[#4f1d4b]">
                  Đường link ôn tập (URL) *
                </label>
                <input
                  type="url"
                  value={linkUrl}
                  onChange={(e) => setLinkUrl(e.target.value)}
                  placeholder="https://quizizz.com/... hoặc https://azota.vn/..."
                  className="mt-1 w-full rounded-xl border border-purple-200 bg-white px-3.5 py-2 text-sm font-bold text-[#4f1d4b]"
                />
              </div>

              <div className="md:col-span-2">
                <label className="block text-xs font-extrabold text-[#4f1d4b]">
                  Lời dặn học sinh (tùy chọn)
                </label>
                <input
                  type="text"
                  value={linkNote}
                  onChange={(e) => setLinkNote(e.target.value)}
                  placeholder="Ví dụ: Các con hoàn thành trước tối thứ Sáu nhé!"
                  className="mt-1 w-full rounded-xl border border-purple-200 bg-white px-3.5 py-2 text-sm font-semibold text-[#4f1d4b]"
                />
              </div>

              <div className="md:col-span-2">
                <button
                  type="submit"
                  disabled={isSavingLink}
                  className="btn-violet cursor-pointer rounded-xl px-6 py-2.5 text-xs font-extrabold disabled:opacity-60 sm:text-sm"
                >
                  {isSavingLink ? 'Đang lưu đường link...' : 'Giao đường link ôn tập cho học sinh →'}
                </button>
              </div>
            </form>
          </section>

          <section className="glass-panel rounded-[1.75rem] p-6">
            <h3 className="font-display text-lg font-extrabold text-[#4f1d4b]">
              Danh sách đường link ôn tập đã giao ({reviewLinks.length})
            </h3>
            {reviewLinks.length === 0 ? (
              <p className="mt-2 text-sm font-semibold text-[#6b4869]">
                Chưa có đường link ôn tập nào được giao.
              </p>
            ) : (
              <ul className="mt-3 space-y-2.5">
                {reviewLinks.map((link) => {
                  const subjName =
                    SUBJECTS_DATA.find((s) => s.id === link.subjectId)?.name ?? link.subjectId;
                  return (
                    <li
                      key={link.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white/85 px-4 py-3 text-sm font-bold text-[#4f1d4b] shadow-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded-full bg-purple-100 px-2.5 py-0.5 text-[11px] font-extrabold text-[#7d26c9]">
                            {subjName}
                          </span>
                          <span>{link.title}</span>
                        </div>
                        {link.note && (
                          <p className="mt-0.5 text-xs font-semibold text-[#6b4869]">
                            {link.note}
                          </p>
                        )}
                        <a
                          href={link.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mt-0.5 inline-flex items-center gap-1 text-xs font-bold text-sky-700 hover:underline"
                        >
                          <span className="truncate">{link.url}</span>
                          <ExternalLink className="h-3 w-3 shrink-0" />
                        </a>
                      </div>
                      <button
                        type="button"
                        aria-label={`Xóa link ${link.title}`}
                        onClick={() =>
                          void onRemoveReviewLink(link.id).then(() =>
                            onToast(`Đã xóa đường link "${link.title}".`)
                          )
                        }
                        className="shrink-0 cursor-pointer rounded-full bg-rose-50 p-2 text-rose-700 hover:bg-rose-100"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
