#!/usr/bin/env node
/**
 * Ühekordne skript: genereerib olemasolevatele kaanepiltidele responsiivsed
 * variandid (_w400/_w800), mis impordi pilditöötluses (src/lib/media.ts)
 * lisandusid. Uued impordid teevad variandid automaatselt — see skript on
 * vaja ainult vanade kaante jaoks.
 *
 * Käivita: npm run covers:variants [-- --dry-run] [-- --limit=100]
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import sharp from "sharp";

const ROOT = process.cwd();
const BUCKET = "covers";
const VARIANT_WIDTHS = [400, 800];
const WEBP_QUALITY = 86;
const MAX_PIXELS = 40_000_000;
const DRY_RUN = process.argv.includes("--dry-run");
const LIMIT = Number(process.argv.find((a) => a.startsWith("--limit="))?.split("=")[1] ?? 0) || Infinity;

function loadEnv() {
  const env = {};
  for (const line of readFileSync(join(ROOT, ".env.local"), "utf8").split("\n")) {
    const i = line.indexOf("=");
    if (i > 0) env[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return env;
}

const variantKey = (key, w) => key.replace(/\.webp$/, `_w${w}.webp`);

async function listAllObjects(db) {
  // Storage list() on lehitsetav kausta kaupa: products/<productId>/<hash>.webp
  const { data: topLevel, error } = await db.storage.from(BUCKET).list("products", { limit: 10000 });
  if (error) throw new Error(`Bucketi listimine ebaõnnestus: ${error.message}`);
  const files = [];
  for (const dir of topLevel ?? []) {
    // Kaustakirjetel on id=null; failid otse "products/" juures (neid ei tohiks olla) liidame samuti
    if (dir.name.endsWith(".webp")) {
      files.push(`products/${dir.name}`);
      continue;
    }
    const prefix = `products/${dir.name}`;
    let offset = 0;
    while (true) {
      const { data, error: lErr } = await db.storage.from(BUCKET).list(prefix, { limit: 1000, offset });
      if (lErr) throw new Error(`Listimine ebaõnnestus (${prefix}): ${lErr.message}`);
      if (!data || data.length === 0) break;
      for (const f of data) {
        if (f.name.endsWith(".webp")) files.push(`${prefix}/${f.name}`);
      }
      if (data.length < 1000) break;
      offset += 1000;
    }
  }
  return files;
}

async function main() {
  const env = loadEnv();
  const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);

  console.log(DRY_RUN ? "DRY-RUN — midagi ei kirjutata." : "Kirjutatakse variandid.");
  const all = await listAllObjects(db);
  const keys = new Set(all);
  const originals = all.filter((k) => !/_w\d+\.webp$/.test(k));
  const todo = originals.filter((k) => VARIANT_WIDTHS.some((w) => !keys.has(variantKey(k, w))));

  console.log(`Kaani kokku: ${originals.length}, variante puudu: ${todo.length}`);
  let done = 0;
  let failed = 0;
  for (const key of todo) {
    if (done >= LIMIT) break;
    try {
      const { data, error } = await db.storage.from(BUCKET).download(key);
      if (error || !data) throw new Error(error?.message ?? "allalaadimine ebaõnnestus");
      const source = Buffer.from(await data.arrayBuffer());

      if (!DRY_RUN) {
        for (const w of VARIANT_WIDTHS) {
          const buffer = await sharp(source, { limitInputPixels: MAX_PIXELS, failOn: "error" })
            .rotate()
            .resize({ width: w, fit: "inside", withoutEnlargement: true })
            .webp({ quality: WEBP_QUALITY, effort: 4 })
            .toBuffer();
          const { error: upErr } = await db.storage.from(BUCKET).upload(variantKey(key, w), buffer, {
            contentType: "image/webp",
            cacheControl: "public, max-age=31536000, immutable",
            upsert: true,
          });
          if (upErr) throw new Error(upErr.message);
        }
      }
      done++;
      if (done % 50 === 0) console.log(`  …${done}/${todo.length}`);
    } catch (err) {
      failed++;
      console.error(`  VIGA: ${key}: ${err.message}`);
    }
  }
  console.log(`Valmis: ${done} töödeldud${failed ? `, ${failed} ebaõnnestus` : ""}.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
