// Writes packages/contracts/src/buddy/cozy-pixel-animals.generated.json from the shipped animals.json
// (packages/client/public/pets/cozy-pixel-animals/animals.json). `--check` writes nothing and fails when the committed
// file differs from a fresh run.
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { runNicedSync } from "@orb/tooling/floor/process/proc";
import { COZY_ANIMALS_PATH, COZY_OUTPUT_PATH, convertCozyAnimals, readCozySheet } from "./buddy-pet-pack.ts";

const REPO_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const OUTPUT_PATH = join(REPO_ROOT, COZY_OUTPUT_PATH);

const data = await convertCozyAnimals(JSON.parse(await readFile(join(REPO_ROOT, COZY_ANIMALS_PATH), "utf8")), (sheet) => readCozySheet(REPO_ROOT, sheet));

// The committed file is Biome-formatted, so both modes compare and write the repository formatter's bytes.
const formatted = runNicedSync(join(REPO_ROOT, "node_modules", ".bin", "biome"), ["format", `--stdin-file-path=${OUTPUT_PATH}`], {
  cwd: REPO_ROOT,
  input: JSON.stringify(data),
});
if (formatted.status !== 0) {
  throw new Error(`Biome could not format ${OUTPUT_PATH} (${formatted.errorCode ?? formatted.signal ?? formatted.status}): ${formatted.stderr}`);
}
const output = formatted.stdout;

if (process.argv[2] === "--check") {
  let current = "";
  try {
    current = await readFile(OUTPUT_PATH, "utf8");
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) {
      throw error;
    }
  }
  if (current !== output) {
    process.stderr.write(`${OUTPUT_PATH} is stale; run pnpm buddy:pet-pack\n`);
    process.exitCode = 1;
  }
} else {
  const temporary = `${OUTPUT_PATH}.tmp-${process.pid}`;
  try {
    await writeFile(temporary, output);
    await rename(temporary, OUTPUT_PATH);
  } finally {
    await rm(temporary, { force: true });
  }
}
