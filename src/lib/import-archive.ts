import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { UPLOAD_ALLOWED_EXT_RE } from "@/lib/import-files";

const BUCKET = "import-archives";
const MAX_SIZE = 200 * 1024 * 1024; // 200 MB faili kohta
const PATH_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]+$/;

/**
 * Loob signeeritud üleslaadimis-URL-i — brauser laeb faili otse Storage'isse.
 * Nii ei läbi suured pakid server action'i piire. Toetab ZIP-i ja lahtiseid
 * faile (pildid, PDF, Word, XLSX) — vt UPLOAD_ALLOWED_EXT_RE.
 */
export async function createArchiveUploadUrl(ext = "zip"): Promise<{ path: string; token: string }> {
  const safeExt = ext.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!UPLOAD_ALLOWED_EXT_RE.test(safeExt)) throw new Error(`Toetamata failitüüp: .${safeExt}`);
  const db = createAdminClient();
  const path = `${crypto.randomUUID()}.${safeExt}`;
  const { data, error } = await db.storage.from(BUCKET).createSignedUploadUrl(path);
  if (error || !data) throw new Error(`Signeeritud URL-i loomine ebaõnnestus: ${error?.message}`);
  return { path, token: data.token };
}

/** Laeb faili serverisse töötlemiseks. Path on valideeritud traversal-rünnaku vältimiseks. */
export async function downloadArchive(path: string): Promise<Buffer> {
  if (!PATH_RE.test(path)) throw new Error("Vigane faili asukoht");
  const db = createAdminClient();
  const { data, error } = await db.storage.from(BUCKET).download(path);
  if (error || !data) throw new Error(`Faili allalaadimine ebaõnnestus: ${error?.message}`);
  if (data.size > MAX_SIZE) throw new Error(`Fail on liiga suur (max ${MAX_SIZE / 1024 / 1024} MB)`);
  return Buffer.from(await data.arrayBuffer());
}

/** Kustutab töödeldud faili (või orphan'u). Ei tee vaikselt midagi, kui ebaõnnestub. */
export async function deleteArchive(path: string): Promise<void> {
  if (!PATH_RE.test(path)) return;
  try {
    await createAdminClient().storage.from(BUCKET).remove([path]);
  } catch (err) {
    console.error("import archive cleanup failed", path, err);
  }
}
