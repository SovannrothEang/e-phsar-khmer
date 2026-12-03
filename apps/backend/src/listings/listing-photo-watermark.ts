import sharp from 'sharp';
import {
  LISTING_PHOTO_SIZES,
  WATERMARK_FONT_FAMILY,
  WATERMARK_FONT_RATIO,
  WATERMARK_HEIGHT_FONT_RATIO,
  WATERMARK_MIN_FONT_SIZE,
  WATERMARK_WIDTH_BUDGET,
  type ListingPhotoSurface,
} from './listing-photos.constants';
import type { DerivativeOutput } from './listing-photo-rules';

/**
 * The ONE line shown on every public listing photo: the canonical profile URL
 * without its scheme. The example shape is `www.localhost.com/user1`; there is
 * deliberately no second `@username` line.
 */
export function watermarkText(
  publicSiteUrl: string,
  username: string | null | undefined,
): string {
  const fallback = publicSiteUrl
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');
  let host = fallback;
  try {
    host = new URL(publicSiteUrl).host || fallback;
  } catch {
    // A non-absolute value still yields a readable line rather than throwing
    // inside the worker.
  }
  const handle = username?.trim();
  return handle ? `${host}/${handle}` : host;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * librsvg does not implement `textLength`, so measure the glyphs themselves:
 * render the line into a transparent canvas and read the non-transparent
 * bounding box. This keeps Khmer shaping correct and does not trust a
 * per-character width estimate.
 */
async function renderedTextWidth(
  text: string,
  fontSize: number,
): Promise<number> {
  const canvasWidth = Math.min(
    16_000,
    Math.max(64, Math.ceil([...text].length * fontSize * 3) + 40),
  );
  const canvasHeight = Math.ceil(fontSize * 3);
  const svg = `<svg width="${canvasWidth}" height="${canvasHeight}" xmlns="http://www.w3.org/2000/svg">
    <text x="0" y="${fontSize * 1.5}" font-family="${WATERMARK_FONT_FAMILY}"
      font-size="${fontSize}" font-weight="400" fill="#fff">${escapeXml(text)}</text>
  </svg>`;
  const { data, info } = await sharp(Buffer.from(svg))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  let minX = canvasWidth;
  let maxX = -1;
  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      if (data[(y * info.width + x) * info.channels + 3] > 12) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
    }
  }
  return maxX < 0 ? 0 : maxX - minX + 1;
}

/** Shorten a too-long handle at the minimum size, keeping one visible line. */
async function truncateLine(
  text: string,
  fontSize: number,
  widthBudget: number,
): Promise<string> {
  if ((await renderedTextWidth(text, fontSize)) <= widthBudget) return text;
  const chars = [...text];
  let low = 0;
  let high = chars.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    const candidate = `${chars.slice(0, middle).join('')}…`;
    if ((await renderedTextWidth(candidate, fontSize)) <= widthBudget) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  return low === 0 ? '' : `${chars.slice(0, low).join('')}…`;
}

/** Scale to the width budget, or truncate when even the minimum size won't fit. */
async function fitWatermarkLine(
  text: string,
  size: number,
  widthBudget: number,
): Promise<{ line: string; fontSize: number }> {
  let line = text;
  for (let attempt = 0; attempt < 4; attempt++) {
    const measured = await renderedTextWidth(line, size);
    if (measured <= widthBudget) return { line, fontSize: size };
    const scaled = Math.max(1, Math.floor((size * widthBudget) / measured));
    const floor = Math.min(WATERMARK_MIN_FONT_SIZE, size);
    if (scaled >= floor) {
      size = scaled;
      continue;
    }
    size = floor;
    line = await truncateLine(text, size, widthBudget);
    return { line, fontSize: size };
  }
  return { line, fontSize: size };
}

/**
 * A single centered line: normal-weight white fill with a very soft shadow for
 * legibility on both the car's dark body and the bright sky. No rectangle,
 * pill, background, or stroke.
 */
export async function buildWatermarkSvg(input: {
  width: number;
  height: number;
  text: string;
  surface: ListingPhotoSurface;
}): Promise<string> {
  const { width, height, text, surface } = input;
  const widthBudget = width * WATERMARK_WIDTH_BUDGET;
  const baseFont = Math.min(
    Math.max(1, Math.round(width * WATERMARK_FONT_RATIO[surface])),
    Math.max(1, Math.floor(height * WATERMARK_HEIGHT_FONT_RATIO)),
  );
  const fitted = await fitWatermarkLine(text, baseFont, widthBudget);
  const baseline = Math.round(height / 2 + fitted.fontSize * 0.35);
  return `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <filter id="wm-shadow" x="-20%" y="-20%" width="140%" height="140%">
        <feDropShadow dx="0" dy="0.5" stdDeviation="1.1"
          flood-color="#000" flood-opacity="0.30"/>
      </filter>
    </defs>
    <text x="${width / 2}" y="${baseline}" text-anchor="middle"
      font-family="${WATERMARK_FONT_FAMILY}" font-size="${fitted.fontSize}"
      font-weight="400" fill="#fff" filter="url(#wm-shadow)">${escapeXml(fitted.line)}</text>
  </svg>`;
}

/**
 * Auto-orient, cap the long side for the surface, render the one-line watermark
 * and encode WebP. No metadata is carried over: `.webp()` without
 * `withMetadata()` drops EXIF/GPS.
 */
export async function renderWatermarkedDerivative(
  input: Buffer,
  surface: ListingPhotoSurface,
  text: string,
): Promise<DerivativeOutput> {
  const size = LISTING_PHOTO_SIZES[surface];
  const resized = await sharp(input)
    .rotate()
    .resize({
      width: size,
      height: size,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .toBuffer({ resolveWithObject: true });

  const width = resized.info.width;
  const height = resized.info.height;
  const svg = await buildWatermarkSvg({ width, height, text, surface });
  const buffer = await sharp(resized.data)
    .composite([{ input: Buffer.from(svg), blend: 'over' }])
    .webp({ quality: 85, effort: 4 })
    .toBuffer();

  return { buffer, width, height };
}
