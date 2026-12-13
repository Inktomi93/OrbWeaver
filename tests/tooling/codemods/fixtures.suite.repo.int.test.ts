// Every codemod's fixture directories, run through `codemod jssg test` against the script they prove, with each case's
// directory as the semantic workspace so lookups resolve across its files. The language follows the fixture extensions:
// `--language typescript` skips `.tsx`, and CSS has its own grammar. A `tests-crossfile/` case edits files other than
// the one a callback was handed, which only a workflow can commit, so its package's workflow rewrites a copy of its
// `input/`, and the result must equal its `expected/` file for file. Every package's workflow also runs as a dry run
// over a copy of a fixture input: `jssg test` loads the transform alone, so a workflow that cannot load passes it.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { forEachNonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/tooling";

const ROOT = join(import.meta.dirname, "../../..");
const CODEMODS = join(ROOT, "tooling/src/codemods");
const CODEMOD_BIN = join(ROOT, "node_modules/.bin/codemod");
const FIXTURE_PREFIX = "tests";
const CROSS_FILE = "tests-crossfile";
// A refusal case has an `input/` the codemod must fail on and an `error.txt` holding a fragment of its message. A case
// with a `params.json` runs the package's workflow with them, since a workflow step owns the refusal.
const REFUSALS = "tests-refusals";
// A fixtures directory named here proves a codemod's other script, not its transform. Any other `tests-<name>/` proves
// `scripts/<name>.ts` when that script exists.
const SCRIPT_BY_FIXTURES: Readonly<Record<string, string>> = {
  "tests-schemas": "scripts/node-schemas.ts",
};
const TRANSFORM = "scripts/codemod.ts";
// The shared helpers every codemod imports: a directory of probe scripts and their fixtures, not a package. It has no
// `codemod.yaml` to name its engine, so its probes run with the compatibility mode off, as every package does.
const LIB = "lib";
const CASE_PARAMS = "params.json";
const NATIVE_ENGINE = ["--compat", "off"];
// The params a package's workflow needs to find the plan a fixture input carries, where its default names a file the
// workflow writes in a real run.
const SMOKE_PARAMS: Readonly<Record<string, readonly string[]>> = {
  "apply-export-dispositions": ["--param", "mode=targets"],
  "class-token-to-prop": ["--param", "map=codemod-class-prop-map.json"],
};

function languageOf(fixtures: string): "css" | "tsx" | "typescript" {
  const files = readdirSync(fixtures, { recursive: true, encoding: "utf8" });
  if (files.some((file) => file.endsWith(".css"))) {
    return "css";
  }
  return files.some((file) => file.endsWith(".tsx")) ? "tsx" : "typescript";
}

const suites = readdirSync(CODEMODS, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .flatMap((codemod) =>
    readdirSync(join(CODEMODS, codemod.name))
      .filter((name) => name.startsWith(FIXTURE_PREFIX) && name !== CROSS_FILE && name !== REFUSALS)
      .map((fixtures) => ({ name: `${codemod.name}/${fixtures}`, dir: join(CODEMODS, codemod.name), fixtures })),
  )
  .sort((a, b) => a.name.localeCompare(b.name));

const crossFileCases = readdirSync(CODEMODS, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .flatMap((codemod) => {
    const cases = join(CODEMODS, codemod.name, CROSS_FILE);
    const names = readdirSync(join(CODEMODS, codemod.name)).includes(CROSS_FILE) ? readdirSync(cases) : [];
    return names.map((name) => ({ name: `${codemod.name}/${CROSS_FILE}/${name}`, dir: join(CODEMODS, codemod.name), fixture: join(cases, name) }));
  })
  .sort((a, b) => a.name.localeCompare(b.name));

const refusalCases = readdirSync(CODEMODS, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .flatMap((codemod) => {
    const cases = join(CODEMODS, codemod.name, REFUSALS);
    const names = readdirSync(join(CODEMODS, codemod.name)).includes(REFUSALS) ? readdirSync(cases) : [];
    return names.map((name) => ({ name: `${codemod.name}/${REFUSALS}/${name}`, dir: join(CODEMODS, codemod.name), fixture: join(cases, name) }));
  })
  .sort((a, b) => a.name.localeCompare(b.name));

/** Every file under a directory, by its path relative to that directory. */
function contents(dir: string): Record<string, string> {
  const files = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
  return Object.fromEntries(
    files.map((entry) => [join(entry.parentPath, entry.name).slice(dir.length + 1), readFileSync(join(entry.parentPath, entry.name), "utf8")]),
  );
}

test("the fixture population holds the second-script suite and the shared helpers' suites", () => {
  expect(suites.map(({ name }) => name)).toEqual(expect.arrayContaining(["plugin-node-sources/tests-schemas", "lib/tests-binding", "lib/tests-members"]));
});

// A package without the engine line runs in the runner's 2.1 compatibility mode in a real run while its fixtures
// still pass, so the engine is checked per package rather than forced with `--compat off` here.
const ENGINE_LINE = /^engine: "2\.2"$/mu;
const codemodNames = readdirSync(CODEMODS, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && entry.name !== LIB)
  .map((entry) => entry.name)
  .sort();

/** The script a fixtures directory proves: a named one, `scripts/<name>.ts` for `tests-<name>/`, else the transform. */
function scriptOf(dir: string, fixtures: string): string {
  const named = SCRIPT_BY_FIXTURES[fixtures] ?? `scripts/${fixtures.slice(FIXTURE_PREFIX.length + 1)}.ts`;
  return existsSync(join(dir, named)) ? join(dir, named) : join(dir, TRANSFORM);
}

forEachNonEmpty(codemodNames, "codemod packages", (name) => {
  test(`codemod package runs on the 2.2 engine: ${name}`, () => {
    expect(readFileSync(join(CODEMODS, name, "codemod.yaml"), "utf8")).toMatch(ENGINE_LINE);
  });
});

forEachNonEmpty(suites, "codemod fixture suites", ({ name, dir, fixtures }) => {
  test(`codemod fixtures pass: ${name}`, { timeout: 60_000 }, () => {
    const script = scriptOf(dir, fixtures);
    const engine = dir.endsWith(`/${LIB}`) ? NATIVE_ENGINE : [];
    const args = ["jssg", "test", "-l", languageOf(join(dir, fixtures)), "--semantic-workspace", ...engine, script, join(dir, fixtures)];
    const run = spawnSync(CODEMOD_BIN, args, { cwd: ROOT, encoding: "utf8" });
    expect(run.status, `${run.stdout}${run.stderr}`).toBe(0);
  });
});

// A cross-file or refusal case may run its workflow with params, such as a keying run's `positions`: `params.json` lists them as `name=value`.
function caseParams(fixture: string): readonly string[] {
  const file = join(fixture, CASE_PARAMS);
  if (!existsSync(file)) {
    return [];
  }
  const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
  const params = Array.isArray(parsed) ? parsed.filter((param) => typeof param === "string") : [];
  expect(params, `${file} lists name=value strings`).toHaveLength(Array.isArray(parsed) ? parsed.length : -1);
  return params.flatMap((param) => ["--param", param]);
}

forEachNonEmpty(crossFileCases, "codemod cross-file cases", ({ name, dir, fixture }) => {
  test(`codemod cross-file case rewrites its input to its expected tree: ${name}`, { timeout: 60_000 }, () => {
    const work = mkdtempSync(join(tmpdir(), "codemod-crossfile-"));
    try {
      cpSync(join(fixture, "input"), work, { recursive: true });
      const args = ["--disable-analytics", "workflow", "run", "-w", dir, "-t", work, "--no-interactive", "--allow-dirty", ...caseParams(fixture)];
      const run = spawnSync(CODEMOD_BIN, args, { cwd: ROOT, encoding: "utf8" });
      expect(run.status, `${run.stdout}${run.stderr}`).toBe(0);
      expect(contents(work)).toStrictEqual(contents(join(fixture, "expected")));
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });
});

forEachNonEmpty(refusalCases, "codemod refusal cases", ({ name, dir, fixture }) => {
  test(`codemod refuses its input with the named reason: ${name}`, { timeout: 60_000 }, () => {
    const work = mkdtempSync(join(tmpdir(), "codemod-refusal-"));
    try {
      cpSync(join(fixture, "input"), work, { recursive: true });
      const params = caseParams(fixture);
      const args =
        params.length > 0
          ? ["--disable-analytics", "workflow", "run", "-w", dir, "-t", work, "--no-interactive", "--allow-dirty", ...params]
          : ["--disable-analytics", "jssg", "run", "--language", languageOf(work), "--target", work, "--no-interactive", "--allow-dirty", join(dir, TRANSFORM)];
      const run = spawnSync(CODEMOD_BIN, args, { cwd: ROOT, encoding: "utf8" });
      expect(run.status, `${run.stdout}${run.stderr}`).not.toBe(0);
      expect(`${run.stdout}${run.stderr}`).toContain(readFileSync(join(fixture, "error.txt"), "utf8").trim());
      expect(contents(work)).toStrictEqual(contents(join(fixture, "input")));
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });
});

/** A copy of one fixture input of the package, as a directory: a directory case's `input/`, or a single-file case's `input.*`. */
function smokeTarget(dir: string, work: string): void {
  const cases = readdirSync(join(dir, FIXTURE_PREFIX), { withFileTypes: true }).filter((entry) => entry.isDirectory());
  const [first] = cases.toSorted((a, b) => a.name.localeCompare(b.name));
  if (first === undefined) {
    return;
  }
  const caseDir = join(dir, FIXTURE_PREFIX, first.name);
  const entries = readdirSync(caseDir);
  if (entries.includes("input")) {
    cpSync(join(caseDir, "input"), work, { recursive: true });
    return;
  }
  for (const entry of entries.filter((name) => name.startsWith("input."))) {
    cpSync(join(caseDir, entry), join(work, `a${entry.slice("input".length)}`));
  }
}

forEachNonEmpty(codemodNames, "codemod packages", (name) => {
  test(`codemod package workflow runs as a dry run over a fixture input: ${name}`, { timeout: 60_000 }, () => {
    const work = mkdtempSync(join(tmpdir(), "codemod-workflow-"));
    try {
      const dir = join(CODEMODS, name);
      smokeTarget(dir, work);
      const args = [
        "--disable-analytics",
        "workflow",
        "run",
        "-w",
        dir,
        "-t",
        work,
        "--dry-run",
        "--no-interactive",
        "--allow-dirty",
        ...(SMOKE_PARAMS[name] ?? []),
      ];
      const run = spawnSync(CODEMOD_BIN, args, { cwd: ROOT, encoding: "utf8" });
      expect(run.status, `${run.stdout}${run.stderr}`).toBe(0);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });
});
