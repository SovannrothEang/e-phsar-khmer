import type { SniffedImageType } from '../files/image-sniff';
import {
  LISTING_PHOTO_FORMATS,
  LISTING_PHOTO_SNIFFED_TYPES,
  MIN_LISTING_PHOTO_SIDE,
  WATERMARK_VERSION,
  type ListingPhotoFormat,
} from './listing-photos.constants';
import type { ListingPhotoStatus } from '../db/schema/listings.schema';

/** The magic-byte type must be one the pipeline can decode. */
export function isAcceptedListingPhotoType(
  type: SniffedImageType | null,
): type is SniffedImageType {
  return (
    type !== null &&
    (LISTING_PHOTO_SNIFFED_TYPES as readonly string[]).includes(type)
  );
}

export function isAcceptedListingPhotoFormat(
  format: string | undefined,
): format is ListingPhotoFormat {
  return (
    format !== undefined &&
    (LISTING_PHOTO_FORMATS as readonly string[]).includes(format)
  );
}

/**
 * The decode-time checks, after the magic-byte type passed. Returns the reason
 * a listing photo is refused, or null when it is usable.
 */
export function inspectListingImage(info: {
  format?: string;
  width?: number;
  height?: number;
  pages?: number;
}): string | null {
  if ((info.pages ?? 1) > 1) {
    return 'Animated images are not allowed for listing photos';
  }
  if (!isAcceptedListingPhotoFormat(info.format)) {
    return `Unsupported image format: ${info.format ?? 'unknown'}`;
  }
  if (
    !info.width ||
    !info.height ||
    info.width < MIN_LISTING_PHOTO_SIDE ||
    info.height < MIN_LISTING_PHOTO_SIDE
  ) {
    return `Photo must be at least ${MIN_LISTING_PHOTO_SIDE}x${MIN_LISTING_PHOTO_SIDE} pixels`;
  }
  return null;
}

/**
 * Whether the worker should process this row. `legacy` rows are grandfathered
 * and a `ready` row at the current watermark version is already the end state,
 * so the job is idempotent by photo id.
 */
export function shouldProcessPhoto(photo: {
  status: ListingPhotoStatus;
  watermarkVersion: number | null;
  originalPath: string | null;
}): boolean {
  if (photo.status === 'legacy') return false;
  if (
    photo.status === 'ready' &&
    photo.watermarkVersion === WATERMARK_VERSION
  ) {
    return false;
  }
  return !!photo.originalPath;
}

export function canRetryPhoto(status: ListingPhotoStatus): boolean {
  return status === 'failed';
}

export interface DerivativeOutput {
  buffer: Buffer;
  width: number;
  height: number;
}

export interface DerivativeSet {
  card: DerivativeOutput;
  mobile: DerivativeOutput;
  detail: DerivativeOutput;
}

/** The update payload a successful process writes. */
export function readyPhotoFields(
  derivatives: DerivativeSet,
  urls: { card: string; mobile: string; detail: string },
  paths: { card: string; mobile: string; detail: string },
  attempts: number,
  now = new Date(),
) {
  return {
    status: 'ready' as const,
    url: urls.detail,
    path: paths.detail,
    cardUrl: urls.card,
    cardPath: paths.card,
    mobileUrl: urls.mobile,
    mobilePath: paths.mobile,
    width: derivatives.detail.width,
    height: derivatives.detail.height,
    bytes: derivatives.detail.buffer.length,
    format: 'webp',
    watermarkVersion: WATERMARK_VERSION,
    attempts,
    error: null,
    processedAt: now,
  };
}

/** The update payload a failed process writes. */
export function failedPhotoFields(
  error: unknown,
  attempts: number,
  now = new Date(),
) {
  const message = error instanceof Error ? error.message : String(error);
  return {
    status: 'failed' as const,
    attempts,
    error: message.slice(0, 500),
    processedAt: now,
  };
}
