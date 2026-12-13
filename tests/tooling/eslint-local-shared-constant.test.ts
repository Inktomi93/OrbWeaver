// orb/no-local-shared-constant through the repository's resolved config and the real shared doors: a top-level local
// constant whose literal value and name copy a constant `@orb/kit` or `@orb/testkit` exports is refused where the file may
// import that package; another value, another name, a one-word suffix, an export, the home itself and a file the
// package is not open to pass.
import { join } from "node:path";
import { MS_PER_SECOND } from "@orb/kit/time";
import { LAYOUT_SUBPIXEL_PX } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/tooling";
import { ESLint, Linter } from "eslint";
import tseslint from "typescript-eslint";
import { beforeAll } from "vitest";
import { sharedConstants } from "../../tooling/src/eslint/shared-constants.ts";
import { resolvedConfig } from "./_eslint-config.ts";

const ROOT = join(import.meta.dirname, "../..");
const RULE = "orb/no-local-shared-constant";
const SERVER_PROBE = "packages/server/src/domain/probe/shared-constant-probe.ts";
const TEST_PROBE = "tests/server/domain/probe/shared-constant-probe.test.ts";
const eslint = new ESLint({ flags: ["unstable_native_nodejs_ts_config"], cwd: ROOT });

beforeAll(async () => {
  await eslint.calculateConfigForFile(join(ROOT, SERVER_PROBE));
}, 120_000);

async function findings(path: string, source: string): Promise<readonly string[]> {
  const fileName = join(ROOT, path);
  const config = await resolvedConfig(eslint, fileName);
  const found = new Linter({ cwd: ROOT }).verify(
    source,
    {
      files: ["**/*.ts"],
      plugins: config.plugins,
      languageOptions: { parser: tseslint.parser },
      rules: { [RULE]: config.rules[RULE] ?? "off" },
    },
    { filename: fileName },
  );
  expect(found, source).not.toContainEqual(expect.objectContaining({ fatal: true }));
  return found.filter(({ ruleId }) => ruleId === RULE).map(({ message }) => message);
}

const refusal = (local: string, shared: string, door: string): string => `${local} copies ${shared} from ${door}: import it, so the two cannot drift apart.`;

// A node-world door's value, read from its export so this suite loads no server graph.
function sharedLiteral(name: string, door: string): string {
  const key = [...sharedConstants(ROOT)].find(([, owners]) => owners.some((owner) => owner.name === name && owner.specifier === door))?.[0];
  if (key === undefined) {
    throw new Error(`${door} exports no literal ${name}`);
  }
  return key.startsWith("n:") ? key.slice(2) : JSON.stringify(key.slice(2));
}

// The deadline spelled with a digit separator, as a test writes a long number.
const separated = sharedLiteral("WORKLOAD_DEADLINE_MS", "@orb/testkit/node/composed").replace(/(\d)(\d{3})$/u, "$1_$2");
const SDK_ROOM_MODEL = sharedLiteral("SDK_ROOM_MODEL", "@orb/testkit/node/composed");

test.for([
  [
    "a kit constant copied under its own name in a package",
    SERVER_PROBE,
    `const MS_PER_SECOND = ${String(MS_PER_SECOND)};`,
    refusal("MS_PER_SECOND", "MS_PER_SECOND", "@orb/kit/time"),
  ],
  [
    "a kit constant copied in a test",
    TEST_PROBE,
    `const MS_PER_SECOND = ${String(MS_PER_SECOND)};`,
    refusal("MS_PER_SECOND", "MS_PER_SECOND", "@orb/kit/time"),
  ],
  [
    "a testkit constant copied under its last two words, offered at the door a Node file may read",
    TEST_PROBE,
    `const SUBPIXEL_PX = ${String(LAYOUT_SUBPIXEL_PX)};`,
    refusal("SUBPIXEL_PX", "LAYOUT_SUBPIXEL_PX", "@orb/testkit/iso"),
  ],
  [
    "a testkit constant re-exported through two files",
    TEST_PROBE,
    `const WORKLOAD_DEADLINE_MS = ${separated};`,
    refusal("WORKLOAD_DEADLINE_MS", "WORKLOAD_DEADLINE_MS", "@orb/testkit/node/composed"),
  ],
] as const)("refuses %s", async ([, path, source, message]) => {
  expect(await findings(path, source)).toEqual([message]);
});

test.for([
  ["the shared name under another value", TEST_PROBE, `const MS_PER_SECOND = ${String(MS_PER_SECOND + 1)};`],
  ["the shared value under another name", TEST_PROBE, `const RETRY_PAUSE_MS = ${String(MS_PER_SECOND)};`],
  ["a one-word suffix of the shared name", TEST_PROBE, `const MODEL = ${SDK_ROOM_MODEL};`],
  ["an exported constant", TEST_PROBE, `export const MS_PER_SECOND = ${String(MS_PER_SECOND)};`],
  ["the shared constant's own package", "packages/kit/src/probe/shared-constant-probe.ts", `const MS_PER_SECOND = ${String(MS_PER_SECOND)};`],
  ["a testkit constant in a package, which cannot import the testkit", SERVER_PROBE, `const SUBPIXEL_PX = ${String(LAYOUT_SUBPIXEL_PX)};`],
] as const)("passes %s", async ([, path, source]) => {
  expect(await findings(path, source)).toEqual([]);
});
