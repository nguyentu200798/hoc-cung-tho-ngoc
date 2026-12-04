import {
  CheckCircle2,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Loader2,
  Lock,
  Paperclip,
  Plus,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useState } from 'react';
import type {
  LessonAttachment,
  SubjectId,
  SubjectItem,
  SubjectLesson,
} from '../types/classroom';
import {
  getAttachmentKindLabel,
  uploadLessonAttachmentFile,
} from '../utils/lessonAttachments';

interface SubjectQuickUploadModalProps {
  subject: SubjectItem;
  targetLesson: SubjectLesson | null;
  isTeacherAuthorized: boolean;
  teacherNeedsSetup: boolean;
  authError: string;
  onTeacherLogin: (password: string) => Promise<boolean>;
  onTeacherFirstRunSetup: (
    password: string,
    confirmPassword: string
  ) => Promise<boolean>;
  onAddSubjectLesson: (
    lesson: Omit<SubjectLesson, 'id' | 'isCustom'> & { subjectId: SubjectId }
  ) => Promise<void>;
  onUpsertSubjectLesson: (
    lesson: SubjectLesson & { subjectId: SubjectId }
  ) => Promise<void>;
  onClose: () => void;
  onSaved: (message: string) => void;
}

export function SubjectQuickUploadModal({
  subject,
  targetLesson,
  isTeacherAuthorized,
  teacherNeedsSetup,
  authError,
  onTeacherLogin,
  onTeacherFirstRunSetup,
  onAddSubjectLesson,
  onUpsertSubjectLesson,
  onClose,
  onSaved,
}: SubjectQuickUploadModalProps) {
  const isAppendMode = Boolean(targetLesson);

  // Teacher auth unlock states
  const [passwordInput, setPasswordInput] = useState('');
  const [confirmPasswordInput, setConfirmPasswordInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isAuthenticating, setIsAuthenticating] = useState(false);

  // Lesson & photo upload states
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [keyPointsRaw, setKeyPointsRaw] = useState('');
  const [attachments, setAttachments] = useState<LessonAttachment[]>([]);
  const [isUploadingFiles, setIsUploadingFiles] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  const existingAttachmentsCount = targetLesson?.attachments?.length ?? 0;
  const remainingSlots = Math.max(
    0,
    8 - existingAttachmentsCount - attachments.length
  );

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsAuthenticating(true);
    try {
      const ok = teacherNeedsSetup
        ? await onTeacherFirstRunSetup(passwordInput, confirmPasswordInput)
        : await onTeacherLogin(passwordInput);
      if (ok) {
        setPasswordInput('');
        setConfirmPasswordInput('');
        setShowPassword(false);
      }
    } finally {
      setIsAuthenticating(false);
    }
  };

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setErrorMessage('');

    const availableSlots = Math.max(
      0,
      8 - existingAttachmentsCount - attachments.length
    );
    if (availableSlots <= 0) {
      setErrorMessage('Mỗi bài học hỗ trợ tối đa 8 hình ảnh / tài liệu đính kèm.');
      return;
    }

    const files = Array.from(fileList).slice(0, availableSlots);
    setIsUploadingFiles(true);
    try {
      const uploaded: LessonAttachment[] = [];
      for (const file of files) {
        const item = await uploadLessonAttachmentFile(file);
        uploaded.push(item);
      }
      setAttachments((prev) => [...prev, ...uploaded]);
      if (!isAppendMode && !title.trim() && uploaded.length > 0) {
        const firstStem = uploaded[0].name.replace(/\.[^.]+$/, '').trim();
        if (firstStem) {
          setTitle(firstStem);
        }
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Không thể tải hình ảnh/tệp lên. Cô vui lòng thử lại.'
      );
    } finally {
      setIsUploadingFiles(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage('');

    if (isAppendMode && targetLesson) {
      if (attachments.length === 0) {
        setErrorMessage('Cô hãy chọn ít nhất 1 hình ảnh hoặc tài liệu để thêm vào bài học.');
        return;
      }
      setIsSaving(true);
      try {
        const mergedAttachments = [
          ...(targetLesson.attachments ?? []),
          ...attachments,
        ].slice(0, 8);
        await onUpsertSubjectLesson({
          ...targetLesson,
          subjectId: subject.id,
          attachments: mergedAttachments,
        });
        onSaved(
          `Đã thêm ${attachments.length} tệp/hình ảnh vào bài "${targetLesson.title}"!`
        );
        onClose();
      } catch (err) {
        setErrorMessage(
          err instanceof Error
            ? err.message
            : 'Không thể lưu hình ảnh vào bài học. Cô vui lòng thử lại.'
        );
      } finally {
        setIsSaving(false);
      }
      return;
    }

    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setErrorMessage('Cô vui lòng nhập tên bài học trước khi lưu.');
      return;
    }

    const keyPoints = keyPointsRaw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, 15);

    setIsSaving(true);
    try {
      await onAddSubjectLesson({
        subjectId: subject.id,
        title: cleanTitle,
        titleEn: cleanTitle,
        summary: summary.trim() || `Bài học môn ${subject.name}: ${cleanTitle}`,
        summaryEn: '',
        keyPoints,
        flashcards: [],
        attachments: attachments.length > 0 ? attachments : undefined,
      });
      onSaved(`Đã đăng bài học "${cleanTitle}" vào môn ${subject.name}!`);
      onClose();
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Không thể đăng bài học mới. Cô vui lòng thử lại.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={
        isAppendMode
          ? `Thêm hình ảnh vào bài ${targetLesson?.title ?? ''}`
          : `Đăng bài học và hình ảnh môn ${subject.name}`
      }
      className="fixed inset-0 z-[75] flex items-center justify-center bg-black/55 p-3.5 backdrop-blur-xs sm:p-5"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-[640px] overflow-y-auto rounded-[1.75rem] border border-white/95 bg-[#fffafc] p-5 shadow-2xl sm:p-7"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-extrabold text-[#7d26c9]">
              Môn {subject.name} · Chế độ Giáo viên
            </p>
            <h2 className="font-display mt-1 text-xl font-extrabold text-[#4f1d4b] sm:text-2xl">
              {!isTeacherAuthorized
                ? teacherNeedsSetup
                  ? 'Tạo mật khẩu giáo viên lần đầu'
                  : 'Đăng nhập Giáo viên để đăng bài'
                : isAppendMode
                  ? 'Thêm hình ảnh / tài liệu vào bài học'
                  : 'Đăng bài học & Hình ảnh mới'}
            </h2>
            {isTeacherAuthorized && isAppendMode && targetLesson && (
              <p className="mt-0.5 text-xs font-bold text-[#6b4869]">
                Bài học: {targetLesson.title}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng cửa sổ"
            className="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full bg-purple-50 text-[#5b2358] transition-colors hover:bg-purple-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {!isTeacherAuthorized ? (
          <form onSubmit={(e) => void handleAuthSubmit(e)} className="mt-5 space-y-4">
            <p className="text-sm font-semibold text-[#5b2358]">
              {teacherNeedsSetup
                ? 'Trang web chưa có mật khẩu giáo viên. Cô hãy đặt mật khẩu mới (tối thiểu 4 ký tự) để mở quyền đăng bài và hình ảnh ngay trong môn học này.'
                : 'Vui lòng nhập mật khẩu giáo viên để đăng bài học hoặc tải hình ảnh trực tiếp vào môn học này.'}
            </p>

            <div>
              <label
                htmlFor="subject-modal-teacher-password"
                className="mb-1.5 flex items-center gap-1.5 text-xs font-extrabold text-[#4f1d4b]"
              >
                {teacherNeedsSetup ? (
                  <ShieldCheck className="h-4 w-4 text-emerald-600" />
                ) : (
                  <Lock className="h-4 w-4 text-[#7d26c9]" />
                )}
                <span>
                  {teacherNeedsSetup
                    ? 'Mật khẩu giáo viên mới (tối thiểu 4 ký tự)'
                    : 'Mật khẩu giáo viên'}
                </span>
              </label>
              <div className="relative">
                <input
                  id="subject-modal-teacher-password"
                  type={showPassword ? 'text' : 'password'}
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  placeholder="Nhập mật khẩu giáo viên..."
                  autoComplete={teacherNeedsSetup ? 'new-password' : 'current-password'}
                  className="w-full rounded-2xl border border-purple-200 bg-white py-3 pr-12 pl-4 text-sm font-bold text-[#4f1d4b] focus:border-purple-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                  className="absolute top-1/2 right-3 -translate-y-1/2 rounded-xl p-1.5 text-[#7d26c9] hover:bg-purple-50"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {teacherNeedsSetup && (
              <div>
                <label
                  htmlFor="subject-modal-teacher-confirm"
                  className="mb-1.5 block text-xs font-extrabold text-[#4f1d4b]"
                >
                  Nhập lại mật khẩu để xác nhận
                </label>
                <input
                  id="subject-modal-teacher-confirm"
                  type={showPassword ? 'text' : 'password'}
                  value={confirmPasswordInput}
                  onChange={(e) => setConfirmPasswordInput(e.target.value)}
                  placeholder="Nhập lại mật khẩu..."
                  autoComplete="new-password"
                  className="w-full rounded-2xl border border-purple-200 bg-white px-4 py-3 text-sm font-bold text-[#4f1d4b] focus:border-purple-500 focus:outline-none"
                />
              </div>
            )}

            {authError && (
              <div
                role="alert"
                className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-bold text-rose-800"
              >
                {authError}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] cursor-pointer rounded-2xl bg-purple-50 px-5 py-2.5 text-sm font-bold text-[#5b2358] hover:bg-purple-100"
              >
                Đóng
              </button>
              <button
                type="submit"
                disabled={isAuthenticating}
                className="btn-violet min-h-[44px] cursor-pointer rounded-2xl px-6 py-2.5 text-sm font-extrabold disabled:opacity-60"
              >
                {isAuthenticating
                  ? 'Đang xác nhận...'
                  : teacherNeedsSetup
                    ? 'Lưu mật khẩu & Tiếp tục'
                    : 'Mở khóa đăng bài →'}
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={(e) => void handleSave(e)} className="mt-5 space-y-4">
            {!isAppendMode && (
              <>
                <div>
                  <label
                    htmlFor="quick-lesson-title"
                    className="mb-1.5 block text-xs font-extrabold text-[#4f1d4b]"
                  >
                    Tên bài học *
                  </label>
                  <input
                    id="quick-lesson-title"
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder={`Ví dụ: Bài ôn tập tuần này môn ${subject.name}`}
                    className="w-full rounded-2xl border border-purple-200 bg-white px-4 py-3 text-sm font-bold text-[#4f1d4b] placeholder:font-semibold placeholder:text-purple-300 focus:border-purple-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="quick-lesson-summary"
                    className="mb-1.5 block text-xs font-extrabold text-[#4f1d4b]"
                  >
                    Tóm tắt / Lời dặn của cô (không bắt buộc)
                  </label>
                  <input
                    id="quick-lesson-summary"
                    type="text"
                    value={summary}
                    onChange={(e) => setSummary(e.target.value)}
                    placeholder="Ví dụ: Các con xem hình bài giảng và chép lại phần ghi nhớ nhé!"
                    className="w-full rounded-2xl border border-purple-200 bg-white px-4 py-2.5 text-sm font-semibold text-[#4f1d4b] placeholder:text-purple-300 focus:border-purple-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="quick-lesson-points"
                    className="mb-1.5 block text-xs font-extrabold text-[#4f1d4b]"
                  >
                    Nội dung / Ý chính bài học (mỗi dòng 1 ý, không bắt buộc)
                  </label>
                  <textarea
                    id="quick-lesson-points"
                    rows={3}
                    value={keyPointsRaw}
                    onChange={(e) => setKeyPointsRaw(e.target.value)}
                    placeholder={'Ý 1: ...\nÝ 2: ...'}
                    className="w-full rounded-2xl border border-purple-200 bg-white px-4 py-2.5 text-sm font-semibold text-[#4f1d4b] placeholder:text-purple-300 focus:border-purple-500 focus:outline-none"
                  />
                </div>
              </>
            )}

            {/* Image & File Uploader */}
            <div className="rounded-2xl border border-dashed border-purple-300 bg-purple-50/45 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="flex items-center gap-1.5 text-sm font-extrabold text-[#4f1d4b]">
                    <ImageIcon className="h-4 w-4 text-[#7d26c9]" />
                    <span>Tải hình ảnh bài học / Tài liệu</span>
                  </p>
                  <p className="mt-0.5 text-xs font-semibold text-[#6b4869]">
                    Chọn 1 hoặc nhiều ảnh (.jpg, .png, .webp) hoặc tệp bài giảng (còn {remainingSlots} lượt đính kèm).
                  </p>
                </div>

                <label
                  className={`inline-flex min-h-[42px] cursor-pointer items-center gap-1.5 rounded-xl bg-purple-600 px-4 py-2 text-xs font-extrabold text-white shadow-xs transition-colors hover:bg-purple-700 ${
                    isUploadingFiles || remainingSlots <= 0 ? 'pointer-events-none opacity-60' : ''
                  }`}
                >
                  {isUploadingFiles ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Upload className="h-4 w-4" />
                  )}
                  <span>{isUploadingFiles ? 'Đang tải ảnh lên...' : 'Chọn hình ảnh / Tệp'}</span>
                  <input
                    type="file"
                    multiple
                    accept="image/*,.pdf,.docx,.doc"
                    disabled={isUploadingFiles || remainingSlots <= 0}
                    onChange={(e) => {
                      void handleFilesSelected(e.target.files).finally(() => {
                        e.target.value = '';
                      });
                    }}
                    className="sr-only"
                  />
                </label>
              </div>

              {attachments.length > 0 && (
                <div className="mt-3.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {attachments.map((att) => {
                    const kindMeta = getAttachmentKindLabel(att.kind);
                    return (
                      <div
                        key={att.id}
                        className="flex items-center gap-2.5 rounded-xl border border-purple-200 bg-white p-2.5 shadow-2xs"
                      >
                        {att.kind === 'image' ? (
                          <img
                            src={att.url}
                            alt={att.name}
                            referrerPolicy="no-referrer"
                            className="h-12 w-12 shrink-0 rounded-lg object-cover"
                          />
                        ) : (
                          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-purple-100 text-[#7d26c9]">
                            <Paperclip className="h-5 w-5" />
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-extrabold text-[#4f1d4b]">
                            {att.name}
                          </p>
                          <p className="text-[11px] font-semibold text-[#7d4e78]">
                            {kindMeta.label}
                            {att.sizeLabel ? ` · ${att.sizeLabel}` : ''}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setAttachments((prev) => prev.filter((item) => item.id !== att.id))
                          }
                          aria-label={`Xóa tệp ${att.name}`}
                          className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-rose-600 hover:bg-rose-50"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {errorMessage && (
              <div
                role="alert"
                className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-bold text-rose-800"
              >
                {errorMessage}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] cursor-pointer rounded-2xl bg-purple-50 px-5 py-2.5 text-sm font-bold text-[#5b2358] hover:bg-purple-100"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={isSaving || isUploadingFiles}
                className="btn-violet inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-2xl px-6 py-2.5 text-sm font-extrabold disabled:opacity-60"
              >
                {isSaving ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : isAppendMode ? (
                  <CheckCircle2 className="h-4 w-4" />
                ) : (
                  <Plus className="h-4 w-4" />
                )}
                <span>
                  {isSaving
                    ? 'Đang lưu...'
                    : isAppendMode
                      ? 'Lưu hình ảnh vào bài học'
                      : 'Đăng bài học ngay'}
                </span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
