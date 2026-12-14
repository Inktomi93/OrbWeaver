// The registered rules that no family suite names: each refuses its shape where the composed config mounts it and
// passes the allowed shape beside it. The level comes from the real flat config, so a rule that loses its mount or its
// check fails here. The typed rules lint inside a program built from their package's checked-in compiler options.
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { ESLint, Linter } from "eslint";
import tseslint from "typescript-eslint";
import { beforeAll } from "vitest";
import { resolvedConfig } from "./_eslint-config.ts";
import { scopePath } from "./_source-homes.ts";
import { programForSource } from "./_typescript-program.ts";

const ROOT = join(import.meta.dirname, "../..");
const eslint = new ESLint({ flags: ["unstable_native_nodejs_ts_config"], cwd: ROOT });

beforeAll(async () => {
  await eslint.calculateConfigForFile(join(ROOT, "packages/client/src/main.tsx"));
}, 120_000);

// The rules that read the checker, by the compiler options their population compiles under.
const TYPED: Readonly<Record<string, string>> = {
  "orb/baseui-portal-container-seam": "packages/ui/tsconfig.json",
  "orb/test-factory-contract": "tsconfig.world-node.json",
};

async function findings(rule: string, path: string, source: string): Promise<readonly Linter.LintMessage[]> {
  const filename = join(ROOT, scopePath(path));
  const config = await resolvedConfig(eslint, filename);
  const tsconfig = TYPED[rule];
  const programs = tsconfig === undefined ? null : [programForSource(ROOT, tsconfig, filename, source)];
  const found = new Linter({ cwd: ROOT }).verify(
    source,
    {
      files: ["**/*.{ts,tsx}"],
      plugins: config.plugins,
      languageOptions: { parser: tseslint.parser, parserOptions: { project: false, projectService: false, programs, ecmaFeatures: { jsx: true } } },
      rules: { [rule]: config.rules[rule] ?? "off" },
    },
    { filename },
  );
  expect(found, source).not.toContainEqual(expect.objectContaining({ fatal: true }));
  return found.filter(({ ruleId }) => ruleId === rule);
}

const CLIENT_LIB = "packages/client/src/lib/probe.ts";
const CLIENT_COMPONENT = "packages/client/src/components/probe.tsx";
const UI_COMPONENT = "packages/ui/src/primitives/probe/probe.tsx";
const UI_CT = "tests/ui/probe.ct.tsx";
const FACTORY = "tests/support/node/factories/probe.ts";
const PORTAL_IMPORT = 'import { Popover } from "@base-ui/react/popover";\n';

const CASES: readonly (readonly [name: string, rule: string, path: string, source: string, count: number])[] = [
  // browser-no-node-globals
  ["process in client source", "orb/browser-no-node-globals", CLIENT_LIB, "export const mode = process.env;\n", 1],
  ["a Node global off globalThis", "orb/browser-no-node-globals", CLIENT_LIB, "export const mode = globalThis.process;\n", 1],
  ["a Node global in a browser mount", "orb/browser-no-node-globals", "tests/client/probe.tsx", 'export const b = Buffer.from("x");\n', 1],
  ["a browser global in client source", "orb/browser-no-node-globals", CLIENT_LIB, "export const here = window.location.href;\n", 0],
  // baseui-portal-container-seam
  [
    "a sealed portal whose owner takes no container",
    "orb/baseui-portal-container-seam",
    UI_COMPONENT,
    `${PORTAL_IMPORT}export function P() {\n  return <Popover.Portal />;\n}\n`,
    1,
  ],
  [
    "a sealed portal pinned to the document body",
    "orb/baseui-portal-container-seam",
    UI_COMPONENT,
    `${PORTAL_IMPORT}export function P({ container }: { readonly container?: HTMLElement }) {\n  void container;\n  return <Popover.Portal container={document.body} />;\n}\n`,
    1,
  ],
  [
    "a sealed portal placed by its caller",
    "orb/baseui-portal-container-seam",
    UI_COMPONENT,
    `${PORTAL_IMPORT}export function P({ container }: { readonly container?: HTMLElement }) {\n  return <Popover.Portal container={container} />;\n}\n`,
    0,
  ],
  // test-factory-contract
  ["a pure builder that takes a db", "orb/test-factory-contract", FACTORY, "export function makeProbe(db: unknown): unknown {\n  return db;\n}\n", 1],
  ["a seed builder that takes a db", "orb/test-factory-contract", FACTORY, "export function seedProbe(db: unknown): unknown {\n  return db;\n}\n", 0],
  ["a db-free pure builder", "orb/test-factory-contract", FACTORY, "export function makeProbe(name: string): string {\n  return name;\n}\n", 0],
  // ui-ct-no-color-literal
  ["a hex colour asserted in a ui CT", "orb/ui-ct-no-color-literal", UI_CT, 'declare const x: string;\nexpect(x).toBe("#ffffff");\n', 1],
  ["an oklch colour asserted in a ui CT", "orb/ui-ct-no-color-literal", UI_CT, 'declare const x: string;\nexpect(x).toBe("oklch(0.5 0.1 20)");\n', 1],
  ["a colour named in a case title", "orb/ui-ct-no-color-literal", UI_CT, 'test("paints #ffffff on the swatch", () => {});\n', 0],
  [
    "a colour read through the tokens",
    "orb/ui-ct-no-color-literal",
    UI_CT,
    "declare const x: string;\ndeclare const TOKENS: Record<string, string>;\nexpect(x).toBe(TOKENS['ink']);\n",
    0,
  ],
  // testid-typed-only
  ["a freeform test id", "orb/testid-typed-only", CLIENT_COMPONENT, 'export const P = () => <div data-testid="probe" />;\n', 1],
  ["a freeform test id in braces", "orb/testid-typed-only", CLIENT_COMPONENT, 'export const P = () => <div data-testid={"probe"} />;\n', 1],
  [
    "a registry test id",
    "orb/testid-typed-only",
    CLIENT_COMPONENT,
    'declare const testId: (k: string) => string;\nexport const P = () => <div data-testid={testId("probe")} />;\n',
    0,
  ],
  // zustand-selector-derived
  [
    "a store selector that returns a fresh object",
    "orb/zustand-selector-derived",
    CLIENT_COMPONENT,
    "declare const useProbeStore: <T>(s: (state: { a: number }) => T) => T;\nexport const useA = () => useProbeStore((s) => ({ a: s.a }));\n",
    1,
  ],
  [
    "a store selector that returns a fresh array in a block",
    "orb/zustand-selector-derived",
    CLIENT_COMPONENT,
    "declare const useProbeStore: <T>(s: (state: { a: number }) => T) => T;\nexport const useA = () => useProbeStore((s) => {\n  return [s.a];\n});\n",
    1,
  ],
  [
    "a store selector that returns a field",
    "orb/zustand-selector-derived",
    CLIENT_COMPONENT,
    "declare const useProbeStore: <T>(s: (state: { a: number }) => T) => T;\nexport const useA = () => useProbeStore((s) => s.a);\n",
    0,
  ],
  // no-tailwind-dark-variant
  [
    "a dark variant in client source",
    "orb/no-tailwind-dark-variant",
    CLIENT_COMPONENT,
    'export const P = () => <div className="bg-surface dark:bg-ink" />;\n',
    1,
  ],
  ["a dark variant built with +", "orb/no-tailwind-dark-variant", UI_COMPONENT, 'export const c = "bg-surface " + "dark:bg-ink";\n', 1],
  ["a polarity token", "orb/no-tailwind-dark-variant", CLIENT_COMPONENT, 'export const P = () => <div className="bg-surface" />;\n', 0],
  // no-mutating-register-api
  ["a register function", "orb/no-mutating-register-api", CLIENT_LIB, "export function register(): void {}\n", 1],
  ["a register arrow binding", "orb/no-mutating-register-api", CLIENT_LIB, "export const register = (): void => {};\n", 1],
  ["a register method", "orb/no-mutating-register-api", CLIENT_LIB, "export const api = {\n  register(): void {},\n};\n", 1],
  ["exported definition values", "orb/no-mutating-register-api", CLIENT_LIB, "export const definitions = [{ id: 'probe' }];\n", 0],
];

test.for(CASES)("%s: %s", { timeout: 60_000 }, async ([, rule, path, source, count]) => {
  expect(await findings(rule, path, source)).toHaveLength(count);
});
