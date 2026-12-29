import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Camera,
  ExternalLink,
  Loader2,
  Maximize2,
  Monitor,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Trash2,
  Upload,
  Volume2,
} from 'lucide-react';
import type {
  HistoryEntry,
  OcrTextRegion,
  SpecialtyDomain,
  SummaryResult,
  TranslationSpeed,
  ViewMode,
} from '../../shared/types';
import { ocrAndTranslateImage } from '../lib/api';
import { computeFrameDiffRatio, renderCleanTranslatedCanvas } from '../lib/canvasRenderer';
import { saveHistoryEntry } from '../lib/storage';
import { speakText } from '../lib/speech';
import { QuickActionStrip } from './ActionControls';
import { SummaryPanel } from './SummaryAndVocab';
import { ZoomModal } from './ZoomModal';

export const ScreenTranslatorView: React.FC<{
  sourceLang: string;
  targetLang: string;
  domain: SpecialtyDomain;
  speed: TranslationSpeed;
  viewMode: ViewMode;
  initialImage?: { dataUrl: string; title: string; regions?: OcrTextRegion[]; summary?: SummaryResult | null } | null;
  cameFromHistory?: boolean;
  onBackFromHistory?: () => void;
  onClearInitialImage: () => void;
  onOpenQuickText: () => void;
  onOpenVocab: (text: string, word?: string) => void;
  onNotify: (msg: string) => void;
}> = ({
  sourceLang,
  targetLang,
  domain,
  speed,
  viewMode,
  initialImage,
  cameFromHistory,
  onBackFromHistory,
  onClearInitialImage,
  onOpenQuickText,
  onOpenVocab,
  onNotify,
}) => {
  const [title, setTitle] = useState(initialImage?.title || 'Bản dịch màn hình');
  const [originalUrl, setOriginalUrl] = useState<string>(initialImage?.dataUrl || '');
  const [translatedUrl, setTranslatedUrl] = useState<string>('');
  const [regions, setRegions] = useState<OcrTextRegion[]>(initialImage?.regions || []);
  const [backupRegions, setBackupRegions] = useState<OcrTextRegion[]>(initialImage?.regions || []);
  const [summary, setSummary] = useState<SummaryResult | null>(initialImage?.summary ?? null);
  const [loading, setLoading] = useState(false);
  const [latencyInfo, setLatencyInfo] = useState<{ ms: number; cache: boolean } | null>(null);
  const [zoomOpen, setZoomOpen] = useState(false);

  // Live Scroll-Sync presentation state
  const [isSharing, setIsSharing] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [shareBlocked, setShareBlocked] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const prevThumbRef = useRef<Uint8ClampedArray | null>(null);
  const ocrAbortRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const camInputRef = useRef<HTMLInputElement>(null);

  const inIframe = typeof window !== 'undefined' && window.self !== window.top;

  // Render clean borderless canvas whenever original image or edited regions change
  useEffect(() => {
    if (!originalUrl) {
      setTranslatedUrl('');
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const canvas = renderCleanTranslatedCanvas(img, regions, { maxDimension: 2200 });
      setTranslatedUrl(canvas.toDataURL('image/png'));
    };
    img.src = originalUrl;
  }, [originalUrl, regions]);

  // Run OCR when new initialImage is handed over
  useEffect(() => {
    if (!initialImage) return;
    setTitle(initialImage.title || 'Bản dịch hình ảnh');
    setOriginalUrl(initialImage.dataUrl);
    setSummary(initialImage.summary ?? null);
    if (initialImage.regions && initialImage.regions.length > 0) {
      setRegions(initialImage.regions);
      setBackupRegions(initialImage.regions);
    } else {
      void runOcr(initialImage.dataUrl, initialImage.title || 'Bản dịch hình ảnh', 'image');
    }
    onClearInitialImage();
  }, [initialImage]);

  const persistToHistory = useCallback(
    (imgUrl: string, nextTitle: string, nextRegions: OcrTextRegion[], kind: 'screen' | 'image' = 'image') => {
      if (!imgUrl) return;
      const entry: HistoryEntry = {
        id: `scr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        kind,
        title: nextTitle,
        sourceLang,
        targetLang,
        domain,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        previewText: nextRegions.map((r) => r.translated || r.original).join(' ').slice(0, 180),
        originalImageDataUrl: imgUrl,
        regions: nextRegions,
        summary,
      };
      void saveHistoryEntry(entry);
    },
    [sourceLang, targetLang, domain, summary],
  );

  const runOcr = useCallback(
    async (hiResDataUrl: string, label: string, kind: 'screen' | 'image' = 'screen', aiDataUrl?: string) => {
      ocrAbortRef.current?.abort();
      const ctrl = new AbortController();
      ocrAbortRef.current = ctrl;
      setLoading(true);
      try {
        const res = await ocrAndTranslateImage({
          imageBase64: aiDataUrl || hiResDataUrl,
          sourceLang,
          targetLang,
          domain,
          speed,
          signal: ctrl.signal,
        });
        if (ctrl.signal.aborted) return;
        setOriginalUrl(hiResDataUrl);
        setTitle(res.title || label);
        setRegions(res.regions);
        setBackupRegions(res.regions);
        setLatencyInfo({ ms: res.latencyMs, cache: res.fromCache });
        persistToHistory(hiResDataUrl, res.title || label, res.regions, kind);
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          onNotify(err instanceof Error ? err.message : 'Không thể dịch khung hình này.');
        }
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    },
    [sourceLang, targetLang, domain, speed, onNotify, persistToHistory],
  );

  const stopLiveShare = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setIsSharing(false);
    setIsPaused(false);
    prevThumbRef.current = null;
  }, []);

  useEffect(() => () => stopLiveShare(), [stopLiveShare]);

  // Dual-stream Scroll-Sync capture loop
  useEffect(() => {
    if (!isSharing || isPaused) return;
    const timer = window.setInterval(() => {
      const video = videoRef.current;
      if (!video || video.readyState < 2 || !video.videoWidth) return;

      // Low-res diff probe (128x72) to detect scroll or slide change without flicker
      const probe = document.createElement('canvas');
      probe.width = 128;
      probe.height = 72;
      const pctx = probe.getContext('2d', { willReadFrequently: true });
      if (!pctx) return;
      pctx.drawImage(video, 0, 0, 128, 72);
      const currPixels = pctx.getImageData(0, 0, 128, 72).data;
      const diff = computeFrameDiffRatio(prevThumbRef.current, currPixels);

      if (diff > 0.045) {
        prevThumbRef.current = new Uint8ClampedArray(currPixels);

        // Stream 1: Sharp display image up to 2200px
        const hiScale = Math.min(1, 2200 / Math.max(video.videoWidth, video.videoHeight));
        const hiCanvas = document.createElement('canvas');
        hiCanvas.width = Math.round(video.videoWidth * hiScale);
        hiCanvas.height = Math.round(video.videoHeight * hiScale);
        hiCanvas.getContext('2d')?.drawImage(video, 0, 0, hiCanvas.width, hiCanvas.height);
        const hiUrl = hiCanvas.toDataURL('image/jpeg', 0.92);

        // Stream 2: Compressed AI analysis image for ultra-fast OCR
        const aiScale = Math.min(1, 1200 / Math.max(video.videoWidth, video.videoHeight));
        const aiCanvas = document.createElement('canvas');
        aiCanvas.width = Math.round(video.videoWidth * aiScale);
        aiCanvas.height = Math.round(video.videoHeight * aiScale);
        aiCanvas.getContext('2d')?.drawImage(video, 0, 0, aiCanvas.width, aiCanvas.height);
        const aiUrl = aiCanvas.toDataURL('image/jpeg', 0.72);

        void runOcr(hiUrl, `Màn hình ${new Date().toLocaleTimeString('vi-VN')}`, 'screen', aiUrl);
      }
    }, 950);

    return () => window.clearInterval(timer);
  }, [isSharing, isPaused, runOcr]);

  const startLiveShare = async () => {
    setShareBlocked(false);
    if (!navigator.mediaDevices?.getDisplayMedia) {
      setShareBlocked(true);
      onNotify('Trình duyệt hoặc khung iframe hiện tại chặn chia sẻ màn hình. Hãy mở tab mới để chia sẻ trực tiếp.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { width: { ideal: 2200 }, frameRate: { ideal: 15, max: 30 } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      stream.getVideoTracks()[0].addEventListener('ended', () => stopLiveShare());
      prevThumbRef.current = null;
      setIsPaused(false);
      setIsSharing(true);
      onNotify('Đang bám màn hình trực tiếp — tự động dịch khi cuộn hoặc chuyển slide.');
    } catch {
      setShareBlocked(true);
      onNotify('Không thể bắt đầu chia sẻ màn hình. Bạn có thể mở tab mới để cấp quyền trực tiếp.');
    }
  };

  const handleImageFile = (file: File) => {
    if (file.size > 12 * 1024 * 1024) {
      onNotify('Ảnh vượt quá 12MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result);
      void runOcr(url, file.name.replace(/\.[^.]+$/, ''), 'image');
    };
    reader.readAsDataURL(file);
  };

  const updateRegion = (id: string, field: 'original' | 'translated', val: string) => {
    setRegions((prev) => prev.map((r) => (r.id === id ? { ...r, [field]: val } : r)));
  };

  const moveRegion = (idx: number, dir: -1 | 1) => {
    setRegions((prev) => {
      const target = idx + dir;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      [copy[idx], copy[target]] = [copy[target], copy[idx]];
      return copy;
    });
  };

  const allTranslatedText = regions.map((r) => r.translated).filter(Boolean).join('\n');
  const allOriginalText = regions.map((r) => r.original).filter(Boolean).join('\n');

  return (
    <div className="space-y-4">
      <video ref={videoRef} className="hidden" muted playsInline />

      {/* Control bar */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {cameFromHistory && onBackFromHistory && (
            <button
              type="button"
              onClick={onBackFromHistory}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              ← Lịch sử
            </button>
          )}
          {!isSharing ? (
            <button
              type="button"
              onClick={startLiveShare}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-4 py-2 text-xs font-medium text-white hover:bg-[#1E40AF] cursor-pointer"
            >
              <Monitor className="h-3.5 w-3.5" />
              Bắt đầu chia sẻ màn hình
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => {
                  const next = !isPaused;
                  setIsPaused(next);
                  if (next && originalUrl) {
                    persistToHistory(originalUrl, title, regions, 'screen');
                    onNotify('Đã dừng tại khung hình này và lưu vào Lịch sử.');
                  } else {
                    prevThumbRef.current = null;
                    onNotify('Đang tiếp tục bám màn hình trực tiếp.');
                  }
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-medium cursor-pointer ${
                  isPaused ? 'bg-emerald-600 text-white hover:bg-emerald-700' : 'bg-amber-600 text-white hover:bg-amber-700'
                }`}
              >
                {isPaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
                {isPaused ? 'Tiếp tục bám màn hình' : 'Dừng lại tại đây'}
              </button>
              <button
                type="button"
                onClick={stopLiveShare}
                className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Ngừng chia sẻ
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <Upload className="h-3.5 w-3.5" /> Tải ảnh
          </button>
          <button
            type="button"
            onClick={() => camInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <Camera className="h-3.5 w-3.5" /> Camera
          </button>
          <input ref={fileInputRef} type="file" className="hidden" accept="image/png,image/jpeg,image/webp" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) handleImageFile(f); }} />
          <input ref={camInputRef} type="file" className="hidden" accept="image/*" capture="environment" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) handleImageFile(f); }} />
        </div>

        <div className="flex items-center gap-3 text-xs text-slate-500">
          {loading && (
            <span className="inline-flex items-center gap-1.5 text-[#1D4ED8] font-medium">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Đang OCR & xóa nền...
            </span>
          )}
          {latencyInfo && !loading && (
            <span className="font-mono tabular-nums">
              {latencyInfo.cache ? 'Cache tức thì · ' : ''}
              {latencyInfo.ms}ms
            </span>
          )}
          {(shareBlocked || inIframe) && (
            <a
              href={window.location.href}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[#1D4ED8] font-medium hover:underline whitespace-nowrap"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Mở tab mới để chia sẻ trực tiếp
            </a>
          )}
        </div>
      </div>

      {/* Main visual stage */}
      {!originalUrl ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center">
          <Monitor className="h-10 w-10 text-slate-300 mx-auto mb-3" />
          <h3 className="font-display text-base font-semibold text-slate-900">Sẵn sàng dịch màn hình & hình ảnh sắc nét</h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto mt-1.5 leading-relaxed">
            Bắt đầu chia sẻ màn hình để tự động dịch đồng bộ khi bạn cuộn trang hoặc chuyển slide. Bạn cũng có thể tải ảnh, chụp Camera hoặc nhấn <strong>Ctrl+V</strong> để dán ảnh nhanh.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Editable title */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="font-display text-base font-semibold text-slate-900 bg-transparent border-b border-transparent focus:border-[#1D4ED8] outline-none flex-1 min-w-[200px]"
            />
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onOpenVocab(allOriginalText || allTranslatedText)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <BookOpen className="h-3.5 w-3.5" /> Học từ vựng
              </button>
              <button
                type="button"
                onClick={() => setZoomOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <Maximize2 className="h-3.5 w-3.5" /> Phóng to 400%
              </button>
            </div>
          </div>

          {/* Side-by-side or target-only sharp canvas view */}
          <div className={`grid gap-4 ${viewMode === 'bilingual' ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1'}`}>
            {viewMode === 'bilingual' && (
              <figure className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <figcaption className="px-4 py-2 border-b border-slate-100 text-xs font-medium text-slate-600">
                  Bản gốc ({sourceLang.toUpperCase()})
                </figcaption>
                <div className="p-2 bg-slate-50 flex items-center justify-center min-h-[240px]">
                  <img src={originalUrl} alt="Ảnh gốc" className="max-h-[520px] w-auto object-contain rounded" referrerPolicy="no-referrer" />
                </div>
              </figure>
            )}

            <figure className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <figcaption className="px-4 py-2 border-b border-slate-100 flex items-center justify-between text-xs font-medium text-[#1D4ED8]">
                <span>Bản dịch sạch không viền khung ({targetLang.toUpperCase()})</span>
                <button
                  type="button"
                  onClick={() => speakText(allTranslatedText, { langCode: targetLang })}
                  className="inline-flex items-center gap-1 text-slate-600 hover:text-[#1D4ED8] cursor-pointer"
                >
                  <Volume2 className="h-3.5 w-3.5" /> Đọc to
                </button>
              </figcaption>
              <div className="p-2 bg-slate-50 flex items-center justify-center min-h-[240px]">
                <img
                  src={translatedUrl || originalUrl}
                  alt="Ảnh đã dịch sạch"
                  onClick={() => setZoomOpen(true)}
                  className="max-h-[520px] w-auto object-contain rounded cursor-zoom-in"
                  referrerPolicy="no-referrer"
                />
              </div>
            </figure>
          </div>

          {/* Numbered 2-column Read & Edit panel */}
          <section className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h3 className="text-sm font-semibold text-slate-900">
                Đối chiếu & chỉnh sửa trực tiếp ({regions.length} vùng chữ)
              </h3>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setRegions((prev) => [
                      ...prev,
                      {
                        id: `rg_${Date.now()}`,
                        original: '',
                        translated: '',
                        box: [80, 80, 140, 420],
                        bgColor: '#FFFFFF',
                        textColor: '#111827',
                      },
                    ])
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" /> Thêm dòng
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRegions(backupRegions);
                    onNotify('Đã khôi phục bản OCR gốc.');
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Khôi phục gốc
                </button>
              </div>
            </div>

            {regions.length === 0 ? (
              <p className="text-xs text-slate-500">Không phát hiện vùng văn bản nào trong ảnh.</p>
            ) : (
              <div className="space-y-2 max-h-[380px] overflow-y-auto mq-scroll pr-1">
                {regions.map((rg, idx) => (
                  <div key={rg.id} className={`grid gap-2 pb-2 border-b border-slate-100 ${viewMode === 'bilingual' ? 'grid-cols-1 md:grid-cols-12' : 'grid-cols-1 md:grid-cols-12'}`}>
                    <div className="md:col-span-1 flex items-center gap-1 text-[11px] font-mono tabular-nums text-slate-400">
                      <span>[{idx + 1}]</span>
                      <div className="flex flex-col">
                        <button type="button" onClick={() => moveRegion(idx, -1)} className="hover:text-slate-800 cursor-pointer" aria-label="Lên"><ArrowUp className="h-3 w-3" /></button>
                        <button type="button" onClick={() => moveRegion(idx, 1)} className="hover:text-slate-800 cursor-pointer" aria-label="Xuống"><ArrowDown className="h-3 w-3" /></button>
                      </div>
                    </div>
                    {viewMode === 'bilingual' && (
                      <div className="md:col-span-5">
                        <input
                          value={rg.original}
                          onChange={(e) => updateRegion(rg.id, 'original', e.target.value)}
                          placeholder="Văn bản gốc..."
                          className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs text-slate-800 focus:bg-white focus:border-[#1D4ED8] outline-none"
                        />
                      </div>
                    )}
                    <div className={viewMode === 'bilingual' ? 'md:col-span-5' : 'md:col-span-10'}>
                      <input
                        value={rg.translated}
                        onChange={(e) => updateRegion(rg.id, 'translated', e.target.value)}
                        placeholder="Bản dịch..."
                        className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-[#1D4ED8] outline-none"
                      />
                    </div>
                    <div className="md:col-span-1 flex items-center justify-end gap-1">
                      <button type="button" onClick={() => onOpenVocab(rg.original || rg.translated, rg.original.split(/\s+/)[0])} className="p-1.5 text-slate-400 hover:text-[#1D4ED8] cursor-pointer" title="Học từ">
                        <BookOpen className="h-3.5 w-3.5" />
                      </button>
                      <button type="button" onClick={() => setRegions((prev) => prev.filter((r) => r.id !== rg.id))} className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer" title="Xóa dòng">
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <SummaryPanel
            sourceText={allOriginalText || allTranslatedText}
            targetLang={targetLang}
            domain={domain}
            summary={summary}
            onChangeSummary={setSummary}
            onNotify={onNotify}
          />

          <QuickActionStrip
            onOtherScreen={() => void startLiveShare()}
            onOtherText={onOpenQuickText}
            onZoom={() => setZoomOpen(true)}
            onBack={cameFromHistory ? onBackFromHistory : undefined}
            backLabel="Quay lại Lịch sử"
            copyText={
              viewMode === 'bilingual'
                ? regions.map((r, i) => `[${i + 1}] ${r.original}\n    → ${r.translated}`).join('\n\n')
                : allTranslatedText
            }
            exportPayload={{
              title,
              viewMode,
              sourceLang,
              targetLang,
              regions,
              originalImageDataUrl: originalUrl,
            }}
            onNotify={onNotify}
          />
        </div>
      )}

      <ZoomModal
        open={zoomOpen}
        title={title}
        originalSrc={originalUrl}
        translatedSrc={translatedUrl}
        onClose={() => setZoomOpen(false)}
      />
    </div>
  );
};
