// The codes lens reads the merged program's production-reader files without a graph. That is the same population the
// graph judged only while every production-reader source sits in a knip project, which the build judges.
import { execFileSync } from "node:child_process";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/tooling";
import { loadRoots } from "../../../tooling/src/unwired/graph/roots.ts";
import { productReader } from "../../../tooling/src/unwired/graph/state.ts";

const DRIZZLE_CONFIG = "packages/db/drizzle.config.ts";

test("every production-reader source is in a knip project", { timeout: 120_000 }, async ({ repoRoot }) => {
  const tracked = execFileSync("git", ["ls-files", "--", "*.ts", "*.tsx", "*.mts", "*.cts"], { cwd: repoRoot, encoding: "utf8" }).split("\n").filter(Boolean);
  const readers = tracked.filter((file) => productReader(file) && !/\.d\.[cm]?ts$/u.test(file));
  const roots = await loadRoots(repoRoot);
  // the drizzle config sits in the merged program outside every knip project: the membership tells files apart
  expect(roots.inProject(DRIZZLE_CONFIG)).toBe(false);
  expect(nonEmpty(readers).filter((file) => !roots.inProject(file))).toEqual([]);
});
