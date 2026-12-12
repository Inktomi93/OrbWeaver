// A cancel a caller can drop never reaches the provider call: server, inference, contracts and kit refuse every shape
// that lets a caller omit an AbortSignal, judged by `orb/required-signal` on the resolved type, or the `Signal` type
// parameter the isomorphic packages bind it through, judged by the `no-restricted-syntax` arm that names it
// (Spine-TypeScript-and-Patterns.md §4). A required signal, in any spelling, is not a finding.
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { ESLint, Linter } from "eslint";
import tseslint from "typescript-eslint";
import { beforeAll } from "vitest";
import { resolvedConfig } from "./_eslint-config.ts";
import { programForSource } from "./_typescript-program.ts";

const ROOT = join(import.meta.dirname, "../..");
const TYPED_RULE = "orb/required-signal";
const SYNTAX_RULE = "no-restricted-syntax";
const SIGNAL_FINDING = "Require the Signal";
const PROBES = [
  { path: "packages/server/src/domain/search/verbs/probe.ts", tsconfig: "packages/server/tsconfig.json" },
  { path: "packages/inference/src/roles/probe.ts", tsconfig: "packages/inference/tsconfig.json" },
  { path: "packages/contracts/src/search/probe.ts", tsconfig: "packages/contracts/tsconfig.json" },
  { path: "packages/kit/src/rerank/probe.ts", tsconfig: "packages/kit/tsconfig.json" },
] as const;
type Probe = (typeof PROBES)[number];
// The isomorphic packages declare no platform types, so the platform's AbortSignal resolves only in the node-world
// packages; contracts and kit bind a signal through the `Signal` type parameter instead.
const PLATFORM_PROBES = PROBES.filter(({ path }) => path.startsWith("packages/server/") || path.startsWith("packages/inference/"));
const eslint = new ESLint({ flags: ["unstable_native_nodejs_ts_config"], cwd: ROOT });

// The first config calculation loads the whole repo config; it must not bill to a test's timeout.
beforeAll(async () => {
  await eslint.calculateConfigForFile(join(ROOT, PROBES[0].path));
}, 120_000);

async function findings(source: string, probe: Probe): Promise<readonly Linter.LintMessage[]> {
  const fileName = join(ROOT, probe.path);
  const config = await resolvedConfig(eslint, fileName);
  const found = new Linter({ cwd: ROOT }).verify(
    source,
    {
      files: ["**/*.ts"],
      plugins: config.plugins,
      languageOptions: {
        parser: tseslint.parser,
        parserOptions: { project: false, projectService: false, programs: [programForSource(ROOT, probe.tsconfig, fileName, source)] },
      },
      rules: { [TYPED_RULE]: config.rules[TYPED_RULE] ?? "off", [SYNTAX_RULE]: config.rules[SYNTAX_RULE] ?? "off" },
    },
    { filename: fileName },
  );
  expect(
    found.filter(({ fatal }) => fatal === true),
    source,
  ).toEqual([]);
  return found.filter(({ ruleId, message }) => ruleId === TYPED_RULE || (ruleId === SYNTAX_RULE && message.includes(SIGNAL_FINDING)));
}

test.for([
  ["an optional member", "export interface Opts {\n  readonly signal?: AbortSignal;\n}"],
  ["an optional class field", "export class Run {\n  signal?: AbortSignal;\n}"],
  ["an optional parameter", "export function run(signal?: AbortSignal): void {\n  void signal;\n}"],
  ["a member that may be undefined", "export interface Opts {\n  readonly signal: AbortSignal | undefined;\n}"],
  ["a parameter that may be null", "export function run(signal: AbortSignal | null): void {\n  void signal;\n}"],
  ["the global spelling, optional", "export interface Opts {\n  readonly signal?: globalThis.AbortSignal;\n}"],
  ["a defaulted parameter", "export function run(signal: AbortSignal = new AbortController().signal): void {\n  void signal;\n}"],
  ["a local alias", "type Cancel = AbortSignal;\nexport interface Opts {\n  readonly signal?: Cancel;\n}"],
  ["Partial over a signal bag", "export type Opts = Partial<{ readonly signal: AbortSignal }>;"],
  ["an optional inline bag", "export function run(opts?: { readonly signal: AbortSignal }): void {\n  void opts;\n}"],
  [
    "an optional intersected bag",
    "interface Base {\n  readonly k: number;\n}\nexport function run(opts?: Base & { readonly signal: AbortSignal }): void {\n  void opts;\n}",
  ],
  // A bag behind a name is judged by what it holds, wherever it is declared.
  [
    "an optional member of our own bag restated by index",
    'interface Opts {\n  readonly signal?: AbortSignal;\n}\nexport function run(signal: Opts["signal"]): void {\n  void signal;\n}',
  ],
  ["an optional named bag", "interface Opts {\n  readonly signal: AbortSignal;\n}\nexport function run(opts?: Opts): void {\n  void opts;\n}"],
  ["a named bag that may be undefined", "type Opts = { readonly signal: AbortSignal };\nexport function run(opts: Opts | undefined): void {\n  void opts;\n}"],
  [
    "a defaulted named bag",
    "interface Opts {\n  readonly signal: AbortSignal;\n}\nexport function run(opts: Opts = { signal: AbortSignal.abort() }): void {\n  void opts;\n}",
  ],
  ["an optional member whose bag holds a signal", "interface Opts {\n  readonly signal: AbortSignal;\n}\nexport interface Call {\n  readonly opts?: Opts;\n}"],
  [
    "Partial over a named bag at the parameter",
    "interface Opts {\n  readonly signal: AbortSignal;\n}\nexport function run(opts: Partial<Opts>): void {\n  void opts;\n}",
  ],
  [
    "a bag aliased twice",
    "interface Opts {\n  readonly signal: AbortSignal;\n}\ntype Again = Opts;\nexport function run(opts?: Again): void {\n  void opts;\n}",
  ],
] as const)("%s is a finding in server and inference", async ([, source]) => {
  for (const probe of PLATFORM_PROBES) {
    expect((await findings(source, probe)).length, probe.path).toBeGreaterThan(0);
  }
});

test.for([
  ["the type parameter, optional", "export interface Opts<Signal> {\n  readonly signal?: Signal;\n}"],
  ["the type parameter, maybe undefined", "export type Op<Signal> = (signal: Signal | undefined) => void;"],
  ["the type parameter, defaulted", "export function run<Signal>(fallback: Signal, signal: Signal = fallback): Signal {\n  return signal;\n}"],
  ["Partial over a type-parameter bag", "export type Opts<Signal> = Partial<{ readonly signal: Signal }>;"],
  ["an optional inline bag of the type parameter", "export function run<Signal>(opts?: { readonly cancel: Signal }): void {\n  void opts;\n}"],
] as const)("%s is a finding in every refusing package", async ([, source]) => {
  for (const probe of PROBES) {
    expect((await findings(source, probe)).length, probe.path).toBeGreaterThan(0);
  }
});

test.for([
  ["a required member", "export interface Opts {\n  readonly signal: AbortSignal;\n}"],
  ["a required parameter", "export function run(signal: AbortSignal): void {\n  void signal;\n}"],
  ["a required bag", "export function run(opts: { readonly signal: AbortSignal }): void {\n  void opts;\n}"],
  ["a required named bag", "interface Opts {\n  readonly signal: AbortSignal;\n}\nexport function run(opts: Opts): void {\n  void opts;\n}"],
  ["an optional bag with no signal", "export function run(opts?: { readonly limit: number }): void {\n  void opts;\n}"],
  ["an optional named bag with no signal", "interface Opts {\n  readonly limit: number;\n}\nexport function run(opts?: Opts): void {\n  void opts;\n}"],
  ["an optional platform request bag, whose signal its own contract leaves optional", "export function send(init?: RequestInit): void {\n  void init;\n}"],
  [
    "a library's optional signal member restated where it is made required",
    'export function required(signal: RequestInit["signal"]): AbortSignal {\n  return signal ?? AbortSignal.abort();\n}',
  ],
  ["a nullable counter that takes a signal", "export type Counter = ((text: string, signal: AbortSignal) => Promise<number>) | null;"],
  [
    "an optional value of our own type named like the platform's",
    "interface AbortSignal {\n  readonly local: true;\n}\nexport function run(signal?: AbortSignal): void {\n  void signal;\n}",
  ],
] as const)("%s is not a finding", async ([, source]) => {
  for (const probe of PLATFORM_PROBES) {
    expect(await findings(source, probe), probe.path).toEqual([]);
  }
});

test.for([
  ["the type parameter, required", "export interface Opts<Signal> {\n  readonly signal: Signal;\n}"],
  ["a required bag of the type parameter", "export function run<Signal>(opts: { readonly cancel: Signal }): void {\n  void opts;\n}"],
] as const)("%s is not a finding in any package", async ([, source]) => {
  for (const probe of PROBES) {
    expect(await findings(source, probe), probe.path).toEqual([]);
  }
});
