import assert from 'node:assert/strict';
import test from 'node:test';
import {
  letterToOptionIndex,
  normalizeDifficultyLevel,
  parseBulkQuizText,
  parseCsvToRows,
  parseQuizRowsFromTable,
} from './quizImportParser';

test('normalizeDifficultyLevel parses numbers and Vietnamese level labels', () => {
  assert.equal(normalizeDifficultyLevel(1), 1);
  assert.equal(normalizeDifficultyLevel('Mức 2'), 2);
  assert.equal(normalizeDifficultyLevel('Vận dụng cao - mức 3'), 3);
  assert.equal(normalizeDifficultyLevel('Nhận biết'), 1);
  assert.equal(normalizeDifficultyLevel('Thông hiểu'), 2);
});

test('letterToOptionIndex resolves A/B/C/D and numeric indices', () => {
  assert.equal(letterToOptionIndex('A'), 0);
  assert.equal(letterToOptionIndex('b.'), 1);
  assert.equal(letterToOptionIndex('Đáp án: C'), 2);
  assert.equal(letterToOptionIndex('D'), 3);
  assert.equal(letterToOptionIndex(2), 1);
  assert.equal(letterToOptionIndex('invalid'), -1);
});

test('parseBulkQuizText parses standard Vietnamese multi-line, asterisk, and inline options', () => {
  const sample = `
Câu 1: [Mức 1] [Chủ đề: Bảng nhân 6] Kết quả của phép tính 6 x 7 là bao nhiêu?
A. 36
*B. 42
C. 48

Câu 2: Số liền sau của 399 là số nào? [Mức 2]
A. 398   B. 400   C. 401
Đáp án: B
Giải thích: 399 + 1 = 400.

3. Một tuần lễ có mấy ngày?
A) 5 ngày
B) 6 ngày
C) 7 ngày
D) 8 ngày
Đáp án đúng: C
`;

  const res = parseBulkQuizText(sample, { defaultTopic: 'Chung', defaultLevel: 1 });
  assert.equal(res.questions.length, 3);

  assert.equal(res.questions[0].level, 1);
  assert.equal(res.questions[0].topic, 'Bảng nhân 6');
  assert.equal(res.questions[0].options.length, 3);
  assert.equal(res.questions[0].correctIndex, 1);
  assert.equal(res.questions[0].options[1], '42');

  assert.equal(res.questions[1].level, 2);
  assert.equal(res.questions[1].correctIndex, 1);
  assert.equal(res.questions[1].options[1], '400');
  assert.match(res.questions[1].explanation ?? '', /399 \+ 1 = 400/);

  assert.equal(res.questions[2].options.length, 4);
  assert.equal(res.questions[2].correctIndex, 2);
  assert.equal(res.questions[2].options[2], '7 ngày');
});

test('parseQuizRowsFromTable and parseCsvToRows parse Vietnamese Excel/CSV tables', () => {
  const csv = [
    'STT,Câu hỏi,A,B,C,D,Đáp án,Chủ đề,Mức độ,Giải thích',
    '1,"8 x 9 bằng bao nhiêu?",64,72,81,70,B,Bảng nhân 8,1,"8 nhân 9 bằng 72"',
    '2,"Chu vi hình vuông cạnh 5cm là:",15cm,20cm,25cm,,B,Hình học,2,"5 x 4 = 20cm"',
  ].join('\n');

  const rows = parseCsvToRows(csv);
  assert.equal(rows.length, 3);

  const parsed = parseQuizRowsFromTable(rows, { defaultTopic: 'Ôn tập', defaultLevel: 1 });
  assert.equal(parsed.questions.length, 2);
  assert.equal(parsed.questions[0].options.length, 4);
  assert.equal(parsed.questions[0].correctIndex, 1);
  assert.equal(parsed.questions[0].topic, 'Bảng nhân 8');
  assert.equal(parsed.questions[0].level, 1);

  assert.equal(parsed.questions[1].options.length, 3);
  assert.equal(parsed.questions[1].correctIndex, 1);
  assert.equal(parsed.questions[1].level, 2);
});

test('parseBulkQuizText recognizes image-only options A, B, C (inline, multi-line, markdown, URLs) and prompt images', () => {
  const sample = `
Câu 1: [Mức 1] Hình nào là hình vuông?
[IMG:/api/quiz-media/qm-prompt123456]
A.
[IMG:/api/quiz-media/qm-optA123456]
*B.
[IMG:/api/quiz-media/qm-optB123456]
C.
[IMG:/api/quiz-media/qm-optC123456]

Câu 2: Chọn hình đồng hồ chỉ 3 giờ:
A. [IMG:/api/quiz-media/qm-clock1]   B. [IMG:/api/quiz-media/qm-clock2]   C. [IMG:/api/quiz-media/qm-clock3]
Đáp án: C

Câu 3: Con vật nào biết bay?
A. https://example.com/cat.png
B. ![Chim sẻ](https://example.com/bird.jpg)
C. https://example.com/fish.webp
Đáp án: B
`;

  const parsed = parseBulkQuizText(sample, { defaultTopic: 'Hình học', defaultLevel: 1 });
  assert.equal(parsed.questions.length, 3);

  // Q1: multi-line image-only options + prompt image + asterisk on B
  assert.equal(parsed.questions[0].promptImage, '/api/quiz-media/qm-prompt123456');
  assert.deepEqual(parsed.questions[0].optionImages, [
    '/api/quiz-media/qm-optA123456',
    '/api/quiz-media/qm-optB123456',
    '/api/quiz-media/qm-optC123456',
  ]);
  assert.deepEqual(parsed.questions[0].options, ['', '', '']);
  assert.equal(parsed.questions[0].correctIndex, 1);

  // Q2: inline [IMG:...] options on one line
  assert.deepEqual(parsed.questions[1].optionImages, [
    '/api/quiz-media/qm-clock1',
    '/api/quiz-media/qm-clock2',
    '/api/quiz-media/qm-clock3',
  ]);
  assert.equal(parsed.questions[1].correctIndex, 2);

  // Q3: direct image URLs and markdown image with alt caption
  assert.deepEqual(parsed.questions[2].optionImages, [
    'https://example.com/cat.png',
    'https://example.com/bird.jpg',
    'https://example.com/fish.webp',
  ]);
  assert.equal(parsed.questions[2].options[1], 'Chim sẻ');
  assert.equal(parsed.questions[2].correctIndex, 1);
});

test('parseQuizRowsFromTable recognizes image URLs in option cells and prompt image column, and blocks unsafe URLs', () => {
  const rows = [
    ['Câu hỏi', 'Hình câu hỏi', 'A', 'B', 'C', 'Đáp án', 'Mức độ'],
    [
      'Biển báo nào là cấm đi ngược chiều?',
      'https://example.com/road.png',
      'https://example.com/sign-a.png',
      'https://example.com/sign-b.png',
      'https://example.com/sign-c.png',
      'A',
      '2',
    ],
    [
      'Ảnh không hợp lệ phải bị chặn',
      'javascript:alert(1)',
      'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
      'Phương án chữ B',
      'Phương án chữ C',
      'B',
      '1',
    ],
  ];

  const parsed = parseQuizRowsFromTable(rows, { defaultTopic: 'An toàn giao thông', defaultLevel: 1 });
  assert.equal(parsed.questions.length, 2);
  assert.equal(parsed.questions[0].promptImage, 'https://example.com/road.png');
  assert.deepEqual(parsed.questions[0].optionImages, [
    'https://example.com/sign-a.png',
    'https://example.com/sign-b.png',
    'https://example.com/sign-c.png',
  ]);
  assert.equal(parsed.questions[0].correctIndex, 0);

  // Unsafe prompt/option URLs must not become image fields
  assert.equal(parsed.questions[1].promptImage, undefined);
  assert.equal(parsed.questions[1].optionImages, undefined);
});

