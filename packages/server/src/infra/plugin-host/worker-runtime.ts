// infra/plugin-host/worker-runtime — one isolated guest runtime and its broker bridge.
// ASSUMES(single-replica): pending calls are promises owned by this Worker; multi-replica coordination belongs
// at the broker's DB-backed runtime lease and command queue, never inside a Worker-local promise table.

import { AsyncLocalStorage } from "node:async_hooks";
import process from "node:process";
import type { MessagePort } from "node:worker_threads";
import { parentPort, workerData } from "node:worker_threads";
import type { InvocationChat, PluginHandlerRef, PluginInstance, PluginInvocationLiveness, PluginInvokeArgs } from "@orb/contracts/plugin";
import { z } from "zod";
import { createRemoteBridge, createRemoteNetEgress } from "./bridge-rpc.ts";
import { PLUGIN_AUTHORITY_TAIL_MS } from "./budgets.ts";
import type { CpuSpanReport, CreateInstanceInputIn, LocalPluginHostSeams } from "./contract/port.ts";
import type { BrokerWorkerMessage, PluginBridgeOperation, PluginSyncOperation, RpcError, WorkerBrokerMessage } from "./contract/process-protocol.ts";
import { createLocalPluginHost } from "./port.ts";
import {
  decodeProcessValue,
  fromRpcError,
  PLUGIN_HOST_UNAVAILABLE,
  parseRpcError,
  rpcError,
  SPAN_CLOSED_TOTAL_SLOT,
  SPAN_SEQUENCE_SLOT,
  SPAN_WINDOW_SLOT,
} from "./process-protocol.ts";
import { createSyncChannel } from "./sync-channel.ts";

const INT32_MAX = 2_147_483_647;

interface WorkerIdentity {
  readonly runtimeId: string;
  readonly logLevel: LocalPluginHostSeams["logLevel"];
  /** The span slots this Worker shares with its broker (`SPAN_SLOTS_BYTES`). */
  readonly spans: SharedArrayBuffer;
}

interface InvokeCommandValue {
  readonly handler: PluginHandlerRef;
  readonly argsJson: string | { readonly builderId: string };
  readonly chat: InvocationChat | null;
  /** How many cascade levels deep the invocation runs; every other command runs at 0. */
  readonly cascadeDepth: number;
  /** The rule-cascade depth the invocation runs at; every other command is a root at 0. */
  readonly automationDepth: number;
}

interface SnippetCommandValue {
  readonly code: string;
  readonly grants: CreateInstanceInputIn["grants"];
  readonly chat: Parameters<ReturnType<typeof createLocalPluginHost>["runSnippet"]>[0]["chat"];
}

function requireParentPort(): MessagePort {
  if (parentPort === null) {
    throw new Error("plugin broker worker: missing parent port");
  }
  return parentPort;
}

const port = requireParentPort();

// The permission model does not inherit to a Worker started with `execArgv: []`, so code in this Worker could start
// one with no grants and read the filesystem through it. Drop this Worker's permission to start Workers before any
// guest code loads. Defense in depth only: the QuickJS WASM sandbox is the plugin boundary (finding 4 in
// `docs/law/container-deployment-security.md`). `@types/node` declares `process.permission` always present and
// `drop` as required; at runtime permission is absent without `--permission`, and `drop` exists from Node 26.3.0.
function runtimePermission(): (Omit<typeof process.permission, "drop"> & Partial<Pick<typeof process.permission, "drop">>) | undefined {
  return process.permission;
}
const permission = runtimePermission();
permission?.drop?.("worker");
// Fail closed: a Node without `drop` would leave the permission in place. Throwing here ends the Worker before any
// guest code runs, and the broker's exit handler fails the runtime.
if (permission?.has("worker") === true) {
  throw new Error("plugin broker worker: could not drop the permission to start Workers");
}

const identity = workerData as WorkerIdentity;

// The broker reads these slots from its own thread, which a stuck span cannot block: a span still open past its window,
// or spans summed past the budget of the command they serve, by `PLUGIN_WORKER_OVERRUN_MAX_MS` end this Worker (D347).
// The window is stored before the sequence, so a broker that sees a new sequence reads that span's window; the closed
// total is stored before the sequence clears, so no span's time is missed between the two.
const spans = new Int32Array(identity.spans);
let spanSequence = 0;
let closedTotalMs = 0;
const spanReport: CpuSpanReport = {
  opened: (windowMs) => {
    spanSequence = spanSequence === INT32_MAX ? 1 : spanSequence + 1;
    Atomics.store(spans, SPAN_WINDOW_SLOT, Math.min(windowMs, INT32_MAX));
    Atomics.store(spans, SPAN_SEQUENCE_SLOT, spanSequence);
  },
  closed: (spentMs) => {
    // Summed exactly and stored whole: rounding each span up would count a chain of thousands of sub-millisecond spans
    // as seconds. The store wraps the total to an Int32, which the broker reads across one wrap.
    closedTotalMs += spentMs;
    Atomics.store(spans, SPAN_CLOSED_TOTAL_SLOT, Math.trunc(closedTotalMs));
    Atomics.store(spans, SPAN_SEQUENCE_SLOT, 0);
  },
};
const commandAuthority = new AsyncLocalStorage<string>();
let nextRequest = 0;
interface PendingBridgeCall {
  readonly authorityId: string;
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
  unsubscribe?: () => void;
}
const pending = new Map<string, PendingBridgeCall>();

// A command authority stays live in the parent until this Worker can no longer post a bridge call under it:
// the command has completed and every call posted under it has settled, or the fixed tail after completion
// has expired. Guest bytecode runs only inside a command or in the job pump a settlement triggers, so a guest
// continuation resumed by a late host result still reaches the parent under the authority it inherited. The
// tail is the bound: a chain that re-arms `pendingCalls` on every settlement never idles, so idleness alone
// would keep the command's frozen phase and chat alive forever. The parent enforces the same tail itself.
interface AuthorityLease {
  pendingCalls: number;
  commandDone: boolean;
  tail: ReturnType<typeof setTimeout> | undefined;
  /** The first host refusal one of the command's own calls met while the command ran; its answer carries it. */
  refusal: RpcError | undefined;
  /** How many cascade levels deep the command runs, which every call posted under its authority answers for. */
  cascadeDepth: number;
  /** The rule-cascade depth the command runs at, which every child write posted under its authority stamps + 1. */
  automationDepth: number;
}
const authorityLeases = new Map<string, AuthorityLease>();
// Each running or queued invoke command's cancel, keyed by command id: its caller's `cancel-command` ends that
// invocation in the sandbox, or refuses it before the guest is touched when it is still queued behind another.
const invokeCancels = new Map<string, AbortController>();

function post(message: WorkerBrokerMessage): void {
  port.postMessage(message);
}

function openLease(authorityId: string): AuthorityLease {
  const lease = authorityLeases.getOrInsertComputed(authorityId, () => ({
    pendingCalls: 0,
    commandDone: false,
    tail: undefined,
    refusal: undefined,
    cascadeDepth: 0,
    automationDepth: 0,
  }));
  return lease;
}

// A refusal the app raises it records itself; one raised past it, by a full channel the broker or the watchdog relays,
// or by a timeout, only this Worker sees. Either way it reaches here only as a broker frame or this Worker's own timeout,
// so only host code writes the record and guest code cannot forge one. A call that settles after its command answered
// records nothing, so a refusal never excuses another command.
function recordRefusal(authorityId: string, error: RpcError | undefined): void {
  const lease = authorityLeases.get(authorityId);
  if (error?.name === PLUGIN_HOST_UNAVAILABLE && lease !== undefined && !lease.commandDone && lease.refusal === undefined) {
    lease.refusal = error;
  }
}

function releaseAuthority(authorityId: string): void {
  const lease = authorityLeases.get(authorityId);
  if (lease === undefined) {
    return;
  }
  clearTimeout(lease.tail);
  authorityLeases.delete(authorityId);
  post({ kind: "authority-released", authorityId });
}

function releaseAuthorityIfIdle(authorityId: string): void {
  const lease = authorityLeases.get(authorityId);
  if (lease === undefined || !lease.commandDone || lease.pendingCalls > 0) {
    return;
  }
  releaseAuthority(authorityId);
}

// The idle check waits one macrotask: the job pump this settlement triggers runs in the same microtask flush
// and posts its follow-on calls first, so a release can never overtake a call posted under the same authority.
function settleBridgeCall(id: string): PendingBridgeCall | undefined {
  const request = pending.get(id);
  if (request !== undefined) {
    pending.delete(id);
    request.unsubscribe?.();
    const lease = authorityLeases.get(request.authorityId);
    if (lease !== undefined) {
      lease.pendingCalls -= 1;
    }
    setImmediate(() => releaseAuthorityIfIdle(request.authorityId));
  }
  return request;
}

function completeCommand(authorityId: string, response: Extract<WorkerBrokerMessage, { readonly kind: "response" }>): void {
  const lease = openLease(authorityId);
  post(lease.refusal === undefined ? response : { ...response, refusal: lease.refusal });
  lease.commandDone = true;
  if (lease.pendingCalls === 0) {
    releaseAuthority(authorityId);
    return;
  }
  lease.tail = setTimeout(() => releaseAuthority(authorityId), PLUGIN_AUTHORITY_TAIL_MS);
  lease.tail.unref();
}

function callAsync(operation: PluginBridgeOperation, args: readonly unknown[], liveness?: PluginInvocationLiveness): Promise<unknown> {
  const authorityId = commandAuthority.getStore();
  if (authorityId === undefined) {
    return Promise.reject(new Error("plugin broker worker: bridge call escaped its command authority"));
  }
  const id = `${identity.runtimeId}:bridge:${nextRequest++}`;
  return new Promise((resolve, reject) => {
    const request: PendingBridgeCall = { authorityId, resolve, reject };
    pending.set(id, request);
    // A call posted after the lease expired is not counted: the parent refuses it as stale.
    const lease = authorityLeases.get(authorityId);
    if (lease !== undefined) {
      lease.pendingCalls += 1;
    }
    const unsubscribe = liveness?.onAbort(() => {
      const active = settleBridgeCall(id);
      if (active === undefined) {
        return;
      }
      post({ kind: "bridge-cancel", id });
      const error = new Error("plugin bridge call cancelled with its invocation");
      error.name = "AbortError";
      active.reject(error);
    });
    if (unsubscribe !== undefined) {
      request.unsubscribe = unsubscribe;
    }
    if (!pending.has(id)) {
      unsubscribe?.();
      return;
    }
    post({ kind: "bridge", id, authorityId, operation, args });
  });
}

const syncReplySchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), value: z.unknown() }).strip(),
  z.object({ ok: z.literal(false), error: z.unknown() }).strip(),
]);
const syncNumberSchema = z.number();
const syncStringSchema = z.string();

const syncChannel = createSyncChannel();

function callSync(operation: PluginSyncOperation, args: readonly unknown[]): unknown {
  const authorityId = commandAuthority.getStore();
  if (authorityId === undefined) {
    throw new Error("plugin broker worker: synchronous bridge call escaped its command authority");
  }
  const answer = syncChannel.call(({ control, result }) => post({ kind: "sync-bridge", authorityId, operation, args, control, result }));
  if (answer.kind === "timed-out") {
    const timedOut: RpcError = { name: PLUGIN_HOST_UNAVAILABLE, message: `plugin broker: synchronous ${operation} timed out` };
    recordRefusal(authorityId, timedOut);
    throw fromRpcError(timedOut, timedOut.message);
  }
  const response = syncReplySchema.parse(decodeProcessValue(JSON.parse(answer.text)));
  if (!response.ok) {
    const error = parseRpcError(response.error);
    recordRefusal(authorityId, error);
    throw fromRpcError(error, `plugin broker: synchronous ${operation} failed`);
  }
  return response.value;
}

// The lease of the command whose host call is running: a continuation answers for its own command, not the latest.
function commandLease(): AuthorityLease {
  const lease = authorityLeases.get(commandAuthority.getStore() ?? "");
  if (lease === undefined) {
    throw new Error("plugin broker worker: a host call escaped its command authority");
  }
  return lease;
}

const bridge = createRemoteBridge(callAsync);
const host = createLocalPluginHost({
  nowEpochMs: () => syncNumberSchema.parse(callSync("seam.nowEpochMs", [])),
  nextRandom: () => syncNumberSchema.parse(callSync("seam.nextRandom", [])),
  mintId: () => syncStringSchema.parse(callSync("seam.mintId", [])),
  mirrorLog: (label, level, message) => post({ kind: "log", label, level, message }),
  netEgress: createRemoteNetEgress(callAsync),
  logLevel: identity.logLevel,
  spanReport,
  currentCascadeDepth: () => commandLease().cascadeDepth,
  currentAutomationDepth: () => commandLease().automationDepth,
});

let instance: PluginInstance | undefined;

async function run(message: Extract<BrokerWorkerMessage, { readonly kind: "command" }>, cancel: AbortSignal): Promise<unknown> {
  if (message.operation === "create") {
    if (instance !== undefined) {
      throw new Error("plugin broker worker: runtime already activated");
    }
    const input = message.value as Omit<CreateInstanceInputIn, "bridge">;
    const outcome = await host.createInstance({ ...input, bridge });
    if (outcome.ok) {
      instance = outcome.instance;
    }
    return outcome;
  }
  if (message.operation === "invoke") {
    if (instance === undefined) {
      throw new Error("plugin broker worker: invoke on inactive runtime");
    }
    const input = message.value as InvokeCommandValue;
    const argsSource = input.argsJson;
    const argsJson: PluginInvokeArgs =
      typeof argsSource === "string" ? argsSource : (chatHandle): string => syncStringSchema.parse(callSync("invokeArgs", [argsSource.builderId, chatHandle]));
    return await host.invoke(instance, { handler: input.handler, argsJson, chat: input.chat, cancel });
  }
  if (message.operation === "snippet") {
    const input = message.value as SnippetCommandValue;
    return await host.runSnippet({ ...input, bridge });
  }
  if (instance !== undefined) {
    host.dispose(instance);
    instance = undefined;
  }
  return null;
}

port.on("message", (message: BrokerWorkerMessage) => {
  if (message.kind === "bridge-result") {
    const request = settleBridgeCall(message.id);
    if (request === undefined) {
      return;
    }
    if (message.ok) {
      request.resolve(message.value);
    } else {
      recordRefusal(request.authorityId, message.error);
      request.reject(fromRpcError(message.error, "plugin bridge call failed"));
    }
    return;
  }
  if (message.kind === "bridge-cancel") {
    const request = settleBridgeCall(message.id);
    if (request !== undefined) {
      request.reject(new Error("plugin broker: parent cancelled the bridge call"));
    }
    return;
  }
  if (message.kind === "cancel-command") {
    invokeCancels.get(message.id)?.abort();
    return;
  }
  const lease = openLease(message.authorityId);
  const invoked = message.operation === "invoke" ? (message.value as InvokeCommandValue) : undefined;
  lease.cascadeDepth = invoked?.cascadeDepth ?? 0;
  lease.automationDepth = invoked?.automationDepth ?? 0;
  const cancel = new AbortController();
  if (invoked !== undefined) {
    invokeCancels.set(message.id, cancel);
  }
  // a command rejection is posted to the broker as a response with the same command id and rpcError(error), which the parent rejects through handleResponse. Ends if the error response stops carrying the rejection.
  void commandAuthority
    .run(message.authorityId, () => run(message, cancel.signal))
    .finally(() => invokeCancels.delete(message.id))
    .then(
      (value) => completeCommand(message.authorityId, { kind: "response", id: message.id, ok: true, value }),
      (error) => completeCommand(message.authorityId, { kind: "response", id: message.id, ok: false, error: rpcError(error) }),
    );
});

post({ kind: "ready" });
