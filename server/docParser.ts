import crypto from 'crypto';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import type { DocumentBlock, ParsedDocument } from '../shared/types.ts';

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&#(\d+);/g, (_, d) => {
      const code = Number.parseInt(d, 10);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff ? String.fromCodePoint(code) : '';
    });
}

function extractXmlTagTexts(xml: string, tagName: string): string[] {
  const regex = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, 'g');
  const results: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(xml)) !== null) {
    results.push(decodeXmlEntities(match[1]));
  }
  return results;
}

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(5).toString('hex')}`;
}

export async function parseDocxBuffer(buffer: Buffer, title: string): Promise<ParsedDocument> {
  const zip = await JSZip.loadAsync(buffer);
  const docXmlFile = zip.file('word/document.xml');
  if (!docXmlFile) {
    throw new Error('Tệp Word (.docx) không hợp lệ hoặc thiếu nội dung document.xml.');
  }
  const xml = await docXmlFile.async('text');
  const blocks: DocumentBlock[] = [];

  // Parse body children preserving paragraphs & tables safely (no macro execution, no XXE)
  const bodyMatch = /<w:body[^>]*>([\s\S]*)<\/w:body>/.exec(xml);
  const bodyXml = bodyMatch ? bodyMatch[1] : xml;

  const tokenRegex = /<w:tbl\b[^>]*>[\s\S]*?<\/w:tbl>|<w:p\b[^>]*>[\s\S]*?<\/w:p>/g;
  let token: RegExpExecArray | null;
  while ((token = tokenRegex.exec(bodyXml)) !== null) {
    const chunk = token[0];
    if (chunk.startsWith('<w:tbl')) {
      const trMatches = chunk.match(/<w:tr\b[^>]*>[\s\S]*?<\/w:tr>/g) ?? [];
      const rows: string[][] = [];
      for (const tr of trMatches.slice(0, 60)) {
        const tcMatches = tr.match(/<w:tc\b[^>]*>[\s\S]*?<\/w:tc>/g) ?? [];
        const cells = tcMatches.map((tc) => extractXmlTagTexts(tc, 'w:t').join('').trim());
        if (cells.some(Boolean)) rows.push(cells);
      }
      if (rows.length > 0) {
        blocks.push({
          id: newId('tbl'),
          type: 'table',
          original: rows.map((r) => r.join(' | ')).join('\n'),
          translated: '',
          rows,
          translatedRows: rows.map((r) => r.map(() => '')),
          sheetOrSlideIndex: 0,
          sheetOrSlideName: 'Trang tài liệu',
        });
      }
    } else {
      const text = extractXmlTagTexts(chunk, 'w:t').join('').trim();
      if (!text) continue;
      const isHeading = /<w:pStyle\s+w:val="(?:Heading|Title|Subtitle)(\d?)"/i.exec(chunk);
      const isBold = /<w:b(?:\s+w:val="(?:true|1)")?\s*\/>/i.test(chunk);
      const isItalic = /<w:i(?:\s+w:val="(?:true|1)")?\s*\/>/i.test(chunk);
      const isList = /<w:numPr\b/i.test(chunk);
      const colorMatch = /<w:color\s+w:val="([0-9A-Fa-f]{6})"/i.exec(chunk);
      const alignMatch = /<w:jc\s+w:val="(left|center|right|both)"/i.exec(chunk);
      const level = isHeading?.[1] ? Math.min(3, Number.parseInt(isHeading[1], 10) || 1) : 1;

      blocks.push({
        id: newId('p'),
        type: isHeading ? 'heading' : isList ? 'list-item' : 'paragraph',
        level: isHeading ? level : undefined,
        original: text,
        translated: '',
        style: {
          bold: isBold || Boolean(isHeading),
          italic: isItalic,
          color: colorMatch ? `#${colorMatch[1].toUpperCase()}` : undefined,
          align: alignMatch?.[1] === 'center' ? 'center' : alignMatch?.[1] === 'right' ? 'right' : 'left',
        },
        sheetOrSlideIndex: 0,
        sheetOrSlideName: 'Trang tài liệu',
      });
    }
    if (blocks.length >= 220) break;
  }

  return {
    id: newId('doc'),
    title,
    kind: 'docx',
    pageNames: ['Trang tài liệu'],
    blocks,
    createdAt: Date.now(),
  };
}

export async function parseXlsxBuffer(buffer: Buffer, title: string, kind: 'xlsx' | 'csv' = 'xlsx'): Promise<ParsedDocument> {
  // Safe read: cellFormula kept as text metadata, never executes macros
  const workbook = XLSX.read(buffer, { type: 'buffer', cellFormula: true, cellDates: true });
  const pageNames = workbook.SheetNames.slice(0, 12);
  const blocks: DocumentBlock[] = [];

  pageNames.forEach((sheetName, sheetIdx) => {
    const ws = workbook.Sheets[sheetName];
    if (!ws) return;
    const rawRows = XLSX.utils.sheet_to_json<Array<string | number | boolean | null>>(ws, {
      header: 1,
      defval: '',
      blankrows: false,
    });
    const limitedRows = rawRows.slice(0, 120).map((row) =>
      row.slice(0, 20).map((cell) => (cell === null || cell === undefined ? '' : String(cell))),
    );
    if (limitedRows.length === 0) return;

    // Extract formulas cleanly so viewer displays formula preservation
    const ref = ws['!ref'];
    if (ref) {
      const range = XLSX.utils.decode_range(ref);
      const formulas: string[] = [];
      for (let r = range.s.r; r <= Math.min(range.e.r, range.s.r + 120); r += 1) {
        for (let c = range.s.c; c <= Math.min(range.e.c, range.s.c + 20); c += 1) {
          const addr = XLSX.utils.encode_cell({ r, c });
          const cellObj = ws[addr];
          if (cellObj?.f && formulas.length < 24) {
            formulas.push(`${addr}: =${cellObj.f}`);
          }
        }
      }
      if (formulas.length > 0) {
        blocks.push({
          id: newId('fml'),
          type: 'formula',
          original: formulas.join(' · '),
          translated: formulas.join(' · '),
          sheetOrSlideIndex: sheetIdx,
          sheetOrSlideName: sheetName,
        });
      }
    }

    blocks.push({
      id: newId('sheet'),
      type: 'table',
      original: limitedRows.map((r) => r.join(' | ')).join('\n'),
      translated: '',
      rows: limitedRows,
      translatedRows: limitedRows.map((r) => r.map(() => '')),
      sheetOrSlideIndex: sheetIdx,
      sheetOrSlideName: sheetName,
    });
  });

  return {
    id: newId('doc'),
    title,
    kind,
    pageNames: pageNames.length ? pageNames : ['Sheet 1'],
    blocks,
    createdAt: Date.now(),
  };
}

export async function parsePptxBuffer(buffer: Buffer, title: string): Promise<ParsedDocument> {
  const zip = await JSZip.loadAsync(buffer);
  const slideEntries = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort((a, b) => {
      const na = Number.parseInt(/slide(\d+)\.xml/i.exec(a)?.[1] ?? '0', 10);
      const nb = Number.parseInt(/slide(\d+)\.xml/i.exec(b)?.[1] ?? '0', 10);
      return na - nb;
    })
    .slice(0, 60);

  if (slideEntries.length === 0) {
    throw new Error('Không tìm thấy slide nào trong tệp PowerPoint (.pptx).');
  }

  const pageNames: string[] = [];
  const blocks: DocumentBlock[] = [];

  for (let i = 0; i < slideEntries.length; i += 1) {
    const label = `Slide ${i + 1}`;
    pageNames.push(label);
    const xml = await zip.file(slideEntries[i])!.async('text');
    const paragraphs = xml.match(/<a:p\b[^>]*>[\s\S]*?<\/a:p>/g) ?? [];
    let isFirst = true;
    for (const p of paragraphs) {
      const text = extractXmlTagTexts(p, 'a:t').join('').trim();
      if (!text) continue;
      blocks.push({
        id: newId('sld'),
        type: isFirst ? 'slide-title' : 'paragraph',
        level: isFirst ? 1 : undefined,
        original: text,
        translated: '',
        style: { bold: isFirst },
        sheetOrSlideIndex: i,
        sheetOrSlideName: label,
      });
      isFirst = false;
    }
  }

  return {
    id: newId('doc'),
    title,
    kind: 'pptx',
    pageNames,
    blocks,
    createdAt: Date.now(),
  };
}

export function parsePlainText(text: string, title: string, kind: 'txt' | 'url' | 'text' = 'txt', sourceUrl?: string): ParsedDocument {
  const lines = text
    .split(/\r?\n+/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .slice(0, 220);

  const blocks: DocumentBlock[] = lines.map((line, idx) => ({
    id: newId('txt'),
    type: idx === 0 && line.length < 90 ? 'heading' : 'paragraph',
    level: idx === 0 && line.length < 90 ? 1 : undefined,
    original: line,
    translated: '',
    sheetOrSlideIndex: 0,
    sheetOrSlideName: 'Trang tài liệu',
  }));

  return {
    id: newId('doc'),
    title,
    kind,
    sourceUrl,
    pageNames: ['Trang tài liệu'],
    blocks,
    createdAt: Date.now(),
  };
}
