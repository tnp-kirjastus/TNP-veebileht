"use server";

import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdminSession } from "@/lib/admin-auth";
import { sanitizeRichText } from "@/lib/sanitize";
import { audit } from "@/lib/audit";
import { getMediaInfo, processImageSet, uploadCover, generateObjectKey, isValidZipEntryPath, normalizeIsbn, isbn10To13 } from "@/lib/media";
import { createHash } from "node:crypto";
import { extractZip } from "@/lib/zip";
import { createArchiveUploadUrl, downloadArchive, deleteArchive } from "@/lib/import-archive";
import { slugify } from "@/lib/slugify";
import { parseEtDate, parseFlag, parseReleaseDate, parseTagList } from "@/lib/import-parse";
import { syncProductMedia } from "@/lib/publisher-media";
import {
  classifyImportFile,
  matchAssetEntries,
  assetObjectKey,
  assetFileStem,
  ASSET_CONTENT_TYPES,
  fileExt,
  type AssetEntry,
} from "@/lib/import-files";

const rowSchema = z.record(z.string(), z.any());
const uploadedFileSchema = z.object({
  path: z.string().regex(/^[0-9a-f-]{36}\.[a-z0-9]+$/),
  name: z.string().min(1).max(300),
});

const importSchema = z.object({
  rows: z.array(rowSchema),
  mode: z.enum(["full", "partial", "stock", "price"]),
  mapping: z.record(z.string(), z.string()),
  // Legacy: üks ZIP. Uus: files[] — mitu ZIP-i ja/või lahtiseid faile korraga.
  archivePath: z.string().regex(/^[0-9a-f-]{36}\.zip$/).optional(),
  files: z.array(uploadedFileSchema).max(50).optional(),
  // Automaatse töö tükid kasutavad sama paketti korduvalt → kustutame alles töö lõpus.
  keepFiles: z.boolean().optional(),
});

/**
 * Brauser palub signeeritud URL-i ja laeb faili (ZIP või lahtine pilt/PDF/doc)
 * otse Supabase Storage'isse — server action'i payload-piirang ei takista.
 */
export async function requestArchiveUpload(ext?: string): Promise<{ path: string; token: string }> {
  await requireAdminSession(["admin"]);
  return createArchiveUploadUrl(ext ?? "zip");
}

/** Nimekirjast eemaldatud (importimata jäänud) faili kustutamine Storage'ist. */
export async function discardArchive(path: string): Promise<{ ok: boolean }> {
  await requireAdminSession(["admin"]);
  await deleteArchive(path);
  return { ok: true };
}

type MediaStatus = "new" | "replace" | "unchanged" | "missing" | "ambiguous" | "invalid";

interface ImportResult {
  row: number;
  sku: string;
  title: string;
  status: "new" | "update" | "unchanged" | "conflict" | "invalid";
  changes: Array<{ field: string; before: unknown; after: unknown }>;
  errors: string[];
  media?: {
    status: MediaStatus;
    sourceFile: string | null;
    width: number | null;
    height: number | null;
    warning: string | null;
    validationError: string | null;
    willReplace: boolean;
  };
  /** Toote ISBN-ga sobitunud lisamaterjalid (PDF/doc/xlsx) failinimed. */
  assets?: string[];
}

const COVER_COLUMN_ALIASES = ["cover_file", "cover_url", "Pilt", "Toote Kaanepilt"];

// /meedia otsingu ajabudžet ja paralleelsus impordi ajal. Piir hoiab ära
// serverless-funktsiooni ajalimiidi ületamise; järgmine import jätkab puuduvast.
const MEDIA_SYNC_BUDGET_MS = 120_000;
const MEDIA_SYNC_CONCURRENCY = 4;
const MEDIA_LOOKUP_CHUNK = 200;

function parsePipeList(raw: string | undefined): string[] {
  if (!raw) return [];
  return String(raw).split("|").map((s) => s.trim()).filter(Boolean);
}

interface CampaignLookup {
  /** Väiketähtedega silt → kampaania. */
  byName: Map<string, { id: string; name: string }>;
  /** Toote id → kampaaniate id-d, millesse toode juba kuulub. */
  productCampaigns: Map<string, Set<string>>;
}

/**
 * SILDID veerg viitab `content.campaigns` kirjetele (silt = kampaania nimi).
 * Kampaaniad loetakse ette, et võrdlus näitaks, millised sildid on olemas ja
 * millised tuleb importimisel luua.
 */
async function loadCampaignLookup(
  db: ReturnType<typeof createAdminClient>,
): Promise<CampaignLookup> {
  const byName = new Map<string, { id: string; name: string }>();
  const productCampaigns = new Map<string, Set<string>>();

  const campaigns: Array<{ id: string; name_et: string }> = [];
  let cFrom = 0;
  while (true) {
    const { data } = await db.schema("content").from("campaigns").select("id,name_et").range(cFrom, cFrom + 999);
    if (!data || data.length === 0) break;
    campaigns.push(...(data as Array<{ id: string; name_et: string }>));
    if (data.length < 1000) break;
    cFrom += 1000;
  }
  for (const c of campaigns) {
    const name = String(c.name_et ?? "").trim();
    if (name) byName.set(name.toLowerCase(), { id: String(c.id), name });
  }

  let cpFrom = 0;
  while (true) {
    const { data } = await db.schema("content").from("campaign_products").select("campaign_id,product_id").range(cpFrom, cpFrom + 999);
    if (!data || data.length === 0) break;
    for (const cp of data as Array<{ campaign_id: string; product_id: string }>) {
      const pid = String(cp.product_id);
      if (!productCampaigns.has(pid)) productCampaigns.set(pid, new Set());
      productCampaigns.get(pid)!.add(String(cp.campaign_id));
    }
    if (data.length < 1000) break;
    cpFrom += 1000;
  }

  return { byName, productCampaigns };
}

/**
 * SILDID kirjapiltide kontroll: "LEIUNURK", "Leiunurk" ja "LEIUNURK " on
 * sisuliselt sama silt. Ilma hoiatuseta jäävad need tabelis erinevalt
 * kirjutatuks (ja tühikute erinevuse korral tekib isegi eraldi kampaania).
 */
function tagSpellingWarnings(
  rows: Array<Record<string, unknown>>,
  tagField: string,
  lookup: CampaignLookup,
): string[] {
  const variants = new Map<string, Set<string>>();
  const add = (key: string, label: string) => {
    if (!variants.has(key)) variants.set(key, new Set());
    variants.get(key)!.add(label);
  };
  for (const row of rows) {
    for (const tag of parseTagList(row[tagField])) {
      const key = tag.toLowerCase().replace(/\s+/g, " ");
      add(key, tag);
      const existing = lookup.byName.get(tag.trim().toLowerCase());
      if (existing) add(key, existing.name);
    }
  }
  const warnings: string[] = [];
  for (const names of variants.values()) {
    if (names.size < 2) continue;
    warnings.push(
      `Sama sildi erinev kirjapilt: ${[...names].map((n) => `"${n}"`).join(", ")}. Kasuta kõikjal ühtset nime.`,
    );
  }
  return warnings;
}

/** Leiab sildi nime järgi kampaania; kui puudub, loob selle (püsikampaania ilma kuupäevadeta). */
async function ensureCampaign(
  db: ReturnType<typeof createAdminClient>,
  lookup: CampaignLookup,
  name: string,
): Promise<string | null> {
  const key = name.trim().toLowerCase();
  const found = lookup.byName.get(key);
  if (found) return found.id;

  const base = slugify(name).slice(0, 180) || "silt";
  let slug = base;
  for (let i = 2; ; i += 1) {
    const { data, error } = await db
      .schema("content")
      .from("campaigns")
      .insert({ name_et: name.trim(), slug, is_active: true })
      .select("id")
      .single();
    if (!error) {
      const id = String(data.id);
      lookup.byName.set(key, { id, name: name.trim() });
      return id;
    }
    if (error.code !== "23505") return null;
    slug = `${base}-${i}`;
  }
}

interface ExistingProduct {
  id: string;
  sku: string;
  slug: string;
  title_et: string;
  price: number;
  sale_price: number | null;
  sale_start: string | null;
  sale_end: string | null;
  stock: number;
  cover_image: string | null;
  binding: string | null;
  pages: number | null;
  release_date: string | null;
  origin: string;
  is_archived: boolean;
  is_upcoming: boolean;
  allow_preorder: boolean;
  is_cat_pick: boolean;
  is_last_copy: boolean;
}

function findCoverColumn(mapping: Record<string, string>): string | null {
  for (const alias of COVER_COLUMN_ALIASES) {
    for (const [field, col] of Object.entries(mapping)) {
      if (col === alias) return alias;
    }
  }
  return null;
}

async function parseZipEntries(buffer: Buffer): Promise<Map<string, AssetEntry>> {
  const entries = new Map<string, AssetEntry>();

  if (buffer.length > 200 * 1024 * 1024) {
    throw new Error("ZIP-arhiiv on liiga suur (max 200 MB)");
  }

  const extracted = extractZip(buffer, 200 * 1024 * 1024);

  for (const entry of extracted) {
    const kind = classifyImportFile(entry.filename);
    if (!kind) continue;
    if (!isValidZipEntryPath(entry.filename)) continue;

    entries.set(entry.filename.toLowerCase(), { buffer: entry.buffer, name: entry.filename, kind, ambiguous: false });
    if (entries.size > 5000) throw new Error("Liiga palju faile arhiivis (max 5000)");
  }

  return entries;
}

/**
 * Ühendab kõik impordipaketi failid (mitu ZIP-i + lahtised failid) üheks
 * nimekirjaks, võtmeks failinimi (madaldatud). Sama failinimi mitmest
 * allikast → sisenemine märgistatakse ambiguous (käsitlus nagu mitme
 * ISBN-vastega kaanepildil).
 */
async function collectPackageEntries(
  files: Array<{ path: string; name: string }>,
): Promise<Map<string, AssetEntry>> {
  const entries = new Map<string, AssetEntry>();

  function addEntry(name: string, buffer: Buffer): void {
    const kind = classifyImportFile(name);
    if (!kind) return;
    const key = name.replace(/\\/g, "/").split("/").pop()!.toLowerCase();
    const existing = entries.get(key);
    if (existing) {
      existing.ambiguous = true;
      return; // esimene jääb, teine ignoreeritakse
    }
    entries.set(key, { buffer, name, kind, ambiguous: false });
  }

  for (const file of files) {
    const buffer = await downloadArchive(file.path);
    if (fileExt(file.name) === "zip") {
      const zipEntries = await parseZipEntries(buffer);
      for (const ze of zipEntries.values()) addEntry(ze.name, ze.buffer);
    } else {
      addEntry(file.name, buffer);
    }
    if (entries.size > 5000) throw new Error("Liiga palju faile paketis (max 5000)");
  }

  return entries;
}

function matchCoverFromArchive(
  sku: string,
  coverFileColumn: string | null,
  row: Record<string, unknown>,
  archiveEntries: Map<string, AssetEntry>,
): { entry: AssetEntry | null; matchType: "exact" | "isbn" | "none"; ambiguous: boolean } {
  if (archiveEntries.size === 0) return { entry: null, matchType: "none", ambiguous: false };

  const isbn = normalizeIsbn(sku);
  const isbn13 = isbn10To13(isbn);

  if (coverFileColumn) {
    const coverFileVal = String(row[coverFileColumn] ?? "").trim();
    if (coverFileVal) {
      const normalizedName = coverFileVal.replace(/\\/g, "/").split("/").pop()?.toLowerCase();
      const hit = normalizedName ? archiveEntries.get(normalizedName) : undefined;
      if (hit && hit.kind === "image") {
        return { entry: hit, matchType: "exact", ambiguous: hit.ambiguous };
      }
    }
  }

  const extensions = ["jpg", "jpeg", "png", "webp", "avif", "tif", "tiff"];
  let matchedEntry: AssetEntry | null = null;
  let matchedCount = 0;

  for (const ext of extensions) {
    const key = `${isbn}.${ext}`;
    const hit = archiveEntries.get(key);
    if (hit && hit.kind === "image") {
      matchedCount++;
      matchedEntry = hit;
    }
    if (isbn13) {
      const key13 = `${isbn13}.${ext}`;
      const hit13 = archiveEntries.get(key13);
      if (hit13 && hit13.kind === "image") {
        matchedCount++;
        if (!matchedEntry) matchedEntry = hit13;
      }
    }
  }

  if (matchedCount > 1) return { entry: matchedEntry, matchType: "isbn", ambiguous: true };
  if (matchedEntry) return { entry: matchedEntry, matchType: "isbn", ambiguous: matchedEntry.ambiguous };
  return { entry: null, matchType: "none", ambiguous: false };
}

export async function compareImport(_state: unknown, formData: FormData): Promise<{
  success?: boolean;
  results?: ImportResult[];
  warnings?: string[];
  error?: string;
}> {
  await requireAdminSession(["admin"]);
  const raw = JSON.parse(formData.get("payload") as string);
  const parsed = importSchema.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Vigane sisend." };

  const { rows, mapping, archivePath, files } = parsed.data;
  const skuField = mapping.sku || "isbn";
  const titleField = mapping.title || "title";
  const priceField = mapping.price || "price";
  const stockField = mapping.stock || "stock";

  const packageFiles: Array<{ path: string; name: string }> = [
    ...(archivePath ? [{ path: archivePath, name: "archive.zip" }] : []),
    ...(files ?? []),
  ];

  let archiveEntries: Map<string, AssetEntry> = new Map();
  if (packageFiles.length > 0) {
    try {
      archiveEntries = await collectPackageEntries(packageFiles);
    } catch (err) {
      return { error: err instanceof Error ? err.message : "Impordipaketi töötlemine ebaõnnestus" };
    }
  }

  const coverCol = findCoverColumn(mapping);

  const db = createAdminClient();
  const allExisting: ExistingProduct[] = [];
  let eFrom = 0;
  while (true) {
    const { data } = await db.schema("commerce").from("products").select("id,sku,slug,title_et,price,sale_price,sale_start,sale_end,stock,cover_image,binding,pages,release_date,origin,is_archived,is_upcoming,allow_preorder,is_cat_pick,is_last_copy").range(eFrom, eFrom + 999);
    if (!data || data.length === 0) break;
    allExisting.push(...data as ExistingProduct[]);
    if (data.length < 1000) break;
    eFrom += 1000;
  }
  const existingBySku = new Map<string, ExistingProduct>();
  for (const p of allExisting) {
    if (p.sku) existingBySku.set(String(p.sku).trim().toUpperCase(), p);
  }

  const tagField = mapping.tags || mapping.tag || mapping.SILDID || null;
  const campaignLookup = tagField
    ? await loadCampaignLookup(db)
    : { byName: new Map(), productCampaigns: new Map() } satisfies CampaignLookup;

  const warnings: string[] = [];
  if (tagField) warnings.push(...tagSpellingWarnings(rows, tagField, campaignLookup));

  const results: ImportResult[] = [];

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const sku = String(row[skuField] ?? "").trim();
    const title = String(row[titleField] ?? "").trim();
    const errors: string[] = [];

    if (!sku) {
      results.push({
        row: i + 1, sku: "", title, status: "invalid",
        changes: [], errors: ["ISBN puudub"],
        media: { status: "missing", sourceFile: null, width: null, height: null, warning: null, validationError: null, willReplace: false },
      });
      continue;
    }
    if (!title) errors.push("Pealkiri puudub");

    const existingProduct = existingBySku.get(sku.toUpperCase());
    const changes: Array<{ field: string; before: unknown; after: unknown }> = [];

    let mediaStatus: MediaStatus = "unchanged";
    const mediaInfo: {
      sourceFile: string | null;
      width: number | null;
      height: number | null;
      warning: string | null;
      validationError: string | null;
      willReplace: boolean;
    } = { sourceFile: null, width: null, height: null, warning: null, validationError: null, willReplace: false };

    const { entry, matchType, ambiguous } = matchCoverFromArchive(sku, coverCol, row, archiveEntries);

    if (entry) {
      mediaInfo.sourceFile = entry.name;

      try {
        const info = await getMediaInfo(entry.buffer);
        if (!info.signature) {
          mediaStatus = "invalid";
          mediaInfo.validationError = "Faili signatuur ei vasta lubatud pildivormingutele";
        } else {
          mediaInfo.width = info.width;
          mediaInfo.height = info.height;
          mediaInfo.warning = info.warning;

          if (existingProduct && existingProduct.cover_image) {
            mediaInfo.willReplace = true;
            mediaStatus = "replace";
          } else {
            mediaStatus = "new";
          }
        }
      } catch {
        mediaStatus = "invalid";
        mediaInfo.validationError = "Pildi töötlemine ebaõnnestus";
      }

      if (ambiguous) {
        mediaStatus = "ambiguous";
        mediaInfo.warning = "Mitu ISBN-ile vastavat faili leitud";
      }
    } else if (coverCol && String(row[coverCol] ?? "").trim()) {
      mediaStatus = "missing";
      mediaInfo.sourceFile = String(row[coverCol] ?? "").trim();
      mediaInfo.validationError = "Faili ei leitud ZIP-arhiivist";
    } else {
      mediaStatus = existingProduct ? "unchanged" : "missing";
    }

    // Lisamaterjalid (PDF/doc/xlsx), failinime tüvi = ISBN
    const rowIsbn = normalizeIsbn(sku);
    const rowIsbn13 = isbn10To13(rowIsbn);
    const { matched: matchedAssets } = matchAssetEntries(rowIsbn, rowIsbn13, archiveEntries);
    const assetNames = matchedAssets.map((a) => (a.ambiguous ? `${a.name} (mitmetähenduslik)` : a.name));

    // Soodustuse algus/lõpp → toote sale_start/sale_end.
    const saleStartFieldC = mapping.sale_start || mapping.saleStart || null;
    const saleEndFieldC = mapping.sale_end || mapping.saleEnd || null;
    const newSaleStart = saleStartFieldC && row[saleStartFieldC] != null
      ? parseEtDate(String(row[saleStartFieldC])) : null;
    const newSaleEnd = saleEndFieldC && row[saleEndFieldC] != null
      ? parseEtDate(String(row[saleEndFieldC])) : null;
    const oldSaleStart = String(existingProduct?.sale_start ?? "").slice(0, 10);
    const oldSaleEnd = String(existingProduct?.sale_end ?? "").slice(0, 10);
    if (newSaleStart && newSaleStart !== oldSaleStart) {
      changes.push({ field: "sale_start", before: oldSaleStart, after: newSaleStart });
    }
    if (newSaleEnd && newSaleEnd !== oldSaleEnd) {
      changes.push({ field: "sale_end", before: oldSaleEnd, after: newSaleEnd });
    }

    // SILDID → kampaaniate liikmelisus (puuduv silt luuakse importimisel).
    if (tagField) {
      for (const tag of parseTagList(row[tagField])) {
        const campaign = campaignLookup.byName.get(tag.toLowerCase());
        if (!campaign) {
          changes.push({ field: `silt: ${tag}`, before: "", after: "luuakse uus silt" });
        } else if (!existingProduct || !campaignLookup.productCampaigns.get(existingProduct.id)?.has(campaign.id)) {
          changes.push({ field: `silt: ${tag}`, before: "", after: "lisatakse kampaaniasse" });
        }
      }
    }

    if (!existingProduct) {
      results.push({
        row: i + 1, sku, title,
        status: errors.length > 0 ? "invalid" : "new",
        changes, errors,
        media: { ...mediaInfo, status: errors.length > 0 ? "missing" : mediaStatus },
        assets: assetNames.length ? assetNames : undefined,
      });
      continue;
    }

    if (errors.length > 0) {
      results.push({
        row: i + 1, sku, title, status: "conflict",
        changes: [], errors,
        media: { ...mediaInfo, status: mediaStatus },
        assets: assetNames.length ? assetNames : undefined,
      });
      continue;
    }

    const oldTitle = String(existingProduct.title_et ?? "");
    const oldPrice = Number(existingProduct.price ?? 0);
    const oldStock = Number(existingProduct.stock ?? 0);

    if (priceField && row[priceField] != null) {
      const newPrice = parseFloat(String(row[priceField]).replace(",", "."));
      if (!isNaN(newPrice) && Math.abs(newPrice - oldPrice) > 0.001) {
        changes.push({ field: "price", before: oldPrice, after: newPrice });
      }
    }

    if (stockField && row[stockField] != null) {
      const newStock = parseInt(String(row[stockField]), 10);
      if (!isNaN(newStock) && newStock !== oldStock) {
        changes.push({ field: "stock", before: oldStock, after: newStock });
      }
    }

    if (oldTitle !== title && !oldTitle.toLowerCase().includes(title.toLowerCase()) && !title.toLowerCase().includes(oldTitle.toLowerCase())) {
      changes.push({ field: "title_et", before: oldTitle, after: title });
    }

    const salePriceFieldC = mapping.sale_price || mapping.salePrice || null;
    if (salePriceFieldC && row[salePriceFieldC] != null) {
      const newSp = parseFloat(String(row[salePriceFieldC]).replace(",", "."));
      const oldSp = existingProduct.sale_price != null ? Number(existingProduct.sale_price) : null;
      // 0 tähendab "soodushinda ei ole" — muidu muutuks raamat 0 € hinnaga soodustooteks.
      if (!isNaN(newSp) && newSp > 0 && newSp !== oldSp) {
        changes.push({ field: "sale_price", before: oldSp ?? "", after: newSp });
      }
    }

    const bindingFieldC = mapping.binding || null;
    if (bindingFieldC && row[bindingFieldC] != null) {
      const newVal = String(row[bindingFieldC]).trim();
      const oldVal = String(existingProduct.binding ?? "");
      if (newVal !== oldVal) {
        changes.push({ field: "binding", before: oldVal, after: newVal });
      }
    }

    const pagesFieldC = mapping.pages || null;
    if (pagesFieldC && row[pagesFieldC] != null) {
      const newVal = parseInt(String(row[pagesFieldC]), 10);
      const oldVal = existingProduct.pages != null ? Number(existingProduct.pages) : null;
      if (!isNaN(newVal) && newVal !== oldVal) {
        changes.push({ field: "pages", before: oldVal ?? "", after: newVal });
      }
    }

    const releaseDateFieldC = mapping.release_date || mapping.releaseDate || null;
    if (releaseDateFieldC && row[releaseDateFieldC] != null) {
      const newVal = parseReleaseDate(row[releaseDateFieldC]);
      const oldVal = String(existingProduct.release_date ?? "").slice(0, 10);
      if (newVal && newVal !== oldVal) {
        changes.push({ field: "release_date", before: oldVal, after: newVal });
      }
    }

    const originFieldC = mapping.origin || null;
    if (originFieldC && row[originFieldC] != null) {
      const raw = String(row[originFieldC]).toLowerCase();
      const newVal = raw.includes("eesti") ? "estonian" : "foreign";
      const oldVal = String(existingProduct.origin ?? "estonian");
      if (newVal !== oldVal) {
        changes.push({ field: "origin", before: oldVal, after: newVal });
      }
    }

    const isArchivedFieldC = mapping.is_archived || mapping.isArchived || null;
    if (isArchivedFieldC && row[isArchivedFieldC] != null) {
      const newVal = parseFlag(row[isArchivedFieldC]);
      if (newVal !== Boolean(existingProduct.is_archived)) {
        changes.push({ field: "is_archived", before: String(existingProduct.is_archived), after: String(newVal) });
      }
    }

    const isUpcomingFieldC = mapping.is_upcoming || mapping.isUpcoming || null;
    if (isUpcomingFieldC && row[isUpcomingFieldC] != null) {
      const newVal = parseFlag(row[isUpcomingFieldC]);
      if (newVal !== Boolean(existingProduct.is_upcoming)) {
        changes.push({ field: "is_upcoming", before: String(existingProduct.is_upcoming), after: String(newVal) });
      }
    }

    const allowPreorderFieldC = mapping.allow_preorder || mapping.allowPreorder || null;
    if (allowPreorderFieldC && row[allowPreorderFieldC] != null) {
      const newVal = parseFlag(row[allowPreorderFieldC]);
      if (newVal !== Boolean(existingProduct.allow_preorder)) {
        changes.push({ field: "allow_preorder", before: String(existingProduct.allow_preorder), after: String(newVal) });
      }
    }

    // KASS veerg (x = kassivalikus) → is_cat_pick.
    const kassFieldC = mapping.is_cat || null;
    if (kassFieldC && row[kassFieldC] != null) {
      const newVal = parseFlag(row[kassFieldC]);
      if (newVal !== Boolean(existingProduct.is_cat_pick)) {
        changes.push({ field: "is_cat_pick", before: String(Boolean(existingProduct.is_cat_pick)), after: String(newVal) });
      }
    }

    // VIIMANE EKSEMPLAR veerg (x = jah) → is_last_copy.
    const lastCopyFieldC = mapping.is_last_copy || null;
    if (lastCopyFieldC && row[lastCopyFieldC] != null) {
      const newVal = parseFlag(row[lastCopyFieldC]);
      if (newVal !== Boolean(existingProduct.is_last_copy)) {
        changes.push({ field: "is_last_copy", before: String(Boolean(existingProduct.is_last_copy)), after: String(newVal) });
      }
    }

    if (mediaStatus === "replace" || mediaStatus === "new") {
      changes.push({ field: "cover_image", before: existingProduct.cover_image || "", after: mediaInfo.sourceFile || "(uus fail)" });
    }

    const hasChanges = changes.length > 0;
    results.push({
      row: i + 1, sku, title,
      status: hasChanges ? "update" : "unchanged",
      changes, errors: [],
      media: { ...mediaInfo, status: hasChanges ? mediaStatus : (mediaStatus === "replace" || mediaStatus === "new" ? mediaStatus : "unchanged") },
      assets: assetNames.length ? assetNames : undefined,
    });
  }

  // Paketis olevad lisamaterjalid, mille tüvi ei vasta ühegi rea ISBN-ile
  const rowStems = new Set<string>();
  for (const row of rows) {
    const s = normalizeIsbn(String(row[skuField] ?? "").trim());
    if (!s) continue;
    rowStems.add(s);
    const s13 = isbn10To13(s);
    if (s13) rowStems.add(s13);
  }
  for (const e of archiveEntries.values()) {
    if (e.kind === "image") continue;
    if (!rowStems.has(assetFileStem(e.name))) {
      warnings.push(`Sobitamata fail (ühegi rea ISBN ei vasta): ${e.name}`);
    }
  }

  return { success: true, results, warnings: warnings.length ? warnings : undefined };
}

/**
 * Jätab alles ainult tooted, millel on puuduv kaanepilt või galerii. Üks
 * bulk-päring iga 200 id kohta hoiab ära 2 päringut iga imporditud toote kohta.
 */
async function filterProductsMissingMedia(
  db: ReturnType<typeof createAdminClient>,
  targets: Array<{ sku: string; productId: string }>,
): Promise<Array<{ sku: string; productId: string }>> {
  if (targets.length === 0) return [];
  const ids = targets.map((target) => target.productId);
  const withCover = new Set<string>();
  const withGallery = new Set<string>();

  for (let offset = 0; offset < ids.length; offset += MEDIA_LOOKUP_CHUNK) {
    const chunk = ids.slice(offset, offset + MEDIA_LOOKUP_CHUNK);
    const [covers, galleries] = await Promise.all([
      db.schema("commerce").from("products").select("id").in("id", chunk).not("cover_image", "is", null),
      db.schema("commerce").from("product_images").select("product_id").in("product_id", chunk),
    ]);
    for (const row of (covers.data ?? []) as Array<{ id: string }>) withCover.add(String(row.id));
    for (const row of (galleries.data ?? []) as Array<{ product_id: string }>) {
      withGallery.add(String(row.product_id));
    }
  }

  return targets.filter((target) => !withCover.has(target.productId) || !withGallery.has(target.productId));
}

interface MediaSyncOutcome {
  synced: number;
  failed: number;
  /** Ajabudžeti taha jäänud tooted — võetakse järgmises sessioonis uuesti ette. */
  skipped: Array<{ sku: string; productId: string }>;
}

/**
 * Sünkroonib puuduva kaanepildi/galerii /meedia kataloogist ajabudžeti piires.
 * Töö on idempotentne: `skipped` tooted jäävad järjekorda ja järgmine sessioon
 * jätkab täpselt sealt, kus pooleli jäi.
 */
async function syncMissingMedia(
  db: ReturnType<typeof createAdminClient>,
  targets: Array<{ sku: string; productId: string }>,
): Promise<MediaSyncOutcome> {
  const outcome: MediaSyncOutcome = { synced: 0, failed: 0, skipped: [] };
  const mediaTargets = await filterProductsMissingMedia(db, targets);
  if (mediaTargets.length === 0) return outcome;

  const mediaDeadline = Date.now() + MEDIA_SYNC_BUDGET_MS;
  let mediaCursor = 0;
  const mediaDone = new Set<number>();

  async function mediaWorker(): Promise<void> {
    while (true) {
      const index = mediaCursor++;
      if (index >= mediaTargets.length) return;
      if (Date.now() > mediaDeadline) return;
      const target = mediaTargets[index];
      try {
        const media = await syncProductMedia(target.productId, db);
        if (media.cover === "created" || media.gallery === "created") outcome.synced++;
      } catch (err) {
        outcome.failed++;
        console.error(`import: meedia sünk ebaõnnestus (${target.sku})`, err);
      } finally {
        mediaDone.add(index);
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(MEDIA_SYNC_CONCURRENCY, mediaTargets.length) }, mediaWorker),
  );
  outcome.skipped = mediaTargets.filter((_, index) => !mediaDone.has(index));
  return outcome;
}

/** Salvestab pooleli jäänud meediafailid järjekorda, et järgmine sessioon jätkaks. */
async function enqueueMediaQueue(
  db: ReturnType<typeof createAdminClient>,
  items: Array<{ sku: string; productId: string }>,
) {
  if (items.length === 0) return;
  const now = new Date().toISOString();
  const { error } = await db.schema("commerce").from("media_sync_queue").upsert(
    items.map((item) => ({ product_id: item.productId, sku: item.sku, status: "pending", updated_at: now })),
    // Juba proovitud toodet ei panda uuesti järjekorda (muidu kordub iga impordiga
    // tuhandete meediatööde otsimine, mille tulemus on juba teada).
    { onConflict: "product_id", ignoreDuplicates: true },
  );
  if (error) console.error("import: meedia järjekorda lisamine ebaõnnestus", error.message);
}

/**
 * Pealkirjapõhine unikaalne slug uutele toodetele. ISBN-aadresside asemel peab
 * inimene raamatu leidma loetava aadressi järgi; kollisioonil lisatakse -2, -3…
 */
async function uniqueProductSlug(db: ReturnType<typeof createAdminClient>, title: string): Promise<string> {
  const base = slugify(title).slice(0, 180) || "raamat";
  let slug = base;
  for (let n = 2; n < 100; n++) {
    const { data } = await db.schema("commerce").from("products").select("id").eq("slug", slug).maybeSingle();
    if (!data) return slug;
    slug = `${base}-${n}`;
  }
  return `${base}-${crypto.randomUUID().slice(0, 8)}`;
}

export async function applyImport(_state: unknown, formData: FormData): Promise<{
  success?: boolean;
  applied?: number;
  failed?: Array<{ sku: string; title: string; error: string }>;
  error?: string;
  batchId?: string;
  assetsProcessed?: number;
  mediaSynced?: number;
  mediaFailed?: number;
  mediaSkipped?: number;
  mediaSkippedSkus?: string[];
}> {
  const session = await requireAdminSession(["admin"]);
  const raw = JSON.parse(formData.get("payload") as string);
  const parsed = importSchema.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Vigane sisend." };

  const { rows, mapping, archivePath, files, keepFiles } = parsed.data;
  const skuField = mapping.sku || "isbn";
  const titleField = mapping.title || "title";
  const priceField = mapping.price || "price";
  const stockField = mapping.stock || "stock";
  const descField = mapping.description || "description";

  const packageFiles: Array<{ path: string; name: string }> = [
    ...(archivePath ? [{ path: archivePath, name: "archive.zip" }] : []),
    ...(files ?? []),
  ];

  let archiveEntries: Map<string, AssetEntry> = new Map();
  if (packageFiles.length > 0) {
    try {
      archiveEntries = await collectPackageEntries(packageFiles);
    } catch (err) {
      return { error: err instanceof Error ? err.message : "Impordipaketi töötlemine ebaõnnestus" };
    }
  }

    const coverCol = findCoverColumn(mapping);
    const db = createAdminClient();
    const batchId = crypto.randomUUID();
    let applied = 0;
    let mediaProcessed = 0;
    let assetsProcessed = 0;
    const failed: Array<{ sku: string; title: string; error: string }> = [];
    const coverChanges: Array<{ sku: string; before: string | null; after: string | null }> = [];

    const catField = mapping.categories || null;
    const authorField = mapping.authors || mapping["Toote Autor"] || null;
    const translatorField = mapping.translators || mapping["Toote Tõlk"] || null;
    const designerField = mapping.designers || mapping["Toote Disainer"] || mapping["Toote Kujundaja"] || null;
    const illustratorField = mapping.illustrators || mapping["Toote Illustreerija"] || null;
    const editorField = mapping.editors || mapping["Toote Toimetaja"] || null;
    const seriesField = mapping.series || mapping["Toote Sari"] || null;
    const salePriceField = mapping.sale_price || mapping.salePrice || null;
    const bindingField = mapping.binding || null;
    const pagesField = mapping.pages || null;
    const releaseDateField = mapping.release_date || mapping.releaseDate || null;
    const originField = mapping.origin || null;
    const isArchivedField = mapping.is_archived || mapping.isArchived || null;
    const isUpcomingField = mapping.is_upcoming || mapping.isUpcoming || null;
    const allowPreorderField = mapping.allow_preorder || mapping.allowPreorder || null;
    const saleStartField = mapping.sale_start || mapping.saleStart || null;
    const saleEndField = mapping.sale_end || mapping.saleEnd || null;
    const kassField = mapping.is_cat || null;
    const lastCopyField = mapping.is_last_copy || null;
    const tagField = mapping.tags || mapping.tag || mapping.SILDID || null;
    const campaignLookup = tagField
      ? await loadCampaignLookup(db)
      : { byName: new Map(), productCampaigns: new Map() } satisfies CampaignLookup;

    // Pre-fetch taxonomy lookup maps
    const catLookup = new Map<string, string>();
    const seriesLookup = new Map<string, string>();
    const personLookup = new Map<string, string>();

    const fieldExists = catField || authorField || translatorField || designerField || illustratorField || editorField || seriesField;

    if (fieldExists) {
      const { data: allCats } = await db.schema("commerce").from("categories").select("id, name_et");
      if (allCats) for (const c of allCats as Record<string, unknown>[]) catLookup.set(String(c.name_et ?? ""), String(c.id));

      const sAll = [];
      let sFrom = 0;
      while (true) {
        const { data } = await db.schema("content").from("series").select("id, name_et").range(sFrom, sFrom + 999);
        if (!data || data.length === 0) break;
        sAll.push(...data as Record<string, unknown>[]);
        if (data.length < 1000) break;
        sFrom += 1000;
      }
      for (const s of sAll) seriesLookup.set(String(s.name_et ?? ""), String(s.id));

      const pAll = [];
      let pFrom = 0;
      while (true) {
        const { data } = await db.schema("people").from("people").select("id, name, slug").range(pFrom, pFrom + 999);
        if (!data || data.length === 0) break;
        pAll.push(...data as Record<string, unknown>[]);
        if (data.length < 1000) break;
        pFrom += 1000;
      }
      for (const p of pAll) {
        personLookup.set(String(p.name ?? ""), String(p.id));
        personLookup.set(String(p.slug ?? ""), String(p.id));
      }
    }

    // Pre-fetch existing product_people to avoid duplicates
    const existingPp = new Map<string, Set<string>>();
    if (authorField || translatorField || designerField || illustratorField || editorField) {
      const ppAll = [];
      let ppFrom = 0;
      while (true) {
        const { data } = await db.schema("commerce").from("product_people").select("product_id, person_id, role").range(ppFrom, ppFrom + 999);
        if (!data || data.length === 0) break;
        ppAll.push(...data as Record<string, unknown>[]);
        if (data.length < 1000) break;
        ppFrom += 1000;
      }
      for (const pp of ppAll) {
        const key = `${pp.product_id}:${pp.person_id}:${pp.role}`;
        if (!existingPp.has(String(pp.product_id))) existingPp.set(String(pp.product_id), new Set());
        existingPp.get(String(pp.product_id))!.add(key);
      }
    }

    // Pre-fetch existing product_categories to avoid duplicates
    const existingPc = new Map<string, Set<string>>();
    if (catField) {
      const pcAll = [];
      let pcFrom = 0;
      while (true) {
        const { data } = await db.schema("commerce").from("product_categories").select("product_id, category_id").range(pcFrom, pcFrom + 999);
        if (!data || data.length === 0) break;
        pcAll.push(...data as Record<string, unknown>[]);
        if (data.length < 1000) break;
        pcFrom += 1000;
      }
      for (const pc of pcAll) {
        if (!existingPc.has(String(pc.product_id))) existingPc.set(String(pc.product_id), new Set());
        existingPc.get(String(pc.product_id))!.add(String(pc.category_id));
      }
    }

    const productIdsBySku = new Map<string, string>();

  for (const row of rows) {
    const sku = String(row[skuField] ?? "").trim();
    const title = String(row[titleField] ?? "").trim();
    if (!sku || !title) continue;

    const { data: existing } = await db.schema("commerce").from("products").select("id,cover_image").eq("sku", sku).maybeSingle() as { data: { id: string; cover_image: string | null } | null };
    const price = parseFloat(String(row[priceField] ?? "0").replace(",", "."));
    const stock = parseInt(String(row[stockField] ?? "0"), 10);
    const description = String(row[descField] ?? "").trim();

    // KASS veerg → is_cat_pick; tühi lahter ei muuda olemasolevat märget.
    const kassVal = kassField && row[kassField] != null ? parseFlag(row[kassField]) : null;
    // VIIMANE EKSEMPLAR veerg → is_last_copy; tühi lahter ei muuda märget.
    const lastCopyVal = lastCopyField && row[lastCopyField] != null ? parseFlag(row[lastCopyField]) : null;

    const { entry } = matchCoverFromArchive(sku, coverCol, row, archiveEntries);
    let newCoverKey: string | null = null;
    const beforeCover = existing?.cover_image ?? null;

    if (entry) {
      try {
        const productId = existing?.id ?? crypto.randomUUID();
        const { full, variants } = await processImageSet(entry.buffer);
        const hash = createHash("sha256").update(full.buffer).digest("hex");
        const objectKey = generateObjectKey(productId, hash);
        await uploadCover(full.buffer, productId, hash, variants);
        newCoverKey = objectKey;
        mediaProcessed++;
      } catch (err) {
        failed.push({ sku, title, error: `Pildi töötlemine ebaõnnestus: ${err instanceof Error ? err.message : "tundmatu"}` });
      }
    }

    try {
      let productId: string;
      if (existing) {
        const update: Record<string, unknown> = { updated_at: new Date().toISOString() };
        // Pealkiri uuendatakse samuti (võrdluseelvaade näitas seda muudatust);
        // slug jääb SEO huvides muutmata.
        if (title) update.title_et = title;
        if (!isNaN(price)) update.price = price;
        if (!isNaN(stock)) update.stock = Math.max(0, stock);
        if (description) update.description_et = sanitizeRichText(description);
        if (newCoverKey) update.cover_image = newCoverKey;

        if (salePriceField && row[salePriceField] != null) {
          const sp = parseFloat(String(row[salePriceField]).replace(",", "."));
          if (!isNaN(sp) && sp > 0) update.sale_price = sp;
        }
        if (saleStartField && row[saleStartField] != null) {
          const v = parseEtDate(String(row[saleStartField]));
          if (v) update.sale_start = v;
        }
        if (saleEndField && row[saleEndField] != null) {
          const v = parseEtDate(String(row[saleEndField]));
          if (v) update.sale_end = v;
        }
        if (bindingField && row[bindingField] != null) {
          const v = String(row[bindingField]).trim();
          if (v) update.binding = v;
        }
        if (pagesField && row[pagesField] != null) {
          const pn = parseInt(String(row[pagesField]), 10);
          if (!isNaN(pn)) update.pages = pn;
        }
        if (releaseDateField && row[releaseDateField] != null) {
          const v = parseReleaseDate(row[releaseDateField]);
          if (v) update.release_date = v;
        }
        if (originField && row[originField] != null) {
          const v = String(row[originField]).toLowerCase();
          if (v.includes("eesti")) update.origin = "estonian";
          else if (v) update.origin = "foreign";
        }
        if (isArchivedField && row[isArchivedField] != null) {
          update.is_archived = parseFlag(row[isArchivedField]);
        }
        if (isUpcomingField && row[isUpcomingField] != null) {
          update.is_upcoming = parseFlag(row[isUpcomingField]);
        }
        if (allowPreorderField && row[allowPreorderField] != null) {
          update.allow_preorder = parseFlag(row[allowPreorderField]);
        }
        if (kassVal !== null) update.is_cat_pick = kassVal;
        if (lastCopyVal !== null) update.is_last_copy = lastCopyVal;

        // Series
        if (seriesField && row[seriesField] != null) {
          const seriesName = String(row[seriesField]).trim();
          if (seriesName) {
            let sid = seriesLookup.get(seriesName);
            if (!sid) {
              const seriesSlug = slugify(seriesName);
              const { data: newSeries } = await db.schema("content").from("series")
                .upsert({ slug: seriesSlug, name_et: seriesName }, { onConflict: "slug" })
                .select("id").single();
              if (newSeries) { sid = String(newSeries.id); seriesLookup.set(seriesName, sid); }
            }
            update.series_id = sid || null;
          }
        }

        const { error: updErr } = await db.schema("commerce").from("products").update(update).eq("id", existing.id);
        if (updErr) throw new Error(`DB uuendamine ebaõnnestus: ${updErr.message}`);
        productId = existing.id;
      } else {
        let seriesId: string | null = null;
        if (seriesField && row[seriesField] != null) {
          const seriesName = String(row[seriesField]).trim();
          if (seriesName) {
            let sid = seriesLookup.get(seriesName);
            if (!sid) {
              const seriesSlug = slugify(seriesName);
              const { data: newSeries } = await db.schema("content").from("series")
                .upsert({ slug: seriesSlug, name_et: seriesName }, { onConflict: "slug" })
                .select("id").single();
              if (newSeries) { sid = String(newSeries.id); seriesLookup.set(seriesName, sid); }
            }
            seriesId = sid || null;
          }
        }

        let originVal = "estonian";
        if (originField && row[originField] != null) {
          const v = String(row[originField]).toLowerCase();
          if (!v.includes("eesti")) originVal = "foreign";
        }

        const insert: Record<string, unknown> = {
          sku,
          title_et: title,
          slug: await uniqueProductSlug(db, title),
          price: isNaN(price) ? 0 : price,
          stock: isNaN(stock) ? 0 : Math.max(0, stock),
          description_et: description ? sanitizeRichText(description) : null,
          origin: originVal,
          cover_image: newCoverKey || null,
          series_id: seriesId,
          updated_at: new Date().toISOString(),
        };

        if (salePriceField && row[salePriceField] != null) {
          const sp = parseFloat(String(row[salePriceField]).replace(",", "."));
          if (!isNaN(sp) && sp > 0) insert.sale_price = sp;
        }
        if (saleStartField && row[saleStartField] != null) {
          const v = parseEtDate(String(row[saleStartField]));
          if (v) insert.sale_start = v;
        }
        if (saleEndField && row[saleEndField] != null) {
          const v = parseEtDate(String(row[saleEndField]));
          if (v) insert.sale_end = v;
        }
        if (bindingField && row[bindingField] != null) {
          const v = String(row[bindingField]).trim();
          if (v) insert.binding = v;
        }
        if (pagesField && row[pagesField] != null) {
          const pn = parseInt(String(row[pagesField]), 10);
          if (!isNaN(pn)) insert.pages = pn;
        }
        if (releaseDateField && row[releaseDateField] != null) {
          const v = parseReleaseDate(row[releaseDateField]);
          if (v) insert.release_date = v;
        }
        if (isArchivedField && row[isArchivedField] != null) {
          insert.is_archived = parseFlag(row[isArchivedField]);
        }
        if (isUpcomingField && row[isUpcomingField] != null) {
          insert.is_upcoming = parseFlag(row[isUpcomingField]);
        }
        if (allowPreorderField && row[allowPreorderField] != null) {
          insert.allow_preorder = parseFlag(row[allowPreorderField]);
        }
        if (kassVal !== null) insert.is_cat_pick = kassVal;
        if (lastCopyVal !== null) insert.is_last_copy = lastCopyVal;

        const { data: inserted, error: insErr } = await db.schema("commerce").from("products").insert(insert).select("id,slug").single();
        if (insErr) throw new Error(`DB lisamine ebaõnnestus: ${insErr.message}`);
        productId = String(inserted.id);
      }

      productIdsBySku.set(sku, productId);

      // --- Sildid (kampaaniad) ---
      if (tagField && row[tagField] != null) {
        const pcSet = campaignLookup.productCampaigns.get(productId) || new Set<string>();
        for (const tag of parseTagList(row[tagField])) {
          const campaignId = await ensureCampaign(db, campaignLookup, tag);
          if (!campaignId || pcSet.has(campaignId)) continue;
          await db.schema("content").from("campaign_products").upsert(
            { campaign_id: campaignId, product_id: productId },
            { onConflict: "campaign_id,product_id", ignoreDuplicates: true }
          ).maybeSingle();
          pcSet.add(campaignId);
        }
        campaignLookup.productCampaigns.set(productId, pcSet);
      }

      // --- Categories ---
      if (catField && row[catField] != null) {
        const catNames = parsePipeList(String(row[catField]));
        const pcSet = existingPc.get(productId) || new Set();
        for (const name of catNames) {
          const cid = catLookup.get(name);
          if (!cid) continue;
          if (pcSet.has(cid)) continue;
          await db.schema("commerce").from("product_categories").upsert(
            { product_id: productId, category_id: cid },
            { onConflict: "product_id,category_id", ignoreDuplicates: true }
          ).maybeSingle();
          pcSet.add(cid);
        }
        if (!existingPc.has(productId)) existingPc.set(productId, pcSet);
      }

      // --- People ---
      const peopleRoles: Array<{ field: string | null; role: string }> = [
        { field: authorField, role: "author" },
        { field: translatorField, role: "translator" },
        { field: designerField, role: "designer" },
        { field: illustratorField, role: "illustrator" },
        { field: editorField, role: "editor" },
      ];

      const ppSet = existingPp.get(productId) || new Set();
      for (const { field, role } of peopleRoles) {
        if (!field || row[field] == null) continue;
        const names = parsePipeList(String(row[field]));
        for (const name of names) {
          let pid = personLookup.get(name) || personLookup.get(slugify(name));
          if (!pid) {
            const personSlug = slugify(name);
            const { data: newPerson } = await db.schema("people").from("people")
              .upsert({ slug: personSlug, name }, { onConflict: "slug" })
              .select("id").single();
            if (newPerson) {
              pid = String(newPerson.id);
              personLookup.set(name, pid);
              personLookup.set(personSlug, pid);
            }
          }
          if (!pid) continue;
          const key = `${productId}:${pid}:${role}`;
          if (ppSet.has(key)) continue;
          await db.schema("commerce").from("product_people").upsert(
            { product_id: productId, person_id: pid, role },
            { onConflict: "product_id,person_id,role", ignoreDuplicates: true }
          ).maybeSingle();
          ppSet.add(key);
        }
      }
      if (!existingPp.has(productId)) existingPp.set(productId, ppSet);

      // Lisamaterjalid (PDF/doc/xlsx) → product-assets bucket (ISBN-põhine võti).
      // Faile seostatakse tootega alles eraldi välja lisamisel (etapp 2) —
      // siin need lihtsalt talletatakse korrektselt organiseerituna.
      const applyIsbn = normalizeIsbn(sku);
      const { matched: applyAssets } = matchAssetEntries(applyIsbn, isbn10To13(applyIsbn), archiveEntries);
      for (const asset of applyAssets) {
        if (asset.ambiguous) continue;
        const key = assetObjectKey(isbn10To13(applyIsbn) ?? applyIsbn, asset.name);
        const { error: assetErr } = await db.storage.from("product-assets").upload(key, asset.buffer, {
          contentType: ASSET_CONTENT_TYPES[fileExt(asset.name)] ?? "application/octet-stream",
          upsert: true,
        });
        if (assetErr) throw new Error(`Lisamaterjali üleslaadimine ebaõnnestus: ${assetErr.message}`);
        assetsProcessed++;
      }

      if (newCoverKey !== beforeCover) {
        coverChanges.push({ sku, before: beforeCover, after: newCoverKey });
      }
      applied++;
    } catch (err) {
      if (newCoverKey && !beforeCover) {
        try {
          const { removeUnreferencedObject } = await import("@/lib/media");
          await removeUnreferencedObject(newCoverKey);
        } catch (cleanupErr) {
          console.error("import cleanup: failed to remove orphaned upload", newCoverKey, cleanupErr);
        }
      }
      failed.push({ sku, title, error: err instanceof Error ? err.message : "Salvestamine ebaõnnestus" });
    }
  }

  // Puuduvad kaaned/galeriid otsitakse /meedia kataloogist impordi käigus.
  // Ajapiiri taha jäänud tooted tagastatakse kliendile, kes jätkab nendega
  // kohe uues serveritoimingus (syncImportMedia), kuni nimekiri on tühi.
  let mediaSynced = 0;
  let mediaFailed = 0;
  let mediaSkipped = 0;
  let mediaSkippedSkus: string[] = [];
  try {
    const media = await syncMissingMedia(
      db,
      [...productIdsBySku.entries()].map(([sku, productId]) => ({ sku, productId })),
    );
    mediaSynced = media.synced;
    mediaFailed = media.failed;
    mediaSkippedSkus = media.skipped.map((target) => target.sku);
    mediaSkipped = mediaSkippedSkus.length;
    // Pooleli jäänud meedia jääb järjekorda: järgmine sessioon jätkab
    // automaatselt, ilma et kogu faili peaks uuesti importima.
    await enqueueMediaQueue(db, media.skipped);
  } catch (err) {
    // Meediaotsingu viga ei tohi juba õnnestunud kataloogi-importi tagasi pöörata.
    console.error("import: meediaotsing ebaõnnestus", err);
  }

  // Töödeldud paketifailid kustutatakse (orphan'id ei koguks ruumi), välja
  // arvatud automaatse töö korral, kus sama paketti kasutatakse tükeldatult edasi.
  if (!keepFiles) for (const pf of packageFiles) await deleteArchive(pf.path);

  await audit(session.user.id, "import.applied", "commerce.product", batchId, {
    after: {
      count: applied,
      failed: failed.length,
      mediaProcessed,
      mediaSynced,
      mediaFailed,
      mediaSkipped,
      mediaSkippedSkus,
      assetsProcessed,
      coverChanges: coverChanges.map((c) => ({ sku: c.sku, before: c.before ?? "", after: c.after ?? "" })),
    },
    correlationId: batchId,
  });

  return {
    success: true,
    applied,
    failed,
    batchId,
    assetsProcessed,
    mediaSynced,
    mediaFailed,
    mediaSkipped,
    mediaSkippedSkus,
  };
}

/**
 * Jätkab eelmisest impordist pooleli jäänud meediafailide toomist.
 * Kutsutakse impordilehe avamisel automaatselt ja pärast importi, kuni
 * järjekord on tühi. Iga kutse teeb kuni ajabudžeti jagu tööd.
 */
export async function resumeMediaQueue(limit = 1000): Promise<{
  success?: boolean;
  synced?: number;
  failed?: number;
  processed?: number;
  pending?: number;
  error?: string;
}> {
  const session = await requireAdminSession(["admin"]);
  const db = createAdminClient();
  const { data, error } = await db.schema("commerce").from("media_sync_queue")
    .select("sku,product_id").eq("status", "pending").order("created_at", { ascending: true })
    .limit(Math.min(Math.max(limit, 1), 1000));
  if (error) return { error: "Meediajärjekorda ei õnnestunud lugeda." };

  const rows = (data ?? []) as Array<{ sku: string; product_id: string }>;
  if (rows.length === 0) return { success: true, synced: 0, failed: 0, processed: 0, pending: 0 };

  const targets = rows.map((row) => ({ sku: row.sku, productId: row.product_id }));
  const outcome = await syncMissingMedia(db, targets);

  // Tehtuks märgitakse kõik, mis ei jäänud ajapiiri taha: nii need, mille meedia
  // leiti, kui ka need, mida /meedia kataloogis ei olnudki. PostgREST-i URL-i
  // pikkus on piiratud → väikesed tükid.
  const skippedIds = new Set(outcome.skipped.map((target) => target.productId));
  const doneIds = targets.map((target) => target.productId).filter((id) => !skippedIds.has(id));
  for (let offset = 0; offset < doneIds.length; offset += 100) {
    const chunk = doneIds.slice(offset, offset + 100);
    const { error: doneError } = await db.schema("commerce").from("media_sync_queue")
      .update({ status: "done", updated_at: new Date().toISOString() }).in("product_id", chunk);
    if (doneError) {
      console.error("import: meediajärjekorra uuendamine ebaõnnestus", doneError.message);
      break;
    }
  }

  const { count } = await db.schema("commerce").from("media_sync_queue")
    .select("product_id", { count: "exact", head: true }).eq("status", "pending");

  await audit(session.user.id, "import.media_resumed", "commerce.product", crypto.randomUUID(), {
    after: { done: doneIds.length, synced: outcome.synced, failed: outcome.failed, pending: count ?? 0 },
  });

  return { success: true, synced: outcome.synced, failed: outcome.failed, processed: doneIds.length, pending: count ?? 0 };
}

// ---------------------------------------------------------------------------
// Automaatne imporditöö: fail salvestatakse tükkidena andmebaasi ja töödeldakse
// ühe tüki kaupa. Sessiooni katkemisel jätkab järgmine sessioon samast kohast.
// ---------------------------------------------------------------------------

// Ridu ühe tüki kohta. Peab ühtima kliendi (import/page.tsx) sama konstandiga.
const IMPORT_JOB_CHUNK_ROWS = 400;
const JOB_MAX_ATTEMPTS = 5;

export interface ImportJobSummary {
  new: number;
  update: number;
  unchanged: number;
  conflict: number;
  invalid: number;
  applied: number;
  mediaSynced: number;
  mediaFailed: number;
  mediaSkipped: number;
  errors: Array<{ sku: string; title: string; error: string }>;
  /** Millised tooted muutusid ja kuidas (uuendatud + uued). */
  changes: Array<{
    sku: string;
    title: string;
    status: "update" | "new";
    changes: Array<{ field: string; before: unknown; after: unknown }>;
  }>;
}

const EMPTY_JOB_SUMMARY: ImportJobSummary = {
  new: 0, update: 0, unchanged: 0, conflict: 0, invalid: 0,
  applied: 0, mediaSynced: 0, mediaFailed: 0, mediaSkipped: 0, errors: [], changes: [],
};

export interface ImportJobState {
  id: string;
  fileName: string | null;
  status: "queued" | "processing" | "done" | "failed" | "cancelled";
  totalRows: number;
  processedRows: number;
  summary: ImportJobSummary;
  lastError: string | null;
}

const JOB_COLUMNS = "id,file_name,status,total_rows,processed_rows,summary,last_error,updated_at" as const;

function mergeSummary(value: unknown): ImportJobSummary {
  const partial = (value ?? {}) as Partial<ImportJobSummary>;
  return {
    ...EMPTY_JOB_SUMMARY, ...partial,
    errors: Array.isArray(partial.errors) ? partial.errors : [],
    changes: Array.isArray(partial.changes) ? partial.changes : [],
  };
}

function toJobState(job: Record<string, unknown>): ImportJobState {
  return {
    id: String(job.id),
    fileName: job.file_name ? String(job.file_name) : null,
    status: job.status as ImportJobState["status"],
    totalRows: Number(job.total_rows ?? 0),
    processedRows: Number(job.processed_rows ?? 0),
    summary: mergeSummary(job.summary),
    lastError: job.last_error ? String(job.last_error) : null,
  };
}

/** Loob töö; read lisatakse seejärel tükkhaaval (appendImportRows). */
export async function createImportJob(input: {
  fileName: string;
  mode: "full" | "partial" | "stock" | "price";
  mapping: Record<string, string>;
  totalRows: number;
  files: Array<{ path: string; name: string }>;
}): Promise<{ jobId?: string; error?: string }> {
  const session = await requireAdminSession(["admin"]);
  const db = createAdminClient();
  const { data, error } = await db.schema("commerce").from("import_jobs").insert({
    file_name: input.fileName.slice(0, 300),
    mode: input.mode,
    mapping: input.mapping,
    files: input.files,
    total_rows: input.totalRows,
    created_by: session.user.id,
  }).select("id").single();
  if (error || !data) return { error: "Importi ei õnnestunud luua." };
  return { jobId: String((data as { id: string }).id) };
}

/** Salvestab ühe failitüki töö juurde (klient kutsub tükkide kaupa). */
export async function appendImportRows(
  jobId: string,
  chunkIndex: number,
  rows: Record<string, string>[],
): Promise<{ ok?: boolean; error?: string }> {
  await requireAdminSession(["admin"]);
  const db = createAdminClient();
  const { error } = await db.schema("commerce").from("import_job_rows").insert({ job_id: jobId, chunk_index: chunkIndex, rows });
  if (error) return { error: `Ridade salvestamine ebaõnnestus (tükk ${chunkIndex + 1}).` };
  return { ok: true };
}

/** Viimane lõpetamata töö, mida lehe avamisel automaatselt jätkata. */
export async function getResumableImportJob(): Promise<{ job: ImportJobState | null; error?: string }> {
  await requireAdminSession(["admin"]);
  const db = createAdminClient();
  const { data, error } = await db.schema("commerce").from("import_jobs")
    .select(JOB_COLUMNS)
    .in("status", ["queued", "processing", "failed"])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) return { job: null, error: "Importi ei õnnestunud laadida." };
  if (!data) return { job: null };
  const record = data as unknown as Record<string, unknown>;
  // Värskelt loodud töö võib alles faile üles laadida — teine sessioon ei tohi vahele segada.
  if (record.status === "queued" && Date.now() - new Date(String(record.updated_at ?? 0)).getTime() < 10 * 60 * 1000) {
    return { job: null };
  }
  return { job: toJobState(record) };
}

export async function cancelImportJob(jobId: string): Promise<{ ok?: boolean; error?: string }> {
  await requireAdminSession(["admin"]);
  const db = createAdminClient();
  const { error } = await db.schema("commerce").from("import_jobs")
    .update({ status: "cancelled", updated_at: new Date().toISOString() })
    .eq("id", jobId).in("status", ["queued", "processing", "failed"]);
  if (error) return { error: "Tühistamine ebaõnnestus." };
  return { ok: true };
}

/** Nullib ebaõnnestunud tükid ja lubab tööl uuesti proovida. */
export async function retryImportJob(jobId: string): Promise<{ ok?: boolean; error?: string }> {
  await requireAdminSession(["admin"]);
  const db = createAdminClient();
  const now = new Date().toISOString();
  await db.schema("commerce").from("import_job_rows")
    .update({ status: "pending", attempts: 0, last_error: null, updated_at: now })
    .eq("job_id", jobId).eq("status", "failed");
  const { error } = await db.schema("commerce").from("import_jobs")
    .update({ status: "processing", last_error: null, updated_at: now }).eq("id", jobId);
  if (error) return { error: "Uuesti proovimine ebaõnnestus." };
  return { ok: true };
}

/**
 * Töötleb ühe tüki: võrdleb read kataloogiga ja rakendab ainult muutunud read.
 * Klient kutsub seda järjest, kuni `done` on true. Kõik olekud on andmebaasis,
 * seega katkenud sessioon jätkub hiljem täpselt samast tükist.
 */
export async function runImportJobStep(jobId: string): Promise<ImportJobState & {
  done: boolean;
  waiting?: boolean;
  phase: string;
}> {
  await requireAdminSession(["admin"]);
  const db = createAdminClient();
  const now = () => new Date().toISOString();

  const { data: jobData, error: jobError } = await db.schema("commerce").from("import_jobs")
    .select(`${JOB_COLUMNS},mode,mapping,files`).eq("id", jobId).maybeSingle();
  if (jobError || !jobData) {
    return { id: jobId, fileName: null, status: "failed", totalRows: 0, processedRows: 0, summary: mergeSummary(null), lastError: "Importi ei leitud.", done: true, phase: "Importi ei leitud." };
  }
  const job = jobData as unknown as Record<string, unknown>;
  const state = toJobState(job);
  if (state.status === "cancelled") return { ...state, done: true, phase: "Import on tühistatud." };
  if (state.status === "done") return { ...state, done: true, phase: "Import on lõpetatud." };

  if (state.status !== "processing") {
    await db.schema("commerce").from("import_jobs").update({ status: "processing", updated_at: now() }).eq("id", jobId);
  }

  // Eelmisest katkenud sessioonist jäänud „töös" tükid vabastatakse.
  await db.schema("commerce").from("import_job_rows")
    .update({ status: "pending", updated_at: now() })
    .eq("job_id", jobId).eq("status", "processing")
    .lt("claimed_at", new Date(Date.now() - 10 * 60 * 1000).toISOString());

  const { data: claimed, error: claimError } = await db.schema("commerce").rpc("claim_import_chunk", { p_job_id: jobId });
  if (claimError) return { ...state, done: false, phase: `Järgmise tüki võtmine ebaõnnestus: ${claimError.message}`, lastError: claimError.message };

  const chunk = ((claimed ?? []) as Array<{ chunk_index: number; rows: Record<string, string>[]; attempts: number }>)[0];

  if (!chunk) {
    const { data: chunkRows } = await db.schema("commerce").from("import_job_rows").select("status").eq("job_id", jobId);
    const list = (chunkRows ?? []) as Array<{ status: string }>;
    const open = list.filter((r) => r.status === "pending" || r.status === "processing").length;
    const failed = list.filter((r) => r.status === "failed").length;
    if (open > 0) {
      return { ...state, status: "processing", done: false, waiting: true, phase: "Teine töö jätkab seda importi…" };
    }
    // Kui kõiki rühmi ei jõudnudki üles laadida, ei tohi tööd valminuks lugeda.
    if (list.length < Math.ceil(state.totalRows / IMPORT_JOB_CHUNK_ROWS)) {
      const message = "Faili ridade laadimine jäi pooleli. Laadi sama fail uuesti.";
      await db.schema("commerce").from("import_jobs")
        .update({ status: "failed", last_error: message, updated_at: now() }).eq("id", jobId);
      return { ...state, status: "failed", lastError: message, done: true, phase: message };
    }
    const finalStatus = failed > 0 ? "failed" : "done";
    await db.schema("commerce").from("import_jobs").update({ status: finalStatus, updated_at: now() }).eq("id", jobId);
    if (finalStatus === "done") {
      const jobFiles = (job.files ?? []) as Array<{ path: string }>;
      for (const file of jobFiles) await deleteArchive(file.path);
    }
    const finalState = { ...state, status: finalStatus as ImportJobState["status"] };
    return {
      ...finalState,
      done: true,
      phase: finalStatus === "done" ? "Import on lõpetatud." : "Import lõppes vigadega — vaata veateateid ja proovi uuesti.",
    };
  }

  const from = chunk.chunk_index * IMPORT_JOB_CHUNK_ROWS + 1;
  const to = from + chunk.rows.length - 1;
  try {
    const compareFd = new FormData();
    compareFd.set("payload", JSON.stringify({ rows: chunk.rows, mode: job.mode, mapping: job.mapping, files: job.files }));
    const compared = await compareImport({}, compareFd);
    if (!compared.results) throw new Error(compared.error ?? "Võrdlemine ebaõnnestus.");
    const results = compared.results;

    // Rakendatakse muutunud read + sama ISBN-i muud read (duplikaatide järjekord).
    const changedSkus = new Set(
      results.filter((r) => r.status === "update" || r.status === "new").map((r) => r.sku.trim().toUpperCase()),
    );
    const applyRows = results
      .filter((r) => changedSkus.has(r.sku.trim().toUpperCase()) && r.status !== "conflict" && r.status !== "invalid")
      .sort((a, b) => a.row - b.row)
      .map((r) => chunk.rows[r.row - 1])
      .filter((row): row is Record<string, string> => Boolean(row));

    const errors: Array<{ sku: string; title: string; error: string }> = results
      .filter((r) => r.status === "invalid" || r.status === "conflict")
      .map((r) => ({ sku: r.sku, title: r.title, error: (r.errors ?? []).join(", ") || r.status }));

    let appliedCount = 0;
    let mediaSynced = 0;
    let mediaFailed = 0;
    let mediaSkipped = 0;
    if (applyRows.length > 0) {
      const applyFd = new FormData();
      applyFd.set("payload", JSON.stringify({ rows: applyRows, mode: job.mode, mapping: job.mapping, files: job.files, keepFiles: true }));
      const applied = await applyImport({}, applyFd);
      if (!applied.success) throw new Error(applied.error ?? "Rakendamine ebaõnnestus.");
      appliedCount = applied.applied ?? 0;
      mediaSynced = applied.mediaSynced ?? 0;
      mediaFailed = applied.mediaFailed ?? 0;
      mediaSkipped = applied.mediaSkipped ?? 0;
      errors.push(...(applied.failed ?? []));
    }

    await db.schema("commerce").from("import_job_rows")
      .update({ status: "done", last_error: null, updated_at: now() })
      .eq("job_id", jobId).eq("chunk_index", chunk.chunk_index);

    // Kõik selle tüki tooted, millel puudub kaas või galerii, pannakse meedia-
    // järjekorda. See töötab ka muutmata ridade kohta ja jätkub järgmises sessioonis.
    try {
      const skuField = (job.mapping as Record<string, string>).sku || "isbn";
      const chunkSkus = chunk.rows.map((row) => String(row[skuField] ?? "").trim()).filter(Boolean);
      const mediaRefs: Array<{ sku: string; productId: string }> = [];
      for (let i = 0; i < chunkSkus.length; i += MEDIA_LOOKUP_CHUNK) {
        const { data } = await db.schema("commerce").from("products")
          .select("id,sku").in("sku", chunkSkus.slice(i, i + MEDIA_LOOKUP_CHUNK));
        for (const p of (data ?? []) as Array<{ id: string; sku: string }>) {
          mediaRefs.push({ sku: String(p.sku), productId: String(p.id) });
        }
      }
      await enqueueMediaQueue(db, await filterProductsMissingMedia(db, mediaRefs));
    } catch (mediaErr) {
      // Meediajärjekord ei tohi juba rakendatud andmete importi tagasi pöörata.
      console.error("import: meedia järjekorda lisamine ebaõnnestus", mediaErr);
    }

    const prev = state.summary;
    const changedRows = results
      .filter((r) => r.status === "update" || r.status === "new")
      .map((r) => ({
        sku: r.sku,
        title: r.title,
        status: r.status as "update" | "new",
        changes: r.changes.slice(0, 20),
      }));
    const next: ImportJobSummary = {
      new: prev.new + results.filter((r) => r.status === "new").length,
      update: prev.update + results.filter((r) => r.status === "update").length,
      unchanged: prev.unchanged + results.filter((r) => r.status === "unchanged").length,
      conflict: prev.conflict + results.filter((r) => r.status === "conflict").length,
      invalid: prev.invalid + results.filter((r) => r.status === "invalid").length,
      applied: prev.applied + appliedCount,
      mediaSynced: prev.mediaSynced + mediaSynced,
      mediaFailed: prev.mediaFailed + mediaFailed,
      mediaSkipped: prev.mediaSkipped + mediaSkipped,
      errors: [...prev.errors, ...errors].slice(0, 200),
      changes: [...prev.changes, ...changedRows].slice(0, 200),
    };
    const processed = state.processedRows + chunk.rows.length;
    await db.schema("commerce").from("import_jobs")
      .update({ processed_rows: processed, summary: next, last_error: null, updated_at: now() }).eq("id", jobId);

    return {
      ...state, status: "processing", processedRows: processed, summary: next, done: false,
      phase: `Read ${from}–${to} valmis: ${next.update} uuendust, ${next.new} uut, ${appliedCount} rakendatud.`,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Tundmatu viga";
    const nextStatus = chunk.attempts >= JOB_MAX_ATTEMPTS ? "failed" : "pending";
    await db.schema("commerce").from("import_job_rows")
      .update({ status: nextStatus, last_error: message, updated_at: now() })
      .eq("job_id", jobId).eq("chunk_index", chunk.chunk_index);
    await db.schema("commerce").from("import_jobs")
      .update({ last_error: `Read ${from}–${to}: ${message}`, updated_at: now() }).eq("id", jobId);
    return {
      ...state, status: "processing", lastError: message, done: false,
      phase: `Read ${from}–${to} ebaõnnestus (katse ${chunk.attempts}/${JOB_MAX_ATTEMPTS}): ${message}`,
    };
  }
}
