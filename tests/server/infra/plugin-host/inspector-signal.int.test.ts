// The watchdog and the broker run under the permission model with no inspector grant, so a debug-signal request from
// another sandboxed process cannot open their inspectors either. They take no `--disable-sigusr1`: the request reaches
// them and Node refuses to start the inspector, which these cases show on every platform. A stand-in under each
// process's production flags is the target, beside a control without them that opens on the same request.
// `.github/workflows/contributor.yml` runs this file on Windows and macOS, `ci.yml` on Linux.
// @subject packages/server/src/infra/plugin-host/process-permission.ts
import { expect, test } from "@orb/testkit/node";
import { freeLoopbackPort, INSPECTOR_OPENED, loopbackListening, sendDebugSignalsFromSandbox, startStandIn } from "@orb/testkit/node/helpers";
import { pluginBrokerExecArgv, pluginWatchdogExecArgv } from "#server/infra/plugin-host/process-permission.ts";

const PROCESSES = {
  watchdog: pluginWatchdogExecArgv,
  broker: pluginBrokerExecArgv,
} as const satisfies Readonly<Record<string, () => string[]>>;

test.for(Object.entries(PROCESSES))("a sandboxed sender cannot open the %s's inspector", async ([, execArgv]) => {
  const targetInspector = await freeLoopbackPort();
  const controlInspector = await freeLoopbackPort();
  await using target = await startStandIn(execArgv(), targetInspector);
  await using control = await startStandIn([], controlInspector);

  await sendDebugSignalsFromSandbox(target.pid);
  await sendDebugSignalsFromSandbox(control.pid);
  await expect.poll(() => control.stderr()).toMatch(INSPECTOR_OPENED);
  expect(await loopbackListening(controlInspector)).toBe(true);
  // A line the target answers after the sends: its event loop has run every callback the request queued.
  await target.turn();

  expect(target.stderr()).not.toMatch(INSPECTOR_OPENED);
  expect(await loopbackListening(targetInspector)).toBe(false);
});
