// Every file a regenerated row's generator writes is one of the row's declared outputs, so a generator that starts
// writing a new JSON or Markdown file, which carries no generated-file header, fails here until its row names it. Each
// generator runs on a copy of the tracked tree with node directly (pnpm must not run where node_modules is a link to the
// checkout's); every file it writes outside the ignored build directories counts.
import { appendFileSync, copyFileSync, lstatSync, mkdirSync, readdirSync, statSync, symlinkSync, utimesSync } from "node:fs";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { forEachNonEmpty, nonEmpty } from "@orb/testkit/iso";
import { ownedTempDir } from "@orb/testkit/node/helpers";
import { expect, test } from "@orb/testkit/tooling";
import { execGit, runGit } from "@orb/tooling/floor/git/git";
import { runNicedSync } from "@orb/tooling/floor/process/proc";
import { afterAll, beforeAll } from "vitest";
import { matching } from "../../../tooling/src/generated-files/match.ts";
import { GENERATED_FILES } from "../../../tooling/src/generated-files/table.ts";
import { generatorInvocation } from "./_generator-commands.ts";

// The time every copied file is stamped with, so a file a generator writes reads newer.
const COPIED_AT_SECONDS = 946_684_800;
const NODE_MODULES = "node_modules";
// Copying the tracked tree takes seconds, more on a loaded box.
const COPY_TIMEOUT_MS = 120_000;

const owner = new AsyncDisposableStack();
const original = fileURLToPath(new URL("../../..", import.meta.url));
let copy = "";
let copied: readonly string[] = [];

function nodeModulesHomes(root: string, tracked: readonly string[]): string[] {
  const homes = new Set(tracked.filter((path) => path.endsWith("package.json")).map((path) => dirname(path)));
  return [...homes].filter((home) => {
    try {
      return lstatSync(join(root, home, NODE_MODULES)).isDirectory();
    } catch {
      return false;
    }
  });
}

// The files under `root` a generator wrote since the copy, as repository paths; links into the checkout are not walked.
function writtenSince(root: string, relative = ""): string[] {
  return readdirSync(join(root, relative), { withFileTypes: true }).flatMap((entry) => {
    const path = relative === "" ? entry.name : `${relative}/${entry.name}`;
    if (entry.isSymbolicLink()) {
      return [];
    }
    if (entry.isDirectory()) {
      return writtenSince(root, path);
    }
    return statSync(join(root, path)).mtimeMs > COPIED_AT_SECONDS * 1000 ? [path] : [];
  });
}

// The paths git ignores in the checkout: build directories such as the showcase bundles' `dist/`.
function ignored(paths: readonly string[]): Set<string> {
  const said = runGit(original, ["check-ignore", "--no-index", "--stdin"], { input: paths.join("\n") }).stdout;
  return new Set(said.split("\n").filter((path) => path !== ""));
}

beforeAll(async () => {
  copy = await ownedTempDir(owner, "orb-generated-dry-run-");
  copied = execGit(original, ["ls-files", "--cached", "--others", "--exclude-standard", "-z"])
    .split("\0")
    .filter((path) => path !== "");
  for (const path of copied) {
    mkdirSync(dirname(join(copy, path)), { recursive: true });
    copyFileSync(join(original, path), join(copy, path));
    utimesSync(join(copy, path), COPIED_AT_SECONDS, COPIED_AT_SECONDS);
  }
  for (const home of nodeModulesHomes(original, copied)) {
    symlinkSync(join(original, home, NODE_MODULES), join(copy, home, NODE_MODULES), "dir");
  }
}, COPY_TIMEOUT_MS);

afterAll(async () => {
  await owner.disposeAsync();
});

const regenerated = GENERATED_FILES.filter((row) => row.mechanism === "regenerate");

forEachNonEmpty(regenerated, "regenerated rows", (row) => {
  test(`${row.name}: its generator writes only its declared outputs`, () => {
    const checkoutOutputs = matching(copied, row.outputs);
    const checkoutStamps = checkoutOutputs.map((path) => statSync(join(original, path)).mtimeMs);
    // Each output gets a trailing newline it does not generate, so the generator must rewrite every one of them.
    const outputs = matching(copied, row.outputs);
    for (const path of outputs) {
      appendFileSync(join(copy, path), "\n");
      utimesSync(join(copy, path), COPIED_AT_SECONDS, COPIED_AT_SECONDS);
    }
    const { directory, entry, args } = generatorInvocation(copy, row);
    const run = runNicedSync(process.execPath, [entry, ...args], { cwd: join(copy, directory) });
    expect(run.status, `${row.name}: ${run.stderr}`).toBe(0);

    const written = writtenSince(copy);
    const skipped = ignored(written);
    const tracked = written.filter((path) => !skipped.has(path));
    for (const path of written) {
      utimesSync(join(copy, path), COPIED_AT_SECONDS, COPIED_AT_SECONDS);
    }
    // The control: the walk saw the generator rewrite every stale output.
    expect(nonEmpty(outputs).filter((path) => !tracked.includes(path))).toEqual([]);
    expect(nonEmpty(tracked).filter((path) => matching([path], row.outputs).length === 0)).toEqual([]);
    // The checkout's own outputs are untouched: every write landed in the copy.
    expect(nonEmpty(checkoutOutputs).filter((path, at) => statSync(join(original, path)).mtimeMs !== checkoutStamps[at])).toEqual([]);
  });
});
