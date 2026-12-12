// @subject packages/server/src/domain/plugin/substrate/failure-log.ts
// A rejected guest call is classified by the host's error class: a host deadline is the host's, and a guest error that
// names itself after one is still the guest's.
import { PluginHostDeadlineError } from "@orb/contracts/plugin";
import { expect, test } from "@orb/testkit/node";
import { invokeFailureKind } from "#server/domain/plugin/substrate/failure-log.ts";

// The classification reads the class alone; any bound and call name will do.
const deadline = new PluginHostDeadlineError("getVariables", 1);
// The host's own refusal test answers no for every error here: none is a refusal the host made.
const notUnavailable = (): boolean => false;

test("a host deadline classifies as a host deadline", () => {
  expect(invokeFailureKind(deadline, notUnavailable)).toBe("host-deadline");
});

test("a guest error that names itself a host deadline is a guest error", () => {
  const spoof = Object.assign(new Error(deadline.message), { name: deadline.name });

  expect(invokeFailureKind(spoof, notUnavailable)).toBe("guest-error");
});
