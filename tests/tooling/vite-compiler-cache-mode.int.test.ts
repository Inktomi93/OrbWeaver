// The React Compiler transform cache in `packages/client/vite.config.ts` must never serve an entry compiled in
// one compile mode to a build in the other. The compiler emits a Fast Refresh guard (one extra memo slot and a
// source-hash check) only in its development mode, so a shared entry hands one build hooks of two memo sizes,
// and a host that swaps those hooks in one fiber throws "Expected a constant size argument for each invocation
// of useMemoCache" (`packages/client/src/features/config/lib/config-selection-title.ts`).
//
// WHY A CHILD PROCESS PER MODE. The compile mode is process state (the vite command, and the NODE_ENV the
// compiler reads), and `vite` resolves only from `@orb/client`, so each mode runs as its own node process that
// loads the real config and drives the real babel plugin instance it composes. The planted module lives under a
// fresh temp path, so its cache keys are new to the shared cache directory and no other run's entry can answer.
//
// A @babel/core bump is simulated by a resolve hook in the child: every `@babel/core` import, the cache key's own lookup
// included, lands on a wrapper module that re-exports the installed package and marks each compiled output.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@orb/testkit/tooling";
import { spawnNiced } from "@orb/tooling/floor/process/proc";
import { z } from "zod";
import { scaledBudget } from "./_load-budget.ts";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const RUN_BUDGET_MS = scaledBudget(60_000);

/** Each way the client config is run: the dev server, the shipped build, and the component-test gallery
 *  build, which `playwright-ct.config.ts` runs with NODE_ENV=development. */
const COMPILE_MODES = {
  dev: { command: "serve", mode: "development", nodeEnv: "development" },
  prod: { command: "build", mode: "production", nodeEnv: "production" },
  ct: { command: "build", mode: "component-test", nodeEnv: "development" },
} as const satisfies Record<string, { readonly command: "serve" | "build"; readonly mode: string; readonly nodeEnv: string }>;

type CompileMode = keyof typeof COMPILE_MODES;

// The compiler's Fast Refresh guard: the first memo slot holds the source hash, and a mismatch resets the cache.
const REFRESH_GUARD = /if \(\$\[0\] !== "[0-9a-f]{64}"\)/;

/** A hook with one derived value, so the compiler gives it a memo cache, shaped like the member-title hooks. */
const PLANTED_HOOK = `function useRows(): readonly { readonly id: string; readonly name: string }[] | undefined {
  return undefined;
}

export function useMemberTitle(memberId: string | null): string | undefined {
  const rows = useRows();
  return rows?.find((row) => row.id === memberId)?.name;
}
`;

const MEMBER_TITLE_HOOKS = [
  { file: "packages/client/src/features/word-lists/hooks/use-word-list-collection.ts", hook: "useWordListMemberTitle" },
  { file: "packages/client/src/features/regex/hooks/use-regex-collection.ts", hook: "useRegexMemberTitle" },
  { file: "packages/client/src/features/world-info/hooks/use-world-info-collection.ts", hook: "useWorldInfoMemberTitle" },
  { file: "packages/client/src/features/roster-preset/hooks/use-roster-collection.ts", hook: "useRosterMemberTitle" },
] as const;

const CLIENT_CONFIG = `${REPO_ROOT}/packages/client/vite.config.ts`;
// The driver's argument for the installed @babel/core.
const INSTALLED_BABEL = "-";
// What the bumped @babel/core appends to every output it compiles.
const BUMP_MARK = "// compiled by the bumped @babel/core";

const DRIVER = `import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";

const [command, mode, babelCore, ...files] = process.argv.slice(2);
if (babelCore !== ${JSON.stringify(INSTALLED_BABEL)}) {
  const url = pathToFileURL(babelCore).href;
  registerHooks({ resolve: (specifier, context, next) => (specifier === "@babel/core" ? { url, shortCircuit: true } : next(specifier, context)) });
}
const { default: viteConfig } = await import(${JSON.stringify(CLIENT_CONFIG)});
const config = viteConfig({ command, mode });
const plugins = (await Promise.all(config.plugins.flat(Infinity))).flat(Infinity);
const plugin = plugins.find((candidate) => candidate?.name === "@rolldown/plugin-babel");
plugin.configResolved({});
plugin.applyToEnvironment({ name: "client", config: { consumer: "client" } });
const context = { environment: { name: "client" } };
const out = [];
for (const file of files) {
  const result = await plugin.transform.handler.call(context, readFileSync(file, "utf8"), file, { moduleType: "ts" });
  out.push(result?.code ?? null);
}
console.log(JSON.stringify(out));
`;

/** Compile `files` through the composed config in one mode, in its own process; one compiled text per file. `babelCore`
 *  is the entry every `@babel/core` import resolves to, or the installed package. */
async function compile(
  base: string,
  compileMode: CompileMode,
  files: readonly string[],
  babelCore: string = INSTALLED_BABEL,
): Promise<readonly (string | null)[]> {
  const driver = join(base, "driver.mjs");
  writeFileSync(driver, DRIVER);
  const { command, mode, nodeEnv } = COMPILE_MODES[compileMode];
  const result = await spawnNiced("node", [driver, command, mode, babelCore, ...files], {
    cwd: REPO_ROOT,
    env: { ["NODE_ENV"]: nodeEnv },
    timeoutMs: RUN_BUDGET_MS,
  });
  expect(result.code, result.stderr || result.stdout).toBe(0);
  return z.array(z.string().nullable()).parse(JSON.parse(result.stdout.trim().split("\n").at(-1) ?? ""));
}

function plant(base: string, name: string): string {
  const file = join(base, name);
  writeFileSync(file, PLANTED_HOOK);
  return file;
}

/** A `@babel/core` the client did not install: the installed one, whose every compiled output carries {@link BUMP_MARK}. */
function bumpedBabelCore(base: string): string {
  const installed = pathToFileURL(createRequire(CLIENT_CONFIG).resolve("@babel/core")).href;
  const file = join(base, "bumped-babel-core.mjs");
  writeFileSync(
    file,
    `export * from ${JSON.stringify(installed)};
import { transformAsync as installedTransform } from ${JSON.stringify(installed)};
export async function transformAsync(code, options) {
  const result = await installedTransform(code, options);
  return result === null ? null : { ...result, code: result.code + ${JSON.stringify(`\n${BUMP_MARK}`)} };
}
`,
  );
  return file;
}

function memoSize(code: string | null, hook: string): number {
  const size = new RegExp(`function ${hook}\\([^)]*\\) \\{\\s*const \\$ = _c\\((\\d+)\\)`).exec(code ?? "")?.[1];
  if (size === undefined) {
    throw new Error(`${hook} compiled without a memo cache:\n${code ?? "(no transform)"}`);
  }
  return Number(size);
}

test("one cache directory serves each compile mode its own output, and every build compiles the same", async () => {
  const base = mkdtempSync(join(tmpdir(), "orb-compiler-mode-"));
  try {
    // Cold: each mode compiles its own never-cached module, so these are the compiler's own answers.
    const cold = {
      dev: (await compile(base, "dev", [plant(base, "cold-dev.ts")]))[0],
      prod: (await compile(base, "prod", [plant(base, "cold-prod.ts")]))[0],
      ct: (await compile(base, "ct", [plant(base, "cold-ct.ts")]))[0],
    };
    // The positive control: the modes really compile differently, so a shared entry can be wrong.
    expect(cold.dev).toMatch(REFRESH_GUARD);
    expect(cold.prod).not.toMatch(REFRESH_GUARD);
    expect(memoSize(cold.dev ?? null, "useMemberTitle")).toBe(memoSize(cold.prod ?? null, "useMemberTitle") + 1);

    // Warm: one module, every mode in turn, each after another mode has written its entry.
    const shared = plant(base, "shared.ts");
    const warm: Record<CompileMode, string | null | undefined> = { dev: undefined, prod: undefined, ct: undefined };
    for (const compileMode of ["dev", "prod", "ct"] as const) {
      warm[compileMode] = (await compile(base, compileMode, [shared]))[0];
    }
    const devAgain = (await compile(base, "dev", [shared]))[0];
    expect(warm).toEqual(cold);
    expect(devAgain).toBe(cold.dev);
    // Every build compiles in one mode, whatever NODE_ENV the build runs under.
    expect(cold.ct).toBe(cold.prod);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("a @babel/core bump compiles a cached module again instead of serving what the old one wrote", async () => {
  const base = mkdtempSync(join(tmpdir(), "orb-compiler-babel-"));
  try {
    const bumped = bumpedBabelCore(base);
    const shared = plant(base, "shared.ts");
    const installed = (await compile(base, "prod", [shared]))[0];
    // The control: the bumped @babel/core compiles a module of its own with the mark, and the installed one did not.
    expect((await compile(base, "prod", [plant(base, "cold-bumped.ts")], bumped))[0]).toContain(BUMP_MARK);
    expect(installed).not.toContain(BUMP_MARK);

    expect((await compile(base, "prod", [shared], bumped))[0]).toContain(BUMP_MARK);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("the four member-title hooks the Settings title host swaps compile to one memo size in each mode", async () => {
  const base = mkdtempSync(join(tmpdir(), "orb-compiler-hooks-"));
  try {
    const files = MEMBER_TITLE_HOOKS.map(({ file }) => join(REPO_ROOT, file));
    for (const compileMode of Object.keys(COMPILE_MODES) as CompileMode[]) {
      const compiled = await compile(base, compileMode, files);
      const sizes = MEMBER_TITLE_HOOKS.map(({ hook }, index) => memoSize(compiled[index] ?? null, hook));
      expect(new Set(sizes).size, `${compileMode}: ${sizes.join(", ")}`).toBe(1);
    }
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
