// @subject packages/workbench/package.json
// @subject packages/workbench/src/just-bash-dropped.ts
// The product has one QuickJS engine. just-bash declares `run`, which bundles its own QuickJS build, and sql.js, which
// runs SQLite in WASM; pnpm-workspace.yaml drops both from its dependency chain, so neither resolves from where
// just-bash loads its modules and no command can load them. The lockfile cannot carry this check: it still shows the
// declared dependency in the package's own manifest. The dropped names have one home, which the overrides must match.
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { forEachNonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { parse } from "yaml";
import { z } from "zod";
import { JUST_BASH_DROPPED } from "#workbench/just-bash-dropped.ts";

const workbenchManifest = fileURLToPath(new URL("../../packages/workbench/package.json", import.meta.url));
const workspaceManifest = fileURLToPath(new URL("../../pnpm-workspace.yaml", import.meta.url));
const justBash = createRequire(createRequire(workbenchManifest).resolve("just-bash"));
const JUST_BASH_PARENT = "just-bash>";
const DROP = "-";

test("pnpm-workspace.yaml drops exactly the just-bash dependencies the workbench names as dropped", async () => {
  const { overrides } = z.looseObject({ overrides: z.record(z.string(), z.string()) }).parse(parse(await readFile(workspaceManifest, "utf8")));
  const dropped = Object.entries(overrides)
    .filter(([key, value]) => key.startsWith(JUST_BASH_PARENT) && value === DROP)
    .map(([key]) => key.slice(JUST_BASH_PARENT.length));
  expect(dropped.toSorted()).toEqual([...JUST_BASH_DROPPED].toSorted());
});

test("just-bash resolves the dependencies it keeps", () => {
  expect(justBash.resolve("diff")).toMatch(/diff/u);
});

// `typescript` is dropped from the chain too, but the plugin toolchain's own copy is hoisted where any package resolves
// it; no just-bash module imports it.
forEachNonEmpty(
  JUST_BASH_DROPPED.filter((name) => name !== "typescript"),
  "dropped dependencies just-bash would resolve",
  (name) => {
    test(`just-bash cannot resolve the dropped dependency ${name}`, () => {
      expect(() => justBash.resolve(name)).toThrow(expect.objectContaining({ code: "MODULE_NOT_FOUND" }));
    });
  },
);
