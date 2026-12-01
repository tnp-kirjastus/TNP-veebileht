#!/usr/bin/env node
// Seadistab versioonihallatavad git-hookid (.githooks/) kasutusele.
// Käivitub automaatselt `npm install` ajal (package.json "prepare" skript).

import { execSync } from "node:child_process";

const quiet = { stdio: "ignore" };
try {
  execSync("git config core.hooksPath .githooks", quiet);
  // Unixi kloneerimisel peab hook olema käivitatav
  execSync("git update-index --chmod=+x .githooks/pre-push", quiet);
  console.log("Git hooks seadistatud (.githooks/pre-push)");
} catch {
  // Pole git-repo või git pole saadaval — vaikselt edasi
}
