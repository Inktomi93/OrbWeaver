// The plugin host's value boundary, judged per subject path in the production config: only the marshal calls the
// binding's `dump`, `getString` and `newString`, and no host file coerces a guest argument element to text.
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { ESLint, Linter } from "eslint";
import tseslint from "typescript-eslint";
import { beforeAll } from "vitest";
import { resolvedConfig } from "./_eslint-config.ts";
import { scaledBudget } from "./_load-budget.ts";

const ROOT = join(import.meta.dirname, "../..");
const DUMP = "orb/plugin-dump-guard";
const STRINGS = "orb/plugin-marshal-strings";
const COERCION = "orb/plugin-arg-coercion";
const PLUGIN_HOST = "packages/server/src/infra/plugin-host";
const MARSHAL = `${PLUGIN_HOST}/marshal.ts`;
const MEMBRANE = `${PLUGIN_HOST}/membrane.ts`;
const REALM = `${PLUGIN_HOST}/realm.ts`;
const SANDBOX = `${PLUGIN_HOST}/sandbox.ts`;

const eslint = new ESLint({ flags: ["unstable_native_nodejs_ts_config"], cwd: ROOT });

// The first effective-config read loads the whole repository config; later reads reuse it.
beforeAll(async () => {
  await eslint.calculateConfigForFile(join(ROOT, REALM));
}, scaledBudget(60_000));

async function findings(rule: string, path: string, source: string): Promise<number> {
  const filename = join(ROOT, path);
  const config = await resolvedConfig(eslint, filename);
  const messages = new Linter().verify(
    source,
    {
      files: ["**/*.ts"],
      plugins: config.plugins,
      languageOptions: { parser: tseslint.parser, parserOptions: { project: false, projectService: false } },
      rules: { [rule]: config.rules[rule] ?? "off" },
    },
    { filename },
  );
  // Only the rule under test is on, so every message is its report: a parse failure would be a message of no rule.
  const reports = messages.filter(({ ruleId }) => ruleId === rule);
  expect(messages, source).toEqual(reports);
  return reports.length;
}

// A template placeholder's opening, so a planted template source is not one of this file's own placeholders.
const PLACEHOLDER_OPEN = "${";
const HOST_FN = (body: string): string => `export function read(ctx: any, handle: any, args: readonly unknown[]): unknown {\n  ${body}\n}\n`;

// [name, rule, path, source, findings]: each refused spelling beside the same text in the marshal, where it is the
// boundary's own read, and beside a neighbour spelling the rule leaves alone.
const CASES: readonly (readonly [name: string, rule: string, path: string, source: string, count: number])[] = [
  ["dump: a member call in the realm", DUMP, REALM, HOST_FN("return ctx.dump(handle);"), 1],
  ["dump: a member call in the membrane", DUMP, MEMBRANE, HOST_FN("return ctx.dump(handle);"), 1],
  ["dump: a computed literal in the sandbox", DUMP, SANDBOX, HOST_FN('return ctx["dump"](handle);'), 1],
  ["dump: the marshal's own primitive read", DUMP, MARSHAL, HOST_FN("return ctx.dump(handle);"), 0],
  ["strings: getString in the membrane", STRINGS, MEMBRANE, HOST_FN("return ctx.getString(handle);"), 1],
  ["strings: newString in the realm", STRINGS, REALM, HOST_FN('return ctx.newString("text");'), 1],
  ["strings: a computed literal getString", STRINGS, SANDBOX, HOST_FN('return ctx["getString"](handle);'), 1],
  ["strings: a template-key newString", STRINGS, SANDBOX, HOST_FN("return ctx[`newString`](handle);"), 1],
  ["strings: a destructured getString", STRINGS, REALM, HOST_FN("const { getString } = ctx;\n  return getString(handle);"), 1],
  ["strings: the marshal's own string calls", STRINGS, MARSHAL, HOST_FN('return [ctx.getString(handle), ctx.newString("text")];'), 0],
  ["strings: the marshal's host string door", STRINGS, MEMBRANE, HOST_FN('return ctx.newHostString("text");'), 0],
  ["coercion: String of an argument element", COERCION, MEMBRANE, HOST_FN("return String(args[0]);"), 1],
  ["coercion: a template over an argument element", COERCION, REALM, HOST_FN(`return \`name: ${PLACEHOLDER_OPEN}args[1]}\`;`), 1],
  ["coercion: String of an argument element in the marshal", COERCION, MARSHAL, HOST_FN("return String(args[0]);"), 1],
  ["coercion: String of the argument count", COERCION, MEMBRANE, HOST_FN("return String(args.length);"), 0],
  ["coercion: the intake helper's typeof read", COERCION, MEMBRANE, HOST_FN('const value = args[0];\n  return typeof value === "string" ? value : null;'), 0],
  ["coercion: a + operand that is an argument element", COERCION, MEMBRANE, HOST_FN('return "" + args[0];'), 1],
  ["coercion: a += of an argument element", COERCION, REALM, HOST_FN('let text = "";\n  text += args[1];\n  return text;'), 1],
  ["coercion: String of an optional argument element", COERCION, REALM, HOST_FN("return String(args?.[0]);"), 1],
  ["coercion: String of a destructured argument element", COERCION, MEMBRANE, HOST_FN("const [first] = args;\n  return String(first);"), 1],
  ["coercion: a template over an element alias", COERCION, SANDBOX, HOST_FN(`const first = args[0];\n  return \`name: ${PLACEHOLDER_OPEN}first}\`;`), 1],
  ["coercion: String of an element of an args alias", COERCION, MEMBRANE, HOST_FN("const list = args;\n  return String(list[0]);"), 1],
  ["coercion: a template over args.at", COERCION, REALM, HOST_FN(`return \`name: ${PLACEHOLDER_OPEN}args.at(0)}\`;`), 1],
  ["coercion: String of an optional args.at", COERCION, SANDBOX, HOST_FN("return String(args?.at(-1));"), 1],
  ["coercion: String of a host list's at", COERCION, MEMBRANE, HOST_FN("const list = [handle];\n  return String(list.at(0));"), 0],
  ["coercion: a sum over the argument count", COERCION, MEMBRANE, HOST_FN("return args.length + 1;"), 0],
  ["coercion: String of a binding destructured from a host array", COERCION, MEMBRANE, HOST_FN("const [first] = [handle];\n  return String(first);"), 0],
];

test.for(CASES)("%s", async ([, rule, path, source, count]) => {
  expect(await findings(rule, path, source)).toBe(count);
});
