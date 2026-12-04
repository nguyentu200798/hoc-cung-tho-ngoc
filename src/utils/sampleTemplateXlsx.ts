import JSZip from 'jszip';

export interface SampleTemplateSheet {
  name: string;
  rows: Array<Array<string | number | boolean | null | undefined>>;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colIndexToLetters(idx: number): string {
  let n = idx + 1;
  let letters = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

function sanitizeSheetName(raw: string, fallbackIndex: number): string {
  const cleaned = raw.replace(/[\\/*?:[\]]/g, '').trim().slice(0, 31);
  return cleaned || `Sheet${fallbackIndex + 1}`;
}

export const SAMPLE_QUIZ_TEMPLATE_ROWS: Array<Array<string | number>> = [
  [
    'Câu hỏi',
    'Phương án A',
    'Phương án B',
    'Phương án C',
    'Phương án D',
    'Đáp án đúng',
    'Mức độ',
    'Chủ đề',
    'Giải thích',
  ],
  [
    'Kết quả của phép tính 7 x 8 là bao nhiêu?',
    '54',
    '56',
    '58',
    '64',
    'B',
    1,
    'Bảng nhân 7',
    '7 nhân 8 bằng 56.',
  ],
  [
    'Số liền sau của số 999 là số nào?',
    '998',
    '1000',
    '1001',
    '',
    'B',
    1,
    'Số đến 1000',
    '999 cộng thêm 1 bằng 1000.',
  ],
  [
    'Một hình vuông có cạnh dài 6 cm. Chu vi hình vuông đó là:',
    '12 cm',
    '24 cm',
    '36 cm',
    '18 cm',
    'B',
    2,
    'Hình học',
    'Chu vi hình vuông = cạnh x 4 = 6 x 4 = 24 cm.',
  ],
];

export async function buildClientXlsxBytes(sheets: SampleTemplateSheet[]): Promise<Uint8Array> {
  const zip = new JSZip();
  const safeSheets = sheets.length > 0 ? sheets : [{ name: 'Sheet1', rows: [] }];

  const contentTypesOverrides: string[] = [];
  const workbookSheetsXml: string[] = [];
  const workbookRelsXml: string[] = [];

  safeSheets.forEach((sheet, idx) => {
    const sheetNum = idx + 1;
    const sheetName = escapeXml(sanitizeSheetName(sheet.name, idx));
    contentTypesOverrides.push(
      `<Override PartName="/xl/worksheets/sheet${sheetNum}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
    );
    workbookSheetsXml.push(
      `<sheet name="${sheetName}" sheetId="${sheetNum}" r:id="rId${sheetNum}"/>`
    );
    workbookRelsXml.push(
      `<Relationship Id="rId${sheetNum}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${sheetNum}.xml"/>`
    );

    const colWidths: number[] = [];
    const rowsXml = sheet.rows
      .map((row, rowIdx) => {
        const rNum = rowIdx + 1;
        const cellsXml = row
          .map((cellVal, colIdx) => {
            const ref = `${colIndexToLetters(colIdx)}${rNum}`;
            const textLen = String(cellVal ?? '').length;
            colWidths[colIdx] = Math.min(55, Math.max(colWidths[colIdx] ?? 12, textLen + 4));

            if (cellVal === null || cellVal === undefined || cellVal === '') {
              return '';
            }
            if (typeof cellVal === 'number' && Number.isFinite(cellVal)) {
              const styleAttr = rowIdx === 0 ? ' s="1"' : '';
              return `<c r="${ref}"${styleAttr}><v>${cellVal}</v></c>`;
            }
            const str = escapeXml(String(cellVal));
            const styleAttr = rowIdx === 0 ? ' s="1"' : '';
            return `<c r="${ref}" t="inlineStr"${styleAttr}><is><t xml:space="preserve">${str}</t></is></c>`;
          })
          .filter(Boolean)
          .join('');
        return `<row r="${rNum}">${cellsXml}</row>`;
      })
      .join('');

    const colsXml =
      colWidths.length > 0
        ? `<cols>${colWidths
            .map(
              (w, i) =>
                `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`
            )
            .join('')}</cols>`
        : '';

    const worksheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  ${colsXml}
  <sheetData>${rowsXml}</sheetData>
</worksheet>`;

    zip.file(`xl/worksheets/sheet${sheetNum}.xml`, worksheetXml);
  });

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  ${contentTypesOverrides.join('\n  ')}
</Types>`
  );

  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`
  );

  zip.file(
    'xl/workbook.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    ${workbookSheetsXml.join('\n    ')}
  </sheets>
</workbook>`
  );

  zip.file(
    'xl/_rels/workbook.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${workbookRelsXml.join('\n  ')}
  <Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`
  );

  zip.file(
    'xl/styles.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FF4F1D4B"/><name val="Calibri"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF3E8FF"/></patternFill></fill>
  </fills>
  <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="2">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
  </cellXfs>
</styleSheet>`
  );

  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function buildSampleTemplateXlsxBytes(): Promise<Uint8Array> {
  return buildClientXlsxBytes([
    {
      name: 'Mau cau hoi',
      rows: SAMPLE_QUIZ_TEMPLATE_ROWS,
    },
  ]);
}
