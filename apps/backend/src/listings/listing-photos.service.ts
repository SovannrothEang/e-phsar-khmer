import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { and, eq, inArray, ne } from 'drizzle-orm';
import { DRIZZLE } from '../db/drizzle.provider';
import type { DbClient } from '../db/drizzle.provider';
import {
  listingPhotos,
  listings,
  type ListingPhotoRow,
} from '../db/schema/listings.schema';
import { users } from '../db/schema/users.schema';
import { FilesService } from '../files/files.service';
import { sniffImageType } from '../files/image-sniff';
import sharp from 'sharp';
import {
  LISTING_PHOTOS_JOB,
  LISTING_PHOTOS_QUEUE,
  MAX_LISTING_ORIGINAL_BYTES,
  WATERMARK_VERSION,
  type ListingPhotoSurface,
} from './listing-photos.constants';
import {
  canRetryPhoto,
  failedPhotoFields,
  inspectListingImage,
  isAcceptedListingPhotoType,
  readyPhotoFields,
  shouldProcessPhoto,
  type DerivativeSet,
} from './listing-photo-rules';
import {
  renderWatermarkedDerivative,
  watermarkText,
} from './listing-photo-watermark';

/**
 * Owns the listing-photo watermark pipeline: enqueue (API side) and process
 * (worker side). `process` is idempotent by photo id — a `ready` row at the
 * current watermark version and a `legacy` row both return without touching
 * storage.
 */
@Injectable()
export class ListingPhotosService {
  private readonly logger = new Logger(ListingPhotosService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DbClient,
    private readonly filesService: FilesService,
    private readonly configService: ConfigService,
    @InjectQueue(LISTING_PHOTOS_QUEUE)
    private readonly queue: Queue<{ photoId: string }>,
  ) {}

  async enqueue(photoId: string): Promise<void> {
    await this.queue.add(
      LISTING_PHOTOS_JOB,
      { photoId },
      {
        attempts: 3,
        backoff: { type: 'exponential', delay: 5_000 },
      },
    );
  }

  /**
   * Queue every new row. A queue failure is recorded on the row instead of
   * failing the already-committed listing save; the owner can retry it.
   */
  async enqueueMany(photoIds: string[]): Promise<void> {
    if (photoIds.length === 0) return;
    const results = await Promise.allSettled(
      photoIds.map((photoId) => this.enqueue(photoId)),
    );
    const failed = photoIds.filter(
      (_, index) => results[index].status === 'rejected',
    );
    if (failed.length === 0) return;

    this.logger.warn(
      `Could not enqueue ${failed.length} listing photo(s); marking them failed`,
    );
    await this.db
      .update(listingPhotos)
      .set({
        status: 'failed',
        error: 'Could not enqueue photo processing',
        processedAt: new Date(),
      })
      .where(inArray(listingPhotos.id, failed));
  }

  /** Owner retry of a failed photo. Re-enqueues and returns the `processing` row. */
  async retry(
    userId: string,
    listingId: string,
    photoId: string,
  ): Promise<ListingPhotoRow> {
    const [row] = await this.db
      .select({ photo: listingPhotos, ownerId: listings.userId })
      .from(listingPhotos)
      .innerJoin(listings, eq(listings.id, listingPhotos.listingId))
      .where(
        and(
          eq(listingPhotos.id, photoId),
          eq(listingPhotos.listingId, listingId),
        ),
      )
      .limit(1);
    if (!row || row.ownerId !== userId) {
      throw new NotFoundException('Listing photo not found');
    }
    if (!canRetryPhoto(row.photo.status)) {
      throw new BadRequestException({
        code: 'PHOTO_NOT_FAILED',
        message: 'Only a failed photo can be retried.',
      });
    }

    const [updated] = await this.db
      .update(listingPhotos)
      .set({ status: 'processing', error: null, processedAt: null })
      .where(eq(listingPhotos.id, photoId))
      .returning();

    try {
      await this.enqueue(photoId);
    } catch (err) {
      await this.db
        .update(listingPhotos)
        .set(failedPhotoFields(err, updated.attempts))
        .where(eq(listingPhotos.id, photoId));
      throw err;
    }
    return updated;
  }

  /**
   * Worker entry point. Loads the row, validates the real original bytes,
   * writes card/mobile/detail WebP derivatives and records `ready` or
   * `failed` with the attempt count.
   */
  async process(photoId: string): Promise<void> {
    const [row] = await this.db
      .select({
        photo: listingPhotos,
        ownerId: listings.userId,
        username: users.username,
      })
      .from(listingPhotos)
      .innerJoin(listings, eq(listings.id, listingPhotos.listingId))
      .leftJoin(users, eq(users.id, listings.userId))
      .where(eq(listingPhotos.id, photoId))
      .limit(1);
    if (!row) return;

    const photo = row.photo;
    if (!shouldProcessPhoto(photo)) return;

    const attempts = photo.attempts + 1;
    await this.db
      .update(listingPhotos)
      .set({ status: 'processing', attempts, error: null })
      .where(eq(listingPhotos.id, photoId));

    try {
      const originalPath = photo.originalPath;
      if (!originalPath) {
        throw new Error('The private original is missing');
      }

      const size = await this.filesService.originalSize(originalPath);
      if (size !== null && size > MAX_LISTING_ORIGINAL_BYTES) {
        throw new Error('The original photo exceeds the listing size limit');
      }

      const { data } = await this.filesService.downloadOriginal(originalPath);
      if (!data || data.length === 0) {
        throw new Error('The private original could not be downloaded');
      }
      if (data.length > MAX_LISTING_ORIGINAL_BYTES) {
        throw new Error('The original photo exceeds the listing size limit');
      }

      const sniffed = sniffImageType(data);
      if (!isAcceptedListingPhotoType(sniffed)) {
        throw new Error('Unsupported photo format');
      }
      const metadata = await sharp(data).metadata();
      const rejection = inspectListingImage({
        format: metadata.format,
        width: metadata.width,
        height: metadata.height,
        pages: metadata.pages,
      });
      if (rejection) throw new Error(rejection);

      const text = watermarkText(
        this.configService.get<string>('publicSiteUrl') ?? '',
        row.username,
      );
      const derivatives = await this.renderAll(data, text);

      const base = `listing/${row.ownerId}/${photo.id}-v${WATERMARK_VERSION}`;
      const paths = {
        card: `${base}-card.webp`,
        mobile: `${base}-mobile.webp`,
        detail: `${base}-detail.webp`,
      };
      const [card, mobile, detail] = await Promise.all([
        this.filesService.uploadDerivative(paths.card, derivatives.card.buffer),
        this.filesService.uploadDerivative(
          paths.mobile,
          derivatives.mobile.buffer,
        ),
        this.filesService.uploadDerivative(
          paths.detail,
          derivatives.detail.buffer,
        ),
      ]);

      const urls = { card: card.url, mobile: mobile.url, detail: detail.url };
      await this.db
        .update(listingPhotos)
        .set(readyPhotoFields(derivatives, urls, paths, attempts))
        .where(eq(listingPhotos.id, photoId));

      // Reprocessed rows keep their old derivative objects until the new URLs
      // are committed. Removing them is best-effort and never deletes the
      // private original.
      const currentUrls = new Set(Object.values(urls));
      for (const oldUrl of [photo.cardUrl, photo.mobileUrl, photo.url]) {
        if (oldUrl && !currentUrls.has(oldUrl)) {
          await this.filesService.removeByPublicUrl(oldUrl);
        }
      }
    } catch (err) {
      await this.db
        .update(listingPhotos)
        .set(failedPhotoFields(err, attempts))
        // A concurrent run that already reached `ready` wins.
        .where(
          and(eq(listingPhotos.id, photoId), ne(listingPhotos.status, 'ready')),
        );
      this.logger.warn(
        `Listing photo ${photoId} failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  private async renderAll(input: Buffer, text: string): Promise<DerivativeSet> {
    const render = (surface: ListingPhotoSurface) =>
      renderWatermarkedDerivative(input, surface, text);
    return {
      card: await render('card'),
      mobile: await render('mobile'),
      detail: await render('detail'),
    };
  }
}
