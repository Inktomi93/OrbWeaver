// infra/plugin-host/port — the Worker-local sandbox-runtime seam impl. `process-runtime.ts` exposes the
// `PluginHostPort` the composition root injects UP into `domain/plugin`; this file performs its guest work:
// boot a guest + install the membrane,
// run `main.js` under the invocation budget, collect its tool registrations, keep the instance RESIDENT, invoke
// a collected handler under the per-invocation budget, RETAIN every drained log line in the instance's bounded
// runtime ring (`readLog` — an operator's recent-activity view, in-memory and reset by a restart or a
// deactivate→activate cycle; NOT an audit log of record), tear it down. Infra imports ZERO domain
// (plugin-no-ambient): the returned object is STRUCTURALLY the domain's `PluginHostPort` (compose does the typed
// assignment) and names only `@orb/contracts` + the local skeleton.
//
// TWO log paths, one ring (the owner's "register plugin logs centrally" ask): (1) the per-instance
// `LogRing` is drained by every invocation AND — because a floated guest continuation logs in a post-settle
// pump, between invocations — picked up as RESIDUE by the next `invoke` (before it runs) and by every `readLog`
// (before it copies), so `plugin.getLog` tells the truth live; (2) every accepted line is ALSO mirrored at push
// time into the process pino stream tagged `{ plugin: <label> }` when the domain supplied a `label` (the
// manifest slug) — the file log and `/api/_debug/logs?q=<slug>` see it the moment the guest writes it, with no
// read in the path. An unlabelled instance (a snippet) mirrors nothing: its lines go back to the caller's REPL.
//
// `createInstance` consumes the membrane wiring (grants + the authority-agnostic `PluginBridge` + the invocation
// chat + the manifest `netHosts` allowlist) and `invoke` drives a resident guest handler — the FULL membrane
// host-fn CALL surface (chat.read / chat.variables.write / chat.surfaceQuickReply / chat.requestTurn /
// worldInfo.upsertEntry / imagery.generatePicture / global_vars / storage.{get,set,delete,list} /
// notifications.post / tools.register / transforms.register / events.on / net.fetch) + the resident-handler
// runtime are LIVE. `transforms.register` + `events.on` COLLECT a `PluginTransformRegistration` /
// `PluginEventSubscription` (the domain wires the band/apply/delivery/unregister); `net.fetch` performs the host
// fetch through the SSRF-guarded `safeFetch` pinned to `netHosts`. quick_reply, notifications, and
// storage.kv are COMPOSED — the bridge closes the pluginId/installer over those ops domain-side.

import { randomUUID } from "node:crypto";
import type {
  InvocationChat,
  PluginBridge,
  PluginCapability,
  PluginHandlerRef,
  PluginInstance,
  PluginInvokeArgs,
  PluginLogLevel,
  PluginLogView,
  SnippetResult,
} from "@orb/contracts/plugin";
import { DomainConflictError } from "@orb/kit/errors";
import type { Logger } from "#src/foundation/observability/contract/logging.ts";
import { createLogger, getLog } from "#src/foundation/observability/logger.ts";
import { createDetachedSupervision } from "#src/foundation/observability/tracing.ts";
import { createAdmission } from "./admission.ts";
import {
  EVENT_QUEUE_DEPTH,
  PLUGIN_LOCAL_RESIDENT_RUNTIME_MAX,
  PLUGIN_LOG_RING_CHARS,
  PLUGIN_LOG_RING_LINES,
  PLUGIN_SNIPPET_LIMITS,
  PLUGIN_SNIPPET_RUNTIME_MAX,
} from "./budgets.ts";
import type { CreateInstanceInputIn, CreateInstanceOutcomeOut, LocalPluginHostSeams, PluginHostSeamDeps } from "./contract/port.ts";
import { getPluginQuickJS } from "./module.ts";
import { PLUGIN_INVOCATION_ENDED } from "./process-protocol.ts";
import type { HostSeams, LogMirror } from "./realm.ts";
import { Sandbox } from "./sandbox.ts";

// The failure an invocation the host ended, at its settlement wall or its CPU window, throws. Its name is the host's,
// never the guest's, so the parent can strike it whatever refusal the command also met (D347).
function invocationEnded(message: string): Error {
  const ended = new Error(message);
  ended.name = PLUGIN_INVOCATION_ENDED;
  return ended;
}

// The failure an invocation its caller gave up on throws, whether the sandbox ended it or it never reached the guest.
// It carries no ended mark: the guest did not run away, and the domain judges a cancel by its caller's reason.
function invocationCancelled(): Error {
  return new Error("plugin host: invocation cancelled — its caller stopped waiting");
}

/** Parse a `[level] message` ring line back into a structured log view; the stamp is the activation clock. */
const LOG_LINE_RE = /^\[(info|warn|error)\]\s(.*)$/su;
function toLog(lines: readonly string[], at: number): PluginLogView[] {
  return lines.map((line) => {
    const match = LOG_LINE_RE.exec(line);
    const level = (match?.[1] ?? "info") as PluginLogLevel;
    return { level, message: match?.[2] ?? line, at };
  });
}

// PER-INSTANCE invoke SERIALIZATION (the untrusted-guest concurrency belt — closes a real race, not a phantom).
// One resident sandbox is a SINGLE shared QuickJSContext per plugin instance: the invocation-chat scope, the
// guest heap, and the host-call in-flight counter are ALL shared per instance. `invoke` mutates the shared
// scope (`setInvocationChat`) and then AWAITS into the guest — so two concurrent `invoke`s on the SAME resident
// interleave: A sets chatA and awaits, B then sets chatB while A's guest is mid-flight, and when A resumes and
// reads `chat.current()` (via the membrane's `resolveChat`) it sees chatB and writes into the wrong room. (The
// automation depth a child write stamps is not on this scope: it is read from the command's own authority lease,
// and the app re-checks it against the command it holds, so an interleave cannot re-base it.) REACHABLE: a single turn bursts several bus events → concurrent `fanOutToPluginSubscribers` →
// concurrent `sub.deliver` on the SAME subscriber → concurrent `invoke` on the SAME resident. All three invoke
// callers (tool-use, the D50 transform apply, the event fan-out) share the ONE resident sandbox, so ONE queue
// per instance is the single correct home. `runSnippet` (fresh disposed sandbox per call) + `createInstance`
// (activation, once) never share a resident, so they need no serialization.
//
// WHAT MAKES THE QUEUE ADVANCE (corrected — the earlier "each item rides cpuDeadlineMs" was FALSE): the
// interrupt handler preempts guest BYTECODE only, so a handler returning `new Promise(() => {})` never
// deadlined — `invokeHandler` never settled, `queueDepth` never decremented, and after EVENT_QUEUE_DEPTH such
// invokes the instance refused everything FOREVER while the row still said `enabled`. The bound that actually
// holds is the Sandbox's INVOCATION SETTLEMENT deadline (`cpuDeadlineMs + settleGraceMs`), which ends a hung
// invocation as `ok:false` → this `run` rejects → the `.finally` arms below advance the tail and decrement.
// A caller with a shorter deadline (a macro's share of its turn's resolve deadline) ends the invocation sooner
// through its cancel, the same way, so a stalled call holds its siblings only until its own caller gives up on it.
// The guest is left as the settlement wall leaves it: its handle dropped and its host-call deferreds disposed.
//
// The queue is a per-instance tail-promise chain: each invoke's `setInvocationChat`→`invokeHandler` pair runs
// to completion (fulfilment OR rejection OR deadline) before the next invoke on the SAME instance begins, so the
// shared scope is never mutated under a mid-flight guest. The chain advances in a `.finally` on both settle
// arms, so a rejected/deadlined invoke cannot wedge the tail (each item is bounded by `invokeHandler`'s
// SETTLEMENT deadline, so a hung guest ENDS and the queue advances). BOUNDED (a DoS
// backstop): at most `EVENT_QUEUE_DEPTH` invokes may be pending (queued or running) per instance — a hostile
// flood of concurrent deliveries must not unbounded-queue and pin the sandbox forever. The N+1 invoke is REFUSED
// with a CONTAINED typed error (never a process abort): the fire-and-forget `deliver` swallows it (the fan-out's
// `deliverIfVisible` try/catch is self-safe), and a tool/transform invoke that overflows surfaces the same
// contained error the registrar's run() already catches as `threw` (errors-as-data to the model).
interface Resident {
  readonly sandbox: Sandbox;
  /** Release the process-wide resident admission exactly once, after this sandbox is torn down. */
  readonly releaseAdmission: () => void;
  /** The RUNTIME log ring — the activation drain PLUS every later invocation's drain, oldest-first, bounded by
   *  `PLUGIN_LOG_RING_LINES` / `PLUGIN_LOG_RING_CHARS` and evicted from the FRONT. It is what `readLog` (and so
   *  `getPluginLog`) answers with, so a host can see what a plugin DID rather than only its activation banner.
   *  Before this it was a snapshot taken once at activation and every per-invocation drain was discarded.
   *  MUTABLE by construction; `readLog` hands back a COPY so a later invoke cannot mutate a prior read.
   *  IN-MEMORY, per instance, `ASSUMES(single-replica)` — see `PLUGIN_LOG_RING_LINES` for the honest posture. */
  readonly log: PluginLogView[];
  /** Retained UTF-16 code units across `log` — the volume half of the ring bound (a line bound alone lets
   *  16 KiB single-liners sit forever; the per-invocation `LogRing` clamp is what keeps ONE line under it). */
  chars: number;
  /** The per-instance invoke tail — the settle of the LAST-queued invoke's scope-set→run pair. The next invoke
   *  chains after it (serialized). Advances on fulfilment AND rejection (a rejected item never wedges the tail).
   *  MUTABLE: each `invoke` reassigns it to its own settle. */
  tail: Promise<void>;
  /** Invokes currently pending (queued OR running) on this instance. The `EVENT_QUEUE_DEPTH` overflow gate reads
   *  it BEFORE chaining; each invoke decrements it in the same `.finally` that advances the tail. */
  queueDepth: number;
  /** Set before deactivation aborts current work. Already-queued invokes see it and refuse before touching the
   *  shared realm; the final queue tail owns deferred teardown + admission release. */
  disposing: boolean;
}

/** The RESIDENT pool — held for an instance's whole enabled lifetime, released on activation failure or
 *  teardown. Reserved before the first await in `createInstance` (see above). */
const acquireResidentAdmission = createAdmission(PLUGIN_LOCAL_RESIDENT_RUNTIME_MAX);

/** The TRANSIENT snippet pool — one lease per `runSnippet` call, released after that call's sandbox is torn
 *  down. SEPARATE from the resident pool by design: the two lease lifetimes are incomparable, and sharing a
 *  counter would let long-lived residents starve the console permanently (`PLUGIN_SNIPPET_RUNTIME_MAX`). */
const acquireSnippetAdmission = createAdmission(PLUGIN_SNIPPET_RUNTIME_MAX);

/** Retire a sandbox that failed after it began activation. Guest failure ends the eval, not necessarily the
 *  host work it started: a fire-and-forget transactional write may ignore cancellation and remain in progress.
 *  Keep process admission owned until every actual host implementation settles, then tear down and release. */
async function retireFailedActivation(sandbox: Sandbox, releaseAdmission: () => void): Promise<void> {
  sandbox.cancelHostOperations();
  try {
    await sandbox.settleHostOperations();
  } finally {
    try {
      sandbox.dispose();
    } finally {
      releaseAdmission();
    }
  }
}

/** Append one invocation's drained log lines to a resident's runtime ring, then evict from the FRONT until both
 *  bounds hold again. Oldest-first eviction is the honest choice for "what did it just do?": the newest line is
 *  always present, and an activation banner is the first thing a busy plugin loses. Termination: every iteration
 *  removes one element and the loop is guarded on non-emptiness, so a single line larger than the whole char
 *  budget would empty the ring rather than spin (unreachable in practice — `LogRing` clamps one line to 16 KiB,
 *  well under `PLUGIN_LOG_RING_CHARS`). */
function retainLog(resident: Resident, lines: readonly string[], at: number): void {
  for (const line of toLog(lines, at)) {
    resident.log.push(line);
    resident.chars += line.message.length;
  }
  while (resident.log.length > 0 && (resident.log.length > PLUGIN_LOG_RING_LINES || resident.chars > PLUGIN_LOG_RING_CHARS)) {
    const evicted = resident.log.shift();
    resident.chars -= evicted === undefined ? 0 : evicted.message.length;
  }
}

/** One resident invocation: its handler, its arguments, the chat it runs in, and its caller's cancel. */
interface LocalInvocation {
  readonly handler: PluginHandlerRef;
  readonly argsJson: PluginInvokeArgs;
  readonly chat: InvocationChat | null;
  /** The caller giving up: it ends the guest call in the sandbox, or refuses it before the guest is touched while it
   *  waits behind another invocation, so the next one in the queue runs at once. */
  readonly cancel: AbortSignal;
}

// One invocation inside its serialized queue slot (see the SERIALIZATION note above).
async function runInSlot(resident: Resident, nowEpochMs: () => number, { handler, argsJson, chat, cancel }: LocalInvocation): Promise<string> {
  if (resident.disposing) {
    throw new Error("plugin host: invocation refused because the instance is disposing");
  }
  if (cancel.aborted) {
    throw invocationCancelled();
  }
  // The token is minted HERE, inside the serialized queue slot, and consumed on the very next line — so an
  // args builder always sees the handle of the scope this invoke just set, never a neighbour's (the
  // per-instance FIFO is what makes that true; see the SERIALIZATION note above).
  // RESIDUE FIRST: whatever a floated continuation logged since the last pickup is retained BEFORE
  // this invocation runs, so it reads in push order ahead of this run's own lines instead of being lost.
  // Inside the serialized slot on purpose — the same ring the guest is about to push into.
  // One clock read stamps both drains, taken before the guest runs, as activation does. A host call after the
  // invocation ends can be refused, and that refusal would replace an ended outcome and its strike (D347).
  const at = nowEpochMs();
  retainLog(resident, resident.sandbox.drainLog(), at);
  const chatHandle = resident.sandbox.setInvocationChat(chat);
  const outcome = await resident.sandbox.invokeHandler(handler, typeof argsJson === "string" ? argsJson : argsJson(chatHandle), cancel);
  // RETAIN this invocation's drained lines (both arms — a crashing handler's last words are the ones an
  // operator most wants).
  retainLog(resident, outcome.logs, at);
  if (!outcome.ok && outcome.cancelled === true) {
    throw invocationCancelled();
  }
  if (!outcome.ok) {
    // A handler throw/deadline is contained data; the domain's crash policy classifies it. Re-throw
    // so the registrar's run() catches it as `threw` (errors-as-data to the model).
    throw outcome.ended === true ? invocationEnded(outcome.error.message) : new Error(outcome.error.message);
  }
  return outcome.value;
}

/** The push-time tap into the ONE pino stream (file log + the `/api/_debug/logs` ring) for a labelled instance:
 *  the guest's `info`/`warn`/`error` are pino's own level names, so the line lands at the level the guest chose,
 *  tagged `plugin` for `?q=` filtering. `getLog(log)` resolves the request-scoped child when the push happens inside
 *  a request (a tool call) and the Worker root's logger when it happens in a detached pump (a float) — both the same
 *  stream. */
function centralLogMirror(label: string | undefined, mirrorLog: PluginHostSeamDeps["mirrorLog"], log: Logger): LogMirror {
  return {
    mirror: (level, message): void => {
      if (mirrorLog === undefined && label !== undefined) {
        getLog(log)[level]({ plugin: label }, message);
        return;
      }
      mirrorLog?.(label ?? "", level, message);
    },
  };
}

/** The `Sandbox.create` options for a RESIDENT instance: the membrane wiring and the central-log mirror iff the
 *  domain supplied a `label` (absent ⇒ no mirror, never an invented tag). No `limits`: a resident always runs under
 *  `PLUGIN_RESIDENT_LIMITS`, which no activation input can widen. */
function residentSandboxOptions(
  input: CreateInstanceInputIn,
  grants: ReadonlySet<PluginCapability>,
  seams: LocalPluginHostSeams,
  log: Logger,
): Parameters<typeof Sandbox.create>[1] {
  const { mirrorLog, netEgress, spanReport, currentCascadeDepth, currentAutomationDepth } = seams;
  return {
    membrane: { grants, bridge: input.bridge, netEgress, log, currentCascadeDepth, currentAutomationDepth },
    ...(input.label !== undefined || mirrorLog !== undefined ? { logMirror: centralLogMirror(input.label, mirrorLog, log) } : {}),
    ...(spanReport === undefined ? {} : { spanReport }),
  };
}

/** Build one Worker-local runtime. One `QuickJSWASMModule` is loaded lazily by `Sandbox.create`; the broker
 *  assigns one guest to this Worker so terminating it reclaims the module's linear-memory high-water mark. */
export function createLocalPluginHost(seams: LocalPluginHostSeams): {
  readonly createInstance: (input: CreateInstanceInputIn) => Promise<CreateInstanceOutcomeOut>;
  readonly invoke: (instance: PluginInstance, invocation: LocalInvocation) => Promise<string>;
  readonly runSnippet: (input: {
    readonly code: string;
    readonly grants: readonly PluginCapability[];
    readonly bridge: PluginBridge;
    readonly chat: InvocationChat;
  }) => Promise<SnippetResult>;
  readonly readLog: (instance: PluginInstance) => readonly PluginLogView[];
  readonly dispose: (instance: PluginInstance) => void;
} {
  // This Worker's root: the app's logger cannot cross the process, so the Worker builds its own from its record; no debug surface reads it.
  const log = createLogger(seams.logLevel, null);
  // The Worker's spans reach no debug surface either.
  const { superviseDetached } = createDetachedSupervision(log, null);
  const runtimes = new Map<PluginInstance, Resident>();
  const hostSeams: HostSeams = { nowEpochMs: seams.nowEpochMs, nextRandom: seams.nextRandom, mintId: seams.mintId };

  return {
    createInstance: async (input): Promise<CreateInstanceOutcomeOut> => {
      const releaseAdmission = acquireResidentAdmission();
      if (releaseAdmission === null) {
        return {
          ok: false,
          error: `plugin host: local resident runtime capacity (${PLUGIN_LOCAL_RESIDENT_RUNTIME_MAX}) exhausted — activation refused`,
          log: [],
        };
      }
      let sandbox: Sandbox | undefined;
      try {
        // Keep the WASM-module load failure surface here rather than mid-eval.
        await getPluginQuickJS();
        const grants = new Set(input.grants);
        sandbox = await Sandbox.create(hostSeams, residentSandboxOptions(input, grants, seams, log));
        // The activation run's chat scope (the membrane resolves `current()` against it); `null` for an installed
        // plugin's registration-only `main.js`.
        sandbox.setInvocationChat(input.chat);
        const at = seams.nowEpochMs();
        const outcome = await sandbox.evalGuest(input.mainJs);
        if (!outcome.ok) {
          const failedSandbox = sandbox;
          sandbox = undefined;
          await retireFailedActivation(failedSandbox, releaseAdmission);
          return { ok: false, error: outcome.error.message, log: toLog(outcome.logs, at), ...(outcome.ended === true ? { ended: true } : {}) };
        }
        await sandbox.settleActivationJobs();
        // The collected tool + transform + event registrations — the domain hands each to its runtime
        // registrar (tools → tool-use registry; transforms → the shared prompt-transform registry, band-assigned
        // domain-side; events → the automation plugin-subscriber fan-out).
        const instance: PluginInstance = {
          tools: [...sandbox.collectedTools],
          transforms: [...sandbox.collectedTransforms],
          events: [...sandbox.collectedEvents],
          pubsub: [...sandbox.collectedPubsub],
          surfaces: [...sandbox.collectedSurfaces],
          commands: [...sandbox.collectedCommands],
          displayTransforms: [...sandbox.collectedDisplayTransforms],
          macros: [...sandbox.collectedMacros],
        };
        const resident: Resident = { sandbox, releaseAdmission, log: [], chars: 0, tail: Promise.resolve(), queueDepth: 0, disposing: false };
        retainLog(resident, outcome.logs, at);
        runtimes.set(instance, resident);
        return { ok: true, instance };
      } catch (error) {
        if (sandbox === undefined) {
          releaseAdmission();
        } else {
          await retireFailedActivation(sandbox, releaseAdmission);
        }
        throw error;
      }
    },

    invoke: async (instance, invocation): Promise<string> => {
      const resident = runtimes.get(instance);
      if (resident === undefined) {
        throw new Error("plugin host: invoke on an unknown/disposed instance");
      }
      // BOUNDED FIFO overflow gate — read BEFORE chaining onto the tail (the flood backstop). A hostile burst of
      // concurrent deliveries must not unbounded-queue and pin the sandbox; the N+1 pending invoke is a CONTAINED
      // typed refusal (the fan-out's deliver swallows it; a tool/transform invoke surfaces it as `threw`).
      if (resident.queueDepth >= EVENT_QUEUE_DEPTH) {
        throw new Error(`plugin host: invoke queue full (>${EVENT_QUEUE_DEPTH} pending) — invocation refused`);
      }
      resident.queueDepth += 1;
      // Chain this invoke's scope-set→run pair AFTER the previous invoke settles, so `setInvocationChat` never
      // mutates the shared scope while a prior guest is mid-flight. `.then` runs the pair whether the prior invoke
      // FULFILLED or REJECTED (the tail catches its own rejection below, so a prior failure never poisons the
      // chain). The result promise this call returns is the run's own settle, NOT the shared tail.
      const run = resident.tail.then(() => runInSlot(resident, seams.nowEpochMs, invocation));
      // Advance the tail on BOTH settle arms (a rejected/deadlined invoke cannot wedge the chain). The tail is a
      // `void`-typed barrier that never rejects — it swallows this run's outcome so the NEXT invoke's `.then`
      // always fires; the caller's own `run` promise still carries the real result/rejection.
      // the tail is a void barrier that must never reject, or one failed invoke wedges the chain for later ones; the caller receives the real outcome from `return await run` on the next lines. Ends if the tail becomes the only reader of `run`.
      // The next invoke starts on a later macrotask, after every microtask of this one has run: a broker Worker posts
      // this invoke's answer in those microtasks, and the broker charges guest spans to the oldest command it has not
      // seen answered, so starting sooner would charge the next invoke's first span to this one (D347).
      resident.tail = run
        .then(
          () => {
            resident.queueDepth -= 1;
          },
          () => {
            resident.queueDepth -= 1;
          },
        )
        .then(() => new Promise<void>((resolve) => setImmediate(resolve)));
      return await run;
    },

    runSnippet: async (input): Promise<SnippetResult> => {
      // A transient one-shot: fresh instance, the 5 s snippet wall, run once as the caller, dispose —
      // NEVER resident (no registry entry, no `invoke` reachable after). `events`/`tools`/`transforms`
      // registration is refused by the SAME capability gate (the snippet profile omits those grants).
      // PROCESS ADMISSION FIRST — before the WASM module load and before any context is minted. A snippet
      // mints the same 32 MiB context an activation does, and the domain's `SnippetGate` bounds one USER's
      // concurrency, not the process's: without this lease, N members multiplied straight through the
      // ceiling `createInstance` holds. Its own pool, never the residents' — see `PLUGIN_SNIPPET_RUNTIME_MAX`.
      const releaseAdmission = acquireSnippetAdmission();
      if (releaseAdmission === null) {
        // A THROW, not a `SnippetResult`: the run never started, and every field of that shape (`logLines`,
        // `errorKind: parse|runtime`) is a statement about a run that DID. `DomainConflictError` maps to
        // CONFLICT at the transport ladder — the same retryable-the-moment-a-slot-frees class the domain's
        // per-user `PluginSnippetBusyError` already uses, so the console surfaces it through the path it
        // already has. `@orb/kit` is DOWN the cake; infra names no domain here.
        throw new DomainConflictError(`the plugin host is running its maximum of ${PLUGIN_SNIPPET_RUNTIME_MAX} snippets — wait a moment and run it again`);
      }
      try {
        await getPluginQuickJS();
        // SCOPE-OWNED (`using`): a snippet sandbox is never resident, so its teardown IS "end of this block" —
        // the Sandbox's `[Symbol.dispose]` is the `finally` that used to be here. It also now covers the
        // previously UNCOVERED window between create and the `try` (`setInvocationChat` throwing leaked the
        // whole context). The admission release sits in the `finally` of the ENCLOSING try on purpose: a
        // `using` disposes at the end of ITS block, which is this `try`, so the lease is returned strictly
        // AFTER the context it accounts for is gone — never while a torn-down-but-not-yet-freed one lingers.
        using sandbox = await Sandbox.create(hostSeams, {
          // A snippet has no manifest, so its profile omits net.fetch; the forwarded egress is never reached.
          membrane: {
            grants: new Set(input.grants),
            bridge: input.bridge,
            netEgress: seams.netEgress,
            log,
            currentCascadeDepth: seams.currentCascadeDepth,
            currentAutomationDepth: seams.currentAutomationDepth,
          },
          limits: PLUGIN_SNIPPET_LIMITS,
          ...(seams.spanReport === undefined ? {} : { spanReport: seams.spanReport }),
        });
        sandbox.setInvocationChat(input.chat);
        const outcome = await sandbox.evalGuest(input.code);
        if (outcome.ok) {
          return { logLines: outcome.logs };
        }
        // A "parse" outcome means the guest source never started executing — a QuickJS `SyntaxError` caught
        // synchronously before the first job pump (`Sandbox.runToSettlement`'s `result.error` branch). Anything
        // else threw or hit the wall MID-run, which is a genuinely different fact for the console to report.
        const errorKind: "parse" | "runtime" = outcome.error.name === "SyntaxError" ? "parse" : "runtime";
        return {
          logLines: outcome.logs,
          error: outcome.error.message,
          errorKind,
          ...(outcome.error.line === undefined ? {} : { errorLine: outcome.error.line }),
        };
      } finally {
        releaseAdmission();
      }
    },

    // A COPY, not the live ring: the ring is mutated by every later invoke, and a caller holding the array
    // would silently watch its "snapshot" change under it (the domain's `getPluginLog` slices this result).
    // The residue pickup FIRST: the lines a float logged since the last pickup are retained here, so the
    // read surfaces them with no later invocation needed. Stamped at pickup (the ring's `at` was always the
    // drain clock, never the push clock — unchanged posture). A read racing a mid-flight invocation may retain
    // that invocation's so-far lines itself; its outcome then carries only the rest — same resident ring either
    // way, no loss and no duplication (drains are synchronous and destructive).
    readLog: (instance): readonly PluginLogView[] => {
      const resident = runtimes.get(instance);
      if (resident === undefined) {
        return [];
      }
      retainLog(resident, resident.sandbox.drainLog(), seams.nowEpochMs());
      return [...resident.log];
    },

    dispose: (instance): void => {
      const resident = runtimes.get(instance);
      if (resident === undefined) {
        return;
      }
      resident.disposing = true;
      runtimes.delete(instance);
      resident.sandbox.cancelHostOperations();
      const finish = (): void => {
        try {
          resident.sandbox.dispose();
        } finally {
          resident.releaseAdmission();
        }
      };
      if (resident.queueDepth === 0 && resident.sandbox.pendingHostOperations === 0) {
        finish();
        return;
      }
      // Do not tear QuickJS down underneath an active `resolvePromise`: cancellation lets the running invoke
      // reject through the normal guest-promise path, queued invokes refuse on `disposing`, then the final tail
      // releases the context and admission. The detached join is supervised so cleanup failure is observable.
      superviseDetached(`plugin-host:dispose:${randomUUID()}`, "plugin.host.dispose", {}, () =>
        // `.finally(finish)` runs cleanup on BOTH settle arms (exactly once — teardown always happens) AND
        // propagates a `settleHostOperations()` rejection through to `superviseDetached`, so a real cleanup
        // failure reaches the trace/log sink. `.then(finish, finish)` would swallow the rejection (finish
        // returns void, resolving the supervised promise), making the "cleanup failure is observable" claim above
        // false.
        resident.tail.then(() => resident.sandbox.settleHostOperations()).finally(finish),
      );
    },
  };
}
