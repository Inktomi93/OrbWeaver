// @subject packages/workbench/src/check-command.ts
// The compile behind check, build, run and the install check: a caller's stop reaches the checker child and answers the
// stopped refusal, and a compile that finishes leaves no deadline armed and no abort listener behind. The verdict's
// output paths are computed by the checker from fixed source names, so no workspace can name one outside the build
// directory; that refusal is unreachable from a real compile and is not exercised here.
import { getEventListeners } from "node:events";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PLUGIN_MAIN_ENTRY } from "@orb/contracts/plugin";
import { expect, test } from "@orb/testkit/node";
import { compileWorkspace } from "@orb/workbench";
import { vi } from "vitest";
import { BUILD_OUTPUT_DIRECTORY } from "#workbench/commands.ts";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const CHECK_STOPPED_EXIT = 124;
const encoder = new TextEncoder();

// A plugin that compiles clean: the checker has nothing to diagnose and emits `dist/main.js`. A main source is a
// self-contained script, so it declares rather than exports.
const WORK = new Map([["main.ts", encoder.encode("const answer: number = 42;\n")]]);

const sdkFiles = async (): Promise<Map<string, Uint8Array>> =>
  new Map(
    await Promise.all(
      (await readdir(join(REPO, "packages/plugin-sdk")))
        .filter((name) => name.endsWith(".d.ts"))
        .map(async (name) => [name, new Uint8Array(await readFile(join(REPO, "packages/plugin-sdk", name)))] as const),
    ),
  );

const stoppedWithItsRun = {
  kind: "failed",
  answer: { stdout: "", stderr: "check: stopped with its run\n", exitCode: CHECK_STOPPED_EXIT },
} as const;

test("a compile whose run is already aborted answers the stopped refusal and compiles nothing", { tags: ["slow"], timeout: 30_000 }, async () => {
  const controller = new AbortController();
  controller.abort();

  const outcome = await compileWorkspace(WORK, await sdkFiles(), controller.signal);

  expect(outcome).toStrictEqual(stoppedWithItsRun);
});

test("an abort after the compile starts ends the checker at once and answers the stopped refusal", { tags: ["slow"], timeout: 30_000 }, async () => {
  const sdk = await sdkFiles();
  const controller = new AbortController();

  const pending = compileWorkspace(WORK, sdk, controller.signal);
  controller.abort();

  expect(await pending).toStrictEqual(stoppedWithItsRun);
});

test("a finished compile writes the build output under the build directory and leaves no deadline or abort listener", {
  tags: ["slow"],
  timeout: 60_000,
}, async () => {
  // The subject is the compile's own setTimeout window, which no injected clock drives; auto-advance keeps vitest's
  // test timeout working while the checker's 30 s deadline stays far from a compile this small.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
  try {
    const sdk = await sdkFiles();
    const controller = new AbortController();

    const outcome = await compileWorkspace(WORK, sdk, controller.signal);

    if (outcome.kind === "failed") {
      throw new Error(`the compile failed: ${outcome.answer.stderr}`);
    }
    expect(outcome.outputs).toStrictEqual(new Map([[`${BUILD_OUTPUT_DIRECTORY}/${PLUGIN_MAIN_ENTRY}`, expect.any(Uint8Array)]]));
    expect(outcome.obsolete).toStrictEqual([]);
    expect(outcome.runtimes).toStrictEqual(["main"]);
    expect(getEventListeners(controller.signal, "abort")).toStrictEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});
