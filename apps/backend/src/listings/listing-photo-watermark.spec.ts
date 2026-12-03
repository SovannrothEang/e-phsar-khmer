import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import type { ListingPhotoRow } from '../db/schema/listings.schema';
import { buildWatermarkSvg, watermarkText } from './listing-photo-watermark';
import {
  canRetryPhoto,
  failedPhotoFields,
  inspectListingImage,
  isAcceptedListingPhotoFormat,
  isAcceptedListingPhotoType,
  readyPhotoFields,
  shouldProcessPhoto,
} from './listing-photo-rules';
import {
  attachOriginalUrls,
  isPublicListingPhoto,
  toPublicListingPhoto,
} from './listing-photo-view';
import { WATERMARK_VERSION } from './listing-photos.constants';

describe('one-line listing watermark', () => {
  it('is the canonical profile URL without a scheme and without an @handle', () => {
    const text = watermarkText('https://www.localhost.com/', 'user1');
    expect(text).toBe('www.localhost.com/user1');
    expect(text).not.toContain('@');
  });

  it('falls back to the site origin when the owner has no username', () => {
    expect(watermarkText('https://phsarkhmer.com', null)).toBe(
      'phsarkhmer.com',
    );
  });

  it('renders one centered normal-weight line with no background or stroke', async () => {
    const svg = await buildWatermarkSvg({
      width: 720,
      height: 370,
      text: 'www.localhost.com/user1',
      surface: 'mobile',
    });
    expect(svg.match(/<text\b/g)).toHaveLength(1);
    expect(svg).toContain('www.localhost.com/user1');
    expect(svg).not.toContain('<rect');
    expect(svg).not.toContain('@user1');
    expect(svg).toContain('text-anchor="middle"');
    expect(svg).not.toContain('stroke');
    expect(svg).not.toContain('paint-order');
    expect(svg).not.toContain('font-weight="600"');
    expect(svg).toContain('font-weight="400"');
  });

  it('uses very small type at every surface', async () => {
    const sizes = { card: 11, mobile: 14, detail: 20 };
    for (const [surface, max] of Object.entries(sizes)) {
      const svg = await buildWatermarkSvg({
        width: surface === 'card' ? 400 : surface === 'mobile' ? 720 : 1600,
        height: surface === 'card' ? 206 : surface === 'mobile' ? 370 : 822,
        text: 'phsarkhmer.com/sakkunasuon3',
        surface: surface as 'card' | 'mobile' | 'detail',
      });
      const fontSize = Number(/font-size="(\d+)"/.exec(svg)?.[1]);
      expect(fontSize).toBeGreaterThan(0);
      expect(fontSize).toBeLessThanOrEqual(max);
    }
  });

  it('fits a 50-character username and a panorama without clipping', async () => {
    for (const [width, height, surface] of [
      [400, 206, 'card'],
      [1600, 80, 'detail'],
    ] as const) {
      const svg = await buildWatermarkSvg({
        width,
        height,
        text: `phsarkhmer.com/${'x'.repeat(50)}`,
        surface,
      });
      const { data, info } = await sharp(Buffer.from(svg))
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      let minX = width;
      let maxX = -1;
      let minY = height;
      let maxY = -1;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          if (data[(y * width + x) * info.channels + 3] > 12) {
            minX = Math.min(minX, x);
            maxX = Math.max(maxX, x);
            minY = Math.min(minY, y);
            maxY = Math.max(maxY, y);
          }
        }
      }
      expect(maxX).toBeLessThan(width);
      expect(minX).toBeGreaterThanOrEqual(0);
      expect(minY).toBeGreaterThanOrEqual(0);
      expect(maxY).toBeLessThan(height);
    }
  });
});

describe('listing photo format rules', () => {
  it.each(['image/jpeg', 'image/png', 'image/webp', 'image/gif'] as const)(
    'accepts sniffed %s',
    (type) => {
      expect(isAcceptedListingPhotoType(type)).toBe(true);
    },
  );

  it.each(['image/avif', null] as const)('rejects sniffed %s', (type) => {
    expect(isAcceptedListingPhotoType(type)).toBe(false);
  });

  it('rejects a HEIC/HEIF/DNG format reported by the decoder', () => {
    expect(isAcceptedListingPhotoFormat('heif')).toBe(false);
    expect(isAcceptedListingPhotoFormat('avif')).toBe(false);
    expect(isAcceptedListingPhotoFormat('dng')).toBe(false);
  });

  it('accepts a normal still image', () => {
    expect(
      inspectListingImage({
        format: 'jpeg',
        width: 2400,
        height: 1600,
        pages: 1,
      }),
    ).toBeNull();
  });

  it('rejects an animated GIF/WebP', () => {
    expect(
      inspectListingImage({
        format: 'gif',
        width: 970,
        height: 250,
        pages: 25,
      }),
    ).toContain('Animated');
    expect(
      inspectListingImage({
        format: 'webp',
        width: 970,
        height: 250,
        pages: 25,
      }),
    ).toContain('Animated');
  });

  it('rejects an image below the minimum side', () => {
    expect(
      inspectListingImage({
        format: 'png',
        width: 64,
        height: 43,
        pages: 1,
      }),
    ).toContain('200x200');
  });
});

describe('processing state, retry and idempotency', () => {
  it('processes a processing/failed row with an original', () => {
    expect(
      shouldProcessPhoto({
        status: 'processing',
        watermarkVersion: null,
        originalPath: 'listing/u/one.jpg',
      }),
    ).toBe(true);
    expect(
      shouldProcessPhoto({
        status: 'failed',
        watermarkVersion: null,
        originalPath: 'listing/u/one.jpg',
      }),
    ).toBe(true);
  });

  it('is idempotent: a ready row at the current version is a no-op', () => {
    expect(
      shouldProcessPhoto({
        status: 'ready',
        watermarkVersion: WATERMARK_VERSION,
        originalPath: 'listing/u/one.jpg',
      }),
    ).toBe(false);
  });

  it('reprocesses a ready row from an older watermark version', () => {
    expect(
      shouldProcessPhoto({
        status: 'ready',
        watermarkVersion: WATERMARK_VERSION - 1,
        originalPath: 'listing/u/one.jpg',
      }),
    ).toBe(true);
  });

  it('never processes legacy rows', () => {
    expect(
      shouldProcessPhoto({
        status: 'legacy',
        watermarkVersion: null,
        originalPath: null,
      }),
    ).toBe(false);
  });

  it('only retries failed photos', () => {
    expect(canRetryPhoto('failed')).toBe(true);
    expect(canRetryPhoto('processing')).toBe(false);
    expect(canRetryPhoto('ready')).toBe(false);
    expect(canRetryPhoto('legacy')).toBe(false);
  });

  it('writes ready with all three derivatives and the current version', () => {
    const derivatives = {
      card: { buffer: Buffer.from('c'), width: 400, height: 300 },
      mobile: { buffer: Buffer.from('m'), width: 720, height: 540 },
      detail: { buffer: Buffer.from('dd'), width: 1600, height: 1200 },
    };
    const fields = readyPhotoFields(
      derivatives,
      { card: 'c-url', mobile: 'm-url', detail: 'd-url' },
      { card: 'c-path', mobile: 'm-path', detail: 'd-path' },
      2,
      new Date('2026-01-01T00:00:00Z'),
    );
    expect(fields).toMatchObject({
      status: 'ready',
      url: 'd-url',
      path: 'd-path',
      cardUrl: 'c-url',
      mobileUrl: 'm-url',
      width: 1600,
      height: 1200,
      bytes: 2,
      format: 'webp',
      watermarkVersion: WATERMARK_VERSION,
      attempts: 2,
      error: null,
    });
  });

  it('writes failed with the error and attempt count', () => {
    expect(
      failedPhotoFields(new Error('Unsupported photo format'), 3),
    ).toMatchObject({
      status: 'failed',
      attempts: 3,
      error: 'Unsupported photo format',
    });
  });
});

function photo(overrides: Partial<ListingPhotoRow>): ListingPhotoRow {
  return {
    id: 'p1',
    listingId: 'l1',
    url: null,
    path: null,
    originalPath: 'listing/u/one.jpg',
    cardPath: null,
    cardUrl: null,
    mobilePath: null,
    mobileUrl: null,
    width: null,
    height: null,
    bytes: null,
    format: null,
    watermarkVersion: null,
    attempts: 0,
    error: 'secret storage detail',
    processedAt: null,
    status: 'processing',
    sort: 0,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  };
}

describe('owner/public photo selection', () => {
  it('public keeps only ready and legacy rows', () => {
    expect(isPublicListingPhoto(photo({ status: 'ready' }))).toBe(true);
    expect(isPublicListingPhoto(photo({ status: 'legacy' }))).toBe(true);
    expect(isPublicListingPhoto(photo({ status: 'processing' }))).toBe(false);
    expect(isPublicListingPhoto(photo({ status: 'failed' }))).toBe(false);
  });

  it('strips the private staging path and error from a public row', () => {
    const publicRow = toPublicListingPhoto(
      photo({ status: 'ready', url: 'https://cdn/detail.webp' }),
    );
    expect(publicRow.originalPath).toBeNull();
    expect(publicRow.error).toBeNull();
    expect(publicRow.originalUrl).toBeNull();
    expect(publicRow.url).toBe('https://cdn/detail.webp');
  });

  it('keeps a legacy row’s existing unwatermarked URL', () => {
    const legacy = toPublicListingPhoto(
      photo({
        status: 'legacy',
        originalPath: null,
        url: 'https://cdn/legacy.jpg',
        path: 'listing/u/legacy.jpg',
      }),
    );
    expect(legacy.status).toBe('legacy');
    expect(legacy.url).toBe('https://cdn/legacy.jpg');
    expect(legacy.originalPath).toBeNull();
  });

  it('attaches the signed original only where a private path exists', () => {
    const signed = new Map([['listing/u/one.jpg', 'https://signed/one']]);
    const [withOriginal, legacy] = attachOriginalUrls(
      [
        photo({ status: 'processing' }),
        photo({
          id: 'p2',
          status: 'legacy',
          originalPath: null,
          url: 'https://cdn/legacy.jpg',
        }),
      ],
      signed,
    );
    expect(withOriginal.originalUrl).toBe('https://signed/one');
    expect(legacy.originalUrl).toBeUndefined();
  });
});

describe('legacy migration', () => {
  it('grandfathers existing rows and defaults new rows to processing', () => {
    const sql = readFileSync(
      join(__dirname, '../../drizzle/migrations/0065_nasty_calypso.sql'),
      'utf8',
    );
    expect(sql).toContain(
      `"status" "listing_photo_status" DEFAULT 'legacy' NOT NULL`,
    );
    expect(sql).toContain(`ALTER COLUMN "status" SET DEFAULT 'processing'`);
    expect(sql).toContain(`'processing', 'ready', 'failed', 'legacy'`);
  });
});
