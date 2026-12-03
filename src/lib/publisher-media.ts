import "server-only";

import { createHash } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  detectSignatureFromFile,
  generateObjectKey,
  isbn10To13,
  processImage,
  processImageSet,
  removeUnreferencedObject,
  uploadCover,
} from "@/lib/media";

// Kirjastuse avalik meediakataloog. Failinimed on ISBN-põhised:
//   <ISBN>.JPG      → kaanepilt
//   <ISBN>_1.jpg    → galerii 1. lisapilt, _2, _3 ...
// Laiendite suurtähed erinevad failiti (JPG vs jpg), seega proovitakse mõlemat.
const DEFAULT_MEDIA_BASE_URL = "https://tnp.ee/tooted/meedia";
const BUCKET = "covers";
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const MAX_GALLERY_IMAGES = 30;
const GALLERY_MISS_LIMIT = 2;
const PROBE_TIMEOUT_MS = 10_000;
const DOWNLOAD_TIMEOUT_MS = 30_000;

const COVER_EXTS = ["jpg", "JPG", "jpeg", "png", "webp"] as const;
const GALLERY_EXTS = ["jpg", "JPG", "png"] as const;

export function normalizeMediaIsbn(value: string): string {
  return String(value).replace(/[^0-9X]/gi, "").toUpperCase();
}

/** ISBN-13 (978…) → ISBN-10; muude prefiksite puhul null. */
export function isbn13To10(value: string): string | null {
  const isbn = normalizeMediaIsbn(value);
  if (!/^978\d{10}$/.test(isbn)) return null;
  const core = isbn.slice(3, 12);
  const sum = [...core].reduce((total, digit, index) => total + Number(digit) * (10 - index), 0);
  const check = (11 - (sum % 11)) % 11;
  return `${core}${check === 10 ? "X" : check}`;
}

/** Kõik mõistlikud ISBN-kujud, mille all meediafail võib olla salvestatud. */
export function mediaIsbnVariants(sku: string): string[] {
  const isbn = normalizeMediaIsbn(sku);
  if (!isbn) return [];
  const variants = [isbn];
  const isbn13 = isbn10To13(isbn);
  if (isbn13) variants.push(isbn13);
  const isbn10 = isbn13To10(isbn);
  if (isbn10) variants.push(isbn10);
  return [...new Set(variants)];
}

export function coverCandidateNames(isbn: string): string[] {
  return COVER_EXTS.map((ext) => `${isbn}.${ext}`);
}

export function galleryCandidateNames(isbn: string, index: number): string[] {
  return GALLERY_EXTS.map((ext) => `${isbn}_${index}.${ext}`);
}

interface MediaSource {
  url: string;
  filename: string;
}

function mediaBaseUrl(): string {
  return (process.env.PUBLISHER_MEDIA_BASE_URL || DEFAULT_MEDIA_BASE_URL).replace(/\/+$/, "");
}

async function probeFile(filename: string): Promise<MediaSource | null> {
  const url = `${mediaBaseUrl()}/${filename}`;
  const response = await fetch(url, {
    method: "HEAD",
    headers: { "user-agent": "tnp-store-media-sync" },
    signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
  });
  if (response.status === 404 || response.status === 403) return null;
  if (!response.ok) throw new Error(`${url} → HTTP ${response.status}`);

  const sizeHeader = response.headers.get("content-length");
  const size = sizeHeader ? Number(sizeHeader) : null;
  if (size !== null && size > MAX_FILE_BYTES) {
    throw new Error(`${url} on liiga suur (${size} baiti, max ${MAX_FILE_BYTES})`);
  }
  return { url, filename };
}

async function probeCover(isbns: string[]): Promise<MediaSource | null> {
  for (const isbn of isbns) {
    for (const filename of coverCandidateNames(isbn)) {
      const hit = await probeFile(filename);
      if (hit) return hit;
    }
  }
  return null;
}

async function probeGallery(isbns: string[]): Promise<MediaSource[]> {
  for (const isbn of isbns) {
    const found: MediaSource[] = [];
    let misses = 0;
    for (let index = 1; index <= MAX_GALLERY_IMAGES && misses < GALLERY_MISS_LIMIT; index++) {
      let hit: MediaSource | null = null;
      for (const filename of galleryCandidateNames(isbn, index)) {
        hit = await probeFile(filename);
        if (hit) break;
      }
      if (hit) {
        found.push(hit);
        misses = 0;
      } else {
        misses++;
      }
    }
    if (found.length > 0) return found;
  }
  return [];
}

async function downloadSource(source: MediaSource): Promise<Buffer> {
  const response = await fetch(source.url, {
    headers: { "user-agent": "tnp-store-media-sync" },
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`${source.url} → HTTP ${response.status}`);

  const declared = Number(response.headers.get("content-length"));
  if (declared && declared > MAX_FILE_BYTES) {
    throw new Error(`${source.url} on liiga suur (${declared} baiti)`);
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.byteLength > MAX_FILE_BYTES) {
    throw new Error(`${source.url} on liiga suur (${buffer.byteLength} baiti)`);
  }
  if (!detectSignatureFromFile(buffer)) {
    throw new Error(`${source.filename} ei ole lubatud pildivorming`);
  }
  return buffer;
}

export interface MediaSyncResult {
  cover: "created" | "exists" | "missing";
  gallery: "created" | "exists" | "missing";
  galleryCount: number;
  galleryFailed: number;
}

/**
 * Otsib ühe toote kaanepildi ja galerii /meedia kataloogist ning salvestab
 * puuduva osa. Olemasolevat kaant ega galeriid ei kirjutata üle.
 */
export async function syncProductMedia(
  productId: string,
  db: ReturnType<typeof createAdminClient> = createAdminClient(),
): Promise<MediaSyncResult> {
  const { data: product, error } = (await db
    .schema("commerce")
    .from("products")
    .select("id,sku,cover_image")
    .eq("id", productId)
    .maybeSingle()) as {
    data: { id: string; sku: string; cover_image: string | null } | null;
    error: { message: string } | null;
  };
  if (error) throw new Error(error.message);
  if (!product) throw new Error(`Toodet ei leitud: ${productId}`);

  const { data: existingImages, error: imagesError } = await db
    .schema("commerce")
    .from("product_images")
    .select("url")
    .eq("product_id", productId);
  if (imagesError) throw new Error(imagesError.message);

  const result: MediaSyncResult = {
    cover: product.cover_image ? "exists" : "missing",
    gallery: (existingImages ?? []).length > 0 ? "exists" : "missing",
    galleryCount: 0,
    galleryFailed: 0,
  };
  if (product.cover_image && result.gallery === "exists") return result;

  const isbns = mediaIsbnVariants(product.sku);
  if (isbns.length === 0) throw new Error(`ISBN puudub: ${product.sku}`);

  if (!product.cover_image) {
    const cover = await probeCover(isbns);
    if (cover) {
      const buffer = await downloadSource(cover);
      const { full, variants } = await processImageSet(buffer);
      const hash = createHash("sha256").update(full.buffer).digest("hex");
      const objectKey = generateObjectKey(productId, hash);
      await uploadCover(full.buffer, productId, hash, variants);

      // Ainult tühja veergu kirjutame — samal ajal tehtud admini upload jääb alles.
      const { data: updated, error: updateError } = await db
        .schema("commerce")
        .from("products")
        .update({ cover_image: objectKey, updated_at: new Date().toISOString() })
        .eq("id", productId)
        .is("cover_image", null)
        .select("id");
      if (updateError) {
        await removeUnreferencedObject(objectKey);
        throw new Error(updateError.message);
      }
      if (!updated || updated.length === 0) {
        await removeUnreferencedObject(objectKey);
      } else {
        result.cover = "created";
      }
    }
  }

  if (result.gallery === "missing") {
    const gallery = await probeGallery(isbns);
    if (gallery.length > 0) {
      const keys: string[] = [];
      for (const source of gallery) {
        try {
          const buffer = await downloadSource(source);
          const processed = await processImage(buffer);
          const hash = createHash("sha256").update(processed.buffer).digest("hex");
          const objectKey = `products/${productId}/gallery/${hash}.webp`;
          const { error: uploadError } = await db.storage.from(BUCKET).upload(objectKey, processed.buffer, {
            contentType: "image/webp",
            cacheControl: "public, max-age=31536000, immutable",
            upsert: true,
          });
          if (uploadError) throw new Error(uploadError.message);
          keys.push(objectKey);
        } catch (err) {
          result.galleryFailed++;
          console.error("media sync: galeriipildi töötlemine ebaõnnestus", source.url, err);
        }
      }
      if (keys.length === 0) throw new Error("Galeriipiltide töötlemine ebaõnnestus");

      const rows = keys.map((url, index) => ({
        product_id: productId,
        url,
        sort_order: index + 1,
      }));
      const { error: insertError } = await db.schema("commerce").from("product_images").insert(rows);
      if (insertError) throw new Error(insertError.message);
      result.gallery = "created";
      result.galleryCount = keys.length;
    }
  }

  return result;
}

