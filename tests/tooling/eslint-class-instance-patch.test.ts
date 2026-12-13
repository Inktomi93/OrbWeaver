// The `patches/@typescript-eslint__eslint-plugin@8.75.0.patch` contract. no-unsafe-class-instance-assignment judges an
// operand of `??`, `||`, `&&` or `?:` against what the whole expression is assigned to, not the contextual type
// TypeScript gives the right operand of `??` (the left operand's type), so a fallback that is never stored in the class
// is accepted and a fallback that is stored in it is still refused. A library value handed to a library class, as
// `process` to `events.once`, is not judged: the library's declarations type a runtime-built instance through an interface
// the class implements, so nothing in them can show the instance. The value's own declaration decides, not its type's, so
// a value this tree spells is still judged when it is typed by the library's interface.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { Linter } from "eslint";
import ts from "typescript";
import tseslint from "typescript-eslint";

const RULE = "@typescript-eslint/no-unsafe-class-instance-assignment";
const FILE = "packages/server/src/probe/refusal.ts";

const PRELUDE = [
  // Structurally an Error, as the kit's DomainConflictError is, so only the rule tells the two apart.
  "class ConflictError extends Error {}",
  "declare const seen: { refusal?: ConflictError };",
  "declare const ended: boolean;",
  "declare const failed: Error;",
  'import { type Emitter, type EmitterShape, once, proc } from "probe-events";',
].join("\n");

// A library that types its runtime-built emitter through an interface its emitter class implements, as @types/node
// types `process`.
const LIBRARY = [
  "export interface EmitterShape { on(event: string, listener: () => void): this }",
  "export declare class Emitter implements EmitterShape { on(event: string, listener: () => void): this }",
  "export interface Proc extends EmitterShape { readonly pid: number; readonly self: Proc }",
  "export declare const proc: Proc;",
  "export declare function once(emitter: Emitter, event: string): Promise<void>;",
].join("\n");

function findings(root: string, source: string): readonly string[] {
  const text = `${PRELUDE}\n${source}\nexport {};`;
  mkdirSync(dirname(join(root, FILE)), { recursive: true });
  writeFileSync(join(root, FILE), text);
  const library = join(root, "node_modules/probe-events");
  mkdirSync(library, { recursive: true });
  writeFileSync(join(library, "package.json"), JSON.stringify({ name: "probe-events", types: "index.d.ts" }));
  writeFileSync(join(library, "index.d.ts"), LIBRARY);
  const options: ts.CompilerOptions = {
    strict: true,
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    noEmit: true,
    types: [],
  };
  const program = ts.createProgram({ rootNames: [join(root, FILE)], options });
  const messages = new Linter({ cwd: root }).verify(
    text,
    {
      files: ["**/*.ts"],
      plugins: { "@typescript-eslint": tseslint.plugin },
      languageOptions: { parser: tseslint.parser, parserOptions: { programs: [program], project: false, projectService: false } },
      rules: { [RULE]: "error" },
    },
    { filename: join(root, FILE) },
  );
  return messages.map((message) => message.ruleId ?? `FATAL ${message.message}`);
}

test.for([
  ["a thrown fallback beside a refusal", "export function f(): never {\n  throw ended ? failed : (seen.refusal ?? failed);\n}", false],
  ["a fallback the result is not stored as", "export const a: Error = seen.refusal ?? failed;", false],
  ["a fallback stored as the class", "export const a: ConflictError = seen.refusal ?? failed;", true],
  ["a branch stored as the class", "export const a: ConflictError = ended ? new ConflictError() : failed;", true],
  ["a library value handed to a library class", "export const a = once(proc, 'exit');", false],
  ["a literal this tree spells handed to a library class", "export const a = once({ on() { return this; } }, 'exit');", true],
  [
    "a literal this tree spells, typed as the library's interface, handed to a library class",
    "const shape: EmitterShape = { on() { return this; } };\nexport const a = once(shape, 'exit');",
    true,
  ],
  [
    "a literal this tree spells, typed as the library's interface, stored as a library class",
    "const shape: EmitterShape = { on() { return this; } };\nexport const a: Emitter = shape;",
    true,
  ],
  [
    "a factory this tree spells, typed as the library's interface, handed to a library class",
    "function make(): EmitterShape {\n  return { on() { return this; } };\n}\nexport const a = once(make(), 'exit');",
    true,
  ],
  ["a library value's member handed to a library class", "export const a = once(proc.self, 'exit');", false],
] as const)("the patched rule judges %s", ([, source, refused], { scratch }) => {
  expect(findings(scratch, source)).toEqual(refused ? [RULE] : []);
});
