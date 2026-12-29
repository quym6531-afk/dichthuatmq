import { GoogleGenAI } from '@google/genai';
import crypto from 'crypto';

export type TaskPriority = 'high' | 'normal' | 'low';

interface CacheEntry {
  value: string;
  createdAt: number;
  hits: number;
}

class LruCache {
  private map = new Map<string, CacheEntry>();
  private maxSize: number;
  private ttlMs: number;

  constructor(maxSize = 2000, ttlMs = 1000 * 60 * 60 * 6) {
    this.maxSize = maxSize;
    this.ttlMs = ttlMs;
  }

  get(key: string): string | null {
    const entry = this.map.get(key);
    if (!entry) return null;
    if (Date.now() - entry.createdAt > this.ttlMs) {
      this.map.delete(key);
      return null;
    }
    entry.hits += 1;
    // Refresh recency
    this.map.delete(key);
    this.map.set(key, entry);
    return entry.value;
  }

  set(key: string, value: string): void {
    if (this.map.has(key)) this.map.delete(key);
    this.map.set(key, { value, createdAt: Date.now(), hits: 0 });
    while (this.map.size > this.maxSize) {
      const firstKey = this.map.keys().next().value;
      if (!firstKey) break;
      this.map.delete(firstKey);
    }
  }

  get stats() {
    return { size: this.map.size, maxSize: this.maxSize };
  }
}

interface QueuedTask<T> {
  priority: number;
  run: () => Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
}

const PRIORITY_WEIGHT: Record<TaskPriority, number> = {
  high: 0,
  normal: 1,
  low: 2,
};

const MAX_CONCURRENCY = 6;
const ramCache = new LruCache(2500, 1000 * 60 * 60 * 12);
const inFlight = new Map<string, Promise<unknown>>();
const queue: QueuedTask<unknown>[] = [];
let activeWorkers = 0;

function collectApiKeys(): string[] {
  const keys: string[] = [];
  const primary = process.env.GEMINI_API_KEY?.trim();
  if (primary && primary !== 'MY_GEMINI_API_KEY') {
    keys.push(primary);
  }
  const fallbackRaw = process.env.GEMINI_FALLBACK_KEYS?.trim();
  if (fallbackRaw) {
    for (const candidate of fallbackRaw.split(',')) {
      const k = candidate.trim();
      if (k && !keys.includes(k)) keys.push(k);
    }
  }
  return keys;
}

const clientsCache = new Map<string, GoogleGenAI>();
const keyCooldownUntil = new Map<string, number>();
let keyRoundRobin = 0;

function getClient(apiKey: string): GoogleGenAI {
  let existing = clientsCache.get(apiKey);
  if (!existing) {
    existing = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    clientsCache.set(apiKey, existing);
  }
  return existing;
}

function pickAvailableKey(preferredOffset = 0): string {
  const keys = collectApiKeys();
  if (!keys.length) {
    throw new Error('Chưa cấu hình GEMINI_API_KEY trên máy chủ. Vui lòng thiết lập trong phần Secrets.');
  }
  const now = Date.now();
  for (let i = 0; i < keys.length; i += 1) {
    const idx = (keyRoundRobin + preferredOffset + i) % keys.length;
    const key = keys[idx];
    const cooldown = keyCooldownUntil.get(key) ?? 0;
    if (now >= cooldown) {
      keyRoundRobin = (idx + 1) % keys.length;
      return key;
    }
  }
  // All keys cooling down; pick the one expiring soonest
  keys.sort((a, b) => (keyCooldownUntil.get(a) ?? 0) - (keyCooldownUntil.get(b) ?? 0));
  return keys[0];
}

function drainQueue(): void {
  while (activeWorkers < MAX_CONCURRENCY && queue.length > 0) {
    queue.sort((a, b) => a.priority - b.priority);
    const task = queue.shift();
    if (!task) break;
    activeWorkers += 1;
    task
      .run()
      .then(task.resolve, task.reject)
      .finally(() => {
        activeWorkers -= 1;
        drainQueue();
      });
  }
}

export function enqueueTask<T>(priority: TaskPriority, run: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    queue.push({
      priority: PRIORITY_WEIGHT[priority],
      run,
      resolve: resolve as (value: unknown) => void,
      reject,
    });
    drainQueue();
  });
}

export function makeCacheKey(namespace: string, payload: unknown): string {
  const raw = JSON.stringify(payload);
  return `${namespace}:${crypto.createHash('sha256').update(raw).digest('hex').slice(0, 24)}`;
}

export function normalizeTextForCache(text: string): string {
  return text.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function getCached(key: string): string | null {
  return ramCache.get(key);
}

export function setCached(key: string, value: string): void {
  if (value && value.length > 0) {
    ramCache.set(key, value);
  }
}

function isRetryableError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const status = (err as { status?: number })?.status;
  if (status === 429 || status === 500 || status === 502 || status === 503 || status === 504) return true;
  return /429|RESOURCE_EXHAUSTED|quota|rate|503|UNAVAILABLE|timeout|ECONNRESET|overloaded/i.test(msg);
}

function isRateLimitError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const status = (err as { status?: number })?.status;
  return status === 429 || /429|RESOURCE_EXHAUSTED|quota|rate/i.test(msg);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface RunInteractionOptions {
  speed?: 'fast' | 'accurate';
  priority?: TaskPriority;
  systemInstruction?: string;
  input: Parameters<GoogleGenAI['interactions']['create']>[0]['input'];
  responseFormat?: Parameters<GoogleGenAI['interactions']['create']>[0]['response_format'];
  cacheKey?: string;
  maxRetries?: number;
}

export async function runResilientInteraction(
  opts: RunInteractionOptions,
): Promise<{ text: string; model: string; fromCache: boolean; latencyMs: number }> {
  const startedAt = Date.now();
  if (opts.cacheKey) {
    const cached = getCached(opts.cacheKey);
    if (cached) {
      return { text: cached, model: 'cache', fromCache: true, latencyMs: Date.now() - startedAt };
    }
    const existingFlight = inFlight.get(opts.cacheKey);
    if (existingFlight) {
      const res = (await existingFlight) as { text: string; model: string };
      return { ...res, fromCache: true, latencyMs: Date.now() - startedAt };
    }
  }

  const speed = opts.speed ?? 'fast';
  const modelPlan: Array<{ model: string; thinking?: 'minimal' | 'low' | 'medium' }> =
    speed === 'accurate'
      ? [
          { model: 'gemini-helium', thinking: 'low' },
          { model: 'gemini-helium', thinking: 'minimal' },
          { model: 'gemini-3.5-flash-lite', thinking: 'minimal' },
        ]
      : [
          { model: 'gemini-helium', thinking: 'minimal' },
          { model: 'gemini-3.5-flash-lite', thinking: 'minimal' },
        ];

  const maxAttempts = opts.maxRetries ?? 3;

  const execPromise = enqueueTask(opts.priority ?? 'normal', async () => {
    let lastError: unknown;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const plan = modelPlan[Math.min(attempt, modelPlan.length - 1)];
      let key = '';
      try {
        key = pickAvailableKey(attempt);
        const client = getClient(key);
        const interaction = await client.interactions.create({
          model: plan.model,
          input: opts.input,
          system_instruction: opts.systemInstruction,
          response_format: opts.responseFormat,
          generation_config: plan.thinking ? { thinking_level: plan.thinking } : undefined,
          store: false,
        });
        const text = interaction.output_text ?? '';
        if (opts.cacheKey && text.trim()) {
          setCached(opts.cacheKey, text);
        }
        return { text, model: plan.model };
      } catch (err) {
        lastError = err;
        if (key && isRateLimitError(err)) {
          keyCooldownUntil.set(key, Date.now() + 8000 + Math.floor(Math.random() * 4000));
        }
        if (!isRetryableError(err) || attempt >= maxAttempts - 1) {
          throw err;
        }
        // Bounded exponential backoff with full jitter
        const cap = Math.min(2400, 260 * 2 ** attempt);
        const delay = Math.floor(Math.random() * cap) + 120;
        await sleep(delay);
      }
    }
    throw lastError ?? new Error('Không thể hoàn tất yêu cầu dịch.');
  });

  if (opts.cacheKey) {
    inFlight.set(opts.cacheKey, execPromise);
  }
  try {
    const result = await execPromise;
    return {
      text: result.text,
      model: result.model,
      fromCache: false,
      latencyMs: Date.now() - startedAt,
    };
  } finally {
    if (opts.cacheKey) {
      inFlight.delete(opts.cacheKey);
    }
  }
}

export async function streamResilientInteraction(
  opts: Omit<RunInteractionOptions, 'responseFormat' | 'cacheKey'>,
  onDelta: (chunk: string) => void,
): Promise<{ text: string; model: string }> {
  const speed = opts.speed ?? 'fast';
  const modelPlan: Array<{ model: string; thinking?: 'minimal' | 'low' }> =
    speed === 'accurate'
      ? [
          { model: 'gemini-helium', thinking: 'low' },
          { model: 'gemini-3.5-flash-lite', thinking: 'minimal' },
        ]
      : [
          { model: 'gemini-helium', thinking: 'minimal' },
          { model: 'gemini-3.5-flash-lite', thinking: 'minimal' },
        ];

  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const plan = modelPlan[Math.min(attempt, modelPlan.length - 1)];
    let key = '';
    try {
      key = pickAvailableKey(attempt);
      const client = getClient(key);
      const stream = await client.interactions.create({
        model: plan.model,
        input: opts.input,
        system_instruction: opts.systemInstruction,
        generation_config: plan.thinking ? { thinking_level: plan.thinking } : undefined,
        stream: true,
        store: false,
      });
      let full = '';
      for await (const event of stream) {
        if (event.event_type === 'step.delta' && event.delta.type === 'text' && event.delta.text) {
          full += event.delta.text;
          onDelta(event.delta.text);
        }
      }
      return { text: full, model: plan.model };
    } catch (err) {
      lastError = err;
      if (key && isRateLimitError(err)) {
        keyCooldownUntil.set(key, Date.now() + 8000);
      }
      if (!isRetryableError(err) || attempt >= 1) {
        throw err;
      }
      await sleep(180 + Math.floor(Math.random() * 250));
    }
  }
  throw lastError ?? new Error('Luồng dịch bị gián đoạn.');
}

export function getPipelineStatus() {
  return {
    configuredKeys: collectApiKeys().length,
    activeWorkers,
    queuedTasks: queue.length,
    cache: ramCache.stats,
  };
}
