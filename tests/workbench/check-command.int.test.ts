// @subject packages/workbench/src/check-command.ts
// The compile behind check, build, run and the install check: a caller's stop reaches the checker child and answers the
// stopped refusal; a checker that outlives its deadline is stopped at it; a checker that dies before answering is
// answered instead of hanging; and a compile that finishes leaves no deadline armed and no abort listener behind.
//
// The child's launcher is injected at its seam, so a scripted sandbox drives the guards a real child cannot: a launch
// whose grants are refused (a real child starts from this checkout's own install), malformed framing and a malformed or
// second verdict (`check-child.ts` fixes both), a silent death, and the heap cap (a real 512 MiB exhaustion is no test).
// The verdict's own paths are checked in `check-verdict.ts`, whose unit suite drives them directly.
import { getEventListeners } from "node:events";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PLUGIN_MAIN_ENTRY } from "@orb/contracts/plugin";
import { expect, test } from "@orb/testkit/node";
import { compileWorkspace } from "@orb/workbench";
import { vi } from "vitest";
import { compileWork } from "#workbench/check-command.ts";
import { BUILD_OUTPUT_DIRECTORY } from "#workbench/commands.ts";
import { CHECK_DEADLINE_MS, CHECK_HEAP_MB, WORK_BYTES_MAX, WORK_PATH_CHARS_MAX } from "#workbench/limits.ts";
import type { Sandbox } from "#workbench/sandbox.ts";
import type { SandboxKind } from "#workbench/sandbox-grants.ts";
import { SandboxGrantError } from "#workbench/sandbox-grants.ts";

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

const stoppedWith = (reason: string) =>
  ({
    kind: "failed",
    answer: { stdout: "", stderr: `check: ${reason}\n`, exitCode: CHECK_STOPPED_EXIT },
  }) as const;

const stoppedWithItsRun = stoppedWith("stopped with its run");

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

const OUTPUT = `${BUILD_OUTPUT_DIRECTORY}/${PLUGIN_MAIN_ENTRY}`;
const PASSING_VERDICT = { diagnostics: [], artifacts: [{ runtime: "main", path: OUTPUT, bytes: new Uint8Array([1]) }], obsolete: [] } as const;

// A checker child scripted through the host's own `Sandbox` seam: `send` runs `script` once the compile has registered
// its listeners, `close` ends the child, and `kill` is counted because every guard that answers a stop must stop it.
interface ScriptedCheck {
  readonly start: (kind: SandboxKind) => Sandbox;
  readonly kills: () => number;
}

function scriptedCheck(
  script: (emit: (value: unknown) => void, refuse: (reason: string) => void, close: () => void) => void,
  options: { readonly ranOutOfHeap?: boolean } = {},
): ScriptedCheck {
  let kills = 0;
  const { promise: closed, resolve: markClosed } = Promise.withResolvers<void>();
  const listeners = { emit: (_value: unknown): void => undefined, refuse: (_reason: string): void => undefined };
  const sandbox: Sandbox = {
    send: () => {
      script(listeners.emit, listeners.refuse, markClosed);
      return Promise.resolve();
    },
    listen: (onValue, onRefused) => {
      listeners.emit = onValue;
      listeners.refuse = onRefused;
    },
    kill: () => {
      kills += 1;
      markClosed();
    },
    closed,
    ranOutOfHeap: () => options.ranOutOfHeap ?? false,
  };
  return { start: () => sandbox, kills: () => kills };
}

const compileScripted = async (checker: ScriptedCheck): ReturnType<typeof compileWork> =>
  await compileWork([...WORK], new Map(), new AbortController().signal, checker.start);

test("a scripted checker's passing verdict answers the compiled outcome it named", async () => {
  const checker = scriptedCheck((emit, _refuse, close) => {
    emit(PASSING_VERDICT);
    close();
  });

  expect(await compileScripted(checker)).toStrictEqual({
    kind: "compiled",
    outputs: new Map([[OUTPUT, new Uint8Array([1])]]),
    obsolete: [],
    runtimes: ["main"],
  });
  expect(checker.kills()).toBe(0);
});

test("a checker launch whose grants are refused answers the refused line instead of propagating", async () => {
  const refusal = new SandboxGrantError("the check child's read grants do not hold its own entry /elsewhere/check-child.ts");

  const outcome = await compileWork([...WORK], new Map(), new AbortController().signal, () => {
    throw refusal;
  });

  expect(outcome).toStrictEqual(stoppedWith(`refused: ${refusal.message}`));
});

test("a checker launch that fails for another reason propagates the fault", async () => {
  const fault = new Error("the install layout is unreadable");

  await expect(
    compileWork([...WORK], new Map(), new AbortController().signal, () => {
      throw fault;
    }),
  ).rejects.toThrow(fault);
});

test("a checker that breaks the message framing answers the framing refusal and is killed", async () => {
  const checker = scriptedCheck((_emit, refuse, close) => {
    refuse("a frame length header past the bound");
    close();
  });

  expect(await compileScripted(checker)).toStrictEqual(stoppedWith("the checker broke the message framing: a frame length header past the bound"));
  expect(checker.kills()).toBe(1);
});

test("a checker that sends a malformed verdict answers the malformed-verdict refusal and is killed", async () => {
  const checker = scriptedCheck((emit, _refuse, close) => {
    emit({ diagnostics: [], artifacts: [{ runtime: "main", path: OUTPUT, bytes: new Uint8Array([1]) }] });
    close();
  });

  expect(await compileScripted(checker)).toStrictEqual(stoppedWith("the checker sent a malformed verdict"));
  expect(checker.kills()).toBe(1);
});

test("a checker that sends a second verdict keeps the first and is killed", async () => {
  const second = { ...PASSING_VERDICT, artifacts: [{ runtime: "main", path: OUTPUT, bytes: new Uint8Array([2]) }] } as const;
  const checker = scriptedCheck((emit, _refuse, close) => {
    emit(PASSING_VERDICT);
    emit(second);
    close();
  });

  expect(await compileScripted(checker)).toStrictEqual({
    kind: "compiled",
    outputs: new Map([[OUTPUT, new Uint8Array([1])]]),
    obsolete: [],
    runtimes: ["main"],
  });
  expect(checker.kills()).toBe(1);
});

test("a checker that dies without a frame answers the stopped refusal", async () => {
  const checker = scriptedCheck((_emit, _refuse, close) => {
    close();
  });

  expect(await compileScripted(checker)).toStrictEqual(stoppedWith("the checker stopped before it answered"));
});

test("a checker that dies at its heap limit answers the heap refusal", async () => {
  const checker = scriptedCheck(
    (_emit, _refuse, close) => {
      close();
    },
    { ranOutOfHeap: true },
  );

  expect(await compileScripted(checker)).toStrictEqual(stoppedWith(`stopped at its ${String(CHECK_HEAP_MB)} MiB heap limit`));
});

test("a checker that names more output than /work holds is refused by the host, not left to the child's write", async () => {
  // The cap is the workbench's own /work byte rule: the host refuses the verdict before the build output reaches the
  // bash child, so the refusal is the host's named line rather than the child's parse of an oversized frame.
  const pastCap = { diagnostics: [], artifacts: [{ runtime: "main", path: OUTPUT, bytes: new Uint8Array(WORK_BYTES_MAX + 1) }], obsolete: [] } as const;
  const checker = scriptedCheck((emit, _refuse, close) => {
    emit(pastCap);
    close();
  });

  const outcome = await compileScripted(checker);
  expect([outcome.kind, outcome.kind === "failed" ? outcome.answer.stderr : undefined]).toStrictEqual([
    "failed",
    "check: the checker named more output than /work holds\n",
  ]);
});
