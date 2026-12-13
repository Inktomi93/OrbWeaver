// orb/no-hand-copied-label at scope `source`, through the repository's resolved config and the real label index: a
// package's copy text (JSX text, a copy attribute or property) equal to an exported label its file may import is refused,
// and so is an env key's spelling at any value site; another client feature's label, a non-copy slot, the owner itself,
// a tuple member and a package that cannot read the owner pass.
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { ESLint, Linter } from "eslint";
import tseslint from "typescript-eslint";
import { beforeAll } from "vitest";
import type { ExportedLabel } from "../../tooling/src/eslint/test-labels.ts";
import { exportedLabels, exportedProductionValues } from "../../tooling/src/eslint/test-labels.ts";
import { resolvedConfig } from "./_eslint-config.ts";

const ROOT = join(import.meta.dirname, "../..");
const RULE = "orb/no-hand-copied-label";
const CHARACTER_PROBE = "packages/client/src/features/character/components/copy-probe.tsx";
const PERSONA_PROBE = "packages/client/src/features/persona/components/copy-probe.tsx";
const SERVER_PROBE = "packages/server/src/foundation/data-layout/copy-probe.ts";
const UI_PROBE = "packages/ui/src/primitives/probe/copy-probe.tsx";
const eslint = new ESLint({ flags: ["unstable_native_nodejs_ts_config"], cwd: ROOT });

beforeAll(async () => {
  await eslint.calculateConfigForFile(join(ROOT, CHARACTER_PROBE));
}, 120_000);

async function findings(path: string, source: string): Promise<readonly string[]> {
  const fileName = join(ROOT, path);
  const config = await resolvedConfig(eslint, fileName);
  const found = new Linter({ cwd: ROOT }).verify(
    source,
    {
      files: ["**/*.ts", "**/*.tsx"],
      plugins: config.plugins,
      languageOptions: { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } },
      rules: { [RULE]: config.rules[RULE] ?? "off" },
    },
    { filename: fileName },
  );
  expect(found, source).not.toContainEqual(expect.objectContaining({ fatal: true }));
  return found.filter(({ ruleId }) => ruleId === RULE).map(({ message }) => message);
}

// The labels read off the rule's own index, so a renamed label moves these rows with it.
const labels = exportedLabels(ROOT);
const values = exportedProductionValues(ROOT);

function ownedBy(index: ReadonlyMap<string, ExportedLabel>, exportName: string): readonly [string, ExportedLabel] {
  const entry = [...index].find(([, owner]) => owner.exportName === exportName);
  if (entry === undefined) {
    throw new Error(`the label index holds no sole owner ${exportName}`);
  }
  return entry;
}

const [newCharacter, newCharacterOwner] = ownedBy(labels, "CHARACTER_NEW_NAME");
const [injections, injectionsOwner] = ownedBy(labels, "INJECTIONS_LABEL");
const [stagingKey, stagingOwner] = ownedBy(values, "IMPORT_STAGING_DIR_KEY");
const [bash] = ownedBy(labels, "BUDDY_TOOL_NAMES[0]");

const refusal = (value: string, owner: ExportedLabel): string =>
  `"${value}" is hand-copied: ${owner.module} exports it as ${owner.exportName}. Import it, so the copy follows its owner.`;

test.for([
  [
    "JSX text that copies its own feature's label",
    CHARACTER_PROBE,
    `export const A = () => <button>${newCharacter}</button>;`,
    refusal(newCharacter, newCharacterOwner),
  ],
  [
    "a copy attribute that copies a shared label",
    CHARACTER_PROBE,
    `export const A = () => <section title="${injections}" />;`,
    refusal(injections, injectionsOwner),
  ],
  ["a copy property that copies a shared label", PERSONA_PROBE, `export const row = { label: "${injections}" };`, refusal(injections, injectionsOwner)],
  ["an env key spelled at a value site", SERVER_PROBE, `export const entry = { keptBy: "${stagingKey}" };`, refusal(stagingKey, stagingOwner)],
] as const)("refuses %s", async ([, path, source, message]) => {
  expect(await findings(path, source)).toEqual([message]);
});

test.for([
  ["another client feature's label", PERSONA_PROBE, `export const A = () => <button>${newCharacter}</button>;`],
  ["a label in a slot that is no copy", CHARACTER_PROBE, `export const row = { id: "${injections}" };`],
  ["the label's own module", injectionsOwner.module, `export const row = { label: "${injections}" };`],
  [
    "a tuple member, which tsc holds through the tuple's union",
    "packages/server/src/domain/buddy/verbs/copy-probe.ts",
    `export const tool = { name: "${bash}" };`,
  ],
  ["a package that cannot read the owner's package", UI_PROBE, `export const A = () => <button>${injections}</button>;`],
] as const)("passes %s", async ([, path, source]) => {
  expect(await findings(path, source)).toEqual([]);
});
