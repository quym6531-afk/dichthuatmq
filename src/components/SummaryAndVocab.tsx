import React, { useState, useRef } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Loader2,
  Mic,
  MicOff,
  Plus,
  Sparkles,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import type { SpecialtyDomain, SummaryResult, VocabEntry } from '../../shared/types';
import { fetchVocabDetail, fetchVocabTerms, summarizeContent } from '../lib/api';
import { speakText, stopSpeaking } from '../lib/speech';

export const SummaryPanel: React.FC<{
  sourceText: string;
  targetLang: string;
  domain: SpecialtyDomain;
  summary: SummaryResult | null;
  onChangeSummary: (next: SummaryResult | null) => void;
  onNotify: (msg: string) => void;
}> = ({ sourceText, targetLang, domain, summary, onChangeSummary, onNotify }) => {
  const [loading, setLoading] = useState(false);

  const generate = async () => {
    if (sourceText.trim().length < 10) {
      onNotify('Cần ít nhất 10 ký tự để tạo bản tóm tắt.');
      return;
    }
    setLoading(true);
    try {
      const res = await summarizeContent({ text: sourceText, targetLang, domain });
      onChangeSummary(res);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể tóm tắt nội dung.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <h3 className="text-sm font-semibold text-slate-900">Tóm tắt AI (chỉnh sửa trực tiếp)</h3>
        <div className="flex items-center gap-2">
          {summary && (
            <button
              type="button"
              onClick={() => speakText(`${summary.short}. ${summary.keyPoints.join('. ')}`, { langCode: targetLang })}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-600 hover:bg-slate-50 cursor-pointer"
            >
              <Volume2 className="h-3.5 w-3.5" /> Đọc
            </button>
          )}
          <button
            type="button"
            onClick={generate}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1E40AF] disabled:opacity-60 cursor-pointer"
          >
            {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
            {summary ? 'Tóm tắt lại' : 'Tạo tóm tắt'}
          </button>
        </div>
      </div>

      {!summary ? (
        <p className="text-xs text-slate-500">
          Nhấn <strong>Tạo tóm tắt</strong> để rút ra bản tóm lược ngắn gọn, ý chính và việc cần làm theo chuyên ngành {domain}.
        </p>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">Ngắn gọn</label>
            <textarea
              value={summary.short}
              onChange={(e) => onChangeSummary({ ...summary, short: e.target.value })}
              rows={4}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-800 leading-relaxed focus:bg-white focus:border-[#1D4ED8] outline-none"
            />
          </div>
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-[11px] font-medium text-slate-500">Ý chính</label>
              <button
                type="button"
                onClick={() => onChangeSummary({ ...summary, keyPoints: [...summary.keyPoints, ''] })}
                className="text-[11px] text-[#1D4ED8] hover:underline inline-flex items-center gap-0.5 cursor-pointer"
              >
                <Plus className="h-3 w-3" /> Thêm
              </button>
            </div>
            <div className="space-y-1.5">
              {summary.keyPoints.map((pt, idx) => (
                <div key={idx} className="flex items-center gap-1">
                  <input
                    value={pt}
                    onChange={(e) => {
                      const next = [...summary.keyPoints];
                      next[idx] = e.target.value;
                      onChangeSummary({ ...summary, keyPoints: next });
                    }}
                    className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-800 focus:bg-white focus:border-[#1D4ED8] outline-none"
                  />
                  <button
                    type="button"
                    aria-label="Xóa ý"
                    onClick={() =>
                      onChangeSummary({
                        ...summary,
                        keyPoints: summary.keyPoints.filter((_, i) => i !== idx),
                      })
                    }
                    className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-[11px] font-medium text-slate-500">Việc cần làm</label>
              <button
                type="button"
                onClick={() => onChangeSummary({ ...summary, actionItems: [...summary.actionItems, ''] })}
                className="text-[11px] text-[#1D4ED8] hover:underline inline-flex items-center gap-0.5 cursor-pointer"
              >
                <Plus className="h-3 w-3" /> Thêm
              </button>
            </div>
            <div className="space-y-1.5">
              {summary.actionItems.map((pt, idx) => (
                <div key={idx} className="flex items-center gap-1">
                  <input
                    value={pt}
                    onChange={(e) => {
                      const next = [...summary.actionItems];
                      next[idx] = e.target.value;
                      onChangeSummary({ ...summary, actionItems: next });
                    }}
                    className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-800 focus:bg-white focus:border-[#1D4ED8] outline-none"
                  />
                  <button
                    type="button"
                    aria-label="Xóa mục"
                    onClick={() =>
                      onChangeSummary({
                        ...summary,
                        actionItems: summary.actionItems.filter((_, i) => i !== idx),
                      })
                    }
                    className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};

export const VocabLabModal: React.FC<{
  open: boolean;
  initialWord?: string;
  sourceText: string;
  sourceLang: string;
  targetLang: string;
  domain: SpecialtyDomain;
  onClose: () => void;
  onNotify: (msg: string) => void;
}> = ({ open, initialWord, sourceText, sourceLang, targetLang, domain, onClose, onNotify }) => {
  const [terms, setTerms] = useState<Array<{ word: string; ipa: string; meaning: string }>>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [entry, setEntry] = useState<VocabEntry | null>(null);
  const [loadingEntry, setLoadingEntry] = useState(false);
  const [queryWord, setQueryWord] = useState(initialWord || '');
  const [checkingMic, setCheckingMic] = useState(false);
  const [pronScore, setPronScore] = useState<{ spoken: string; matched: boolean } | null>(null);
  const recRef = useRef<{ stop: () => void } | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setPronScore(null);
    if (initialWord) {
      setQueryWord(initialWord);
      void loadDetail(initialWord);
    }
    if (sourceText.trim().length > 4) {
      setLoadingList(true);
      fetchVocabTerms({ sourceText, sourceLang, targetLang, domain })
        .then(setTerms)
        .catch(() => setTerms([]))
        .finally(() => setLoadingList(false));
    }
  }, [open, initialWord, sourceText, domain]);

  const loadDetail = async (word: string) => {
    if (!word.trim()) return;
    setLoadingEntry(true);
    setPronScore(null);
    try {
      const detail = await fetchVocabDetail({
        word: word.trim(),
        sourceText: sourceText || word,
        sourceLang,
        targetLang,
        domain,
      });
      setEntry(detail);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không tra được từ này.');
    } finally {
      setLoadingEntry(false);
    }
  };

  const togglePronCheck = () => {
    if (checkingMic) {
      recRef.current?.stop();
      setCheckingMic(false);
      return;
    }
    const win = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: (e: { results: ArrayLike<{ 0: { transcript: string } }> }) => void;
        onend: () => void;
        onerror: () => void;
        start: () => void;
        stop: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: (e: { results: ArrayLike<{ 0: { transcript: string } }> }) => void;
        onend: () => void;
        onerror: () => void;
        start: () => void;
        stop: () => void;
      };
    };
    const Rec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Rec || !entry) {
      onNotify('Trình duyệt chưa hỗ trợ kiểm tra phát âm qua micro.');
      return;
    }
    const rec = new Rec();
    rec.lang = sourceLang === 'auto' ? 'en-US' : sourceLang === 'vi' ? 'vi-VN' : `${sourceLang}-${sourceLang.toUpperCase()}`;
    rec.interimResults = false;
    rec.onresult = (e) => {
      const spoken = e.results?.[0]?.[0]?.transcript?.trim() || '';
      const target = entry.word.toLowerCase();
      const matched = spoken.toLowerCase().includes(target) || target.includes(spoken.toLowerCase());
      setPronScore({ spoken, matched });
    };
    rec.onend = () => setCheckingMic(false);
    rec.onerror = () => setCheckingMic(false);
    recRef.current = rec;
    setCheckingMic(true);
    rec.start();
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 backdrop-blur-sm p-3 md:p-6">
      <div className="flex flex-col w-full max-w-4xl max-h-[90vh] rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-slate-200">
          <div className="flex items-center gap-2 min-w-0">
            <BookOpen className="h-4 w-4 text-[#1D4ED8] shrink-0" />
            <h2 className="text-sm font-semibold text-slate-900 truncate">Học từ vựng & IPA — {domain}</h2>
          </div>
          <button
            type="button"
            onClick={() => { stopSpeaking(); onClose(); }}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" /> Đóng
          </button>
        </div>

        <div className="flex-1 overflow-y-auto mq-scroll grid grid-cols-1 md:grid-cols-12">
          {/* Left term list */}
          <aside className="md:col-span-4 border-b md:border-b-0 md:border-r border-slate-200 p-4 bg-slate-50/70">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void loadDetail(queryWord);
              }}
              className="flex gap-1.5 mb-3"
            >
              <input
                value={queryWord}
                onChange={(e) => setQueryWord(e.target.value)}
                placeholder="Nhập từ cần học..."
                className="flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-[#1D4ED8] outline-none"
              />
              <button type="submit" className="rounded-lg bg-[#1D4ED8] px-3 py-2 text-xs font-medium text-white hover:bg-[#1E40AF] cursor-pointer">
                Học
              </button>
            </form>

            <p className="text-[11px] font-medium text-slate-500 mb-2">Từ trích xuất từ bản dịch</p>
            {loadingList ? (
              <div className="flex items-center gap-2 text-xs text-slate-500 py-4">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> Đang trích xuất từ vựng...
              </div>
            ) : terms.length === 0 ? (
              <p className="text-xs text-slate-500">Chưa có từ gợi ý. Bạn có thể gõ trực tiếp một từ ở ô trên.</p>
            ) : (
              <div className="space-y-1.5">
                {terms.map((t) => (
                  <button
                    key={t.word}
                    type="button"
                    onClick={() => { setQueryWord(t.word); void loadDetail(t.word); }}
                    className={`w-full text-left rounded-lg border px-3 py-2 transition-colors cursor-pointer ${
                      entry?.word.toLowerCase() === t.word.toLowerCase()
                        ? 'border-[#1D4ED8] bg-blue-50/70'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900">{t.word}</span>
                      <span className="font-mono text-[11px] text-[#1D4ED8] truncate">{t.ipa}</span>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5 line-clamp-1">{t.meaning}</p>
                  </button>
                ))}
              </div>
            )}
          </aside>

          {/* Right detail study card */}
          <div className="md:col-span-8 p-5">
            {loadingEntry ? (
              <div className="flex flex-col items-center justify-center py-16 text-slate-500 gap-2">
                <Loader2 className="h-5 w-5 animate-spin text-[#1D4ED8]" />
                <span className="text-xs">Đang tạo thẻ học IPA & ví dụ...</span>
              </div>
            ) : !entry ? (
              <div className="py-16 text-center text-sm text-slate-500">
                Chọn một từ bên trái hoặc nhập từ bất kỳ để xem IPA, cách đọc tiếng Việt, nghĩa chuyên ngành và luyện phát âm.
              </div>
            ) : (
              <div className="space-y-5">
                {/* Illustrated visual cue header */}
                <div className="rounded-xl bg-gradient-to-br from-blue-50 via-white to-slate-50 border border-slate-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <div className="flex items-baseline gap-2 text-xs text-slate-500 mb-1">
                      <span>{entry.partOfSpeech}</span>
                      <span aria-hidden="true">·</span>
                      <span>Trọng âm: {entry.stress}</span>
                    </div>
                    <h3 className="font-display text-2xl font-bold text-slate-900">{entry.word}</h3>
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                      <span className="font-mono text-[#1D4ED8] font-medium">{entry.ipa}</span>
                      <span className="text-slate-500">Đọc gần: <strong className="text-slate-800">{entry.vietnameseApprox}</strong></span>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => speakText(entry.word, { rate: 1.0, langCode: sourceLang === 'auto' ? 'en' : sourceLang })}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-3 py-2 text-xs font-medium text-white hover:bg-[#1E40AF] cursor-pointer"
                    >
                      <Volume2 className="h-3.5 w-3.5" /> Nghe chuẩn
                    </button>
                    <button
                      type="button"
                      onClick={() => speakText(entry.word, { rate: 0.7, langCode: sourceLang === 'auto' ? 'en' : sourceLang })}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      <Volume2 className="h-3.5 w-3.5" /> Đọc chậm 0.7x
                    </button>
                    <button
                      type="button"
                      onClick={togglePronCheck}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium cursor-pointer ${
                        checkingMic
                          ? 'bg-red-600 text-white'
                          : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {checkingMic ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
                      {checkingMic ? 'Đang nghe...' : 'Kiểm tra phát âm'}
                    </button>
                  </div>
                </div>

                {pronScore && (
                  <div
                    className={`flex items-center gap-2 rounded-lg border px-3.5 py-2.5 text-xs ${
                      pronScore.matched
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                        : 'border-amber-200 bg-amber-50 text-amber-800'
                    }`}
                  >
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    <span>
                      Bạn đọc: <strong>“{pronScore.spoken}”</strong> —{' '}
                      {pronScore.matched ? 'Rất tốt, khớp chuẩn!' : 'Gần đúng rồi, thử nghe chậm 0.7x rồi đọc lại.'}
                    </span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="rounded-xl border border-slate-200 p-3.5">
                    <p className="text-[11px] font-medium text-slate-500 mb-1">Nghĩa chuyên ngành ({domain})</p>
                    <p className="text-sm font-medium text-slate-900 leading-relaxed">{entry.domainMeaning}</p>
                  </div>
                  <div className="rounded-xl border border-slate-200 p-3.5">
                    <p className="text-[11px] font-medium text-slate-500 mb-1">Nghĩa thông dụng & gợi ý ghi nhớ</p>
                    <p className="text-sm text-slate-800 leading-relaxed">{entry.generalMeaning}</p>
                    <p className="text-xs text-slate-500 mt-1.5 italic">Hình ảnh gợi nhớ: {entry.visualHint}</p>
                  </div>
                </div>

                <div>
                  <h4 className="text-xs font-semibold text-slate-900 mb-2">3 ví dụ thực tế (nhấn để nghe riêng từng câu)</h4>
                  <div className="space-y-2">
                    {entry.examples.slice(0, 3).map((ex, i) => (
                      <div key={i} className="rounded-xl border border-slate-200 p-3 flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm text-slate-900 leading-relaxed">{ex.original}</p>
                          <p className="text-xs text-slate-500 mt-0.5">{ex.translated}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => speakText(ex.original, { langCode: sourceLang === 'auto' ? 'en' : sourceLang })}
                          className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-600 hover:bg-slate-50 cursor-pointer"
                        >
                          <Volume2 className="h-3.5 w-3.5" /> Nghe
                        </button>
                      </div>
                    ))}
                  </div>
                </div>

                {entry.relatedWords.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                    <span className="font-medium text-slate-500">Từ liên quan:</span>
                    {entry.relatedWords.map((rw) => (
                      <button
                        key={rw}
                        type="button"
                        onClick={() => { setQueryWord(rw); void loadDetail(rw); }}
                        className="underline decoration-slate-300 underline-offset-4 hover:text-[#1D4ED8] hover:decoration-[#1D4ED8] cursor-pointer"
                      >
                        {rw}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
