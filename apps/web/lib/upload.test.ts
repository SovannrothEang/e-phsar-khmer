import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MAX_SOURCE_BYTES,
  MAX_STORED_LONG_SIDE,
  shouldReencode,
  targetDimensions,
} from "./upload.ts";
import {
  detectWebpEncoding,
  prepareImageForUpload,
  withEncodedExtension,
} from "./upload-image.ts";

describe("targetDimensions", () => {
  it("caps the long side and keeps the aspect ratio", () => {
    assert.deepEqual(targetDimensions(4032, 3024), {
      width: MAX_STORED_LONG_SIDE,
      height: 1920,
    });
    assert.deepEqual(targetDimensions(3024, 4032), {
      width: 1920,
      height: MAX_STORED_LONG_SIDE,
    });
  });

  it("never upscales a small image", () => {
    assert.deepEqual(targetDimensions(400, 300), { width: 400, height: 300 });
    assert.deepEqual(targetDimensions(1, 1), { width: 1, height: 1 });
  });

  it("returns 0×0 for a dimension the browser could not read", () => {
    assert.deepEqual(targetDimensions(0, 300), { width: 0, height: 0 });
    assert.deepEqual(targetDimensions(Number.NaN, 300), {
      width: 0,
      height: 0,
    });
  });
});

describe("shouldReencode", () => {
  const small = { width: 1200, height: 800 };
  const large = { width: 4032, height: 3024 };

  it("re-encodes a big JPEG to WebP", () => {
    assert.equal(
      shouldReencode({ ...large, mime: "image/jpeg", canEncodeWebp: true }),
      true,
    );
  });

  it("leaves a small WebP alone — a second lossy pass only loses quality", () => {
    assert.equal(
      shouldReencode({ ...small, mime: "image/webp", canEncodeWebp: true }),
      false,
    );
  });

  it("still resizes an oversized WebP", () => {
    assert.equal(
      shouldReencode({ ...large, mime: "image/webp", canEncodeWebp: true }),
      true,
    );
  });

  it("never re-encodes when the browser cannot produce WebP", () => {
    assert.equal(
      shouldReencode({ ...large, mime: "image/png", canEncodeWebp: false }),
      false,
    );
  });

  it("keeps a JPEG inside the cap untouched — no re-encode for a file that fits", () => {
    assert.equal(
      shouldReencode({ ...small, mime: "image/jpeg", canEncodeWebp: true }),
      false,
    );
  });

  it("never re-encodes a GIF, at any size — a canvas only sees its first frame", () => {
    assert.equal(
      shouldReencode({ ...small, mime: "image/gif", canEncodeWebp: true }),
      false,
    );
    assert.equal(
      shouldReencode({ ...large, mime: "image/gif", canEncodeWebp: true }),
      false,
    );
  });
});

describe("MAX_SOURCE_BYTES", () => {
  it("is 10 MB — the picker rejects above it", () => {
    assert.equal(MAX_SOURCE_BYTES, 10 * 1024 * 1024);
  });
});

type SavedGlobals = {
  document: unknown;
  createImageBitmap: unknown;
};

/**
 * Stand in the browser bits `prepareImageForUpload` touches: a canvas whose
 * WebP answer is whatever `webpEncode` says, and a bitmap decoder with fixed
 * dimensions. The caller restores the previous globals in a `finally`.
 */
function stubBrowser(
  webpEncode: boolean,
  width: number,
  height: number,
): SavedGlobals {
  const previous: SavedGlobals = {
    document: (globalThis as { document?: unknown }).document,
    createImageBitmap: (globalThis as { createImageBitmap?: unknown })
      .createImageBitmap,
  };
  const canvas = {
    width: 0,
    height: 0,
    toDataURL: (type?: string) =>
      webpEncode && type === "image/webp"
        ? "data:image/webp;base64,AAAA"
        : "data:image/png;base64,AAAA",
    getContext: () => ({ drawImage: () => undefined }),
    toBlob: (callback: (blob: Blob | null) => void, type?: string) => {
      const actual =
        webpEncode && type === "image/webp" ? "image/webp" : "image/png";
      callback(new Blob([new Uint8Array([1, 2, 3])], { type: actual }));
    },
  };
  Object.assign(globalThis, {
    document: { createElement: () => canvas },
    createImageBitmap: async () => ({
      width,
      height,
      close: () => undefined,
    }),
  });
  return previous;
}

function restoreBrowser(previous: SavedGlobals): void {
  Object.assign(globalThis, previous);
}

const GIF_BYTES = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);

async function bytesOf(file: File): Promise<Uint8Array> {
  return new Uint8Array(await file.arrayBuffer());
}

describe("detectWebpEncoding", () => {
  it("reads the answer back from the probe instead of assuming it", () => {
    const yes = stubBrowser(true, 1, 1);
    try {
      assert.equal(detectWebpEncoding(), true);
    } finally {
      restoreBrowser(yes);
    }

    const no = stubBrowser(false, 1, 1);
    try {
      assert.equal(detectWebpEncoding(), false);
    } finally {
      restoreBrowser(no);
    }
  });

  it("answers false when there is no document (SSR)", () => {
    assert.equal(detectWebpEncoding(), false);
  });
});

describe("withEncodedExtension", () => {
  it("names the file after the bytes the encoder actually produced", () => {
    assert.equal(withEncodedExtension("photo.jpg", "image/png"), "photo.png");
    assert.equal(
      withEncodedExtension("photo.JPEG", "image/webp"),
      "photo.webp",
    );
    assert.equal(withEncodedExtension("photo", "image/png"), "photo.png");
  });

  it("keeps the name when the mime is not one we map", () => {
    assert.equal(withEncodedExtension("scan.heic", "image/heic"), "scan.heic");
  });
});

describe("prepareImageForUpload", () => {
  it("passes an animated GIF through untouched: same bytes, same name, same type", async () => {
    const previous = stubBrowser(true, 4032, 3024);
    try {
      const file = new File([GIF_BYTES], "spinner.gif", { type: "image/gif" });
      const prepared = await prepareImageForUpload(file);
      assert.equal(prepared.reencoded, false);
      assert.equal(prepared.file, file);
      assert.equal(prepared.file.name, "spinner.gif");
      assert.equal(prepared.file.type, "image/gif");
      assert.deepEqual(await bytesOf(prepared.file), GIF_BYTES);
    } finally {
      restoreBrowser(previous);
    }
  });

  it("honours the WebP feature detect: no re-encode when the browser cannot produce WebP", async () => {
    const previous = stubBrowser(false, 4032, 3024);
    try {
      const file = new File([JPEG_BYTES], "photo.jpg", { type: "image/jpeg" });
      const prepared = await prepareImageForUpload(file);
      assert.equal(prepared.reencoded, false);
      assert.equal(prepared.file, file);
      assert.equal(prepared.file.name, "photo.jpg");
      assert.deepEqual(await bytesOf(prepared.file), JPEG_BYTES);
    } finally {
      restoreBrowser(previous);
    }
  });

  it("does not re-encode a small JPEG — it keeps its own bytes and name", async () => {
    const previous = stubBrowser(true, 1200, 800);
    try {
      const file = new File([JPEG_BYTES], "photo.jpg", { type: "image/jpeg" });
      const prepared = await prepareImageForUpload(file);
      assert.equal(prepared.reencoded, false);
      assert.equal(prepared.file, file);
      assert.equal(prepared.file.name, "photo.jpg");
      assert.equal(prepared.file.type, "image/jpeg");
      assert.deepEqual(await bytesOf(prepared.file), JPEG_BYTES);
    } finally {
      restoreBrowser(previous);
    }
  });

  it("re-encodes an oversized JPEG to WebP when the browser can encode it", async () => {
    const previous = stubBrowser(true, 4032, 3024);
    try {
      const file = new File([JPEG_BYTES], "photo.jpg", { type: "image/jpeg" });
      const prepared = await prepareImageForUpload(file);
      assert.equal(prepared.reencoded, true);
      assert.equal(prepared.file.name, "photo.webp");
      assert.equal(prepared.file.type, "image/webp");
      assert.equal(prepared.mime, "image/webp");
    } finally {
      restoreBrowser(previous);
    }
  });
});
