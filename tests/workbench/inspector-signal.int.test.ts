// The workbench's bash and checker children run under the permission model with no inspector grant, so a debug-signal
// request from another sandboxed process cannot open their inspectors. They take no `--disable-sigusr1`: the request
// reaches them and Node refuses to start the inspector. A stand-in under each child's production flags, its signal
// preload included, is the target, beside a control without them that opens on the same request.
// `.github/workflows/contributor.yml` runs this file on Windows and macOS, `ci.yml` on Linux.
// @subject packages/workbench/src/sandbox-grants.ts
import { fileURLToPath } from "node:url";
import { expect, test } from "@orb/testkit/node";
import { freeLoopbackPort, INSPECTOR_OPENED, loopbackListening, sendDebugSignalsFromSandbox, startStandIn } from "@orb/testkit/node/helpers";
import type { SandboxKind } from "#workbench/sandbox-grants.ts";
import { buildLaunch, HOST_LAYOUT } from "#workbench/sandbox-grants.ts";

const WORKBENCH_SOURCES = fileURLToPath(new URL("../../packages/workbench/src/", import.meta.url));
// Keyed by the production union, so a new child kind fails the typecheck here until it has a case.
const SANDBOX_KINDS: Record<SandboxKind, SandboxKind> = { bash: "bash", check: "check" };

test.for(Object.values(SANDBOX_KINDS))("a sandboxed sender cannot open the %s child's inspector", { tags: "slow" }, async (kind) => {
  const targetInspector = await freeLoopbackPort();
  const controlInspector = await freeLoopbackPort();
  await using target = await startStandIn(buildLaunch(kind, WORKBENCH_SOURCES, HOST_LAYOUT).execArgv, targetInspector);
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
