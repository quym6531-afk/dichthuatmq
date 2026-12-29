import { useCallback, useEffect, useRef, useState } from 'react';
import { SPECIALTY_DOMAINS, SUPPORTED_LANGUAGES, type AppTab, type SpecialtyDomain, type ViewMode } from '../../shared/types';
import { speakText, stopSpeaking } from '../lib/speech';

export interface VoiceCommandActions {
  onNavigate: (tab: AppTab) => void;
  onSetTargetLang: (code: string) => void;
  onSetDomain: (domain: SpecialtyDomain) => void;
  onSetViewMode: (mode: ViewMode) => void;
  onOpenAdd: () => void;
  onOpenVocab: (word?: string) => void;
  onStartCabinListen: () => void;
  onCloseModals: () => void;
  onNotify: (msg: string) => void;
}

export function useVoiceControl(actions: VoiceCommandActions) {
  const [active, setActive] = useState(false);
  const [lastHeard, setLastHeard] = useState('');
  const recRef = useRef<{ stop: () => void } | null>(null);
  const activeRef = useRef(false);

  const feedback = useCallback(
    (msg: string) => {
      actions.onNotify(msg);
      speakText(msg, { langCode: 'vi' });
    },
    [actions],
  );

  const processCommand = useCallback(
    (raw: string) => {
      const cmd = raw.toLowerCase().trim();
      setLastHeard(raw.trim());

      if (/dừng đọc|im lặng|tắt đọc/.test(cmd)) {
        stopSpeaking();
        actions.onNotify('Đã dừng đọc.');
        return;
      }
      if (/đóng cửa sổ|đóng lại|quay lại/.test(cmd)) {
        actions.onCloseModals();
        feedback('Đã quay lại.');
        return;
      }
      if (/mở cabin|cabin dịch|phiên dịch trực tiếp/.test(cmd)) {
        actions.onNavigate('cabin');
        actions.onStartCabinListen();
        feedback('Đang mở Cabin dịch đa ngôn ngữ.');
        return;
      }
      if (/chia sẻ màn hình|dịch màn hình|mở màn hình/.test(cmd)) {
        actions.onNavigate('screen');
        feedback('Đã mở chế độ dịch màn hình.');
        return;
      }
      if (/tài liệu|mở file|tải file|camera|thêm/.test(cmd)) {
        actions.onOpenAdd();
        feedback('Đã mở hộp thoại thêm nội dung và camera.');
        return;
      }
      if (/lịch sử/.test(cmd)) {
        actions.onNavigate('history');
        feedback('Đã mở lịch sử bản dịch.');
        return;
      }
      if (/dịch nhanh|văn bản/.test(cmd)) {
        actions.onNavigate('quick');
        feedback('Đã mở màn hình dịch nhanh.');
        return;
      }
      if (/chỉ bản dịch|một ngôn ngữ|1 ngôn ngữ/.test(cmd)) {
        actions.onSetViewMode('target');
        feedback('Đã chuyển sang chỉ hiển thị bản dịch.');
        return;
      }
      if (/song ngữ|hai cột|bật song ngữ/.test(cmd)) {
        actions.onSetViewMode('bilingual');
        feedback('Đã bật chế độ song ngữ.');
        return;
      }
      const vocabMatch = /học từ\s+(.+)/.exec(cmd);
      if (vocabMatch?.[1]) {
        actions.onOpenVocab(vocabMatch[1].trim());
        feedback(`Đang mở thẻ học từ ${vocabMatch[1].trim()}.`);
        return;
      }
      if (/từ vựng|học phát âm|ipa/.test(cmd)) {
        actions.onOpenVocab();
        feedback('Đã mở phòng học từ vựng và IPA.');
        return;
      }

      for (const l of SUPPORTED_LANGUAGES) {
        const plain = l.label.toLowerCase().replace('tiếng ', '');
        if (cmd.includes(`sang tiếng ${plain}`) || cmd.includes(`ngôn ngữ ${plain}`)) {
          actions.onSetTargetLang(l.code);
          feedback(`Đã đổi ngôn ngữ đích sang ${l.label}.`);
          return;
        }
      }

      for (const d of SPECIALTY_DOMAINS) {
        const key = d.toLowerCase().split('&')[0].trim();
        if (cmd.includes(key)) {
          actions.onSetDomain(d);
          feedback(`Đã chọn chuyên ngành ${d}.`);
          return;
        }
      }
    },
    [actions, feedback],
  );

  const stop = useCallback(() => {
    activeRef.current = false;
    setActive(false);
    try {
      recRef.current?.stop();
    } catch {
      // ignore
    }
    recRef.current = null;
  }, []);

  const toggle = useCallback(() => {
    if (activeRef.current) {
      stop();
      actions.onNotify('Đã tắt điều khiển bằng giọng nói.');
      return;
    }
    const win = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        continuous: boolean;
        interimResults: boolean;
        onresult: (e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void;
        onend: () => void;
        onerror: () => void;
        start: () => void;
        stop: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        continuous: boolean;
        interimResults: boolean;
        onresult: (e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void;
        onend: () => void;
        onerror: () => void;
        start: () => void;
        stop: () => void;
      };
    };
    const Rec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Rec) {
      actions.onNotify('Trình duyệt hiện tại chưa hỗ trợ nhận lệnh giọng nói.');
      return;
    }
    const rec = new Rec();
    rec.lang = 'vi-VN';
    rec.continuous = true;
    rec.interimResults = false;
    rec.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i += 1) {
        if (e.results[i].isFinal) {
          processCommand(e.results[i][0].transcript);
        }
      }
    };
    rec.onend = () => {
      if (activeRef.current) {
        try {
          rec.start();
        } catch {
          setActive(false);
        }
      }
    };
    rec.onerror = () => undefined;
    recRef.current = rec;
    activeRef.current = true;
    setActive(true);
    try {
      rec.start();
      feedback('Đã bật điều khiển giọng nói. Hãy thử nói: Mở Cabin, Dịch màn hình, hoặc Sang tiếng Anh.');
    } catch {
      stop();
    }
  }, [actions, feedback, processCommand, stop]);

  useEffect(() => () => stop(), [stop]);

  return { active, lastHeard, toggle, stop };
}
