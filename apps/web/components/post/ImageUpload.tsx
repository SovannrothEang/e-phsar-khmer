import { useRef } from "react";
import { useTranslations } from "next-intl";
import { Upload, X } from "lucide-react";
import { signUpload, type UploadSignFn } from "@/actions/files";
import { toast } from "@/components/ui/sonner";
import DbImage from "@/components/common/DbImage";
import {
  LISTING_UPLOAD_ACCEPT,
  MAX_SOURCE_BYTES,
  UPLOAD_ACCEPT,
  resolveListingUploadMime,
  resolveUploadMime,
} from "@/lib/upload";
import {
  IMMUTABLE_CACHE_CONTROL,
  prepareImageForUpload,
} from "@/lib/upload-image";

/**
 * Drag/drop + click photo picker. Signs a Supabase upload via a
 * `/files/sign` server action — admin session by default; pass
 * `signFn={signUploadUser}` for the user session — then uploads the bytes
 * directly to the signed URL. Reports the public URL through `onUploaded`
 * and/or the full `{ url, path }` pair through `onSigned` (the storage path
 * is required when creating a listing).
 *
 * The heading and cap come from the subcategory's own `field_schema` via the
 * post form: the jobs forms declare a single "Logo" slot (`max: 1`) while
 * every other photo-bearing form declares 8, so neither is a constant here.
 *
 * In edit mode `existing` carries the photos already on the listing: they are
 * shown first (the first one is the cover), count toward `max`, and removing
 * one only drops it from the payload — the backend deletes the object after a
 * successful save.
 */
export default function ImageUpload({
  images,
  onChange,
  onUploaded,
  signFn = signUpload,
  onSigned,
  existing,
  onRemoveExisting,
  onSignedRemoved,
  title = "Photos",
  max = 8,
  listingOriginal = false,
}: {
  images: File[];
  onChange: (files: File[]) => void;
  onUploaded?: (url: string) => void;
  signFn?: UploadSignFn;
  onSigned?: (photo: { url: string; path: string }) => void;
  /** Photos already on the listing (edit mode), rendered before the new ones. */
  existing?: { id?: string; url: string; path: string }[];
  onRemoveExisting?: (photo: {
    id?: string;
    url: string;
    path: string;
  }) => void;
  /** A newly picked file removed again — drop its uploaded photo with it. */
  onSignedRemoved?: (photo: { url: string; path: string }) => void;
  /** Bold heading above the dropzone (the schema's `photos` label). */
  title?: string;
  /** How many photos this subcategory accepts (the schema's `photos.max`). */
  max?: number;
  /**
   * Listing photos upload the original bytes to the private staging bucket,
   * not a browser-prepared WebP. The worker derives every public surface, and
   * the local object URL stays the clean preview.
   */
  listingOriginal?: boolean;
}) {
  const t = useTranslations("PostForm");
  const inputRef = useRef<HTMLInputElement>(null);
  // Files upload as soon as they are picked. Keep each signed pair so removing
  // the file before save also removes it from the submit payload — otherwise a
  // removed photo silently posts anyway.
  const signedByFile = useRef(new Map<File, { url: string; path: string }>());
  const existingPhotos = existing ?? [];
  const total = existingPhotos.length + images.length;

  const resolveMime = listingOriginal
    ? resolveListingUploadMime
    : resolveUploadMime;

  const uploadOne = async (file: File) => {
    const mime = resolveMime(file);
    if (!mime) return;
    let uploadFile = file;
    let uploadMime = mime;
    if (!listingOriginal) {
      // Other surfaces keep the browser-side cap and WebP re-encode. A listing
      // original is uploaded untouched: the worker is the one that derives the
      // card/mobile/detail sizes and strips metadata.
      const prepared = await prepareImageForUpload(file);
      uploadFile = prepared.file;
      uploadMime = prepared.mime;
    }
    const signed = await signFn(uploadFile.name, "listing");
    if (!signed.success) {
      toast.error(signed.error);
      return;
    }
    const res = await fetch(signed.data.signedUrl, {
      method: "PUT",
      body: uploadFile,
      headers: {
        "Content-Type": uploadMime,
        "Cache-Control": listingOriginal
          ? // A pristine original in a private bucket must not be cached by
            // a shared cache; the owner preview is a local object URL.
            "private, max-age=0, no-store"
          : IMMUTABLE_CACHE_CONTROL,
      },
    });
    if (res.ok) {
      const photo = { url: signed.data.publicUrl, path: signed.data.path };
      signedByFile.current.set(file, photo);
      if (!listingOriginal) onUploaded?.(photo.url);
      onSigned?.(photo);
    } else toast.error(t("uploadFailed"));
  };

  const addFiles = (picked: File[]) => {
    if (picked.some((f) => resolveMime(f) === null)) {
      toast.error(t("unsupportedType"));
    }
    if (picked.some((f) => f.size > MAX_SOURCE_BYTES)) {
      toast.error(t("fileTooLarge", { max: MAX_SOURCE_BYTES / (1024 * 1024) }));
    }
    const room = Math.max(0, max - total);
    const accepted = picked
      .filter((f) => resolveMime(f) !== null && f.size <= MAX_SOURCE_BYTES)
      .slice(0, room);
    if (accepted.length === 0) return;
    onChange([...images, ...accepted]);
    void Promise.all(accepted.map(uploadOne));
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    addFiles(Array.from(e.dataTransfer.files));
  };

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    addFiles(Array.from(e.target.files ?? []));
  };

  const remove = (i: number) => {
    const file = images[i];
    const signed = file ? signedByFile.current.get(file) : undefined;
    if (file) signedByFile.current.delete(file);
    if (signed) onSignedRemoved?.(signed);
    onChange(images.filter((_, idx) => idx !== i));
  };

  return (
    <div>
      <div className="flex justify-between items-center mb-2">
        <label className="type-card-heading text-foreground">{title}</label>
        <span className="type-meta text-muted-foreground">
          {t("maxPhotos", { count: total, max })}
        </span>
      </div>

      {total > 0 && (
        <div className="flex flex-wrap gap-2 mb-3">
          {existingPhotos.map((photo, i) => (
            <div
              key={photo.id ?? photo.url}
              className="relative w-20 h-20 rounded-lg overflow-hidden border border-border group"
            >
              <DbImage
                src={photo.url}
                alt=""
                width={80}
                height={80}
                className="w-full h-full object-cover"
                fallback={<span className="block h-full w-full bg-muted" />}
              />
              {onRemoveExisting && (
                <button
                  type="button"
                  onClick={() => onRemoveExisting(photo)}
                  className="absolute top-1 right-1 w-5 h-5 rounded-sm bg-black/60 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
              {i === 0 && (
                <span className="absolute bottom-0 left-0 right-0 bg-[#00a0e9] text-white type-discount text-center py-0.5">
                  {t("cover")}
                </span>
              )}
            </div>
          ))}
          {images.map((f, i) => (
            <div
              key={i}
              className="relative w-20 h-20 rounded-lg overflow-hidden border border-border group"
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- client-side object URL preview */}
              <img
                src={URL.createObjectURL(f)}
                alt=""
                className="w-full h-full object-cover"
              />
              <button
                type="button"
                onClick={() => remove(i)}
                className="absolute top-1 right-1 w-5 h-5 rounded-sm bg-black/60 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
              >
                <X className="w-3 h-3" />
              </button>
              {existingPhotos.length === 0 && i === 0 && (
                <span className="absolute bottom-0 left-0 right-0 bg-[#00a0e9] text-white type-discount text-center py-0.5">
                  {t("cover")}
                </span>
              )}
            </div>
          ))}
          {total < max && (
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="w-20 h-20 rounded-sm border-2 border-dashed border-muted flex items-center justify-center text-muted-foreground hover:border-[#00a0e9] hover:text-[#00a0e9] transition-colors"
            >
              +
            </button>
          )}
        </div>
      )}

      {total === 0 && (
        <div
          onDrop={handleDrop}
          onDragOver={(e) => e.preventDefault()}
          onClick={() => inputRef.current?.click()}
          className="border-2 border-dashed border-border bg-muted rounded-sm p-12 flex flex-col items-center gap-2 cursor-pointer hover:border-[#00a0e9] hover:bg-sky-500/10 transition-all"
        >
          <Upload className="w-10 h-10 text-[#00a0e9]" />
          <p className="type-body-sm text-muted-foreground">
            {t("dropTitle")}{" "}
            <span className="text-[#00a0e9] font-semibold underline">
              {t("browse")}
            </span>
          </p>
          <p className="type-meta text-muted-foreground">{t("supported")}</p>
        </div>
      )}

      <input
        ref={inputRef}
        type="file"
        multiple
        accept={listingOriginal ? LISTING_UPLOAD_ACCEPT : UPLOAD_ACCEPT}
        className="hidden"
        onChange={handleFile}
      />
    </div>
  );
}
