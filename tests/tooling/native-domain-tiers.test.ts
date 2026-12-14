// The dependency-cruiser rules generated from DOMAIN_TIERS judge each planted ports-tier import: a use port only of a
// lower rank or the importer's own folder, an implement port at any rank, sub-path rows by their own rank, and every
// unplaced domain folder refused by the placement rule. Each ports file is a module of its own, so a domain enters it
// without crossing into another module's internals.
// @subject tooling/src/floor/shared-facts/domain-tiers.ts
import { expect, test } from "@orb/testkit/tooling";
import dependencyCruiser from "../../.dependency-cruiser.ts";
import { DOMAIN_PLACEMENT_RULE } from "../../tooling/src/floor/shared-facts/domain-tiers.ts";
import { cruiseRules, unresolvable } from "./_native-cruise.ts";

const TIER_RULE = "domain-tier-";
const TIER_RULES = dependencyCruiser.forbidden.flatMap(({ name }) => (name?.startsWith(TIER_RULE) === true ? [name] : []));
const DOMAIN = "packages/server/src/domain";

const CASES = [
  { name: "a feature uses the rooms tier", from: "rpg/verbs/probe.ts", port: "chat.ts", refused: false },
  { name: "rooms use a feature", from: "chat/verbs/probe.ts", port: "rpg.ts", refused: true },
  { name: "one band uses its own band", from: "character/verbs/probe.ts", port: "preset.ts", refused: true },
  { name: "the upper entities band uses the codec band", from: "character/substrate/probe.ts", port: "regex.ts", refused: false },
  { name: "the codec band uses the upper entities band", from: "regex/verbs/probe.ts", port: "character.ts", refused: true },
  { name: "a folder uses its own ports", from: "character/service.ts", port: "character.ts", refused: false },
  { name: "a room turn uses a feature", from: "chat/assembly/probe.ts", port: "rpg.ts", refused: false },
  { name: "the turn verb file uses a feature", from: "chat/verbs/turn.ts", port: "rpg.ts", refused: false },
  { name: "the base ledger uses its own tier", from: "spend/write/probe.ts", port: "settings.ts", refused: true },
  { name: "the stats aggregator uses the base tier", from: "stats/reads.ts", port: "settings.ts", refused: false },
  { name: "the base ledger uses the aggregator over it", from: "spend/write/ledger.ts", port: "stats.ts", refused: true },
  { name: "a lower domain fills a higher port", from: "preset/verbs/probe.ts", port: "chat.needs.ts", refused: false },
  { name: "a higher domain fills a lower port", from: "plugin/verbs/probe.ts", port: "tag.needs.ts", refused: false },
  { name: "a placed domain uses an unplaced one", from: "export/verbs/probe.ts", port: "glossary.ts", refused: true },
  // The plan-23 splits: guards under the base tier, the gallery over the assets store and character, and embeddings and
  // persona below chat.
  { name: "the guards use a higher base band", from: "guards/guard.ts", port: "settings.ts", refused: true },
  { name: "a base domain uses the guards", from: "workloads/verbs/probe.ts", port: "guards.ts", refused: false },
  { name: "the assets store uses the gallery", from: "assets/verbs/probe.ts", port: "gallery.ts", refused: true },
  { name: "the gallery uses the assets store and character", from: "gallery/verbs/probe.ts", port: "character.ts", refused: false },
  { name: "embeddings use the rooms tier", from: "embeddings/verbs/probe.ts", port: "chat.ts", refused: true },
  { name: "persona uses the rooms tier", from: "persona/verbs/probe.ts", port: "chat.ts", refused: true },
].map((row) => ({ ...row, entry: `${DOMAIN}/${row.from}` }));

const depth = (entry: string): string => "../".repeat(entry.split("/").length - 4);

// One planted tree and one run: every case owns its entry file, so its verdict is read off the shared run by path.
test("the domain tier rules judge each ports import by the importer's row", async ({ plantedTree }) => {
  const ports = new Set(CASES.map(({ port }) => port));
  const unplaced = `${DOMAIN}/unplaced-probe/service.ts`;
  const placed = `${DOMAIN}/tag/service.ts`;
  const root = await plantedTree({
    ...Object.fromEntries([...ports].map((port) => [`packages/server/src/ports/${port}`, "export type Op = () => void;\n"])),
    ...Object.fromEntries(CASES.map(({ entry, port }) => [entry, `import type { Op } from "${depth(entry)}ports/${port}";\nexport type Used = Op;\n`])),
    [unplaced]: `import type { Op } from "../../ports/chat.needs.ts";\nexport type Used = Op;\n`,
    [placed]: `import type { Op } from "../../ports/chat.needs.ts";\nexport type Used = Op;\n`,
  });
  const violations = await cruiseRules(root, [...CASES.map(({ entry }) => entry), unplaced, placed], TIER_RULES);
  expect(unresolvable(violations)).toEqual([]);
  const judged = new Set(violations.filter(({ rule }) => rule !== DOMAIN_PLACEMENT_RULE).map(({ from }) => from));
  expect(CASES.map(({ name, entry }) => ({ name, refused: judged.has(entry) }))).toEqual(CASES.map(({ name, refused }) => ({ name, refused })));
  const unplacedFrom = violations.filter(({ rule }) => rule === DOMAIN_PLACEMENT_RULE).map(({ from }) => from);
  expect([...new Set(unplacedFrom)]).toEqual([unplaced]);
});

const PORTS_FILE_RULE = "ports-file-imports-lower-ports-";
const PORTS_FILE_RULES = dependencyCruiser.forbidden.flatMap(({ name }) => (name?.startsWith(PORTS_FILE_RULE) === true ? [name] : []));

const PORTS_FILE_CASES = [
  { name: "a rooms need names an entities use port", from: "chat.needs.ts", to: "character.ts", refused: false },
  { name: "an entities port names a base need", from: "character.ts", to: "settings.needs.ts", refused: false },
  { name: "one band's port names its own band's port", from: "persona.ts", to: "character.ts", refused: true },
  { name: "an entities port names a rooms port", from: "character.ts", to: "chat.ts", refused: true },
  { name: "a folder's use port names its own needs", from: "rpg.ts", to: "rpg.needs.ts", refused: true },
];

// A ports file imports another ports file only of a strictly lower rank (D367): every planted pair is judged on one run.
test("the ports file rules admit only a strictly lower ports file", async ({ plantedTree }) => {
  const files = new Set(PORTS_FILE_CASES.flatMap(({ from, to }) => [from, to]));
  const importsOf = (file: string): string =>
    PORTS_FILE_CASES.filter(({ from }) => from === file)
      .map(({ to }, at) => `import type { Op as Op${String(at)} } from "./${to}";\nexport type Uses${String(at)} = Op${String(at)};\n`)
      .join("");
  const root = await plantedTree(
    Object.fromEntries([...files].map((file) => [`packages/server/src/ports/${file}`, `${importsOf(file)}export type Op = () => void;\n`])),
  );
  const entries = [...new Set(PORTS_FILE_CASES.map(({ from }) => `packages/server/src/ports/${from}`))];
  const violations = await cruiseRules(root, entries, PORTS_FILE_RULES);
  expect(unresolvable(violations)).toEqual([]);
  const refused = new Set(violations.map(({ from, to }) => `${from}>${to}`));
  expect(
    PORTS_FILE_CASES.map(({ name, from, to }) => ({ name, refused: refused.has(`packages/server/src/ports/${from}>packages/server/src/ports/${to}`) })),
  ).toEqual(PORTS_FILE_CASES.map(({ name, refused: expected }) => ({ name, refused: expected })));
});

const SHAPE_RULES = ["ports-file-imports-shared-homes", "ports-file-placed-folder", "ports-file-placed-folder-reader"];
const SHARED_HOME_CASES = [
  { name: "a contracts type", target: "packages/contracts/src/chat/index.ts", refused: false },
  { name: "a kit type", target: "packages/kit/src/ids/index.ts", refused: false },
  { name: "a server primitive", target: "packages/server/src/primitives/abort/index.ts", refused: false },
  { name: "a lower ports file", target: "packages/server/src/ports/settings.ts", refused: false },
  { name: "an infra module", target: "packages/server/src/infra/storage/index.ts", refused: true },
  { name: "a foundation module", target: "packages/server/src/foundation/env/index.ts", refused: true },
  { name: "a domain door", target: "packages/server/src/domain/settings/index.ts", refused: true },
  { name: "the db package", target: "packages/db/src/wiring.ts", refused: true },
];

// A ports file reads only the shared homes (D367), and a ports file named for no placed folder is refused both ways.
test("a ports file imports only the shared homes and is named for a placed folder", async ({ plantedTree }) => {
  const port = "packages/server/src/ports/character.ts";
  const unplaced = "packages/server/src/ports/zz-probe.ts";
  const reader = `${DOMAIN}/chat/verbs/probe.ts`;
  const relative = (target: string): string => `../../../../${target}`;
  const root = await plantedTree({
    ...Object.fromEntries(SHARED_HOME_CASES.map(({ target }) => [target, "export type Op = () => void;\n"])),
    [port]: SHARED_HOME_CASES.map(
      ({ target }, at) => `import type { Op as Op${String(at)} } from "${relative(target)}";\nexport type Uses${String(at)} = Op${String(at)};\n`,
    ).join(""),
    [unplaced]: `import type { Op } from "./settings.ts";\nexport type Uses = Op;\n`,
    [reader]: `import type { Uses } from "../../../ports/zz-probe.ts";\nexport type Read = Uses;\n`,
  });
  const violations = await cruiseRules(root, [port, unplaced, reader], SHAPE_RULES);
  expect(unresolvable(violations)).toEqual([]);
  const refused = new Set(violations.map(({ rule, from, to }) => `${rule}:${from}>${to}`));
  expect(SHARED_HOME_CASES.map(({ name, target }) => ({ name, refused: refused.has(`${SHAPE_RULES[0]}:${port}>${target}`) }))).toEqual(
    SHARED_HOME_CASES.map(({ name, refused: expected }) => ({ name, refused: expected })),
  );
  expect([...refused].filter((key) => !key.startsWith(`${SHAPE_RULES[0]}:`)).toSorted()).toEqual(
    [`${SHAPE_RULES[1]}:${unplaced}>packages/server/src/ports/settings.ts`, `${SHAPE_RULES[2]}:${reader}>${unplaced}`].toSorted(),
  );
});

const SUBPATH_RULE = "package-subpath-crossing";

// `ports/` groups one module per file (module-shapes.ts `GROUPING_DIRS`): a domain imports a use port and a need by
// `#src/`, as the codemods spell it, and a file below a ports folder is that folder's internals.
test("a domain imports a ports file directly, a use port and a need alike, and never a file below one", async ({ plantedTree }) => {
  const entry = `${DOMAIN}/rpg/verbs/probe.ts`;
  const ports = { use: "chat.ts", need: "rpg.needs.ts", nested: "chat/inner.ts" };
  const root = await plantedTree({
    ...Object.fromEntries(Object.values(ports).map((port) => [`packages/server/src/ports/${port}`, "export type Op = () => void;\n"])),
    "packages/server/package.json": JSON.stringify({ name: "@orb/server", type: "module", imports: { "#*": "./src/*/index.ts", "#src/*": "./src/*" } }),
    [entry]: Object.entries(ports)
      .map(([as, port]) => `import type { Op as ${as} } from "#src/ports/${port}";\nexport type Uses${as} = ${as};\n`)
      .join(""),
  });
  const violations = await cruiseRules(root, [entry], [SUBPATH_RULE]);
  expect(unresolvable(violations)).toEqual([]);
  expect(violations.filter(({ rule }) => rule === SUBPATH_RULE).map(({ to }) => to)).toEqual([`packages/server/src/ports/${ports.nested}`]);
});
