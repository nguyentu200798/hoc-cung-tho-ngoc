import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Download,
  ExternalLink,
  ImagePlus,
  Link2,
  Paperclip,
  Plus,
  RotateCw,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { ASSETS, SUBJECTS_DATA } from '../data/classroomSeed';
import type {
  LessonAttachment,
  ReviewAssignmentLink,
  ReviewQuizAttempt,
  ReviewQuizSummary,
  RouteTab,
  SiteConfig,
  SubjectId,
  SubjectItem,
  SubjectLesson,
} from '../types/classroom';
import { buildLessonDownloadUrl } from '../utils/lessonAttachments';
import { sanitizeExternalHttpUrl } from '../utils/reviewQuizEngine';
import {
  InlineDocumentAttachmentCard,
  InlineImageAttachmentCard,
} from './LessonAttachmentViewer';
import { OnlineReviewSection } from './OnlineReviewSection';
import { SubjectQuickUploadModal } from './SubjectQuickUploadModal';

interface StudyViewProps {
  onNavigate: (route: RouteTab) => void;
  selectedSubjectId: SubjectId | null;
  onSelectSubject: (id: SubjectId | null) => void;
  customLessons?: SubjectLesson[];
  siteConfig?: SiteConfig;
  currentStudentName?: string;
  onOpenStudentPicker?: () => void;
  reviewQuizzes?: ReviewQuizSummary[];
  reviewAttempts?: ReviewQuizAttempt[];
  reviewLinks?: ReviewAssignmentLink[];
  isTeacherAuthorized?: boolean;
  teacherNeedsSetup?: boolean;
  authError?: string;
  onTeacherLogin?: (password: string) => Promise<boolean>;
  onTeacherFirstRunSetup?: (
    password: string,
    confirmPassword: string
  ) => Promise<boolean>;
  onAddSubjectLesson?: (
    lesson: Omit<SubjectLesson, 'id' | 'isCustom'> & { subjectId: SubjectId }
  ) => Promise<void>;
  onUpsertSubjectLesson?: (
    lesson: SubjectLesson & { subjectId: SubjectId }
  ) => Promise<void>;
  onRemoveSubjectLesson?: (lessonId: string) => Promise<void>;
}

const SUBJECT_EMOJIS: Record<SubjectId, string> = {
  toan: '🧮',
  'tieng-viet': '📖',
  'tieng-anh': '🔤',
  'cong-nghe': '🛠️',
  'tin-hoc': '💻',
  tnxh: '🌱',
  'dao-duc': '💛',
  'mi-thuat': '🎨',
  'am-nhac': '🎵',
  'the-duc': '⚽',
  hdtn: '🌿',
};

export function mergeSubjectLessons(
  builtInLessons: SubjectLesson[],
  remoteLessonsForSubject: SubjectLesson[]
): SubjectLesson[] {
  const overrideById = new Map<string, SubjectLesson>();
  const builtInIds = new Set(builtInLessons.map((l) => l.id));
  const newCustomLessons: SubjectLesson[] = [];

  for (const lesson of remoteLessonsForSubject) {
    if (builtInIds.has(lesson.id)) {
      overrideById.set(lesson.id, { ...lesson, isCustom: false });
    } else {
      newCustomLessons.push(lesson);
    }
  }

  const mergedBuiltIn = builtInLessons.map((l) => overrideById.get(l.id) ?? l);
  return [...newCustomLessons, ...mergedBuiltIn];
}

function SubjectDetail({
  subject,
  siteConfig,
  currentStudentName,
  onOpenStudentPicker,
  reviewQuizzes,
  reviewAttempts,
  reviewLinks,
  isTeacherAuthorized,
  teacherNeedsSetup,
  authError,
  onTeacherLogin,
  onTeacherFirstRunSetup,
  onAddSubjectLesson,
  onUpsertSubjectLesson,
  onRemoveSubjectLesson,
  onBack,
  onStartPractice,
}: {
  subject: SubjectItem;
  siteConfig?: SiteConfig;
  currentStudentName: string;
  onOpenStudentPicker: () => void;
  reviewQuizzes: ReviewQuizSummary[];
  reviewAttempts: ReviewQuizAttempt[];
  reviewLinks: ReviewAssignmentLink[];
  isTeacherAuthorized: boolean;
  teacherNeedsSetup: boolean;
  authError: string;
  onTeacherLogin: (password: string) => Promise<boolean>;
  onTeacherFirstRunSetup: (
    password: string,
    confirmPassword: string
  ) => Promise<boolean>;
  onAddSubjectLesson?: (
    lesson: Omit<SubjectLesson, 'id' | 'isCustom'> & { subjectId: SubjectId }
  ) => Promise<void>;
  onUpsertSubjectLesson?: (
    lesson: SubjectLesson & { subjectId: SubjectId }
  ) => Promise<void>;
  onRemoveSubjectLesson?: (lessonId: string) => Promise<void>;
  onBack: () => void;
  onStartPractice: () => void;
}) {
  const [subTab, setSubTab] = useState<'lessons' | 'review'>('lessons');
  const [flippedMap, setFlippedMap] = useState<Record<string, boolean>>({});
  const [lightboxImage, setLightboxImage] = useState<LessonAttachment | null>(null);
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [uploadTargetLesson, setUploadTargetLesson] = useState<SubjectLesson | null>(null);
  const [uploadToast, setUploadToast] = useState('');
  const [confirmDeleteLessonId, setConfirmDeleteLessonId] = useState<string | null>(null);

  const toggleCard = (key: string) => {
    setFlippedMap((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const openNewLessonUpload = () => {
    setUploadTargetLesson(null);
    setUploadModalOpen(true);
  };

  const openAppendPhotosUpload = (lesson: SubjectLesson) => {
    setUploadTargetLesson(lesson);
    setUploadModalOpen(true);
  };

  const handleSavedToast = (msg: string) => {
    setUploadToast(msg);
    setTimeout(() => {
      setUploadToast((curr) => (curr === msg ? '' : curr));
    }, 4500);
  };

  const publishedQuizCount = reviewQuizzes.filter(
    (q) => q.subjectId === subject.id && q.published
  ).length;
  const subjectLinks = reviewLinks.filter((l) => l.subjectId === subject.id);
  const reviewTotalCount = publishedQuizCount + subjectLinks.length;
  const safeHdtnUrl = sanitizeExternalHttpUrl(siteConfig?.hdtnSubmissionUrl);

  return (
    <div className="mx-auto max-w-[1040px] px-3.5 pt-6 pb-12 sm:px-5 md:px-8">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-full bg-white/75 px-4 py-1.5 text-sm font-extrabold text-[#62335f] shadow-xs transition-colors hover:bg-white hover:text-[#4f1d4b]"
      >
        <ArrowLeft className="h-4 w-4" />
        <span>Quay lại / Back</span>
      </button>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          {subject.stickerImage ? (
            <img
              src={subject.stickerImage}
              alt={`${subject.name} - ${subject.englishLabel}`}
              referrerPolicy="no-referrer"
              className="sticker-shadow h-16 w-auto object-contain sm:h-20 md:h-24"
            />
          ) : (
            <div
              className="flex h-16 w-16 items-center justify-center rounded-2xl text-3xl text-white shadow-md"
              style={{
                background: `linear-gradient(135deg, ${subject.accentFrom}, ${subject.accentTo})`,
              }}
            >
              <span aria-hidden="true">{SUBJECT_EMOJIS[subject.id]}</span>
            </div>
          )}
          <h1 className="sr-only">
            {subject.name} - {subject.englishLabel}
          </h1>
        </div>

        {subject.id === 'toan' && (
          <button
            type="button"
            onClick={onStartPractice}
            className="btn-violet min-h-[44px] cursor-pointer rounded-2xl px-6 py-2.5 text-center leading-tight whitespace-nowrap transition-all"
          >
            <span className="block text-sm font-extrabold">Luyện tính nhanh Toán →</span>
            <span className="block text-[11px] font-bold opacity-90">Quick Math Practice</span>
          </button>
        )}
      </div>

      {/* Subject Mode Switcher + Teacher "+" Quick Upload Button */}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Chọn chế độ học hoặc ôn tập"
          className="inline-flex w-full flex-wrap gap-2 rounded-2xl bg-white/65 p-1.5 shadow-xs backdrop-blur-sm sm:w-auto"
        >
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'lessons'}
            onClick={() => setSubTab('lessons')}
            className={`inline-flex min-h-[42px] flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-extrabold whitespace-nowrap transition-all sm:flex-initial sm:text-sm ${
              subTab === 'lessons'
                ? 'bg-gradient-to-r from-[#8b2cf5] to-[#e040fb] text-white shadow-sm'
                : 'text-[#5b2358] hover:bg-white/80'
            }`}
          >
            <BookOpen className="h-4 w-4" />
            <span>Bài học đã học ({subject.lessons.length})</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'review'}
            onClick={() => setSubTab('review')}
            className={`inline-flex min-h-[42px] flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-extrabold whitespace-nowrap transition-all sm:flex-initial sm:text-sm ${
              subTab === 'review'
                ? 'bg-gradient-to-r from-[#8b2cf5] to-[#e040fb] text-white shadow-sm'
                : 'text-[#5b2358] hover:bg-white/80'
            }`}
          >
            <Sparkles className="h-4 w-4" />
            <span>
              Ôn tập trực tuyến{reviewTotalCount > 0 ? ` (${reviewTotalCount})` : ''}
            </span>
          </button>
        </div>

        {onAddSubjectLesson && (
          <button
            type="button"
            onClick={openNewLessonUpload}
            aria-label={`Thêm bài học hoặc hình ảnh vào môn ${subject.name}`}
            className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-2xl bg-emerald-600 px-4 py-2.5 text-sm font-extrabold text-white shadow-md whitespace-nowrap transition-all hover:-translate-y-0.5 hover:bg-emerald-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
          >
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-white/20">
              <Plus className="h-4 w-4 stroke-[2.75]" />
            </span>
            <span>Đăng bài / Hình ảnh</span>
          </button>
        )}
      </div>

      {uploadToast && (
        <div
          role="status"
          className="mt-4 flex items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/95 px-4 py-3 text-sm font-extrabold text-emerald-900 shadow-xs"
        >
          <span>{uploadToast}</span>
          <button
            type="button"
            onClick={() => setUploadToast('')}
            aria-label="Đóng thông báo"
            className="rounded-lg p-1 text-emerald-700 hover:bg-emerald-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {subTab === 'review' ? (
        <OnlineReviewSection
          subject={subject}
          quizzes={reviewQuizzes}
          attempts={reviewAttempts}
          reviewLinks={reviewLinks}
          currentStudentName={currentStudentName}
          onOpenStudentPicker={onOpenStudentPicker}
        />
      ) : (
        <div className="mt-6 space-y-6">
          {/* HDTN Video & Image Submission Link Card */}
          {subject.id === 'hdtn' && (
            <section className="glass-panel rounded-3xl border-2 border-emerald-200/90 bg-gradient-to-r from-emerald-50/90 via-white/90 to-teal-50/90 p-5 sm:p-6">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-3.5">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-500 text-white shadow-md">
                    <Upload className="h-6 w-6" />
                  </div>
                  <div>
                    <h2 className="font-display text-lg font-extrabold text-[#165b45] sm:text-xl">
                      {siteConfig?.hdtnSubmissionTitle?.trim() ||
                        'Nộp Video & Hình ảnh Hoạt động trải nghiệm'}
                    </h2>
                    <p className="mt-1 text-xs font-semibold text-[#2b6f59] sm:text-sm">
                      {siteConfig?.hdtnSubmissionNote?.trim() ||
                        'Học sinh bấm vào nút bên cạnh để mở đường link nộp video, hình ảnh thực hành Hoạt động trải nghiệm.'}
                    </p>
                  </div>
                </div>

                {safeHdtnUrl ? (
                  <a
                    href={safeHdtnUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[46px] shrink-0 items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-5 py-3 text-sm font-extrabold text-white shadow-md transition-all hover:-translate-y-0.5 hover:bg-emerald-700"
                  >
                    <span>Nộp video / hình ảnh ngay</span>
                    <ExternalLink className="h-4 w-4" />
                  </a>
                ) : (
                  <span className="inline-flex shrink-0 items-center rounded-2xl border border-emerald-200 bg-white/80 px-4 py-2.5 text-xs font-bold text-emerald-800">
                    Cô Tú chưa gắn đường link nộp bài (cập nhật tại mục Giáo viên)
                  </span>
                )}
              </div>
            </section>
          )}

          {/* Quick banner for teacher-assigned external review links in this subject */}
          {subjectLinks.length > 0 && (
            <section className="glass-panel rounded-3xl border border-purple-200/80 p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 font-display text-base font-extrabold text-[#4f1d4b]">
                  <Link2 className="h-4 w-4 text-[#7d26c9]" />
                  <span>Đường link ôn tập cô giao ({subjectLinks.length})</span>
                </h2>
                <button
                  type="button"
                  onClick={() => setSubTab('review')}
                  className="cursor-pointer text-xs font-extrabold text-[#7d26c9] hover:underline"
                >
                  Xem mục Ôn tập trực tuyến →
                </button>
              </div>
              <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {subjectLinks.map((link) => (
                  <a
                    key={link.id}
                    href={link.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center justify-between gap-3 rounded-2xl border border-purple-200 bg-white/85 px-4 py-3 text-left transition-all hover:-translate-y-0.5 hover:border-purple-400 hover:bg-white"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-extrabold text-[#4f1d4b]">
                        {link.title}
                      </p>
                      {link.note && (
                        <p className="truncate text-xs font-semibold text-[#6b4869]">
                          {link.note}
                        </p>
                      )}
                    </div>
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-purple-100 px-3 py-1.5 text-xs font-extrabold text-[#62335f]">
                      <span>Mở link</span>
                      <ExternalLink className="h-3.5 w-3.5" />
                    </span>
                  </a>
                ))}
              </div>
            </section>
          )}

          {subject.lessons.map((lesson) => {
            const imageAttachments = (lesson.attachments ?? []).filter(
              (a) => a.kind === 'image'
            );
            const docAttachments = (lesson.attachments ?? []).filter(
              (a) => a.kind !== 'image'
            );

            return (
              <section
                key={lesson.id}
                className="glass-panel rounded-3xl p-4 sm:p-6 md:p-7"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <BookOpen className="mt-1 h-5 w-5 shrink-0 text-[#7d26c9]" />
                    <div className="min-w-0">
                      <h2 className="font-display text-lg font-extrabold text-[#4f1d4b] sm:text-xl">
                        {lesson.title}
                      </h2>
                      {lesson.titleEn && lesson.titleEn !== lesson.title && (
                        <p className="text-xs font-extrabold text-[#7d26c9]">{lesson.titleEn}</p>
                      )}
                      <p className="mt-1.5 text-sm font-bold text-[#4f1d4b]">{lesson.summary}</p>
                      {lesson.summaryEn && (
                        <p className="text-xs font-semibold text-[#6b4869]">{lesson.summaryEn}</p>
                      )}
                    </div>
                  </div>

                  {onUpsertSubjectLesson && (
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openAppendPhotosUpload(lesson)}
                        aria-label={`Thêm hình ảnh vào bài ${lesson.title}`}
                        className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-xl bg-purple-100/90 px-3 py-1.5 text-xs font-extrabold text-[#5b2358] whitespace-nowrap transition-colors hover:bg-purple-200"
                      >
                        <ImagePlus className="h-3.5 w-3.5" />
                        <span>+ Thêm ảnh</span>
                      </button>

                      {isTeacherAuthorized && lesson.isCustom && onRemoveSubjectLesson && (
                        confirmDeleteLessonId === lesson.id ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmDeleteLessonId(null);
                                void onRemoveSubjectLesson(lesson.id).then(() =>
                                  handleSavedToast(`Đã xóa bài học "${lesson.title}".`)
                                );
                              }}
                              className="min-h-[38px] cursor-pointer rounded-xl bg-rose-600 px-2.5 py-1 text-xs font-extrabold text-white hover:bg-rose-700"
                            >
                              Xóa
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteLessonId(null)}
                              className="min-h-[38px] cursor-pointer rounded-xl bg-white px-2.5 py-1 text-xs font-bold text-[#5b2358] hover:bg-purple-50"
                            >
                              Hủy
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteLessonId(lesson.id)}
                            aria-label={`Xóa bài học ${lesson.title}`}
                            className="flex h-[38px] w-[38px] cursor-pointer items-center justify-center rounded-xl bg-rose-50 text-rose-700 transition-colors hover:bg-rose-100"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )
                      )}
                    </div>
                  )}
                </div>

                {lesson.keyPoints.length > 0 && (
                  <ul className="mt-4 space-y-2.5">
                    {lesson.keyPoints.map((point, idx) => (
                      <li
                        key={idx}
                        className="flex items-start gap-2.5 rounded-2xl bg-white/55 px-4 py-3 text-sm font-semibold text-[#4f1d4b] backdrop-blur-xs"
                      >
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#8a2be2]" />
                        <span>{point}</span>
                      </li>
                    ))}
                  </ul>
                )}

                {(imageAttachments.length > 0 || docAttachments.length > 0) && (
                  <div className="mt-5 space-y-4 border-t border-purple-200/60 pt-5">
                    <h3 className="flex items-center gap-2 font-display text-base font-extrabold text-[#4f1d4b]">
                      <Paperclip className="h-4 w-4 text-[#7d26c9]" />
                      <span>Nội dung &amp; Tài liệu bài học · Lesson Materials</span>
                    </h3>

                    {imageAttachments.length > 0 && (
                      <div className="space-y-4">
                        {imageAttachments.map((img) => (
                          <InlineImageAttachmentCard
                            key={img.id}
                            image={img}
                            onZoom={setLightboxImage}
                          />
                        ))}
                      </div>
                    )}

                    {docAttachments.length > 0 && (
                      <div className="space-y-4">
                        {docAttachments.map((docItem) => (
                          <InlineDocumentAttachmentCard
                            key={docItem.id}
                            docItem={docItem}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {lesson.flashcards.length > 0 && (
                  <div className="mt-6">
                    <h3 className="font-display text-base font-extrabold text-[#4f1d4b]">
                      Câu hỏi ôn nhanh bài học · Lesson Questions ({lesson.flashcards.length})
                    </h3>
                    <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      {lesson.flashcards.map((card, cIdx) => {
                        const cardKey = `${lesson.id}-${cIdx}`;
                        const isFlipped = Boolean(flippedMap[cardKey]);
                        return (
                          <button
                            key={cardKey}
                            type="button"
                            onClick={() => toggleCard(cardKey)}
                            className={`flex min-h-[116px] cursor-pointer flex-col items-center justify-center rounded-2xl border p-4 text-center transition-all ${
                              isFlipped
                                ? 'border-purple-300 bg-purple-600/90 text-white shadow-md backdrop-blur-md'
                                : 'border-white/90 bg-white/65 text-[#4f1d4b] hover:bg-white/90'
                            }`}
                          >
                            <span className="text-sm font-extrabold">
                              {isFlipped ? card.back : card.front}
                            </span>
                            <span
                              className={`mt-2 inline-flex items-center gap-1 text-[11px] font-bold ${
                                isFlipped ? 'text-purple-100' : 'text-[#7d4e78]'
                              }`}
                            >
                              <RotateCw className="h-3 w-3" />
                              {isFlipped ? 'Đáp án / Answer' : 'Lật thẻ / Flip'}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}

      {/* Image Lightbox Preview */}
      {lightboxImage && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={lightboxImage.name}
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => setLightboxImage(null)}
        >
          <div
            className="relative max-h-[90vh] max-w-4xl overflow-hidden rounded-3xl border-2 border-white bg-white p-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-2 flex items-center justify-between gap-3 px-2 pt-1">
              <p className="truncate text-sm font-extrabold text-[#4f1d4b]">
                {lightboxImage.name}
              </p>
              <div className="flex items-center gap-2">
                <a
                  href={buildLessonDownloadUrl(lightboxImage.url)}
                  download={lightboxImage.name}
                  className="inline-flex items-center gap-1 rounded-full bg-purple-100 px-3 py-1.5 text-xs font-extrabold text-[#5b2358] hover:bg-purple-200"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Tải ảnh</span>
                </a>
                <button
                  type="button"
                  onClick={() => setLightboxImage(null)}
                  aria-label="Đóng ảnh"
                  className="rounded-full bg-rose-50 p-1.5 text-rose-700 hover:bg-rose-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <img
              src={lightboxImage.url}
              alt={lightboxImage.name}
              className="max-h-[78vh] w-auto rounded-2xl object-contain"
            />
          </div>
        </div>
      )}
      {/* Teacher Quick Upload Modal inside Subject */}
      {uploadModalOpen && onAddSubjectLesson && onUpsertSubjectLesson && (
        <SubjectQuickUploadModal
          subject={subject}
          targetLesson={uploadTargetLesson}
          isTeacherAuthorized={isTeacherAuthorized}
          teacherNeedsSetup={teacherNeedsSetup}
          authError={authError}
          onTeacherLogin={onTeacherLogin}
          onTeacherFirstRunSetup={onTeacherFirstRunSetup}
          onAddSubjectLesson={onAddSubjectLesson}
          onUpsertSubjectLesson={onUpsertSubjectLesson}
          onClose={() => {
            setUploadModalOpen(false);
            setUploadTargetLesson(null);
          }}
          onSaved={handleSavedToast}
        />
      )}
    </div>
  );
}

export function StudyView({
  onNavigate,
  selectedSubjectId,
  onSelectSubject,
  customLessons = [],
  siteConfig,
  currentStudentName = '',
  onOpenStudentPicker = () => {},
  reviewQuizzes = [],
  reviewAttempts = [],
  reviewLinks = [],
  isTeacherAuthorized = false,
  teacherNeedsSetup = false,
  authError = '',
  onTeacherLogin = async () => false,
  onTeacherFirstRunSetup = async () => false,
  onAddSubjectLesson,
  onUpsertSubjectLesson,
  onRemoveSubjectLesson,
}: StudyViewProps) {
  const mergedSubjects = SUBJECTS_DATA.map((subj) => {
    const remoteForSubj = customLessons.filter((l) => l.subjectId === subj.id);
    return {
      ...subj,
      lessons: mergeSubjectLessons(subj.lessons, remoteForSubj),
    };
  });

  const activeSubject = mergedSubjects.find((s) => s.id === selectedSubjectId) ?? null;

  if (activeSubject) {
    return (
      <SubjectDetail
        subject={activeSubject}
        siteConfig={siteConfig}
        currentStudentName={currentStudentName}
        onOpenStudentPicker={onOpenStudentPicker}
        reviewQuizzes={reviewQuizzes}
        reviewAttempts={reviewAttempts}
        reviewLinks={reviewLinks}
        isTeacherAuthorized={isTeacherAuthorized}
        teacherNeedsSetup={teacherNeedsSetup}
        authError={authError}
        onTeacherLogin={onTeacherLogin}
        onTeacherFirstRunSetup={onTeacherFirstRunSetup}
        onAddSubjectLesson={onAddSubjectLesson}
        onUpsertSubjectLesson={onUpsertSubjectLesson}
        onRemoveSubjectLesson={onRemoveSubjectLesson}
        onBack={() => onSelectSubject(null)}
        onStartPractice={() => onNavigate('practice')}
      />
    );
  }

  return (
    <div className="mx-auto max-w-[1220px] px-5 pt-7 pb-14 md:px-8">
      <button
        type="button"
        onClick={() => onNavigate('home')}
        className="inline-flex cursor-pointer items-center gap-2 text-sm font-extrabold text-[#62335f] transition-colors hover:text-[#4f1d4b]"
      >
        <img
          src={ASSETS.btnHomepage}
          alt="Trang chủ - Homepage"
          referrerPolicy="no-referrer"
          className="h-11 w-auto object-contain"
        />
        <span>← Trang chủ / Home</span>
      </button>

      {/* Large Centered Learned Lessons Emblem — Minimal Text */}
      <div className="mt-2 flex flex-col items-center text-center">
        <img
          src={ASSETS.btnBaiHoc}
          alt="Bài học đã học - Learned Lessons"
          referrerPolicy="no-referrer"
          className="sticker-shadow h-36 w-auto object-contain md:h-48"
        />
        <h1 className="font-display mt-1 text-lg font-extrabold text-[#4f1d4b] md:text-xl">
          Bài học đã học &amp; Ôn tập trực tuyến · Learning &amp; Online Review
        </h1>
      </div>

      {/* Large Balanced Subject Sticker Buttons */}
      <div className="mt-7 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {mergedSubjects.map((subj) => {
          const quizCount = reviewQuizzes.filter(
            (q) => q.subjectId === subj.id && q.published
          ).length;
          const linkCount = reviewLinks.filter((l) => l.subjectId === subj.id).length;

          return (
            <button
              key={subj.id}
              type="button"
              onClick={() => onSelectSubject(subj.id)}
              aria-label={`${subj.name} - ${subj.englishLabel}`}
              className="glass-card group flex cursor-pointer flex-col items-center justify-center rounded-[2rem] px-5 py-6 text-center transition-all duration-200 hover:-translate-y-1.5 hover:shadow-2xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-700"
            >
              <div className="flex h-28 w-full items-center justify-center sm:h-32">
                {subj.stickerImage ? (
                  <img
                    src={subj.stickerImage}
                    alt={`${subj.name} - ${subj.englishLabel}`}
                    referrerPolicy="no-referrer"
                    className="sticker-shadow max-h-28 max-w-full w-auto object-contain transition-transform duration-200 group-hover:scale-105 sm:max-h-32"
                  />
                ) : (
                  <span className="font-display text-lg font-extrabold text-[#4f1d4b]">
                    {subj.name} · {subj.englishLabel}
                  </span>
                )}
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5">
                <span className="rounded-full bg-white/80 px-3 py-1 text-xs font-extrabold text-[#7d26c9]">
                  {subj.lessons.length} bài →
                </span>
                {quizCount > 0 && (
                  <span className="rounded-full bg-amber-100/90 px-2.5 py-1 text-[11px] font-extrabold text-amber-900">
                    ✨ {quizCount} đề ôn tập
                  </span>
                )}
                {linkCount > 0 && (
                  <span className="rounded-full bg-emerald-100/90 px-2.5 py-1 text-[11px] font-extrabold text-emerald-900">
                    🔗 {linkCount} link
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
