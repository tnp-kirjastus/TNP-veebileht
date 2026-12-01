#!/usr/bin/env node
// Automaatne muudatuste logi ja backlogi indeks (käivitub .githooks/pre-push hookist).
//
// MUUDATUSED.md  newest-first logi commititest, tuletatud git-ajaloost
// BACKLOG.md     indeks tasks/*.md failidest (faili sees rida "Staatus: ...")
//
// Midagi ei hoita käsitsi: juba logitud commitid jäävad vahele
// (marker <!-- last: <sha> -->), nii et korduspush ei dubleeri kirjeid.

import { execSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const sh = (cmd) => {
  try {
    return execSync(cmd, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
};

const LOG = "MUUDATUSED.md";
const BACKLOG = "BACKLOG.md";
const MARKER = /<!-- last: ([0-9a-f]{7,40}) -->/;
const HEADER =
  "# Muudatuste logi\n\n" +
  "_Genereeritud automaatselt pre-push hookist (`scripts/push-log.mjs`). Uusim üleval. Ära muuda käsitsi._\n";

const head = sh("git rev-parse HEAD");
if (!head) process.exit(0); // pole git-repo → midagi teha pole

const branch = sh("git rev-parse --abbrev-ref HEAD") ?? "?";

// --- 1. MUUDATUSED.md -------------------------------------------------------

let text = existsSync(LOG) ? readFileSync(LOG, "utf8") : HEADER;
const prev = text.match(MARKER)?.[1] ?? null;

let raw;
if (prev && sh(`git cat-file -e ${prev}`) !== null) {
  raw = sh(`git log --reverse --format=%h%x09%ad%x09%s --date=short ${prev}..HEAD`) ?? "";
} else {
  // Esimene käivitus (või force push vana markeri peale): võta viimased 20 commitit
  raw = sh("git log --reverse -n 20 --format=%h%x09%ad%x09%s --date=short HEAD") ?? "";
}

const commits = raw.split("\n").filter(Boolean);

const entryBlock = commits
  .slice()
  .reverse() // uusim üleval
  .map((line) => {
    const [hash, date, ...subject] = line.split("\t");
    const files = (sh(`git diff-tree --no-commit-id --name-only -r ${hash}`) ?? "")
      .split("\n")
      .filter(Boolean);
    const shown = files.slice(0, 15).map((f) => `- ${f}`);
    if (files.length > 15) shown.push(`- … ja veel ${files.length - 15} faili`);
    return `## ${date} · \`${hash}\` · ${branch}\n\n${subject.join("\t")}\n\n${shown.join("\n")}\n`;
  })
  .join("\n");

if (entryBlock) {
  const newMarker = `<!-- last: ${head} -->`;
  let out;
  if (MARKER.test(text)) {
    out = text.replace(MARKER, newMarker);
    const at = out.indexOf("\n## ");
    out =
      at === -1
        ? `${out.trimEnd()}\n\n${entryBlock}`
        : `${out.slice(0, at + 1)}${entryBlock}${out.slice(at + 1)}`;
  } else {
    const nl = text.indexOf("\n");
    out = `${text.slice(0, nl + 1)}\n${newMarker}\n\n${entryBlock}${text.slice(nl + 1)}`;
  }
  writeFileSync(LOG, out);
}

// --- 2. BACKLOG.md ----------------------------------------------------------

const tasksDir = "tasks";
if (existsSync(tasksDir)) {
  const files = readdirSync(tasksDir)
    .filter((f) => /^\d+.*\.md$/.test(f))
    .sort((a, b) => parseInt(a, 10) - parseInt(b, 10));

  const rows = files.map((f) => {
    const src = readFileSync(join(tasksDir, f), "utf8");
    const title = src.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? f.replace(/\.md$/, "");
    const status = src.match(/^Staatus:\s*(.+)$/im)?.[1]?.trim() ?? "teadmata";
    const id = f.match(/^(\d+)/)?.[1] ?? "";
    return `| ${id} | ${title} | ${status} | tasks/${f} |`;
  });

  writeFileSync(
    BACKLOG,
    [
      "# Backlog",
      "",
      "_Genereeritud automaatselt `tasks/*.md` failidest (`scripts/push-log.mjs`). Staatus tuleb iga faili seest realt `Staatus: ...` (täitmata / töös / tehtud); detailid on failis endas._",
      "",
      "| ID | Teema | Staatus | Detail |",
      "|----|-------|---------|--------|",
      ...rows,
      "",
    ].join("\n"),
  );
}
