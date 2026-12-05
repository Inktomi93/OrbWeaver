// A frames scenario of the scripted agent-sdk child (`sdk-scripted-child.ts`) for suites that drive the SDK route without
// a server room: it records what the native Query spawned and joins every child it left.
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished } from "vitest";
import type { SdkScriptSpawn } from "./contract/sdk-process.ts";
import { createSdkProcessSpawner } from "./sdk-process.ts";
import type { SdkFrames } from "./sdk-scenario.ts";
import { SDK_SCENARIO_ARG } from "./sdk-scenario.ts";

interface PhysicalSdkScenario extends AsyncDisposable {
  readonly directory: string;
  readonly children: readonly ChildProcessWithoutNullStreams[];
  readonly args: readonly (readonly string[])[];
  readonly environments: readonly Readonly<Record<string, string | undefined>>[];
  readonly initialized: Promise<void>;
  readonly peak: () => number;
  readonly spawn: SdkScriptSpawn;
}

const SDK_CHILD = new URL("./sdk-scripted-child.ts", import.meta.url);

function cleanupError(error: unknown): Error {
  return error instanceof Error ? error : new Error("controlled SDK cleanup failed", { cause: error });
}

async function cancelAndJoin(children: readonly ChildProcessWithoutNullStreams[], receipts: readonly Promise<void>[]): Promise<Error[]> {
  const failures: Error[] = [];
  for (const child of children) {
    if (child.exitCode !== null || child.signalCode !== null) {
      continue;
    }
    try {
      if (!child.kill("SIGTERM")) {
        failures.push(new Error("the controlled SDK child refused its cleanup signal"));
      }
    } catch (error) {
      failures.push(cleanupError(error));
    }
  }
  for (const receipt of await Promise.allSettled(receipts)) {
    if (receipt.status === "rejected") {
      failures.push(cleanupError(receipt.reason));
    }
  }
  return failures;
}

/** Closed physical replies; native Query still owns decoding, controls and cancellation. The test that calls it owns its disposal. */
export function physicalSdkScenario(options: SdkFrames): PhysicalSdkScenario {
  const directory = mkdtempSync(join(tmpdir(), "orb-sdk-regression-"));
  const children: ChildProcessWithoutNullStreams[] = [];
  const closeReceipts: Promise<void>[] = [];
  const closedChildren = new Set<ChildProcessWithoutNullStreams>();
  const args: string[][] = [];
  const environments: Record<string, string | undefined>[] = [];
  let active = 0;
  let peak = 0;
  const initialized = Promise.withResolvers<void>();
  const spawn = createSdkProcessSpawner(SDK_CHILD, [`${SDK_SCENARIO_ARG}${JSON.stringify({ kind: "frames", ...options })}`]);
  // biome-ignore lint/nursery/useDisposables: ownership transfers to the returned scenario and the test-scope lease below, which disposes it when the test ends.
  const result = {
    directory,
    children,
    args,
    environments,
    initialized: initialized.promise,
    peak: (): number => peak,
    spawn: ((input): ChildProcessWithoutNullStreams => {
      args.push([...input.args]);
      environments.push({ ...input.env });
      const child = spawn(input);
      let output = "";
      child.stdout.on("data", (chunk: Buffer) => {
        output += chunk.toString("utf8");
        if (output.includes('"subtype":"init"')) {
          initialized.resolve();
        }
      });
      children.push(child);
      active += 1;
      peak = Math.max(peak, active);
      closeReceipts.push(
        new Promise<void>((resolve) => {
          child.once("close", () => {
            closedChildren.add(child);
            active -= 1;
            resolve();
          });
        }),
      );
      return child;
    }) satisfies SdkScriptSpawn,
    async [Symbol.asyncDispose](): Promise<void> {
      const outstanding = children.filter((child) => !closedChildren.has(child));
      const failures: Error[] = [];
      if (outstanding.length > 0) {
        failures.push(new Error("native Query left a controlled SDK child running"));
      }
      failures.push(...(await cancelAndJoin(outstanding, closeReceipts)));
      try {
        await rm(directory, { recursive: true, force: true });
      } catch (error) {
        failures.push(cleanupError(error));
      }
      if (failures.length > 0) {
        throw new AggregateError(failures, "native Query left a controlled SDK child running or cleanup failed");
      }
    },
  };
  // A scenario handed to a root as a bare `spawn` has no `await using`; the lease joins it when the test ends.
  onTestFinished(() => result[Symbol.asyncDispose]());
  return result;
}
