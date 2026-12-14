// The codec rules of D376 judge each planted import: another domain's codec door only downward by DOMAIN_TIERS rank and
// never deeper than the door, a codec reaching nothing of its domain outside codec/, no entity folder under
// primitives/serde beside lib/, and no codec folder anywhere but directly in a domain.
// @subject .dependency-cruiser.ts
import { expect, test } from "@orb/testkit/tooling";
import dependencyCruiser from "../../.dependency-cruiser.ts";
import { cruiseRules, unresolvable } from "./_native-cruise.ts";

const CODEC_RULES = dependencyCruiser.forbidden.flatMap(({ name }) =>
  name !== undefined && (name.startsWith("domain-codec-") || name.startsWith("serde-spine-") || name === "server-codec-only-in-a-domain") ? [name] : [],
);
const DOMAIN_RULES = ["domain-no-cross-feature"];
const SRC = "packages/server/src";

const MODULE = "export const probe = 1;\n";
const importing = (specifier: string): string => `import { probe } from "${specifier}";\nexport const used = probe;\n`;

const CASES = [
  { name: "character's codec uses world-info's codec door", entry: "domain/character/codec/probe.ts", to: "../../world-info/codec/index.ts", refused: false },
  { name: "character's codec uses regex's codec door", entry: "domain/character/codec/probe-regex.ts", to: "../../regex/codec/index.ts", refused: false },
  { name: "databank's codec uses chat's codec door", entry: "domain/databank/codec/probe.ts", to: "../../chat/codec/index.ts", refused: false },
  { name: "the import aggregator uses chat's codec door", entry: "domain/import/verbs/probe.ts", to: "../../chat/codec/index.ts", refused: false },
  { name: "world-info's codec uses character's codec door", entry: "domain/world-info/codec/probe.ts", to: "../../character/codec/index.ts", refused: true },
  { name: "chat's codec uses databank's codec door", entry: "domain/chat/codec/probe.ts", to: "../../databank/codec/index.ts", refused: true },
  { name: "preset's codec uses character's codec door, one band", entry: "domain/preset/codec/probe.ts", to: "../../character/codec/index.ts", refused: true },
  {
    name: "character's codec reaches past world-info's door",
    entry: "domain/character/codec/probe-deep.ts",
    to: "../../world-info/codec/lore-entry.ts",
    refused: true,
  },
  { name: "a codec reaches its own domain's service", entry: "domain/tag/codec/probe.ts", to: "../service.ts", refused: true },
  { name: "an entity folder under the serde spine", entry: "primitives/serde/entity/index.ts", to: "../lib/index.ts", refused: true },
  {
    name: "a domain imports a serde entity module that imports nothing",
    entry: "domain/tag/verbs/probe.ts",
    to: "../../../primitives/serde/leaf/index.ts",
    refused: true,
  },
  { name: "a codec folder nested in a domain subsystem", entry: "domain/chat/memory/codec/probe.ts", to: "../../../tag/codec/index.ts", refused: true },
].map((row) => ({ ...row, entry: `${SRC}/${row.entry}` }));

const dirOf = (path: string): string => path.slice(0, path.lastIndexOf("/"));
const resolve = (from: string, specifier: string): string => {
  const parts = dirOf(from).split("/");
  for (const segment of specifier.split("/")) {
    if (segment === "..") {
      parts.pop();
    } else if (segment !== ".") {
      parts.push(segment);
    }
  }
  return parts.join("/");
};

// One planted tree and one run: every case owns its entry file, so its verdict is read off the shared run by path.
test("the codec rules judge each planted codec import and placement", async ({ plantedTree }) => {
  const targets = new Set(CASES.map(({ entry, to }) => resolve(entry, to)));
  const root = await plantedTree({
    ...Object.fromEntries([...targets].map((target) => [target, MODULE])),
    ...Object.fromEntries(CASES.map(({ entry, to }) => [entry, importing(to)])),
  });
  const violations = await cruiseRules(
    root,
    CASES.map(({ entry }) => entry),
    [...CODEC_RULES, ...DOMAIN_RULES],
  );
  expect(unresolvable(violations)).toEqual([]);
  const judged = new Set(violations.map(({ from }) => from));
  expect(CASES.map(({ name, entry }) => ({ name, refused: judged.has(entry) }))).toEqual(CASES.map(({ name, refused }) => ({ name, refused })));
});
