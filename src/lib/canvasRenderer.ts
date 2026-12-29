import type { OcrTextRegion } from '../../shared/types';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return [255, 255, 255];
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ];
}

function luminance(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function median(values: number[]): number {
  if (!values.length) return 255;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/**
 * Samples the true background color from a narrow perimeter band just outside the text box,
 * avoiding stray stroke pixels from the glyphs themselves.
 */
function samplePerimeterBgColor(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  canvasW: number,
  canvasH: number,
  fallbackHex?: string,
): { hex: string; r: number; g: number; b: number } {
  const pad = 4;
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];

  const samplePixel = (px: number, py: number) => {
    const cx = clamp(Math.round(px), 0, canvasW - 1);
    const cy = clamp(Math.round(py), 0, canvasH - 1);
    const d = ctx.getImageData(cx, cy, 1, 1).data;
    rs.push(d[0]);
    gs.push(d[1]);
    bs.push(d[2]);
  };

  const stepX = Math.max(4, Math.floor(w / 10));
  const stepY = Math.max(4, Math.floor(h / 6));

  for (let px = x; px <= x + w; px += stepX) {
    samplePixel(px, y - pad);
    samplePixel(px, y + h + pad);
  }
  for (let py = y; py <= y + h; py += stepY) {
    samplePixel(x - pad, py);
    samplePixel(x + w + pad, py);
  }

  if (rs.length >= 4) {
    const mr = median(rs);
    const mg = median(gs);
    const mb = median(bs);
    return { hex: rgbToHex(mr, mg, mb), r: mr, g: mg, b: mb };
  }

  const [fr, fg, fb] = hexToRgb(fallbackHex || '#FFFFFF');
  return { hex: rgbToHex(fr, fg, fb), r: fr, g: fg, b: fb };
}

function wrapTextToLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const paragraphs = text.split(/\n+/);
  const lines: string[] = [];

  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) continue;
    let current = words[0];
    for (let i = 1; i < words.length; i += 1) {
      const candidate = `${current} ${words[i]}`;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        lines.push(current);
        current = words[i];
      }
    }
    lines.push(current);
  }
  return lines;
}

/**
 * Renders the translated image onto a canvas with clean background erasing:
 * - Zero black overlay boxes
 * - Zero blue borders or frames
 * - Zero drop shadows
 * - Real perimeter color sampling + slight expansion to sweep old glyph remnants
 */
export function renderCleanTranslatedCanvas(
  img: HTMLImageElement,
  regions: OcrTextRegion[],
  options?: {
    maxDimension?: number;
    hideOriginalOnly?: boolean;
  },
): HTMLCanvasElement {
  const maxDim = options?.maxDimension ?? 2200;
  const naturalW = img.naturalWidth || img.width || 1280;
  const naturalH = img.naturalHeight || img.height || 720;
  const scale = Math.min(1, maxDim / Math.max(naturalW, naturalH));
  const width = Math.max(1, Math.round(naturalW * scale));
  const height = Math.max(1, Math.round(naturalH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return canvas;

  // Draw crisp original frame preserving 100% of photos, logos, and diagrams
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, width, height);

  if (options?.hideOriginalOnly) {
    return canvas;
  }

  for (const region of regions) {
    if (!region.translated?.trim()) continue;
    const [ymin, xmin, ymax, xmax] = region.box;
    const x = (xmin / 1000) * width;
    const y = (ymin / 1000) * height;
    const w = Math.max(16, ((xmax - xmin) / 1000) * width);
    const h = Math.max(12, ((ymax - ymin) / 1000) * height);

    // Sample true background color right around this text region
    const bg = samplePerimeterBgColor(ctx, x, y, w, h, width, height, region.bgColor);

    // Gently expand erase rectangle to sweep away descenders/ascenders of old glyphs
    const expandX = Math.min(8, Math.max(2, w * 0.025));
    const expandY = Math.min(6, Math.max(2, h * 0.08));
    const ex = clamp(x - expandX, 0, width);
    const ey = clamp(y - expandY, 0, height);
    const ew = clamp(w + expandX * 2, 1, width - ex);
    const eh = clamp(h + expandY * 2, 1, height - ey);

    // Solid clean fill — NO dark overlay, NO border, NO box shadow
    ctx.fillStyle = bg.hex;
    ctx.fillRect(ex, ey, ew, eh);

    // Ensure high legibility by checking contrast against sampled background
    const [tr, tg, tb] = hexToRgb(region.textColor || '#111827');
    const bgLum = luminance(bg.r, bg.g, bg.b);
    const txtLum = luminance(tr, tg, tb);
    const contrastDelta = Math.abs(bgLum - txtLum);
    const finalTextColor =
      contrastDelta < 65 ? (bgLum > 140 ? '#111827' : '#F8FAFC') : region.textColor || '#111827';

    const weight = region.fontWeight === 'bold' ? '700' : '400';
    const italic = region.fontStyle === 'italic' ? 'italic ' : '';
    const align = region.align || 'left';

    // Adaptive font sizing so translated text fits cleanly inside original bounds
    const maxAllowedFont = clamp(h * 0.82 * (region.fontScale ?? 1), 10, 72);
    const minFont = Math.max(9, Math.min(11, h * 0.45));
    let fontSize = maxAllowedFont;
    let lines: string[] = [];

    const innerW = Math.max(12, w * 1.02);
    while (fontSize >= minFont) {
      ctx.font = `${italic}${weight} ${fontSize}px "Be Vietnam Pro", "Plus Jakarta Sans", system-ui, sans-serif`;
      lines = wrapTextToLines(ctx, region.translated.trim(), innerW);
      const lineHeight = fontSize * 1.18;
      if (lines.length * lineHeight <= h + expandY * 2 + 2) {
        break;
      }
      fontSize -= 1;
    }

    ctx.fillStyle = finalTextColor;
    ctx.textBaseline = 'middle';
    ctx.textAlign = align;
    ctx.font = `${italic}${weight} ${fontSize}px "Be Vietnam Pro", "Plus Jakarta Sans", system-ui, sans-serif`;

    const lineHeight = fontSize * 1.18;
    const totalBlockH = lines.length * lineHeight;
    let drawY = y + h / 2 - totalBlockH / 2 + lineHeight / 2;

    const anchorX = align === 'center' ? x + w / 2 : align === 'right' ? x + w : x;

    for (const line of lines) {
      ctx.fillText(line, anchorX, drawY);
      drawY += lineHeight;
    }
  }

  return canvas;
}

/**
 * Computes fast viewport perceptual diff ratio (0..1) on downscaled grayscale thumbnails
 * to detect scroll/slide changes in Scroll-Sync Live Presentation mode without flickering.
 */
export function computeFrameDiffRatio(prev: Uint8ClampedArray | null, curr: Uint8ClampedArray): number {
  if (!prev || prev.length !== curr.length) return 1;
  let changed = 0;
  const totalPixels = curr.length / 4;
  for (let i = 0; i < curr.length; i += 16) {
    const lumA = 0.3 * prev[i] + 0.59 * prev[i + 1] + 0.11 * prev[i + 2];
    const lumB = 0.3 * curr[i] + 0.59 * curr[i + 1] + 0.11 * curr[i + 2];
    if (Math.abs(lumA - lumB) > 22) changed += 1;
  }
  return changed / Math.max(1, totalPixels / 4);
}
