// Sandbox dependency links must avoid original package-local paths while workspace imports stay instrumented.
import { spawnSync } from "node:child_process";
import { mkdir, readFile, realpath, symlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { isPlainObject } from "@orb/kit/guards";
import { expect, test } from "@orb/testkit/tooling";
import { scaledBudget } from "./_load-budget.ts";

interface SandboxLinker {
  linkNodeModulesEntries: (basePath: string, realDir: string, sandboxDir: string) => Promise<void>;
}

function isSandboxLinker(value: unknown): value is SandboxLinker {
  return isPlainObject(value) && typeof value["linkNodeModulesEntries"] === "function";
}

const require = createRequire(import.meta.url);
const CHILD_TIMEOUT_BASE_MS = 10_000;
const STRYKER_CORE_ROOT = dirname(require.resolve("@stryker-mutator/core/package.json"));
// Stryker ships its sandbox as untyped JavaScript, so the class and the linker it makes are checked where they are read.
const strykerSandbox: unknown = await import(pathToFileURL(join(STRYKER_CORE_ROOT, "dist/src/sandbox/sandbox.js")).href);
const sandboxClass: unknown = isPlainObject(strykerSandbox) ? strykerSandbox["Sandbox"] : undefined;

/** A Sandbox made without its constructor's work: the linker reads only the working directory and its own method. */
function newLinker(workingDirectory: string): SandboxLinker {
  if (typeof sandboxClass !== "function") {
    throw new TypeError("Stryker's sandbox module no longer exports a Sandbox class");
  }
  const prototype: unknown = Reflect.get(sandboxClass, "prototype");
  const bare: unknown = isPlainObject(prototype) ? Object.create(prototype) : undefined;
  if (!isSandboxLinker(bare)) {
    throw new TypeError("Stryker's Sandbox no longer has linkNodeModulesEntries");
  }
  return Object.assign(bare, { workingDirectory });
}

test("package dependency links load under sandbox read grants and workspace imports stay inside the sandbox", async ({ scratch: root }) => {
  const sandbox = join(root, ".stryker-tmp", "sandbox");
  const store = join(root, "node_modules", ".pnpm", "dependency", "node_modules", "dependency");
  const packageModules = join(root, "packages", "kit", "node_modules");
  const scopedModules = join(packageModules, "@orb");
  const sandboxModules = join(sandbox, "packages", "kit", "node_modules");
  const workspace = join(root, "packages", "contracts");
  const sandboxWorkspace = join(sandbox, "packages", "contracts");
  await Promise.all([store, scopedModules, workspace, sandboxWorkspace].map((directory) => mkdir(directory, { recursive: true })));
  await writeFile(join(store, "index.mjs"), 'export default "dependency";');
  await writeFile(join(workspace, "index.mjs"), 'export default "original";');
  await writeFile(join(sandboxWorkspace, "index.mjs"), 'export default "instrumented";');
  await symlink(store, join(packageModules, "dependency"), "junction");
  await symlink(workspace, join(scopedModules, "contracts"), "junction");
  const linker = newLinker(sandbox);
  await linker.linkNodeModulesEntries(root, join(root, "node_modules"), join(sandbox, "node_modules"));
  await linker.linkNodeModulesEntries(root, packageModules, sandboxModules);

  const dependencyLink = join(sandboxModules, "dependency");
  expect(await realpath(dependencyLink)).toBe(await realpath(join(sandbox, "node_modules", ".pnpm", "dependency", "node_modules", "dependency")));
  expect(await realpath(join(sandboxModules, "@orb", "contracts"))).toBe(sandboxWorkspace);
  await writeFile(join(store, "index.mjs"), 'export default "changed original";');
  expect(await readFile(join(dependencyLink, "index.mjs"), "utf8")).toBe('export default "dependency";');
  const result = spawnSync(
    process.execPath,
    [
      "--permission",
      `--allow-fs-read=${join(sandbox, "packages")}`,
      `--allow-fs-read=${join(sandbox, "node_modules")}`,
      "--input-type=module",
      "--eval",
      `const dependency = await import(${JSON.stringify(pathToFileURL(join(dependencyLink, "index.mjs")).href)}); const workspace = await import(${JSON.stringify(pathToFileURL(join(sandboxModules, "@orb", "contracts", "index.mjs")).href)}); console.log(JSON.stringify([dependency.default, workspace.default]));`,
    ],
    { encoding: "utf8", env: {}, timeout: scaledBudget(CHILD_TIMEOUT_BASE_MS) },
  );
  expect({ status: result.status, stderr: result.stderr, error: result.error?.message }).toEqual({ status: 0, stderr: "", error: undefined });
  expect(JSON.parse(result.stdout)).toEqual(["dependency", "instrumented"]);
});

test("the copied pnpm store retains relative links and relocates absolute junctions", async ({ scratch: root }) => {
  const sandbox = join(root, "sandbox");
  const store = join(root, "node_modules", ".pnpm");
  const target = join(store, "target", "node_modules", "target");
  const parent = join(store, "dependent", "node_modules");
  await Promise.all([target, parent].map((directory) => mkdir(directory, { recursive: true })));
  await writeFile(join(target, "index.mjs"), 'export default "transitive";');
  await symlink(relative(parent, target), join(parent, "relative"), "junction");
  await symlink(target, join(parent, "absolute"), "junction");
  const linker = newLinker(sandbox);
  await linker.linkNodeModulesEntries(root, join(root, "node_modules"), join(sandbox, "node_modules"));
  const sandboxStore = join(sandbox, "node_modules", ".pnpm");
  const sandboxTarget = await realpath(join(sandboxStore, "target", "node_modules", "target"));
  for (const name of ["relative", "absolute"]) {
    expect(await realpath(join(sandboxStore, "dependent", "node_modules", name))).toBe(sandboxTarget);
  }
});
