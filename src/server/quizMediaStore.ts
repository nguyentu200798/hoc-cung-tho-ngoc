import crypto from 'node:crypto';
import { commitFirestoreWrites, getFirestoreDoc } from './firestoreRest.js';

const ALLOWED_QUIZ_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/bmp',
]);
const MAX_QUIZ_IMAGE_DATA_URL_LEN = 750_000;
export const QUIZ_MEDIA_ID_REGEX = /^qm-[a-zA-Z0-9_-]{6,40}$/;

const quizMediaCache = new Map<string, { mimeType: string; buffer: Buffer }>();

function cacheQuizMedia(mediaId: string, entry: { mimeType: string; buffer: Buffer }): void {
  if (quizMediaCache.has(mediaId)) {
    quizMediaCache.delete(mediaId);
  } else if (quizMediaCache.size >= 250) {
    const oldestKey = quizMediaCache.keys().next().value;
    if (oldestKey) quizMediaCache.delete(oldestKey);
  }
  quizMediaCache.set(mediaId, entry);
}

export function parseAndValidateImageDataUrl(raw: string): {
  mimeType: string;
  dataUrl: string;
  buffer: Buffer;
} {
  const trimmed = String(raw ?? '').trim();
  const match = trimmed.match(
    /^data:(image\/(?:png|jpeg|jpg|webp|gif|bmp));base64,([a-zA-Z0-9+/=\s]+)$/i
  );
  if (!match) {
    throw new Error(
      'Định dạng hình ảnh chưa hỗ trợ. Vui lòng chọn ảnh PNG, JPG, WEBP, GIF hoặc BMP.'
    );
  }
  const mimeType =
    match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  if (!ALLOWED_QUIZ_IMAGE_MIMES.has(mimeType)) {
    throw new Error('Định dạng hình ảnh không được phép.');
  }
  const base64Body = match[2].replace(/\s+/g, '');
  const dataUrl = `data:${mimeType};base64,${base64Body}`;
  if (dataUrl.length > MAX_QUIZ_IMAGE_DATA_URL_LEN) {
    throw new Error('Hình ảnh quá lớn (tối đa khoảng 500 KB sau khi nén).');
  }
  const buffer = Buffer.from(base64Body, 'base64');
  if (buffer.byteLength === 0) {
    throw new Error('Dữ liệu hình ảnh bị trống hoặc hỏng.');
  }
  return { mimeType, dataUrl, buffer };
}

export async function saveQuizMediaImage(params: {
  mimeType?: string;
  dataUrl: string;
}): Promise<string> {
  const validated = parseAndValidateImageDataUrl(params.dataUrl);
  const hash = crypto
    .createHash('sha256')
    .update(validated.dataUrl, 'utf8')
    .digest('hex')
    .slice(0, 18);
  const mediaId = `qm-${hash}`;

  if (!quizMediaCache.has(mediaId)) {
    const existing = await getFirestoreDoc<Record<string, unknown>>(
      'review_quiz_media',
      mediaId
    );
    if (!existing) {
      await commitFirestoreWrites([
        {
          type: 'set',
          collectionId: 'review_quiz_media',
          docId: mediaId,
          data: {
            isPublic: true,
            mimeType: validated.mimeType,
            dataUrl: validated.dataUrl,
          },
          serverTimestampFields: ['createdAt'],
        },
      ]);
    }
    cacheQuizMedia(mediaId, {
      mimeType: validated.mimeType,
      buffer: validated.buffer,
    });
  }

  return `/api/quiz-media/${mediaId}`;
}

export async function loadQuizMediaImage(
  mediaId: string
): Promise<{ mimeType: string; buffer: Buffer } | null> {
  if (!QUIZ_MEDIA_ID_REGEX.test(mediaId)) {
    return null;
  }

  const cached = quizMediaCache.get(mediaId);
  if (cached) {
    cacheQuizMedia(mediaId, cached);
    return cached;
  }

  const doc = await getFirestoreDoc<Record<string, unknown>>('review_quiz_media', mediaId);
  if (!doc || typeof doc.dataUrl !== 'string') {
    return null;
  }
  const validated = parseAndValidateImageDataUrl(doc.dataUrl);
  const entry = { mimeType: validated.mimeType, buffer: validated.buffer };
  cacheQuizMedia(mediaId, entry);
  return entry;
}
