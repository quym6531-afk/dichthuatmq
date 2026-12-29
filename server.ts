import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import multer from 'multer';
import { z } from 'zod';
import {
  getCached,
  getPipelineStatus,
  makeCacheKey,
  normalizeTextForCache,
  runResilientInteraction,
  setCached,
  streamResilientInteraction,
} from './server/aiPipeline.ts';
import {
  ALLOWED_UPLOAD_EXTENSIONS,
  ALLOWED_UPLOAD_MIMES,
  extractHtmlVisibleText,
  OcrRegionSchema,
  sanitizeBase64Data,
  sanitizeBox,
  sanitizeHexColor,
  validateExternalUrl,
} from './server/security.ts';
import {
  parseDocxBuffer,
  parsePlainText,
  parsePptxBuffer,
  parseXlsxBuffer,
} from './server/docParser.ts';
import { SUPPORTED_LANGUAGES, type OcrTextRegion } from './shared/types.ts';

const PORT = Number.parseInt(process.env.PORT ?? '3000', 10);
const MAX_SERVER_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB strictly enforced on server

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', true);
app.use(express.json({ limit: '12mb' }));

// Simple per-IP lightweight rate limiter against abuse
const ipHits = new Map<string, { count: number; resetAt: number }>();
app.use('/api', (req, res, next) => {
  const ip = req.ip || 'local';
  const now = Date.now();
  const bucket = ipHits.get(ip);
  if (!bucket || now > bucket.resetAt) {
    ipHits.set(ip, { count: 1, resetAt: now + 60_000 });
    return next();
  }
  bucket.count += 1;
  if (bucket.count > 180) {
    return res.status(429).json({ error: 'Quá nhiều yêu cầu trong 1 phút. Vui lòng thử lại sau giây lát.' });
  }
  return next();
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_SERVER_UPLOAD_BYTES },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const mime = (file.mimetype || '').toLowerCase();
    if (!ALLOWED_UPLOAD_EXTENSIONS.has(ext) && !ALLOWED_UPLOAD_MIMES.has(mime)) {
      return cb(new Error('Định dạng tệp không được hỗ trợ.'));
    }
    cb(null, true);
  },
});

function langLabel(code: string): string {
  const found = SUPPORTED_LANGUAGES.find((l) => l.code === code);
  return found ? `${found.label} (${found.nativeName})` : code;
}

function parseJsonSafe<T>(raw: string, fallback: T): T {
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
    if (fenced) {
      try {
        return JSON.parse(fenced[1].trim()) as T;
      } catch {
        return fallback;
      }
    }
    return fallback;
  }
}

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ ok: true, service: 'Dịch Thuật MQ', ...getPipelineStatus() });
});

const TranslateBodySchema = z.object({
  text: z.string().min(1).max(30000),
  sourceLang: z.string().min(2).max(10).default('auto'),
  targetLang: z.string().min(2).max(10).default('vi'),
  domain: z.string().min(1).max(80).default('Thông dụng'),
  speed: z.enum(['fast', 'accurate']).default('fast'),
  stream: z.boolean().optional(),
  context: z.array(z.string().max(400)).max(12).optional(),
});

app.post('/api/translate', async (req: Request, res: Response) => {
  try {
    const parsed = TranslateBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Dữ liệu dịch không hợp lệ.' });
    }
    const { text, sourceLang, targetLang, domain, speed, stream, context } = parsed.data;
    const normalized = normalizeTextForCache(text);
    const cacheKey = makeCacheKey('tr', { normalized, sourceLang, targetLang, domain });
    const cached = getCached(cacheKey);

    const ctxBlock =
      context && context.length > 0
        ? `\nNgữ cảnh câu trước để giữ nhất quán đại từ & thuật ngữ:\n${context.slice(-10).map((c, i) => `${i + 1}. ${c}`).join('\n')}\n`
        : '';

    const systemInstruction = `Bạn là chuyên gia phiên dịch của Dịch Thuật MQ.
Chuyên ngành: ${domain}.
Nhiệm vụ: Dịch chính xác, tự nhiên sang ${langLabel(targetLang)}.
${sourceLang !== 'auto' ? `Ngôn ngữ gốc: ${langLabel(sourceLang)}.` : 'Tự nhận diện ngôn ngữ gốc.'}
Giữ nguyên xuống dòng, con số, tên riêng quốc tế, công thức và ký hiệu. Chỉ trả về đúng bản dịch, không thêm lời giải thích.${ctxBlock}`;

    if (stream) {
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      if (cached) {
        res.write(`data: ${JSON.stringify({ delta: cached, done: true, fromCache: true })}\n\n`);
        return res.end();
      }

      const result = await streamResilientInteraction(
        { speed, priority: 'high', systemInstruction, input: text },
        (delta) => {
          res.write(`data: ${JSON.stringify({ delta })}\n\n`);
        },
      );
      if (result.text.trim()) {
        setCached(cacheKey, result.text.trim());
      }
      res.write(`data: ${JSON.stringify({ done: true, model: result.model })}\n\n`);
      return res.end();
    }

    const result = await runResilientInteraction({
      speed,
      priority: 'high',
      systemInstruction,
      input: text,
      cacheKey,
    });
    return res.json({
      translation: result.text.trim(),
      fromCache: result.fromCache,
      latencyMs: result.latencyMs,
      model: result.model,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Lỗi máy chủ dịch thuật.';
    if (!res.headersSent) {
      return res.status(502).json({ error: message });
    }
    res.write(`data: ${JSON.stringify({ error: message, done: true })}\n\n`);
    return res.end();
  }
});

const CabinMultiSchema = z.object({
  text: z.string().min(1).max(4000),
  activeLanguages: z.array(z.string().min(2).max(10)).min(2).max(6),
  domain: z.string().max(80).default('Thông dụng'),
  speed: z.enum(['fast', 'accurate']).default('fast'),
  context: z.array(z.string().max(300)).max(10).optional(),
  speakerHintLang: z.string().optional(),
});

app.post('/api/translate/multi', async (req: Request, res: Response) => {
  try {
    const parsed = CabinMultiSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Dữ liệu Cabin không hợp lệ.' });
    }
    const { text, activeLanguages, domain, speed, context } = parsed.data;
    const normalized = normalizeTextForCache(text);
    const sortedLangs = [...activeLanguages].sort();
    const cacheKey = makeCacheKey('multi', { normalized, sortedLangs, domain });

    const ctxStr =
      context && context.length > 0
        ? `\nNgữ cảnh hội thoại gần nhất (giữ mạch tên riêng, xưng hô):\n${context.slice(-10).join('\n')}\n`
        : '';

    const systemInstruction = `Bạn là phiên dịch viên cabin chuyên nghiệp (chuyên ngành: ${domain}).
Các ngôn ngữ đang bật trong phòng: ${activeLanguages.map((c) => `${c}=${langLabel(c)}`).join(', ')}.
1. Tự nhận diện chính xác ngôn ngữ câu người nói đang sử dụng (detectedLang phải là mã ISO ngắn như vi, en, zh, ja, ko, fr, de, es, th, ru).
2. Dịch câu đó sang TẤT CẢ các ngôn ngữ còn lại trong danh sách activeLanguages (nếu detectedLang nằm ngoài danh sách thì dịch sang toàn bộ danh sách).
3. Trả về đúng JSON theo schema, dịch súc tích tự nhiên như phiên dịch cabin trực tiếp.${ctxStr}`;

    const schema = {
      type: 'object',
      properties: {
        detectedLang: { type: 'string' },
        translations: {
          type: 'object',
          properties: Object.fromEntries(activeLanguages.map((code) => [code, { type: 'string' }])),
        },
      },
      required: ['detectedLang', 'translations'],
    };

    const result = await runResilientInteraction({
      speed,
      priority: 'high',
      systemInstruction,
      input: text,
      cacheKey,
      responseFormat: {
        type: 'text',
        mime_type: 'application/json',
        schema,
      },
    });

    const data = parseJsonSafe<{ detectedLang: string; translations: Record<string, string> }>(result.text, {
      detectedLang: activeLanguages[0],
      translations: {},
    });

    const detected = (data.detectedLang || activeLanguages[0]).toLowerCase().slice(0, 2);
    const cleanTranslations: Record<string, string> = {};
    for (const code of activeLanguages) {
      if (code === detected) continue;
      cleanTranslations[code] = String(data.translations?.[code] ?? '').trim();
    }

    return res.json({
      detectedLang: detected,
      translations: cleanTranslations,
      fromCache: result.fromCache,
      latencyMs: result.latencyMs,
    });
  } catch (err) {
    return res.status(502).json({ error: err instanceof Error ? err.message : 'Lỗi dịch chéo Cabin.' });
  }
});

const OcrSchema = z.object({
  imageBase64: z.string().min(50).max(15 * 1024 * 1024),
  sourceLang: z.string().default('auto'),
  targetLang: z.string().default('vi'),
  domain: z.string().default('Thông dụng'),
  speed: z.enum(['fast', 'accurate']).default('fast'),
  isPdf: z.boolean().optional(),
});

app.post('/api/ocr-translate', async (req: Request, res: Response) => {
  try {
    const parsed = OcrSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Ảnh gửi lên không hợp lệ hoặc vượt quá giới hạn.' });
    }
    const { imageBase64, sourceLang, targetLang, domain, speed, isPdf } = parsed.data;
    const { mimeType, data } = sanitizeBase64Data(imageBase64);

    if (!isPdf && !['image/png', 'image/jpeg', 'image/webp'].includes(mimeType)) {
      return res.status(400).json({ error: 'Chỉ hỗ trợ ảnh PNG, JPG hoặc WebP.' });
    }
    if (isPdf && mimeType !== 'application/pdf') {
      return res.status(400).json({ error: 'Tệp không phải định dạng PDF.' });
    }

    const imgHash = crypto.createHash('sha256').update(data.slice(0, 60000) + data.length).digest('hex').slice(0, 20);
    const cacheKey = makeCacheKey('ocr', { imgHash, sourceLang, targetLang, domain, speed });

    const systemInstruction = `Bạn là engine OCR + dịch thuật bố cục chính xác cao của Dịch Thuật MQ.
Chuyên ngành: ${domain}.
Hãy nhận diện TOÀN BỘ khối/dòng văn bản nhìn thấy trong ${isPdf ? 'tài liệu PDF' : 'ảnh'} và dịch từng khối sang ${langLabel(targetLang)}.
${sourceLang !== 'auto' ? `Ngôn ngữ nguồn dự kiến: ${langLabel(sourceLang)}.` : 'Tự nhận diện ngôn ngữ nguồn.'}
Quy tắc tọa độ & trình bày:
- box là [ymin, xmin, ymax, xmax] chuẩn hóa từ 0 đến 1000 bám khít từng dòng/đoạn chữ gốc.
- Ghi chính xác mã màu hex #RRGGBB của nền ngay dưới chữ (bgColor) và màu chữ thật (textColor).
- Giữ fontWeight ("normal" | "bold"), fontStyle ("normal" | "italic"), align ("left" | "center" | "right").
- Tuyệt đối không tạo vùng chữ cho logo đồ họa hoặc ảnh chụp không có chữ.
- Nếu là PDF nhiều trang, tách từng đoạn hợp lý vào mảng regions.`;

    const schema = {
      type: 'object',
      properties: {
        title: { type: 'string' },
        regions: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              original: { type: 'string' },
              translated: { type: 'string' },
              box: { type: 'array', items: { type: 'number' } },
              bgColor: { type: 'string' },
              textColor: { type: 'string' },
              fontWeight: { type: 'string', enum: ['normal', 'bold'] },
              fontStyle: { type: 'string', enum: ['normal', 'italic'] },
              align: { type: 'string', enum: ['left', 'center', 'right'] },
              fontScale: { type: 'number' },
            },
            required: ['original', 'translated', 'box'],
          },
        },
      },
      required: ['title', 'regions'],
    };

    const result = await runResilientInteraction({
      speed,
      priority: 'high',
      systemInstruction,
      cacheKey,
      input: [
        {
          type: isPdf ? 'document' : 'image',
          mime_type: mimeType,
          data,
        },
        {
          type: 'text',
          text: `Trích xuất và dịch toàn bộ nội dung sang ${langLabel(targetLang)} theo đúng tọa độ và màu sắc gốc.`,
        },
      ],
      responseFormat: {
        type: 'text',
        mime_type: 'application/json',
        schema,
      },
    });

    const parsedJson = parseJsonSafe<{ title?: string; regions?: unknown[] }>(result.text, {
      title: 'Bản dịch hình ảnh',
      regions: [],
    });

    const cleanRegions: OcrTextRegion[] = [];
    for (const rawRegion of parsedJson.regions ?? []) {
      const check = OcrRegionSchema.safeParse(rawRegion);
      if (!check.success) continue;
      const r = check.data;
      if (!r.original.trim() && !r.translated.trim()) continue;
      cleanRegions.push({
        id: `rg_${crypto.randomBytes(4).toString('hex')}`,
        original: r.original.trim(),
        translated: r.translated.trim(),
        box: sanitizeBox(r.box),
        bgColor: sanitizeHexColor(r.bgColor, '#FFFFFF'),
        textColor: sanitizeHexColor(r.textColor, '#111827'),
        fontWeight: r.fontWeight ?? 'normal',
        fontStyle: r.fontStyle ?? 'normal',
        align: r.align ?? 'left',
        fontScale: r.fontScale,
      });
      if (cleanRegions.length >= 160) break;
    }

    return res.json({
      title: (parsedJson.title || 'Bản dịch màn hình').slice(0, 140),
      regions: cleanRegions,
      fromCache: result.fromCache,
      latencyMs: result.latencyMs,
    });
  } catch (err) {
    return res.status(502).json({ error: err instanceof Error ? err.message : 'Lỗi OCR và dịch ảnh.' });
  }
});

app.post('/api/document/parse', upload.single('file'), async (req: Request, res: Response) => {
  try {
    const file = req.file;
    if (!file) {
      return res.status(400).json({ error: 'Vui lòng chọn tệp để tải lên (tối đa 10MB).' });
    }
    const ext = path.extname(file.originalname || '').toLowerCase();
    const title = path.basename(file.originalname || 'tai-lieu', ext).slice(0, 120) || 'Tài liệu';

    if (ext === '.docx') {
      const doc = await parseDocxBuffer(file.buffer, title);
      return res.json({ document: doc });
    }
    if (ext === '.xlsx') {
      const doc = await parseXlsxBuffer(file.buffer, title, 'xlsx');
      return res.json({ document: doc });
    }
    if (ext === '.csv') {
      const doc = await parseXlsxBuffer(file.buffer, title, 'csv');
      return res.json({ document: doc });
    }
    if (ext === '.pptx') {
      const doc = await parsePptxBuffer(file.buffer, title);
      return res.json({ document: doc });
    }
    if (ext === '.txt') {
      const text = file.buffer.toString('utf8');
      return res.json({ document: parsePlainText(text, title, 'txt') });
    }
    if (ext === '.pdf') {
      const pdfDataUrl = `data:application/pdf;base64,${file.buffer.toString('base64')}`;
      return res.json({
        document: {
          id: `doc_${crypto.randomBytes(5).toString('hex')}`,
          title,
          kind: 'pdf',
          pageNames: ['Tài liệu PDF'],
          blocks: [],
          pdfDataUrl,
          needsVisionOcr: true,
          createdAt: Date.now(),
        },
      });
    }
    if (['.png', '.jpg', '.jpeg', '.webp'].includes(ext)) {
      const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
      return res.json({
        imageDataUrl: `data:${mime};base64,${file.buffer.toString('base64')}`,
        title,
      });
    }

    return res.status(400).json({ error: 'Định dạng tệp chưa được hỗ trợ.' });
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : 'Không thể đọc tệp tải lên.' });
  }
});

const BatchTranslateSchema = z.object({
  items: z.array(z.object({ id: z.string(), text: z.string().max(4000) })).min(1).max(60),
  sourceLang: z.string().default('auto'),
  targetLang: z.string().default('vi'),
  domain: z.string().default('Thông dụng'),
  speed: z.enum(['fast', 'accurate']).default('fast'),
});

app.post('/api/document/translate-batch', async (req: Request, res: Response) => {
  try {
    const parsed = BatchTranslateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Danh sách dòng dịch không hợp lệ.' });
    }
    const { items, sourceLang, targetLang, domain, speed } = parsed.data;
    const translated: Record<string, string> = {};
    const missing: Array<{ id: string; text: string; key: string }> = [];

    for (const item of items) {
      const t = item.text.trim();
      if (!t || /^[\d.,+\-*/=%$€£¥₫\s()]+$/.test(t)) {
        translated[item.id] = item.text;
        continue;
      }
      const key = makeCacheKey('seg', { n: normalizeTextForCache(t), sourceLang, targetLang, domain });
      const hit = getCached(key);
      if (hit) {
        translated[item.id] = hit;
      } else {
        missing.push({ id: item.id, text: t, key });
      }
    }

    if (missing.length > 0) {
      const payload = missing.map((m, idx) => ({ i: idx, t: m.text }));
      const systemInstruction = `Bạn là chuyên gia dịch tài liệu song ngữ (${domain}).
Dịch từng phần tử "t" sang ${langLabel(targetLang)}. Giữ nguyên số liệu, ký hiệu tiền tệ, ngày tháng và công thức.
Trả về JSON mảng gồm đúng ${missing.length} chuỗi theo thứ tự tương ứng.`;

      const schema = {
        type: 'array',
        items: { type: 'string' },
      };

      const result = await runResilientInteraction({
        speed,
        priority: 'normal',
        systemInstruction,
        input: JSON.stringify(payload),
        responseFormat: { type: 'text', mime_type: 'application/json', schema },
      });

      const arr = parseJsonSafe<string[]>(result.text, []);
      missing.forEach((m, idx) => {
        const val = typeof arr[idx] === 'string' && arr[idx].trim() ? arr[idx].trim() : m.text;
        translated[m.id] = val;
        setCached(m.key, val);
      });
    }

    return res.json({ translations: translated, cachedCount: items.length - missing.length });
  } catch (err) {
    return res.status(502).json({ error: err instanceof Error ? err.message : 'Lỗi dịch theo lô tài liệu.' });
  }
});

const FetchUrlSchema = z.object({
  url: z.string().min(8).max(2048),
});

app.post('/api/fetch-url', async (req: Request, res: Response) => {
  try {
    const parsed = FetchUrlSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Đường dẫn URL không hợp lệ.' });
    }
    const safeUrl = await validateExternalUrl(parsed.data.url);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    let response: globalThis.Response;
    try {
      response = await fetch(safeUrl.toString(), {
        signal: controller.signal,
        redirect: 'manual',
        headers: {
          'User-Agent': 'DichThuatMQ/1.0 (+reader)',
          Accept: 'text/html,text/plain;q=0.9',
        },
      });
    } finally {
      clearTimeout(timer);
    }

    if (response.status >= 300 && response.status < 400) {
      return res.status(400).json({ error: 'Trang web chuyển hướng. Vui lòng dán URL đích trực tiếp.' });
    }
    if (!response.ok) {
      return res.status(400).json({ error: `Không thể truy cập trang web (HTTP ${response.status}).` });
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('text/html') && !contentType.includes('text/plain')) {
      return res.status(400).json({ error: 'Đường dẫn không phải trang văn bản/HTML hợp lệ.' });
    }

    const rawText = (await response.text()).slice(0, 500_000);
    const extracted = contentType.includes('text/plain')
      ? { title: safeUrl.hostname, paragraphs: rawText.split(/\r?\n+/).map((l) => l.trim()).filter(Boolean).slice(0, 140) }
      : extractHtmlVisibleText(rawText);

    if (extracted.paragraphs.length === 0) {
      return res.status(400).json({ error: 'Không trích xuất được nội dung văn bản từ URL này.' });
    }

    return res.json({
      document: parsePlainText(extracted.paragraphs.join('\n'), extracted.title, 'url', safeUrl.toString()),
    });
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : 'Không thể tải URL.' });
  }
});

const SummarizeSchema = z.object({
  text: z.string().min(5).max(30000),
  targetLang: z.string().default('vi'),
  domain: z.string().default('Thông dụng'),
});

app.post('/api/summarize', async (req: Request, res: Response) => {
  try {
    const parsed = SummarizeSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Nội dung tóm tắt không hợp lệ.' });
    }
    const { text, targetLang, domain } = parsed.data;
    const cacheKey = makeCacheKey('sum', { n: normalizeTextForCache(text).slice(0, 1500), len: text.length, targetLang, domain });
    const schema = {
      type: 'object',
      properties: {
        short: { type: 'string' },
        keyPoints: { type: 'array', items: { type: 'string' } },
        actionItems: { type: 'array', items: { type: 'string' } },
      },
      required: ['short', 'keyPoints', 'actionItems'],
    };

    const result = await runResilientInteraction({
      speed: 'fast',
      priority: 'normal',
      cacheKey,
      systemInstruction: `Bạn là biên tập viên tóm tắt chuyên ngành ${domain}. Hãy tóm tắt nội dung sau bằng ${langLabel(targetLang)} rõ ràng, súc tích:
- short: 2-3 câu tóm tắt ngắn gọn
- keyPoints: 3-5 ý chính
- actionItems: 2-4 việc cần làm hoặc lưu ý tiếp theo (nếu không có thì gợi ý hành động thực tế).`,
      input: text.slice(0, 20000),
      responseFormat: { type: 'text', mime_type: 'application/json', schema },
    });

    const summary = parseJsonSafe(result.text, { short: '', keyPoints: [], actionItems: [] });
    return res.json({ summary });
  } catch (err) {
    return res.status(502).json({ error: err instanceof Error ? err.message : 'Lỗi tóm tắt AI.' });
  }
});

const VocabSchema = z.object({
  word: z.string().min(1).max(120).optional(),
  sourceText: z.string().min(1).max(12000),
  sourceLang: z.string().default('auto'),
  targetLang: z.string().default('vi'),
  domain: z.string().default('Thông dụng'),
});

app.post('/api/vocab', async (req: Request, res: Response) => {
  try {
    const parsed = VocabSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Yêu cầu tra cứu từ vựng không hợp lệ.' });
    }
    const { word, sourceText, sourceLang, targetLang, domain } = parsed.data;

    if (word) {
      const cacheKey = makeCacheKey('vword', { w: word.toLowerCase(), sourceLang, targetLang, domain });
      const schema = {
        type: 'object',
        properties: {
          word: { type: 'string' },
          ipa: { type: 'string' },
          vietnameseApprox: { type: 'string' },
          stress: { type: 'string' },
          partOfSpeech: { type: 'string' },
          domainMeaning: { type: 'string' },
          generalMeaning: { type: 'string' },
          examples: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                original: { type: 'string' },
                translated: { type: 'string' },
              },
              required: ['original', 'translated'],
            },
          },
          relatedWords: { type: 'array', items: { type: 'string' } },
          visualHint: { type: 'string' },
        },
        required: [
          'word',
          'ipa',
          'vietnameseApprox',
          'stress',
          'partOfSpeech',
          'domainMeaning',
          'generalMeaning',
          'examples',
          'relatedWords',
          'visualHint',
        ],
      };

      const result = await runResilientInteraction({
        speed: 'fast',
        priority: 'high',
        cacheKey,
        systemInstruction: `Bạn là giảng viên ngôn ngữ & phát âm chuyên ngành ${domain}.
Phân tích chi tiết từ/cụm từ "${word}" xuất hiện trong ngữ cảnh.
Giải thích bằng tiếng Việt dễ hiểu (kèm phiên âm IPA chuẩn quốc tế, cách đọc gần bằng tiếng Việt có gạch nối, chỉ rõ trọng âm, nghĩa chuyên ngành ${domain}, 3 câu ví dụ thực tế kèm dịch ${langLabel(targetLang)}, 4 từ liên quan và 1 mô tả ngắn để minh họa hình ảnh trực quan).`,
        input: `Từ cần học: "${word}"\nNgữ cảnh: ${sourceText.slice(0, 1500)}`,
        responseFormat: { type: 'text', mime_type: 'application/json', schema },
      });

      const entry = parseJsonSafe(result.text, null);
      return res.json({ entry });
    }

    const cacheKey = makeCacheKey('vlist', { n: normalizeTextForCache(sourceText).slice(0, 600), domain, targetLang });
    const schema = {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          word: { type: 'string' },
          ipa: { type: 'string' },
          meaning: { type: 'string' },
        },
        required: ['word', 'ipa', 'meaning'],
      },
    };
    const result = await runResilientInteraction({
      speed: 'fast',
      priority: 'normal',
      cacheKey,
      systemInstruction: `Trích xuất 6-10 từ vựng hoặc thuật ngữ quan trọng nhất theo chuyên ngành ${domain} từ văn bản sau. Trả về mảng JSON { word, ipa, meaning } (meaning ngắn gọn bằng ${langLabel(targetLang)}).`,
      input: sourceText.slice(0, 4000),
      responseFormat: { type: 'text', mime_type: 'application/json', schema },
    });
    const terms = parseJsonSafe<Array<{ word: string; ipa: string; meaning: string }>>(result.text, []);
    return res.json({ terms });
  } catch (err) {
    return res.status(502).json({ error: err instanceof Error ? err.message : 'Lỗi trích xuất từ vựng.' });
  }
});

// Error handler for multer file size / MIME issues
app.use((err: Error, _req: Request, res: Response, _next: express.NextFunction) => {
  if (err.message && /File too large/i.test(err.message)) {
    return res.status(413).json({ error: 'Dung lượng tệp vượt quá giới hạn 10MB trên máy chủ.' });
  }
  return res.status(400).json({ error: err.message || 'Yêu cầu không hợp lệ.' });
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';
  const distPath = path.resolve(process.cwd(), 'dist');

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distPath)) {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Dịch Thuật MQ server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
