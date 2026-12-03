import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { SupabaseService } from '../common/supabase/supabase.service';
import { declaredTypeMatches, sniffImageType } from './image-sniff';

/** Upload scopes namespaced per user (`{scope}/{userId}/…`). */
export const USER_SCOPES = [
  'listing',
  'avatar',
  'cover',
  'chat',
  'report',
] as const;

/** Catalog scopes — shared folders that only staff may write or delete. */
export const STAFF_SCOPES = [
  'category',
  'subcategory',
  'brand',
  'model',
  'product',
  'attribute',
  'advertisement',
] as const;

@Injectable()
export class FilesService {
  private readonly logger = new Logger(FilesService.name);

  constructor(
    private readonly supabaseService: SupabaseService,
    private readonly configService: ConfigService,
  ) {}

  private get defaultBucket(): string {
    return (
      this.configService.get<string>('supabase.storageBucket') ?? 'listings'
    );
  }

  private get originalBucket(): string {
    return (
      this.configService.get<string>('supabase.originalBucket') ??
      'listing-originals'
    );
  }

  /**
   * The bucket an upload scope signs into. Only the listing scope is private:
   * its bytes are the owner's clean original and must be processed into
   * watermarked derivatives before anything public exists.
   */
  bucketForScope(scope: string): string {
    return scope === 'listing' ? this.originalBucket : this.defaultBucket;
  }

  /** The bucket a stored object path belongs to. */
  bucketForPath(path: string): string {
    return path.startsWith('listing/')
      ? this.originalBucket
      : this.defaultBucket;
  }

  /**
   * True when `path` is a listing staging original for `userId`
   * (`listing/{userId}/…`). This is the only path shape the listing create/
   * update DTO accepts for a new photo; anything else is a client-supplied
   * public URL and is rejected.
   */
  isListingStagingPath(path: string, userId: string): boolean {
    return (
      typeof path === 'string' &&
      !path.split('/').includes('..') &&
      path.startsWith(`listing/${userId}/`)
    );
  }

  /**
   * True when `path` sits in one of `userId`'s own folders
   * (`listing/{id}/…`, `avatar/{id}/…`, `cover/{id}/…`, `chat/{id}/…`).
   * Rejects traversal segments outright so a prefix match can't be escaped.
   */
  isOwnedPath(path: string, userId: string): boolean {
    if (typeof path !== 'string' || path.split('/').includes('..')) {
      return false;
    }
    return USER_SCOPES.some((scope) => path.startsWith(`${scope}/${userId}/`));
  }

  /** The public URL an object at `path` in the default bucket is served from. */
  publicUrlFor(path: string): string {
    return this.supabaseService.getPublicUrl(this.defaultBucket, path).data
      .publicUrl;
  }

  buildObjectPath(userId: string, scope: string, filename: string): string {
    const safe = this.safeName(filename);
    return `${scope}/${userId}/${randomUUID()}-${safe}`;
  }

  async uploadPublic(
    bucket: string,
    folder: string,
    file: Express.Multer.File,
  ): Promise<{ url: string; path: string }> {
    this.validateImage(file);
    const path = this.buildObjectPath('public', folder, file.originalname);
    const { error } = await this.supabaseService.uploadObject(
      bucket,
      path,
      file.buffer,
      file.mimetype,
    );
    if (error) throw new ForbiddenException('Upload failed');
    const { data } = this.supabaseService.getPublicUrl(bucket, path);
    return { url: data.publicUrl, path };
  }

  async createSignedUploadUrl(
    bucket: string,
    folder: string,
    filename: string,
  ): Promise<{
    signedUrl: string;
    path: string;
    token: string;
    publicUrl: string;
  }> {
    const path = `${folder}/${randomUUID()}-${this.safeName(filename)}`;
    const { data, error } = await this.supabaseService.createSignedUploadUrl(
      bucket,
      path,
    );
    if (error || !data)
      throw new ForbiddenException('Failed to create signed upload URL');
    // A private bucket has no public URL. Returning '' makes it explicit to
    // the client that it must persist the staging path, not a URL.
    const publicUrl =
      bucket === this.defaultBucket
        ? this.supabaseService.getPublicUrl(bucket, path).data.publicUrl
        : '';
    return {
      signedUrl: data.signedUrl,
      path,
      token: data.token,
      publicUrl,
    };
  }

  async createSignedDownloadUrl(
    bucket: string,
    path: string,
    expiresIn = 3600,
  ): Promise<{ url: string }> {
    const { data, error } = await this.supabaseService.createSignedUrl(
      bucket,
      path,
      expiresIn,
    );
    if (error || !data)
      throw new ForbiddenException('Failed to create signed URL');
    return { url: data.signedUrl };
  }

  /**
   * Short-lived signed URLs for private listing originals, keyed by object
   * path. One storage round trip per owner page; a failure leaves the map
   * empty so the owner falls back to the public derivative instead of the
   * whole read failing.
   */
  async signedOriginalUrls(
    paths: ReadonlyArray<string | null>,
    expiresIn = 300,
  ): Promise<Map<string, string>> {
    const unique = [...new Set(paths.filter((p): p is string => !!p))];
    if (unique.length === 0) return new Map();
    const { data, error } = await this.supabaseService.createSignedUrls(
      this.originalBucket,
      unique,
      expiresIn,
    );
    if (error || !data) {
      this.logger.warn(
        `Failed to sign ${unique.length} listing original(s): ${this.errorMessage(error)}`,
      );
      return new Map();
    }
    const signed = new Map<string, string>();
    data.forEach((entry, index) => {
      const path = entry.path ?? unique[index];
      if (path && entry.signedUrl) signed.set(path, entry.signedUrl);
    });
    return signed;
  }

  /** Download a private staging original (the worker validates its bytes). */
  async downloadOriginal(
    path: string,
  ): Promise<{ data: Buffer | null; error: unknown }> {
    return this.supabaseService.downloadObject(this.originalBucket, path);
  }

  /** Object size in the private bucket, or null when it does not exist. */
  async originalSize(path: string): Promise<number | null> {
    const { data, error } = await this.supabaseService.objectInfo(
      this.originalBucket,
      path,
    );
    if (error || !data) return null;
    return typeof data.size === 'number' ? data.size : null;
  }

  /** Write a generated derivative to the public bucket and return its URL. */
  async uploadDerivative(
    path: string,
    buffer: Buffer,
  ): Promise<{ url: string; path: string }> {
    const { error } = await this.supabaseService.uploadObject(
      this.defaultBucket,
      path,
      buffer,
      'image/webp',
    );
    if (error) throw new ForbiddenException('Derivative upload failed');
    return {
      url: this.supabaseService.getPublicUrl(this.defaultBucket, path).data
        .publicUrl,
      path,
    };
  }

  /**
   * Delete every stored object a listing photo owns: the private original and
   * the three public derivatives. Legacy rows have only `path`/`url`.
   */
  async removeListingPhotoObjects(photo: {
    originalPath: string | null;
    cardPath: string | null;
    mobilePath: string | null;
    path: string | null;
  }): Promise<void> {
    const publicPaths = [photo.cardPath, photo.mobilePath, photo.path].filter(
      (p): p is string => !!p,
    );
    await this.remove(this.defaultBucket, publicPaths);
    if (photo.originalPath) {
      await this.remove(this.originalBucket, [photo.originalPath]);
    }
  }

  async remove(bucket: string, paths: string[]): Promise<void> {
    if (paths.length === 0) return;
    const { error } = await this.supabaseService.removeObjects(bucket, paths);
    if (error) {
      // supabase-js resolves with { data, error } — it does not throw. Log the
      // failure so orphaned objects are visible instead of silently dropped.
      this.logger.warn(
        `Failed to remove ${paths.length} object(s) from bucket "${bucket}": ${this.errorMessage(error)}`,
      );
    }
  }

  /**
   * Best-effort cleanup of the storage object backing a public URL. Derives the
   * object path from the URL (only matches URLs pointing into the default
   * bucket), silently skips non-storage values (e.g. "/placeholder.svg"), and
   * never throws, so a Supabase hiccup never fails a DB operation. Failures are
   * logged. Used by admin services when an icon/image leaves the DB (entity
   * delete or replace).
   */
  async removeByPublicUrl(publicUrl: string | null): Promise<void> {
    if (!publicUrl) return;
    const bucket = this.defaultBucket;
    const objectPath = this.pathFromPublicUrl(publicUrl);
    if (objectPath === null) {
      if (publicUrl.startsWith('http')) {
        // A stored http URL that is not in our public bucket can never be
        // removed here — surface it so it can be traced back to its source.
        this.logger.warn(
          `Stored URL is not in the "${bucket}" public bucket; cannot clean up: ${publicUrl}`,
        );
      }
      return;
    }
    if (!objectPath) return;
    await this.remove(bucket, [objectPath]);
  }

  /** Object path inside the default bucket, or null for a non-bucket URL. */
  private pathFromPublicUrl(publicUrl: string): string | null {
    const marker = `/object/public/${this.defaultBucket}/`;
    const idx = publicUrl.indexOf(marker);
    if (idx === -1) return null;
    return this.decodeObjectPath(publicUrl.slice(idx + marker.length));
  }

  /** Strips query params (e.g. Supabase cache-busting tokens) and URI-decodes the object path. */
  private decodeObjectPath(raw: string): string {
    const withoutQuery = raw.split('?')[0];
    try {
      return decodeURIComponent(withoutQuery);
    } catch {
      // Malformed percent-encoding — fall back to the raw path so cleanup
      // still attempts (and logs) a best-effort removal.
      return withoutQuery;
    }
  }

  private errorMessage(error: unknown): string {
    return typeof error === 'object' && error !== null && 'message' in error
      ? String((error as { message: unknown }).message)
      : String(error);
  }

  private validateImage(file: Express.Multer.File | undefined) {
    if (!file) throw new BadRequestException('A file is required');
    // Raster formats only — an SVG served from the public bucket can carry
    // script, which `image/*` would let through.
    if (!/^image\/(jpeg|png|webp|gif|avif)$/.test(file.mimetype)) {
      throw new BadRequestException('Only image files are allowed');
    }
    if (file.size > 5 * 1024 * 1024) {
      throw new BadRequestException('File size must not exceed 5MB');
    }
    // The header above is what the client *claimed*. The bytes are what land
    // in a public bucket, so they get the last word: a text file renamed .png
    // and sent as `image/png` is rejected here (2026-11-04).
    const sniffed = sniffImageType(file.buffer);
    if (!sniffed || !declaredTypeMatches(file.mimetype, sniffed)) {
      throw new BadRequestException('File content is not a supported image');
    }
  }

  private safeName(name: string): string {
    return name.replace(/[^a-zA-Z0-9.\-_]/g, '_');
  }

  /** Public URL for an object path in the default bucket (DB paths → admin cells). */
  getPublicUrl(path: string): string {
    return this.supabaseService.getPublicUrl(this.defaultBucket, path).data
      .publicUrl;
  }

  getDefaultBucket() {
    return this.defaultBucket;
  }
}
