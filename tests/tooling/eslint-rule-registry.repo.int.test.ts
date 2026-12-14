// The orb plugin's registry as the composed config loads it: every rule id it registers is named by a suite under
// tests/tooling, so a rule that stops refusing goes red somewhere, and the context-file rule mounts on every authored
// `context.ts`. A numbered row family (`<family>-<n>`) is named by its family.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/tooling";
import { ESLint } from "eslint";
import { beforeAll } from "vitest";
import { levelOf, resolvedConfig } from "./_eslint-config.ts";

const ROOT = join(import.meta.dirname, "../..");
const SUITES = join(ROOT, "tests/tooling");
const CONTEXT_RULE = "orb/no-context-returntype";
const NUMBERED_ROW = /^(?<family>.+-)\d+$/u;
const eslint = new ESLint({ flags: ["unstable_native_nodejs_ts_config"], cwd: ROOT });

let registered: readonly string[] = [];

beforeAll(async () => {
  const { plugins } = await resolvedConfig(eslint, join(ROOT, "packages/client/src/main.tsx"));
  registered = Object.keys(plugins["orb"]?.rules ?? {});
}, 120_000);

function suiteTexts(): readonly string[] {
  return readdirSync(SUITES, { recursive: true, encoding: "utf8" })
    .filter((path) => /\.tsx?$/u.test(path))
    .map((path) => readFileSync(join(SUITES, path), "utf8"));
}

test("every registered orb rule id is named by a tooling suite", () => {
  const texts = suiteTexts();
  const unnamed = nonEmpty(registered).filter((id) => {
    const name = NUMBERED_ROW.exec(id)?.groups?.["family"] ?? id;
    const spellings = [`orb/${name}`, `"${name}"`];
    return !texts.some((text) => spellings.some((spelling) => text.includes(spelling)));
  });
  expect(unnamed).toEqual([]);
});

test("the context-file rule mounts on every authored context.ts and nothing beside it", async () => {
  const contexts = execFileSync("git", ["ls-files", "--", "packages/*/src/**/context.ts"], { cwd: ROOT, encoding: "utf8" }).split("\n").filter(Boolean);
  expect(contexts.length).toBeGreaterThan(0);
  for (const path of contexts) {
    expect(levelOf((await resolvedConfig(eslint, join(ROOT, path))).rules[CONTEXT_RULE]), path).toBe(2);
  }
  const sibling = contexts[0]?.replace(/context\.ts$/u, "probe.ts") ?? "";
  expect(levelOf((await resolvedConfig(eslint, join(ROOT, sibling))).rules[CONTEXT_RULE])).toBeUndefined();
});
