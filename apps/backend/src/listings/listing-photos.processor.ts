import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import {
  LISTING_PHOTOS_JOB,
  LISTING_PHOTOS_QUEUE,
} from './listing-photos.constants';
import { ListingPhotosService } from './listing-photos.service';

/** BullMQ worker for listing originals → public watermarked derivatives. */
@Processor(LISTING_PHOTOS_QUEUE)
export class ListingPhotosProcessor extends WorkerHost {
  constructor(private readonly listingPhotos: ListingPhotosService) {
    super();
  }

  async process(job: Job<{ photoId?: string }>): Promise<void> {
    if (job.name !== LISTING_PHOTOS_JOB || !job.data?.photoId) return;
    await this.listingPhotos.process(job.data.photoId);
  }
}
