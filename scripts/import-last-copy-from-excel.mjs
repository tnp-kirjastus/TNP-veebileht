// One-off: kannab tootefaili veeru "VIIMANE EKSEMPLAR" (x = viimane eksemplar)
// andmebaasi commerce.products.is_last_copy (migratsioon 045). Teisi välju ei
// puuduta. Märge sünkroniseeritakse mõlemas suunas: tähistamata tootelt
// eemaldatakse vana märge.
//
// Kasutus:
//   node --env-file=.env.local scripts/import-last-copy-from-excel.mjs            # eelvaade
//   node --env-file=.env.local scripts/import-last-copy-from-excel.mjs --apply    # rakenda
//   ... --file "tee/failini.xlsx"

import XLSX from "xlsx";
import { createClient } from "@supabase/supabase-js";

const args = process.argv.slice(2);
const APPLY = args.includes("--apply");
const fileArg = args.indexOf("--file");
const EXCEL_PATH = fileArg >= 0 ? args[fileArg + 1] : process.env.EXCEL_PATH || "raamatud (uuele veebilehele) - korrastatud 28.09.2026.xlsx";
const COLUMN = "VIIMANE EKSEMPLAR";

if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
  console.error("Puuduvad Supabase'i keskkonnamuutujad. Käivita: node --env-file=.env.local scripts/import-last-copy-from-excel.mjs");
  process.exit(1);
}

function normalizeSku(value) {
  if (value == null || value === "") return "";
  if (typeof value === "number") return String(Math.round(value));
  return String(value).trim().replace(/[^0-9Xx]/g, "").toUpperCase();
}

function isMarked(value) {
  const v = String(value ?? "").trim().toLowerCase();
  return v === "x" || v === "jah" || v === "1" || v === "true";
}

const wb = XLSX.readFile(EXCEL_PATH);
const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: "", raw: true });

const markedBySku = new Map();
for (const row of rows) {
  if (!isMarked(row[COLUMN])) continue;
  const sku = normalizeSku(row.SKU);
  if (!sku) continue;
  if (!markedBySku.has(sku)) markedBySku.set(sku, String(row.Title ?? ""));
}

console.log(`Fail: ${EXCEL_PATH}`);
console.log(`Excel: ${markedBySku.size} „${COLUMN}“ märgisega raamatut`);

const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const products = [];
let from = 0;
while (true) {
  const { data, error } = await db
    .schema("commerce").from("products")
    .select("id,sku,title_et,is_last_copy")
    .range(from, from + 999);
  if (error) { console.error("DB lugemine ebaõnnestus:", error.message); process.exit(1); }
  if (!data || data.length === 0) break;
  products.push(...data);
  if (data.length < 1000) break;
  from += 1000;
}

const bySku = new Map(products.map((p) => [normalizeSku(p.sku), p]));
const toSet = [];
const toClear = [];
const missingInDb = [];

for (const [sku, title] of markedBySku) {
  const product = bySku.get(sku);
  if (!product) { missingInDb.push({ sku, title }); continue; }
  if (!product.is_last_copy) toSet.push({ ...product, sku, title: product.title_et });
}
for (const product of products) {
  if (!product.is_last_copy) continue;
  if (!markedBySku.has(normalizeSku(product.sku))) toClear.push(product);
}

console.log(`Lisatavaid märgiseid: ${toSet.length}; eemaldatavaid: ${toClear.length}`);
if (missingInDb.length) {
  console.log(`Andmebaasis puuduvad (${missingInDb.length}):`);
  for (const m of missingInDb) console.log(`  ${m.sku}  ${m.title}`);
}

if (!APPLY) {
  console.log("\nEelvaade. Rakendamiseks lisa --apply.");
  process.exit(0);
}

let applied = 0;
const failed = [];
for (const [value, items] of [[true, toSet], [false, toClear]]) {
  for (const item of items) {
    const { error } = await db.schema("commerce").from("products")
      .update({ is_last_copy: value }).eq("id", item.id);
    if (error) failed.push({ sku: item.sku, error: error.message });
    else applied++;
  }
}
console.log(`Rakendatud: ${applied}, ebaõnnestus: ${failed.length}`);
for (const f of failed.slice(0, 20)) console.log(`  FAIL ${f.sku}: ${f.error}`);
