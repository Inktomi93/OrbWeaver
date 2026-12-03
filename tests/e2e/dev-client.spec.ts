// E2E (SINGLE-USER): the document the specs drive is the client's dev build exactly when the run asked for the
// dev front door, and only that document installs the agent bridge (`__orb`) an interrogation run reads the app
// through. The shipped bundle carries no bridge by design, so a run that wants one must prove it asked.
//
// The last case needs a real build behind it, so it is `@live` (dropped without E2E_LIVE=1) AND dev-client-only: the
// bridge is the only door it reads through, and a build is the only thing that fills the trace it reads.
import { BUDDY_SCRATCH_PREFIX, buddyRig, buildsPhase, latestBuddyBuild, sendToBuddy, startBuddySession } from "./support/buddy.ts";
import { waitForAppReady } from "./support/chat-room.ts";
import { expect, test } from "./support/corpus-test.ts";
import { bridgePresent, raiseConsoleError, readBridge, readBuddyTrace } from "./support/dev-client.ts";
import { devClientProject } from "./support/modes.ts";
import { CASE_BUDDY_TWO_BUILDS_MS, slowPoll, WAIT_BUDDY_BUILD_MS } from "./support/timeouts.ts";

const PROBE_ERROR = "e2e dev-client bridge probe";

// Two `ls` runs and a reply: enough steps that the trace's own order is visible, and a command on every step but the last.
const TRACE_PROMPT = "Run `ls /skills` in bash, then run `ls /examples` in bash as a second call, and then tell me what you found.";

test("the client under test installs the agent bridge exactly when the dev front door is on", async ({ coldPage: page }, info) => {
  const devClient = devClientProject(info.project.metadata);
  await page.goto("/");
  await waitForAppReady(page);
  expect(
    await bridgePresent(page),
    devClient
      ? "A run with E2E_DEV_CLIENT=1 drives the vite document, which must install the agent bridge"
      : "The ready production client must not install the development agent bridge",
  ).toBe(devClient);
});

test("the dev front door's bridge reads the query cache and records a console error the page raises", async ({ coldPage: page }, info) => {
  test.skip(!devClientProject(info.project.metadata), "The bridge exists only under E2E_DEV_CLIENT=1; this run proved its absence instead");
  await page.goto("/");
  await waitForAppReady(page);
  const settled = await readBridge(page);
  expect(settled.queryCount, "the settled shell has at least one query in the cache").toBeGreaterThan(0);
  expect(settled.snapQueriesTotal, "snap() reports the same query cache").toBe(settled.queryCount);
  expect(settled.errorsCap, "the console-error ring publishes its cap").toBeGreaterThan(0);
  // Raising the error AFTER the baseline read keeps the two claims independent: the ring must capture a failure
  // the page raises now, not merely answer with whatever the first navigation left in it.
  await raiseConsoleError(page, PROBE_ERROR);
  expect((await readBridge(page)).errorTexts, "consoleErrors() records the raised error").toContain(PROBE_ERROR);
});

test(
  "the dev front door's bridge reads a real build's trace: its steps, the command each ran, and each step's own ref",
  {
    tag: "@live",
  },
  async ({ coldPage: page }, info) => {
    test.skip(!devClientProject(info.project.metadata), "The bridge exists only under E2E_DEV_CLIENT=1; this run proved its absence instead");
    test.setTimeout(CASE_BUDDY_TWO_BUILDS_MS);
    await using _rig = await buddyRig({ hatch: true, grants: ["workspace-write", "build", "test-run"] });
    const session = await startBuddySession(`${BUDDY_SCRATCH_PREFIX}trace`);
    await sendToBuddy(session.id, TRACE_PROMPT);
    // A send returns its build's ref before the row is necessarily listed, so "no ACTIVE build" is true for one
    // that has not been listed yet — the race the batch fixed in `noticeAfterBuild` (P2-2). Wait for the fact:
    // a row exists AND none is active. `buildsPhase` says `absent`, never "done".
    await expect.poll(async () => buildsPhase(session.id), { timeout: WAIT_BUDDY_BUILD_MS, intervals: slowPoll() }).toBe("ended");
    const build = await latestBuddyBuild(session.id);
    if (build === undefined) {
      throw new Error("e2e: the send queued no build");
    }

    await page.goto("/");
    await waitForAppReady(page);
    const read = await readBuddyTrace(page, build.id);
    if (!read.ok) {
      throw new Error(`__orb.buddy(${build.id}) refused: ${read.reason}`);
    }
    const { trace } = read;
    expect(trace.runId).toBe(build.id);
    expect(trace.records.length, "the build wrote its own trace rows").toBeGreaterThan(0);
    // The steps are the build's own, numbered from one, ascending: the same number its stop marker names.
    expect(trace.steps.map((entry) => entry.step.step)).toStrictEqual(trace.steps.map((_, index) => index + 1));
    expect(
      trace.steps.some((entry) => entry.record !== null),
      "a step the loop ran has its own record",
    ).toBe(true);
    // A step's own row carries the SAME ref the read books it under, and the wire entry that answered it carries that
    // ref too — never a chat id: one id value for one step.
    const recorded = trace.steps.flatMap((entry) => (entry.record === null ? [] : [{ step: entry.step, record: entry.record }]));
    expect(recorded.map(({ record }) => record.step)).toStrictEqual(recorded.map(({ step }) => step));
    const captured = trace.steps.flatMap((entry) => (entry.request.kind === "captured" ? [{ step: entry.step, capture: entry.request.capture }] : []));
    expect(captured.map(({ capture }) => capture.buddyStep)).toStrictEqual(captured.map(({ step }) => step));
    // The model ran bash, so the step that asked holds the run's exit code and the log id `logs <id>` reads it by.
    const commands = trace.steps.flatMap((entry) => entry.commands);
    expect(commands.length, "the bash call left a command record on its step").toBeGreaterThan(0);
    expect(commands.map((command) => command.step)).toStrictEqual(commands.map((command) => ({ runId: build.id, step: command.step.step })));

    // A build id the contract cannot parse refuses LOUDLY at the bridge, never at the transport.
    const refused = await readBuddyTrace(page, "not-a-build-id");
    expect(refused).toMatchObject({ ok: false });
  },
);
