// The server layer rules refuse every import from a tier into one above it in SERVER_TIERS, the ports tier included:
// a planted file in each tier imports every other tier, and only the upward edges are refused. A suite under
// tests/server/ports/ is a tier-level suite like any other tier's.
import { expect, test } from "@orb/testkit/tooling";
import { SERVER_TIERS } from "../../tooling/src/floor/shared-facts/placement.ts";
import { cruiseRules, unresolvable } from "./_native-cruise.ts";

const SRV = "packages/server/src";
// Each tier's own rule, generated from SERVER_TIERS, names the tiers above it; the entry tier's names only the root
// door. A ports file is also held to the shared homes by its own rule (D367).
const LAYER_RULES = {
  primitives: "server-primitives-below-foundation",
  foundation: "server-foundation-below-infra",
  infra: "server-infra-below-ports",
  ports: "ports-file-imports-shared-homes",
  domain: "server-domain-below-transport",
  transport: "server-transport-below-entry",
} as const satisfies Partial<Record<(typeof SERVER_TIERS)[number], string>>;

// The file a planted edge lands on in each tier: a ports file is named for a placed domain folder.
const fileIn = (tier: (typeof SERVER_TIERS)[number]): string => (tier === "ports" ? `${SRV}/ports/settings.ts` : `${SRV}/${tier}/probe/index.ts`);

// Every pair of tiers: an import upward is refused. A ports file also reads no server tier but primitives (D367).
const EDGES = (Object.keys(LAYER_RULES) as (keyof typeof LAYER_RULES)[]).flatMap((from) =>
  SERVER_TIERS.filter((to) => to !== from).map((to) => ({
    from,
    to,
    refused: SERVER_TIERS.indexOf(to) > SERVER_TIERS.indexOf(from) || (from === "ports" && to !== "primitives"),
  })),
);

test("each server tier imports only the tiers below it, the ports tier included", async ({ plantedTree }) => {
  // One source file per tier imports every tier the table pairs it with; the planted target files hold one type each.
  const sources = Object.fromEntries(
    Object.keys(LAYER_RULES).map((tier) => {
      const from = `${SRV}/${tier}/source.ts`.replace(`${SRV}/ports/source.ts`, `${SRV}/ports/character.ts`);
      const lines = EDGES.filter((edge) => edge.from === tier).map(
        ({ to }, index) =>
          `import type { Op as Op${String(index)} } from "${relativeTo(from, fileIn(to))}";\nexport type Uses${String(index)} = Op${String(index)};\n`,
      );
      return [from, lines.join("")];
    }),
  );
  const targets = Object.fromEntries(SERVER_TIERS.map((tier) => [fileIn(tier), "export type Op = () => void;\n"]));
  const root = await plantedTree({ ...targets, ...sources });
  const violations = await cruiseRules(root, Object.keys(sources), Object.values(LAYER_RULES));
  expect(unresolvable(violations)).toEqual([]);
  const refused = new Set(violations.map(({ from, to }) => `${tierOf(from)}>${tierOf(to)}`));
  expect(EDGES.map(({ from, to }) => ({ edge: `${from}>${to}`, refused: refused.has(`${from}>${to}`) }))).toEqual(
    EDGES.map(({ from, to, refused: expected }) => ({ edge: `${from}>${to}`, refused: expected })),
  );
});

// A suite directly under tests/server/ports/ runs only its own tier and the primitives, as every tier-level suite does.
test("a ports-tier suite runs only the ports tier and the primitives", async ({ plantedTree }) => {
  const suite = "tests/server/ports/probe.test.ts";
  const reached = { ports: fileIn("ports"), primitives: fileIn("primitives"), infra: fileIn("infra") };
  const root = await plantedTree({
    ...Object.fromEntries(Object.values(reached).map((file) => [file, "export const op = (): void => undefined;\n"])),
    [suite]: Object.entries(reached)
      .map(([tier, file]) => `import { op as ${tier} } from "../../../${file}";\nexport const uses${tier} = ${tier};\n`)
      .join(""),
  });
  const rule = "tests-server-mirror-own-tier";
  const violations = await cruiseRules(root, [suite], [rule]);
  expect(unresolvable(violations)).toEqual([]);
  expect(violations.filter((violation) => violation.rule === rule).map(({ to }) => to)).toEqual([reached.infra]);
});

const tierOf = (path: string): string => path.slice(SRV.length + 1).split("/")[0] ?? "";

function relativeTo(from: string, to: string): string {
  const up = from.split("/").length - SRV.split("/").length - 1;
  return `${"../".repeat(up)}${to.slice(SRV.length + 1)}`;
}
