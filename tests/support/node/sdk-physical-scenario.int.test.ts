// @subject tests/support/node/sdk-physical-scenario.ts
// The scenario joins a live child its own test left running and refuses with the leak error, so a suite that forgets to close its Query fails.
import { once } from "node:events";
import process from "node:process";
import { testProcessEnv } from "@orb/tooling/floor/process/process-env";
import { expect, test } from "./fixtures.ts";
import { physicalSdkScenario } from "./sdk-physical-scenario.ts";

test("a failed SDK fixture scope closes its owned live child but retains the leak refusal", async () => {
  await using edge = physicalSdkScenario({ hang: true });
  const child = edge.spawn({ command: process.execPath, args: [], cwd: edge.directory, env: testProcessEnv(), signal: new AbortController().signal });
  let closeObserved = false;
  const closed = once(child, "close").then(() => {
    closeObserved = true;
  });
  try {
    const initialized = once(child.stdout, "data");
    child.stdin.write(`${JSON.stringify({ type: "control_request", ["request_id"]: "fixture-control", request: { subtype: "initialize" } })}\n`);
    await initialized;
    await expect(edge[Symbol.asyncDispose]()).rejects.toThrow("native Query left a controlled SDK child running");
    expect(closeObserved).toBe(true);
    expect(child.signalCode).toBe("SIGTERM");
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGTERM");
    }
    await closed;
  }
});
