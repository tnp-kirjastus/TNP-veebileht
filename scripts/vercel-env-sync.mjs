// Verceli projekti keskkonnamuutujate sünkroonimine .env.local-ist.
// Kasutus:
//   node scripts/vercel-env-sync.mjs --list
//   node scripts/vercel-env-sync.mjs --apply <projectId>
// Token ja väärtused loetakse .env.local-ist; neid ei prindita kunagi.

import { readFileSync } from "fs";

const env = {};
for (const line of readFileSync(new URL("../.env.local", import.meta.url), "utf8").split(/\r?\n/)) {
  const m = line.match(/^([A-Za-z0-9_]+)=(.*)$/);
  if (m) env[m[1]] = m[2].trim();
}
const TOKEN = env.Vercel_token;
if (!TOKEN) { console.error("Vercel_token puudub .env.local-ist"); process.exit(1); }

const MODE = process.argv[2] || "--list";
const TARGET = process.argv[3];

async function api(path, opts = {}) {
  const res = await fetch(`https://api.vercel.com${path}`, {
    ...opts,
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json", ...(opts.headers || {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${res.status} ${body.error?.code ?? ""} ${body.error?.message ?? ""}`.trim());
  return body;
}

if (MODE === "--list") {
  const { projects } = await api("/v9/projects?limit=100");
  for (const p of projects) console.log(`${p.id}  ${p.name}  repo: ${p.link?.repo ?? "—"}`);
  process.exit(0);
}

if (MODE === "--deploys") {
  const { projects } = await api("/v9/projects?limit=100");
  for (const p of projects) {
    const { deployments } = await api(`/v6/deployments?projectId=${p.id}&limit=3`);
    console.log(`\n${p.name} (${p.id})`);
    for (const d of deployments) {
      const when = new Date(d.created).toISOString().slice(0, 16).replace("T", " ");
      console.log(`  ${when}  ${d.state}  ${d.meta?.githubCommitRef ?? "?"}@${(d.meta?.githubCommitSha ?? "?").slice(0, 7)}  ${d.url ?? ""}`);
    }
  }
  process.exit(0);
}

if (MODE === "--apply") {
  if (!TARGET) { console.error("Anna projekt: --apply <projectId>"); process.exit(1); }

  // Ops-tokenid ja konto-kredentsiaalid ei kuulu rakenduse runtime'i.
  const SKIP = new Set([
    "DEV_ADMIN_BYPASS", "Vercel_token", "GitHub_token", "GITHUB_REPO",
    "Supabase_Access_token", "Supabase_DB_password", "Resend_login", "Resend_pass",
  ]);

  const existing = await api(`/v10/projects/${TARGET}/env`);
  const existingKeys = new Set((existing.envs ?? []).map((e) => e.key));

  let added = 0;
  for (const [key, value] of Object.entries(env)) {
    if (SKIP.has(key) || existingKeys.has(key)) continue;
    await api(`/v10/projects/${TARGET}/env`, {
      method: "POST",
      body: JSON.stringify({ key, value, type: "encrypted", target: ["production", "preview"] }),
    });
    added++;
    console.log(`+ ${key}`);
  }
  console.log(`\nLisatud ${added} muutujat (olemasolevaid ei kirjutatud üle).`);
}
