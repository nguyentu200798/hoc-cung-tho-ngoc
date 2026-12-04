import type {
  QuizDifficultyLevel,
  ReviewQuizQuestion,
} from '../types/classroom';

export interface BulkParseResult {
  questions: ReviewQuizQuestion[];
  warnings: string[];
}

export interface BulkParseDefaults {
  defaultTopic?: string;
  defaultLevel?: QuizDifficultyLevel;
}

const OPTION_LETTERS = ['A', 'B', 'C', 'D'] as const;

function makeQuestionId(index: number): string {
  const rand = Math.random().toString(36).slice(2, 6);
  return `q-${index + 1}-${rand}`;
}

export function sanitizeQuizImageUrl(raw: unknown): string {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return '';

  // Allow safe internal quiz/lesson media paths without path traversal
  if (/^\/(?:api\/quiz-media|lesson-files|assets)\/[a-zA-Z0-9._/%-]+$/.test(trimmed)) {
    if (trimmed.includes('..')) return '';
    return trimmed.slice(0, 1000);
  }

  // Allow raster data URIs only (never SVG to prevent script injection)
  if (/^data:image\/(?:png|jpeg|jpg|webp|gif|bmp);base64,[a-zA-Z0-9+/=\s]+$/i.test(trimmed)) {
    const compact = trimmed.replace(/\s+/g, '');
    return compact.length <= 750_000 ? compact : '';
  }

  // Allow external http/https URLs
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.toString().slice(0, 1000);
      }
    } catch {
      return '';
    }
  }

  return '';
}

function looksLikeDirectImageUrl(value: string): boolean {
  const s = value.trim();
  if (!s) return false;
  if (/^\/api\/quiz-media\/[a-zA-Z0-9_-]+$/.test(s)) return true;
  if (/^data:image\/(?:png|jpeg|jpg|webp|gif|bmp);base64,/i.test(s)) return true;
  if (/^https?:\/\/\S+\.(?:png|jpe?g|webp|gif|bmp)(?:[?#]\S*)?$/i.test(s)) return true;
  if (/^https?:\/\/(?:lh\d+\.googleusercontent\.com|drive\.google\.com\/uc\?|i\.imgur\.com|images\.unsplash\.com)\S*$/i.test(s)) {
    return true;
  }
  return false;
}

export function extractImageFromText(raw: string): {
  text: string;
  imageUrl: string;
} {
  let working = String(raw ?? '').trim();
  let foundUrl = '';

  const captureFirst = (candidate: string): boolean => {
    if (foundUrl) return false;
    const safe = sanitizeQuizImageUrl(candidate);
    if (safe) {
      foundUrl = safe;
      return true;
    }
    return false;
  };

  // 1. Explicit [IMG:...] token (used by Word .docx extractor and manual syntax)
  working = working.replace(/\[IMG:([^\]]+)\]/gi, (match, inner) => {
    if (captureFirst(String(inner).trim())) {
      return ' ';
    }
    return match;
  });

  // 2. Markdown image ![alt](url)
  working = working.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (match, alt, url) => {
    if (captureFirst(String(url).trim())) {
      return String(alt ?? '').trim() ? ` ${String(alt).trim()} ` : ' ';
    }
    return match;
  });

  // 3. Raw HTML <img src="...">
  working = working.replace(/<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi, (match, url) => {
    if (captureFirst(String(url).trim())) {
      return ' ';
    }
    return match;
  });

  // 4. Direct image URL (standalone or embedded token in line/cell)
  if (!foundUrl) {
    const trimmed = working.trim();
    if (looksLikeDirectImageUrl(trimmed)) {
      if (captureFirst(trimmed)) {
        working = '';
      }
    } else {
      working = working.replace(
        /(https?:\/\/\S+\.(?:png|jpe?g|webp|gif|bmp)(?:[?#]\S*)?|\/api\/quiz-media\/[a-zA-Z0-9_-]+)/gi,
        (match) => {
          if (captureFirst(match)) {
            return ' ';
          }
          return match;
        }
      );
    }
  }

  const cleanText = working.replace(/\s{2,}/g, ' ').trim();
  return { text: cleanText, imageUrl: foundUrl };
}

export function normalizeDifficultyLevel(
  raw: unknown,
  fallback: QuizDifficultyLevel = 1
): QuizDifficultyLevel {
  if (typeof raw === 'number') {
    if (raw === 1 || raw === 2 || raw === 3) return raw;
  }
  const str = String(raw ?? '').trim().toLowerCase();
  if (!str) return fallback;
  const numMatch = str.match(/[123]/);
  if (numMatch) {
    const n = Number(numMatch[0]);
    if (n === 1 || n === 2 || n === 3) return n;
  }
  if (str.includes('khó') || str.includes('vận dụng') || str.includes('hard')) return 3;
  if (str.includes('trung bình') || str.includes('hiểu') || str.includes('medium')) return 2;
  if (str.includes('dễ') || str.includes('biết') || str.includes('easy')) return 1;
  return fallback;
}

export function letterToOptionIndex(raw: unknown): number {
  const cleaned = String(raw ?? '').trim().toUpperCase();
  if (!cleaned) return -1;
  const matched = cleaned.match(
    /^(?:ĐÁP ÁN(?:\s+ĐÚNG)?|ĐA|ANSWER|KEY)?[\s:\-]*([A-D])(?:[\.\)\:]|\b)|\b([A-D])\b/
  );
  const letter = matched ? matched[1] || matched[2] : '';
  if (letter) {
    return OPTION_LETTERS.indexOf(letter as (typeof OPTION_LETTERS)[number]);
  }
  const num = Number(cleaned);
  if (Number.isInteger(num) && num >= 1 && num <= 4) {
    return num - 1;
  }
  return -1;
}

function splitInlineOptions(line: string): string[] {
  // Split lines like "A. 12   B. 14   C. 16" or "A. [IMG:...]   B. [IMG:...]   C. [IMG:...]"
  // Also handles "A.[IMG:...] B.[IMG:...]" or "*A) Mèo   B) Chó   C) Gà"
  const regex = /(?:^|\s{2,}|\t)(\*?[A-D]\*?[\.\)\:]\s*)/g;
  const matches = [...line.matchAll(regex)];
  if (matches.length <= 1) {
    // Secondary pass: split single-space separated options when containing [IMG:...] tokens
    if (/\[IMG:/i.test(line)) {
      const imgOptRegex = /(?:^|\s)(\*?[A-D]\*?[\.\)\:]\s*)/g;
      const imgMatches = [...line.matchAll(imgOptRegex)];
      if (imgMatches.length > 1) {
        const imgParts: string[] = [];
        for (let i = 0; i < imgMatches.length; i++) {
          const start = imgMatches[i].index ?? 0;
          const end =
            i + 1 < imgMatches.length ? (imgMatches[i + 1].index ?? line.length) : line.length;
          const chunk = line.slice(start, end).trim();
          if (chunk) imgParts.push(chunk);
        }
        return imgParts;
      }
    }
    return [line];
  }

  const parts: string[] = [];
  for (let i = 0; i < matches.length; i++) {
    const start = matches[i].index ?? 0;
    const end = i + 1 < matches.length ? (matches[i + 1].index ?? line.length) : line.length;
    const chunk = line.slice(start, end).trim();
    if (chunk) parts.push(chunk);
  }
  return parts;
}

export function parseBulkQuizText(
  rawText: string,
  defaults: BulkParseDefaults = {}
): BulkParseResult {
  const defaultTopic = (defaults.defaultTopic ?? '').trim() || 'Tổng hợp';
  const defaultLevel = defaults.defaultLevel ?? 1;

  const normalizedText = rawText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\u00a0/g, ' ');

  const rawLines = normalizedText
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const lines: string[] = [];
  for (const line of rawLines) {
    const split = splitInlineOptions(line);
    lines.push(...split);
  }

  const questions: ReviewQuizQuestion[] = [];
  const warnings: string[] = [];

  interface DraftOption {
    letter: string;
    text: string;
    imageUrl: string;
    starred: boolean;
  }

  interface DraftQuestion {
    prompt: string;
    promptImage: string;
    options: DraftOption[];
    explicitAnswerIdx: number;
    level: QuizDifficultyLevel;
    topic: string;
    explanation: string;
  }

  let current: DraftQuestion | null = null;

  const flushCurrent = () => {
    if (!current) return;
    const prompt = current.prompt.trim();
    const validOpts = current.options
      .map((o) => ({
        ...o,
        text: o.text.trim(),
        imageUrl: sanitizeQuizImageUrl(o.imageUrl),
      }))
      .filter((o) => o.text.length > 0 || o.imageUrl.length > 0)
      .slice(0, 4);

    if (!prompt && !current.promptImage) {
      current = null;
      return;
    }

    if (validOpts.length < 2) {
      warnings.push(
        `Bỏ qua "${(prompt || 'Câu hỏi hình ảnh').slice(0, 50)}..." vì chưa đủ phương án A, B, C.`
      );
      current = null;
      return;
    }

    let correctIndex = current.explicitAnswerIdx;
    if (correctIndex < 0) {
      correctIndex = validOpts.findIndex((o) => o.starred);
    }
    if (correctIndex < 0 || correctIndex >= validOpts.length) {
      correctIndex = 0;
      warnings.push(
        `Câu ${questions.length + 1} ("${(prompt || 'Câu hỏi hình ảnh').slice(0, 42)}...") chưa ghi rõ đáp án — tạm chọn A, cô hãy kiểm tra lại nhé.`
      );
    }

    const hasOptionImages = validOpts.some((o) => o.imageUrl.length > 0);
    const safePromptImage = sanitizeQuizImageUrl(current.promptImage);

    questions.push({
      id: makeQuestionId(questions.length),
      prompt: (prompt || 'Quan sát hình ảnh và chọn đáp án đúng:').slice(0, 400),
      ...(safePromptImage ? { promptImage: safePromptImage } : {}),
      options: validOpts.map((o) => o.text.slice(0, 220)),
      ...(hasOptionImages ? { optionImages: validOpts.map((o) => o.imageUrl) } : {}),
      correctIndex,
      level: current.level,
      topic: current.topic.slice(0, 100) || defaultTopic,
      explanation: current.explanation.trim().slice(0, 300) || undefined,
    });
    current = null;
  };

  const questionHeaderRe = /^(?:Câu|Cau|Bài|Bai|Question|Q)?\s*(\d+)\s*[\.\:\)\-]\s*(.*)$/i;
  // Allows empty text after "A." when the option's image appears on the next line!
  const optionRe = /^(\*?)\s*([A-D])\s*(\*?)\s*[\.\)\:\-]\s*(.*)$/i;
  const answerRe =
    /^(?:Đáp\s*án(?:\s*đúng)?|Dap\s*an(?:\s*dung)?|ĐA|DA|Answer|Key|Correct)\s*[\:\=\-\s]\s*(.+)$/i;
  const levelLineRe = /^(?:Mức\s*(?:độ)?|Muc\s*(?:do)?|Level)\s*[\:\=\-]\s*(.+)$/i;
  const topicLineRe = /^(?:Chủ\s*đề|Chu\s*de|Topic)\s*[\:\=\-]\s*(.+)$/i;
  const explanationRe = /^(?:Giải\s*thích|Giai\s*thich|Hướng\s*dẫn|Explanation)\s*[\:\=\-]\s*(.+)$/i;

  const extractInlineTags = (text: string): {
    cleanText: string;
    level?: QuizDifficultyLevel;
    topic?: string;
  } => {
    let clean = text;
    let detectedLevel: QuizDifficultyLevel | undefined;
    let detectedTopic: string | undefined;

    clean = clean.replace(
      /[\[\(]\s*(?:Mức\s*(?:độ)?|Muc\s*(?:do)?|Level|M)\s*[\:\-]?\s*([123])\s*[\]\)]/gi,
      (_m, lvl) => {
        detectedLevel = normalizeDifficultyLevel(lvl, defaultLevel);
        return '';
      }
    );

    clean = clean.replace(
      /[\[\(]\s*(?:Chủ\s*đề|Chu\s*de|Topic)\s*[\:\-]\s*([^\]\)]+)[\]\)]/gi,
      (_m, tp) => {
        detectedTopic = String(tp).trim();
        return '';
      }
    );

    return {
      cleanText: clean.replace(/\s{2,}/g, ' ').trim(),
      level: detectedLevel,
      topic: detectedTopic,
    };
  };

  for (const line of lines) {
    // 1. Check answer line
    const ansMatch = line.match(answerRe);
    if (ansMatch && current) {
      const idx = letterToOptionIndex(ansMatch[1]);
      if (idx >= 0) {
        current.explicitAnswerIdx = idx;
      } else {
        const ansText = ansMatch[1].trim().toLowerCase();
        const byText = current.options.findIndex(
          (o) => o.text.trim().toLowerCase() === ansText
        );
        if (byText >= 0) current.explicitAnswerIdx = byText;
      }
      continue;
    }

    // 2. Check level metadata line
    const lvlMatch = line.match(levelLineRe);
    if (lvlMatch && current) {
      current.level = normalizeDifficultyLevel(lvlMatch[1], current.level);
      continue;
    }

    // 3. Check topic metadata line
    const topicMatch = line.match(topicLineRe);
    if (topicMatch && current) {
      current.topic = topicMatch[1].trim() || current.topic;
      continue;
    }

    // 4. Check explanation line
    const expMatch = line.match(explanationRe);
    if (expMatch && current) {
      current.explanation = expMatch[1].trim();
      continue;
    }

    // 5. Check option line (A., B., C., D. — with text, image, both, or image on next line)
    const optMatch = line.match(optionRe);
    if (optMatch && current) {
      const starPrefix = optMatch[1] === '*';
      const letter = optMatch[2].toUpperCase();
      const starAfterLetter = optMatch[3] === '*';
      let rawOptBody = optMatch[4].trim();
      let starSuffix = false;
      if (/\(\*\)$|\*$/.test(rawOptBody)) {
        starSuffix = true;
        rawOptBody = rawOptBody.replace(/\s*\(\*\)$|\s*\*$/, '').trim();
      }
      const { text: optText, imageUrl } = extractImageFromText(rawOptBody);
      current.options.push({
        letter,
        text: optText,
        imageUrl,
        starred: starPrefix || starAfterLetter || starSuffix,
      });
      continue;
    }

    // 6. Check standalone image line (belongs to last option if awaiting image, or question prompt!)
    const standaloneImg = extractImageFromText(line);
    if (standaloneImg.imageUrl && current) {
      const lastOpt = current.options[current.options.length - 1];
      if (lastOpt && !lastOpt.imageUrl) {
        lastOpt.imageUrl = standaloneImg.imageUrl;
        if (standaloneImg.text && !lastOpt.text) {
          lastOpt.text = standaloneImg.text;
        }
        continue;
      }
      if (current.options.length === 0 && !current.promptImage) {
        current.promptImage = standaloneImg.imageUrl;
        if (standaloneImg.text) {
          current.prompt = `${current.prompt} ${standaloneImg.text}`.trim();
        }
        continue;
      }
    }

    // 7. Check new numbered question line
    const qMatch = line.match(questionHeaderRe);
    if (qMatch) {
      flushCurrent();
      const tagged = extractInlineTags(qMatch[2]);
      const extracted = extractImageFromText(tagged.cleanText);
      current = {
        prompt: extracted.text,
        promptImage: extracted.imageUrl,
        options: [],
        explicitAnswerIdx: -1,
        level: tagged.level ?? defaultLevel,
        topic: tagged.topic ?? defaultTopic,
        explanation: '',
      };
      continue;
    }

    // 8. Unnumbered question start (if no current question OR previous already has >= 2 complete options)
    const completedOptionCount = current
      ? current.options.filter((o) => o.text.length > 0 || o.imageUrl.length > 0).length
      : 0;

    if (!current || completedOptionCount >= 2) {
      flushCurrent();
      const tagged = extractInlineTags(line);
      const extracted = extractImageFromText(tagged.cleanText);
      current = {
        prompt: extracted.text,
        promptImage: extracted.imageUrl,
        options: [],
        explicitAnswerIdx: -1,
        level: tagged.level ?? defaultLevel,
        topic: tagged.topic ?? defaultTopic,
        explanation: '',
      };
    } else if (current.options.length > 0) {
      // Continuation text right after an option (e.g. caption under option image)
      const lastOpt = current.options[current.options.length - 1];
      const extracted = extractImageFromText(line);
      if (extracted.imageUrl && !lastOpt.imageUrl) {
        lastOpt.imageUrl = extracted.imageUrl;
      }
      if (extracted.text) {
        lastOpt.text = `${lastOpt.text} ${extracted.text}`.trim();
      }
    } else {
      // Continuation of question prompt
      const extracted = extractImageFromText(line);
      if (extracted.imageUrl && !current.promptImage) {
        current.promptImage = extracted.imageUrl;
      }
      if (extracted.text) {
        current.prompt = `${current.prompt} ${extracted.text}`.trim();
      }
    }
  }

  flushCurrent();

  if (questions.length === 0) {
    warnings.push(
      'Chưa nhận diện được câu hỏi nào. Hãy nhập theo dạng "Câu 1: ...", các phương án "A. ...", "B. ...", "C. ..." (có thể kèm hình ảnh) và dòng "Đáp án: A".'
    );
  }

  return { questions, warnings };
}

export function parseQuizRowsFromTable(
  rows: string[][],
  defaults: BulkParseDefaults = {}
): BulkParseResult {
  const defaultTopic = (defaults.defaultTopic ?? '').trim() || 'Tổng hợp';
  const defaultLevel = defaults.defaultLevel ?? 1;

  const cleanRows = rows
    .map((r) => r.map((cell) => String(cell ?? '').trim()))
    .filter((r) => r.some((cell) => cell.length > 0));

  if (cleanRows.length === 0) {
    return {
      questions: [],
      warnings: ['Tệp bảng tính trống, chưa có câu hỏi nào.'],
    };
  }

  const headerRow = cleanRows[0].map((h) =>
    h
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
  );

  const hasHeader = headerRow.some(
    (h) =>
      h.includes('cau hoi') ||
      h.includes('question') ||
      h.includes('dap an') ||
      h.includes('phuong an') ||
      h === 'a' ||
      h === 'b'
  );

  const findCol = (patterns: RegExp[], fallback: number): number => {
    if (!hasHeader) return fallback;
    const idx = headerRow.findIndex((h) => patterns.some((re) => re.test(h)));
    return idx >= 0 ? idx : fallback;
  };

  const findHeaderCol = (patterns: RegExp[]): number => {
    if (!hasHeader) return -1;
    return headerRow.findIndex((h) => patterns.some((re) => re.test(h)));
  };

  const colPrompt = findCol([/^cau\s*hoi$/, /cau\s*hoi/, /question/, /noi\s*dung/], 0);
  const colPromptImg = hasHeader
    ? headerRow.findIndex(
        (h, idx) =>
          idx !== colPrompt &&
          /(hinh|anh|image)/.test(h) &&
          !/\b[abcd]$/.test(h)
      )
    : -1;
  const colA = findCol([/^a$/, /phuong\s*an\s*a$/, /dap\s*an\s*a$/, /option\s*a$/, /^lua\s*chon\s*a$/, /(hinh|anh)\s*a$/], 1);
  const colB = findCol([/^b$/, /phuong\s*an\s*b$/, /dap\s*an\s*b$/, /option\s*b$/, /^lua\s*chon\s*b$/, /(hinh|anh)\s*b$/], 2);
  const colC = findCol([/^c$/, /phuong\s*an\s*c$/, /dap\s*an\s*c$/, /option\s*c$/, /^lua\s*chon\s*c$/, /(hinh|anh)\s*c$/], 3);
  const colD = hasHeader
    ? findHeaderCol([/^d$/, /phuong\s*an\s*d$/, /dap\s*an\s*d$/, /option\s*d$/, /^lua\s*chon\s*d$/, /(hinh|anh)\s*d$/])
    : 4;
  const colAnswer = findCol([/dap\s*an\s*dung/, /^dap\s*an$/, /^answer$/, /^key$/, /^da$/], hasHeader ? 5 : 4);
  const colLevel = hasHeader ? findHeaderCol([/muc\s*do/, /^muc$/, /level/]) : 5;
  const colTopic = hasHeader ? findHeaderCol([/chu\s*de/, /topic/]) : 6;
  const colExplanation = hasHeader ? findHeaderCol([/giai\s*thich/, /explanation/, /ghi\s*chu/]) : 7;

  const dataRows = hasHeader ? cleanRows.slice(1) : cleanRows;
  const questions: ReviewQuizQuestion[] = [];
  const warnings: string[] = [];

  for (let i = 0; i < dataRows.length; i++) {
    const row = dataRows[i];
    const promptExtracted = extractImageFromText((row[colPrompt] ?? '').trim());
    const explicitPromptImg =
      colPromptImg >= 0 ? sanitizeQuizImageUrl(row[colPromptImg] ?? '') : '';
    const promptImage = explicitPromptImg || promptExtracted.imageUrl;
    const prompt = promptExtracted.text;

    if (!prompt && !promptImage) continue;

    const rawCells = [
      (row[colA] ?? '').trim(),
      (row[colB] ?? '').trim(),
      (row[colC] ?? '').trim(),
      colD >= 0 && colD !== colC && colD !== colAnswer ? (row[colD] ?? '').trim() : '',
    ];

    const parsedOptions = rawCells
      .map((cell) => extractImageFromText(cell))
      .filter((opt) => opt.text.length > 0 || opt.imageUrl.length > 0)
      .slice(0, 4);

    if (parsedOptions.length < 2) {
      warnings.push(`Dòng ${i + (hasHeader ? 2 : 1)}: thiếu phương án A, B, C.`);
      continue;
    }

    const options = parsedOptions.map((o) => o.text.slice(0, 220));
    const hasOptionImages = parsedOptions.some((o) => o.imageUrl.length > 0);

    const answerCell = (row[colAnswer] ?? '').trim();
    let correctIndex = letterToOptionIndex(answerCell);
    if (correctIndex < 0 && answerCell) {
      correctIndex = options.findIndex(
        (opt) => opt.length > 0 && opt.toLowerCase() === answerCell.toLowerCase()
      );
    }
    if (correctIndex < 0 || correctIndex >= options.length) {
      correctIndex = 0;
      warnings.push(
        `Dòng ${i + (hasHeader ? 2 : 1)}: chưa rõ đáp án ("${answerCell}") — tạm chọn A.`
      );
    }

    const level = normalizeDifficultyLevel(row[colLevel], defaultLevel);
    const topic = (row[colTopic] ?? '').trim() || defaultTopic;
    const explanation = (row[colExplanation] ?? '').trim() || undefined;

    questions.push({
      id: makeQuestionId(questions.length),
      prompt: (prompt || 'Quan sát hình ảnh và chọn đáp án đúng:').slice(0, 400),
      ...(promptImage ? { promptImage } : {}),
      options,
      ...(hasOptionImages ? { optionImages: parsedOptions.map((o) => o.imageUrl) } : {}),
      correctIndex,
      level,
      topic: topic.slice(0, 100),
      explanation: explanation ? explanation.slice(0, 300) : undefined,
    });
  }

  return { questions, warnings };
}

export function parseCsvToRows(csvText: string): string[][] {
  const cleaned = csvText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inQuotes) {
      if (ch === '"' && cleaned[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',' || ch === '\t' || ch === ';') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((cell) => cell.length > 0)) rows.push(row);
  return rows;
}
