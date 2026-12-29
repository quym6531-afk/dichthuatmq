import { getLanguageMeta } from '../../shared/types';

export interface SpeakOptions {
  rate?: number;
  pitch?: number;
  langCode?: string;
  onEnd?: () => void;
}

export function stopSpeaking(): void {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}

export function speakText(text: string, opts?: SpeakOptions): boolean {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return false;
  const clean = text.trim();
  if (!clean) return false;

  const synth = window.speechSynthesis;
  synth.cancel();

  const utter = new SpeechSynthesisUtterance(clean);
  const locale = getLanguageMeta(opts?.langCode || 'vi').speechLocale;
  utter.lang = locale;
  utter.rate = opts?.rate ?? 1.0;
  utter.pitch = opts?.pitch ?? 1.0;

  const voices = synth.getVoices();
  const base = locale.split('-')[0].toLowerCase();
  const match =
    voices.find((v) => v.lang.toLowerCase() === locale.toLowerCase()) ||
    voices.find((v) => v.lang.toLowerCase().startsWith(base));
  if (match) utter.voice = match;

  if (opts?.onEnd) {
    utter.onend = () => opts.onEnd?.();
    utter.onerror = () => opts.onEnd?.();
  }

  synth.speak(utter);
  return true;
}

export async function shareContent(params: { title: string; text: string }): Promise<'shared' | 'copied'> {
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title: params.title, text: params.text });
      return 'shared';
    } catch {
      // User dismissed or unsupported payload — fallback to clipboard
    }
  }
  await navigator.clipboard?.writeText(params.text);
  return 'copied';
}
