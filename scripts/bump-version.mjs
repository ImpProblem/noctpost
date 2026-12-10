#!/usr/bin/env node
// Bumps the app version in every place that matters.
// Usage: node scripts/bump-version.mjs 0.2.0
import { readFileSync, writeFileSync } from "node:fs";

const version = process.argv[2];
if (!version || !/^\d+\.\d+\.\d+$/.test(version)) {
  console.error("usage: node scripts/bump-version.mjs <major.minor.patch>");
  process.exit(1);
}

const pkgPath = "package.json";
const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
pkg.version = version;
writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);

const cargoPath = "Cargo.toml";
const cargo = readFileSync(cargoPath, "utf8").replace(
  /(\[workspace\.package\][\s\S]*?version = ")[^"]+(")/,
  `$1${version}$2`,
);
writeFileSync(cargoPath, cargo);

const tauriPath = "src-tauri/tauri.conf.json";
const tauri = JSON.parse(readFileSync(tauriPath, "utf8"));
tauri.version = version;
writeFileSync(tauriPath, `${JSON.stringify(tauri, null, 2)}\n`);

console.log(`version -> ${version}`);
console.log(`  ${pkgPath}`);
console.log(`  ${cargoPath} ([workspace.package])`);
console.log(`  ${tauriPath}`);
