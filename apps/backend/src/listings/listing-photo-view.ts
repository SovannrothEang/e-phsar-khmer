import type {
  ListingPhotoRow,
  ListingPhotoView,
} from '../db/schema/listings.schema';

/** Statuses the public marketplace may render. */
export const PUBLIC_LISTING_PHOTO_STATUSES = ['ready', 'legacy'] as const;

export function isPublicListingPhoto(photo: ListingPhotoRow): boolean {
  return photo.status === 'ready' || photo.status === 'legacy';
}

/**
 * The public projection. It keeps the derivative URLs but strips the private
 * staging path and the processing error, so a public response can never point
 * at an original even by accident.
 */
export function toPublicListingPhoto(photo: ListingPhotoRow): ListingPhotoView {
  return {
    ...photo,
    originalPath: null,
    error: null,
    originalUrl: null,
  };
}

/**
 * Attach owner-only signed original URLs. Photos without an original (legacy
 * rows) are returned untouched, so their public URL stays the fallback.
 */
export function attachOriginalUrls(
  photos: ListingPhotoRow[],
  signed: Map<string, string>,
): ListingPhotoView[] {
  return photos.map((photo) =>
    photo.originalPath
      ? { ...photo, originalUrl: signed.get(photo.originalPath) ?? null }
      : photo,
  );
}
