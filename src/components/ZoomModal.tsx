import React, { useState } from 'react';
import { Minus, Plus, RotateCcw, X } from 'lucide-react';

export const ZoomModal: React.FC<{
  open: boolean;
  title: string;
  originalSrc?: string;
  translatedSrc?: string;
  onClose: () => void;
}> = ({ open, title, originalSrc, translatedSrc, onClose }) => {
  const [zoom, setZoom] = useState(100);
  const [showOriginal, setShowOriginal] = useState(false);

  if (!open) return null;
  const activeSrc = showOriginal ? originalSrc || translatedSrc : translatedSrc || originalSrc;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-slate-950/90 backdrop-blur-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-slate-900 border-b border-slate-800 text-white">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-3 py-1.5 text-xs hover:bg-slate-800 cursor-pointer"
          >
            ← Quay lại
          </button>
          <span className="text-xs font-medium truncate">{title}</span>
        </div>

        <div className="flex items-center gap-2">
          {originalSrc && translatedSrc && (
            <div className="flex rounded-lg bg-slate-800 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setShowOriginal(false)}
                className={`px-2.5 py-1 rounded-md cursor-pointer ${!showOriginal ? 'bg-[#1D4ED8] text-white' : 'text-slate-300'}`}
              >
                Bản dịch
              </button>
              <button
                type="button"
                onClick={() => setShowOriginal(true)}
                className={`px-2.5 py-1 rounded-md cursor-pointer ${showOriginal ? 'bg-[#1D4ED8] text-white' : 'text-slate-300'}`}
              >
                Bản gốc
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(50, z - 25))}
            className="p-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 cursor-pointer"
            aria-label="Thu nhỏ"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <span className="font-mono text-xs tabular-nums w-12 text-center">{zoom}%</span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(400, z + 25))}
            className="p-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 cursor-pointer"
            aria-label="Phóng to"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setZoom(100)}
            className="p-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 cursor-pointer"
            aria-label="Đặt lại 100%"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 cursor-pointer"
            aria-label="Đóng"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-auto p-6 flex items-start justify-center">
        {activeSrc ? (
          <img
            src={activeSrc}
            alt={title}
            style={{ width: `${zoom}%`, maxWidth: 'none' }}
            className="rounded-lg shadow-2xl bg-white transition-transform duration-150"
            referrerPolicy="no-referrer"
          />
        ) : (
          <p className="text-slate-400 text-sm">Không có ảnh để phóng to.</p>
        )}
      </div>
    </div>
  );
};
