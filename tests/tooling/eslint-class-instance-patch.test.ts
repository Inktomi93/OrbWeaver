// The `patches/@typescript-eslint__eslint-plugin@8.75.0.patch` contract. no-unsafe-class-instance-assignment judges an
// operand of `??`, `||`, `&&` or `?:` against what the whole expression is assigned to, not the contextual type
// TypeScript gives the right operand of `??` (the left operand's type), so a fallback that is never stored in the class
// is accepted and a fallback that is stored in it is still refused.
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
].join("\n");

function findings(root: string, source: string): readonly string[] {
  const text = `${PRELUDE}\n${source}\nexport {};`;
  mkdirSync(dirname(join(root, FILE)), { recursive: true });
  writeFileSync(join(root, FILE), text);
  const options: ts.CompilerOptions = { strict: true, target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, noEmit: true, types: [] };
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
] as const)("the patched rule judges %s", ([, source, refused], { scratch }) => {
  expect(findings(scratch, source)).toEqual(refused ? [RULE] : []);
});
