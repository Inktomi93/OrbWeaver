// A showcase plugin's source is decided by what the release packs (SHOWCASE_BUNDLES, from the release's own source
// directory). The author tsconfigs' programs compile the same files: when the two ever diverge, the rule is wrong.
import { execFileSync } from "node:child_process";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/tooling";
import { NativeWorld } from "../../../tooling/src/unwired/engine/native.ts";
import { pluginAuthorWorlds, publishedSdkSources } from "../../../tooling/src/unwired/engine/plugin-surface.ts";
import { SHOWCASE_BUNDLES } from "../../../tooling/src/unwired/engine/worlds.ts";

const DECLARATION = /\.d\.[cm]?ts$/u;

test("the author programs hold exactly the showcase bundles' sources", { timeout: 300_000 }, ({ repoRoot }) => {
  const worlds = pluginAuthorWorlds(repoRoot);
  const lists = NativeWorld.fileLists(repoRoot, worlds, publishedSdkSources(repoRoot));
  const held = new Set(worlds.flatMap((config) => [...(lists.get(config)?.held ?? [])]).filter((file) => !DECLARATION.test(file)));
  const shipped = execFileSync("git", ["ls-files", "--", `${SHOWCASE_BUNDLES}*.ts`, `${SHOWCASE_BUNDLES}*.tsx`], { cwd: repoRoot, encoding: "utf8" })
    .split("\n")
    .filter((file) => file !== "" && !DECLARATION.test(file));
  expect(nonEmpty([...held]).filter((file) => !file.startsWith(SHOWCASE_BUNDLES))).toEqual([]);
  expect(nonEmpty(shipped).filter((file) => !held.has(file))).toEqual([]);
});
