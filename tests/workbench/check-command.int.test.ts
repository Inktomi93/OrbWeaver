// @subject packages/workbench/src/check-command.ts
// The compile behind check, build, run and the install check: a caller's stop reaches the checker child and answers the
// stopped refusal; a checker that outlives its deadline is stopped at it; a checker that dies before answering is
// answered instead of hanging; and a compile that finishes leaves no deadline armed and no abort listener behind.
//
// Three refusals have no door through a real child and are not exercised here. The verdict's output paths are computed
// by the checker from fixed source names (`check-child.ts` passes `dist/main.js` and `dist/ui.js` from `outputFor`), so
// no workspace can name one outside the build directory. The frames the child sends are encoded by `finishWithHost`, so
// malformed-framing and malformed-verdict cannot be produced either. A grant refusal needs the install itself to be
// broken. Reaching those needs a seam on `compileWork` (an injected `startSandbox` or a pure `outcomeOf` export), not a
// test-side replacement of an internal module.
import { getEventListeners } from "node:events";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PLUGIN_MAIN_ENTRY } from "@orb/contracts/plugin";
import { expect, test } from "@orb/testkit/node";
import { compileWorkspace } from "@orb/workbench";
import { vi } from "vitest";
import { BUILD_OUTPUT_DIRECTORY } from "#workbench/commands.ts";
import { CHECK_DEADLINE_MS, WORK_PATH_CHARS_MAX } from "#workbench/limits.ts";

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

test("a checker that outlives its deadline stops at it and answers the deadline refusal", { tags: ["slow"], timeout: 30_000 }, async () => {
  const sdk = await sdkFiles();
  // The subject is the compile's own setTimeout window; advancing the fake clock at the instant the compile registers
  // its deadline stops a real checker child before it can answer, without waiting the real CHECK_DEADLINE_MS.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
  try {
    const controller = new AbortController();
    const pending = compileWorkspace(WORK, sdk, controller.signal);
    vi.advanceTimersByTime(CHECK_DEADLINE_MS);

    expect(await pending).toStrictEqual({
      kind: "failed",
      answer: {
        stdout: "",
        stderr: `check: stopped at its ${String(CHECK_DEADLINE_MS)} ms deadline\n`,
        exitCode: CHECK_STOPPED_EXIT,
      },
    });
  } finally {
    vi.useRealTimers();
  }
});

test("a checker that dies before it answers answers the stopped refusal instead of hanging", { tags: ["slow"], timeout: 30_000 }, async () => {
  const sdk = await sdkFiles();
  // A work path past the child's seed cap is a legal FileEntry the host still accepts, and the child refuses its seed
  // and exits without a verdict: the one real-child route to the fallback that has no frame to answer with.
  const pastTheSeedCap = `${"a".repeat(WORK_PATH_CHARS_MAX)}.ts`;
  const outcome = await compileWorkspace(new Map([[pastTheSeedCap, encoder.encode("const answer: number = 42;\n")]]), sdk, new AbortController().signal);

  expect(outcome).toStrictEqual({
    kind: "failed",
    answer: { stdout: "", stderr: "check: the checker stopped before it answered\n", exitCode: CHECK_STOPPED_EXIT },
  });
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
