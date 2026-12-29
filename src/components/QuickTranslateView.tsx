import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Loader2,
  Plus,
  RotateCcw,
  Trash2,
  Volume2,
} from 'lucide-react';
import type {
  HistoryEntry,
  SpecialtyDomain,
  SummaryResult,
  TranslationPairItem,
  TranslationSpeed,
  ViewMode,
} from '../../shared/types';
import { translateTextStream } from '../lib/api';
import { saveHistoryEntry } from '../lib/storage';
import { speakText } from '../lib/speech';
import { QuickActionStrip } from './ActionControls';
import { SummaryPanel } from './SummaryAndVocab';

export const QuickTranslateView: React.FC<{
  sourceLang: string;
  targetLang: string;
  domain: SpecialtyDomain;
  speed: TranslationSpeed;
  viewMode: ViewMode;
  initialText?: string;
  initialPairs?: TranslationPairItem[];
  initialSummary?: SummaryResult | null;
  cameFromHistory?: boolean;
  onBackFromHistory?: () => void;
  onClearInitialText: () => void;
  onOpenScreen: () => void;
  onOpenVocab: (text: string, word?: string) => void;
  onNotify: (msg: string) => void;
}> = ({
  sourceLang,
  targetLang,
  domain,
  speed,
  viewMode,
  initialText,
  initialPairs,
  initialSummary,
  cameFromHistory,
  onBackFromHistory,
  onClearInitialText,
  onOpenScreen,
  onOpenVocab,
  onNotify,
}) => {
  const [title, setTitle] = useState('Bản dịch văn bản');
  const [sourceText, setSourceText] = useState(initialText || '');
  const [translatedText, setTranslatedText] = useState('');
  const [pairs, setPairs] = useState<TranslationPairItem[]>(initialPairs || []);
  const [backupPairs, setBackupPairs] = useState<TranslationPairItem[]>(initialPairs || []);
  const [summary, setSummary] = useState<SummaryResult | null>(initialSummary ?? null);
  const [loading, setLoading] = useState(false);
  const [meta, setMeta] = useState<{ ms: number; cache: boolean } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const debounceRef = useRef<number | null>(null);

  const buildPairs = (orig: string, trans: string): TranslationPairItem[] => {
    const oLines = orig.split(/\n+/).map((l) => l.trim()).filter(Boolean);
    const tLines = trans.split(/\n+/).map((l) => l.trim()).filter(Boolean);
    const len = Math.max(oLines.length, tLines.length);
    return Array.from({ length: len }, (_, i) => ({
      id: `p_${i}_${Date.now()}`,
      original: oLines[i] || '',
      translated: tLines[i] || '',
    }));
  };

  const runTranslate = useCallback(
    async (input: string) => {
      const clean = input.trim();
      if (!clean) {
        setTranslatedText('');
        setPairs([]);
        setMeta(null);
        return;
      }
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setLoading(true);
      try {
        const res = await translateTextStream(
          { text: clean, sourceLang, targetLang, domain, speed, signal: ctrl.signal },
          (partial) => {
            if (!ctrl.signal.aborted) setTranslatedText(partial);
          },
        );
        if (ctrl.signal.aborted) return;
        setTranslatedText(res.text);
        setMeta({ ms: res.latencyMs, cache: res.fromCache });
        const nextPairs = buildPairs(clean, res.text);
        setPairs(nextPairs);
        setBackupPairs(nextPairs);
        const derivedTitle = clean.split(/\n/)[0].slice(0, 64) || 'Bản dịch văn bản';
        setTitle(derivedTitle);

        const entry: HistoryEntry = {
          id: `txt_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          kind: 'text',
          title: derivedTitle,
          sourceLang,
          targetLang,
          domain,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          previewText: res.text.slice(0, 180),
          pairs: nextPairs,
          summary,
        };
        void saveHistoryEntry(entry);
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          onNotify(err instanceof Error ? err.message : 'Lỗi dịch văn bản.');
        }
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    },
    [sourceLang, targetLang, domain, speed, onNotify, summary],
  );

  useEffect(() => {
    if (initialPairs && initialPairs.length > 0) {
      setPairs(initialPairs);
      setBackupPairs(initialPairs);
      setSourceText(initialPairs.map((p) => p.original).join('\n'));
      setTranslatedText(initialPairs.map((p) => p.translated).join('\n'));
      onClearInitialText();
      return;
    }
    if (initialText) {
      setSourceText(initialText);
      void runTranslate(initialText);
      onClearInitialText();
    }
  }, [initialText, initialPairs]);

  // Smooth debounced streaming translation on typing
  const handleSourceChange = (val: string) => {
    setSourceText(val);
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    if (!val.trim()) {
      abortRef.current?.abort();
      setTranslatedText('');
      setPairs([]);
      setMeta(null);
      return;
    }
    debounceRef.current = window.setTimeout(() => {
      void runTranslate(val);
    }, 360);
  };

  const movePair = (idx: number, dir: -1 | 1) => {
    setPairs((prev) => {
      const target = idx + dir;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      [copy[idx], copy[target]] = [copy[target], copy[idx]];
      return copy;
    });
  };

  return (
    <div className="space-y-4">
      {cameFromHistory && onBackFromHistory && (
        <button
          type="button"
          onClick={onBackFromHistory}
          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
        >
          ← Quay lại Lịch sử
        </button>
      )}

      {/* Parallel bilingual input + live streaming output */}
      <div className={`grid gap-4 items-stretch ${viewMode === 'bilingual' ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1'}`}>
        {viewMode === 'bilingual' && (
          <div className="rounded-xl border border-slate-200 bg-white flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-100 text-xs font-medium text-slate-600">
              <span>Bản gốc ({sourceLang === 'auto' ? 'Tự nhận diện' : sourceLang.toUpperCase()})</span>
              <div className="flex items-center gap-2">
                {sourceText && (
                  <button
                    type="button"
                    onClick={() => speakText(sourceText, { langCode: sourceLang === 'auto' ? 'en' : sourceLang })}
                    className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-900 cursor-pointer"
                  >
                    <Volume2 className="h-3.5 w-3.5" /> Nghe
                  </button>
                )}
                {sourceText && (
                  <button
                    type="button"
                    onClick={() => handleSourceChange('')}
                    className="text-slate-400 hover:text-red-600 cursor-pointer"
                  >
                    Xóa
                  </button>
                )}
              </div>
            </div>
            <textarea
              value={sourceText}
              onChange={(e) => handleSourceChange(e.target.value)}
              rows={9}
              placeholder="Nhập hoặc dán văn bản cần dịch. Bạn cũng có thể nhấn Ctrl+V để dán ảnh chụp màn hình..."
              className="flex-1 w-full resize-none p-4 text-[15px] leading-relaxed text-slate-900 placeholder:text-slate-400 outline-none"
            />
          </div>
        )}

        <div className="rounded-xl border border-slate-200 bg-white flex flex-col overflow-hidden">
          <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-100 text-xs">
            <span className="font-medium text-[#1D4ED8]">Bản dịch ({targetLang.toUpperCase()})</span>
            <div className="flex items-center gap-3">
              {loading && (
                <span className="inline-flex items-center gap-1 text-[#1D4ED8]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Đang dịch...
                </span>
              )}
              {meta && !loading && (
                <span className="font-mono text-[11px] tabular-nums text-slate-500">
                  {meta.cache ? 'Cache · ' : ''}
                  {meta.ms}ms
                </span>
              )}
              {translatedText && (
                <>
                  <button
                    type="button"
                    onClick={() => speakText(translatedText, { langCode: targetLang })}
                    className="inline-flex items-center gap-1 text-slate-600 hover:text-[#1D4ED8] cursor-pointer"
                  >
                    <Volume2 className="h-3.5 w-3.5" /> Đọc
                  </button>
                  <button
                    type="button"
                    onClick={() => speakText(translatedText, { langCode: targetLang, rate: 0.7 })}
                    className="text-slate-600 hover:text-[#1D4ED8] cursor-pointer"
                  >
                    0.7x
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="flex-1 p-4 min-h-[230px] text-[15px] leading-relaxed text-slate-900 whitespace-pre-wrap">
            {!translatedText && !loading ? (
              <span className="text-slate-400 text-sm">Bản dịch sẽ hiển thị tức thời tại đây...</span>
            ) : (
              translatedText.split(/(\s+)/).map((tok, i) => {
                if (!tok.trim()) return <React.Fragment key={i}>{tok}</React.Fragment>;
                return (
                  <button
                    key={i}
                    type="button"
                    onClick={() => onOpenVocab(sourceText || translatedText, tok.replace(/[.,!?;:"'()[\]{}]/g, ''))}
                    className="hover:bg-blue-50 hover:text-[#1D4ED8] rounded px-0.5 -mx-0.5 transition-colors cursor-pointer text-left"
                    title="Chạm để học IPA & nghĩa chuyên ngành"
                  >
                    {tok}
                  </button>
                );
              })
            )}
          </div>

          {translatedText && (
            <div className="px-4 py-2 border-t border-slate-100 bg-slate-50/70 flex items-center justify-between text-[11px] text-slate-500">
              <span>Chạm vào bất kỳ từ nào để mở thẻ học IPA & phát âm</span>
              <button
                type="button"
                onClick={() => onOpenVocab(sourceText || translatedText)}
                className="inline-flex items-center gap-1 font-medium text-[#1D4ED8] hover:underline cursor-pointer"
              >
                <BookOpen className="h-3.5 w-3.5" /> Học từ vựng
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Editable numbered bilingual lines */}
      {pairs.length > 0 && (
        <section className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="text-sm font-semibold text-slate-900 bg-transparent border-b border-transparent focus:border-[#1D4ED8] outline-none flex-1 min-w-[180px]"
            />
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPairs((prev) => [...prev, { id: `p_${Date.now()}`, original: '', translated: '' }])}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" /> Thêm dòng
              </button>
              <button
                type="button"
                onClick={() => { setPairs(backupPairs); onNotify('Đã khôi phục bản dịch gốc.'); }}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" /> Khôi phục
              </button>
            </div>
          </div>
          <div className="space-y-2">
            {pairs.map((p, idx) => (
              <div key={p.id} className="grid grid-cols-1 md:grid-cols-12 gap-2 items-center">
                <div className="md:col-span-1 flex items-center gap-1 text-[11px] font-mono tabular-nums text-slate-400">
                  <span>[{idx + 1}]</span>
                  <button type="button" onClick={() => movePair(idx, -1)} className="hover:text-slate-800 cursor-pointer" aria-label="Lên"><ArrowUp className="h-3 w-3" /></button>
                  <button type="button" onClick={() => movePair(idx, 1)} className="hover:text-slate-800 cursor-pointer" aria-label="Xuống"><ArrowDown className="h-3 w-3" /></button>
                </div>
                {viewMode === 'bilingual' && (
                  <div className="md:col-span-5">
                    <input
                      value={p.original}
                      onChange={(e) => setPairs((prev) => prev.map((x) => (x.id === p.id ? { ...x, original: e.target.value } : x)))}
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-800 focus:bg-white focus:border-[#1D4ED8] outline-none"
                    />
                  </div>
                )}
                <div className={viewMode === 'bilingual' ? 'md:col-span-5' : 'md:col-span-10'}>
                  <input
                    value={p.translated}
                    onChange={(e) => setPairs((prev) => prev.map((x) => (x.id === p.id ? { ...x, translated: e.target.value } : x)))}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#1D4ED8] outline-none"
                  />
                </div>
                <div className="md:col-span-1 flex justify-end">
                  <button type="button" onClick={() => setPairs((prev) => prev.filter((x) => x.id !== p.id))} className="p-1 text-slate-400 hover:text-red-600 cursor-pointer" aria-label="Xóa dòng">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {(sourceText || translatedText) && (
        <>
          <SummaryPanel
            sourceText={sourceText || translatedText}
            targetLang={targetLang}
            domain={domain}
            summary={summary}
            onChangeSummary={setSummary}
            onNotify={onNotify}
          />
          <QuickActionStrip
            onOtherScreen={onOpenScreen}
            onOtherText={() => { handleSourceChange(''); }}
            onBack={cameFromHistory ? onBackFromHistory : undefined}
            backLabel="Quay lại Lịch sử"
            copyText={
              viewMode === 'bilingual'
                ? pairs.map((p, i) => `[${i + 1}] ${p.original}\n    → ${p.translated}`).join('\n\n')
                : pairs.map((p) => p.translated).join('\n') || translatedText
            }
            exportPayload={{ title, viewMode, sourceLang, targetLang, pairs }}
            onNotify={onNotify}
          />
        </>
      )}
    </div>
  );
};
