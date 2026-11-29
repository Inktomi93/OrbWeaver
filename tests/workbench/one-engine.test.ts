// @subject packages/workbench/package.json
// The product has one QuickJS engine. just-bash declares `run`, which bundles its own QuickJS build, and sql.js, which
// runs SQLite in WASM; pnpm-workspace.yaml drops both from its dependency chain, so neither resolves from where
// just-bash loads its modules and no command can load them. The lockfile cannot carry this check: it still shows the
// declared dependency in the package's own manifest.
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { expect, test } from "@orb/testkit/node";

const workbenchManifest = fileURLToPath(new URL("../../packages/workbench/package.json", import.meta.url));
const justBash = createRequire(createRequire(workbenchManifest).resolve("just-bash"));

test("just-bash resolves the dependencies it keeps", () => {
  expect(justBash.resolve("diff")).toMatch(/diff/u);
});

// `typescript` is dropped from the chain too, but the plugin toolchain's own copy is hoisted where any package resolves
// it; no just-bash module imports it.
test.for(["run", "sql.js", "node-liblzma", "@mongodb-js/zstd"])("just-bash cannot resolve the dropped dependency %s", (name) => {
  expect(() => justBash.resolve(name)).toThrow(expect.objectContaining({ code: "MODULE_NOT_FOUND" }));
});
