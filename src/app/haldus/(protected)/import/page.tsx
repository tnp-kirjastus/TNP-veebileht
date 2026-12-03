"use client";

import { useState, useRef } from "react";
import { createClient } from "@supabase/supabase-js";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { StatusBadge } from "@/components/admin/StatusBadge";
import { compareImport, applyImport, requestArchiveUpload, discardArchive } from "@/app/haldus/import-actions";
import { getCoverUrlClient } from "@/lib/media-url";

interface ImportRow {
  row: number;
  sku: string;
  title: string;
  status: "new" | "update" | "unchanged" | "conflict" | "invalid";
  changes: Array<{ field: string; before: unknown; after: unknown }>;
  errors: string[];
  media?: {
    status: "new" | "replace" | "unchanged" | "missing" | "ambiguous" | "invalid";
    sourceFile: string | null;
    width: number | null;
    height: number | null;
    warning: string | null;
    validationError: string | null;
    willReplace: boolean;
  };
  assets?: string[];
}

type ImportMode = "full" | "partial" | "stock" | "price";

// Veerunimede automaatne vastendamine: võrdlus on väiketähtedega ja
// tühikute/kriipsude suhtes leebe, et "Soodustuse algus", "SILDID" jne
// leiaksid ise õige välja ka siis, kui Exceli päis erineb vaikeväärtusest.
const MAPPING_ALIASES: Record<string, string[]> = {
  sku: ["isbn", "sku"],
  title: ["title", "pealkiri"],
  price: ["price", "hind"],
  sale_price: ["soodushind"],
  stock: ["stock", "laoseis"],
  description: ["content", "description", "kirjeldus"],
  binding: ["toote köide", "kode"],
  pages: ["toote lk", "lehekülgi"],
  release_date: ["toote ilmumiskuupäev", "ilmumiskuupäev"],
  origin: ["eesti/välismaa", "päritolu"],
  is_archived: ["arhiiv"],
  is_upcoming: ["ilmumas"],
  allow_preorder: ["ettetellimus"],
  is_cat: ["kass"],
  is_last_copy: ["viimane eksemplar"],
  categories: ["tootekategooriad", "kategooriad"],
  series: ["toote sari", "sari"],
  authors: ["toote autor", "autorid"],
  translators: ["toote tõlk", "tõlkijad"],
  illustrators: ["toote illustreerija", "illustraatorid"],
  designers: ["toote kujundaja", "toote disainer", "kujundajad"],
  editors: ["toote toimetaja", "toimetajad"],
  sale_start: ["soodustuse algus", "sooduse algus"],
  sale_end: ["soodustuse lõpp", "sooduse lõpp"],
  tags: ["sildid", "kampaaniad", "tag"],
};

function autoMapHeaders(headers: string[]): Record<string, string> {
  const normalize = (value: string) => value.trim().toLowerCase();
  const byNormalized = new Map(headers.map((h) => [normalize(h), h]));
  const mapping: Record<string, string> = {};
  for (const [key, aliases] of Object.entries(MAPPING_ALIASES)) {
    for (const alias of aliases) {
      const header = byNormalized.get(normalize(alias));
      if (header) {
        mapping[key] = header;
        break;
      }
    }
  }
  return mapping;
}

function mediaStatusLabel(s: ImportRow["media"]): string {
  if (!s) return "";
  switch (s.status) {
    case "new": return "Uus";
    case "replace": return "Asendus";
    case "unchanged": return "Muutmata";
    case "missing": return "Puudub";
    case "ambiguous": return "Mitemääratud";
    case "invalid": return "Vigane";
  }
}

function mediaStatusVariant(s: ImportRow["media"]): "active" | "sale" | "out" | undefined {
  if (!s) return undefined;
  switch (s.status) {
    case "new": return "active";
    case "replace": return "sale";
    case "invalid": return "out";
    default: return undefined;
  }
}

export default function ImportPage() {
  const [step, setStep] = useState<"upload" | "compare" | "apply">("upload");
  const [fileData, setFileData] = useState<Record<string, string>[]>([]);
  const [headers, setHeaders] = useState<string[]>([]);
  const [mapping, setMapping] = useState<Record<string, string>>({
    sku: "isbn", title: "title", price: "price", stock: "stock", description: "description",
    categories: "tootekategooriad", authors: "toote_autor", series: "toote_sari",
    sale_price: "soodushind", binding: "toote_koide", pages: "toote_lk",
    release_date: "toote_ilmumiskuupaev", origin: "eesti_valismaa", is_archived: "arhiiv",
    is_cat: "KASS",
  });
  const [mode, setMode] = useState<ImportMode>("partial");
  const [results, setResults] = useState<ImportRow[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [applied, setApplied] = useState<number | null>(null);
  const [assetsApplied, setAssetsApplied] = useState<number>(0);
  const [mediaResult, setMediaResult] = useState({ synced: 0, failed: 0, skipped: 0 });
  const [failedRows, setFailedRows] = useState<Array<{ sku: string; title: string; error: string }>>([]);
  const [packages, setPackages] = useState<Array<{ path: string; name: string; size: number }>>([]);
  const [packagesUploading, setPackagesUploading] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);
  const zipRef = useRef<HTMLInputElement>(null);

  async function loadTableFile(file: File) {
    if (file.name.endsWith(".csv") || file.name.endsWith(".tsv")) {
      const text = await file.text();
      const delim = file.name.endsWith(".tsv") ? "\t" : ",";
      const lines = text.split("\n").filter(Boolean);
      const hdrs = lines[0].split(delim).map((h) => h.trim().replace(/^"|"$/g, ""));
      const rows = lines.slice(1).map((line) => {
        const vals = line.split(delim).map((v) => v.trim().replace(/^"|"$/g, ""));
        const obj: Record<string, string> = {};
        hdrs.forEach((h, i) => { obj[h] = vals[i] ?? ""; });
        return obj;
      });
      setHeaders(hdrs);
      setMapping(autoMapHeaders(hdrs));
      setFileData(rows);
    } else {
      const XLSX = await import("xlsx");
      const data = await file.arrayBuffer();
      const wb = XLSX.read(data, { type: "array" });
      const sheetName = wb.SheetNames[0];
      const sheet = wb.Sheets[sheetName];
      const json = XLSX.utils.sheet_to_json<Record<string, string>>(sheet, { defval: "" });
      const hdrs = Object.keys(json[0] ?? {});
      setHeaders(hdrs);
      setMapping(autoMapHeaders(hdrs));
      setFileData(json);
    }
  }

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError("");
    try {
      await loadTableFile(file);
    } catch (err) {
      setError(`Faili lugemine ebaõnnestus: ${String(err)}`);
    }
  }

  // Paketifailid: mitu ZIP-i ja/või lahtiseid faile (pildid, PDF, doc) korraga —
  // kõik laetakse signeeritud URL-idega otse Storage'isse. Tabelifail
  // (xlsx/csv/tsv), kui see siia sattub, suunatakse tabeli laadimisse.
  async function handlePackages(e: React.ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(e.target.files ?? []);
    if (selected.length === 0) return;
    setError("");

    const tableFile = selected.find((f) => /\.(xlsx|xls|csv|tsv)$/i.test(f.name));
    if (tableFile && fileData.length === 0) {
      try {
        await loadTableFile(tableFile);
      } catch (err) {
        setError(`Tabelifaili lugemine ebaõnnestus: ${String(err)}`);
      }
    }

    const uploadables = selected.filter((f) => f !== tableFile && /\.(zip|jpe?g|png|webp|pdf|docx?)$/i.test(f.name));
    const skipped = selected.filter((f) => f !== tableFile && !uploadables.includes(f));
    if (skipped.length > 0) {
      setError(`Toetamata failitüüp, jäeti vahele: ${skipped.map((f) => f.name).join(", ")}`);
    }

    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    );
    for (const file of uploadables) {
      if (file.size > 200 * 1024 * 1024) {
        setError(`Fail on liiga suur (max 200 MB): ${file.name}`);
        continue;
      }
      setPackagesUploading((n) => n + 1);
      try {
        const ext = file.name.split(".").pop() ?? "bin";
        const { path, token } = await requestArchiveUpload(ext);
        const { error: uploadError } = await supabase.storage
          .from("import-archives")
          .uploadToSignedUrl(path, token, file);
        if (uploadError) throw new Error(uploadError.message);
        setPackages((prev) => [...prev, { path, name: file.name, size: file.size }]);
      } catch (err) {
        setError(`Faili üleslaadimine ebaõnnestus (${file.name}): ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        setPackagesUploading((n) => n - 1);
      }
    }
    if (zipRef.current) zipRef.current.value = "";
  }

  async function removePackage(path: string) {
    setPackages((prev) => prev.filter((p) => p.path !== path));
    await discardArchive(path);
  }

  async function doCompare() {
    setBusy(true);
    setError("");
    try {
      const payload = JSON.stringify({
        rows: fileData, mode, mapping,
        files: packages.map((p) => ({ path: p.path, name: p.name })),
      });
      const fd = new FormData();
      fd.set("payload", payload);
      const result = await compareImport({}, fd);
      if (result.results) {
        setResults(result.results);
        setWarnings(result.warnings ?? []);
        setStep("compare");
      } else {
        setError(result.error ?? "Võrdlemine ebaõnnestus.");
      }
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  }

  async function doApply() {
    setBusy(true);
    setError("");
    try {
      const payload = JSON.stringify({
        rows: fileData, mode, mapping,
        files: packages.map((p) => ({ path: p.path, name: p.name })),
      });
      const fd = new FormData();
      fd.set("payload", payload);
      const result = await applyImport({}, fd);
      if (result.success) {
        setApplied(result.applied ?? 0);
        setAssetsApplied(result.assetsProcessed ?? 0);
        setMediaResult({
          synced: result.mediaSynced ?? 0,
          failed: result.mediaFailed ?? 0,
          skipped: result.mediaSkipped ?? 0,
        });
        setFailedRows(result.failed ?? []);
        setStep("apply");
      } else {
        setError(result.error ?? "Rakendamine ebaõnnestus.");
      }
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  }

  const summary = {
    new: results.filter((r) => r.status === "new").length,
    update: results.filter((r) => r.status === "update").length,
    unchanged: results.filter((r) => r.status === "unchanged").length,
    conflict: results.filter((r) => r.status === "conflict").length,
    invalid: results.filter((r) => r.status === "invalid").length,
    mediaNew: results.filter((r) => r.media?.status === "new").length,
    mediaReplace: results.filter((r) => r.media?.status === "replace").length,
    mediaInvalid: results.filter((r) => r.media?.status === "invalid").length,
    mediaMissing: results.filter((r) => r.media?.status === "missing").length,
    mediaAmbiguous: results.filter((r) => r.media?.status === "ambiguous").length,
  };

  return (
    <>
      <AdminPageHeader
        title="Impordi kataloog"
        description="Laadi üles XLSX, CSV või TSV fail ning valikuliselt kaanepiltide ja lisamaterjalide pakid (ZIP või lahtised failid, failinimed = ISBN), ja võrdle olemasoleva kataloogiga."
        breadcrumbs={[{ label: "Ülevaade", href: "/haldus" }, { label: "Import" }]}
      />

      {error && <div className="p-4 bg-accent/10 text-accent font-bold text-sm mb-6">{error}</div>}

      {(step === "upload" || step === "compare") && (
        <div className="border border-line bg-panel p-6 mb-6">
          <h2 className="font-heading text-xl mb-4">1. Faili üleslaadimine</h2>

          <div className="flex flex-wrap items-end gap-4 mb-4">
            <div className="grid gap-1 flex-1 min-w-0">
              <label className="text-xs font-bold text-muted">Kataloogifail (XLSX, CSV, TSV)</label>
              <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv,.tsv" onChange={handleFile}
                className="border border-line bg-paper p-3 text-sm" />
            </div>
            <div className="grid gap-1">
              <label className="text-xs font-bold text-muted">Impordi režiim</label>
              <select value={mode} onChange={(e) => setMode(e.target.value as ImportMode)}
                className="h-11 border border-line bg-paper px-3 text-sm font-bold">
                <option value="partial">Osaline uuendus</option>
                <option value="full">Täielik ülevaade</option>
                <option value="stock">Ainult laoseis</option>
                <option value="price">Ainult hind</option>
              </select>
            </div>
          </div>

          {/* Paketifailid (ZIP-id ja/või lahtised failid) — otse Storage'isse */}
          <div className="mb-4">
            <label className="text-xs font-bold text-muted mb-1 block">
              Lisafailid (valikuline): ZIP-id või lahtised pildid / PDF / Word — failinimed = ISBN. Võib valida mitu korraga.
            </label>
            <input ref={zipRef} type="file" accept=".zip,.png,.jpg,.jpeg,.webp,.pdf,.doc,.docx" multiple onChange={handlePackages} disabled={packagesUploading > 0}
              className="border border-line bg-paper p-3 text-sm w-full max-w-md" />
            {packagesUploading > 0 && <p className="text-xs text-muted mt-1">Laen üles… ({packagesUploading})</p>}
            {packages.length > 0 && (
              <ul className="text-xs text-muted mt-2 grid gap-1">
                {packages.map((p) => (
                  <li key={p.path} className="flex items-center gap-2">
                    <span className="font-mono break-all">{p.name}</span>
                    <span>({(p.size / 1024 / 1024).toFixed(1)} MB)</span>
                    <button type="button" onClick={() => removePackage(p.path)}
                      className="text-accent hover:underline">Eemalda</button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {fileData.length > 0 && (
            <>
              <h3 className="font-bold text-sm mb-2">Veerude vastendamine</h3>
              <p className="text-xs text-muted mb-3">Määra, milline veerg vastab millisele toote väljale.</p>

              <h4 className="font-bold text-xs text-muted mb-2 mt-2">Põhiväljad</h4>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 mb-4">
                {([
                  { key: "sku", label: "ISBN" },
                  { key: "title", label: "Pealkiri" },
                  { key: "price", label: "Hind" },
                  { key: "sale_price", label: "Soodushind" },
                  { key: "sale_start", label: "Soodustuse algus" },
                  { key: "sale_end", label: "Soodustuse lõpp" },
                  { key: "stock", label: "Laoseis" },
                ] as const).map(({ key, label }) => (
                  <label key={key} className="grid gap-1 text-xs font-bold">
                    {label}
                    <select value={mapping[key] ?? ""} onChange={(e) => setMapping((m) => ({ ...m, [key]: e.target.value }))}
                      className="border border-line bg-paper p-2 font-normal text-xs">
                      <option value="">— Ignoreeri —</option>
                      {headers.map((h) => <option key={h} value={h}>{h}</option>)}
                    </select>
                  </label>
                ))}
              </div>

              <h4 className="font-bold text-xs text-muted mb-2 mt-2">Metaandmed</h4>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 mb-4">
                {([
                  { key: "description", label: "Kirjeldus" },
                  { key: "binding", label: "Köide" },
                  { key: "pages", label: "Lehekülgi" },
                  { key: "release_date", label: "Ilmumisaeg" },
                  { key: "origin", label: "Päritolu (Eesti/Välismaa)" },
                  { key: "is_archived", label: "Arhiiv (x = jah)" },
                  { key: "is_upcoming", label: "Ilmumas (x = jah)" },
                  { key: "allow_preorder", label: "Ettetellimus (x = jah)" },
                  { key: "is_cat", label: "Kass (x = kassivalikus)" },
                  { key: "is_last_copy", label: "Viimane eksemplar (x = jah)" },
                ] as const).map(({ key, label }) => (
                  <label key={key} className="grid gap-1 text-xs font-bold">
                    {label}
                    <select value={mapping[key] ?? ""} onChange={(e) => setMapping((m) => ({ ...m, [key]: e.target.value }))}
                      className="border border-line bg-paper p-2 font-normal text-xs">
                      <option value="">— Ignoreeri —</option>
                      {headers.map((h) => <option key={h} value={h}>{h}</option>)}
                    </select>
                  </label>
                ))}
              </div>

              <h4 className="font-bold text-xs text-muted mb-2 mt-2">Seosed</h4>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 mb-4">
                {([
                  { key: "categories", label: "Kategooriad (| eraldaja)" },
                  { key: "tags", label: "Sildid / kampaaniad (| või ; eraldaja)" },
                  { key: "series", label: "Sari" },
                  { key: "authors", label: "Autorid (| eraldaja)" },
                  { key: "translators", label: "Tõlkijad (| eraldaja)" },
                  { key: "illustrators", label: "Illustreerijad" },
                  { key: "designers", label: "Kujundajad" },
                  { key: "editors", label: "Toimetajad" },
                ] as const).map(({ key, label }) => (
                  <label key={key} className="grid gap-1 text-xs font-bold">
                    {label}
                    <select value={mapping[key] ?? ""} onChange={(e) => setMapping((m) => ({ ...m, [key]: e.target.value }))}
                      className="border border-line bg-paper p-2 font-normal text-xs">
                      <option value="">— Ignoreeri —</option>
                      {headers.map((h) => <option key={h} value={h}>{h}</option>)}
                    </select>
                  </label>
                ))}
              </div>
              <button type="button" onClick={doCompare} disabled={busy}
                className="min-h-12 px-8 border border-ink bg-white text-ink font-bold hover:bg-ink hover:text-white disabled:opacity-50">
                {busy ? "Võrdlen…" : "2. Võrdle kataloogiga"}
              </button>
            </>
          )}
          {fileData.length > 0 && (
            <p className="text-xs text-muted mt-3">{fileData.length} rida leitud.</p>
          )}
        </div>
      )}

      {/* Compare results */}
      {step === "compare" && results.length > 0 && (
        <div className="border border-line bg-panel p-6 mb-6">
          <h2 className="font-heading text-xl mb-4">2. Võrdluse tulemused</h2>
          {warnings.length > 0 && (
            <div className="mb-4 border border-amber-300 bg-amber-50 p-3 text-xs text-amber-800 grid gap-1">
              {warnings.map((w, i) => <p key={i}>⚠ {w}</p>)}
            </div>
          )}
          <div className="flex flex-wrap gap-4 mb-6">
            {summary.new > 0 && <StatusBadge variant="active" label={`${summary.new} uut`} />}
            {summary.update > 0 && <StatusBadge variant="sale" label={`${summary.update} uuendatavat`} />}
            {summary.unchanged > 0 && <span className="text-xs text-muted font-bold">{summary.unchanged} muutmata</span>}
            {summary.conflict > 0 && <StatusBadge variant="out" label={`${summary.conflict} vastuolu`} />}
            {summary.invalid > 0 && <StatusBadge variant="out" label={`${summary.invalid} vigast`} />}
            {summary.mediaNew > 0 && <span className="text-xs text-leaf font-bold">{summary.mediaNew} uut pilti</span>}
            {summary.mediaReplace > 0 && <span className="text-xs text-amber-600 font-bold">{summary.mediaReplace} asendust</span>}
            {summary.mediaMissing > 0 && <span className="text-xs text-muted font-bold">{summary.mediaMissing} puuduvat</span>}
            {summary.mediaAmbiguous > 0 && <span className="text-xs text-accent font-bold">{summary.mediaAmbiguous} mitemääratud</span>}
            {summary.mediaInvalid > 0 && <span className="text-xs text-accent font-bold">{summary.mediaInvalid} vigast</span>}
          </div>

          <div className="overflow-x-auto border border-line">
            <table className="w-full text-left text-sm">
              <thead className="bg-soft">
                <tr>
                  <th className="p-3 text-xs uppercase tracking-wider text-muted">Rida</th>
                  <th className="p-3 text-xs uppercase tracking-wider text-muted">ISBN</th>
                  <th className="p-3 text-xs uppercase tracking-wider text-muted">Pealkiri</th>
                  <th className="p-3 text-xs uppercase tracking-wider text-muted">Olek</th>
                  <th className="p-3 text-xs uppercase tracking-wider text-muted">Kaanepilt</th>
                  <th className="p-3 text-xs uppercase tracking-wider text-muted">Muudatused</th>
                </tr>
              </thead>
              <tbody>
                {results.map((r, i) => (
                  <tr key={i} className={`border-t border-line ${r.status === "invalid" || r.status === "conflict" ? "bg-accent/5" : r.status === "new" ? "bg-leaf/5" : r.status === "update" ? "bg-amber-50" : ""}`}>
                    <td className="p-3 text-muted text-xs">{r.row}</td>
                    <td className="p-3 font-mono text-xs">{r.sku}</td>
                    <td className="p-3 font-bold">{r.title || <span className="text-muted">—</span>}</td>
                    <td className="p-3">
                      {r.status === "new" ? <StatusBadge variant="active" label="Uus" /> :
                       r.status === "update" ? <StatusBadge variant="sale" label="Uuendus" /> :
                       r.status === "unchanged" ? <span className="text-xs text-muted">Muutmata</span> :
                       r.status === "conflict" ? <StatusBadge variant="out" label="Konflikt" /> :
                       <StatusBadge variant="out" label="Vigane" />}
                    </td>
                    <td className="p-3">
                      {r.media ? (
                        <div className="grid gap-1 text-xs">
                          <div className="flex items-center gap-2">
                            {mediaStatusVariant(r.media) ? (
                              <StatusBadge variant={mediaStatusVariant(r.media)!} label={mediaStatusLabel(r.media)} />
                            ) : (
                              <span className="text-muted">{mediaStatusLabel(r.media)}</span>
                            )}
                          </div>
                          {r.media.sourceFile && <span className="text-muted font-mono break-all">{r.media.sourceFile}</span>}
                          {r.media.width && r.media.height && (
                            <span className="text-muted">{r.media.width}×{r.media.height}</span>
                          )}
                          {r.media.warning && <span className="text-amber-600">{r.media.warning}</span>}
                          {r.media.validationError && <span className="text-accent">{r.media.validationError}</span>}
                          {r.media.willReplace && <span className="text-accent font-bold">Asendab olemasoleva</span>}
                          {r.assets && r.assets.length > 0 && (
                            <span className="text-muted">Manused: {r.assets.join(", ")}</span>
                          )}
                        </div>
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </td>
                    <td className="p-3">
                      {r.errors.length > 0 && <div className="text-xs text-accent">{r.errors.join(", ")}</div>}
                      {r.changes.map((ch, j) => (
                        <div key={j} className="text-xs">
                          <span className="font-bold">{ch.field}:</span>{" "}
                          <span className="text-muted line-through">{String(ch.before)}</span>
                          {" → "}
                          <span className="text-leaf font-bold">{String(ch.after)}</span>
                        </div>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <button type="button" onClick={doApply} disabled={busy}
            className="mt-6 min-h-12 px-8 border border-ink bg-white text-ink font-bold hover:bg-ink hover:text-white disabled:opacity-50">
            {busy ? "Rakendan…" : "3. Rakenda muudatused"}
          </button>
        </div>
      )}

      {/* Applied */}
      {step === "apply" && applied !== null && (
        <div className={`p-8 border text-center ${failedRows.length > 0 ? "border-amber-300 bg-amber-50" : "border-leaf/30 bg-leaf/5"}`}>
          <h2 className={`font-heading text-2xl mb-4 ${failedRows.length > 0 ? "text-amber-700" : "text-leaf"}`}>
            {failedRows.length > 0 ? "Import osaliselt rakendatud" : "Import rakendatud"}
          </h2>
          <p className="text-lg font-bold">{applied} toodet imporditud või uuendatud.</p>
          {assetsApplied > 0 && <p className="text-sm text-muted mt-1">{assetsApplied} lisamaterjali (PDF/doc) salvestatud.</p>}
          {(mediaResult.synced > 0 || mediaResult.failed > 0 || mediaResult.skipped > 0) && (
            <p className="text-sm text-muted mt-1">
              Meedia (/meedia): {mediaResult.synced} toote kaas või galerii täiendatud
              {mediaResult.failed > 0 ? `, ${mediaResult.failed} ebaõnnestus` : ""}
              {mediaResult.skipped > 0 ? `, ${mediaResult.skipped} jäi ajapiiri tõttu järgmiseks impordiks` : ""}
              .
            </p>
          )}
          {failedRows.length > 0 && (
            <div className="mt-4 text-left max-w-2xl mx-auto">
              <p className="font-bold text-sm text-accent mb-2">{failedRows.length} rida ebaõnnestus — paranda fail ja impordi uuesti (õnnestunud read jäävad):</p>
              <ul className="text-xs grid gap-1 max-h-64 overflow-auto border border-line bg-white p-4">
                {failedRows.map((f, i) => (
                  <li key={i}><span className="font-mono font-bold">{f.sku}</span> {f.title} — <span className="text-accent">{f.error}</span></li>
                ))}
              </ul>
            </div>
          )}
          <button type="button" onClick={() => { setStep("upload"); setApplied(null); setAssetsApplied(0); setMediaResult({ synced: 0, failed: 0, skipped: 0 }); setFailedRows([]); setFileData([]); setResults([]); setWarnings([]); setPackages([]); if (fileRef.current) fileRef.current.value = ""; if (zipRef.current) zipRef.current.value = ""; }}
            className="mt-4 min-h-12 px-8 border border-ink bg-white text-ink font-bold hover:bg-ink hover:text-white">
            Uus import
          </button>
        </div>
      )}
    </>
  );
}
