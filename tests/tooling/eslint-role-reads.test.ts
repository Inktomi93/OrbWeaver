// orb/no-resolution-cast refuses a cast whose checked target type is a resolution, or an outcome that carries one, under
// any spelling: the plain name, an import rename, a local alias, the outcome type and an angle bracket.
// orb/sole-item-read refuses a fixed-position read (an index or `.at` argument typed as one number, the last index) and
// an array destructure of a summarize or structured batch's items, however the items were reached, and passes the
// sole-item door and a batch read by a loop index.
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { ESLint, Linter } from "eslint";
import tseslint from "typescript-eslint";
import { beforeAll } from "vitest";
import { resolvedConfig } from "./_eslint-config.ts";
import { programForSource } from "./_typescript-program.ts";

const ROOT = join(import.meta.dirname, "../..");
const CAST = "orb/no-resolution-cast";
const SOLE = "orb/sole-item-read";
const PROBE = "packages/inference/src/roles/role-reads-probe.ts";
const HOME = "packages/inference/src/roles/sole-item.ts";
const INFERENCE_CONFIG = "packages/inference/tsconfig.json";
const eslint = new ESLint({ flags: ["unstable_native_nodejs_ts_config"], cwd: ROOT });

beforeAll(async () => {
  await eslint.calculateConfigForFile(join(ROOT, PROBE));
}, 120_000);

const DECLARATIONS = [
  'import type { SummarizeResult, SummarizeResultItem } from "@orb/contracts/providers";',
  'import type { Resolved, Resolved as R } from "../contract/resolved.ts";',
  'import type { ResolveOutcome } from "../contract/task-resolution.ts";',
  'type Mint = Resolved<"chat">;',
  "declare const outcome: ResolveOutcome;",
  "declare const res: SummarizeResult;",
  "declare const listed: readonly SummarizeResultItem[];",
  "declare const names: readonly string[];",
  "declare const index: number;",
  "declare const args: any[];",
].join("\n");

async function findings(rule: string, body: string, path = PROBE): Promise<readonly Linter.LintMessage[]> {
  const fileName = join(ROOT, path);
  const source = `${DECLARATIONS}\n${body}\n`;
  const config = await resolvedConfig(eslint, fileName);
  const found = new Linter({ cwd: ROOT }).verify(
    source,
    {
      files: ["**/*.ts"],
      plugins: config.plugins,
      languageOptions: {
        parser: tseslint.parser,
        parserOptions: { project: false, projectService: false, programs: [programForSource(ROOT, INFERENCE_CONFIG, fileName, source)] },
      },
      rules: { [rule]: config.rules[rule] ?? "off" },
    },
    { filename: fileName },
  );
  expect(found, body).not.toContainEqual(expect.objectContaining({ fatal: true }));
  return found.filter(({ ruleId }) => ruleId === rule);
}

test.for([
  ["the plain name", 'export const r = outcome.resolved as Resolved<"chat">;'],
  ["an import rename", 'export const r = outcome.resolved as R<"chat">;'],
  ["a local alias", "export const r = outcome.resolved as Mint;"],
  ["the outcome type", 'export const r = outcome as ResolveOutcome<"chat">;'],
  ["an angle bracket", 'export const r = <Resolved<"chat">>outcome.resolved;'],
  ["a nullable resolution through unknown", 'export const r = (outcome.resolved as unknown) as Resolved<"chat"> | null;'],
] as const)("a resolution cast is refused: %s", { timeout: 120_000 }, async ([, body]) => {
  expect(await findings(CAST, body)).toHaveLength(1);
});

test.for([
  ["a typed binding", "export const r: Resolved = outcome.resolved;"],
  ["a cast to another type", "export const n = names as readonly string[];"],
] as const)("passes %s", { timeout: 120_000 }, async ([, body]) => {
  expect(await findings(CAST, body)).toEqual([]);
});

test.for([
  ["an index read", "export const first = res.items[0];"],
  ["an at read", "export const first = res.items.at(0);"],
  ["a destructure", "export const [first] = res.items;"],
  ["a destructured items read by index", "const { items } = res;\nexport const first = items[0];"],
  ["an items list typed apart from its result", "export const first = listed[0];"],
  ["a destructuring assignment", "let first: SummarizeResultItem | undefined;\n[first] = res.items;"],
  ["a constant index", "const FIRST = 0;\nexport const first = res.items[FIRST];"],
  ["a const-asserted index", "export const first = res.items[0 as const];"],
  ["an at read from the end", "export const last = res.items.at(-1);"],
  ["a read of the last index", "export const last = res.items[res.items.length - 1];"],
] as const)("a batch fixed-position read is refused: %s", { timeout: 120_000 }, async ([, body]) => {
  expect(await findings(SOLE, body)).toHaveLength(1);
});

test.for([
  ["a loop index over a batch", "export const at = res.items[index];"],
  ["an index read of another list", "export const first = names[0];"],
  ["a read of another list's last index", "export const last = names.at(-1) ?? names[names.length - 1];"],
  ["a destructure of another list", "export const [first] = names;"],
  ["an index read of an untyped list", "export const first: unknown = args[0];"],
] as const)("passes %s", { timeout: 120_000 }, async ([, body]) => {
  expect(await findings(SOLE, body)).toEqual([]);
});

test("the sole-item door is the one file that reads a batch by its first item", { timeout: 120_000 }, async () => {
  expect(await findings(SOLE, "export const [first] = res.items;", HOME)).toEqual([]);
});
