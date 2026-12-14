// The client and ui rulings of `.claude/rules/ui-and-client.md` that a syntax rule holds: the same `.then` handler
// twice, a describing tooltip around a disabled trigger, a field-state variant outside the field primitive, and an
// EventSource opened outside the subscription link. Each case runs the rule at the level the composed config mounts.
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { ESLint, Linter } from "eslint";
import tseslint from "typescript-eslint";
import { beforeAll } from "vitest";
import { resolvedConfig } from "./_eslint-config.ts";
import { scopePath } from "./_source-homes.ts";

const ROOT = join(import.meta.dirname, "../..");
const eslint = new ESLint({ flags: ["unstable_native_nodejs_ts_config"], cwd: ROOT });

beforeAll(async () => {
  await eslint.calculateConfigForFile(join(ROOT, "packages/client/src/main.tsx"));
}, 120_000);

async function findings(rule: string, path: string, source: string): Promise<readonly Linter.LintMessage[]> {
  const filename = join(ROOT, scopePath(path));
  const config = await resolvedConfig(eslint, filename);
  const found = new Linter({ cwd: ROOT }).verify(
    source,
    {
      files: ["**/*.{ts,tsx}"],
      plugins: config.plugins,
      languageOptions: { parser: tseslint.parser, parserOptions: { project: false, projectService: false, ecmaFeatures: { jsx: true } } },
      rules: { [rule]: config.rules[rule] ?? "off" },
    },
    { filename },
  );
  expect(found, source).not.toContainEqual(expect.objectContaining({ fatal: true }));
  return found.filter(({ ruleId }) => ruleId === rule);
}

const THEN = "orb/no-same-then-handlers";
const TOOLTIP = "orb/no-describing-tooltip-on-disabled-trigger";
const FIELD_STATE = "orb/no-field-state-variant";
const EVENT_SOURCE = "orb/event-source-home";
const CLIENT = "packages/client/src/features/chat/components/probe.tsx";
const UI = "packages/ui/src/primitives/probe/probe.tsx";
const WORK = "declare const work: Promise<number>;\nconst done = (): void => {};\n";

const CASES: readonly (readonly [name: string, rule: string, path: string, source: string, count: number])[] = [
  ["one binding as both handlers", THEN, CLIENT, `${WORK}export const q = work.then(done, done);\n`, 1],
  ["one arrow spelled twice", THEN, UI, `${WORK}export const q = work.then(() => done(), () => done());\n`, 1],
  ["a computed then", THEN, CLIENT, `${WORK}export const q = work["then"](done, done);\n`, 1],
  ["a distinct rejection handler", THEN, CLIENT, `${WORK}declare const fail: (e: unknown) => void;\nexport const q = work.then(done, fail);\n`, 0],
  [
    "two bindings of one name in different scopes",
    THEN,
    CLIENT,
    `${WORK}export function q(done: () => void) {\n  const inner = (): void => {};\n  return work.then(done, inner);\n}\n`,
    0,
  ],
  ["cleanup in finally", THEN, CLIENT, `${WORK}export const q = work.finally(done);\n`, 0],
  // no-describing-tooltip-on-disabled-trigger
  [
    "a describing tooltip on a disabled trigger",
    TOOLTIP,
    CLIENT,
    "export const P = (props: { busy: boolean }) => (\n  <Tooltip>\n    <TooltipTrigger disabled={props.busy} />\n  </Tooltip>\n);\n",
    1,
  ],
  [
    "a disabled element handed to the trigger's render",
    TOOLTIP,
    CLIENT,
    "export const P = () => (\n  <Tooltip>\n    <TooltipTrigger render={<MenuTrigger render={<Button aria-disabled />} />} />\n  </Tooltip>\n);\n",
    1,
  ],
  [
    "a disabled child of the trigger",
    TOOLTIP,
    UI,
    "export const P = () => (\n  <Tooltip>\n    <TooltipTrigger>\n      <Button disabled />\n    </TooltipTrigger>\n  </Tooltip>\n);\n",
    1,
  ],
  [
    "a name-only tooltip on a disabled trigger",
    TOOLTIP,
    CLIENT,
    "export const P = (props: { busy: boolean }) => (\n  <Tooltip describesTrigger={false}>\n    <TooltipTrigger render={<MenuTrigger disabled={props.busy} />} />\n  </Tooltip>\n);\n",
    0,
  ],
  [
    "a describing tooltip on an enabled trigger",
    TOOLTIP,
    CLIENT,
    "export const P = () => (\n  <Tooltip>\n    <TooltipTrigger render={<Button disabled={false} />} />\n  </Tooltip>\n);\n",
    0,
  ],
  // no-field-state-variant
  ["a focused variant on a standalone control", FIELD_STATE, UI, 'export const c = "rounded data-focused:ring-2";\n', 1],
  ["a group focused variant in client source", FIELD_STATE, CLIENT, "export const c = `group-data-focused:ring-2`;\n", 1],
  ["a bracketed focused variant", FIELD_STATE, CLIENT, 'export const c = "data-[focused]:ring-2";\n', 1],
  ["a focus-visible ring", FIELD_STATE, UI, 'export const c = "rounded has-[:focus-visible]:ring-2";\n', 0],
  ["the field primitive styles its own state", FIELD_STATE, "packages/ui/src/primitives/field/field.tsx", 'export const c = "data-focused:ring-2";\n', 0],
  // event-source-home
  ["a native EventSource in a feature", EVENT_SOURCE, CLIENT, 'export const s = new EventSource("/api/stream");\n', 1],
  ["an EventSource off the window", EVENT_SOURCE, CLIENT, 'export const s = new window.EventSource("/api/stream");\n', 1],
  [
    "a link handed another source",
    EVENT_SOURCE,
    "packages/client/src/data/probe.ts",
    "declare const PostEventSource: unknown;\nexport const options = { EventSource: PostEventSource };\n",
    1,
  ],
  [
    "the subscription link takes its source",
    EVENT_SOURCE,
    "packages/client/src/data/trpc.ts",
    "declare const PostEventSource: unknown;\nexport const options = { EventSource: PostEventSource };\n",
    0,
  ],
  ["a subscription through the link", EVENT_SOURCE, CLIENT, "declare const trpc: { s: { subscribe(): void } };\ntrpc.s.subscribe();\n", 0],
];

test.for(CASES)("%s: %s", { timeout: 60_000 }, async ([, rule, path, source, count]) => {
  expect(await findings(rule, path, source)).toHaveLength(count);
});
