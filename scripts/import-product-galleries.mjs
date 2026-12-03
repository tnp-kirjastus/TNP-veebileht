// Impordib vana tnp.ee (WooCommerce) tootegaleriid uude poodi:
// laeb galerii pildid alla, töötleb need webp-iks, üleslaadib Supabase
// Storage'i (covers bucket, võti products/<id>/gallery/<hash>.webp) ja
// kirjutab read commerce.product_images tabelisse.
//
// Kasutus:
//   node scripts/import-product-galleries.mjs --sku 9789916178539
//   node scripts/import-product-galleries.mjs --sku 9789916178539,9789916178942 --apply
//
// Vaikimisi on režiim eelvaade (ei laadi üles ega muuda andmebaasi).

import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import sharp from "sharp";

const OLD_SITE = "https://tnp.ee";
const BUCKET = "covers";
const MAX_WIDTH = 1600;
const MAX_HEIGHT = 1600;
const WEBP_QUALITY = 82;
const MAX_PIXELS = 80_000_000;

function loadEnv() {
  const env = {};
  for (const line of readFileSync(".env.local", "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/);
    if (match) env[match[1]] = match[2].replace(/^["']|["']$/g, "");
  }
  return env;
}

function parseArgs(argv) {
  const skus = [];
  let apply = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--apply") apply = true;
    else if (arg === "--sku") {
      const value = argv[++i];
      if (!value) throw new Error("--sku vajab väärtust");
      skus.push(...value.split(",").map((sku) => sku.trim()).filter(Boolean));
    } else if (arg.startsWith("--sku=")) {
      skus.push(...arg.slice("--sku=".length).split(",").map((sku) => sku.trim()).filter(Boolean));
    } else {
      throw new Error(`Tundmatu argument: ${arg}`);
    }
  }
  if (skus.length === 0) throw new Error("Anna vähemalt üks ISBN: --sku 978...");
  return { skus: [...new Set(skus)], apply };
}

function decodeHtml(value) {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&#0?38;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'");
}

async function fetchText(url) {
  const response = await fetch(url, { headers: { "user-agent": "tnp-store-gallery-import" } });
  if (!response.ok) throw new Error(`${url} → HTTP ${response.status}`);
  return response.text();
}

async function fetchJson(url) {
  const response = await fetch(url, { headers: { "user-agent": "tnp-store-gallery-import" } });
  if (!response.ok) throw new Error(`${url} → HTTP ${response.status}`);
  return response.json();
}

async function findOldProduct(product) {
  const searchUrl = `${OLD_SITE}/wp-json/wp/v2/product?search=${encodeURIComponent(product.title_et)}&per_page=10`;
  const candidates = await fetchJson(searchUrl);
  for (const candidate of candidates) {
    const html = await fetchText(candidate.link);
    if (html.includes(product.sku)) return { link: candidate.link, html };
  }
  throw new Error(`Vana tnp.ee toodet ei leitud (${product.sku} ${product.title_et})`);
}

function galleryUrls(html) {
  const urls = [...html.matchAll(/data-large_image="([^"]+)"/g)].map((match) => decodeHtml(match[1]));
  const unique = [...new Set(urls)];
  // WooCommerce galerii esimene pilt on toote kaanepilt, mida kuvatakse
  // tootelehel juba eraldi. Ülejäänud on galerii lisapildid.
  return unique.slice(1);
}

function absoluteUrl(value) {
  return new URL(value, OLD_SITE).toString();
}

async function downloadImage(url) {
  const response = await fetch(url, { headers: { "user-agent": "tnp-store-gallery-import" } });
  if (!response.ok) throw new Error(`${url} → HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

async function processImage(buffer) {
  return sharp(buffer, { limitInputPixels: MAX_PIXELS, failOn: "error" })
    .rotate()
    .resize({ width: MAX_WIDTH, height: MAX_HEIGHT, fit: "inside", withoutEnlargement: true })
    .webp({ quality: WEBP_QUALITY, effort: 4 })
    .toBuffer();
}

async function main() {
  const { skus, apply } = parseArgs(process.argv.slice(2));
  const env = loadEnv();
  const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false },
  });

  console.log(`${apply ? "APPLY" : "PREVIEW"} — galerii import: ${skus.join(", ")}`);

  const summary = { apply, products: [] };

  for (const sku of skus) {
    const { data: product, error } = await db
      .schema("commerce")
      .from("products")
      .select("id,sku,title_et,cover_image")
      .eq("sku", sku)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!product) throw new Error(`Toodet ei leitud: ${sku}`);

    console.log(`\n${product.sku} ${product.title_et}`);
    const oldProduct = await findOldProduct(product);
    const urls = galleryUrls(oldProduct.html);
    console.log(`  vana leht: ${oldProduct.link}`);
    console.log(`  galerii pilte: ${urls.length}`);

    const uploaded = [];
    const failed = [];

    for (const [index, rawUrl] of urls.entries()) {
      const url = absoluteUrl(rawUrl);
      try {
        if (!apply) {
          console.log(`  ${index + 1}. ${url}`);
          continue;
        }
        const source = await downloadImage(url);
        const processed = await processImage(source);
        const hash = createHash("sha256").update(processed).digest("hex");
        const objectKey = `products/${product.id}/gallery/${hash}.webp`;
        const { error: uploadError } = await db.storage.from(BUCKET).upload(objectKey, processed, {
          contentType: "image/webp",
          cacheControl: "public, max-age=31536000, immutable",
          upsert: true,
        });
        if (uploadError) throw uploadError;
        uploaded.push(objectKey);
        console.log(`  ${index + 1}. ${url} → ${objectKey}`);
      } catch (imageError) {
        failed.push({ url, error: imageError.message });
        console.error(`  ${index + 1}. FAIL ${url}: ${imageError.message}`);
      }
    }

    if (apply && uploaded.length > 0) {
      const { error: deleteError } = await db
        .schema("commerce")
        .from("product_images")
        .delete()
        .eq("product_id", product.id);
      if (deleteError) throw new Error(deleteError.message);

      const rows = uploaded.map((url, index) => ({
        product_id: product.id,
        url,
        sort_order: index + 1,
      }));
      const { error: insertError } = await db.schema("commerce").from("product_images").insert(rows);
      if (insertError) throw new Error(insertError.message);
      console.log(`  DB: ${rows.length} galeriipilti salvestatud`);
    }

    summary.products.push({ sku, title: product.title_et, found: urls.length, uploaded: uploaded.length, failed });
  }

  console.log(`\n${JSON.stringify(summary, null, 2)}`);
  if (summary.products.some((product) => product.failed.length > 0)) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
