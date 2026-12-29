import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  BookOpen,
  Loader2,
  Mic,
  MicOff,
  Music2,
  Send,
  Square,
  Trash2,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  SUPPORTED_LANGUAGES,
  getLanguageMeta,
  type CabinSpeaker,
  type CabinUtterance,
  type SpecialtyDomain,
  type TranslationSpeed,
  type ViewMode,
} from '../../shared/types';
import { translateCabinMulti } from '../lib/api';
import { saveHistoryEntry } from '../lib/storage';
import { speakText, stopSpeaking } from '../lib/speech';
import { QuickActionStrip } from './ActionControls';

const DEFAULT_SPEAKERS: CabinSpeaker[] = [
  { id: 'sp_1', name: 'Người nói 1', lang: 'vi', color: '#1D4ED8', voicePitch: 1.0 },
  { id: 'sp_2', name: 'Người nói 2', lang: 'en', color: '#059669', voicePitch: 1.12 },
  { id: 'sp_3', name: 'Người nói 3', lang: 'ja', color: '#B45309', voicePitch: 0.92 },
];

export const CabinView: React.FC<{
  domain: SpecialtyDomain;
  speed: TranslationSpeed;
  viewMode: ViewMode;
  initialUtterances?: CabinUtterance[];
  initialLanguages?: string[];
  cameFromHistory?: boolean;
  onBackFromHistory?: () => void;
  onOpenScreen: () => void;
  onOpenQuickText: () => void;
  onOpenVocab: (text: string, word?: string) => void;
  onNotify: (msg: string) => void;
  externalTriggerListen?: number;
}> = ({
  domain,
  speed,
  viewMode,
  initialUtterances,
  initialLanguages,
  cameFromHistory,
  onBackFromHistory,
  onOpenScreen,
  onOpenQuickText,
  onOpenVocab,
  onNotify,
  externalTriggerListen,
}) => {
  const [activeLanguages, setActiveLanguages] = useState<string[]>(
    initialLanguages && initialLanguages.length >= 2 ? initialLanguages : ['vi', 'en', 'zh', 'ja'],
  );
  const [speakers] = useState<CabinSpeaker[]>(DEFAULT_SPEAKERS);
  const [activeSpeakerId, setActiveSpeakerId] = useState<string>(DEFAULT_SPEAKERS[0].id);
  const [utterances, setUtterances] = useState<CabinUtterance[]>(initialUtterances || []);
  const [interimText, setInterimText] = useState('');
  const [manualInput, setManualInput] = useState('');
  const [listening, setListening] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [autoReadVoice, setAutoReadVoice] = useState(false); // DEFAULT OFF per requirement
  const [noiseFilter, setNoiseFilter] = useState(true);
  const [tabAudioActive, setTabAudioActive] = useState(false);
  const [micLang, setMicLang] = useState('vi');

  const recRef = useRef<{
    stop: () => void;
    abort: () => void;
  } | null>(null);
  const pauseTimerRef = useRef<number | null>(null);
  const listeningRef = useRef(false);
  const tabStreamRef = useRef<MediaStream | null>(null);
  const sessionIdRef = useRef(`cab_${Date.now()}`);

  useEffect(() => {
    if (initialUtterances && initialUtterances.length > 0) {
      setUtterances(initialUtterances);
    }
    if (initialLanguages && initialLanguages.length >= 2) {
      setActiveLanguages(initialLanguages);
    }
  }, [initialUtterances, initialLanguages]);

  const toggleLanguage = (code: string) => {
    setActiveLanguages((prev) => {
      if (prev.includes(code)) {
        if (prev.length <= 2) {
          onNotify('Cần bật ít nhất 2 ngôn ngữ trong phòng Cabin.');
          return prev;
        }
        return prev.filter((c) => c !== code);
      }
      if (prev.length >= 6) {
        onNotify('Tối đa 6 ngôn ngữ đồng thời trong một phòng Cabin.');
        return prev;
      }
      return [...prev, code];
    });
  };

  const commitUtterance = useCallback(
    async (rawText: string) => {
      const text = rawText.trim();
      if (!text) return;
      setTranslating(true);
      const speaker = speakers.find((s) => s.id === activeSpeakerId) ?? speakers[0];
      const context = utterances
        .slice(-10)
        .map((u) => `${u.speakerName} (${u.detectedLang}): ${u.originalText}`);

      try {
        const res = await translateCabinMulti({
          text,
          activeLanguages,
          domain,
          speed,
          context,
        });

        const item: CabinUtterance = {
          id: `u_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          speakerId: speaker.id,
          speakerName: speaker.name,
          detectedLang: res.detectedLang,
          originalText: text,
          translations: res.translations,
          timestamp: Date.now(),
          latencyMs: res.latencyMs,
          fromCache: res.fromCache,
        };

        setUtterances((prev) => {
          const next = [...prev, item];
          void saveHistoryEntry({
            id: sessionIdRef.current,
            kind: 'cabin',
            title: `Cabin ${activeLanguages.map((c) => c.toUpperCase()).join('-')} (${new Date().toLocaleDateString('vi-VN')})`,
            sourceLang: res.detectedLang,
            targetLang: activeLanguages.find((c) => c !== res.detectedLang) || activeLanguages[0],
            domain,
            createdAt: next[0].timestamp,
            updatedAt: Date.now(),
            previewText: next.slice(-2).map((u) => u.originalText).join(' / ').slice(0, 180),
            cabinUtterances: next.slice(-80),
            cabinLanguages: activeLanguages,
          });
          return next;
        });

        // Auto-select next speaker hint smoothly if language shifted
        const matchingSpeaker = speakers.find((s) => s.lang === res.detectedLang);
        if (matchingSpeaker && matchingSpeaker.id !== activeSpeakerId) {
          setActiveSpeakerId(matchingSpeaker.id);
        }

        // Only read aloud automatically if user explicitly switched "Đọc voice liên tục" ON
        if (autoReadVoice) {
          const firstTarget = Object.entries(res.translations).find(([, v]) => Boolean(v));
          if (firstTarget) {
            speakText(firstTarget[1], { langCode: firstTarget[0], pitch: speaker.voicePitch });
          }
        }
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Lỗi dịch chéo Cabin.');
      } finally {
        setTranslating(false);
      }
    },
    [activeLanguages, activeSpeakerId, autoReadVoice, domain, onNotify, speakers, speed, utterances],
  );

  const stopMic = useCallback(() => {
    listeningRef.current = false;
    setListening(false);
    setInterimText('');
    if (pauseTimerRef.current) {
      window.clearTimeout(pauseTimerRef.current);
      pauseTimerRef.current = null;
    }
    try {
      recRef.current?.stop();
    } catch {
      // ignore
    }
    recRef.current = null;
  }, []);

  const startMic = useCallback(() => {
    const win = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        continuous: boolean;
        interimResults: boolean;
        onresult: (e: {
          resultIndex: number;
          results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
        }) => void;
        onerror: (e: { error: string }) => void;
        onend: () => void;
        start: () => void;
        stop: () => void;
        abort: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        continuous: boolean;
        interimResults: boolean;
        onresult: (e: {
          resultIndex: number;
          results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
        }) => void;
        onerror: (e: { error: string }) => void;
        onend: () => void;
        start: () => void;
        stop: () => void;
        abort: () => void;
      };
    };
    const Rec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Rec) {
      onNotify('Trình duyệt này chưa hỗ trợ bắt chữ micro trực tiếp. Bạn có thể nhập câu thoại bên dưới để dịch chéo tức thì.');
      return;
    }

    // Request noise-suppressed microphone constraint if noise filter is active
    void navigator.mediaDevices
      ?.getUserMedia({
        audio: {
          noiseSuppression: noiseFilter,
          echoCancellation: noiseFilter,
          autoGainControl: noiseFilter,
        },
      })
      .then((s) => s.getTracks().forEach((t) => t.stop()))
      .catch(() => undefined);

    const rec = new Rec();
    rec.lang = getLanguageMeta(micLang).speechLocale;
    rec.continuous = true;
    rec.interimResults = true;

    let pendingInterim = '';

    rec.onresult = (event) => {
      let finalChunk = '';
      let interimChunk = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const res = event.results[i];
        const transcript = res[0]?.transcript || '';
        if (res.isFinal) finalChunk += ` ${transcript}`;
        else interimChunk += ` ${transcript}`;
      }

      if (finalChunk.trim()) {
        if (pauseTimerRef.current) window.clearTimeout(pauseTimerRef.current);
        pendingInterim = '';
        setInterimText('');
        void commitUtterance(finalChunk.trim());
      } else if (interimChunk.trim()) {
        pendingInterim = interimChunk.trim();
        setInterimText(pendingInterim);
        // Smart endpointing after ~0.45s breath pause
        if (pauseTimerRef.current) window.clearTimeout(pauseTimerRef.current);
        pauseTimerRef.current = window.setTimeout(() => {
          if (pendingInterim && pendingInterim.split(/\s+/).length >= 3) {
            const toSend = pendingInterim;
            pendingInterim = '';
            setInterimText('');
            void commitUtterance(toSend);
          }
        }, 450);
      }
    };

    rec.onerror = (e) => {
      if (e.error === 'not-allowed') {
        onNotify('Vui lòng cấp quyền Micro cho trình duyệt để dùng Cabin.');
        stopMic();
      }
    };

    rec.onend = () => {
      if (listeningRef.current) {
        try {
          rec.start();
        } catch {
          setListening(false);
        }
      }
    };

    recRef.current = rec;
    listeningRef.current = true;
    setListening(true);
    try {
      rec.start();
      onNotify(`Cabin đang nghe (${getLanguageMeta(micLang).label}) — tự động dịch chéo sang tất cả ngôn ngữ đang bật.`);
    } catch {
      stopMic();
    }
  }, [commitUtterance, micLang, noiseFilter, onNotify, stopMic]);

  useEffect(() => {
    if (externalTriggerListen && externalTriggerListen > 0) {
      if (!listening) startMic();
    }
  }, [externalTriggerListen]);

  useEffect(() => () => {
    stopMic();
    tabStreamRef.current?.getTracks().forEach((t) => t.stop());
  }, [stopMic]);

  const toggleTabAudio = async () => {
    if (tabAudioActive) {
      tabStreamRef.current?.getTracks().forEach((t) => t.stop());
      tabStreamRef.current = null;
      setTabAudioActive(false);
      return;
    }
    if (!navigator.mediaDevices?.getDisplayMedia) {
      onNotify('Để dịch nhạc/phim từ loa ngoài, hãy bật nút Lọc tạp âm + Micro hoặc mở tab mới trên Chrome/Edge để chia sẻ tab có âm thanh.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
      tabStreamRef.current = stream;
      setTabAudioActive(true);
      stream.getTracks().forEach((t) => {
        t.addEventListener('ended', () => setTabAudioActive(false));
      });
      onNotify('Đã kết nối luồng âm thanh tab/loa ngoài. Bật Micro nghe cùng lúc để dịch lời phim/bài hát.');
    } catch {
      onNotify('Chưa cấp quyền âm thanh tab. Bạn vẫn có thể đặt micro gần loa ngoài và bật Lọc nhạc/phim.');
    }
  };

  const pairsForExport = utterances.map((u) => ({
    id: u.id,
    original: `[${u.speakerName} · ${u.detectedLang.toUpperCase()}] ${u.originalText}`,
    translated: Object.entries(u.translations)
      .filter(([, v]) => Boolean(v))
      .map(([k, v]) => `[${k.toUpperCase()}] ${v}`)
      .join(' | '),
  }));

  return (
    <div className="space-y-4">
      {/* Cabin control header */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {cameFromHistory && onBackFromHistory && (
              <button
                type="button"
                onClick={onBackFromHistory}
                className="rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                ← Lịch sử
              </button>
            )}
            <button
              type="button"
              onClick={listening ? stopMic : startMic}
              className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-medium cursor-pointer transition-colors ${
                listening
                  ? 'bg-red-600 text-white hover:bg-red-700'
                  : 'bg-[#1D4ED8] text-white hover:bg-[#1E40AF]'
              }`}
            >
              {listening ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
              {listening ? 'Dừng nghe' : 'Bắt đầu Cabin siêu tốc'}
            </button>

            <select
              value={micLang}
              onChange={(e) => setMicLang(e.target.value)}
              aria-label="Ngôn ngữ ưu tiên nhận dạng micro"
              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs text-slate-800"
            >
              {activeLanguages.map((code) => (
                <option key={code} value={code}>
                  Micro: {getLanguageMeta(code).label}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => {
                const next = !autoReadVoice;
                setAutoReadVoice(next);
                if (!next) stopSpeaking();
                onNotify(next ? 'Đã bật đọc voice liên tục.' : 'Đã tắt tự đọc — chỉ đọc khi bấm nút Đọc.');
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium cursor-pointer ${
                autoReadVoice
                  ? 'border-[#1D4ED8] bg-blue-50 text-[#1D4ED8]'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {autoReadVoice ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
              {autoReadVoice ? 'Đọc liên tục: Bật' : 'Đọc khi bấm (Mặc định)'}
            </button>

            <button
              type="button"
              onClick={() => setNoiseFilter((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium cursor-pointer ${
                noiseFilter
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-slate-200 bg-white text-slate-600'
              }`}
            >
              <Music2 className="h-3.5 w-3.5" />
              {noiseFilter ? 'Lọc tạp âm / nhạc: Bật' : 'Lọc tạp âm: Tắt'}
            </button>

            <button
              type="button"
              onClick={toggleTabAudio}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium cursor-pointer ${
                tabAudioActive
                  ? 'border-[#1D4ED8] bg-blue-50 text-[#1D4ED8]'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Users className="h-3.5 w-3.5" />
              {tabAudioActive ? 'Đang thu loa/Tab' : 'Thu loa ngoài / Nhạc / Phim'}
            </button>
          </div>

          <div className="flex items-center gap-2 text-xs text-slate-500">
            {translating && (
              <span className="inline-flex items-center gap-1 text-[#1D4ED8] font-medium">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> Đang dịch chéo...
              </span>
            )}
            <button
              type="button"
              onClick={() => stopSpeaking()}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-600 hover:bg-slate-50 cursor-pointer"
            >
              <Square className="h-3 w-3" /> Dừng đọc
            </button>
            <button
              type="button"
              onClick={() => { setUtterances([]); sessionIdRef.current = `cab_${Date.now()}`; }}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-600 hover:text-red-600 cursor-pointer"
            >
              <Trash2 className="h-3 w-3" /> Xóa phiên
            </button>
          </div>
        </div>

        {/* Active room languages (Multi-party auto cross-routing) */}
        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100">
          <span className="text-[11px] font-medium text-slate-500 mr-1">Ngôn ngữ trong phòng (tự dịch chéo):</span>
          {SUPPORTED_LANGUAGES.slice(0, 8).map((l) => {
            const active = activeLanguages.includes(l.code);
            return (
              <button
                key={l.code}
                type="button"
                onClick={() => toggleLanguage(l.code)}
                className={`px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                  active ? 'bg-[#1D4ED8] text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {l.short} · {l.label.replace('Tiếng ', '')}
              </button>
            );
          })}
        </div>

        {/* Speaker selector */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-[11px] font-medium text-slate-500">Người nói hiện tại:</span>
          {speakers.map((sp) => (
            <button
              key={sp.id}
              type="button"
              onClick={() => { setActiveSpeakerId(sp.id); setMicLang(sp.lang); }}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs cursor-pointer ${
                activeSpeakerId === sp.id
                  ? 'border-slate-900 bg-slate-900 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <span>{sp.name}</span>
              <span className="opacity-70">{sp.lang.toUpperCase()}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Parallel 2-column Cabin board */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className={`grid border-b border-slate-200 bg-slate-50 text-xs font-medium ${viewMode === 'bilingual' ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1'}`}>
          {viewMode === 'bilingual' && (
            <div className="px-4 py-2.5 text-slate-700 lg:border-r border-slate-200">
              Cột A — Nguồn / Người nói (tự nhận diện ngôn ngữ)
            </div>
          )}
          <div className="px-4 py-2.5 text-[#1D4ED8]">
            Cột B — Bản dịch chéo ({activeLanguages.map((c) => c.toUpperCase()).join(' · ')})
          </div>
        </div>

        <div className="divide-y divide-slate-100 min-h-[300px] max-h-[520px] overflow-y-auto mq-scroll">
          {utterances.length === 0 && !interimText && (
            <div className="py-16 px-6 text-center text-xs text-slate-500 max-w-lg mx-auto leading-relaxed">
              Nhấn <strong>Bắt đầu Cabin siêu tốc</strong> để nói tự nhiên (tự ngắt câu sau ~0.4 giây ngừng hơi) hoặc gõ thử một câu bên dưới. Hệ thống sẽ ghi nhớ ngữ cảnh 10 câu gần nhất và tự dịch chéo sang toàn bộ ngôn ngữ đang bật trong phòng.
            </div>
          )}

          {utterances.map((u) => {
            const sp = speakers.find((s) => s.id === u.speakerId);
            return (
              <div key={u.id} className={`grid ${viewMode === 'bilingual' ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1'}`}>
                {viewMode === 'bilingual' && (
                  <div className="p-4 lg:border-r border-slate-100">
                    <div className="flex items-center gap-2 text-[11px] text-slate-500 mb-1">
                      <span className="font-semibold" style={{ color: sp?.color || '#0F172A' }}>{u.speakerName}</span>
                      <span aria-hidden="true">·</span>
                      <span>{getLanguageMeta(u.detectedLang).label}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {new Date(u.timestamp).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                      </span>
                      {u.latencyMs !== undefined && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">{u.fromCache ? 'Cache' : `${u.latencyMs}ms`}</span>
                        </>
                      )}
                    </div>
                    <p className="text-sm text-slate-900 leading-relaxed">{u.originalText}</p>
                    <div className="mt-2 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => speakText(u.originalText, { langCode: u.detectedLang, pitch: sp?.voicePitch })}
                        className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-900 cursor-pointer"
                      >
                        <Volume2 className="h-3 w-3" /> Đọc
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenVocab(u.originalText, u.originalText.split(/\s+/)[0])}
                        className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-[#1D4ED8] cursor-pointer"
                      >
                        <BookOpen className="h-3 w-3" /> Học từ
                      </button>
                    </div>
                  </div>
                )}

                <div className="p-4 space-y-2.5 bg-slate-50/35">
                  {Object.entries(u.translations).map(([code, trans]) => (
                    <div key={code} className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <span className="font-mono text-[11px] font-semibold text-[#1D4ED8] mr-1.5">
                          {code.toUpperCase()}
                        </span>
                        <span className="text-sm text-slate-900 leading-relaxed">{trans}</span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => speakText(trans, { langCode: code, pitch: sp?.voicePitch })}
                          className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-600 hover:text-[#1D4ED8] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Volume2 className="h-3 w-3" /> Đọc
                        </button>
                        <button
                          type="button"
                          onClick={() => speakText(trans, { langCode: code, rate: 0.7, pitch: sp?.voicePitch })}
                          className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-600 hover:text-[#1D4ED8] cursor-pointer"
                        >
                          0.7x
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}

          {interimText && (
            <div className="p-4 bg-blue-50/40 text-sm text-slate-700 italic">
              Đang nghe: “{interimText}...”
            </div>
          )}
        </div>

        {/* Manual quick sentence bar */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!manualInput.trim()) return;
            const txt = manualInput;
            setManualInput('');
            void commitUtterance(txt);
          }}
          className="p-3 border-t border-slate-200 bg-slate-50 flex gap-2"
        >
          <input
            value={manualInput}
            onChange={(e) => setManualInput(e.target.value)}
            placeholder="Nhập nhanh lời thoại (bất kỳ ngôn ngữ nào) để kiểm tra dịch chéo tự động..."
            className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#1D4ED8] outline-none"
          />
          <button
            type="submit"
            disabled={translating || !manualInput.trim()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-4 py-2 text-xs font-medium text-white hover:bg-[#1E40AF] disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            <Send className="h-3.5 w-3.5" /> Gửi
          </button>
        </form>
      </div>

      {utterances.length > 0 && (
        <QuickActionStrip
          onOtherScreen={onOpenScreen}
          onOtherText={onOpenQuickText}
          onBack={cameFromHistory ? onBackFromHistory : undefined}
          backLabel="Quay lại Lịch sử"
          copyText={pairsForExport.map((p) => `${p.original}\n${p.translated}`).join('\n\n')}
          exportPayload={{
            title: `Hội thoại Cabin ${activeLanguages.map((c) => c.toUpperCase()).join('-')}`,
            viewMode,
            sourceLang: activeLanguages[0],
            targetLang: activeLanguages[1] || 'en',
            pairs: pairsForExport,
          }}
          onNotify={onNotify}
        />
      )}
    </div>
  );
};
