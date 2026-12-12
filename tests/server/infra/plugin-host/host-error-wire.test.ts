// @subject packages/server/src/infra/plugin-host/process-protocol.ts
// The broker wire decodes a host error to its class once, in `fromRpcError`: a host deadline keeps its class and call
// name, an ended invocation keeps its class, and a guest error that names itself after a host error stays a plain
// error, since only the host's own deadline instance carries the deadline field.
import { PluginHostDeadlineError } from "@orb/contracts/plugin";
import { expect, test } from "@orb/testkit/node";
import { HOST_FN_DEADLINE_MS } from "#server/infra/plugin-host/budgets.ts";
import { fromRpcError, PLUGIN_INVOCATION_ENDED, PluginInvocationEndedError, parseRpcError, rpcError } from "#server/infra/plugin-host/process-protocol.ts";

const FALLBACK = "plugin broker command failed";

// The error as the parent reads it: encoded by the broker, sent as JSON, parsed and decoded.
function acrossTheWire(error: unknown): Error {
  return fromRpcError(parseRpcError(JSON.parse(JSON.stringify(rpcError(error)))), FALLBACK);
}

test("a host call past its bound keeps its class, call name and bound across the wire", () => {
  const decoded = acrossTheWire(new PluginHostDeadlineError("getVariables", HOST_FN_DEADLINE_MS));

  expect(decoded).toBeInstanceOf(PluginHostDeadlineError);
  expect(decoded).toMatchObject({ hostFunction: "getVariables", deadlineMs: HOST_FN_DEADLINE_MS });
});

test("a guest error that names itself a host deadline crosses as a plain error", () => {
  const spoof = Object.assign(new Error("getVariables exceeded its host bound"), { name: new PluginHostDeadlineError("x", 1).name });

  expect(acrossTheWire(spoof)).not.toBeInstanceOf(PluginHostDeadlineError);
});

test("an ended invocation keeps its class across the wire", () => {
  const decoded = acrossTheWire(new PluginInvocationEndedError("plugin host: invocation ended"));

  expect(decoded).toBeInstanceOf(PluginInvocationEndedError);
  expect(decoded.name).toBe(PLUGIN_INVOCATION_ENDED);
});

test("a wire deadline whose bound is not a positive number is refused whole", () => {
  const wire = rpcError(new PluginHostDeadlineError("getVariables", HOST_FN_DEADLINE_MS));

  expect(parseRpcError({ ...wire, hostDeadline: { hostFunction: "getVariables", deadlineMs: 0 } })).toBeUndefined();
  expect(parseRpcError({ ...wire, hostDeadline: { hostFunction: 7, deadlineMs: HOST_FN_DEADLINE_MS } })).toBeUndefined();
  expect(parseRpcError(wire)).toEqual(wire);
});
