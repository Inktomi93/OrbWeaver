// Only the physical executable varies; installed Query, seed import and owned child completion remain real.
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import type { AgentSdkSpawn } from "@orb/inference";
import { z } from "zod";
import { createSeededIds } from "../iso/ids.ts";
import {
  CORPUS_SDK_DEFER_EXIT,
  CORPUS_SDK_EMPTY,
  CORPUS_SDK_EOF,
  CORPUS_SDK_HOLD,
  CORPUS_SDK_QUERY,
  CORPUS_SDK_RECEIPT,
  CORPUS_SDK_REUSE,
} from "./corpus-sdk-protocol.ts";
import { createSdkProcessSpawner } from "./sdk-process.ts";

// The executable's session and frame uuids are withheld from publication as private, so they count in their own band and
// never equal a public id the root mints from the low band, whatever the number of frame names the child registers.
const SDK_EXECUTABLE_ID_CURSOR = 2 ** 31;

const receiptSchema = z.object({ sessionId: z.uuid(), resume: z.uuid().nullable(), frames: z.array(z.json()), prompt: z.string() });

/** Observe external protocol receipts and physical close without replacing a native process or Query. */
export function createCorpusSdkExecution(controls: { readonly deferHoldExit?: boolean; readonly prompts?: readonly string[] } = {}): {
  readonly spawn: AgentSdkSpawn;
  readonly receipts: readonly z.infer<typeof receiptSchema>[];
  readonly children: readonly ChildProcessWithoutNullStreams[];
  readonly holding: Promise<void>;
  readonly settle: () => Promise<void>;
  readonly eof: Promise<void>;
  readonly releaseHeldExit: () => void;
} {
  const execute = createSdkProcessSpawner(
    new URL("./corpus-sdk-child.ts", import.meta.url),
    controls.deferHoldExit === true ? [CORPUS_SDK_DEFER_EXIT] : [],
    createSeededIds(SDK_EXECUTABLE_ID_CURSOR),
  );
  const receipts: z.infer<typeof receiptSchema>[] = [];
  const children: ChildProcessWithoutNullStreams[] = [];
  const closes: Promise<void>[] = [];
  const holding = Promise.withResolvers<void>();
  const eof = Promise.withResolvers<void>();
  const defaultPrompts =
    controls.deferHoldExit === true
      ? [CORPUS_SDK_HOLD]
      : [
          CORPUS_SDK_EMPTY,
          CORPUS_SDK_QUERY,
          CORPUS_SDK_REUSE,
          CORPUS_SDK_QUERY,
          CORPUS_SDK_QUERY,
          CORPUS_SDK_QUERY,
          CORPUS_SDK_QUERY,
          CORPUS_SDK_QUERY,
          CORPUS_SDK_QUERY,
          CORPUS_SDK_HOLD,
        ];
  const pendingPrompts = [...(controls.prompts ?? defaultPrompts)];
  const failures: Error[] = [];
  const observeLine = (line: string): void => {
    if (line === CORPUS_SDK_EOF) {
      eof.resolve();
    }
    if (!line.startsWith(CORPUS_SDK_RECEIPT)) {
      return;
    }
    const receipt = receiptSchema.parse(JSON.parse(line.slice(CORPUS_SDK_RECEIPT.length)));
    if (pendingPrompts.shift() !== receipt.prompt) {
      failures.push(new Error("the finite physical SDK corpus prompt plan diverged"));
    }
    receipts.push(receipt);
    if (receipt.prompt === CORPUS_SDK_HOLD) {
      holding.resolve();
    }
  };
  return {
    receipts,
    children,
    holding: holding.promise,
    eof: eof.promise,
    releaseHeldExit: (): void => {
      for (const child of children) {
        if (child.exitCode === null && child.signalCode === null) {
          child.kill("SIGUSR1");
        }
      }
    },
    spawn: (options): ChildProcessWithoutNullStreams => {
      const child = execute(options);
      children.push(child);
      closes.push(new Promise((resolve) => child.once("close", () => resolve())));
      let pending = "";
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (text: string) => {
        pending += text;
        const lines = pending.split("\n");
        pending = lines.pop() ?? "";
        for (const line of lines) {
          observeLine(line);
        }
      });
      return child;
    },
    settle: async (): Promise<void> => {
      await Promise.all(closes);
      if (failures.length > 0 || pendingPrompts.length > 0) {
        throw new AggregateError(failures, "the finite physical SDK corpus execution did not complete its exact plan");
      }
    },
  };
}
