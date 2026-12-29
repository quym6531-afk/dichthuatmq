import { openDB, type IDBPDatabase } from 'idb';
import type { HistoryEntry, HistoryItemKind } from '../../shared/types';

const DB_NAME = 'dich_thuat_mq_db';
const DB_VERSION = 1;
const CACHE_STORE = 'translation_cache';
const HISTORY_STORE = 'history_entries';
const MAX_HISTORY_ITEMS = 50;

interface CachedTranslationRecord {
  key: string;
  value: string;
  normalized: string;
  targetLang: string;
  domain: string;
  updatedAt: number;
}

let dbPromise: Promise<IDBPDatabase> | null = null;

function getDb(): Promise<IDBPDatabase> {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(CACHE_STORE)) {
          db.createObjectStore(CACHE_STORE, { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains(HISTORY_STORE)) {
          const store = db.createObjectStore(HISTORY_STORE, { keyPath: 'id' });
          store.createIndex('by_updated', 'updatedAt');
        }
      },
    });
  }
  return dbPromise;
}

export function normalizeCacheText(text: string): string {
  return text.trim().replace(/\s+/g, ' ').toLowerCase();
}

function buildClientKey(text: string, sourceLang: string, targetLang: string, domain: string): string {
  return `${sourceLang}|${targetLang}|${domain}|${normalizeCacheText(text).slice(0, 240)}|${text.length}`;
}

export async function getClientCachedTranslation(
  text: string,
  sourceLang: string,
  targetLang: string,
  domain: string,
): Promise<{ value: string; fuzzy: boolean } | null> {
  try {
    const db = await getDb();
    const key = buildClientKey(text, sourceLang, targetLang, domain);
    const exact = (await db.get(CACHE_STORE, key)) as CachedTranslationRecord | undefined;
    if (exact?.value) {
      return { value: exact.value, fuzzy: false };
    }
    return null;
  } catch {
    return null;
  }
}

export async function setClientCachedTranslation(
  text: string,
  sourceLang: string,
  targetLang: string,
  domain: string,
  value: string,
): Promise<void> {
  if (!value.trim()) return;
  try {
    const db = await getDb();
    const record: CachedTranslationRecord = {
      key: buildClientKey(text, sourceLang, targetLang, domain),
      value: value.trim(),
      normalized: normalizeCacheText(text).slice(0, 240),
      targetLang,
      domain,
      updatedAt: Date.now(),
    };
    await db.put(CACHE_STORE, record);
  } catch {
    // Storage full — silently skip caching
  }
}

export async function compressDataUrl(
  dataUrl: string,
  maxWidth = 640,
  quality = 0.62,
): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const ratio = img.width > maxWidth ? maxWidth / img.width : 1;
      const w = Math.max(1, Math.round(img.width * ratio));
      const h = Math.max(1, Math.round(img.height * ratio));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return resolve(dataUrl);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      try {
        resolve(canvas.toDataURL('image/jpeg', quality));
      } catch {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

export async function saveHistoryEntry(entry: HistoryEntry): Promise<void> {
  try {
    const db = await getDb();
    let prepared: HistoryEntry = { ...entry, updatedAt: Date.now() };

    if (prepared.originalImageDataUrl && !prepared.thumbnailDataUrl) {
      prepared.thumbnailDataUrl = await compressDataUrl(prepared.originalImageDataUrl, 480, 0.58);
    }

    // Keep original image reasonable in size for long-term persistence
    if (prepared.originalImageDataUrl && prepared.originalImageDataUrl.length > 900_000) {
      prepared.originalImageDataUrl = await compressDataUrl(prepared.originalImageDataUrl, 1600, 0.78);
    }

    try {
      await db.put(HISTORY_STORE, prepared);
    } catch {
      // Quota reached: compress images harder and trim oldest entries
      if (prepared.thumbnailDataUrl) {
        prepared.thumbnailDataUrl = await compressDataUrl(prepared.thumbnailDataUrl, 320, 0.45);
      }
      prepared.originalImageDataUrl = prepared.thumbnailDataUrl;
      await pruneHistory(db, 20);
      await db.put(HISTORY_STORE, prepared);
    }

    await pruneHistory(db, MAX_HISTORY_ITEMS);
  } catch {
    // Non-fatal fallback
  }
}

async function pruneHistory(db: IDBPDatabase, keepCount: number): Promise<void> {
  const all = (await db.getAll(HISTORY_STORE)) as HistoryEntry[];
  if (all.length <= keepCount) return;
  all.sort((a, b) => b.updatedAt - a.updatedAt);

  // First compress thumbnails on older entries beyond top 15
  for (let i = 15; i < Math.min(all.length, keepCount); i += 1) {
    const item = all[i];
    if (item.originalImageDataUrl && item.originalImageDataUrl.length > 300_000 && item.thumbnailDataUrl) {
      item.originalImageDataUrl = item.thumbnailDataUrl;
      await db.put(HISTORY_STORE, item);
    }
  }

  for (let i = keepCount; i < all.length; i += 1) {
    await db.delete(HISTORY_STORE, all[i].id);
  }
}

export async function listHistoryEntries(
  filterKind?: HistoryItemKind | 'all',
  query?: string,
): Promise<HistoryEntry[]> {
  try {
    const db = await getDb();
    const all = (await db.getAll(HISTORY_STORE)) as HistoryEntry[];
    all.sort((a, b) => b.updatedAt - a.updatedAt);
    const q = (query ?? '').trim().toLowerCase();
    return all.filter((item) => {
      if (filterKind && filterKind !== 'all' && item.kind !== filterKind) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.previewText.toLowerCase().includes(q) ||
        item.domain.toLowerCase().includes(q)
      );
    });
  } catch {
    return [];
  }
}

export async function deleteHistoryEntry(id: string): Promise<void> {
  try {
    const db = await getDb();
    await db.delete(HISTORY_STORE, id);
  } catch {
    // ignore
  }
}

export async function clearAllHistory(): Promise<void> {
  try {
    const db = await getDb();
    await db.clear(HISTORY_STORE);
  } catch {
    // ignore
  }
}
