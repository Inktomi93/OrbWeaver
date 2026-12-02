// @subject packages/server/src/foundation/env/launch/index.ts
// The launch reader is a capture, not a read: the entry's flag guard asks what Node actually applied at startup, and a
// later `.env` load may rewrite NODE_OPTIONS without Node having read the new value. A child proves both halves: the
// value captured at load survives a write to the variable afterwards.
import { spawnSync } from "node:child_process";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test } from "@orb/testkit/node";
import { testProcessEnv } from "@orb/tooling/floor/process/process-env";

const MODULE = pathToFileURL(fileURLToPath(new URL("../../../../packages/server/src/foundation/env/launch/index.ts", import.meta.url))).href;
const LAUNCH = "--max-old-space-size=3072";
const LATER = "--enable-source-maps";

// Loads the module under the launch value, rewrites the variable to one Node never applied, then prints the reader's
// answer. The shape test keeps the old per-call function on its own code path, so the failure is the value, not a type
// error.
const PROBE = `
const { launchNodeOptions } = await import(${JSON.stringify(MODULE)});
process.env["NODE_OPTIONS"] = ${JSON.stringify(LATER)};
const captured = typeof launchNodeOptions === "function" ? launchNodeOptions() : launchNodeOptions;
process.stdout.write(JSON.stringify({ captured }));
`;

test("the launch NODE_OPTIONS is captured at module load, not re-read after a later write", () => {
  const env = testProcessEnv({ ["NODE_OPTIONS"]: LAUNCH });
  const launched = env["NODE_OPTIONS"];
  if (launched === undefined) {
    throw new Error("test: the child environment carries no NODE_OPTIONS");
  }
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", PROBE], { env, encoding: "utf8" });
  expect(child.status, child.stderr).toBe(0);
  expect(child.stdout).toBe(JSON.stringify({ captured: launched }));
  expect(launched).not.toBe(LATER);
});
