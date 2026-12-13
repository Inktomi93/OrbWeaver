// Native collection is independent of the shared stack-boot/seed selector; no stack starts under --list.
import { existsSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import process from "node:process";
import { THEME_CHAT_STYLES } from "@orb/contracts/theme";
import { isPlainObject } from "@orb/kit/guards";
import { expect, test } from "@orb/testkit/node";
import { pageArray, pageObject, pageString } from "@orb/tooling/floor/browser/page-validate";
import { budget } from "@orb/tooling/floor/host/load-budget";
import { spawnNicedTranscript } from "@orb/tooling/floor/process/proc";
import { inheritedProcessEnv } from "@orb/tooling/floor/process/process-env";
import {
  describeRunMarkerSweep,
  joinRunMarkerSweep,
  markedPids,
  mintRunMarker,
  runLeaseEnv,
  runMarkerTranscriptTeardown,
} from "@orb/tooling/floor/process/run-marker";
import { LONG_TEST_TIMEOUT_BASE_MS } from "@orb/tooling/floor/testing/test-tags";
import type { TestContext, TestOptions } from "vitest";
import { E2E_RUN_ROOT, selectedModeProjects } from "./modes.ts";

const SELECTORS = [
  ["--project", "single-user", "local"],
  ["--project=single-user", "--project", "local", "forward-header"],
  ["--project=single-user", "local"],
  ["--project", "SINGLE-*", "LOCAL", "--project=forward-*"],
  ["--", "--project", "local"],
] as const;
// Keep a real spec for each auth mode so an empty filtered project is not mistaken for an unselected one.
const SPEC_FILTERS = ["auth-smoke.local.spec.ts", "smoke.spec.ts", "auth-smoke.forward.spec.ts", "oidc-pending-join.oidc.spec.ts"];
const COLLECTION_ARGS = [...SPEC_FILTERS, "--list", "--reporter=json"];
// Linked .bin launchers can load another runner copy than the sandbox specs register against.
const PLAYWRIGHT_CLI = createRequire(import.meta.url).resolve("@playwright/test/cli");
const CONFIG_PROBE = `
import config from "./playwright.config.ts";
console.log(JSON.stringify(config.webServer.map(server => server.env.AUTH_MODE)));
`;

// Native collection includes cold configuration/spec imports, not a desktop-latency assertion (D308).
const NATIVE_EXECUTION_MS = budget(LONG_TEST_TIMEOUT_BASE_MS);
// Smoke loads the corpus and native collection graphs; matrix adds its mode-selection graph.
const SMOKE_EXECUTION_MS = budget(LONG_TEST_TIMEOUT_BASE_MS * 2);
const MATRIX_EXECUTION_MS = budget(LONG_TEST_TIMEOUT_BASE_MS * 3);
const JOIN_MS = budget(LONG_TEST_TIMEOUT_BASE_MS);
// Sum scaled windows so the global scaling cap cannot erase the parent's cleanup headroom.
const NATIVE_CASE = { tags: ["slow"], timeout: NATIVE_EXECUTION_MS + JOIN_MS } satisfies TestOptions;
const SELECTION_CASE = { tags: ["slow"], timeout: NATIVE_EXECUTION_MS * 2 + JOIN_MS } satisfies TestOptions;
const SMOKE_CASE = { tags: ["slow"], timeout: SMOKE_EXECUTION_MS + JOIN_MS } satisfies TestOptions;
const MATRIX_CASE = { tags: ["slow"], timeout: MATRIX_EXECUTION_MS + JOIN_MS } satisfies TestOptions;
const MATRIX_COMMAND = "e2e:corpus:matrix";
const SMOKE_COMMAND = "e2e:corpus";
type ChildContext = Pick<TestContext, "signal" | "onTestFinished">;
type CommandResult = Awaited<ReturnType<typeof spawnNicedTranscript>> & { readonly stdout: string; readonly stderr: string; readonly lease: string };
interface CommandOptions {
  readonly timeoutMs: number;
  readonly env?: NodeJS.ProcessEnv;
  readonly onStdout?: (stdout: string) => void;
}

async function runCommand(context: ChildContext, command: string, args: readonly string[], options: CommandOptions): Promise<CommandResult> {
  context.signal.throwIfAborted();
  const lease = mintRunMarker();
  const teardown = runMarkerTranscriptTeardown(lease);
  let joining: ReturnType<typeof joinRunMarkerSweep> | undefined;
  const joinChild = (): ReturnType<typeof joinRunMarkerSweep> => {
    joining ??= joinRunMarkerSweep(lease);
    return joining;
  };
  let stdout = "";
  let stderr = "";
  const child = spawnNicedTranscript(command, args, {
    cwd: process.cwd(),
    env: inheritedProcessEnv({ ...options.env, ...runLeaseEnv(lease) }),
    timeoutMs: options.timeoutMs,
    onChunk: (chunk, stream): void => {
      if (stream === "stdout") {
        stdout += chunk;
        options.onStdout?.(stdout);
      } else {
        stderr += chunk;
      }
    },
    teardown: {
      afterTimeoutKill: async () => describeRunMarkerSweep(await joinChild()),
      arm: (killGroup) => {
        const guard = teardown.arm(killGroup);
        context.signal.addEventListener("abort", killGroup, { once: true });
        return {
          dispose: (): void => {
            context.signal.removeEventListener("abort", killGroup);
            guard.dispose();
          },
        };
      },
    },
  });
  context.onTestFinished(async () => {
    // A timed-out callback can still be awaiting pipes held by an escaped child; join before awaiting it.
    await joinChild();
    await child;
  }, JOIN_MS);
  const result = await child;
  return { ...result, stdout, stderr, lease };
}

function publicRunner(
  context: ChildContext,
  args: readonly [typeof MATRIX_COMMAND | typeof SMOKE_COMMAND, ...string[]],
  env: NodeJS.ProcessEnv = {},
): Promise<CommandResult> {
  return runCommand(context, "pnpm", ["--config.verify-deps-before-run=false", ...args], {
    timeoutMs: args[0] === MATRIX_COMMAND ? MATRIX_EXECUTION_MS : SMOKE_EXECUTION_MS,
    env,
  });
}

function collect(context: ChildContext, selector: readonly string[], configFile = "playwright.config.ts"): Promise<CommandResult> {
  return runCommand(context, process.execPath, [PLAYWRIGHT_CLI, "test", "-c", configFile, ...COLLECTION_ARGS, ...selector], { timeoutMs: NATIVE_EXECUTION_MS });
}

const CANCELLATION_READY = "project-selection-child-ready";

test("context cancellation settles a native child and joins its owned lease", NATIVE_CASE, async ({ onTestFinished }) => {
  const cancellation = new AbortController();
  let command: Promise<CommandResult>;
  const context: ChildContext = {
    signal: cancellation.signal,
    onTestFinished: (finish, timeout): void => {
      onTestFinished(async (nativeContext) => {
        await finish(nativeContext);
        expect(markedPids((await command).lease)).toEqual([]);
      }, timeout);
    },
  };
  command = runCommand(context, process.execPath, ["-e", `process.stdout.write(${JSON.stringify(CANCELLATION_READY)}); setInterval(() => {}, 1000);`], {
    timeoutMs: NATIVE_EXECUTION_MS,
    onStdout: (stdout): void => {
      if (stdout.includes(CANCELLATION_READY)) {
        cancellation.abort();
      }
    },
  });
  const result = await command;
  expect(result.stdout).toContain(CANCELLATION_READY);
  expect(cancellation.signal.aborted).toBe(true);
  expect(result.code, result.transcript).toBeNull();
  expect(result.transcript).not.toContain("[proc] TIMED OUT");
});

test("the corpus matrix forwards one selected phone cell without accumulating default projects", MATRIX_CASE, async ({ signal, onTestFinished }) => {
  const project = `corpus-phone-${THEME_CHAT_STYLES[0]}`;
  const { code, transcript } = await publicRunner({ signal, onTestFinished }, [MATRIX_COMMAND, "--list", `--project=${project}`]);
  expect(code, transcript).toBe(0);
  expect(transcript.match(/^Corpus matrix cell: .+$/gmu)).toEqual([`Corpus matrix cell: ${project}`]);
  expect(transcript).toContain(`[${project}]`);
  expect(transcript).toContain("first send streams incrementally, second send works, and exact canon survives reload");
  expect(transcript).toContain("Backup exports a real library and imports the downloaded bundle");
  expect(transcript).toContain("Corpus matrix: 1 of 1 cells completed; failures=[]; missing=[]");
  expect(transcript).not.toContain("[corpus-desktop-");
  expect(transcript).not.toContain("[corpus-local-");
});

test("the corpus matrix composes its selected cell before a native terminator and file filter", MATRIX_CASE, async ({ signal, onTestFinished }) => {
  const project = `corpus-phone-${THEME_CHAT_STYLES[0]}`;
  const { code, transcript } = await publicRunner({ signal, onTestFinished }, [
    MATRIX_COMMAND,
    `--project=${project}`,
    "--list",
    "tests/e2e/smoke.spec.ts",
    "--",
  ]);
  expect(code, transcript).toBe(0);
  const collected = transcript.split("\n").filter((line) => /^\s+\[corpus-/u.test(line));
  expect(collected.length).toBeGreaterThan(0);
  for (const line of collected) {
    expect(line).toContain(`[${project}] › smoke.spec.ts:`);
  }
  expect(transcript).toContain("tests in 1 file");
  expect(transcript).not.toContain("Backup exports a real library");
  expect(transcript).not.toContain("second send works");
  expect(transcript).toContain("Corpus matrix: 1 of 1 cells completed; failures=[]; missing=[]");
});

// The JSON reporter's stdout is an external observation, so the walk reads only the fields selection needs.
function arrayField(value: unknown, key: string): readonly unknown[] {
  const field = isPlainObject(value) ? value[key] : undefined;
  return Array.isArray(field) ? field : [];
}

function projectName(entry: unknown): string {
  return pageString(pageObject(entry, "collected test")["projectName"], "collected test projectName");
}

function collectedProjects(suites: readonly unknown[]): string[] {
  return suites.flatMap((suite) => [
    ...arrayField(suite, "specs").flatMap((spec) => arrayField(spec, "tests").map(projectName)),
    ...collectedProjects(arrayField(suite, "suites")),
  ]);
}

test.for(SELECTORS.map((selector) => ({ selector, label: JSON.stringify(selector) })))(
  "native project selection $label agrees with boot configuration and the shared seed selector",
  SELECTION_CASE,
  async ({ selector }, { signal, onTestFinished }) => {
    const runDirectory = dirname(E2E_RUN_ROOT);
    const before = existsSync(runDirectory) ? readdirSync(runDirectory).sort() : [];
    const context = { signal, onTestFinished };
    const argv = [...COLLECTION_ARGS, ...selector];
    const collection = await collect(context, selector);
    const probe = await runCommand(context, process.execPath, ["--input-type=module", "-e", CONFIG_PROBE, "--", ...argv], { timeoutMs: NATIVE_EXECUTION_MS });
    expect(collection.code, collection.transcript).toBe(0);
    const report: unknown = JSON.parse(collection.stdout);
    expect(report).toHaveProperty("errors", []);
    const native = [...new Set(collectedProjects(arrayField(report, "suites")))].sort();
    expect(native.length).toBeGreaterThan(0);
    const sharedSelection = selectedModeProjects(argv)
      .map((mode) => mode.name)
      .sort();
    expect(probe.code, probe.transcript).toBe(0);
    const bootConfiguration: unknown = JSON.parse(probe.stdout);
    const bootModes = pageArray(bootConfiguration, "configuration probe auth modes").map((mode) => pageString(mode, "configuration probe auth mode"));
    expect(sharedSelection, JSON.stringify(selector)).toEqual(native);
    expect(bootModes.toSorted(), JSON.stringify(selector)).toEqual(native);
    expect(existsSync(runDirectory) ? readdirSync(runDirectory).sort() : []).toEqual(before);
  },
);

test("native collection rejects an unmatched project instead of falling back to other auth modes", NATIVE_CASE, async ({ signal, onTestFinished }) => {
  const selector = ["--project=unconfigured-auth-project"];
  const argv = [...COLLECTION_ARGS, ...selector];
  const collection = await collect({ signal, onTestFinished }, selector);
  expect(collection.code, collection.transcript).toBe(1);
  expect(collection.stdout + collection.stderr).toContain('Project(s) "unconfigured-auth-project" not found');
  expect(selectedModeProjects(argv)).toEqual([]);
});

test("native collection rejects a missing project value instead of treating it as default selection", NATIVE_CASE, async ({ signal, onTestFinished }) => {
  const argv = [...COLLECTION_ARGS, "--project"];
  const collection = await collect({ signal, onTestFinished }, ["--project"]);
  expect(collection.code, collection.transcript).toBe(1);
  expect(collection.stderr).toContain("argument missing");
  expect(collection.stderr).toContain("--project");
  expect(selectedModeProjects(argv)).toEqual([]);
});

test("native collection refuses a missing explicit configuration instead of silently loading the default", NATIVE_CASE, async ({ signal, onTestFinished }) => {
  const configFile = join(import.meta.dirname, "missing-project-selection.config.ts");
  const collection = await collect({ signal, onTestFinished }, [], configFile);
  expect(collection.code, collection.transcript).toBe(1);
  expect(collection.stderr).toContain(`${configFile} does not exist`);
});

const COMMITTED_CASE = "the selected corpus clone serves the captured room identity, content and visible title";

for (const missing of [false, true]) {
  test(`the public corpus smoke runner ${missing ? "propagates empty selection" : "selects the committed case"} and joins clone cleanup`, {
    ...SMOKE_CASE,
  }, async ({ signal, onTestFinished }) => {
    const { code, transcript } = await publicRunner(
      { signal, onTestFinished },
      [SMOKE_COMMAND, "--list", ...(missing ? ["absent-corpus-selection.spec.ts"] : [])],
      {
        ["E2E_CORPUS_FIXTURE"]: undefined,
        ["CORPUS_PUBLICATION_FIXTURE"]: undefined,
        ["CT_CORPUS_FIXTURE"]: undefined,
        ["E2E_ALLOW_DEV_TARGET"]: "0",
        ["E2E_LIVE"]: "0",
      },
    );
    const clone = /^Corpus E2E clone: (.+)$/mu.exec(transcript)?.[1];
    expect(clone, transcript).toBeDefined();
    if (clone === undefined) {
      throw new Error("The corpus runner did not identify its owned clone");
    }
    expect(existsSync(clone), transcript).toBe(false);
    expect(existsSync(dirname(clone)), transcript).toBe(false);
    expect(code, transcript).toBe(missing ? 1 : 0);
    expect(transcript).toContain(missing ? "No tests found" : "Listing tests:");
    // The tag selects every @smoke spec, so the count is whatever the listing itself holds.
    const listed = transcript.split("\n").filter((line) => /^\s+\[corpus-/u.test(line));
    expect(Number(/^Total: (\d+) tests? in \d+ files?$/mu.exec(transcript)?.[1]), transcript).toBe(listed.length);
    // Every cell serves the committed case, and an empty selection serves none of them.
    const cells = THEME_CHAT_STYLES.flatMap((style) => [`corpus-desktop-${style}`, `corpus-phone-${style}`]);
    const served = Object.fromEntries(cells.map((cell) => [cell, listed.some((line) => line.includes(`[${cell}]`) && line.includes(COMMITTED_CASE))]));
    expect(served, transcript).toEqual(Object.fromEntries(cells.map((cell) => [cell, !missing])));
  });
}
