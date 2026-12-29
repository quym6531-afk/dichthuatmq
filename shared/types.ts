export type TranslationSpeed = 'fast' | 'accurate';

export type ViewMode = 'bilingual' | 'target';

export type AppTab = 'quick' | 'screen' | 'document' | 'cabin' | 'history';

export interface LanguageOption {
  code: string;
  label: string;
  short: string;
  nativeName: string;
  speechLocale: string;
}

export const SUPPORTED_LANGUAGES: LanguageOption[] = [
  { code: 'vi', label: 'Tiếng Việt', short: 'VI', nativeName: 'Tiếng Việt', speechLocale: 'vi-VN' },
  { code: 'en', label: 'Tiếng Anh', short: 'EN', nativeName: 'English', speechLocale: 'en-US' },
  { code: 'zh', label: 'Tiếng Trung', short: 'ZH', nativeName: '中文', speechLocale: 'zh-CN' },
  { code: 'ja', label: 'Tiếng Nhật', short: 'JA', nativeName: '日本語', speechLocale: 'ja-JP' },
  { code: 'ko', label: 'Tiếng Hàn', short: 'KO', nativeName: '한국어', speechLocale: 'ko-KR' },
  { code: 'fr', label: 'Tiếng Pháp', short: 'FR', nativeName: 'Français', speechLocale: 'fr-FR' },
  { code: 'de', label: 'Tiếng Đức', short: 'DE', nativeName: 'Deutsch', speechLocale: 'de-DE' },
  { code: 'es', label: 'Tiếng Tây Ban Nha', short: 'ES', nativeName: 'Español', speechLocale: 'es-ES' },
  { code: 'th', label: 'Tiếng Thái', short: 'TH', nativeName: 'ไทย', speechLocale: 'th-TH' },
  { code: 'ru', label: 'Tiếng Nga', short: 'RU', nativeName: 'Русский', speechLocale: 'ru-RU' },
];

export const SPECIALTY_DOMAINS = [
  'Thông dụng',
  'Y tế & Dược',
  'Pháp luật & Hợp đồng',
  'Kỹ thuật & CNTT',
  'Tài chính & Kế toán',
  'Kinh doanh & Marketing',
  'Giáo dục & Học thuật',
  'Sản xuất & Chuỗi cung ứng',
  'Du lịch & Khách sạn',
  'Hành chính & Văn phòng',
] as const;

export type SpecialtyDomain = (typeof SPECIALTY_DOMAINS)[number];

export interface OcrTextRegion {
  id: string;
  original: string;
  translated: string;
  /** Normalized 0..1000 coordinates [ymin, xmin, ymax, xmax] */
  box: [number, number, number, number];
  /** Optional sampled hex colors; canvas engine refines with live pixel sampling */
  bgColor?: string;
  textColor?: string;
  fontWeight?: 'normal' | 'bold';
  fontStyle?: 'normal' | 'italic';
  align?: 'left' | 'center' | 'right';
  fontScale?: number;
}

export interface TranslationPairItem {
  id: string;
  original: string;
  translated: string;
  note?: string;
}

export interface DocumentBlock {
  id: string;
  type: 'heading' | 'paragraph' | 'table' | 'slide-title' | 'formula' | 'list-item';
  level?: number;
  original: string;
  translated: string;
  rows?: string[][];
  translatedRows?: string[][];
  /** Metadata preserved from Office files */
  style?: {
    bold?: boolean;
    italic?: boolean;
    color?: string;
    bgColor?: string;
    align?: 'left' | 'center' | 'right';
    fontSize?: number;
  };
  sheetOrSlideIndex?: number;
  sheetOrSlideName?: string;
}

export interface ParsedDocument {
  id: string;
  title: string;
  kind: 'docx' | 'xlsx' | 'pptx' | 'pdf' | 'txt' | 'csv' | 'url' | 'text';
  sourceUrl?: string;
  pageNames: string[];
  blocks: DocumentBlock[];
  /** Base64 PDF or image data URL when previewing scanned PDF */
  pdfDataUrl?: string;
  needsVisionOcr?: boolean;
  createdAt: number;
}

export interface SummaryResult {
  short: string;
  keyPoints: string[];
  actionItems: string[];
}

export interface VocabExample {
  original: string;
  translated: string;
}

export interface VocabEntry {
  word: string;
  ipa: string;
  vietnameseApprox: string;
  stress: string;
  partOfSpeech: string;
  domainMeaning: string;
  generalMeaning: string;
  examples: VocabExample[];
  relatedWords: string[];
  visualHint: string;
}

export interface CabinSpeaker {
  id: string;
  name: string;
  lang: string;
  color: string;
  voicePitch: number;
}

export interface CabinUtterance {
  id: string;
  speakerId: string;
  speakerName: string;
  detectedLang: string;
  originalText: string;
  translations: Record<string, string>;
  timestamp: number;
  latencyMs?: number;
  fromCache?: boolean;
}

export type HistoryItemKind = 'screen' | 'image' | 'document' | 'text' | 'cabin';

export interface HistoryEntry {
  id: string;
  kind: HistoryItemKind;
  title: string;
  sourceLang: string;
  targetLang: string;
  domain: SpecialtyDomain;
  createdAt: number;
  updatedAt: number;
  previewText: string;
  thumbnailDataUrl?: string;
  originalImageDataUrl?: string;
  regions?: OcrTextRegion[];
  document?: ParsedDocument;
  pairs?: TranslationPairItem[];
  cabinUtterances?: CabinUtterance[];
  cabinLanguages?: string[];
  summary?: SummaryResult | null;
}

export function getLanguageMeta(code: string): LanguageOption {
  return (
    SUPPORTED_LANGUAGES.find((l) => l.code === code) ?? {
      code,
      label: code.toUpperCase(),
      short: code.slice(0, 2).toUpperCase(),
      nativeName: code.toUpperCase(),
      speechLocale: code,
    }
  );
}
