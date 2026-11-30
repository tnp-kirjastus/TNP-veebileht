// Impordipakettide (ZIP + lahtised failid) puhas faililoogika —
// eraldatud server-action'itest, et seda saaks ühiktestidega katta.

export type ImportFileKind = "image" | "pdf" | "doc" | "sheet";

export const IMPORT_IMAGE_EXTS = ["jpg", "jpeg", "png", "webp", "avif", "tif", "tiff"] as const;
export const IMPORT_ASSET_EXTS = ["pdf", "doc", "docx", "xlsx"] as const;

/** Üleslaaditavad lahtised failid + pakend (zip). */
export const UPLOAD_ALLOWED_EXT_RE = /^(zip|jpe?g|png|webp|pdf|docx?|xlsx)$/;

export function fileExt(name: string): string {
  return (name.split(".").pop() ?? "").toLowerCase();
}

/** Millist laadi fail on: image → kaanepildi konveier; pdf/doc/xlsx → toote lisamaterjal. */
export function classifyImportFile(name: string): ImportFileKind | null {
  const ext = fileExt(name);
  if ((IMPORT_IMAGE_EXTS as readonly string[]).includes(ext)) return "image";
  if (ext === "pdf") return "pdf";
  if (ext === "doc" || ext === "docx") return "doc";
  if (ext === "xlsx") return "sheet";
  return null;
}

/** Failinimi ilma kauta ja laiendita — ISBN-sobituse alus ("9789916178942.pdf" → "9789916178942"). */
export function assetFileStem(name: string): string {
  const base = name.replace(/\\/g, "/").split("/").pop() ?? name;
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(0, dot) : base;
}

export interface AssetEntry {
  buffer: Buffer;
  name: string;
  kind: ImportFileKind;
  ambiguous: boolean;
}

/**
 * Sobitab toote (SKU/ISBN) kõik lisamaterjalid (PDF, Word, XLSX) —
 * failinime tüvi peab olema ISBN-10 või ISBN-13 kujul toote SKU-st.
 */
export function matchAssetEntries(
  sku: string,
  isbn13: string | null,
  entries: Map<string, AssetEntry>,
): { matched: AssetEntry[]; ambiguous: boolean } {
  const stems = new Set([sku]);
  if (isbn13) stems.add(isbn13);
  const matched: AssetEntry[] = [];
  let ambiguous = false;
  for (const entry of entries.values()) {
    if (entry.kind === "image") continue;
    if (!stems.has(assetFileStem(entry.name))) continue;
    if (entry.ambiguous) ambiguous = true;
    matched.push(entry);
  }
  return { matched, ambiguous };
}

export const ASSET_CONTENT_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

/** product-assets bucket'i objektivõti: <ISBN>/<failinimi> (madaldatud, teeohutu). */
export function assetObjectKey(isbn: string, fileName: string): string {
  const safeIsbn = isbn.replace(/[^A-Za-z0-9._-]/g, "_");
  const safeName = (fileName.replace(/\\/g, "/").split("/").pop() ?? fileName)
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, "_");
  return `${safeIsbn}/${safeName}`;
}
