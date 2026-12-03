/** BullMQ queue that turns private listing originals into public derivatives. */
export const LISTING_PHOTOS_QUEUE = 'listing-photos';
export const LISTING_PHOTOS_JOB = 'process-listing-photo';

/**
 * Bumped whenever the watermark, sizes or encoding change. A `ready` row at an
 * older version is reprocessed; `legacy` rows never are. The version is also
 * part of the derivative object names, so a reprocessed photo gets a new URL.
 */
export const WATERMARK_VERSION = 3;

/** Surface-specific long-side caps. */
export const LISTING_PHOTO_SIZES = {
  card: 400,
  mobile: 720,
  detail: 1600,
} as const;

export type ListingPhotoSurface = keyof typeof LISTING_PHOTO_SIZES;

/** Font size as a fraction of the derivative's long side. */
export const WATERMARK_FONT_RATIO: Record<ListingPhotoSurface, number> = {
  card: 0.026,
  mobile: 0.018,
  detail: 0.012,
};

/** Never go below this, except on an extreme panorama (height cap wins). */
export const WATERMARK_MIN_FONT_SIZE = 8;

/** Leave this fraction of the width for the single text line. */
export const WATERMARK_WIDTH_BUDGET = 0.92;

/** Keep the line small relative to very short derivatives too. */
export const WATERMARK_HEIGHT_FONT_RATIO = 0.18;

export const WATERMARK_FONT_FAMILY = 'Noto Sans Khmer, Noto Sans, sans-serif';

/** A listing photo must have both sides at least this large. */
export const MIN_LISTING_PHOTO_SIDE = 200;

/** Refuse before decoding anything bigger; the client caps at 10 MB. */
export const MAX_LISTING_ORIGINAL_BYTES = 15 * 1024 * 1024;

/**
 * Formats the worker will decode. GIF is allowed as a still image, but an
 * animated GIF is rejected by the page-count check. AVIF/HEIC/HEIF/DNG are
 * rejected — the first is slow and memory-hungry in sharp 0.34, the others
 * are not decodable in this image.
 */
export const LISTING_PHOTO_FORMATS = ['jpeg', 'png', 'webp', 'gif'] as const;
export type ListingPhotoFormat = (typeof LISTING_PHOTO_FORMATS)[number];

/** The MIME types `sniffImageType` may return for an accepted listing photo. */
export const LISTING_PHOTO_SNIFFED_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
] as const;
