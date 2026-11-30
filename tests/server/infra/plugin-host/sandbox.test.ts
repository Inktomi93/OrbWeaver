import { expect, test } from "@orb/testkit/node";
import { PLUGIN_INVOCATION_ENDED, PLUGIN_INVOCATION_ENDED_PARKED } from "#server/infra/plugin-host/process-protocol.ts";
import { Sandbox } from "#server/infra/plugin-host/sandbox.ts";

// These guests run to their own end; nothing gives up on them.
const NEVER_CANCELLED = new AbortController().signal;

test("guest error fields remain plain diagnostics without host object coercion", async ({ clock }) => {
  using sandbox = await Sandbox.create({ nowEpochMs: clock.now, nextRandom: () => 0, mintId: () => "guest-error-test" });

  expect(await sandbox.evalGuest('throw new TypeError("guest refusal")', NEVER_CANCELLED)).toMatchObject({
    ok: false,
    error: { name: "TypeError", message: "guest refusal" },
  });
  expect(await sandbox.evalGuest("throw {name: 7, message: false}", NEVER_CANCELLED)).toMatchObject({
    ok: false,
    error: { name: "7", message: "false" },
  });
  expect(await sandbox.evalGuest('throw {name: {kind: "GuestRefusal"}, message: {reason: "not admitted"}}', NEVER_CANCELLED)).toMatchObject({
    ok: false,
    error: { name: '{"kind":"GuestRefusal"}', message: '{"reason":"not admitted"}' },
  });
  expect((await sandbox.evalGuest("40 + 2", NEVER_CANCELLED)).value).toBe("42");
});

// A workbench `js` script passes its run's cancel, so a guest that never settles ends with the run, not at its wall. It
// waits on no host call, so the end is the parked one, which strikes (D347).
test("a guest script ends when its caller's cancel aborts, and a settled one ignores it", async ({ clock }) => {
  using sandbox = await Sandbox.create({ nowEpochMs: clock.now, nextRandom: () => 0, mintId: () => "guest-cancel-test" });
  const cancel = new AbortController();
  const pending = sandbox.evalGuest("new Promise(() => undefined)", cancel.signal);
  cancel.abort();
  expect(await pending).toMatchObject({ ok: false, ended: true, error: { name: PLUGIN_INVOCATION_ENDED, message: PLUGIN_INVOCATION_ENDED_PARKED } });
  expect(await sandbox.evalGuest("40 + 2", NEVER_CANCELLED)).toMatchObject({ ok: true, value: "42" });
});
