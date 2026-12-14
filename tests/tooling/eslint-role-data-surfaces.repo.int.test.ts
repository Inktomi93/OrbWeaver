// Each `orb/role-data-export-surface-*` row holds one role codec owner to its canonical API. The rows are found from the
// composed config, by the server file each one mounts on, so a row whose owner moved mounts on nothing and fails here.
// Per row: the owner as it stands passes, and the same owner with one more export or an alias door is refused.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { ESLint, Linter } from "eslint";
import tseslint from "typescript-eslint";
import { beforeAll } from "vitest";
import { levelOf, resolvedConfig } from "./_eslint-config.ts";

const ROOT = join(import.meta.dirname, "../..");
const FAMILY = "orb/role-data-export-surface-";
const ROW = new RegExp(`^${RegExp.escape(FAMILY)}\\d+$`, "u");
const eslint = new ESLint({ flags: ["unstable_native_nodejs_ts_config"], cwd: ROOT });

const owners = new Map<string, string[]>();
let registered: readonly string[] = [];

beforeAll(async () => {
  const sources = execFileSync("git", ["ls-files", "--", "packages/server/src/*.ts"], { cwd: ROOT, encoding: "utf8" }).split("\n").filter(Boolean);
  for (const path of sources) {
    const { rules, plugins } = await resolvedConfig(eslint, join(ROOT, path));
    registered = Object.keys(plugins["orb"]?.rules ?? {})
      .map((id) => `orb/${id}`)
      .filter((id) => ROW.test(id));
    for (const [rule] of Object.entries(rules).filter(([id, entry]) => ROW.test(id) && levelOf(entry) === 2)) {
      owners.set(rule, [...(owners.get(rule) ?? []), path]);
    }
  }
}, 300_000);

async function findings(rule: string, path: string, source: string): Promise<readonly Linter.LintMessage[]> {
  const filename = join(ROOT, path);
  const config = await resolvedConfig(eslint, filename);
  const found = new Linter({ cwd: ROOT }).verify(
    source,
    {
      files: ["**/*.ts"],
      plugins: config.plugins,
      languageOptions: { parser: tseslint.parser, parserOptions: { project: false, projectService: false } },
      rules: { [rule]: config.rules[rule] ?? "off" },
    },
    { filename },
  );
  expect(found).not.toContainEqual(expect.objectContaining({ fatal: true }));
  return found.filter(({ ruleId }) => ruleId === rule);
}

test("every registered role-data row mounts on exactly one tracked owner", () => {
  expect(registered.length).toBeGreaterThan(0);
  for (const rule of registered) {
    expect(owners.get(rule), rule).toHaveLength(1);
  }
});

test("each owner passes as it stands and is refused a new export and an alias door", { timeout: 120_000 }, async () => {
  for (const [rule, [path]] of owners) {
    const source = readFileSync(join(ROOT, path as string), "utf8");
    expect(await findings(rule, path as string, source), `${rule} on ${path}`).toEqual([]);
    expect(await findings(rule, path as string, `${source}\nexport const plantedRoleAccess = 0;\n`), rule).toHaveLength(1);
    expect(await findings(rule, path as string, `${source}\nconst planted = 0;\nexport { planted as plantedRoleAlias };\n`), rule).toHaveLength(1);
  }
});
