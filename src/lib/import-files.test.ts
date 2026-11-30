import { describe, it, expect } from "vitest";
import {
  classifyImportFile,
  assetFileStem,
  matchAssetEntries,
  assetObjectKey,
  UPLOAD_ALLOWED_EXT_RE,
  type AssetEntry,
} from "@/lib/import-files";

describe("import-files — classifyImportFile", () => {
  it("classifies images", () => {
    expect(classifyImportFile("9789916178942.jpg")).toBe("image");
    expect(classifyImportFile("kaas.PNG")).toBe("image");
    expect(classifyImportFile("a/b/cover.webp")).toBe("image");
  });

  it("classifies assets", () => {
    expect(classifyImportFile("9789916178942.pdf")).toBe("pdf");
    expect(classifyImportFile("lopp.doc")).toBe("doc");
    expect(classifyImportFile("lopp.docx")).toBe("doc");
    expect(classifyImportFile("tabel.xlsx")).toBe("sheet");
  });

  it("rejects unknown types", () => {
    expect(classifyImportFile("viirus.exe")).toBeNull();
    expect(classifyImportFile("fail.txt")).toBeNull();
    expect(classifyImportFile("x.zip")).toBeNull();
  });
});

describe("import-files — assetFileStem", () => {
  it("strips extension and directories", () => {
    expect(assetFileStem("9789916178942.pdf")).toBe("9789916178942");
    expect(assetFileStem("kaust/9789916178942.pdf")).toBe("9789916178942");
    expect(assetFileStem("kaust\\alise\\nimi.docx")).toBe("nimi");
  });
});

describe("import-files — matchAssetEntries", () => {
  function entry(name: string, kind: AssetEntry["kind"], ambiguous = false): AssetEntry {
    return { buffer: Buffer.alloc(0), name, kind, ambiguous };
  }

  it("matches by ISBN-13 stem", () => {
    const entries = new Map<string, AssetEntry>([
      ["9789916178942.pdf", entry("9789916178942.pdf", "pdf")],
      ["9789916178942.jpg", entry("9789916178942.jpg", "image")],
      ["muu.pdf", entry("muu.pdf", "pdf")],
    ]);
    const { matched, ambiguous } = matchAssetEntries("9789916178942", null, entries);
    expect(matched.map((m) => m.name)).toEqual(["9789916178942.pdf"]);
    expect(ambiguous).toBe(false);
  });

  it("matches ISBN-10 SKU via converted ISBN-13", () => {
    const entries = new Map<string, AssetEntry>([
      ["9789949850402.pdf", entry("9789949850402.pdf", "pdf")],
    ]);
    const { matched } = matchAssetEntries("9949850402", "9789949850402", entries);
    expect(matched).toHaveLength(1);
  });

  it("ignores image entries (covers handled separately)", () => {
    const entries = new Map<string, AssetEntry>([
      ["9789916178942.jpg", entry("9789916178942.jpg", "image")],
    ]);
    const { matched } = matchAssetEntries("9789916178942", null, entries);
    expect(matched).toHaveLength(0);
  });

  it("flags ambiguous entries", () => {
    const entries = new Map<string, AssetEntry>([
      ["9789916178942.pdf", entry("9789916178942.pdf", "pdf", true)],
    ]);
    const { ambiguous } = matchAssetEntries("9789916178942", null, entries);
    expect(ambiguous).toBe(true);
  });
});

describe("import-files — assetObjectKey", () => {
  it("builds ISBN/filename key, sanitized", () => {
    expect(assetObjectKey("9789916178942", "Sisunäidis 2026.PDF")).toBe("9789916178942/sisun_idis_2026.pdf");
  });

  it("strips path components from filename", () => {
    expect(assetObjectKey("9789916178942", "kaust/alam/f.pdf")).toBe("9789916178942/f.pdf");
  });
});

describe("import-files — upload extension whitelist", () => {
  it("allows zips, images and documents", () => {
    for (const ext of ["zip", "jpg", "jpeg", "png", "webp", "pdf", "doc", "docx", "xlsx"]) {
      expect(UPLOAD_ALLOWED_EXT_RE.test(ext)).toBe(true);
    }
  });

  it("rejects executables and scripts", () => {
    for (const ext of ["exe", "js", "svg", "php", ""]) {
      expect(UPLOAD_ALLOWED_EXT_RE.test(ext)).toBe(false);
    }
  });
});
