// Kontrollib, kas andmebaasi legacy kaanefailiviited (public/covers) vastavad
// kettal olevatele failinimedele. Linux/Vercel on tõstutundlik, seega
// `978...jpg` ja `978...JPG` on erinevad failid.
//
// Kasutus:
//   node scripts/check-cover-files.mjs        # raport
//   node scripts/check-cover-files.mjs --fix  # nimeta failid DB viite järgi ümber

import { existsSync, readdirSync, readFileSync, renameSync } from "node:fs";
import { basename, join } from "node:path";
import { createClient } from "@supabase/supabase-js";

const COVERS_DIR = join(process.cwd(), "public", "covers");
const FIX = process.argv.includes("--fix");

function loadEnv() {
  const env = {};
  for (const line of readFileSync(".env.local", "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/);
    if (match) env[match[1]] = match[2].replace(/^["']|["']$/g, "");
  }
  return env;
}

function renameCaseOnly(from, to) {
  const temp = `${from}.__rename_tmp__`;
  renameSync(from, temp);
  renameSync(temp, to);
}

const env = loadEnv();
const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const files = readdirSync(COVERS_DIR);
const byLower = new Map();
for (const file of files) {
  const key = file.toLowerCase();
  const list = byLower.get(key) ?? [];
  list.push(file);
  byLower.set(key, list);
}

const products = [];
for (let from = 0; ; from += 1000) {
  const { data, error } = await db
    .schema("commerce")
    .from("products")
    .select("sku,title_et,cover_image")
    .not("cover_image", "is", null)
    .order("sku")
    .range(from, from + 999);
  if (error) throw new Error(error.message);
  products.push(...data);
  if (data.length < 1000) break;
}

const exact = [];
const mismatches = [];
const missing = [];
const ambiguous = [];

for (const product of products) {
  const cover = product.cover_image;
  if (!cover || cover.startsWith("products/") || cover.startsWith("http://") || cover.startsWith("https://")) continue;
  const name = basename(cover);
  if (existsSync(join(COVERS_DIR, name))) {
    exact.push({ sku: product.sku, name });
    continue;
  }
  const candidates = byLower.get(name.toLowerCase()) ?? [];
  if (candidates.length === 1) {
    if (FIX) {
      renameCaseOnly(join(COVERS_DIR, candidates[0]), join(COVERS_DIR, name));
      exact.push({ sku: product.sku, name, renamedFrom: candidates[0] });
    } else {
      mismatches.push({ sku: product.sku, title: product.title_et, db: name, file: candidates[0] });
    }
  } else if (candidates.length > 1) {
    ambiguous.push({ sku: product.sku, title: product.title_et, db: name, files: candidates });
  } else {
    missing.push({ sku: product.sku, title: product.title_et, db: name });
  }
}

console.log(JSON.stringify({
  mode: FIX ? "fix" : "check",
  checked: products.length,
  exact: exact.length,
  renamed: FIX ? exact.filter((item) => item.renamedFrom).length : 0,
  mismatches,
  missing,
  ambiguous,
}, null, 2));

if (!FIX && (mismatches.length || missing.length || ambiguous.length)) process.exitCode = 1;
if (FIX && (missing.length || ambiguous.length)) process.exitCode = 1;
