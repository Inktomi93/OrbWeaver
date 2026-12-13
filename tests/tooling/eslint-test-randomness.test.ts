// A test names its values from a seeded or run-scoped source (Spine-Testing §3); `node:crypto` randomness differs on
// every run. The `no-restricted-syntax` entry in `eslint.config.ts` refuses it in every test class, and admits it only
// in the files that mint a credential or the run's own identity. A namespace, default or dynamic import of the module
// hides its members from that entry, so every test file, a secret home included, imports them by name. Each probe
// resolves the real config for its path.
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { ESLint, Linter } from "eslint";
import tseslint from "typescript-eslint";
import { beforeAll } from "vitest";
import { resolvedConfig } from "./_eslint-config.ts";

const ROOT = join(import.meta.dirname, "../..");
const RULE = "no-restricted-syntax";
const eslint = new ESLint({ flags: ["unstable_native_nodejs_ts_config"], cwd: ROOT });

// One probe per test class block; the path picks the block.
const TEST_BLOCKS = [
  "tests/e2e/probe.local.spec.ts",
  "tests/e2e/support/probe.ts",
  "tests/server/probe.int.test.ts",
  "tests/support/node/probe.ts",
  "tests/client/probe.ct.tsx",
  "tests/tooling/floor/probe.test.ts",
] as const;
const SECRET_HOMES = ["tests/e2e/support/modes.ts", "tests/e2e/support/oidc-issuer.ts"] as const;

const CRYPTO_RANDOMNESS = [
  'import { randomUUID } from "node:crypto";',
  'import { randomBytes as bytes } from "node:crypto";',
  'import { getRandomValues } from "crypto";',
  'import { randomInt } from "node:crypto";',
  "globalThis.crypto.randomUUID();",
  "crypto.getRandomValues(buffer);",
  "webcrypto.getRandomValues(buffer);",
] as const;
// A module object the member check cannot name: the randomness behind it is refused by the import's shape.
const HIDDEN_CRYPTO = [
  'import * as nodeCrypto from "node:crypto";\nnodeCrypto.randomUUID();',
  'import nodeCrypto from "crypto";\nnodeCrypto.randomUUID();',
  'const { randomUUID } = await import("node:crypto");',
] as const;
const DETERMINISTIC = [
  'import { createHash } from "node:crypto";',
  "ids.uuid();",
  "root.randomInt(6);",
  "const deps = { randomInt: (max: number): number => max - 1 };",
] as const;

// The first config calculation loads the whole repo config; it must not bill to a test's timeout.
beforeAll(async () => {
  await eslint.calculateConfigForFile(join(ROOT, TEST_BLOCKS[0]));
}, 120_000);

async function findings(path: string, source: string): Promise<readonly Linter.LintMessage[]> {
  const filename = join(ROOT, path);
  const config = await resolvedConfig(eslint, filename);
  const found = new Linter({ cwd: ROOT }).verify(
    source,
    {
      files: ["**/*.{ts,tsx}"],
      languageOptions: { parser: tseslint.parser, parserOptions: { project: false, projectService: false, ecmaFeatures: { jsx: true } } },
      rules: { [RULE]: config.rules[RULE] ?? "off" },
    },
    { filename },
  );
  expect(found, source).not.toContainEqual(expect.objectContaining({ fatal: true }));
  return found.filter(({ ruleId }) => ruleId === RULE);
}

test.for(TEST_BLOCKS)("%s refuses crypto randomness and passes seeded values", async (path) => {
  for (const source of CRYPTO_RANDOMNESS) {
    const found = await findings(path, source);
    expect(found, source).toHaveLength(1);
    expect(found[0]?.message, source).toContain("TEST_SECRET_HOMES");
  }
  for (const source of HIDDEN_CRYPTO) {
    const found = await findings(path, source);
    expect(found, source).toHaveLength(1);
    expect(found[0]?.message, source).toContain("by name");
  }
  for (const source of DETERMINISTIC) {
    expect(await findings(path, source), source).toEqual([]);
  }
});

test.for(SECRET_HOMES)("%s mints a credential from crypto randomness and keeps the clock refusal", async (path) => {
  for (const source of CRYPTO_RANDOMNESS) {
    expect(await findings(path, source), source).toEqual([]);
  }
  for (const source of HIDDEN_CRYPTO) {
    expect(await findings(path, source), source).toHaveLength(1);
  }
  const clock = await findings(path, "Date.now();");
  expect(clock).toHaveLength(1);
  expect(clock[0]?.message).toContain("Spine-Testing §3");
});
