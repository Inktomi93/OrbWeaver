// `orb/no-optional-alternatives` through the composed config: a reader that picks one of two optional fields is refused
// when the receiver's own construction proves the fields are alternatives, and passes when some construction supplies
// both, or when the input arrives from outside the file.
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { ESLint, Linter } from "eslint";
import tseslint from "typescript-eslint";
import { beforeAll } from "vitest";
import { resolvedConfig } from "./_eslint-config.ts";
import { programForSource } from "./_typescript-program.ts";

const ROOT = join(import.meta.dirname, "../..");
const RULE = "orb/no-optional-alternatives";
const FILE = join(ROOT, "packages/kit/src/optional-alternatives-probe.ts");
const eslint = new ESLint({ flags: ["unstable_native_nodejs_ts_config"], cwd: ROOT });

beforeAll(async () => {
  await eslint.calculateConfigForFile(FILE);
}, 120_000);

const PREAMBLE = "type Source = { readonly url?: string; readonly path?: string };\ndeclare const remote: boolean;\n";

async function findings(body: string): Promise<readonly Linter.LintMessage[]> {
  const source = `${PREAMBLE}${body}`;
  const config = await resolvedConfig(eslint, FILE);
  const found = new Linter({ cwd: ROOT }).verify(
    source,
    {
      files: ["**/*.ts"],
      plugins: config.plugins,
      languageOptions: {
        parser: tseslint.parser,
        parserOptions: { project: false, projectService: false, programs: [programForSource(ROOT, "packages/kit/tsconfig.json", FILE, source)] },
      },
      rules: { [RULE]: config.rules[RULE] ?? "off" },
    },
    { filename: FILE },
  );
  expect(found, source).not.toContainEqual(expect.objectContaining({ fatal: true }));
  return found.filter(({ ruleId }) => ruleId === RULE);
}

const BUILT = 'const source: Source = remote ? { url: "a" } : { path: "b" };\n';

test.for([
  { name: "a fallback between the two arms' fields", body: `${BUILT}export const where = source.url ?? source.path;\n`, count: 1 },
  { name: "an || fallback", body: `${BUILT}export const where = source.url || source.path;\n`, count: 1 },
  {
    name: "an if chain that tests each field",
    body: `${BUILT}export function where(): string {\n  if (source.url !== undefined) {\n    return source.url;\n  } else if (source.path !== undefined) {\n    return source.path;\n  }\n  return "";\n}\n`,
    count: 1,
  },
  {
    name: "a destructured pair read in a private function whose callers pass one field each",
    body: 'function where({ url, path }: Source): string | undefined {\n  return url ?? path;\n}\nexport const a = where({ url: "a" });\nexport const b = where({ path: "b" });\n',
    count: 1,
  },
  {
    name: "a construction that supplies both fields",
    body: 'const source: Source = remote ? { url: "a", path: "b" } : { path: "b" };\nexport const where = source.url ?? source.path;\n',
    count: 0,
  },
  {
    name: "an exported reader whose input arrives from outside",
    body: "export const where = (source: Source): string | undefined => source.url ?? source.path;\n",
    count: 0,
  },
  {
    name: "a fallback to a field of another receiver",
    body: `${BUILT}declare const other: Source;\nexport const where = source.url ?? other.path;\n`,
    count: 0,
  },
])("$name", async ({ body, count }) => {
  expect(await findings(body)).toHaveLength(count);
});
