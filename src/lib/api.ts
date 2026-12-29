import type {
  OcrTextRegion,
  ParsedDocument,
  SpecialtyDomain,
  SummaryResult,
  TranslationSpeed,
  VocabEntry,
} from '../../shared/types';
import { getClientCachedTranslation, setClientCachedTranslation } from './storage';

export interface TranslateStreamResult {
  text: string;
  fromCache: boolean;
  latencyMs: number;
}

export async function translateTextStream(
  params: {
    text: string;
    sourceLang: string;
    targetLang: string;
    domain: SpecialtyDomain;
    speed: TranslationSpeed;
    context?: string[];
    signal?: AbortSignal;
  },
  onPartial: (partialText: string) => void,
): Promise<TranslateStreamResult> {
  const startedAt = performance.now();
  const cached = await getClientCachedTranslation(
    params.text,
    params.sourceLang,
    params.targetLang,
    params.domain,
  );
  if (cached) {
    onPartial(cached.value);
    return { text: cached.value, fromCache: true, latencyMs: Math.round(performance.now() - startedAt) };
  }

  const response = await fetch('/api/translate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: params.signal,
    body: JSON.stringify({
      text: params.text,
      sourceLang: params.sourceLang,
      targetLang: params.targetLang,
      domain: params.domain,
      speed: params.speed,
      context: params.context,
      stream: true,
    }),
  });

  if (!response.ok || !response.body) {
    const errData = await response.json().catch(() => ({ error: 'Không thể kết nối máy chủ dịch.' }));
    throw new Error(errData.error || 'Lỗi dịch thuật.');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let fullText = '';
  let fromCache = false;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const events = buffer.split('\n\n');
    buffer = events.pop() ?? '';

    for (const evt of events) {
      const line = evt.split('\n').find((l) => l.startsWith('data:'));
      if (!line) continue;
      const jsonStr = line.slice(5).trim();
      if (!jsonStr) continue;
      const payload = JSON.parse(jsonStr) as {
        delta?: string;
        done?: boolean;
        error?: string;
        fromCache?: boolean;
      };
      if (payload.error) throw new Error(payload.error);
      if (payload.fromCache) fromCache = true;
      if (payload.delta) {
        fullText += payload.delta;
        onPartial(fullText);
      }
    }
  }

  const clean = fullText.trim();
  if (clean) {
    void setClientCachedTranslation(params.text, params.sourceLang, params.targetLang, params.domain, clean);
  }
  return { text: clean, fromCache, latencyMs: Math.round(performance.now() - startedAt) };
}

export async function translateCabinMulti(params: {
  text: string;
  activeLanguages: string[];
  domain: SpecialtyDomain;
  speed: TranslationSpeed;
  context: string[];
  signal?: AbortSignal;
}): Promise<{
  detectedLang: string;
  translations: Record<string, string>;
  fromCache: boolean;
  latencyMs: number;
}> {
  const response = await fetch('/api/translate/multi', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: params.signal,
    body: JSON.stringify(params),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Lỗi dịch chéo Cabin.');
  return data;
}

export async function ocrAndTranslateImage(params: {
  imageBase64: string;
  sourceLang: string;
  targetLang: string;
  domain: SpecialtyDomain;
  speed: TranslationSpeed;
  isPdf?: boolean;
  signal?: AbortSignal;
}): Promise<{
  title: string;
  regions: OcrTextRegion[];
  fromCache: boolean;
  latencyMs: number;
}> {
  const response = await fetch('/api/ocr-translate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: params.signal,
    body: JSON.stringify(params),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Lỗi nhận diện chữ trong ảnh.');
  return data;
}

export async function uploadAndParseFile(file: File): Promise<{
  document?: ParsedDocument;
  imageDataUrl?: string;
  title?: string;
}> {
  if (file.size > 12 * 1024 * 1024) {
    throw new Error('Dung lượng tệp vượt quá 12MB.');
  }
  const form = new FormData();
  form.append('file', file);
  const response = await fetch('/api/document/parse', {
    method: 'POST',
    body: form,
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Không thể đọc tệp tải lên.');
  return data;
}

export async function translateDocumentBatch(params: {
  items: Array<{ id: string; text: string }>;
  sourceLang: string;
  targetLang: string;
  domain: SpecialtyDomain;
  speed: TranslationSpeed;
  signal?: AbortSignal;
}): Promise<{ translations: Record<string, string>; cachedCount: number }> {
  const response = await fetch('/api/document/translate-batch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: params.signal,
    body: JSON.stringify(params),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Lỗi dịch hàng loạt.');
  return data;
}

export async function fetchAndParseUrl(url: string): Promise<{ document: ParsedDocument }> {
  const response = await fetch('/api/fetch-url', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Không thể tải URL.');
  return data;
}

export async function summarizeContent(params: {
  text: string;
  targetLang: string;
  domain: SpecialtyDomain;
}): Promise<SummaryResult> {
  const response = await fetch('/api/summarize', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Lỗi tóm tắt AI.');
  return data.summary as SummaryResult;
}

export async function fetchVocabTerms(params: {
  sourceText: string;
  sourceLang: string;
  targetLang: string;
  domain: SpecialtyDomain;
}): Promise<Array<{ word: string; ipa: string; meaning: string }>> {
  const response = await fetch('/api/vocab', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Lỗi trích xuất từ vựng.');
  return data.terms ?? [];
}

export async function fetchVocabDetail(params: {
  word: string;
  sourceText: string;
  sourceLang: string;
  targetLang: string;
  domain: SpecialtyDomain;
}): Promise<VocabEntry> {
  const response = await fetch('/api/vocab', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await response.json();
  if (!response.ok || !data.entry) throw new Error(data.error || 'Không thể tra cứu từ này.');
  return data.entry as VocabEntry;
}
