// The folder-cycle fixes for the client data layer and the server entry stay held: each rule refuses its planted edge,
// and the one-way edge beside it passes.
import { expect, test } from "@orb/testkit/tooling";
import { cruiseRules, unresolvable } from "./_native-cruise.ts";

const DATA = "packages/client/src/data";
const ENTRY = "packages/server/src/entry";

// Each case: the rule, the files it plants (a file to the files it imports), and whether the rule refuses them.
interface FolderCase {
  readonly rule: string;
  readonly name: string;
  readonly imports: Readonly<Record<string, readonly string[]>>;
  readonly refused: boolean;
}

const CASES: readonly FolderCase[] = [
  {
    rule: "client-data-no-folder-cycle",
    name: "two data folders that import each other",
    imports: { [`${DATA}/alpha/index.ts`]: [`${DATA}/beta/index.ts`], [`${DATA}/beta/index.ts`]: [`${DATA}/alpha/index.ts`] },
    refused: true,
  },
  {
    rule: "client-data-no-folder-cycle",
    name: "a data folder that reads another one way",
    imports: { [`${DATA}/gamma/index.ts`]: [`${DATA}/delta/index.ts`] },
    refused: false,
  },
  {
    rule: "client-data-root-below-bus",
    name: "a data root file that reads the bus",
    imports: { [`${DATA}/trpc.ts`]: [`${DATA}/bus/index.ts`] },
    refused: true,
  },
  {
    rule: "client-data-root-below-bus",
    name: "the data door that re-exports the bus",
    imports: { [`${DATA}/index.ts`]: [`${DATA}/bus/index.ts`] },
    refused: false,
  },
  {
    rule: "client-data-stream-floor",
    name: "the stream transport that reads another data folder",
    imports: { [`${DATA}/stream/index.ts`]: [`${DATA}/epsilon/index.ts`] },
    refused: true,
  },
  {
    rule: "client-data-stream-floor",
    name: "a data folder that reads the stream transport",
    imports: { [`${DATA}/zeta/index.ts`]: [`${DATA}/stream/socket.ts`] },
    refused: false,
  },
  {
    rule: "server-entry-no-folder-cycle",
    name: "compose and http that import each other",
    imports: { [`${ENTRY}/compose/app.ts`]: [`${ENTRY}/http/routes.ts`], [`${ENTRY}/http/routes.ts`]: [`${ENTRY}/compose/app.ts`] },
    refused: true,
  },
  {
    rule: "server-entry-no-folder-cycle",
    name: "compose that reads the contract folder one way",
    imports: { [`${ENTRY}/compose/services.ts`]: [`${ENTRY}/contract/services.ts`] },
    refused: false,
  },
  {
    rule: "server-entry-edge-below-root",
    name: "an http registrar that reads a root entry file",
    imports: { [`${ENTRY}/http/register.ts`]: [`${ENTRY}/app.ts`] },
    refused: true,
  },
  {
    rule: "server-entry-edge-below-root",
    name: "a contract file that reads its own folder",
    imports: { [`${ENTRY}/contract/minter.ts`]: [`${ENTRY}/contract/ids.ts`] },
    refused: false,
  },
];

const OP = "export const op = (): void => undefined;\n";

const relative = (from: string, to: string): string => {
  const up = from.split("/").length - 1;
  return `${"../".repeat(up)}${to}`;
};

// Each case runs alone: a folder rule's verdict is per folder, so two cases in one tree would judge each other's files.
test.for(CASES)("$rule: $name", async ({ rule, imports, refused }, { plantedTree }) => {
  const files = new Map<string, string>(Object.values(imports).flatMap((targets) => targets.map((to) => [to, OP] as const)));
  for (const [from, targets] of Object.entries(imports)) {
    const lines = targets.map(
      (to, at) => `import { op as op${String(at)} } from "${relative(from, to)}";\nexport const uses${String(at)} = op${String(at)};\n`,
    );
    files.set(from, `${lines.join("")}${OP}`);
  }
  const root = await plantedTree(Object.fromEntries(files));
  const violations = await cruiseRules(root, Object.keys(imports), [rule]);
  expect(unresolvable(violations)).toEqual([]);
  expect(violations.some((violation) => violation.rule === rule)).toBe(refused);
});
