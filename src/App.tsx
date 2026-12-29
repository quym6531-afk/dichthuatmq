import React, { useEffect, useState, useCallback } from 'react';
import {
  ArrowLeftRight,
  Clock,
  FileText,
  Languages,
  Mic,
  MicOff,
  Monitor,
  PictureInPicture2,
  Plus,
  Type,
  Zap,
} from 'lucide-react';
import {
  SPECIALTY_DOMAINS,
  SUPPORTED_LANGUAGES,
  type AppTab,
  type CabinUtterance,
  type HistoryEntry,
  type OcrTextRegion,
  type ParsedDocument,
  type SpecialtyDomain,
  type SummaryResult,
  type TranslationPairItem,
  type TranslationSpeed,
  type ViewMode,
} from '../shared/types';
import { FloatingBubble } from './components/ActionControls';
import { CabinView } from './components/CabinView';
import { DocumentViewer } from './components/DocumentViewer';
import { HistoryView } from './components/HistoryView';
import { OfflineIndicator, PWAInstallButton } from './components/PWAControls';
import { QuickTranslateView } from './components/QuickTranslateView';
import { ScreenTranslatorView } from './components/ScreenTranslatorView';
import { VocabLabModal } from './components/SummaryAndVocab';
import { UnifiedAddModal } from './components/UnifiedAddModal';
import { useVoiceControl } from './hooks/useVoiceControl';

export default function App() {
  const [tab, setTab] = useState<AppTab>('quick');
  const [sourceLang, setSourceLang] = useState('auto');
  const [targetLang, setTargetLang] = useState('vi');
  const [domain, setDomain] = useState<SpecialtyDomain>('Thông dụng');
  const [speed, setSpeed] = useState<TranslationSpeed>('fast');
  const [viewMode, setViewMode] = useState<ViewMode>('bilingual');

  const [addOpen, setAddOpen] = useState(false);
  const [vocabState, setVocabState] = useState<{ open: boolean; text: string; word?: string }>({
    open: false,
    text: '',
  });
  const [toast, setToast] = useState<string | null>(null);
  const [cabinAutoListenTick, setCabinAutoListenTick] = useState(0);

  // Active workspace payloads
  const [quickInitialText, setQuickInitialText] = useState<string | undefined>();
  const [quickInitialPairs, setQuickInitialPairs] = useState<TranslationPairItem[] | undefined>();
  const [quickInitialSummary, setQuickInitialSummary] = useState<SummaryResult | null | undefined>();
  const [screenInitialImage, setScreenInitialImage] = useState<{
    dataUrl: string;
    title: string;
    regions?: OcrTextRegion[];
    summary?: SummaryResult | null;
  } | null>(null);
  const [activeDocument, setActiveDocument] = useState<ParsedDocument | null>(null);
  const [cabinInitial, setCabinInitial] = useState<{ utterances?: CabinUtterance[]; langs?: string[] }>({});
  const [cameFromHistory, setCameFromHistory] = useState(false);

  const notify = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 3800);
    return () => window.clearTimeout(t);
  }, [toast]);

  // Global Ctrl+V clipboard image paste handler
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (!file) continue;
          const reader = new FileReader();
          reader.onload = () => {
            setScreenInitialImage({
              dataUrl: String(reader.result),
              title: `Ảnh dán ${new Date().toLocaleTimeString('vi-VN')}`,
            });
            setCameFromHistory(false);
            setTab('screen');
            notify('Đã nhận ảnh từ Clipboard (Ctrl+V) — đang OCR & xóa nền...');
          };
          reader.readAsDataURL(file);
          break;
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [notify]);

  // Document Picture-in-Picture (Always-on-top mini window on Chrome/Edge Desktop)
  const openDocumentPiP = useCallback(async () => {
    const pipApi = (window as unknown as {
      documentPictureInPicture?: {
        requestWindow: (opts: { width: number; height: number }) => Promise<Window>;
      };
    }).documentPictureInPicture;

    if (!pipApi) {
      notify('Trình duyệt này chưa hỗ trợ Document PiP luôn nổi. Hãy dùng bong bóng nổi kéo thả trên màn hình hoặc mở trên Chrome/Edge máy tính.');
      return;
    }

    try {
      const pipWin = await pipApi.requestWindow({ width: 380, height: 320 });
      const doc = pipWin.document;
      doc.body.style.margin = '0';
      doc.body.style.fontFamily = '"Be Vietnam Pro", system-ui, sans-serif';
      doc.body.style.background = '#F8FAFC';
      doc.body.style.color = '#0F172A';
      doc.body.style.padding = '14px';

      const container = doc.createElement('div');
      container.style.display = 'flex';
      container.style.flexDirection = 'column';
      container.style.gap = '10px';
      container.style.height = '100%';

      const header = doc.createElement('div');
      header.style.display = 'flex';
      header.style.justifyContent = 'space-between';
      header.style.alignItems = 'center';
      const titleEl = doc.createElement('strong');
      titleEl.style.fontSize = '13px';
      titleEl.style.color = '#1D4ED8';
      titleEl.textContent = 'Dịch Thuật MQ · Ghim nổi';
      const metaEl = doc.createElement('span');
      metaEl.style.fontSize = '11px';
      metaEl.style.color = '#64748B';
      metaEl.textContent = `${targetLang.toUpperCase()} · ${domain}`;
      header.appendChild(titleEl);
      header.appendChild(metaEl);

      const input = doc.createElement('textarea');
      input.placeholder = 'Nhập văn bản để dịch nhanh ngay trên cửa sổ nổi...';
      input.rows = 4;
      input.style.width = '100%';
      input.style.boxSizing = 'border-box';
      input.style.padding = '8px';
      input.style.borderRadius = '8px';
      input.style.border = '1px solid #CBD5E1';
      input.style.fontSize = '13px';

      const btn = doc.createElement('button');
      btn.textContent = 'Dịch ngay';
      btn.style.background = '#1D4ED8';
      btn.style.color = '#FFF';
      btn.style.border = 'none';
      btn.style.borderRadius = '8px';
      btn.style.padding = '8px 12px';
      btn.style.fontSize = '12px';
      btn.style.fontWeight = '600';
      btn.style.cursor = 'pointer';

      const output = doc.createElement('div');
      output.style.fontSize = '13px';
      output.style.lineHeight = '1.5';
      output.style.padding = '8px';
      output.style.background = '#FFFFFF';
      output.style.border = '1px solid #E2E8F0';
      output.style.borderRadius = '8px';
      output.style.minHeight = '70px';
      output.textContent = 'Kết quả dịch sẽ hiển thị tại đây...';

      btn.onclick = async () => {
        if (!input.value.trim()) return;
        output.textContent = 'Đang dịch...';
        try {
          const resp = await fetch('/api/translate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              text: input.value.trim(),
              sourceLang,
              targetLang,
              domain,
              speed,
            }),
          });
          const data = await resp.json();
          output.textContent = data.translation || data.error || 'Không có kết quả.';
        } catch {
          output.textContent = 'Lỗi kết nối máy chủ.';
        }
      };

      container.appendChild(header);
      container.appendChild(input);
      container.appendChild(btn);
      container.appendChild(output);
      doc.body.appendChild(container);
      notify('Đã ghim cửa sổ Dịch Thuật MQ nổi trên màn hình.');
    } catch {
      notify('Không thể mở cửa sổ PiP.');
    }
  }, [domain, notify, sourceLang, speed, targetLang]);

  const voice = useVoiceControl({
    onNavigate: (nextTab) => {
      setCameFromHistory(false);
      setTab(nextTab);
    },
    onSetTargetLang: setTargetLang,
    onSetDomain: setDomain,
    onSetViewMode: setViewMode,
    onOpenAdd: () => setAddOpen(true),
    onOpenVocab: (word) => setVocabState({ open: true, text: word || '', word }),
    onStartCabinListen: () => setCabinAutoListenTick((n) => n + 1),
    onCloseModals: () => {
      setAddOpen(false);
      setVocabState((v) => ({ ...v, open: false }));
      if (cameFromHistory) {
        setCameFromHistory(false);
        setTab('history');
      }
    },
    onNotify: notify,
  });

  const handleReopenHistory = (entry: HistoryEntry) => {
    setSourceLang(entry.sourceLang);
    setTargetLang(entry.targetLang);
    setDomain(entry.domain);
    setCameFromHistory(true);

    if (entry.kind === 'screen' || entry.kind === 'image') {
      if (entry.originalImageDataUrl) {
        setScreenInitialImage({
          dataUrl: entry.originalImageDataUrl,
          title: entry.title,
          regions: entry.regions,
          summary: entry.summary,
        });
      }
      setTab('screen');
    } else if (entry.kind === 'document' && entry.document) {
      setActiveDocument(entry.document);
      setTab('document');
    } else if (entry.kind === 'cabin') {
      setCabinInitial({ utterances: entry.cabinUtterances, langs: entry.cabinLanguages });
      setTab('cabin');
    } else {
      setQuickInitialPairs(entry.pairs);
      setQuickInitialSummary(entry.summary);
      setTab('quick');
    }
  };

  const navItems: Array<{ id: AppTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'quick', label: 'Dịch nhanh', icon: Type },
    { id: 'screen', label: 'Màn hình', icon: Monitor },
    { id: 'document', label: 'Tài liệu', icon: FileText },
    { id: 'cabin', label: 'Cabin', icon: Languages },
    { id: 'history', label: 'Lịch sử', icon: Clock },
  ];

  const swapLangs = () => {
    if (sourceLang === 'auto') {
      setSourceLang(targetLang);
      setTargetLang(targetLang === 'vi' ? 'en' : 'vi');
    } else {
      setSourceLang(targetLang);
      setTargetLang(sourceLang);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] text-[#0F172A]">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 h-14 bg-white/95 backdrop-blur-md border-b border-slate-200 px-4 lg:px-8 flex items-center justify-between gap-8">
        {/* Zone 1: Single-line Brand wordmark */}
        <button
          type="button"
          onClick={() => { setCameFromHistory(false); setTab('quick'); }}
          className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
        >
          Dịch Thuật MQ
        </button>

        {/* Zone 2: 5 clean single-line text nav links */}
        <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
          {navItems.map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => { setCameFromHistory(false); setTab(item.id); }}
                className={`py-1 whitespace-nowrap shrink-0 border-b-2 transition-colors cursor-pointer ${
                  active
                    ? 'border-[#1D4ED8] text-[#1D4ED8]'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Single Primary Action */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={() => setAddOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1E40AF] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            Thêm
          </button>
        </div>
      </header>

      {/* Main Content Container */}
      <main className="flex-1 w-full max-w-[1320px] mx-auto px-4 lg:px-8 pt-5 pb-24 md:pb-10 space-y-5">
        {/* Workspace Toolbar (outside top header to respect Top Bar Contract) */}
        <section className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={sourceLang}
              onChange={(e) => setSourceLang(e.target.value)}
              aria-label="Ngôn ngữ nguồn"
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800"
            >
              <option value="auto">Tự nhận diện</option>
              {SUPPORTED_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={swapLangs}
              className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:text-[#1D4ED8] hover:border-slate-300 cursor-pointer"
              aria-label="Đảo chiều ngôn ngữ"
            >
              <ArrowLeftRight className="h-3.5 w-3.5" />
            </button>

            <select
              value={targetLang}
              onChange={(e) => setTargetLang(e.target.value)}
              aria-label="Ngôn ngữ đích"
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-[#1D4ED8]"
            >
              {SUPPORTED_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
            </select>

            <select
              value={domain}
              onChange={(e) => setDomain(e.target.value as SpecialtyDomain)}
              aria-label="Chuyên ngành dịch"
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700"
            >
              {SPECIALTY_DOMAINS.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Bilingual vs Target-only toggle */}
            <div className="flex items-center p-0.5 rounded-lg bg-slate-200/70 text-xs">
              <button
                type="button"
                onClick={() => setViewMode('bilingual')}
                className={`px-2.5 py-1 rounded-md font-medium whitespace-nowrap cursor-pointer transition-colors ${
                  viewMode === 'bilingual' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                Song ngữ
              </button>
              <button
                type="button"
                onClick={() => setViewMode('target')}
                className={`px-2.5 py-1 rounded-md font-medium whitespace-nowrap cursor-pointer transition-colors ${
                  viewMode === 'target' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                Chỉ bản dịch
              </button>
            </div>

            {/* Speed mode switch */}
            <button
              type="button"
              onClick={() => setSpeed((s) => (s === 'fast' ? 'accurate' : 'fast'))}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
              title="Chuyển chế độ tốc độ"
            >
              <Zap className={`h-3.5 w-3.5 ${speed === 'fast' ? 'text-[#1D4ED8]' : 'text-amber-600'}`} />
              {speed === 'fast' ? 'Siêu nhanh' : 'Chính xác cao'}
            </button>

            {/* Hands-free Voice Control button */}
            <button
              type="button"
              onClick={voice.toggle}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                voice.active
                  ? 'border-red-200 bg-red-600 text-white'
                  : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50'
              }`}
            >
              {voice.active ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5 text-[#1D4ED8]" />}
              {voice.active ? 'Đang nghe lệnh' : 'Điều khiển giọng nói'}
            </button>

            <button
              type="button"
              onClick={openDocumentPiP}
              className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
              title="Ghim cửa sổ nổi Picture-in-Picture trên máy tính"
            >
              <PictureInPicture2 className="h-3.5 w-3.5" />
              Ghim PiP
            </button>

            <PWAInstallButton />
          </div>
        </section>

        {/* Active voice control guide bar */}
        {voice.active && (
          <div className="rounded-xl border border-blue-200 bg-blue-50/70 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-800">
            <span>
              <strong>Gợi ý lệnh:</strong> “Mở Cabin” · “Dịch màn hình” · “Sang tiếng Anh” · “Y tế” · “Chỉ bản dịch” · “Học từ…” · “Dừng đọc”
            </span>
            {voice.lastHeard && (
              <span className="font-mono text-[11px] text-[#1D4ED8]">Vừa nghe: “{voice.lastHeard}”</span>
            )}
          </div>
        )}

        {/* Active workspace view */}
        {tab === 'quick' && (
          <QuickTranslateView
            sourceLang={sourceLang}
            targetLang={targetLang}
            domain={domain}
            speed={speed}
            viewMode={viewMode}
            initialText={quickInitialText}
            initialPairs={quickInitialPairs}
            initialSummary={quickInitialSummary}
            cameFromHistory={cameFromHistory}
            onBackFromHistory={() => { setCameFromHistory(false); setTab('history'); }}
            onClearInitialText={() => {
              setQuickInitialText(undefined);
              setQuickInitialPairs(undefined);
              setQuickInitialSummary(undefined);
            }}
            onOpenScreen={() => setTab('screen')}
            onOpenVocab={(text, word) => setVocabState({ open: true, text, word })}
            onNotify={notify}
          />
        )}

        {tab === 'screen' && (
          <ScreenTranslatorView
            sourceLang={sourceLang}
            targetLang={targetLang}
            domain={domain}
            speed={speed}
            viewMode={viewMode}
            initialImage={screenInitialImage}
            cameFromHistory={cameFromHistory}
            onBackFromHistory={() => { setCameFromHistory(false); setTab('history'); }}
            onClearInitialImage={() => setScreenInitialImage(null)}
            onOpenQuickText={() => setTab('quick')}
            onOpenVocab={(text, word) => setVocabState({ open: true, text, word })}
            onNotify={notify}
          />
        )}

        {tab === 'document' && (
          <DocumentViewer
            doc={activeDocument}
            sourceLang={sourceLang}
            targetLang={targetLang}
            domain={domain}
            speed={speed}
            viewMode={viewMode}
            cameFromHistory={cameFromHistory}
            onBackFromHistory={() => { setCameFromHistory(false); setTab('history'); }}
            onUpdateDoc={setActiveDocument}
            onOpenAdd={() => setAddOpen(true)}
            onOpenScreen={() => setTab('screen')}
            onOpenQuickText={() => setTab('quick')}
            onOpenVocab={(text, word) => setVocabState({ open: true, text, word })}
            onNotify={notify}
          />
        )}

        {tab === 'cabin' && (
          <CabinView
            domain={domain}
            speed={speed}
            viewMode={viewMode}
            initialUtterances={cabinInitial.utterances}
            initialLanguages={cabinInitial.langs}
            cameFromHistory={cameFromHistory}
            onBackFromHistory={() => { setCameFromHistory(false); setTab('history'); }}
            onOpenScreen={() => setTab('screen')}
            onOpenQuickText={() => setTab('quick')}
            onOpenVocab={(text, word) => setVocabState({ open: true, text, word })}
            onNotify={notify}
            externalTriggerListen={cabinAutoListenTick}
          />
        )}

        {tab === 'history' && <HistoryView onReopen={handleReopenHistory} onNotify={notify} />}
      </main>

      {/* Mobile bottom tab bar (compact, under 15% aggregate sticky height with top bar) */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 backdrop-blur-md border-t border-slate-200 grid grid-cols-5 h-14 pb-safe">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => { setCameFromHistory(false); setTab(item.id); }}
              className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium cursor-pointer ${
                active ? 'text-[#1D4ED8]' : 'text-slate-500'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Always-accessible draggable floating bubble */}
      <FloatingBubble
        targetLang={targetLang}
        onChangeTargetLang={setTargetLang}
        onNavigate={(nextTab) => { setCameFromHistory(false); setTab(nextTab); }}
        onOpenAdd={() => setAddOpen(true)}
        onOpenCamera={() => setAddOpen(true)}
        onOpenPiP={openDocumentPiP}
      />

      {/* Unified + Thêm Modal */}
      <UnifiedAddModal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        onSelectText={(text) => {
          setQuickInitialText(text);
          setCameFromHistory(false);
          setTab('quick');
        }}
        onSelectImage={(dataUrl, imgTitle) => {
          setScreenInitialImage({ dataUrl, title: imgTitle });
          setCameFromHistory(false);
          setTab('screen');
        }}
        onSelectDocument={(doc) => {
          setActiveDocument(doc);
          setCameFromHistory(false);
          setTab('document');
        }}
        onNotify={notify}
      />

      {/* Vocabulary & IPA Lab Modal */}
      <VocabLabModal
        open={vocabState.open}
        initialWord={vocabState.word}
        sourceText={vocabState.text}
        sourceLang={sourceLang}
        targetLang={targetLang}
        domain={domain}
        onClose={() => setVocabState((v) => ({ ...v, open: false }))}
        onNotify={notify}
      />

      <OfflineIndicator />

      {/* Clean transient toast notification */}
      {toast && (
        <div className="fixed bottom-20 md:bottom-5 left-1/2 -translate-x-1/2 z-50 max-w-md rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-medium text-white shadow-xl text-center">
          {toast}
        </div>
      )}
    </div>
  );
}
