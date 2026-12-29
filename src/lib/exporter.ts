import {
  AlignmentType,
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import { jsPDF } from 'jspdf';
import PptxGenJS from 'pptxgenjs';
import * as XLSX from 'xlsx';
import type {
  DocumentBlock,
  OcrTextRegion,
  ParsedDocument,
  TranslationPairItem,
  ViewMode,
} from '../../shared/types';
import { renderCleanTranslatedCanvas } from './canvasRenderer';

export type ExportFormat = 'png' | 'jpg' | 'pdf' | 'docx' | 'xlsx' | 'pptx' | 'txt' | 'csv';

export interface ExportPayload {
  title: string;
  viewMode: ViewMode;
  sourceLang: string;
  targetLang: string;
  pairs?: TranslationPairItem[];
  regions?: OcrTextRegion[];
  document?: ParsedDocument;
  originalImageDataUrl?: string;
}

function safeFilename(title: string, ext: string): string {
  const clean = title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);
  return `${clean || 'dich-thuat-mq'}.${ext}`;
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1200);
}

function collectNormalizedPairs(payload: ExportPayload): TranslationPairItem[] {
  if (payload.pairs && payload.pairs.length > 0) return payload.pairs;
  if (payload.regions && payload.regions.length > 0) {
    return payload.regions.map((r, i) => ({
      id: r.id || String(i),
      original: r.original,
      translated: r.translated,
    }));
  }
  if (payload.document && payload.document.blocks.length > 0) {
    return payload.document.blocks.map((b) => ({
      id: b.id,
      original: b.original,
      translated: b.translated || b.original,
    }));
  }
  return [];
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Không thể tải ảnh để xuất tệp.'));
    img.src = src;
  });
}

async function buildCompositeImageCanvas(payload: ExportPayload): Promise<HTMLCanvasElement> {
  if (payload.originalImageDataUrl && payload.regions) {
    const img = await loadImage(payload.originalImageDataUrl);
    const translatedCanvas = renderCleanTranslatedCanvas(img, payload.regions, { maxDimension: 2000 });
    if (payload.viewMode === 'target') {
      return translatedCanvas;
    }
    const gap = 24;
    const headerH = 56;
    const out = document.createElement('canvas');
    out.width = translatedCanvas.width * 2 + gap * 3;
    out.height = translatedCanvas.height + headerH + gap * 2;
    const ctx = out.getContext('2d')!;
    ctx.fillStyle = '#F8FAFC';
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.fillStyle = '#0F172A';
    ctx.font = '700 22px "Plus Jakarta Sans", "Be Vietnam Pro", sans-serif';
    ctx.fillText(`Bản gốc (${payload.sourceLang.toUpperCase()})`, gap, 38);
    ctx.fillStyle = '#1D4ED8';
    ctx.fillText(`Bản dịch (${payload.targetLang.toUpperCase()})`, translatedCanvas.width + gap * 2, 38);
    ctx.drawImage(img, gap, headerH, translatedCanvas.width, translatedCanvas.height);
    ctx.drawImage(translatedCanvas, translatedCanvas.width + gap * 2, headerH);
    return out;
  }

  // Text / document canvas export
  const pairs = collectNormalizedPairs(payload);
  const canvasW = 1240;
  const pad = 56;
  const colW = payload.viewMode === 'bilingual' ? (canvasW - pad * 3) / 2 : canvasW - pad * 2;
  const lineH = 26;
  const measureCanvas = document.createElement('canvas');
  const mctx = measureCanvas.getContext('2d')!;
  mctx.font = '400 17px "Be Vietnam Pro", system-ui, sans-serif';

  const wrap = (text: string, width: number): string[] => {
    const out: string[] = [];
    for (const para of text.split(/\n+/)) {
      const words = para.split(/\s+/).filter(Boolean);
      if (!words.length) continue;
      let line = words[0];
      for (let i = 1; i < words.length; i += 1) {
        const test = `${line} ${words[i]}`;
        if (mctx.measureText(test).width <= width) line = test;
        else {
          out.push(line);
          line = words[i];
        }
      }
      out.push(line);
    }
    return out.length ? out : [''];
  };

  const laidOut = pairs.map((p) => {
    const leftLines = payload.viewMode === 'bilingual' ? wrap(p.original, colW) : [];
    const rightLines = wrap(p.translated || p.original, colW);
    const maxLines = Math.max(leftLines.length, rightLines.length, 1);
    return { leftLines, rightLines, h: maxLines * lineH + 22 };
  });

  const totalH = Math.max(600, Math.min(9000, 140 + laidOut.reduce((s, r) => s + r.h, 0)));
  const canvas = document.createElement('canvas');
  canvas.width = canvasW;
  canvas.height = totalH;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvasW, totalH);

  ctx.fillStyle = '#0F172A';
  ctx.font = '700 28px "Plus Jakarta Sans", "Be Vietnam Pro", sans-serif';
  ctx.fillText(payload.title || 'Dịch Thuật MQ', pad, 62);
  ctx.fillStyle = '#64748B';
  ctx.font = '500 14px "Be Vietnam Pro", sans-serif';
  ctx.fillText(
    payload.viewMode === 'bilingual' ? 'Chế độ: Song ngữ đối chiếu' : `Chế độ: Bản dịch (${payload.targetLang.toUpperCase()})`,
    pad,
    88,
  );

  let y = 118;
  ctx.font = '400 17px "Be Vietnam Pro", system-ui, sans-serif';
  for (const row of laidOut) {
    if (y + row.h > totalH - 20) break;
    ctx.strokeStyle = '#E2E8F0';
    ctx.beginPath();
    ctx.moveTo(pad, y - 8);
    ctx.lineTo(canvasW - pad, y - 8);
    ctx.stroke();

    if (payload.viewMode === 'bilingual') {
      ctx.fillStyle = '#334155';
      row.leftLines.forEach((l, i) => ctx.fillText(l, pad, y + 16 + i * lineH));
      ctx.fillStyle = '#0F172A';
      row.rightLines.forEach((l, i) => ctx.fillText(l, pad * 2 + colW, y + 16 + i * lineH));
    } else {
      ctx.fillStyle = '#0F172A';
      row.rightLines.forEach((l, i) => ctx.fillText(l, pad, y + 16 + i * lineH));
    }
    y += row.h;
  }

  return canvas;
}

async function exportPdfVietnameseSafe(payload: ExportPayload): Promise<void> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const scale = 2;
  const cw = Math.round(pageW * scale);
  const ch = Math.round(pageH * scale);
  const pad = 76;

  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d')!;

  const flushPage = (pageIndex: number) => {
    if (pageIndex > 0) doc.addPage();
    doc.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, pageW, pageH);
  };

  const resetPage = () => {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, cw, ch);
  };

  const wrap = (text: string, maxW: number, font: string): string[] => {
    ctx.font = font;
    const lines: string[] = [];
    for (const para of text.split(/\n+/)) {
      const words = para.split(/\s+/).filter(Boolean);
      if (!words.length) continue;
      let cur = words[0];
      for (let i = 1; i < words.length; i += 1) {
        const test = `${cur} ${words[i]}`;
        if (ctx.measureText(test).width <= maxW) cur = test;
        else {
          lines.push(cur);
          cur = words[i];
        }
      }
      lines.push(cur);
    }
    return lines.length ? lines : [''];
  };

  let pageIndex = 0;
  resetPage();

  // Header on first page
  ctx.fillStyle = '#0F172A';
  ctx.font = '700 36px "Plus Jakarta Sans", "Be Vietnam Pro", sans-serif';
  ctx.fillText((payload.title || 'Dịch Thuật MQ').slice(0, 56), pad, 92);
  ctx.fillStyle = '#64748B';
  ctx.font = '500 20px "Be Vietnam Pro", sans-serif';
  ctx.fillText(
    payload.viewMode === 'bilingual'
      ? `Tài liệu song ngữ (${payload.sourceLang.toUpperCase()} / ${payload.targetLang.toUpperCase()}) — Dịch Thuật MQ`
      : `Bản dịch (${payload.targetLang.toUpperCase()}) — Dịch Thuật MQ`,
    pad,
    126,
  );
  let y = 164;

  // Include clean image on page 1 if available
  if (payload.originalImageDataUrl && payload.regions) {
    const imgCanvas = await buildCompositeImageCanvas(payload);
    const maxImgW = cw - pad * 2;
    const maxImgH = ch - y - 100;
    const r = Math.min(maxImgW / imgCanvas.width, maxImgH / imgCanvas.height);
    ctx.drawImage(imgCanvas, pad, y, imgCanvas.width * r, imgCanvas.height * r);
    flushPage(pageIndex);
    doc.save(safeFilename(payload.title, 'pdf'));
    return;
  }

  const pairs = collectNormalizedPairs(payload);
  const bodyFont = '400 22px "Be Vietnam Pro", system-ui, sans-serif';
  const lineH = 32;
  const colW = payload.viewMode === 'bilingual' ? (cw - pad * 2 - 36) / 2 : cw - pad * 2;

  for (let i = 0; i < pairs.length; i += 1) {
    const p = pairs[i];
    const leftLines = payload.viewMode === 'bilingual' ? wrap(p.original, colW, bodyFont) : [];
    const rightLines = wrap(p.translated || p.original, colW, bodyFont);
    const rowH = Math.max(leftLines.length, rightLines.length, 1) * lineH + 28;

    if (y + rowH > ch - pad) {
      flushPage(pageIndex);
      pageIndex += 1;
      resetPage();
      y = pad;
    }

    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(pad, y - 8);
    ctx.lineTo(cw - pad, y - 8);
    ctx.stroke();

    ctx.font = bodyFont;
    if (payload.viewMode === 'bilingual') {
      ctx.fillStyle = '#334155';
      leftLines.forEach((l, li) => ctx.fillText(l, pad, y + 22 + li * lineH));
      ctx.fillStyle = '#0F172A';
      rightLines.forEach((l, li) => ctx.fillText(l, pad + colW + 36, y + 22 + li * lineH));
    } else {
      ctx.fillStyle = '#0F172A';
      rightLines.forEach((l, li) => ctx.fillText(l, pad, y + 22 + li * lineH));
    }
    y += rowH;
  }

  flushPage(pageIndex);
  doc.save(safeFilename(payload.title, 'pdf'));
}

async function exportDocx(payload: ExportPayload): Promise<void> {
  const children: Array<Paragraph | Table> = [
    new Paragraph({
      text: payload.title || 'Dịch Thuật MQ',
      heading: HeadingLevel.HEADING_1,
      spacing: { after: 160 },
    }),
  ];

  const blocks: DocumentBlock[] =
    payload.document?.blocks ??
    collectNormalizedPairs(payload).map((p) => ({
      id: p.id,
      type: 'paragraph' as const,
      original: p.original,
      translated: p.translated || p.original,
    }));

  if (payload.viewMode === 'bilingual') {
    const rows = [
      new TableRow({
        children: [
          new TableCell({
            width: { size: 50, type: WidthType.PERCENTAGE },
            children: [
              new Paragraph({
                children: [new TextRun({ text: `Bản gốc (${payload.sourceLang.toUpperCase()})`, bold: true })],
              }),
            ],
          }),
          new TableCell({
            width: { size: 50, type: WidthType.PERCENTAGE },
            children: [
              new Paragraph({
                children: [new TextRun({ text: `Bản dịch (${payload.targetLang.toUpperCase()})`, bold: true, color: '1D4ED8' })],
              }),
            ],
          }),
        ],
      }),
      ...blocks.map(
        (b) =>
          new TableRow({
            children: [
              new TableCell({
                width: { size: 50, type: WidthType.PERCENTAGE },
                children: [
                  new Paragraph({
                    children: [new TextRun({ text: b.original, bold: b.type === 'heading' || b.style?.bold })],
                  }),
                ],
              }),
              new TableCell({
                width: { size: 50, type: WidthType.PERCENTAGE },
                children: [
                  new Paragraph({
                    children: [new TextRun({ text: b.translated || b.original, bold: b.type === 'heading' || b.style?.bold })],
                  }),
                ],
              }),
            ],
          }),
      ),
    ];
    children.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows }));
  } else {
    for (const b of blocks) {
      children.push(
        new Paragraph({
          alignment:
            b.style?.align === 'center'
              ? AlignmentType.CENTER
              : b.style?.align === 'right'
                ? AlignmentType.RIGHT
                : AlignmentType.LEFT,
          heading: b.type === 'heading' ? HeadingLevel.HEADING_2 : undefined,
          spacing: { after: 120 },
          children: [
            new TextRun({
              text: b.translated || b.original,
              bold: b.style?.bold || b.type === 'heading',
              italics: b.style?.italic,
            }),
          ],
        }),
      );
    }
  }

  const wordDoc = new Document({ sections: [{ children }] });
  const blob = await Packer.toBlob(wordDoc);
  triggerDownload(blob, safeFilename(payload.title, 'docx'));
}

function exportXlsx(payload: ExportPayload): void {
  const wb = XLSX.utils.book_new();
  if (payload.document && payload.document.blocks.some((b) => b.type === 'table' && b.rows)) {
    const grouped = new Map<string, string[][]>();
    for (const b of payload.document.blocks) {
      if (b.type === 'table' && b.rows) {
        const name = (b.sheetOrSlideName || 'Sheet 1').slice(0, 31);
        const rows = b.rows.map((origRow, ri) => {
          const transRow = b.translatedRows?.[ri] ?? origRow;
          if (payload.viewMode === 'bilingual') {
            return origRow.map((cell, ci) => {
              const t = transRow[ci];
              return t && t !== cell ? `${cell} | ${t}` : cell;
            });
          }
          return transRow.map((t, ci) => t || origRow[ci]);
        });
        grouped.set(name, rows);
      }
    }
    grouped.forEach((rows, name) => {
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
    });
  } else {
    const pairs = collectNormalizedPairs(payload);
    const data =
      payload.viewMode === 'bilingual'
        ? [['STT', `Gốc (${payload.sourceLang.toUpperCase()})`, `Dịch (${payload.targetLang.toUpperCase()})`], ...pairs.map((p, i) => [i + 1, p.original, p.translated || p.original])]
        : [['STT', `Bản dịch (${payload.targetLang.toUpperCase()})`], ...pairs.map((p, i) => [i + 1, p.translated || p.original])];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(data), 'Ban dich');
  }
  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  triggerDownload(
    new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    safeFilename(payload.title, 'xlsx'),
  );
}

async function exportPptx(payload: ExportPayload): Promise<void> {
  const pptx = new PptxGenJS();
  pptx.title = payload.title || 'Dịch Thuật MQ';
  const pairs = collectNormalizedPairs(payload);
  const chunkSize = 5;

  for (let i = 0; i < Math.max(1, pairs.length); i += chunkSize) {
    const slice = pairs.slice(i, i + chunkSize);
    const slide = pptx.addSlide();
    slide.addText(i === 0 ? payload.title || 'Dịch Thuật MQ' : `${payload.title} (${Math.floor(i / chunkSize) + 1})`, {
      x: 0.5,
      y: 0.3,
      w: 9,
      h: 0.5,
      fontSize: 20,
      bold: true,
      color: '0F172A',
    });

    if (payload.viewMode === 'bilingual') {
      slide.addText(slice.map((p) => p.original).join('\n\n'), {
        x: 0.5,
        y: 1.0,
        w: 4.3,
        h: 4.2,
        fontSize: 13,
        color: '334155',
        valign: 'top',
      });
      slide.addText(slice.map((p) => p.translated || p.original).join('\n\n'), {
        x: 5.1,
        y: 1.0,
        w: 4.4,
        h: 4.2,
        fontSize: 13,
        color: '1D4ED8',
        valign: 'top',
      });
    } else {
      slide.addText(slice.map((p) => p.translated || p.original).join('\n\n'), {
        x: 0.5,
        y: 1.0,
        w: 9.0,
        h: 4.2,
        fontSize: 15,
        color: '0F172A',
        valign: 'top',
      });
    }
  }
  await pptx.writeFile({ fileName: safeFilename(payload.title, 'pptx') });
}

export async function exportTranslation(format: ExportFormat, payload: ExportPayload): Promise<void> {
  if (format === 'png' || format === 'jpg') {
    const canvas = await buildCompositeImageCanvas(payload);
    const mime = format === 'jpg' ? 'image/jpeg' : 'image/png';
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Không xuất được ảnh.'))), mime, 0.94);
    });
    triggerDownload(blob, safeFilename(payload.title, format));
    return;
  }
  if (format === 'pdf') {
    await exportPdfVietnameseSafe(payload);
    return;
  }
  if (format === 'docx') {
    await exportDocx(payload);
    return;
  }
  if (format === 'xlsx') {
    exportXlsx(payload);
    return;
  }
  if (format === 'pptx') {
    await exportPptx(payload);
    return;
  }
  const pairs = collectNormalizedPairs(payload);
  if (format === 'txt') {
    const body =
      payload.viewMode === 'bilingual'
        ? pairs.map((p, i) => `[${i + 1}] ${p.original}\n    → ${p.translated || p.original}`).join('\n\n')
        : pairs.map((p) => p.translated || p.original).join('\n\n');
    triggerDownload(new Blob([body], { type: 'text/plain;charset=utf-8' }), safeFilename(payload.title, 'txt'));
    return;
  }
  // CSV with UTF-8 BOM for Microsoft Excel Vietnamese compatibility
  const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const lines =
    payload.viewMode === 'bilingual'
      ? ['STT,Goc,Dich', ...pairs.map((p, i) => `${i + 1},${esc(p.original)},${esc(p.translated || p.original)}`)]
      : ['STT,Dich', ...pairs.map((p, i) => `${i + 1},${esc(p.translated || p.original)}`)];
  triggerDownload(
    new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }),
    safeFilename(payload.title, 'csv'),
  );
}
