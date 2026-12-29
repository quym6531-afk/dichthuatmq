import React, { useRef, useState } from 'react';
import { Camera, FileSpreadsheet, Globe, Image as ImageIcon, Loader2, Type, Upload, X } from 'lucide-react';
import type { ParsedDocument } from '../../shared/types';
import { fetchAndParseUrl, uploadAndParseFile } from '../lib/api';

export const UnifiedAddModal: React.FC<{
  open: boolean;
  onClose: () => void;
  onSelectText: (text: string) => void;
  onSelectImage: (dataUrl: string, title: string) => void;
  onSelectDocument: (doc: ParsedDocument) => void;
  onNotify: (msg: string) => void;
}> = ({ open, onClose, onSelectText, onSelectImage, onSelectDocument, onNotify }) => {
  const [urlInput, setUrlInput] = useState('');
  const [textDraft, setTextDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const camRef = useRef<HTMLInputElement>(null);

  if (!open) return null;

  const handleFile = async (file: File) => {
    if (file.size > 12 * 1024 * 1024) {
      onNotify('Tệp vượt quá 12MB. Vui lòng chọn tệp nhỏ hơn.');
      return;
    }
    setBusy(true);
    try {
      const res = await uploadAndParseFile(file);
      if (res.imageDataUrl) {
        onSelectImage(res.imageDataUrl, res.title || file.name);
        onClose();
      } else if (res.document) {
        onSelectDocument(res.document);
        onClose();
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể xử lý tệp này.');
    } finally {
      setBusy(false);
    }
  };

  const handleUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!urlInput.trim()) return;
    setBusy(true);
    try {
      const { document } = await fetchAndParseUrl(urlInput.trim());
      onSelectDocument(document);
      setUrlInput('');
      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không thể tải trang web này.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 backdrop-blur-sm p-3 md:p-6">
      <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200">
          <h2 className="font-display text-base font-semibold text-slate-900">Thêm nội dung cần dịch</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 cursor-pointer"
            aria-label="Đóng"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-5 max-h-[82vh] overflow-y-auto mq-scroll">
          {/* File drop / picker */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              disabled={busy}
              onClick={() => fileRef.current?.click()}
              className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 bg-slate-50 hover:border-[#1D4ED8] hover:bg-blue-50/40 px-4 py-6 text-center transition-colors cursor-pointer disabled:opacity-60"
            >
              {busy ? (
                <Loader2 className="h-6 w-6 animate-spin text-[#1D4ED8]" />
              ) : (
                <Upload className="h-6 w-6 text-[#1D4ED8]" />
              )}
              <span className="text-xs font-semibold text-slate-900">Chọn tệp từ máy (tối đa 12MB)</span>
              <span className="text-[11px] text-slate-500">PNG, JPG, WebP, PDF, DOCX, XLSX, PPTX, TXT, CSV</span>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => camRef.current?.click()}
              className="flex flex-col items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white hover:border-[#1D4ED8] hover:bg-blue-50/40 px-4 py-6 text-center transition-colors cursor-pointer disabled:opacity-60"
            >
              <Camera className="h-6 w-6 text-[#1D4ED8]" />
              <span className="text-xs font-semibold text-slate-900">Chụp ảnh trực tiếp (Camera)</span>
              <span className="text-[11px] text-slate-500">Quét bảng biểu, hóa đơn, tài liệu in</span>
            </button>

            <input
              ref={fileRef}
              type="file"
              className="hidden"
              accept=".png,.jpg,.jpeg,.webp,.pdf,.docx,.xlsx,.pptx,.txt,.csv"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void handleFile(file);
              }}
            />
            <input
              ref={camRef}
              type="file"
              className="hidden"
              accept="image/*"
              capture="environment"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void handleFile(file);
              }}
            />
          </div>

          {/* URL input */}
          <form onSubmit={handleUrl} className="space-y-1.5">
            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
              <Globe className="h-3.5 w-3.5 text-slate-400" /> Nhập URL trang web (kiểm tra an toàn trước khi tải)
            </label>
            <div className="flex gap-2">
              <input
                type="url"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="https://example.com/article"
                className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:bg-white focus:border-[#1D4ED8] outline-none"
              />
              <button
                type="submit"
                disabled={busy || !urlInput.trim()}
                className="rounded-lg bg-[#1D4ED8] px-4 py-2 text-xs font-medium text-white hover:bg-[#1E40AF] disabled:opacity-50 whitespace-nowrap cursor-pointer"
              >
                Tải & dịch
              </button>
            </div>
          </form>

          {/* Direct text */}
          <div className="space-y-1.5">
            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
              <Type className="h-3.5 w-3.5 text-slate-400" /> Hoặc dán văn bản nhanh
            </label>
            <textarea
              value={textDraft}
              onChange={(e) => setTextDraft(e.target.value)}
              rows={3}
              placeholder="Dán nội dung hoặc nhấn Ctrl+V để dán ảnh chụp màn hình..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-900 focus:bg-white focus:border-[#1D4ED8] outline-none"
            />
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3 text-[11px] text-slate-500">
                <span className="inline-flex items-center gap-1"><ImageIcon className="h-3 w-3" /> Hỗ trợ Ctrl+V dán ảnh</span>
                <span className="inline-flex items-center gap-1"><FileSpreadsheet className="h-3 w-3" /> An toàn macro XML</span>
              </div>
              <button
                type="button"
                disabled={!textDraft.trim()}
                onClick={() => {
                  onSelectText(textDraft.trim());
                  setTextDraft('');
                  onClose();
                }}
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
              >
                Mở trong Dịch nhanh
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
