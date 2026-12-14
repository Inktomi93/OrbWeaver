// The codes lens reads the merged program's production-reader files without a graph. Every one the build walks for its
// roles: a source in a knip project is judged, and a showcase bundle, outside every project, is walked as a reader.
import { execFileSync } from "node:child_process";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/tooling";
import { SHOWCASE_BUNDLES } from "../../../tooling/src/floor/shared-facts/plugin-surface.ts";
import { loadRoots } from "../../../tooling/src/unwired/engine/roots.ts";
import { productReader } from "../../../tooling/src/unwired/engine/state.ts";

const DRIZZLE_CONFIG = "packages/db/drizzle.config.ts";

test("every production-reader source outside the showcase bundles is in a knip project", { timeout: 120_000 }, async ({ repoRoot }) => {
  const tracked = execFileSync("git", ["ls-files", "--", "*.ts", "*.tsx", "*.mts", "*.cts"], { cwd: repoRoot, encoding: "utf8" }).split("\n").filter(Boolean);
  const readers = tracked.filter((file) => productReader(file) && !/\.d\.[cm]?ts$/u.test(file));
  const roots = await loadRoots(repoRoot);
  // the drizzle config sits in the merged program outside every knip project: the membership tells files apart
  expect(roots.inProject(DRIZZLE_CONFIG)).toBe(false);
  expect(readers.filter((file) => file.startsWith(SHOWCASE_BUNDLES)).length).toBeGreaterThan(0);
  expect(nonEmpty(readers).filter((file) => !(roots.inProject(file) || file.startsWith(SHOWCASE_BUNDLES)))).toEqual([]);
});
