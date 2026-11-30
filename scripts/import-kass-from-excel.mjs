// One-off: kannab tootefaili veeru "KASS" (x = kassivalikus) andmebaasi
// commerce.products.is_cat_pick (migratsioon 041). Teisi välju ei puuduta.
// Kasutus:
//   node scripts/import-kass-from-excel.mjs --preview   # kuivjooks, midagi ei kirjuta
//   node scripts/import-kass-from-excel.mjs             # rakendab muudatused
// Vajalik Windowsis: NODE_OPTIONS=--use-system-ca (Supabase'i sertifikaat).

import XLSX from "xlsx";
import { readFileSync } from "fs";

const PREVIEW = process.argv.includes("--preview");
const EXCEL_PATH = process.env.EXCEL_PATH || "raamatud (uuele veebilehele) - korrastatud 28.09.2026.xlsx";

function normalizeSku(value) {
  if (value == null || value === "") return "";
  if (typeof value === "number") return String(Math.round(value));
  return String(value).trim().replace(/[^0-9Xx]/g, "").toUpperCase();
}

// --- Loe Excel ---
const wb = XLSX.readFile(EXCEL_PATH);
const sheet = wb.Sheets[wb.SheetNames[0]];
const rows = XLSX.utils.sheet_to_json(sheet, { defval: "", raw: true });

const kassBySku = new Map();
for (const row of rows) {
  const marked = String(row["KASS"] ?? "").trim().toLowerCase();
  if (!(marked === "x" || marked === "jah" || marked === "1" || marked === "true")) continue;
  const sku = normalizeSku(row["SKU"]);
  if (!sku) continue;
  if (!kassBySku.has(sku)) kassBySku.set(sku, String(row["Title"] ?? ""));
}

console.log(`Excel: ${kassBySku.size} KASS-märgisega raamatut`);
for (const [sku, title] of kassBySku) console.log(`  ${sku}  ${title}`);

if (PREVIEW) {
  console.log("\n--preview: andmebaasi ei kirjutatud.");
  process.exit(0);
}

// --- Andmebaas ---
const env = {};
for (const line of readFileSync(new URL("../.env.local", import.meta.url), "utf8").split(/\r?\n/)) {
  const m = line.match(/^([A-Za-z0-9_]+)=(.*)$/);
  if (m) env[m[1]] = m[2].trim();
}
const { createClient } = await import("@supabase/supabase-js");
const supabase = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);

const products = [];
let from = 0;
while (true) {
  const { data, error } = await supabase
    .schema("commerce").from("products")
    .select("id,sku,title_et,is_cat_pick")
    .range(from, from + 999);
  if (error) { console.error("DB lugemine ebaõnnestus:", error.message); process.exit(1); }
  if (!data || data.length === 0) break;
  products.push(...data);
  if (data.length < 1000) break;
  from += 1000;
}

const updates = [];
const missingInDb = [];
for (const [sku, title] of kassBySku) {
  const p = products.find((x) => normalizeSku(x.sku) === sku);
  if (!p) { missingInDb.push({ sku, title }); continue; }
  if (p.is_cat_pick) continue;
  updates.push({ id: p.id, sku, title: p.title_et });
}

console.log(`\nUuendamist vajavad: ${updates.length}`);
if (missingInDb.length) {
  console.log(`Andmebaasis puuduvad (${missingInDb.length}):`);
  for (const m of missingInDb) console.log(`  ${m.sku}  ${m.title}`);
}

let applied = 0;
const failed = [];
for (const u of updates) {
  const { error } = await supabase
    .schema("commerce").from("products")
    .update({ is_cat_pick: true })
    .eq("id", u.id);
  if (error) failed.push({ sku: u.sku, error: error.message });
  else applied++;
}
console.log(`Rakendatud: ${applied}, ebaõnnestus: ${failed.length}`);
for (const f of failed.slice(0, 20)) console.log(`  FAIL ${f.sku}: ${f.error}`);
