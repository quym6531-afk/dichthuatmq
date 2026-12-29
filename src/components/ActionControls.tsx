import React, { useState, useRef, useEffect } from 'react';
import {
  Camera,
  ChevronDown,
  Copy,
  Download,
  FileText,
  FolderPlus,
  Languages,
  Maximize2,
  Monitor,
  PictureInPicture2,
  Share2,
  Upload,
  X,
} from 'lucide-react';
import type { ExportFormat, ExportPayload } from '../lib/exporter';
import { exportTranslation } from '../lib/exporter';
import { shareContent } from '../lib/speech';
import { SUPPORTED_LANGUAGES, type AppTab } from '../../shared/types';

export const ExportMenu: React.FC<{
  payload: ExportPayload;
  onNotify: (msg: string) => void;
  compact?: boolean;
}> = ({ payload, onNotify, compact }) => {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    if (open) document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  const formats: Array<{ id: ExportFormat; label: string; desc: string }> = [
    { id: 'png', label: 'PNG', desc: 'Ảnh sắc nét' },
    { id: 'jpg', label: 'JPG', desc: 'Ảnh nhẹ' },
    { id: 'pdf', label: 'PDF', desc: 'Chuẩn dấu Việt' },
    { id: 'docx', label: 'Word (.docx)', desc: 'Bố cục Docs' },
    { id: 'xlsx', label: 'Excel (.xlsx)', desc: 'Bảng & Sheet' },
    { id: 'pptx', label: 'PowerPoint (.pptx)', desc: 'Từng slide' },
    { id: 'txt', label: 'Text (.txt)', desc: 'Văn bản thuần' },
    { id: 'csv', label: 'CSV (.csv)', desc: 'Dữ liệu bảng' },
  ];

  const handleExport = async (fmt: ExportFormat) => {
    setBusy(fmt);
    try {
      await exportTranslation(fmt, payload);
      onNotify(`Đã xuất tệp ${fmt.toUpperCase()} (${payload.viewMode === 'bilingual' ? 'Song ngữ' : '1 ngôn ngữ'}).`);
      setOpen(false);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể xuất tệp.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          compact ? 'px-2.5 py-1.5 text-xs' : 'px-3 py-2 text-xs'
        }`}
      >
        <Download className="h-3.5 w-3.5" />
        <span>Tải về (8 định dạng)</span>
        <ChevronDown className="h-3 w-3 text-slate-400" />
      </button>

      {open && (
        <div className="absolute right-0 mt-1.5 w-60 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg z-40">
          <div className="px-2.5 py-1.5 text-[11px] text-slate-500 border-b border-slate-100 mb-1">
            Chế độ xuất: <strong className="text-slate-800">{payload.viewMode === 'bilingual' ? 'Song ngữ' : 'Chỉ bản dịch'}</strong>
          </div>
          <div className="grid grid-cols-1 gap-0.5">
            {formats.map((f) => (
              <button
                key={f.id}
                type="button"
                disabled={busy !== null}
                onClick={() => handleExport(f.id)}
                className="flex items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
              >
                <span className="font-medium text-slate-800">
                  {busy === f.id ? 'Đang xuất...' : f.label}
                </span>
                <span className="text-[11px] text-slate-400">{f.desc}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export const QuickActionStrip: React.FC<{
  onOtherScreen: () => void;
  onOtherText: () => void;
  onZoom?: () => void;
  onBack?: () => void;
  backLabel?: string;
  exportPayload: ExportPayload;
  copyText: string;
  onNotify: (msg: string) => void;
}> = ({ onOtherScreen, onOtherText, onZoom, onBack, backLabel = 'Quay lại', exportPayload, copyText, onNotify }) => {
  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(copyText);
      onNotify('Đã sao chép bản dịch vào bộ nhớ tạm.');
    } catch {
      onNotify('Không thể truy cập bộ nhớ tạm.');
    }
  };

  const handleShare = async () => {
    const result = await shareContent({ title: exportPayload.title || 'Dịch Thuật MQ', text: copyText });
    onNotify(result === 'shared' ? 'Đã mở bảng chia sẻ hệ thống.' : 'Đã sao chép để dán lên Zalo, Messenger, Telegram, Email...');
  };

  return (
    <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-200/80">
      {onBack && (
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
        >
          ← {backLabel}
        </button>
      )}
      <button
        type="button"
        onClick={onOtherScreen}
        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Monitor className="h-3.5 w-3.5" />
        Dịch màn hình khác
      </button>
      <button
        type="button"
        onClick={onOtherText}
        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
      >
        <FileText className="h-3.5 w-3.5" />
        Văn bản khác
      </button>
      {onZoom && (
        <button
          type="button"
          onClick={onZoom}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Maximize2 className="h-3.5 w-3.5" />
          Phóng to
        </button>
      )}
      <ExportMenu payload={exportPayload} onNotify={onNotify} />
      <button
        type="button"
        onClick={handleCopy}
        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Copy className="h-3.5 w-3.5" />
        Sao chép
      </button>
      <button
        type="button"
        onClick={handleShare}
        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Share2 className="h-3.5 w-3.5" />
        Chia sẻ
      </button>
    </div>
  );
};

export const FloatingBubble: React.FC<{
  targetLang: string;
  onChangeTargetLang: (code: string) => void;
  onNavigate: (tab: AppTab) => void;
  onOpenAdd: () => void;
  onOpenCamera: () => void;
  onOpenPiP: () => void;
}> = ({ targetLang, onChangeTargetLang, onNavigate, onOpenAdd, onOpenCamera, onOpenPiP }) => {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ x: number; y: number }>(() => ({
    x: typeof window !== 'undefined' ? Math.max(16, window.innerWidth - 78) : 280,
    y: typeof window !== 'undefined' ? Math.max(120, window.innerHeight - 156) : 480,
  }));
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number; moved: boolean } | null>(null);

  useEffect(() => {
    const onResize = () => {
      setPos((p) => ({
        x: Math.min(Math.max(12, p.x), Math.max(12, window.innerWidth - 68)),
        y: Math.min(Math.max(70, p.y), Math.max(70, window.innerHeight - 120)),
      }));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const onPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    dragRef.current = { startX: e.clientX, startY: e.clientY, origX: pos.x, origY: pos.y, moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!dragRef.current) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    if (Math.hypot(dx, dy) > 5) dragRef.current.moved = true;
    setPos({
      x: Math.min(Math.max(12, dragRef.current.origX + dx), window.innerWidth - 68),
      y: Math.min(Math.max(70, dragRef.current.origY + dy), window.innerHeight - 110),
    });
  };

  const onPointerUp = () => {
    const moved = dragRef.current?.moved;
    dragRef.current = null;
    if (!moved) setOpen((v) => !v);
  };

  return (
    <div
      style={{ transform: `translate3d(${pos.x}px, ${pos.y}px, 0)` }}
      className="fixed top-0 left-0 z-40"
    >
      {open && (
        <div
          className={`absolute bottom-16 w-64 rounded-2xl border border-slate-200 bg-white/95 backdrop-blur-md p-3.5 shadow-xl ${
            pos.x > (typeof window !== 'undefined' ? window.innerWidth / 2 : 200) ? 'right-0' : 'left-0'
          }`}
        >
          <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-100">
            <span className="text-xs font-semibold text-slate-900">Bảng điều khiển nhanh</span>
            <button type="button" onClick={() => setOpen(false)} className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer" aria-label="Đóng">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <label className="block text-[11px] text-slate-500 mb-1">Ngôn ngữ đích</label>
          <select
            value={targetLang}
            onChange={(e) => onChangeTargetLang(e.target.value)}
            className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-800 mb-2.5"
          >
            {SUPPORTED_LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.label} ({l.short})
              </option>
            ))}
          </select>
          <div className="grid grid-cols-2 gap-1.5">
            <button type="button" onClick={() => { setOpen(false); onOpenCamera(); }} className="flex items-center gap-1.5 rounded-lg bg-slate-50 hover:bg-blue-50 hover:text-[#1D4ED8] px-2.5 py-2 text-xs font-medium text-slate-700 cursor-pointer">
              <Camera className="h-3.5 w-3.5" /> Camera
            </button>
            <button type="button" onClick={() => { setOpen(false); onOpenAdd(); }} className="flex items-center gap-1.5 rounded-lg bg-slate-50 hover:bg-blue-50 hover:text-[#1D4ED8] px-2.5 py-2 text-xs font-medium text-slate-700 cursor-pointer">
              <Upload className="h-3.5 w-3.5" /> Tải tệp
            </button>
            <button type="button" onClick={() => { setOpen(false); onNavigate('screen'); }} className="flex items-center gap-1.5 rounded-lg bg-slate-50 hover:bg-blue-50 hover:text-[#1D4ED8] px-2.5 py-2 text-xs font-medium text-slate-700 cursor-pointer">
              <Monitor className="h-3.5 w-3.5" /> Màn hình
            </button>
            <button type="button" onClick={() => { setOpen(false); onNavigate('cabin'); }} className="flex items-center gap-1.5 rounded-lg bg-slate-50 hover:bg-blue-50 hover:text-[#1D4ED8] px-2.5 py-2 text-xs font-medium text-slate-700 cursor-pointer">
              <Languages className="h-3.5 w-3.5" /> Cabin
            </button>
            <button type="button" onClick={() => { setOpen(false); onOpenAdd(); }} className="flex items-center gap-1.5 rounded-lg bg-slate-50 hover:bg-blue-50 hover:text-[#1D4ED8] px-2.5 py-2 text-xs font-medium text-slate-700 cursor-pointer">
              <FolderPlus className="h-3.5 w-3.5" /> Dán URL
            </button>
            <button type="button" onClick={() => { setOpen(false); onOpenPiP(); }} className="flex items-center gap-1.5 rounded-lg bg-slate-50 hover:bg-blue-50 hover:text-[#1D4ED8] px-2.5 py-2 text-xs font-medium text-slate-700 cursor-pointer">
              <PictureInPicture2 className="h-3.5 w-3.5" /> Ghim PiP
            </button>
          </div>
        </div>
      )}

      <button
        type="button"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        title="Bong bóng dịch nổi (kéo để di chuyển, chạm để mở)"
        className="flex h-12 w-12 items-center justify-center rounded-full bg-[#1D4ED8] text-white shadow-lg shadow-blue-900/25 hover:bg-[#1E40AF] transition-colors select-none touch-none cursor-grab active:cursor-grabbing"
      >
        <span className="font-display text-xs font-bold tracking-tight">{targetLang.toUpperCase()}</span>
      </button>
    </div>
  );
};
