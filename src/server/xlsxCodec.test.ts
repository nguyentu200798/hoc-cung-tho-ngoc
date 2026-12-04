import assert from 'node:assert/strict';
import test from 'node:test';
import { buildXlsxBuffer, parseXlsxFirstSheetRows } from './xlsxCodec';

test('xlsxCodec writes multi-sheet UTF-8 workbook and reads back Vietnamese rows accurately', async () => {
  const buf = await buildXlsxBuffer([
    {
      name: 'Kết quả học sinh',
      rows: [
        ['STT', 'Họ và tên', 'Điểm cao nhất', 'Nhận xét'],
        [1, 'Nguyễn Ngọc Minh Anh', 9.5, 'Xuất sắc & chăm ngoan'],
        [2, 'Trần Gia Bảo', 8, 'Làm bài tốt <3'],
      ],
    },
    {
      name: 'Câu hỏi hay sai',
      rows: [
        ['Câu hỏi', 'Số lượt sai'],
        ['7 x 8 = ?', 5],
      ],
    },
  ]);

  assert.ok(buf.length > 500, 'XLSX zip buffer should be non-trivial');
  // PK zip header
  assert.equal(buf[0], 0x50);
  assert.equal(buf[1], 0x4b);

  const parsedRows = await parseXlsxFirstSheetRows(buf);
  assert.equal(parsedRows.length, 3);
  assert.deepEqual(parsedRows[0], ['STT', 'Họ và tên', 'Điểm cao nhất', 'Nhận xét']);
  assert.deepEqual(parsedRows[1], ['1', 'Nguyễn Ngọc Minh Anh', '9.5', 'Xuất sắc & chăm ngoan']);
  assert.deepEqual(parsedRows[2], ['2', 'Trần Gia Bảo', '8', 'Làm bài tốt <3']);
});
