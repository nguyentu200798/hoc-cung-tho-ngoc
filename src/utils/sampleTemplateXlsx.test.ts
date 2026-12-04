import assert from 'node:assert/strict';
import test from 'node:test';
import { parseXlsxFirstSheetRows } from '../server/xlsxCodec';
import { parseQuizRowsFromTable } from './quizImportParser';
import { buildSampleTemplateXlsxBytes } from './sampleTemplateXlsx';

test('buildSampleTemplateXlsxBytes produces a valid Excel workbook that parses back cleanly', async () => {
  const bytes = await buildSampleTemplateXlsxBytes();
  assert.ok(bytes instanceof Uint8Array);
  assert.ok(bytes.byteLength > 500);
  // ZIP magic bytes PK\x03\x04
  assert.equal(bytes[0], 0x50);
  assert.equal(bytes[1], 0x4b);

  const rows = await parseXlsxFirstSheetRows(Buffer.from(bytes));
  assert.equal(rows.length, 4);
  assert.equal(rows[0][0], 'Câu hỏi');

  const parsed = parseQuizRowsFromTable(rows);
  assert.equal(parsed.questions.length, 3);
  assert.equal(parsed.questions[0].correctIndex, 1);
  assert.equal(parsed.questions[0].options[1], '56');
  assert.equal(parsed.questions[1].options.length, 3);
  assert.equal(parsed.questions[2].level, 2);
});
