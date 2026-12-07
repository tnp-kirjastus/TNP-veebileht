"use client";

import { useEffect, useRef, useState } from "react";
import { createClient } from "@supabase/supabase-js";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import {
  appendImportRows,
  cancelImportJob,
  createImportJob,
  discardArchive,
  getResumableImportJob,
  requestArchiveUpload,
  resumeMediaQueue,
  retryImportJob,
  runImportJobStep,
} from "@/app/haldus/import-actions";

// Peab ühtima serveri IMPORT_JOB_CHUNK_ROWS väärtusega (import-actions.ts).
const IMPORT_JOB_CHUNK_ROWS = 400;

interface JobView {
  id: string;
  fileName: string | null;
  status: "queued" | "processing" | "done" | "failed" | "cancelled";
  totalRows: number;
  processedRows: number;
  summary: {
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
    changes: Array<{
      sku: string;
      title: string;
      status: "update" | "new";
      changes: Array<{ field: string; before: unknown; after: unknown }>;
    }>;
  };
  lastError: string | null;
}

interface JobStep extends JobView {
  done: boolean;
  waiting?: boolean;
  phase: string;
}

const STATUS_LABEL: Record<string, string> = {
  queued: "Ootab",
  processing: "Töötab",
  done: "Lõpetatud",
  failed: "Vigadega",
  cancelled: "Tühistatud",
};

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

// Sama ISBN-iga ridu võib failis olla mitu (nt vana arhiivitud ja uus aktiivne
// kirje). Import rakendab read järjekorras ja viimane jääb peale, seega võtame
// ette ainult viimase rea ISBN-i kohta - muidu tekib iga impordiga tühja tööd.
function dedupeBySku(rows: Record<string, string>[], skuField: string): Record<string, string>[] {
  const lastIndex = new Map<string, number>();
  rows.forEach((row, index) => {
    const sku = String(row[skuField] ?? "").trim().toUpperCase();
    if (sku) lastIndex.set(sku, index);
  });
  return rows.filter((row, index) => {
    const sku = String(row[skuField] ?? "").trim().toUpperCase();
    return !sku || lastIndex.get(sku) === index;
  });
}

async function readTableFile(file: File): Promise<Record<string, string>[]> {
  if (file.name.endsWith(".csv") || file.name.endsWith(".tsv")) {
    const text = await file.text();
    const delim = file.name.endsWith(".tsv") ? "\t" : ",";
    const lines = text.split("\n").filter(Boolean);
    const hdrs = lines[0].split(delim).map((h) => h.trim().replace(/^"|"$/g, ""));
    return lines.slice(1).map((line) => {
      const vals = line.split(delim).map((v) => v.trim().replace(/^"|"$/g, ""));
      const obj: Record<string, string> = {};
      hdrs.forEach((h, i) => { obj[h] = vals[i] ?? ""; });
      return obj;
    });
  }
  const XLSX = await import("xlsx");
  const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
  return XLSX.utils.sheet_to_json<Record<string, string>>(wb.Sheets[wb.SheetNames[0]], { defval: "" });
}

export default function ImportPage() {
  const [job, setJob] = useState<JobView | null>(null);
  const [phase, setPhase] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [mediaNote, setMediaNote] = useState("");
  const [mediaRunning, setMediaRunning] = useState(false);
  const [mediaElapsed, setMediaElapsed] = useState(0);
  const [mediaPending, setMediaPending] = useState(0);
  const [mediaFinished, setMediaFinished] = useState(false);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [rowCount, setRowCount] = useState(0);
  const [duplicateCount, setDuplicateCount] = useState(0);
  const [fileName, setFileName] = useState("");
  const [packages, setPackages] = useState<Array<{ path: string; name: string; size: number }>>([]);
  const [packagesUploading, setPackagesUploading] = useState(0);
  const [dragging, setDragging] = useState(false);
  const runningRef = useRef(false);
  const rowsRef = useRef<Record<string, string>[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const zipRef = useRef<HTMLInputElement>(null);

  // Eelmisest sessioonist pooleli jäänud import jätkub automaatselt lehe avamisel.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { job: resumable } = await getResumableImportJob();
      if (cancelled) return;
      if (resumable) {
        setJob(resumable);
        setPhase("Jätkan eelmist importi sealt, kus see pooleli jäi…");
        await runLoop(resumable.id);
      } else {
        await resumeMediaPasses(50);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Tööaja loendur: annab märku, et meediatöö päriselt kulgeb ka siis, kui loendur
  // järgmise vastuseni veel ei liikunud.
  useEffect(() => {
    if (!mediaRunning) return;
    const started = Date.now();
    const timer = setInterval(() => setMediaElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [mediaRunning]);

  // Iga kutse töötleb kuni 100 toodet, seega loendur kahaneb nähtavalt iga osa järel,
  // mitte alles kahe minuti pärast. Töö jätkub, kuni järjekord saab tühjaks (või
  // edenemine lakkab) — ohutu ülempiir hoiab ära lõputu taustaloopi.
  async function resumeMediaPasses(maxParts: number) {
    let pending = 0;
    let previous = Number.POSITIVE_INFINITY;
    let hadWork = false;
    setMediaElapsed(0);
    setMediaRunning(true);
    try {
      for (let part = 0; part < maxParts; part++) {
        setMediaNote(`Toon puuduvaid kaanepilte ja galeriisid… ${pending > 0 ? `${pending} ootel, ` : ""}osa ${part + 1}/${maxParts}`);
        const result = await resumeMediaQueue(100);
        if (result.error) { setMediaNote(result.error); return; }
        pending = result.pending ?? 0;
        setMediaPending(pending);
        // Töö oli olemas ka siis, kui viimane kirje sai selle kutsega valmis (pending = 0).
        if (pending > 0 || (result.processed ?? 0) > 0) hadWork = true;
        if (pending === 0) {
          setMediaNote("");
          if (hadWork) setMediaFinished(true);
          return;
        }
        if (pending >= previous) break; // enam ei edene → jätkub järgmisel avamisel
        previous = pending;
      }
      setMediaNote(`Meediatöö jätkub järgmisel lehe avamisel automaatselt — ${pending} toodet ootel.`);
    } finally {
      setMediaRunning(false);
    }
  }

  async function runLoop(jobId: string) {
    if (runningRef.current) return;
    runningRef.current = true;
    setBusy(true);
    setError("");
    try {
      let retries = 0;
      for (let i = 0; i < 300; i++) {
        const state = (await runImportJobStep(jobId)) as JobStep;
        setJob(state);
        setPhase(state.phase);
        if (state.done || state.waiting) break;
        if (state.lastError) {
          retries++;
          // Proovi veel mõned korrad; edasi jätkab järgmine sessioon.
          if (retries > 3) break;
        } else {
          retries = 0;
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      runningRef.current = false;
      setBusy(false);
      await resumeMediaPasses(50);
    }
  }

  // Fail loetakse mällu, aga import algab alles nupust „Alusta importi".
  async function loadFile(file: File) {
    setError("");
    setJob(null);
    setPhase("");
    try {
      const rows = await readTableFile(file);
      if (rows.length === 0) { setError("Failis ei olnud ühtegi rida."); return; }
      const map = autoMapHeaders(Object.keys(rows[0] ?? {}));
      const uniqueRows = dedupeBySku(rows, map.sku || "isbn");
      rowsRef.current = uniqueRows;
      setMapping(map);
      setDuplicateCount(rows.length - uniqueRows.length);
      setRowCount(uniqueRows.length);
      setFileName(file.name);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function beginImport() {
    const rows = rowsRef.current;
    if (rows.length === 0) return;
    setError("");
    setPhase("");
    setBusy(true);
    try {
      const created = await createImportJob({
        fileName, mode: "partial", mapping, totalRows: rows.length,
        files: packages.map((p) => ({ path: p.path, name: p.name })),
      });
      if (!created.jobId) { setError(created.error ?? "Importi ei õnnestunud luua."); return; }
      for (let offset = 0, chunkIndex = 0; offset < rows.length; offset += IMPORT_JOB_CHUNK_ROWS, chunkIndex++) {
        const chunk = rows.slice(offset, offset + IMPORT_JOB_CHUNK_ROWS);
        setPhase(`Laadin faili andmebaasi: ${offset + chunk.length}/${rows.length} rida…`);
        const appended = await appendImportRows(created.jobId, chunkIndex, chunk);
        if (appended.error) { setError(appended.error); return; }
      }
      await runLoop(created.jobId);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    await loadFile(file);
  }

  async function handlePackages(e: React.ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(e.target.files ?? []);
    if (selected.length === 0) return;
    setError("");

    const tableFile = selected.find((f) => /\.(xlsx|xls|csv|tsv)$/i.test(f.name));
    const uploadables = selected.filter((f) => f !== tableFile && /\.(zip|jpe?g|png|webp|pdf|docx?)$/i.test(f.name));
    const skipped = selected.filter((f) => f !== tableFile && !uploadables.includes(f));
    if (skipped.length > 0) setError(`Toetamata failitüüp, jäeti vahele: ${skipped.map((f) => f.name).join(", ")}`);

    const uploaded = packages.map((p) => ({ path: p.path, name: p.name }));
    if (uploadables.length > 0) {
      const supabase = createClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      );
      for (const file of uploadables) {
        if (file.size > 200 * 1024 * 1024) { setError(`Fail on liiga suur (max 200 MB): ${file.name}`); continue; }
        setPackagesUploading((n) => n + 1);
        try {
          const ext = file.name.split(".").pop() ?? "bin";
          const { path, token } = await requestArchiveUpload(ext);
          const { error: uploadError } = await supabase.storage
            .from("import-archives")
            .uploadToSignedUrl(path, token, file);
          if (uploadError) throw new Error(uploadError.message);
          uploaded.push({ path, name: file.name });
          setPackages((prev) => [...prev, { path, name: file.name, size: file.size }]);
        } catch (err) {
          setError(`Faili üleslaadimine ebaõnnestus (${file.name}): ${err instanceof Error ? err.message : String(err)}`);
        } finally {
          setPackagesUploading((n) => n - 1);
        }
      }
    }

    if (tableFile) await loadFile(tableFile);
    if (zipRef.current) zipRef.current.value = "";
  }

  async function removePackage(path: string) {
    setPackages((prev) => prev.filter((p) => p.path !== path));
    await discardArchive(path);
  }

  async function handleCancel() {
    if (!job) return;
    await cancelImportJob(job.id);
    setPhase("Import tühistatakse…");
  }

  async function handleRetry() {
    if (!job) return;
    const result = await retryImportJob(job.id);
    if (result.error) { setError(result.error); return; }
    await runLoop(job.id);
  }

  function resetImport() {
    setJob(null);
    setPhase("");
    setError("");
    setMapping({});
    setRowCount(0);
    setDuplicateCount(0);
    setFileName("");
    if (fileRef.current) fileRef.current.value = "";
  }

  const percent = job && job.totalRows > 0 ? Math.min(100, Math.round((job.processedRows / job.totalRows) * 100)) : 0;
  // Kõik protsessid (tooteridade töö ja meediajärjekord) on lõppenud.
  const allDone = !busy && !mediaRunning && mediaPending === 0 && (mediaFinished || job?.status === "done");

  return (
    <>
      <AdminPageHeader
        title="Impordi kataloog"
        description="Laadi üles XLSX, CSV või TSV fail ja alusta importi. Töö jätkub katkestuse korral hiljem samast kohast."
        breadcrumbs={[{ label: "Ülevaade", href: "/haldus" }, { label: "Import" }]}
      />

      {error && <div className="p-4 bg-accent/10 text-accent font-bold text-sm mb-6">{error}</div>}
      {mediaNote && (
        <div role="status" className="p-4 bg-soft border border-line text-sm font-bold mb-6 flex items-center gap-2">
          {mediaRunning && <span className="w-2 h-2 rounded-full bg-accent animate-pulse shrink-0" aria-hidden="true" />}
          <span>{mediaNote}</span>
          {mediaRunning && <span className="text-muted font-normal shrink-0">({Math.floor(mediaElapsed / 60)}:{String(mediaElapsed % 60).padStart(2, "0")})</span>}
        </div>
      )}
      {allDone && (
        <div role="status" className="p-4 bg-leaf/5 border border-leaf/30 text-leaf font-bold text-sm mb-6">
          Import on valmis. Tootefail on üles laaditud ning piltide ja galeriide täiendamine lõppenud.
        </div>
      )}

      {!job && (
        <div
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={async (e) => {
            e.preventDefault();
            setDragging(false);
            const file = e.dataTransfer.files?.[0];
            if (file) await loadFile(file);
          }}
          className={`border bg-panel p-6 mb-6 ${dragging ? "border-accent bg-soft" : "border-line"}`}>
          <h2 className="font-heading text-xl mb-4">1. Faili üleslaadimine</h2>

          <div className="flex flex-wrap items-end gap-4 mb-4">
            <div className="grid gap-1 flex-1 min-w-0">
              <label className="text-xs font-bold text-muted">Kataloogifail (XLSX, CSV, TSV)</label>
              {/* Ilma accept-filtriga: mõnes opsüsteemis peidab filter muidu .xlsx faili
                  ära. Failitüübi kontroll toimub lugemisel ja vigasest failist antakse teade. */}
              <input ref={fileRef} type="file" onChange={handleFile}
                className="border border-line bg-paper p-3 text-sm" />
              <span className="text-xs text-muted">…või lohista fail siia aknale.</span>
            </div>
          </div>

          <div className="mb-4">
            <label className="text-xs font-bold text-muted mb-1 block">
              Lisafailid (valikuline): ZIP-id või lahtised pildid / PDF / Word — failinimed = ISBN. Võib valida mitu korraga.
            </label>
            <input ref={zipRef} type="file" accept=".xlsx,.xls,.csv,.tsv,.zip,.png,.jpg,.jpeg,.webp,.pdf,.doc,.docx" multiple onChange={handlePackages} disabled={packagesUploading > 0}
              className="border border-line bg-paper p-3 text-sm w-full max-w-md" />
            {packagesUploading > 0 && <p className="text-xs text-muted mt-1">Laen üles… ({packagesUploading})</p>}
            {packages.length > 0 && (
              <ul className="text-xs text-muted mt-2 grid gap-1">
                {packages.map((p) => (
                  <li key={p.path} className="flex items-center gap-2">
                    <span className="font-mono break-all">{p.name}</span>
                    <span>({(p.size / 1024 / 1024).toFixed(1)} MB)</span>
                    <button type="button" onClick={() => removePackage(p.path)} className="text-accent hover:underline">Eemalda</button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <p className="text-xs text-muted">
            Vali kataloogifail ja vajuta „Alusta importi“: süsteem võrdleb kataloogiga, rakendab muudatused ja toob puuduva meedia.
            Selle lehe võib ka sulgeda — töö jätkub järgmisel avamisel sealt, kus pooleli jäi.
          </p>

          {rowCount > 0 && (
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button type="button" onClick={beginImport} disabled={busy || packagesUploading > 0}
                className="min-h-12 px-8 border border-ink bg-ink text-white font-bold hover:bg-transparent hover:text-ink disabled:opacity-50">
                Alusta importi
              </button>
              <span className="text-xs text-muted">{fileName} · {rowCount} rida valmis</span>
            </div>
          )}

          {busy && <p className="text-sm text-muted mt-3">{phase}</p>}

          {rowCount > 0 && (
            <details className="mt-4 text-xs text-muted">
              <summary className="cursor-pointer font-bold">{fileName} · {rowCount} rida{duplicateCount > 0 ? ` (${duplicateCount} duplikaat-ISBN-i ühendatud)` : ""} · tuvastatud veerud</summary>
              <ul className="mt-2 grid gap-1">
                {Object.entries(mapping).map(([field, header]) => <li key={field}>{field} → {header}</li>)}
              </ul>
            </details>
          )}
        </div>
      )}

      {job && (
        <div className="border border-line bg-panel p-6 mb-6">
          <div className="flex flex-wrap justify-between items-center gap-2 mb-3">
            <h2 className="font-heading text-xl">2. Import: {job.fileName ?? fileName}</h2>
            <span className="text-xs font-bold uppercase tracking-[.04em] text-muted">{STATUS_LABEL[job.status] ?? job.status}</span>
          </div>

          <div className="h-4 border border-line bg-soft overflow-hidden" role="progressbar"
            aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-label="Import edeneb">
            <div className="h-full bg-ink transition-[width] duration-300" style={{ width: `${percent}%` }} />
          </div>
          <div className="flex flex-wrap justify-between gap-2 text-sm mt-2">
            <span className="text-muted">{phase}</span>
            <span className="font-bold whitespace-nowrap">{job.processedRows}/{job.totalRows} ({percent}%)</span>
          </div>

          <div className="flex flex-wrap gap-x-4 gap-y-1 mt-3 text-xs font-bold">
            {job.summary.update > 0 && <span>uuendusi: {job.summary.update}</span>}
            {job.summary.new > 0 && <span>uusi: {job.summary.new}</span>}
            {job.summary.unchanged > 0 && <span className="text-muted">muutmata: {job.summary.unchanged}</span>}
            {job.summary.applied > 0 && <span>rakendatud: {job.summary.applied}</span>}
            {job.summary.invalid + job.summary.conflict > 0 && <span className="text-accent">vigaseid ridu: {job.summary.invalid + job.summary.conflict}</span>}
            {job.summary.mediaSynced > 0 && <span>meediat toodud: {job.summary.mediaSynced}</span>}
            {job.summary.mediaSkipped > 0 && <span className="text-amber-600">meedia ootel: {job.summary.mediaSkipped}</span>}
          </div>

          {job.lastError && <p className="mt-3 text-sm text-accent font-bold">{job.lastError}</p>}

          {job.summary.changes.length > 0 && (
            <details className="mt-3 text-xs" open>
              <summary className="cursor-pointer font-bold">{job.summary.changes.length} muudetud toodet</summary>
              <ul className="mt-2 grid gap-2 max-h-60 overflow-auto border border-line bg-white p-3">
                {job.summary.changes.map((c, i) => (
                  <li key={`${c.sku}-${i}`}>
                    <span className="font-mono font-bold">{c.sku}</span> {c.title}{c.status === "new" ? " (uus)" : ""}
                    <span className="text-muted">: {c.changes.map((ch) => `${ch.field} ${String(ch.before) || "∅"} → ${String(ch.after)}`).join(" · ")}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}

          {job.summary.errors.length > 0 && (
            <details className="mt-3 text-xs">
              <summary className="cursor-pointer font-bold text-accent">{job.summary.errors.length} veaga rida</summary>
              <ul className="mt-2 grid gap-1 max-h-40 overflow-auto border border-line bg-white p-3">
                {job.summary.errors.map((f, i) => (
                  <li key={i}><span className="font-mono font-bold">{f.sku}</span> {f.title} — <span className="text-accent">{f.error}</span></li>
                ))}
              </ul>
            </details>
          )}

          <div className="flex flex-wrap gap-3 mt-4">
            {busy && (
              <button type="button" onClick={handleCancel}
                className="min-h-11 px-6 border border-ink bg-white text-ink font-bold hover:bg-ink hover:text-white">
                Tühista import
              </button>
            )}
            {!busy && job.status === "failed" && (
              <button type="button" onClick={handleRetry}
                className="min-h-11 px-6 border border-ink bg-white text-ink font-bold hover:bg-ink hover:text-white">
                Proovi uuesti
              </button>
            )}
            {!busy && job.status === "processing" && (
              <button type="button" onClick={() => runLoop(job.id)}
                className="min-h-11 px-6 border border-ink bg-white text-ink font-bold hover:bg-ink hover:text-white">
                Jätka
              </button>
            )}
            {!busy && (job.status === "done" || job.status === "cancelled") && (
              <button type="button" onClick={resetImport}
                className="min-h-11 px-6 border border-ink bg-white text-ink font-bold hover:bg-ink hover:text-white">
                Uus import
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
}
