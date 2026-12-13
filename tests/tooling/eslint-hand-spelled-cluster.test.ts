// orb/no-hand-spelled-cluster through the repository's resolved config and the real `@orb/ui` lib: a class run that a
// shared lib constant owns, in any order and inside any class text, is refused in the client and `@orb/ui`, including a
// lib constant that spells a smaller one by hand, and a run the site's own classes split; a constant's own declaration, a partial run, a run under a
// variant and the same words outside class text pass.
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { CAPTION, FIELD_STACK, FOCUS_RING_BARE } from "@orb/ui/lib";
import { ESLint, Linter } from "eslint";
import tseslint from "typescript-eslint";
import { beforeAll } from "vitest";
import { resolvedConfig } from "./_eslint-config.ts";

const ROOT = join(import.meta.dirname, "../..");
const RULE = "orb/no-hand-spelled-cluster";
const UI_PROBE = "packages/ui/src/primitives/probe/variants.ts";
const CLIENT_PROBE = "packages/client/src/features/probe/cluster-probe.tsx";
const SLOTS = "packages/ui/src/lib/slots.ts";
const eslint = new ESLint({ flags: ["unstable_native_nodejs_ts_config"], cwd: ROOT });

beforeAll(async () => {
  await eslint.calculateConfigForFile(join(ROOT, UI_PROBE));
}, 120_000);

async function findings(path: string, source: string): Promise<readonly string[]> {
  const fileName = join(ROOT, path);
  const config = await resolvedConfig(eslint, fileName);
  const found = new Linter({ cwd: ROOT }).verify(
    source,
    {
      files: ["**/*.{ts,tsx}"],
      plugins: config.plugins,
      languageOptions: { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } },
      rules: { [RULE]: config.rules[RULE] ?? "off" },
    },
    { filename: fileName },
  );
  expect(found, source).not.toContainEqual(expect.objectContaining({ fatal: true }));
  return found.filter(({ ruleId }) => ruleId === RULE).map(({ message }) => message);
}

const names = (messages: readonly string[]): readonly (string | undefined)[] => messages.map((message) => / are ([A-Z_]+) /u.exec(message)?.[1]);

// The class text a run hides in, each spelled from the constant's live value so a retuned cluster keeps the case honest.
const shuffled = FIELD_STACK.split(" ").toReversed().join(" ");
const [stackDisplay = "", ...stackRest] = FIELD_STACK.split(" ");

test.for([
  ["the whole string", `export const a = ${JSON.stringify(FIELD_STACK)};`, ["FIELD_STACK"]],
  ["the run in another token order", `export const a = ${JSON.stringify(shuffled)};`, ["FIELD_STACK"]],
  ["the run between other classes", `export const a = "relative ${CAPTION} p-field";`, ["CAPTION"]],
  ["a slot of a tv() table", `import { tv } from "#lib";\nexport const v = tv({ slots: { root: "shrink-0 ${CAPTION}" } });`, ["CAPTION"]],
  ["a text chunk of a template", `import { WIDTH } from "#lib";\nexport const a = \`\${WIDTH.prose}\n  ${FIELD_STACK} p-field\n\`;`, ["FIELD_STACK"]],
  ["two clusters in one string", `export const a = "${FIELD_STACK} ${CAPTION}";`, ["FIELD_STACK", "CAPTION"]],
  ["a run split by the site's own classes", `export const a = "${stackDisplay} flex-wrap ${stackRest.join(" ")}";`, ["FIELD_STACK"]],
  // The row's tokens are all here too; the stack's display and direction come first, so the column is a stack.
  [
    "a centered column, as the stack and not the row",
    `export const a = "${stackDisplay} ${stackRest[0]} items-center ${stackRest.slice(1).join(" ")}";`,
    ["FIELD_STACK"],
  ],
] as const)("refuses %s in @orb/ui", async ([, source, expected]) => {
  expect(names(await findings(UI_PROBE, source))).toEqual(expected);
});

test("refuses a run in a client className", async () => {
  const source = `import type { ReactElement } from "react";\nexport const Probe = (): ReactElement => <div className="${FIELD_STACK} p-field" />;`;
  expect(names(await findings(CLIENT_PROBE, source))).toEqual(["FIELD_STACK"]);
});

test("refuses a lib constant that spells a smaller one by hand, and passes the smaller one's own declaration", async () => {
  const source = [`export const FOCUS_RING_BARE = ${JSON.stringify(FOCUS_RING_BARE)};`, `export const PROBE_RING = "${FOCUS_RING_BARE} rounded-control";`].join(
    "\n",
  );
  expect(names(await findings("packages/ui/src/lib/focus-ring.ts", source))).toEqual(["FOCUS_RING_BARE"]);
});

test.for([
  ["the constant itself", `import { FIELD_STACK } from "#lib";\nexport const a = \`\${FIELD_STACK} p-field\`;`, UI_PROBE],
  ["a constant's own declaration in its home", `export const FIELD_STACK = ${JSON.stringify(FIELD_STACK)};`, SLOTS],
  ["part of a run", `export const a = "flex flex-col";`, UI_PROBE],
  ["a run under a variant", `export const a = "md:flex flex-col gap-field";`, UI_PROBE],
  ["an object key", `export const a = { ${JSON.stringify(FIELD_STACK)}: 1 };`, UI_PROBE],
  ["a comparison operand", `export const a = (x: string): boolean => x === ${JSON.stringify(FIELD_STACK)};`, UI_PROBE],
  ["a type", `export type A = ${JSON.stringify(FIELD_STACK)};`, UI_PROBE],
  [
    "a JSX attribute that is not a class",
    `import type { ReactElement } from "react";\nexport const Probe = (): ReactElement => <div aria-label=${JSON.stringify(FIELD_STACK)} />;`,
    CLIENT_PROBE,
  ],
] as const)("passes %s", async ([, source, path]) => {
  expect(await findings(path, source)).toEqual([]);
});

test("is off outside the client and @orb/ui", async () => {
  expect(await findings("packages/server/src/domain/probe/cluster-probe.ts", `export const a = ${JSON.stringify(FIELD_STACK)};`)).toEqual([]);
});
