// orb/browser-support refuses a browser or JS API some browser in BROWSER_TARGETS lacks, at the use that throws, and admits it behind a feature check.
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { staticImportGraph } from "@orb/tooling/browser-support";
import { ESLint, Linter } from "eslint";
import ts from "typescript";
import tseslint from "typescript-eslint";
import { beforeAll } from "vitest";
import { resolvedConfig } from "./_eslint-config.ts";

const ROOT = join(import.meta.dirname, "../..");
const RULE = "orb/browser-support";
const ENTRY_RULE = "orb/browser-support-entry";
const ENTRY = join(ROOT, "packages/client/src/entry.ts");
const PROBE_DIR = "packages/client/src/features/probe";
const eslint = new ESLint({ flags: ["unstable_native_nodejs_ts_config"], cwd: ROOT });

// Firefox 138 lacks Element.computedStyleMap and CSSKeywordValue; Safari 18 lacks the Iterator helpers.
const REFUSED = [
  ["unguarded wheel input", "export const probe = (el: HTMLElement) => el.addEventListener('wheel', () => {});"],
  ["unguarded touch start input", "export const probe = (el: HTMLElement) => el.addEventListener('touchstart', () => {});"],
  ["unguarded touch move input", "export const probe = (el: HTMLElement) => el.addEventListener('touchmove', () => {});"],

  ["unsupported window event", "export const probe = () => window.addEventListener('scrollend', () => {});"],
  ["unsupported document event", "export const probe = () => document.addEventListener('scrollend', () => {});"],
  [
    "event guard on another receiver",
    "export const probe = (el: HTMLElement, other: HTMLElement) => { if ('onscrollend' in other) el.addEventListener('scrollend', () => {}); };",
  ],

  ["unsupported event", "export const probe = (el: HTMLElement) => el.addEventListener('scrollend', () => {});"],

  ["a method call", "export function probe(el: HTMLElement): unknown {\n  return el.computedStyleMap();\n}"],
  ["a member chain through the method", "export function probe(el: HTMLElement): unknown {\n  return el.computedStyleMap().size;\n}"],
  ["a constructor of a missing global", 'export const probe = new CSSKeywordValue("auto");'],
  ["a constructor through window", 'export const probe = new window.CSSKeywordValue("auto");'],
  ["a bare reference to a missing global", "export const probe = (value: unknown): boolean => value instanceof CSSKeywordValue;"],
  ["a method of a lib global at a missing version", "export const probe = (): unknown => [1].values().map((n) => n + 1);"],
  [
    "a Tailwind arbitrary property the floor lacks",
    'declare function cn(...parts: string[]): string;\nexport const probe = cn("flex", "[animation-timeline:scroll()]");',
  ],
  [
    "a Tailwind class in a cva variant",
    'declare function cva(base: string, config: object): unknown;\nexport const probe = cva("flex", { variants: { a: { b: "[anchor-name:--probe]" } } });',
  ],
  ["a guard on another name", 'export function probe(el: HTMLElement): unknown {\n  return "attributeStyleMap" in el ? el.computedStyleMap() : null;\n}'],
  [
    "a guard on the same member of a different object",
    'export function probe(el: HTMLElement, other: HTMLElement): unknown {\n  return "computedStyleMap" in other ? el.computedStyleMap() : null;\n}',
  ],
  [
    "a CSS.supports check, which tests a style and not this API",
    'export function probe(el: HTMLElement): unknown {\n  return CSS.supports("width: 1px") ? el.computedStyleMap() : null;\n}',
  ],
  [
    "a class string held in a named const",
    'declare function cn(...parts: string[]): string;\nconst HELD = "flex [anchor-name:--probe]";\nexport const probe = cn(HELD);',
  ],
] as const;

const ADMITTED = [
  ["guarded wheel input", "export const probe = (el: HTMLElement) => { if ('onwheel' in el) el.addEventListener('wheel', () => {}); };"],
  ["guarded touch start input", "export const probe = (el: HTMLElement) => { if ('ontouchstart' in el) el.addEventListener('touchstart', () => {}); };"],
  ["guarded touch move input", "export const probe = (el: HTMLElement) => { if ('ontouchmove' in el) el.addEventListener('touchmove', () => {}); };"],

  ["supported event", "export const probe = (el: HTMLElement) => el.addEventListener('scroll', () => {});"],
  ["guarded event", "export const probe = (el: HTMLElement) => { if ('onscrollend' in el) el.addEventListener('scrollend', () => {}); };"],
  [
    "unrelated event emitter",
    "export const probe = (el: { addEventListener(name: string, cb: () => void): void }) => el.addEventListener('scrollend', () => {});",
  ],

  ["an in check on the member", 'export function probe(el: HTMLElement): unknown {\n  return "computedStyleMap" in el ? el.computedStyleMap() : null;\n}'],
  [
    "a truthiness check on the member",
    "export function probe(el: HTMLElement): unknown {\n  if (el.computedStyleMap) {\n    return el.computedStyleMap();\n  }\n  return null;\n}",
  ],
  ["an optional call", "export function probe(el: HTMLElement): unknown {\n  return el.computedStyleMap?.();\n}"],
  [
    "an early return on the member",
    'export function probe(el: HTMLElement): unknown {\n  if (!("computedStyleMap" in el)) {\n    return null;\n  }\n  return el.computedStyleMap();\n}',
  ],
  ["a typeof check on the global", 'export const probe = typeof CSSKeywordValue === "undefined" ? null : new CSSKeywordValue("auto");'],
  ["a typeof check through &&", 'export const probe = typeof CSSKeywordValue !== "undefined" && new CSSKeywordValue("auto");'],
  ["a plain read, which is undefined and never throws", "export const probe = (el: HTMLElement): unknown => el.computedStyleMap;"],
  ["a member of the same name on an unrelated type", "export const probe = (box: { computedStyleMap(): number }): number => box.computedStyleMap();"],
  ["a local binding that shadows the global", "class CSSKeywordValue {}\nexport const probe = new CSSKeywordValue();"],
  ["a builtin the polyfill entry installs", 'export const probe = (): unknown => [RegExp.escape("a.b"), Error.isError(new Error()), Temporal.Now.instant()];'],
  [
    "a polyfilled builtin at module top level, which the entry awaits before the app graph loads",
    "export const EPOCH_ZERO_ISO = Temporal.Instant.fromEpochMilliseconds(0).toString();",
  ],
  [
    "a polyfilled builtin in a callback run at load",
    'export const FIRST = [0].map((ms) => Temporal.Instant.fromEpochMilliseconds(ms).toString())[0] + RegExp.escape("a");',
  ],
  ["a polyfilled builtin inside a method", 'export class Probe {\n  read(): unknown {\n    return [Temporal.Now.instant(), RegExp.escape("a")];\n  }\n}'],
  ["a polyfilled builtin behind a typeof guard at the top level", 'export const probe = typeof Temporal === "undefined" ? null : Temporal.Now.instant();'],
  [
    "a Tailwind class whose property is listed harmless",
    'declare function cn(...parts: string[]): string;\nexport const probe = cn("field-sizing-content", "flex");',
  ],
  [
    "a Tailwind class under @supports",
    'declare function cn(...parts: string[]): string;\nexport const probe = cn("supports-[animation-timeline:scroll()]:[animation-timeline:scroll()]");',
  ],
  ["a supported Tailwind class", 'declare function cn(...parts: string[]): string;\nexport const probe = cn("overscroll-contain", "cursor-pointer");'],
  ["the same text outside a class holder", 'export const probe = "[animation-timeline:scroll()]";'],
  ["a supported API", "export const probe = (el: HTMLElement): unknown => el.getBoundingClientRect();"],
] as const;

// The files the page's script runs before the polyfills are in, found from the entry's static imports.
const ENTRY_GRAPH = staticImportGraph(ENTRY);
const ENTRY_USE = 'export const probe = [Temporal.Now.instant(), RegExp.escape("a")];\n';

const sources = new Map<string, string>([
  ...[...REFUSED, ...ADMITTED].map(([name, body]) => [join(ROOT, PROBE_DIR, `browser-support-${name.replaceAll(/\W+/gu, "-")}.ts`), `${body}\n`] as const),
  ...ENTRY_GRAPH.map((file) => [file, ENTRY_USE] as const),
  [join(ROOT, "packages/client/src/main.tsx"), ENTRY_USE],
]);

// The client's own compiler options over the probe files, so lib.dom resolves to the real DOM types.
function programOf(files: ReadonlyMap<string, string>): ts.Program {
  const parsed = ts.getParsedCommandLineOfConfigFile(
    join(ROOT, "packages/client/tsconfig.json"),
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (diagnostic): never => {
        throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));
      },
    },
  );
  const options = { ...(parsed?.options ?? {}), noEmit: true };
  const host = ts.createCompilerHost(options, true);
  const read = host.getSourceFile.bind(host);
  host.getSourceFile = (name, version, onError, create): ts.SourceFile | undefined => {
    const text = files.get(name);
    return text === undefined ? read(name, version, onError, create) : ts.createSourceFile(name, text, version, true, ts.ScriptKind.TS);
  };
  const exists = host.fileExists.bind(host);
  host.fileExists = (name): boolean => files.has(name) || exists(name);
  return ts.createProgram([...files.keys()], options, host);
}

let program: ts.Program;
beforeAll(async () => {
  program = programOf(sources);
  await eslint.calculateConfigForFile(join(ROOT, PROBE_DIR, "x.ts"));
}, 300_000);

async function findings(name: string, root = PROBE_DIR): Promise<readonly Linter.LintMessage[]> {
  const fileName = join(ROOT, PROBE_DIR, `browser-support-${name.replaceAll(/\W+/gu, "-")}.ts`);
  const config = await resolvedConfig(eslint, join(ROOT, root, "x.ts"));
  const found = new Linter({ cwd: ROOT }).verify(
    sources.get(fileName) ?? "",
    {
      files: ["**/*.ts"],
      plugins: config.plugins,
      languageOptions: { parser: tseslint.parser, parserOptions: { project: false, projectService: false, programs: [program] } },
      rules: { [RULE]: config.rules[RULE] ?? "off" },
    },
    { filename: fileName },
  );
  expect(found).not.toContainEqual(expect.objectContaining({ fatal: true }));
  return found.filter(({ ruleId }) => ruleId === RULE);
}

test.for(REFUSED)("refuses %s", async ([name]) => {
  expect(await findings(name)).toHaveLength(1);
});

test.for(ADMITTED)("admits %s", async ([name]) => {
  expect(await findings(name)).toEqual([]);
});

test("the population is the client bundle; a tooling file is not judged", async () => {
  const config = await resolvedConfig(eslint, join(ROOT, "tooling/src/eslint/index.ts"));
  expect(config.rules[RULE] ?? "off").toBe("off");
});

test("the entry graph is the entry and its static imports, not the app it loads afterwards", () => {
  const graph = ENTRY_GRAPH.map((file) => file.slice(ROOT.length + 1)).toSorted();
  expect(graph).toContain("packages/client/src/entry.ts");
  expect(graph).toContain("packages/client/src/lib/platform-polyfills.ts");
  expect(graph).toContain("packages/client/src/lib/platform-shims.ts");
  expect(graph).toContain("packages/client/browser-targets.ts");
  expect(graph).not.toContain("packages/client/src/main.tsx");
});

// Judged at the real path so the config's file blocks apply; the text is a probe that uses the polyfilled builtins.
async function useFindings(file: string): Promise<readonly Linter.LintMessage[]> {
  const config = await resolvedConfig(eslint, file);
  const found = new Linter({ cwd: ROOT }).verify(
    sources.get(file) ?? "",
    {
      files: ["**/*.ts", "**/*.tsx"],
      plugins: config.plugins,
      languageOptions: { parser: tseslint.parser, parserOptions: { project: false, projectService: false, programs: [program] } },
      rules: { [RULE]: config.rules[RULE] ?? "off", [ENTRY_RULE]: config.rules[ENTRY_RULE] ?? "off" },
    },
    { filename: file },
  );
  expect(found).not.toContainEqual(expect.objectContaining({ fatal: true }));
  return found.filter(({ ruleId }) => ruleId === RULE || ruleId === ENTRY_RULE);
}

test.for(ENTRY_GRAPH.map((file) => [file.slice(ROOT.length + 1), file] as const))(
  "refuses a polyfilled builtin in %s, which runs before the install",
  async ([, file]) => {
    const found = await useFindings(file);
    expect(found.map(({ ruleId }) => ruleId)).toEqual([ENTRY_RULE, ENTRY_RULE]);
  },
);

test("admits the same builtins in the app graph, which loads after the install", async () => {
  expect(await useFindings(join(ROOT, "packages/client/src/main.tsx"))).toEqual([]);
});
