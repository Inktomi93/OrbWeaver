// Dispatch is a typed lookup: the backend of the request's wire, then the method its type says that backend has. The
// connection's wire address was built once at resolve, so nothing here asks which wire or api it holds.
// `runTask` is the one seam every task crosses, so it opens the provider span (wire time is timed once) and flattens the
// caller's abort signal: a cancellation whose reason merely contains "timeout" would otherwise classify as a retryable
// server fault and be re-run.

import type { Task, Wire } from "@orb/contracts/inference";
import { flattenAbortSignal } from "#backends/http";
import type { Backend, BackendFn, BackendRegistry, MethodOfEvery, MethodRequest, MethodResult, WireMethods } from "../contract/backend.ts";
import { ProviderError } from "../contract/errors.ts";
import type { Resolved } from "../contract/resolved.ts";
import type { SpanAttrs, SpanFn } from "../contract/runtime.ts";
import { unwiredWireMessage } from "./dispatch-copy.ts";

/** Look up a wired backend, or fail closed: a task resolving to an unwired wire is an operator error (a missing
 *  composition-root wire, a runtime that did not resolve), never a silent default. */
export function requireBackend<W extends Wire>(registry: BackendRegistry, wire: W, task: Task | WireMethods[Wire]): Backend<W> {
  const backend = registry[wire];
  if (backend === undefined) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: unwiredWireMessage(wire, task) });
  }
  return backend;
}

/** Method `method` of wire `wire`'s backend: its type proves the backend implements it, on every wire a union `W` names. */
export function backendMethod<W extends Wire, M extends WireMethods[W]>(registry: BackendRegistry, wire: W, method: M & MethodOfEvery<W>): BackendFn<W, M> {
  const key: M = method;
  return requireBackend(registry, wire, key)[key];
}

function connectionAttrs(connection: Resolved): SpanAttrs {
  return {
    "provider.wire": connection.wire,
    "provider.id": connection.providerId,
    "provider.model": connection.model,
    ...(connection.api !== null ? { "provider.api": connection.api } : {}),
  };
}

/** Run a task's method on the backend of its request's own connection wire, inside a `provider.<task>` span with the
 *  caller's signal flattened. The dispatch and the span read the request's connection, so no second connection can
 *  name another backend. */
export function runTask<W extends Wire, M extends WireMethods[W]>(args: {
  readonly span: SpanFn;
  readonly registry: BackendRegistry;
  readonly task: Task;
  readonly method: M & MethodOfEvery<W>;
  readonly signal: AbortSignal;
  readonly req: MethodRequest<W, M> & { readonly connection: Resolved & { readonly wire: W } };
}): Promise<MethodResult<M>> {
  const { connection } = args.req;
  const method: M = args.method;
  // The refusal names the task the caller asked for, not the backend method that serves it.
  const run: BackendFn<W, M> = requireBackend(args.registry, connection.wire, args.task)[method];
  const attrs: SpanAttrs = { "provider.task": args.task, ...connectionAttrs(connection) };
  const flat = flattenAbortSignal(args.signal);
  const req = { ...args.req, signal: flat.signal };
  return args.span(`provider.${args.task}`, () => run(req), attrs).finally(flat.dispose);
}
