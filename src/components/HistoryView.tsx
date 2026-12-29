import React, { useEffect, useState, useCallback } from 'react';
import { FileText, Languages, Monitor, Search, Trash2, Type } from 'lucide-react';
import type { HistoryEntry, HistoryItemKind } from '../../shared/types';
import { clearAllHistory, deleteHistoryEntry, listHistoryEntries } from '../lib/storage';

const KIND_LABELS: Record<HistoryItemKind, string> = {
  screen: 'Màn hình',
  image: 'Ảnh',
  document: 'Tài liệu',
  text: 'Văn bản',
  cabin: 'Cabin',
};

export const HistoryView: React.FC<{
  onReopen: (entry: HistoryEntry) => void;
  onNotify: (msg: string) => void;
}> = ({ onReopen, onNotify }) => {
  const [items, setItems] = useState<HistoryEntry[]>([]);
  const [filter, setFilter] = useState<HistoryItemKind | 'all'>('all');
  const [query, setQuery] = useState('');

  const refresh = useCallback(async () => {
    const list = await listHistoryEntries(filter, query);
    setItems(list);
  }, [filter, query]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const tabs: Array<{ id: HistoryItemKind | 'all'; label: string }> = [
    { id: 'all', label: 'Tất cả' },
    { id: 'screen', label: 'Màn hình' },
    { id: 'image', label: 'Ảnh' },
    { id: 'document', label: 'Tài liệu' },
    { id: 'text', label: 'Văn bản' },
    { id: 'cabin', label: 'Cabin' },
  ];

  const getIcon = (kind: HistoryItemKind) => {
    if (kind === 'screen' || kind === 'image') return Monitor;
    if (kind === 'document') return FileText;
    if (kind === 'cabin') return Languages;
    return Type;
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setFilter(t.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                filter === t.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <div className="relative flex-1 md:w-64">
            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Tìm tiêu đề, nội dung, chuyên ngành..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-3 py-1.5 text-xs text-slate-900 focus:bg-white focus:border-[#1D4ED8] outline-none"
            />
          </div>
          {items.length > 0 && (
            <button
              type="button"
              onClick={async () => {
                await clearAllHistory();
                await refresh();
                onNotify('Đã xóa toàn bộ lịch sử lưu cục bộ.');
              }}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 hover:text-red-600 whitespace-nowrap cursor-pointer"
            >
              Xóa tất cả
            </button>
          )}
        </div>
      </div>

      {items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center text-sm text-slate-500">
          Chưa có bản dịch nào phù hợp trong Lịch sử. Mọi bản dịch màn hình, tài liệu, văn bản và Cabin đều được lưu tự động và nén thumbnail thông minh.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {items.map((item) => {
            const Icon = getIcon(item.kind);
            return (
              <article
                key={item.id}
                className="rounded-xl border border-slate-200 bg-white p-4 flex gap-3.5 hover:border-slate-300 transition-colors"
              >
                {item.thumbnailDataUrl ? (
                  <img
                    src={item.thumbnailDataUrl}
                    alt={item.title}
                    className="h-16 w-20 rounded-lg object-cover bg-slate-100 shrink-0"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="h-16 w-16 rounded-lg bg-slate-50 border border-slate-100 flex items-center justify-center shrink-0">
                    <Icon className="h-6 w-6 text-slate-400" />
                  </div>
                )}

                <div className="flex-1 min-w-0 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                      <span>{KIND_LABELS[item.kind]}</span>
                      <span aria-hidden="true">·</span>
                      <span>{item.domain}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {new Date(item.updatedAt).toLocaleDateString('vi-VN')}
                      </span>
                    </div>
                    <h3 className="text-sm font-semibold text-slate-900 truncate mt-0.5">{item.title}</h3>
                    <p className="text-xs text-slate-500 line-clamp-1 mt-0.5">{item.previewText || '—'}</p>
                  </div>

                  <div className="flex items-center justify-between pt-2 mt-1">
                    <button
                      type="button"
                      onClick={() => onReopen(item)}
                      className="text-xs font-medium text-[#1D4ED8] hover:underline cursor-pointer"
                    >
                      Mở lại →
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await deleteHistoryEntry(item.id);
                        await refresh();
                      }}
                      className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                      aria-label="Xóa mục"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
