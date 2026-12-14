// Every `move-declarations` cross-file case whose expected tree is a server package, run through the repository's
// dependency-cruiser rules for the ports tier: each import the codemod spells resolves, and none crosses into a module's
// internals or uses a ports file the domain tiers refuse. The codemod's spelling cannot drift from what the rules admit.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/tooling";
import dependencyCruiser from "../../../.dependency-cruiser.ts";
import { cruiseRules } from "../_native-cruise.ts";

const CASES_DIR = join(import.meta.dirname, "../../../tooling/src/codemods/move-declarations/tests-crossfile");
const EXPECTED = "expected";
const SERVER_PACKAGE = "packages/server/package.json";
const SERVER_SOURCE = "packages/server/src/";
const TS = ".ts";
// A planted tree carries no install, so a workspace package specifier resolves nowhere; the server's own spelling must.
const WORKSPACE_SCOPE = "@orb/";
const UNRESOLVABLE = "not-to-unresolvable";
const PROBE = `${SERVER_SOURCE}cruise-probe.ts`;
const ABSENT = `${WORKSPACE_SCOPE}absent`;
const RULES = ["package-subpath-crossing", ...dependencyCruiser.forbidden.flatMap(({ name }) => (name?.startsWith("domain-tier-") === true ? [name] : []))];

// Each case's expected tree, file by file, when it holds a server package.
const serverCases = readdirSync(CASES_DIR).flatMap((name) => {
  const root = join(CASES_DIR, name, EXPECTED);
  const files = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((file) => file.includes("."));
  return files.includes(SERVER_PACKAGE) ? [{ name, files: Object.fromEntries(files.map((file) => [file, readFileSync(join(root, file), "utf8")])) }] : [];
});

test("the ports cases are among the server cases", () => {
  expect(serverCases.map(({ name }) => name)).toEqual(expect.arrayContaining(["move-into-ports", "fill-a-need", "ports-reads-lower-ports"]));
});

test.for(serverCases)("$name: the expected tree passes the ports-tier rules", async ({ files }, { plantedTree }) => {
  // the control: a planted package import no tree resolves, so the run is shown to have judged the tree
  const root = await plantedTree({ ...files, [PROBE]: `import type { Absent } from "${ABSENT}";\nexport type Probe = Absent;\n` });
  const entries = [PROBE, ...Object.keys(files).filter((file) => file.startsWith(SERVER_SOURCE) && file.endsWith(TS))];
  const violations = await cruiseRules(root, entries, RULES);
  expect(violations).toContainEqual({ rule: UNRESOLVABLE, from: PROBE, to: ABSENT });
  // an unresolvable `#src/` or relative import is a violation too: a tree that cannot resolve its own spelling fails
  expect(nonEmpty(violations).filter(({ rule, to }) => !(rule === UNRESOLVABLE && to.startsWith(WORKSPACE_SCOPE)))).toEqual([]);
});
