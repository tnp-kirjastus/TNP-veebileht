// Kategooriate ühekordne sünk tabelist (Kategooria 1/2, Alamkategooria 1/2).
//
// Kasutus:
//   node --env-file=.env.local scripts/sync-categories-from-excel.mjs            # eelvaade
//   node --env-file=.env.local scripts/sync-categories-from-excel.mjs --apply    # rakenda
//   ... --file "tee/failini.xlsx"
//
// Reeglid:
// - Puudutatakse ainult tooteid, mille neljast kategooriaveerust vähemalt üks
//   lahter on täidetud. Täiesti tühjade ridade (arhiiv) seoseid ei muudeta.
// - Tundmatu kategoorianimi = viga ja midagi ei muudeta.
// - Rakendamisel eemaldatakse muutunud toodetelt vanad seosed ja lisatakse
//   tabeli omad. Skript on idempotentne: kordusjooks ei tee enam muudatusi.

import XLSX from "xlsx";
import { createClient } from "@supabase/supabase-js";

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const fileArg = args.indexOf("--file");
const file = fileArg >= 0 ? args[fileArg + 1] : "raamatud (uuele veebilehele) - korrastatud 28.09.2026.xlsx";
const CAT_COLS = ["Kategooria 1", "Alamkategooria 1", "Kategooria 2", "Alamkategooria 2"];
const DELETE_CHUNK = 100;
const INSERT_CHUNK = 500;

const normSku = (value) => (typeof value === "number" ? String(Math.trunc(value)) : String(value).trim());

const wb = XLSX.readFile(file);
const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: "", raw: true });

const db = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false, autoRefreshToken: false } },
);

async function fetchAll(queryFactory) {
  const out = [];
  let from = 0;
  while (true) {
    const { data, error } = await queryFactory().range(from, from + 999);
    if (error) throw new Error(error.message);
    if (!data || data.length === 0) break;
    out.push(...data);
    if (data.length < 1000) break;
    from += 1000;
  }
  return out;
}

const cats = await fetchAll(() => db.schema("commerce").from("categories").select("id,name_et,parent_id"));
const catById = new Map(cats.map((c) => [c.id, c]));
const catByName = new Map(cats.map((c) => [c.name_et, c]));
const products = await fetchAll(() => db.schema("commerce").from("products").select("id,sku,title_et,slug").order("id"));
const pc = await fetchAll(() => db.schema("commerce").from("product_categories").select("product_id,category_id"));
const bySku = new Map(products.map((p) => [String(p.sku), p]));

const oldByProduct = new Map();
for (const link of pc) {
  if (!oldByProduct.has(link.product_id)) oldByProduct.set(link.product_id, new Set());
  oldByProduct.get(link.product_id).add(link.category_id);
}

const expectedByProduct = new Map();
const unknownNames = new Set();
let rowsWithCategories = 0;
for (const row of rows) {
  const names = [...new Set(CAT_COLS.map((col) => String(row[col] ?? "").trim()).filter(Boolean))];
  if (names.length === 0) continue;
  rowsWithCategories++;
  const product = bySku.get(normSku(row.SKU));
  if (!product) continue;
  const ids = new Set();
  for (const name of names) {
    const category = catByName.get(name);
    if (!category) { unknownNames.add(name); continue; }
    ids.add(category.id);
  }
  expectedByProduct.set(product.id, ids);
}

if (unknownNames.size > 0) {
  console.error("TUNDMATUD KATEGOORIANIMED (midagi ei muudetud):");
  for (const name of unknownNames) console.error(`- "${name}"`);
  process.exitCode = 1;
} else {
  const changed = [];
  let removed = 0;
  let added = 0;
  for (const [productId, expected] of expectedByProduct) {
    const old = oldByProduct.get(productId) ?? new Set();
    const toRemove = [...old].filter((id) => !expected.has(id));
    const toAdd = [...expected].filter((id) => !old.has(id));
    if (toRemove.length || toAdd.length) changed.push({ productId, expected, toRemove, toAdd });
    removed += toRemove.length;
    added += toAdd.length;
  }

  console.log(`Fail: ${file}`);
  console.log(`Kategooriaveergudega ridu: ${rowsWithCategories}; tooteid tabelis: ${expectedByProduct.size}`);
  console.log(`Muutuvaid tooteid: ${changed.length}; eemaldatavaid seoseid: ${removed}; lisatavaid seoseid: ${added}`);

  if (apply && changed.length > 0) {
    // Kustuta ainult tooted, millel on tabelis mitteolevaid vanu seoseid.
    const toReset = changed.filter((c) => c.toRemove.length > 0);
    for (let i = 0; i < toReset.length; i += DELETE_CHUNK) {
      const chunk = toReset.slice(i, i + DELETE_CHUNK).map((c) => c.productId);
      const { error } = await db.schema("commerce").from("product_categories").delete().in("product_id", chunk);
      if (error) throw new Error(`Kustutamine ebaõnnestus: ${error.message}`);
      console.log(`Kustutatud ${Math.min(i + DELETE_CHUNK, toReset.length)}/${toReset.length} toote seosed`);
    }

    // Kustutatud toodetel tuleb lisada kogu oodatud hulk; teistel piisab puuduvatest.
    const inserts = changed.flatMap((c) =>
      (c.toRemove.length > 0 ? [...c.expected] : c.toAdd).map((categoryId) => ({ product_id: c.productId, category_id: categoryId })),
    );
    for (let i = 0; i < inserts.length; i += INSERT_CHUNK) {
      const chunk = inserts.slice(i, i + INSERT_CHUNK);
      const { error } = await db.schema("commerce").from("product_categories")
        .upsert(chunk, { onConflict: "product_id,category_id", ignoreDuplicates: true });
      if (error) throw new Error(`Lisamine ebaõnnestus: ${error.message}`);
      console.log(`Lisatud ${Math.min(i + INSERT_CHUNK, inserts.length)}/${inserts.length} seost`);
    }

    // Verifikatsioon: võrdle andmebaasi seisu tabeli ootuseqa.
    const after = await fetchAll(() => db.schema("commerce").from("product_categories").select("product_id,category_id"));
    const afterByProduct = new Map();
    for (const link of after) {
      if (!afterByProduct.has(link.product_id)) afterByProduct.set(link.product_id, new Set());
      afterByProduct.get(link.product_id).add(link.category_id);
    }
    let mismatches = 0;
    for (const [productId, expected] of expectedByProduct) {
      const actual = afterByProduct.get(productId) ?? new Set();
      if (actual.size !== expected.size || [...expected].some((id) => !actual.has(id))) mismatches++;
    }
    console.log(mismatches === 0 ? "VERIFIKATSIOON OK — kõik kategooriad vastavad tabelile." : `VERIFIKATSIOON: ${mismatches} tootel erineb seis tabelist!`);
    if (mismatches > 0) process.exitCode = 1;
  } else if (!apply) {
    console.log("Eelvaade. Rakendamiseks lisa --apply.");
  } else {
    console.log("Muudatusi pole.");
  }
}
