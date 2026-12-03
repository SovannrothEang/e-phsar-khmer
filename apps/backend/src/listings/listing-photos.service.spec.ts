import sharp from 'sharp';
import type { ListingPhotoRow } from '../db/schema/listings.schema';
import { WATERMARK_VERSION } from './listing-photos.constants';
import { ListingPhotosService } from './listing-photos.service';

function photo(overrides: Partial<ListingPhotoRow>): ListingPhotoRow {
  return {
    id: 'p1',
    listingId: 'l1',
    url: null,
    path: null,
    originalPath: 'listing/u1/one.jpg',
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
    error: null,
    processedAt: null,
    status: 'processing',
    sort: 0,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  };
}

function setup(rowPhoto: ListingPhotoRow) {
  const db = {
    select: jest.fn(() => ({
      from: () => ({
        innerJoin: () => ({
          leftJoin: () => ({
            where: () => ({
              limit: () =>
                Promise.resolve([
                  { photo: rowPhoto, ownerId: 'u1', username: 'user1' },
                ]),
            }),
          }),
        }),
      }),
    })),
    update: jest.fn(),
  };
  const files = {
    downloadOriginal: jest.fn(),
    originalSize: jest.fn(),
    uploadDerivative: jest.fn(),
    removeByPublicUrl: jest.fn(),
  };
  const queue = { add: jest.fn() };
  const config = { get: jest.fn(() => 'https://phsarkhmer.com') };
  const service = new ListingPhotosService(
    db as never,
    files as never,
    config as never,
    queue as never,
  );
  return { service, db, files };
}

describe('ListingPhotosService.process idempotency', () => {
  it('does not touch storage for a ready row at the current watermark version', async () => {
    const { service, db, files } = setup(
      photo({
        status: 'ready',
        watermarkVersion: WATERMARK_VERSION,
        url: 'https://cdn/detail.webp',
      }),
    );

    await service.process('p1');

    expect(files.downloadOriginal).not.toHaveBeenCalled();
    expect(db.update).not.toHaveBeenCalled();
  });

  it('does not touch storage for a legacy row', async () => {
    const { service, db, files } = setup(
      photo({
        status: 'legacy',
        originalPath: null,
        url: 'https://cdn/legacy.jpg',
      }),
    );

    await service.process('p1');

    expect(files.downloadOriginal).not.toHaveBeenCalled();
    expect(db.update).not.toHaveBeenCalled();
  });

  it('does nothing when the row is gone', async () => {
    const db = {
      select: jest.fn(() => ({
        from: () => ({
          innerJoin: () => ({
            leftJoin: () => ({
              where: () => ({ limit: () => Promise.resolve([]) }),
            }),
          }),
        }),
      })),
      update: jest.fn(),
    };
    const files = { downloadOriginal: jest.fn() };
    const service = new ListingPhotosService(
      db as never,
      files as never,
      { get: () => 'https://phsarkhmer.com' } as never,
      { add: jest.fn() } as never,
    );

    await service.process('missing');

    expect(files.downloadOriginal).not.toHaveBeenCalled();
    expect(db.update).not.toHaveBeenCalled();
  });

  it('reprocesses an older ready row into versioned objects and drops the old ones', async () => {
    const old = photo({
      status: 'ready',
      watermarkVersion: WATERMARK_VERSION - 1,
      url: 'https://cdn/old-detail.webp',
      cardUrl: 'https://cdn/old-card.webp',
      mobileUrl: 'https://cdn/old-mobile.webp',
    });
    const set = jest.fn().mockReturnValue({
      where: jest.fn().mockResolvedValue([]),
    });
    const db = {
      select: jest.fn(() => ({
        from: () => ({
          innerJoin: () => ({
            leftJoin: () => ({
              where: () => ({
                limit: () =>
                  Promise.resolve([
                    { photo: old, ownerId: 'u1', username: 'user1' },
                  ]),
              }),
            }),
          }),
        }),
      })),
      update: jest.fn(() => ({ set })),
    };
    const original = await sharp({
      create: { width: 240, height: 200, channels: 3, background: '#fff' },
    })
      .png()
      .toBuffer();
    const files = {
      originalSize: jest.fn().mockResolvedValue(original.length),
      downloadOriginal: jest.fn().mockResolvedValue({ data: original }),
      uploadDerivative: jest.fn((path: string) => ({
        url: `https://cdn/${path}`,
        path,
      })),
      removeByPublicUrl: jest.fn().mockResolvedValue(undefined),
    };
    const service = new ListingPhotosService(
      db as never,
      files as never,
      { get: () => 'https://phsarkhmer.com' } as never,
      { add: jest.fn() } as never,
    );

    await service.process(old.id);

    const paths = files.uploadDerivative.mock.calls.map(([path]) => path);
    expect(
      paths.every((path) => path.includes(`-v${WATERMARK_VERSION}-`)),
    ).toBe(true);
    expect(set).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'ready', path: paths[2] }),
    );
    expect(
      files.removeByPublicUrl.mock.calls.map(([url]: [string]) => url),
    ).toEqual([
      'https://cdn/old-card.webp',
      'https://cdn/old-mobile.webp',
      'https://cdn/old-detail.webp',
    ]);
  });
});
