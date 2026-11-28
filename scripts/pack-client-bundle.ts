// Pack the prebuilt client bundle a stable release attaches (tooling/src/stack/lib/client-bundle.ts says who reads it).
// Run after `pnpm build` on the release tag's checkout: the stamp names the commit the bundle was built from.
//   pnpm bundle:pack <out-dir>    writes <out-dir>/<the asset name> and prints its path

import { spawnSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { buildVersionStamp } from "@orb/server/foundation/version";
import { CLIENT_BUNDLE_ASSET_FILE, CLIENT_BUNDLE_PATHS, CLIENT_BUNDLE_STAMP_REL } from "@orb/tooling/stack/client-bundle";

const REPO_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

const outDir = process.argv[2];
if (outDir === undefined || outDir === "") {
  throw new Error("pack-client-bundle: usage: pnpm bundle:pack <out-dir>");
}
const missing = CLIENT_BUNDLE_PATHS.filter((rel) => rel !== CLIENT_BUNDLE_STAMP_REL && !existsSync(join(REPO_ROOT, rel)));
if (missing.length > 0) {
  throw new Error(`pack-client-bundle: ${missing.join(", ")} missing. Run pnpm build first.`);
}

const stamp = buildVersionStamp(REPO_ROOT, new Date().toISOString());
writeFileSync(join(REPO_ROOT, CLIENT_BUNDLE_STAMP_REL), `${JSON.stringify(stamp)}\n`);

const asset = readFileSync(join(REPO_ROOT, CLIENT_BUNDLE_ASSET_FILE), "utf8").trim();
const out = resolve(outDir, asset);
mkdirSync(dirname(out), { recursive: true });
// The archive goes to tar's stdout: GNU tar reads a `C:` in an archive path as a remote host.
const archive = openSync(out, "w");
try {
  const tar = spawnSync("tar", ["-czf", "-", ...CLIENT_BUNDLE_PATHS], { cwd: REPO_ROOT, stdio: ["ignore", archive, "inherit"] });
  if (tar.status !== 0) {
    throw new Error(`pack-client-bundle: tar exited ${String(tar.status ?? tar.signal)}`);
  }
} finally {
  closeSync(archive);
}
process.stdout.write(`${out}\n`);
