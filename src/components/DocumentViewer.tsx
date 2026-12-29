import React, { useEffect, useState, useCallback } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  FileSpreadsheet,
  FileText,
  Languages,
  Loader2,
  Plus,
  Presentation,
  RotateCcw,
  Trash2,
  Volume2,
} from 'lucide-react';
import type {
  DocumentBlock,
  HistoryEntry,
  ParsedDocument,
  SpecialtyDomain,
  SummaryResult,
  TranslationSpeed,
  ViewMode,
} from '../../shared/types';
import { ocrAndTranslateImage, translateDocumentBatch } from '../lib/api';
import { saveHistoryEntry } from '../lib/storage';
import { speakText } from '../lib/speech';
import { QuickActionStrip } from './ActionControls';
import { SummaryPanel } from './SummaryAndVocab';

export const DocumentViewer: React.FC<{
  doc: ParsedDocument | null;
  sourceLang: string;
  targetLang: string;
  domain: SpecialtyDomain;
  speed: TranslationSpeed;
  viewMode: ViewMode;
  cameFromHistory?: boolean;
  onBackFromHistory?: () => void;
  onUpdateDoc: (doc: ParsedDocument) => void;
  onOpenAdd: () => void;
  onOpenScreen: () => void;
  onOpenQuickText: () => void;
  onOpenVocab: (text: string, word?: string) => void;
  onNotify: (msg: string) => void;
}> = ({
  doc,
  sourceLang,
  targetLang,
  domain,
  speed,
  viewMode,
  cameFromHistory,
  onBackFromHistory,
  onUpdateDoc,
  onOpenAdd,
  onOpenScreen,
  onOpenQuickText,
  onOpenVocab,
  onNotify,
}) => {
  const [activePage, setActivePage] = useState(0);
  const [translating, setTranslating] = useState(false);
  const [backupBlocks, setBackupBlocks] = useState<DocumentBlock[] | null>(null);
  const [summary, setSummary] = useState<SummaryResult | null>(null);

  useEffect(() => {
    setActivePage(0);
    setSummary(null);
    if (doc) setBackupBlocks(doc.blocks.map((b) => ({ ...b })));
  }, [doc?.id]);

  const translateWholeDoc = useCallback(async () => {
    if (!doc) return;
    setTranslating(true);
    try {
      // Handle scanned / native PDF via multimodal vision OCR route
      if (doc.needsVisionOcr && doc.pdfDataUrl && doc.blocks.length === 0) {
        const res = await ocrAndTranslateImage({
          imageBase64: doc.pdfDataUrl,
          sourceLang,
          targetLang,
          domain,
          speed,
          isPdf: true,
        });
        const newBlocks: DocumentBlock[] = res.regions.map((r, i) => ({
          id: r.id || `pdf_${i}`,
          type: 'paragraph',
          original: r.original,
          translated: r.translated,
          style: { bold: r.fontWeight === 'bold', italic: r.fontStyle === 'italic', align: r.align },
          sheetOrSlideIndex: 0,
          sheetOrSlideName: 'Tài liệu PDF',
        }));
        const updated: ParsedDocument = {
          ...doc,
          title: res.title || doc.title,
          blocks: newBlocks,
          needsVisionOcr: false,
        };
        onUpdateDoc(updated);
        setBackupBlocks(newBlocks);
        void saveHistoryEntry({
          id: doc.id,
          kind: 'document',
          title: updated.title,
          sourceLang,
          targetLang,
          domain,
          createdAt: doc.createdAt,
          updatedAt: Date.now(),
          previewText: newBlocks.map((b) => b.translated || b.original).join(' ').slice(0, 180),
          document: updated,
          summary,
        });
        onNotify(`Đã nhận diện & dịch ${newBlocks.length} đoạn PDF.`);
        return;
      }

      // Collect non-table text blocks and table cells into bounded chunks
      const items: Array<{ id: string; text: string }> = [];
      for (const b of doc.blocks) {
        if (b.type === 'formula') continue;
        if (b.type === 'table' && b.rows) {
          b.rows.forEach((row, ri) => {
            row.forEach((cell, ci) => {
              if (cell.trim() && items.length < 180) {
                items.push({ id: `${b.id}__${ri}__${ci}`, text: cell });
              }
            });
          });
        } else if (b.original.trim()) {
          items.push({ id: b.id, text: b.original });
        }
      }

      const map: Record<string, string> = {};
      const chunkSize = 40;
      for (let i = 0; i < items.length; i += chunkSize) {
        const res = await translateDocumentBatch({
          items: items.slice(i, i + chunkSize),
          sourceLang,
          targetLang,
          domain,
          speed,
        });
        Object.assign(map, res.translations);
      }

      const updatedBlocks: DocumentBlock[] = doc.blocks.map((b) => {
        if (b.type === 'formula') return b;
        if (b.type === 'table' && b.rows) {
          const translatedRows = b.rows.map((row, ri) =>
            row.map((cell, ci) => map[`${b.id}__${ri}__${ci}`] ?? cell),
          );
          return {
            ...b,
            translatedRows,
            translated: translatedRows.map((r) => r.join(' | ')).join('\n'),
          };
        }
        return { ...b, translated: map[b.id] ?? b.translated ?? b.original };
      });

      const updated: ParsedDocument = { ...doc, blocks: updatedBlocks };
      onUpdateDoc(updated);
      const historyEntry: HistoryEntry = {
        id: doc.id,
        kind: 'document',
        title: updated.title,
        sourceLang,
        targetLang,
        domain,
        createdAt: doc.createdAt,
        updatedAt: Date.now(),
        previewText: updatedBlocks.map((b) => b.translated || b.original).join(' ').slice(0, 180),
        document: updated,
        summary,
      };
      void saveHistoryEntry(historyEntry);
      onNotify('Đã dịch xong tài liệu song ngữ giữ nguyên bố cục.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi dịch tài liệu.');
    } finally {
      setTranslating(false);
    }
  }, [doc, sourceLang, targetLang, domain, speed, onUpdateDoc, onNotify, summary]);

  // Auto-translate newly opened document if not yet translated
  useEffect(() => {
    if (!doc) return;
    const needsFirstRun =
      (doc.needsVisionOcr && doc.blocks.length === 0) ||
      (doc.blocks.length > 0 && doc.blocks.every((b) => !b.translated && b.type !== 'formula'));
    if (needsFirstRun && !translating) {
      void translateWholeDoc();
    }
  }, [doc?.id]);

  if (!doc) {
    return (
      <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center">
        <FileText className="h-10 w-10 text-slate-300 mx-auto mb-3" />
        <h3 className="font-display text-base font-semibold text-slate-900">Trình xem tài liệu song ngữ</h3>
        <p className="text-xs text-slate-500 max-w-md mx-auto mt-1.5 leading-relaxed">
          Mở tệp Word (.docx), Excel (.xlsx), PowerPoint (.pptx), PDF (kể cả PDF scan), CSV, TXT hoặc dán URL để xem song song Bản gốc & Bản dịch giữ nguyên bố cục.
        </p>
        <button
          type="button"
          onClick={onOpenAdd}
          className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-4 py-2 text-xs font-medium text-white hover:bg-[#1E40AF] cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" /> Mở tài liệu hoặc URL
        </button>
      </div>
    );
  }

  const pageBlocks =
    doc.pageNames.length > 1
      ? doc.blocks.filter((b) => (b.sheetOrSlideIndex ?? 0) === activePage)
      : doc.blocks;

  const updateBlock = (id: string, field: 'original' | 'translated', val: string) => {
    onUpdateDoc({
      ...doc,
      blocks: doc.blocks.map((b) => (b.id === id ? { ...b, [field]: val } : b)),
    });
  };

  const updateTableCell = (id: string, ri: number, ci: number, val: string, isTrans: boolean) => {
    onUpdateDoc({
      ...doc,
      blocks: doc.blocks.map((b) => {
        if (b.id !== id || !b.rows) return b;
        if (isTrans) {
          const next = (b.translatedRows ?? b.rows.map((r) => [...r])).map((r, rIdx) =>
            rIdx === ri ? r.map((c, cIdx) => (cIdx === ci ? val : c)) : r,
          );
          return { ...b, translatedRows: next };
        }
        const next = b.rows.map((r, rIdx) => (rIdx === ri ? r.map((c, cIdx) => (cIdx === ci ? val : c)) : r));
        return { ...b, rows: next };
      }),
    });
  };

  const moveBlock = (id: string, dir: -1 | 1) => {
    const idx = doc.blocks.findIndex((b) => b.id === id);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= doc.blocks.length) return;
    const copy = [...doc.blocks];
    [copy[idx], copy[target]] = [copy[target], copy[idx]];
    onUpdateDoc({ ...doc, blocks: copy });
  };

  const allSource = doc.blocks.map((b) => b.original).join('\n');
  const allTarget = doc.blocks.map((b) => b.translated || b.original).join('\n');

  const KindIcon = doc.kind === 'xlsx' || doc.kind === 'csv' ? FileSpreadsheet : doc.kind === 'pptx' ? Presentation : FileText;

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          {cameFromHistory && onBackFromHistory && (
            <button
              type="button"
              onClick={onBackFromHistory}
              className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
            >
              ← Lịch sử
            </button>
          )}
          <KindIcon className="h-4 w-4 text-[#1D4ED8] shrink-0" />
          <input
            value={doc.title}
            onChange={(e) => onUpdateDoc({ ...doc, title: e.target.value })}
            className="font-display text-sm font-semibold text-slate-900 bg-transparent border-b border-transparent focus:border-[#1D4ED8] outline-none flex-1 min-w-[160px]"
          />
          <span className="text-xs text-slate-400 uppercase shrink-0">{doc.kind}</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={translating}
            onClick={translateWholeDoc}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#1E40AF] disabled:opacity-60 cursor-pointer"
          >
            {translating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Languages className="h-3.5 w-3.5" />}
            {translating ? 'Đang dịch tài liệu...' : 'Dịch lại tài liệu'}
          </button>
          <button
            type="button"
            onClick={() => onOpenVocab(allSource || allTarget)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <BookOpen className="h-3.5 w-3.5" /> Từ vựng
          </button>
          <button
            type="button"
            onClick={() => speakText(allTarget.slice(0, 1800), { langCode: targetLang })}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <Volume2 className="h-3.5 w-3.5" /> Đọc
          </button>
          {backupBlocks && (
            <button
              type="button"
              onClick={() => { onUpdateDoc({ ...doc, blocks: backupBlocks }); onNotify('Đã khôi phục nội dung gốc.'); }}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Khôi phục
            </button>
          )}
        </div>
      </div>

      {/* Sheet / Slide tabs */}
      {doc.pageNames.length > 1 && (
        <div className="flex items-center gap-1 overflow-x-auto pb-1">
          {doc.pageNames.map((name, i) => (
            <button
              key={name + i}
              type="button"
              onClick={() => setActivePage(i)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                activePage === i
                  ? 'bg-[#1D4ED8] text-white'
                  : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              {name}
            </button>
          ))}
        </div>
      )}

      {/* Parallel Google Docs / Sheets / Slides Canvas */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className={`grid border-b border-slate-200 bg-slate-50 text-xs font-medium ${viewMode === 'bilingual' ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1'}`}>
          {viewMode === 'bilingual' && (
            <div className="px-4 py-2.5 text-slate-600 lg:border-r border-slate-200">
              Bản gốc ({sourceLang.toUpperCase()})
            </div>
          )}
          <div className="px-4 py-2.5 text-[#1D4ED8]">
            Bản dịch ({targetLang.toUpperCase()}) — chỉnh sửa trực tiếp từng dòng / ô bảng
          </div>
        </div>

        <div className="divide-y divide-slate-100 max-h-[620px] overflow-y-auto mq-scroll">
          {pageBlocks.map((b, idx) => {
            if (b.type === 'formula') {
              return (
                <div key={b.id} className="px-4 py-2.5 bg-slate-50/70 font-mono text-[11px] text-slate-600">
                  Công thức được bảo toàn: {b.original}
                </div>
              );
            }

            if (b.type === 'table' && b.rows) {
              return (
                <div key={b.id} className={`grid ${viewMode === 'bilingual' ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1'}`}>
                  {viewMode === 'bilingual' && (
                    <div className="p-3 overflow-x-auto lg:border-r border-slate-200">
                      <table className="w-full text-xs border-collapse">
                        <tbody>
                          {b.rows.map((row, ri) => (
                            <tr key={ri} className={ri === 0 ? 'bg-slate-100 font-semibold' : ''}>
                              {row.map((cell, ci) => (
                                <td key={ci} className="border border-slate-200 p-1 min-w-[90px]">
                                  <input
                                    value={cell}
                                    onChange={(e) => updateTableCell(b.id, ri, ci, e.target.value, false)}
                                    className="w-full bg-transparent px-1 py-0.5 text-xs outline-none focus:bg-blue-50"
                                  />
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  <div className="p-3 overflow-x-auto">
                    <table className="w-full text-xs border-collapse">
                      <tbody>
                        {(b.translatedRows ?? b.rows).map((row, ri) => (
                          <tr key={ri} className={ri === 0 ? 'bg-blue-50/70 font-semibold' : ''}>
                            {row.map((cell, ci) => (
                              <td key={ci} className="border border-slate-200 p-1 min-w-[90px]">
                                <input
                                  value={cell}
                                  onChange={(e) => updateTableCell(b.id, ri, ci, e.target.value, true)}
                                  className="w-full bg-transparent px-1 py-0.5 text-xs text-slate-900 outline-none focus:bg-blue-50"
                                />
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            }

            const weightClass = b.type === 'heading' || b.type === 'slide-title' || b.style?.bold ? 'font-semibold text-sm' : 'text-[13px]';
            return (
              <div key={b.id} className={`grid group ${viewMode === 'bilingual' ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1'}`}>
                {viewMode === 'bilingual' && (
                  <div className="px-4 py-2.5 lg:border-r border-slate-200 flex items-start gap-2">
                    <span className="font-mono text-[11px] tabular-nums text-slate-400 pt-1 shrink-0">[{idx + 1}]</span>
                    <textarea
                      value={b.original}
                      rows={Math.max(1, Math.ceil(b.original.length / 72))}
                      onChange={(e) => updateBlock(b.id, 'original', e.target.value)}
                      className={`w-full resize-none bg-transparent text-slate-700 leading-relaxed outline-none focus:bg-slate-50 rounded p-0.5 ${weightClass}`}
                    />
                  </div>
                )}
                <div className="px-4 py-2.5 flex items-start gap-2">
                  <textarea
                    value={b.translated}
                    placeholder={translating ? 'Đang dịch...' : 'Nhập bản dịch...'}
                    rows={Math.max(1, Math.ceil((b.translated || b.original).length / 72))}
                    onChange={(e) => updateBlock(b.id, 'translated', e.target.value)}
                    className={`w-full resize-none bg-transparent text-slate-900 leading-relaxed outline-none focus:bg-blue-50/40 rounded p-0.5 ${weightClass}`}
                  />
                  <div className="flex items-center gap-0.5 opacity-60 group-hover:opacity-100 shrink-0">
                    <button type="button" onClick={() => moveBlock(b.id, -1)} className="p-1 text-slate-400 hover:text-slate-800 cursor-pointer" title="Lên"><ArrowUp className="h-3 w-3" /></button>
                    <button type="button" onClick={() => moveBlock(b.id, 1)} className="p-1 text-slate-400 hover:text-slate-800 cursor-pointer" title="Xuống"><ArrowDown className="h-3 w-3" /></button>
                    <button type="button" onClick={() => onOpenVocab(b.original, b.original.split(/\s+/)[0])} className="p-1 text-slate-400 hover:text-[#1D4ED8] cursor-pointer" title="Học từ"><BookOpen className="h-3 w-3" /></button>
                    <button type="button" onClick={() => onUpdateDoc({ ...doc, blocks: doc.blocks.filter((x) => x.id !== b.id) })} className="p-1 text-slate-400 hover:text-red-600 cursor-pointer" title="Xóa"><Trash2 className="h-3 w-3" /></button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between">
          <button
            type="button"
            onClick={() =>
              onUpdateDoc({
                ...doc,
                blocks: [
                  ...doc.blocks,
                  {
                    id: `blk_${Date.now()}`,
                    type: 'paragraph',
                    original: '',
                    translated: '',
                    sheetOrSlideIndex: activePage,
                    sheetOrSlideName: doc.pageNames[activePage] || 'Trang tài liệu',
                  },
                ],
              })
            }
            className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] hover:underline cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" /> Thêm đoạn mới
          </button>
          <span className="text-[11px] text-slate-500 font-mono tabular-nums">{pageBlocks.length} mục</span>
        </div>
      </div>

      <SummaryPanel
        sourceText={allSource || allTarget}
        targetLang={targetLang}
        domain={domain}
        summary={summary}
        onChangeSummary={setSummary}
        onNotify={onNotify}
      />

      <QuickActionStrip
        onOtherScreen={onOpenScreen}
        onOtherText={onOpenQuickText}
        onBack={cameFromHistory ? onBackFromHistory : undefined}
        backLabel="Quay lại Lịch sử"
        copyText={
          viewMode === 'bilingual'
            ? doc.blocks.map((b, i) => `[${i + 1}] ${b.original}\n    → ${b.translated || b.original}`).join('\n\n')
            : allTarget
        }
        exportPayload={{
          title: doc.title,
          viewMode,
          sourceLang,
          targetLang,
          document: doc,
        }}
        onNotify={onNotify}
      />
    </div>
  );
};
