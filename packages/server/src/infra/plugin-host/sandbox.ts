import type { InvocationChat, PluginBridge } from "@orb/contracts/plugin";
import { PLUGIN_LOG_LINES_MAX } from "@orb/contracts/plugin";
import { brandedId } from "@orb/kit/ids";
// The Sandbox — one guest instance = one QuickJSContext (own globals, own memory cap, own interrupt budget).
// It provides the skeleton (boot/teardown, injected-seam realm, per-invocation DoS budget, the async promise
// bridge) and the MEMBRANE: the capability-gated host-fn call surface (membrane.ts),
// the invocation-chat-context (a mutable per-invocation `InvocationChat` + its host-minted opaque token), and
// the RESIDENT-HANDLER runtime — `main.js` registers guest tool callbacks at activation; the Sandbox keeps each
// live handler HANDLE (keyed by a minted ref), and `invokeHandler` calls it under the per-invocation budget.
//
// TWO invocation bounds, do NOT conflate them: the QuickJS interrupt handler bounds guest BYTECODE
// (`cpuDeadlineMs`), and the SETTLEMENT deadline bounds the INVOCATION in real time
// (`cpuDeadlineMs + settleGraceMs`). Only the second can end a guest that has STOPPED executing bytecode —
// `new Promise(() => {})`, an await that never resumes — which the interrupt is structurally blind to. On
// expiry the invocation returns `PluginInvocationEnded` and the hung guest is left INERT (see `endInvocation`).
//
// The BYTECODE bound is not invocation-scoped: it is a context-lifetime interrupt over a mutable window
// (`cpu-guard.ts`), because guest bytecode also runs in the POST-invocation job pumps and settlements. Every call
// into the realm runs inside a span (D346): `runToSettlement` opens the invocation's account and its spans, and a
// pump or settlement outside an invocation opens a span of its own. A pump that executed guest code with no handler
// installed is a whole-process DoS.
//
// Ownership discipline (the sharp edge quickjs-emscripten demands): EVERY handle the host mints must be
// disposed. Per-invocation handles are disposed at end-of-invocation, and quickjs aborts `dispose()` on a leaked
// handle; the realm/handler handles live for the sandbox lifetime and die with `dispose()`.

import { randomUUID } from "node:crypto";
import type {
  PluginCapability,
  PluginCommandRegistration,
  PluginDisplayTransformRegistration,
  PluginEventSubscription,
  PluginHandlerRef,
  PluginMacroRegistration,
  PluginPubsubSubscription,
  PluginSurfaceRegistration,
  PluginToolRegistration,
  PluginTransformAnswer,
  PluginTransformRegistration,
} from "@orb/contracts/plugin";
import type { QuickJSContext, QuickJSDeferredPromise, QuickJSHandle, QuickJSWASMModule, VmCallResult } from "quickjs-emscripten-core";
import type { PluginBudgets } from "./budgets.ts";
import { GUEST_MAX_STACK_BYTES, PLUGIN_INVOKE_ARGS_MAX_BYTES, PLUGIN_RESIDENT_LIMITS, settlementWallMs } from "./budgets.ts";
import type { PluginNetEgress } from "./contract/net-egress.ts";
import type { CpuSpanReport } from "./contract/port.ts";
import type { HostDeadline } from "./contract/process-protocol.ts";
import { installCpuGuard, openCpuInvocation, openCpuWindow, pumpGuestJobs, releaseParkedSettlements } from "./cpu-guard.ts";
import type { GuestMarshal } from "./marshal.ts";
import { createGuestMarshal } from "./marshal.ts";
import type { HostDeadlines, InFlightCounter, MembraneRuntime } from "./membrane.ts";
import { getPluginQuickJS } from "./module.ts";
// An ended invocation's error is surfaced as DATA on the outcome (nothing crosses back into the guest: its realm is
// torn down). The domain's crash policy sees it as a rejected `invoke`, so a hang counts toward the auto-disable.
import { PLUGIN_INVOCATION_CANCELLED, PLUGIN_INVOCATION_ENDED, PLUGIN_INVOCATION_ENDED_PARKED } from "./process-protocol.ts";
import type { HostSeams, LogMirror } from "./realm.ts";
import { installRealm, LogRing } from "./realm.ts";
import { installRejectionTracker, releaseRejections } from "./rejection-tracker.ts";

const PLUGIN_HANDLER_REF = brandedId("PluginHandlerRef");
const FRAME_REGISTRATION_ARITY = 3;

/** An invocation's first step: the guest call it makes, or a host refusal before the guest is touched. */
type GuestProduce = () => ReturnType<QuickJSContext["evalCode"]> | { readonly refusal: string };

/** The settlement-race sentinel — a unique symbol so a guest value can never impersonate the deadline arm. */
const ENDED = Symbol("plugin-invocation-ended");

/** The cancel-race sentinel: the invocation's caller stopped waiting before the guest settled, with a host call open. */
const CANCELLED = Symbol("plugin-invocation-cancelled");

/** The cancel-race sentinel for a caller that stopped waiting on a guest with no host call open (D347). */
const CANCELLED_PARKED = Symbol("plugin-invocation-cancelled-parked");

/** The contained outcome every call into an instance whose realm was torn down by an ENDED invocation gets. */
function endedInstanceOutcome(): EvalOutcome {
  return {
    ok: false,
    error: { name: PLUGIN_INVOCATION_ENDED, message: "plugin host: this instance was torn down by an ENDED invocation" },
    logs: [],
    ended: true,
  };
}

/** The membrane wiring an instance boots with: the granted capability set + the authority-agnostic op bridge
 *  (the DOMAIN built + gated it). Absent ⇒ the determinism-floor-only realm. */
export interface SandboxMembrane {
  readonly grants: ReadonlySet<PluginCapability>;
  readonly bridge: PluginBridge;
  /** The broker Worker's app-performed egress: the app pins every guest `net.fetch` to the instance's manifest
   *  `netHosts` through the graph's scoped egress. The broker itself has no network. */
  readonly netEgress: PluginNetEgress;
  /** The Worker root's logger a detached host-call failure reports through. */
  readonly log: MembraneRuntime["log"];
  readonly currentCascadeDepth: MembraneRuntime["currentCascadeDepth"];
  readonly currentAutomationDepth: MembraneRuntime["currentAutomationDepth"];
}

/** A guest error projected to plain data (never a live handle across the boundary). `line` is the guest
 *  source line the engine attributed the error to, lifted from `stack` (`plugin-guest.js:LINE:COL`) —
 *  present for a compile-time `SyntaxError` (QuickJS always stamps one there) and absent when the dump
 *  carried no `stack` at all. */
export interface GuestError {
  readonly name: string;
  readonly message: string;
  readonly line?: number;
}

/** The guest-source-line pattern in a QuickJS error's `stack` (`"    at plugin-guest.js:2:12\n"`,
 *  measured against the shipped -ng build). */
const GUEST_LINE_RE = /plugin-guest\.js:(\d+):\d+/;

/** Pull the guest source line out of a QuickJS error's `stack`. Returns `undefined` on any shape that
 *  doesn't match rather than guessing — an absent line is a silently omitted field, never a wrong one. */
function extractGuestLine(dumped: object): number | undefined {
  if (!("stack" in dumped) || typeof dumped.stack !== "string") {
    return;
  }
  const match = GUEST_LINE_RE.exec(dumped.stack);
  if (match === null) {
    return;
  }
  const line = Number(match[1]);
  return Number.isFinite(line) ? line : undefined;
}

/** The result of one guest invocation — errors-as-data, logs drained, no live handles escape. `ended` marks an
 *  invocation the host ended, at its settlement wall or at its CPU window, `cancelled` one its caller stopped waiting
 *  for, and `refusedCapability` the grant a host-minted capability refusal named; only host code sets any of them, since
 *  a guest names its own errors. */
export type EvalOutcome =
  | { readonly ok: true; readonly value: string; readonly error?: never; readonly logs: readonly string[] }
  | {
      readonly ok: false;
      readonly error: GuestError;
      readonly value?: never;
      readonly logs: readonly string[];
      readonly ended?: true;
      readonly cancelled?: true;
      readonly refusedCapability?: PluginCapability;
      readonly hostDeadline?: HostDeadline;
    };

/** What a guest error or result reads as when the realm cannot serialize it (a string too large to escape) or the read
 *  refuses it (a value past the depth or node guard). */
const UNREADABLE_GUEST_VALUE = "plugin host: the guest's value is too large to read";
/** What a guest that throws or rejects with a promise ends with: the host refuses a promise unread (`marshal.ts`). */
const GUEST_THREW_PROMISE = "plugin host: the guest threw or rejected with a promise; throw the value it settles to";

// A guest value read for the outcome. A realm failure during the read ends the invocation anyway, so its exception
// is released here rather than handed back.
function readOutcome(
  marshal: GuestMarshal,
  handle: QuickJSHandle,
): { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly message: string } {
  const read = marshal.fromSettledGuest(handle);
  switch (read.kind) {
    case "value":
      return { ok: true, value: read.value };
    case "promise":
      return { ok: false, message: GUEST_THREW_PROMISE };
    case "thrown":
      read.error.dispose();
      return { ok: false, message: UNREADABLE_GUEST_VALUE };
    case "unreadable":
      return { ok: false, message: UNREADABLE_GUEST_VALUE };
    default: {
      const exhaustive: never = read;
      throw new Error(`plugin host: unknown guest read ${JSON.stringify(exhaustive)}`);
    }
  }
}

function readError(marshal: GuestMarshal, handle: QuickJSHandle): GuestError {
  const read = readOutcome(marshal, handle);
  return errorOf(read.ok ? read.value : read.message);
}

function errorOf(dumped: unknown): GuestError {
  if (typeof dumped === "object" && dumped !== null) {
    const nameValue = ("name" in dumped ? dumped.name : null) ?? "Error";
    const messageValue = ("message" in dumped ? dumped.message : null) ?? "";
    const name = typeof nameValue === "string" ? nameValue : JSON.stringify(nameValue);
    const message = typeof messageValue === "string" ? messageValue : JSON.stringify(messageValue);
    const line = extractGuestLine(dumped);
    return line === undefined ? { name, message } : { name, message, line };
  }
  return { name: "Error", message: String(dumped) };
}

const UNHANDLED_REJECTION = "unhandled promise rejection";

// The log text for a rejection nothing handled: an error-shaped reason as `name: message`, any other value as JSON.
function rejectionText(marshal: GuestMarshal, reason: QuickJSHandle): string {
  const read = readOutcome(marshal, reason);
  if (!read.ok) {
    return `${UNHANDLED_REJECTION}: ${read.message}`;
  }
  const { value } = read;
  if (typeof value === "object" && value !== null && ("name" in value || "message" in value)) {
    const error = errorOf(value);
    return `${UNHANDLED_REJECTION}: ${error.name}: ${error.message}`;
  }
  return `${UNHANDLED_REJECTION}: ${value === undefined ? "undefined" : JSON.stringify(value)}`;
}

/** The guest's return value as the host keeps it, or `null` when the realm cannot serialize it. */
function serializeGuest(marshal: GuestMarshal, handle: QuickJSHandle): string | null {
  const read = readOutcome(marshal, handle);
  if (!read.ok) {
    return null;
  }
  // A guest STRING return flows back VERBATIM (a tool handler's string IS the result, never
  // re-JSON-stringified: a handler that returns `JSON.stringify(x)` yields exactly that JSON to the model).
  if (typeof read.value === "string") {
    return read.value;
  }
  return read.value === undefined ? "undefined" : JSON.stringify(read.value);
}

/** How a settled guest value becomes the invocation's `value` string. */
type SerializeGuest = (marshal: GuestMarshal, handle: QuickJSHandle) => string | null;

/** A prompt transform's answer as the host classifies it. A guest string is the draft verbatim and an object holding a
 *  string `abort` refuses the turn, the two read off the guest's own value, so a draft whose text parses as an abort
 *  stays a draft. Anything else answers nothing: the registry skips it. */
function serializeTransformAnswer(marshal: GuestMarshal, handle: QuickJSHandle): string | null {
  const read = readOutcome(marshal, handle);
  if (!read.ok) {
    return null;
  }
  const { value } = read;
  let answer: PluginTransformAnswer = { kind: "none" };
  if (typeof value === "string") {
    answer = { kind: "draft", text: value };
  } else if (typeof value === "object" && value !== null && "abort" in value && typeof value.abort === "string") {
    answer = { kind: "abort", reason: value.abort };
  }
  return JSON.stringify(answer);
}

/** The mutable per-instance state the membrane reads (shared between the realm-installed host fns and the
 *  Sandbox instance — created before either so both close over the same holders). */
/** UPSERT one surface registration by its id (hub v1.3): re-registering an id REPLACES the row — the
 *  mechanism a guest uses to revise its own spec after an async read (the atlas registers its default
 *  synchronously at activation, then re-registers with the kv-persisted SFW toggle once the read lands).
 *  Without this, a duplicate id would project twice through `listSurfaces` and the STALE first row would
 *  win every `find` — a lying surface. A replaced row's handler REF stays in `state.handlers`
 *  (unreachable, disposed with the instance like every resident handle — never double-freed here). */
function upsertSurface(surfaces: PluginSurfaceRegistration[], registration: PluginSurfaceRegistration): void {
  const existing = surfaces.findIndex((candidate) => candidate.id === registration.id);
  if (existing >= 0) {
    surfaces[existing] = registration;
    return;
  }
  surfaces.push(registration);
}

// The host's record of the host calls that met their deadline, kept by the invocation that made each call. A call
// stamped between invocations, or one whose invocation has already answered, records nothing, so a floated call from an
// earlier invocation is never charged to a later one.
class InvocationDeadlines implements HostDeadlines {
  #serial = 0;
  #running: number | null = null;
  readonly #met = new Map<number, HostDeadline>();

  open(): number {
    this.#serial += 1;
    this.#running = this.#serial;
    return this.#serial;
  }

  close(): void {
    this.#running = null;
  }

  readonly current = (): number | null => this.#running;

  readonly record = (invocation: number, deadline: HostDeadline): void => {
    if (invocation === this.#running && !this.#met.has(invocation)) {
      this.#met.set(invocation, deadline);
    }
  };

  take(invocation: number): HostDeadline | undefined {
    const deadline = this.#met.get(invocation);
    this.#met.delete(invocation);
    return deadline;
  }
}

interface ResidentState {
  chat: InvocationChat | null;
  token: string | null;
  /** Concurrent STARTED-AND-UNSETTLED host-fn impls for this INSTANCE (never reset between invocations — host
   *  work outlives its invocation, so an invocation-scoped count is not a count of work). See `InFlightCounter`. */
  readonly inFlight: InFlightCounter;
  readonly deadlines: InvocationDeadlines;
  readonly tools: PluginToolRegistration[];
  readonly transforms: PluginTransformRegistration[];
  readonly events: PluginEventSubscription[];
  readonly pubsub: PluginPubsubSubscription[];
  readonly surfaces: PluginSurfaceRegistration[];
  readonly commands: PluginCommandRegistration[];
  readonly displayTransforms: PluginDisplayTransformRegistration[];
  readonly macros: PluginMacroRegistration[];
  readonly handlers: Map<PluginHandlerRef, QuickJSHandle>;
  /** Host-call deferreds still UNSETTLED (a fire-and-forget guest promise still in flight). MUST be disposed
   *  before `ctx.dispose()` — an unsettled guest Promise left in the heap aborts `JS_FreeRuntime`. The
   *  membrane's `attachAsync` registers on create + deregisters on settle; `dispose()` drains the remainder. */
  readonly pending: Set<QuickJSDeferredPromise>;
}

export class Sandbox implements Disposable {
  private readonly ctx: QuickJSContext;
  private readonly log: LogRing;
  private readonly limits: PluginBudgets;
  private readonly state: ResidentState;
  /** The context's marshal: the realm's PRISTINE `JSON` handles, captured before any guest code ran, through which
   *  every value crosses (`marshal.ts`). Held for the instance lifetime, released before the context. */
  private readonly marshal: GuestMarshal;

  private constructor(init: { ctx: QuickJSContext; log: LogRing; limits: PluginBudgets; state: ResidentState; marshal: GuestMarshal }) {
    this.ctx = init.ctx;
    this.log = init.log;
    this.limits = init.limits;
    this.state = init.state;
    this.marshal = init.marshal;
  }

  /** Boot a fresh guest instance: load the process module, mint an isolated context, cap its memory + stack,
   *  and install the injected-seam realm (+ the membrane, when `membrane` is supplied). Async because the WASM
   *  module loads once per process. */
  static async create(
    seams: HostSeams,
    opts: { limits?: Partial<PluginBudgets>; membrane?: SandboxMembrane; logMirror?: LogMirror; spanReport?: CpuSpanReport } = {},
  ): Promise<Sandbox> {
    const mod: QuickJSWASMModule = await getPluginQuickJS();
    const ctx = mod.newContext();
    const resolved: PluginBudgets = { ...PLUGIN_RESIDENT_LIMITS, ...opts.limits };
    ctx.runtime.setMemoryLimit(resolved.memoryLimitBytes);
    // MANDATORY (see GUEST_MAX_STACK_BYTES): without an explicit soft stack ceiling a recursive guest crashes
    // the host and leaves the runtime un-disposable. This turns deep recursion into a clean contained RangeError.
    ctx.runtime.setMaxStackSize(GUEST_MAX_STACK_BYTES);
    // The guest-CPU interrupt, installed BEFORE any guest source can run and kept for the context's lifetime.
    // It is INERT until a span opens a window — but it must be in place before the first pump, because a pump
    // is precisely where an un-installed handler let guest bytecode run unbounded.
    installCpuGuard(ctx, resolved.cpuDeadlineMs, opts.spanReport ?? null);
    // The marshal captures the realm's own `JSON` BEFORE the realm is installed or any guest source runs, so a guest
    // that later reassigns `JSON.parse` (or deletes `JSON`) cannot interpose on a value crossing either way.
    using construction = new DisposableStack();
    const marshal = construction.use(createGuestMarshal(ctx));
    // ONE ring for the instance's lifetime — the invocation AND every post-settle job pump push into it, and
    // `drain()` is destructive, so nothing here ever resets it. The optional mirror is the port's
    // per-line tap into the central log (`LogMirror`); absent ⇒ the ring alone.
    const log = new LogRing(opts.logMirror);
    // Before any guest source runs, like the CPU guard: a rejection in `main.js` itself is the first one to report.
    installRejectionTracker(ctx, {
      rejected: (reason): void => {
        log.push("error", rejectionText(marshal, reason));
      },
      untracked: (count): void => {
        log.push("warn", `plugin host: ${count} more promise rejections went unreported; more than ${PLUGIN_LOG_LINES_MAX} were unhandled at once`);
      },
      unheld: (count): void => {
        log.push("warn", `plugin host: ${count} promise rejections went unreported; the guest's memory was full when they rejected`);
      },
    });

    const state: ResidentState = {
      chat: null,
      token: null,
      inFlight: { count: 0, argBytes: 0, controllers: new Set(), settlements: new Set() },
      deadlines: new InvocationDeadlines(),
      tools: [],
      transforms: [],
      events: [],
      pubsub: [],
      surfaces: [],
      commands: [],
      displayTransforms: [],
      macros: [],
      handlers: new Map(),
      pending: new Set(),
    };
    let refCounter = 0;
    const membrane: MembraneRuntime | undefined =
      opts.membrane === undefined
        ? undefined
        : {
            grants: opts.membrane.grants,
            bridge: opts.membrane.bridge,
            netEgress: opts.membrane.netEgress,
            log: opts.membrane.log,
            marshal,
            currentChat: (): InvocationChat | null => state.chat,
            currentCascadeDepth: opts.membrane.currentCascadeDepth,
            currentAutomationDepth: opts.membrane.currentAutomationDepth,
            currentToken: (): string | null => state.token,
            inFlight: state.inFlight,
            deadlines: state.deadlines,
            pending: state.pending,
            holdings: { surfaceIds: new Set(), frames: 0, commands: 0, tools: 0, subscriptions: 0 },
            collectTool: (reg, handler): void => {
              const ref = PLUGIN_HANDLER_REF.parse(`plugin-handler-${refCounter++}`);
              state.handlers.set(ref, handler);
              state.tools.push({
                name: reg.name,
                description: reg.description,
                parameters: reg.parameters,
                ...(reg.displayName === undefined ? {} : { displayName: reg.displayName }),
                ...(reg.replayHistory === undefined ? {} : { replayHistory: reg.replayHistory }),
                handler: ref,
              });
            },
            collectTransform: (reg, handler): void => {
              const ref = PLUGIN_HANDLER_REF.parse(`plugin-handler-${refCounter++}`);
              state.handlers.set(ref, handler);
              state.transforms.push({ name: reg.name, point: reg.point, handler: ref });
            },
            collectEvent: (reg, handler): void => {
              const ref = PLUGIN_HANDLER_REF.parse(`plugin-handler-${refCounter++}`);
              state.handlers.set(ref, handler);
              state.events.push({ type: reg.type, handler: ref });
            },
            collectPubsub: (reg, handler): void => {
              const ref = PLUGIN_HANDLER_REF.parse(`plugin-handler-${refCounter++}`);
              state.handlers.set(ref, handler);
              state.pubsub.push({ emitterSlug: reg.emitterSlug, name: reg.name, handler: ref });
            },
            collectDisplayTransform: (reg, handler): void => {
              const ref = PLUGIN_HANDLER_REF.parse(`plugin-handler-${refCounter++}`);
              state.handlers.set(ref, handler);
              state.displayTransforms.push({ name: reg.name, handler: ref });
            },
            collectMacro: (reg, handler): void => {
              const ref = PLUGIN_HANDLER_REF.parse(`plugin-handler-${refCounter++}`);
              state.handlers.set(ref, handler);
              state.macros.push({ name: reg.name, description: reg.description, handler: ref });
            },
            collectSurface: (...args): void => {
              if (args.length === FRAME_REGISTRATION_ARITY) {
                const [meta, , frame] = args;
                upsertSurface(state.surfaces, { ...meta, frame });
                return;
              }
              const [meta, onAction] = args;
              if (onAction === null) {
                upsertSurface(state.surfaces, meta);
                return;
              }
              const ref = PLUGIN_HANDLER_REF.parse(`plugin-handler-${refCounter++}`);
              state.handlers.set(ref, onAction);
              upsertSurface(state.surfaces, { ...meta, onAction: ref });
            },
            collectCommand: (meta, onRun): void => {
              const ref = PLUGIN_HANDLER_REF.parse(`plugin-handler-${refCounter++}`);
              state.handlers.set(ref, onRun);
              state.commands.push({ ...meta, onRun: ref });
            },
            logWarn: (message): void => {
              log.push("warn", message);
            },
          };
    installRealm(ctx, { seams, log, marshal }, membrane);
    const sandbox = new Sandbox({ ctx, log, limits: resolved, state, marshal });
    // The Sandbox owns the marshal from here and releases it before its context (`dispose`).
    construction.move();
    return sandbox;
  }

  /** Every guest log line pushed since the last drain — the lines a FLOATED continuation wrote between
   *  invocations (a post-settle pump runs guest bytecode, and that bytecode logs). Destructive, like every
   *  drain: it empties the bounded ring, which refuses a push once full. Safe on a dead context — the ring is
   *  host memory, not a QuickJS handle. */
  drainLog(): readonly string[] {
    return this.log.drain();
  }

  /** The tool registrations `main.js` collected at activation — the domain hands each to its registrar. */
  get collectedTools(): readonly PluginToolRegistration[] {
    return this.state.tools;
  }

  /** The D50 transform registrations `main.js` collected at activation — the domain wires each into the
   *  shared prompt-transform registry (assigning the 1000+ plugin band, building the apply, unregistering on
   *  deactivate). The guest `apply` handles live in `handlers` (disposed at teardown alongside tool handlers). */
  get collectedTransforms(): readonly PluginTransformRegistration[] {
    return this.state.transforms;
  }

  /** The event subscriptions `main.js` collected at activation — the domain wires each onto the
   *  automation plugin-subscriber fan-out (delivery + unregister). The guest handler handles live in `handlers`
   *  (disposed at teardown alongside tool/transform handlers). */
  get collectedEvents(): readonly PluginEventSubscription[] {
    return this.state.events;
  }

  /** The PRIVATE plugin-event subscriptions `main.js` collected at activation — the domain
   *  wires each onto the INSTALLER-scoped resident plugin-event bus (delivery + unregister), never the automation
   *  fan-out. The guest handler handles live in `handlers` (disposed at teardown alongside every other handler). */
  get collectedPubsub(): readonly PluginPubsubSubscription[] {
    return this.state.pubsub;
  }

  /** The UI surfaces `main.js` registered at activation — read directly by
   *  `plugin.listSurfaces`; each surface's `onAction` handle lives in `handlers` (disposed at teardown alongside
   *  tool/transform/event handlers). No external registrar: a surface is instance-resident data, not a process
   *  registry entry. */
  get collectedSurfaces(): readonly PluginSurfaceRegistration[] {
    return this.state.surfaces;
  }

  /** The UI COMMANDS `main.js` registered at activation — read directly by
   *  `plugin.listCommands` (which the `/plugin` dispatcher and the command palette both fan off); each
   *  command's `onRun` handle lives in `handlers` (disposed at teardown alongside every other resident handler).
   *  No external registrar, for the same reason a surface has none: a command is instance-resident data. */
  get collectedCommands(): readonly PluginCommandRegistration[] {
    return this.state.commands;
  }

  /** The DISPLAY transforms `main.js` registered at activation (seam 14) — read directly by the
   *  display round-trip verb, like `collectedSurfaces`; each `apply` handle lives in `handlers`. No external
   *  registrar: a display transform is instance-resident data, not a process registry entry. */
  get collectedDisplayTransforms(): readonly PluginDisplayTransformRegistration[] {
    return this.state.displayTransforms;
  }

  /** The macros `main.js` registered at activation — the domain namespaces each name
   *  and re-enters its `resolve` handle once per turn. Names here are GUEST-LOCAL (un-namespaced): infra holds
   *  no manifest slug and never invents one. */
  get collectedMacros(): readonly PluginMacroRegistration[] {
    return this.state.macros;
  }

  /** Admit an invocation chat (mints a fresh opaque handle token) or clear the scope (`null`). Called before
   *  each resident handler invoke + once for a snippet run; the DOMAIN pre-gated the chat's read authority and
   *  set `canWrite` from the host-authority check.
   *
   *  RETURNS the minted token (`null` for a cleared scope) so the caller can put it in the invocation's ARGUMENT
   *  object — the row-777 `onAction({…, chat})` shape. It is handed to exactly one place, `port.invoke`'s
   *  args-builder application, which drops it into a string that goes straight into the guest; it is never
   *  returned to a domain, never logged, and never stored. That is the same containment the token already had:
   *  only the guest and the membrane's `resolveChat` compare it. */
  setInvocationChat(chat: InvocationChat | null): string | null {
    this.state.chat = chat;
    // The opaque handle token is a SECURITY token — minted from a dedicated CSPRNG (node:crypto randomUUID),
    // NOT the guest id seam (`seams.mintId` backs the guest-callable `orb.host(1).ids.mint()`). A security token
    // and an injectable/guest-facing id source have OPPOSITE requirements: a future seeded/deterministic `mintId`
    // (a test seam, a "reproducible ids" mode) must never make a handle token predictable (INFO-3). Non-load-
    // bearing today (single chat per invocation), but the boundary is the point.
    this.state.token = chat === null ? null : randomUUID();
    return this.state.token;
  }

  /** Race a guest settlement against the invocation's REAL-TIME settlement deadline. The interrupt handler
   *  bounds guest BYTECODE; this bounds the INVOCATION — the two are not the same bound, and only this one can
   *  end a guest that has stopped executing (a never-settling promise, a fire-and-forget await). The timer is
   *  `unref`'d (it must never hold the process open) and cleared on the settle arm. A caller's `cancel` ends the
   *  invocation the same way, sooner. The cancel arm reads, at the abort itself, whether a host call is still open: the
   *  cancel rejects the bridge calls, so a later read would see them gone. */
  private raceSettlement(
    native: Promise<VmCallResult<QuickJSHandle>>,
    cancel: AbortSignal,
  ): Promise<VmCallResult<QuickJSHandle> | typeof ENDED | typeof CANCELLED | typeof CANCELLED_PARKED> {
    const wallMs = settlementWallMs(this.limits);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const wall = new Promise<typeof ENDED>((resolve) => {
      timer = setTimeout(() => resolve(ENDED), wallMs);
      timer.unref();
    });
    let onCancel: (() => void) | undefined;
    const cancelled = new Promise<typeof CANCELLED | typeof CANCELLED_PARKED>((resolve) => {
      onCancel = (): void => resolve(this.state.pending.size > 0 ? CANCELLED : CANCELLED_PARKED);
      if (cancel.aborted) {
        onCancel();
      } else {
        cancel.addEventListener("abort", onCancel, { once: true });
      }
    });
    return Promise.race([native, wall, cancelled]).finally(() => {
      clearTimeout(timer);
      if (onCancel !== undefined) {
        cancel.removeEventListener("abort", onCancel);
      }
    });
  }

  /** End a HUNG invocation (`PluginInvocationEnded`, 03 §3): free the guest promise handle, drop the
   *  invocation's unsettled host-call deferreds, and report the failure as data. What each step is for:
   *
   *  (1) `handle.dispose()` — MANDATORY, not hygiene. The abandoned guest promise handle is host-owned; leaving it
   *      alive means the eventual `ctx.dispose()` aborts the SHARED WASM module
   *      (`Assertion failed: list_empty(&rt->gc_obj_list)` — MEASURED against this exact path), which would
   *      take every OTHER plugin's context in the process with it. The naive "abandon the promise and dispose
   *      the context" IS a guest-reachable host crash; this line is why it isn't.
   *  (2) `drainPending()` — closes the SLEEPER-CONTINUATION class. The guest may be parked on a host call whose
   *      deferred settles after the invocation ended; resuming then would run this invocation's continuation
   *      inside the NEXT invocation's chat scope (it would read that invocation's `chat.current()`), the exact
   *      shared-scope confusion the per-instance FIFO exists to prevent. Disposing the deferreds frees their
   *      resolvers, so the membrane's late settle no-ops (`QuickJSDeferredPromise.resolve` is
   *      `resolveHandle.alive`-guarded) and the parked continuation can never resume.
   *
   *  The CONTEXT deliberately survives. A resident instance is ONE context shared by every tool/transform/event
   *  handler, so tearing it down over one hung handler would kill the whole plugin with no re-activation path
   *  (03 §4's lazy re-activate is unbuilt) — and it buys nothing: (1)+(2) already leave the hung guest inert,
   *  and its heap garbage is bounded by the instance's 32 MiB cap (a repeat hanger OOMs contained). The stranded
   *  CONTEXT the review measured is the snippet path's, and there the caller's `using` frees it the moment this
   *  outcome returns. The rejection also reaches `recordCrash`, so a repeat hanger auto-disables at 3 strikes. */
  private endInvocation(handle: QuickJSHandle): EvalOutcome {
    const wallMs = settlementWallMs(this.limits);
    return {
      ok: false,
      error: { name: PLUGIN_INVOCATION_ENDED, message: `plugin host: invocation ended — it did not settle within its ${wallMs}ms wall` },
      logs: this.abandonInvocation(handle),
      ended: true,
    };
  }

  /** End an invocation its caller stopped waiting for, by the same three steps as {@link Sandbox.endInvocation}, so the
   *  guest is left exactly as the wall leaves it and the next invocation on this context finds nothing of this one's
   *  scope. It carries no ended mark: the guest waits on an open host call, so it is no strike (D347). */
  private cancelInvocation(handle: QuickJSHandle): EvalOutcome {
    return {
      ok: false,
      error: { name: "Error", message: PLUGIN_INVOCATION_CANCELLED },
      logs: this.abandonInvocation(handle),
      cancelled: true,
    };
  }

  /** End an invocation its caller stopped waiting for while the guest had no host call open. Nothing can ever settle its
   *  promise, so it is stuck in its own code and not waiting on a slow host: it carries the ended mark and strikes, as
   *  the settlement wall's end does (D347). A cancel with a host call open stays {@link Sandbox.cancelInvocation}'s. */
  private endParkedInvocation(handle: QuickJSHandle): EvalOutcome {
    return {
      ok: false,
      error: { name: PLUGIN_INVOCATION_ENDED, message: PLUGIN_INVOCATION_ENDED_PARKED },
      logs: this.abandonInvocation(handle),
      ended: true,
    };
  }

  // Free the guest promise handle, signal the cooperative host operations and dispose the unsettled deferreds; the
  // invocation's own log lines are its outcome's.
  private abandonInvocation(handle: QuickJSHandle): readonly string[] {
    const logs = this.log.drain();
    handle.dispose();
    this.abortHostOperations();
    this.drainPending();
    return logs;
  }

  /** Dispose every host-call deferred still UNSETTLED and forget them. Shared by the ended-invocation path and
   *  teardown: an unsettled guest Promise still holding host resolvers at `ctx.dispose()` aborts the shared
   *  WASM module, and a late host settle against a disposed deferred is a no-op by construction. */
  private drainPending(): void {
    for (const deferred of this.state.pending) {
      deferred.dispose();
    }
    this.state.pending.clear();
  }

  /** Signal every still-running cooperative host operation. Controllers remain registered until their actual
   *  implementations settle, so the per-instance in-flight count and process ownership stay truthful even for
   *  a non-cancellable domain write that ignores the signal. */
  private abortHostOperations(): void {
    for (const controller of this.state.inFlight.controllers ?? []) {
      controller.abort();
    }
  }

  /** Begin cooperative teardown without freeing the QuickJS context underneath an active invocation. The port
   *  calls this first, waits for its per-instance FIFO tail, then calls {@link dispose}. */
  cancelHostOperations(): void {
    this.abortHostOperations();
  }

  /** Number of host implementations that have started but not actually settled. */
  get pendingHostOperations(): number {
    return this.state.inFlight.settlements?.size ?? 0;
  }

  /** Join the currently-owned host implementations. Every barrier is non-rejecting; rejection was already
   *  projected through the guest promise and still releases its in-flight slot. */
  async settleHostOperations(): Promise<void> {
    const settlements = this.state.inFlight.settlements;
    if (settlements === undefined) {
      return;
    }
    await Promise.all([...settlements]);
  }

  /** Give activation-time fire-and-forget continuations a bounded chance to finish before the port freezes the
   *  registration catalog. `main.js` is allowed to start an async bootstrap without returning its Promise (the
   *  Card Atlas seed does this after its synchronous fallback registration), so `evalGuest()` settling does not
   *  by itself mean registration has quiesced. Each pass snapshots the guest Promises already created by host
   *  calls; their `settled` hooks pump the guest jobs before this await resumes, and the loop sees any next host
   *  call that continuation started. The absolute invocation wall prevents an unbounded promise chain from
   *  turning activation into an unbounded command. Work still pending at the wall retains the existing posture:
   *  it may finish later in the live runtime, but it is outside the catalog returned by this activation. */
  async settleActivationJobs(): Promise<void> {
    const deadline = performance.now() + settlementWallMs(this.limits);
    while (this.state.pending.size > 0) {
      const remainingMs = deadline - performance.now();
      if (remainingMs <= 0) {
        return;
      }
      // `settled` only ever resolves (quickjs-emscripten's executor takes `resolve` alone), so there is no rejection to absorb.
      const pending = [...this.state.pending].map((deferred) => deferred.settled);
      const timeout = Promise.withResolvers<void>();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        timer = setTimeout(timeout.resolve, remainingMs);
        timer.unref();
        await Promise.race([Promise.all(pending), timeout.promise]);
      } finally {
        clearTimeout(timer);
      }
    }
  }

  /** Drive one guest computation (an eval or a resident-handler call) under the per-invocation budget: pump the
   *  promise bridge to settlement, project the result to a string, contain any throw/deadline/OOM as `ok:false`.
   *  Shared by `evalGuest` + `invokeHandler`. */
  private async runToSettlement(produce: GuestProduce, cancel: AbortSignal, serialize: SerializeGuest = serializeGuest): Promise<EvalOutcome> {
    if (!this.ctx.alive) {
      // A prior invocation hit its settlement wall and took the realm with it (see `endInvocation`). Report the
      // same contained failure rather than touching a dead context — the caller's FIFO advances, the crash
      // policy counts it, and the plugin auto-disables at the threshold.
      return endedInstanceOutcome();
    }
    // NOTE what is deliberately NOT reset here — TWO things, for the same reason (host work and guest bytecode
    // both outlive an invocation):
    //  • `this.log`. It used to be `reset()` on this line, which DESTROYED every line a floated continuation had
    //    pushed since the previous drain (a post-settle pump runs guest bytecode, and that bytecode logs) —
    //    the one piece of evidence a parked hub search left behind read as "the guest never logged".
    //    `drain()` is destructive now, so an invocation's outcome still carries exactly its own lines, and
    //    the residue is drained by the port (`drainLog`) before the next run instead.
    //  • `state.inFlight`. It counts host-fn IMPLEMENTATIONS that have started and not settled, and those OUTLIVE
    //    an invocation (the host-fn deadline bounds a call without signalling cancellation cannot tear a
    //    transactional write in two, so some impls may still run). Zeroing it here let a straggler's release
    //    decrement a counter this invocation had already reset — the counter drifted NEGATIVE and admitted more
    //    than `HOST_CALLS_IN_FLIGHT_MAX` concurrent host calls (measured: 36 of a 40-call burst
    //    admitted). The counter is per-INSTANCE and self-healing by construction (one release per acquisition);
    //    see `InFlightCounter` in membrane.ts for the full reasoning.
    // The DoS deadline reads a MONOTONIC real clock (performance.now), NOT the guest's injected seam: the
    // interrupt must fire in real time regardless of a frozen test clock. It preempts guest BYTECODE, and every host
    // call checks it at entry (D346); the whole invocation is bounded by the settlement race below (the interrupt
    // cannot see a guest that has stopped executing). The handler itself is installed for the CONTEXT's lifetime
    // (`cpu-guard.ts`). This opens THIS invocation's CPU account: the synchronous run, every pump inside the
    // invocation and the read of its result each spend it, and the await between them does not.
    const closeInvocation = openCpuInvocation(this.ctx);
    let outcome: EvalOutcome;
    let interrupted: boolean;
    try {
      outcome = await this.runInvocation(produce, cancel, serialize);
    } finally {
      // Unguarded on purpose — this touches no runtime, only the guard's own state, so a dead context is harmless.
      interrupted = closeInvocation();
      // Settlements held while work outside an invocation had spent its account run after this invocation answers, on
      // the outside account its opening refilled: one macrotask later, so the answer leaves first (D346).
      setImmediate(() => {
        releaseParkedSettlements(this.ctx);
      });
    }
    // A failed invocation the interrupt cut ran past its CPU window: the host ended it, so it carries the ended mark and
    // strikes whatever refusal its command met, as one the settlement wall ends does (D347).
    return interrupted && !outcome.ok ? { ...outcome, ended: true } : outcome;
  }

  // One invocation, under the host's own record of the host-call deadlines it met: a failure that met one carries the
  // first, so the outcome names a deadline only when this invocation's own call ran past its bound. Nothing the guest
  // throws or copies reaches the record.
  private async runInvocation(produce: GuestProduce, cancel: AbortSignal, serialize: SerializeGuest): Promise<EvalOutcome> {
    const invocation = this.state.deadlines.open();
    let outcome: EvalOutcome;
    try {
      outcome = await this.settleInvocation(produce, cancel, serialize);
    } finally {
      this.state.deadlines.close();
    }
    const hostDeadline = this.state.deadlines.take(invocation);
    return outcome.ok || hostDeadline === undefined ? outcome : { ...outcome, hostDeadline };
  }

  // One invocation inside its open CPU account: the synchronous run, the race against its settlement wall, and the read
  // of what it settled to.
  private async settleInvocation(produce: GuestProduce, cancel: AbortSignal, serialize: SerializeGuest): Promise<EvalOutcome> {
    const started = this.startGuest(produce);
    if ("outcome" in started) {
      return started.outcome;
    }
    const { handle, native } = started;
    const settled = await this.raceSettlement(native, cancel);
    if (settled === ENDED) {
      return this.endInvocation(handle);
    }
    if (settled === CANCELLED) {
      return this.cancelInvocation(handle);
    }
    if (settled === CANCELLED_PARKED) {
      return this.endParkedInvocation(handle);
    }
    // Reading the settled value can run its getters and proxy traps: guest code, so a span on the same account.
    const closeSpan = openCpuWindow(this.ctx);
    try {
      return this.readSettled(handle, settled, serialize);
    } finally {
      closeSpan();
    }
  }

  // The invocation's synchronous run, under a span of its CPU account: the produce, the promise bridge and the first
  // pump of its jobs. A synchronous throw is the outcome; otherwise the guest's promise and its host-side settlement.
  private startGuest(
    produce: GuestProduce,
  ): { readonly outcome: EvalOutcome } | { readonly handle: QuickJSHandle; readonly native: Promise<VmCallResult<QuickJSHandle>> } {
    const closeSpan = openCpuWindow(this.ctx);
    try {
      const result = produce();
      if ("refusal" in result) {
        return { outcome: { ok: false, error: { name: "Error", message: result.refusal }, logs: [] } };
      }
      if (result.error) {
        const refusedCapability = this.marshal.refusedCapabilityOf(result.error);
        const error = readError(this.marshal, result.error);
        result.error.dispose();
        return {
          outcome: { ok: false, error, logs: this.log.drain(), ...(refusedCapability === undefined ? {} : { refusedCapability }) },
        };
      }
      const handle = result.value;
      const native = this.marshal.settlementOf(handle);
      pumpGuestJobs(this.ctx);
      return { handle, native };
    } finally {
      closeSpan();
    }
  }

  private readSettled(handle: QuickJSHandle, settled: VmCallResult<QuickJSHandle>, serialize: SerializeGuest): EvalOutcome {
    handle.dispose();
    if (settled.error) {
      const refusedCapability = this.marshal.refusedCapabilityOf(settled.error);
      const error = readError(this.marshal, settled.error);
      settled.error.dispose();
      return { ok: false, error, logs: this.log.drain(), ...(refusedCapability === undefined ? {} : { refusedCapability }) };
    }
    const value = serialize(this.marshal, settled.value);
    settled.value.dispose();
    if (value === null) {
      return { ok: false, error: { name: "Error", message: UNREADABLE_GUEST_VALUE }, logs: this.log.drain() };
    }
    return { ok: true, value, logs: this.log.drain() };
  }

  /** Run guest source under the per-invocation budget (activation `main.js` / a snippet). Deadline / OOM / throw
   *  all return `ok:false` with `error` — the host PROCESS is never fatal on guest behavior. */
  async evalGuest(code: string, cancel: AbortSignal): Promise<EvalOutcome> {
    // Activation and a chat snippet pass a cancel that never fires: the lifecycle lane stops an activation by disposing
    // it, and a snippet's own wall bounds it. A workbench script passes its run's cancel, so it ends with the run as a
    // cancelled invocation, which is no strike.
    return await this.runToSettlement(() => this.ctx.evalCode(code, "plugin-guest.js"), cancel);
  }

  /** Invoke a resident guest handler (a collected tool/transform/event callback) with JSON-encoded args, under
   *  the invocation budget. The handler's string return IS the tool result, except for a prompt transform's, which comes
   *  back as a classified {@link PluginTransformAnswer}; a throw/deadline is contained
   *  as `ok:false`. The caller sets the invocation chat first (`setInvocationChat`). The `argsJson` is bounded by
   *  `PLUGIN_INVOKE_ARGS_MAX_BYTES` at THIS guest-inbound seam — a TF-1 event fact has no content cap, so an
   *  oversized delivery fails CONTAINED before it ever reaches the guest heap (the domain field-caps the fact
   *  content separately; this is the coarse whole-payload DoS backstop). */
  async invokeHandler(ref: PluginHandlerRef, argsJson: string, cancel: AbortSignal): Promise<EvalOutcome> {
    if (!this.ctx.alive) {
      // Checked BEFORE the ref lookup so a torn-down instance reports WHY (an ended invocation) instead of the
      // misleading "unknown handler ref" a cleared handler map would produce.
      return endedInstanceOutcome();
    }
    const handler = this.state.handlers.get(ref);
    if (handler === undefined) {
      return { ok: false, error: { name: "Error", message: `plugin host: unknown handler ref ${ref}` }, logs: [] };
    }
    if (Buffer.byteLength(argsJson, "utf8") > PLUGIN_INVOKE_ARGS_MAX_BYTES) {
      return { ok: false, error: { name: "Error", message: `plugin host: handler args exceed ${PLUGIN_INVOKE_ARGS_MAX_BYTES}-byte inbound cap` }, logs: [] };
    }
    // A prompt transform's answer is classified here, where the guest's own value is in hand, so the host never has to tell
    // a draft from an abort by parsing text.
    const isTransform = this.state.transforms.some((registration) => registration.handler === ref);
    // The parse is a call into the realm, so it runs in the invocation's first span: between spans the window is
    // closed (D346).
    return await this.runToSettlement(
      () => {
        const parsed = this.parseArgs(argsJson);
        if (typeof parsed === "string") {
          // A CONTAINED refusal, before the guest is touched: the caller's payload is not a JSON document, so the
          // JSON-only contract of this channel is broken and there is nothing safe to hand over.
          return { refusal: parsed };
        }
        using argHandle = parsed;
        return this.ctx.callFunction(handler, this.ctx.undefined, argHandle);
      },
      cancel,
      isTransform ? serializeTransformAnswer : serializeGuest,
    );
  }

  /** Marshal the caller's `argsJson` into a guest handle by CALLING the realm's pristine `JSON.parse` on it —
   *  the payload crosses as a string VALUE, never as source. Returns the handle, or a refusal message.
   *
   *  WHY NOT `evalCode("(" + json + ")")` (what this replaces). That spelling was safe only by the goodwill of
   *  its three callers (all `JSON.stringify` output — swept: the tool-args, transform-draft and
   *  event-fact producers), and it was wrong in three ways the moment one of them drifted:
   *   1. INJECTION SHAPE — a non-JSON payload EXECUTES in the guest realm with that plugin's grants. Measured:
   *      `(globalThis.x = 1, {})` set the guest global and the handler ran on the object literal.
   *   2. SILENT — malformed input yielded `ctx.undefined`, so the handler was invoked with NO arguments and
   *      nothing anywhere said so. A caller bug read as an empty tool call.
   *   3. NOT JSON SEMANTICS — an object LITERAL treats `__proto__` as the prototype setter, so a payload with
   *      that key handed the guest an object whose PROTOTYPE carried the attacker's values instead of an own
   *      property. `JSON.parse` defines it as an own key (the mirror of the guest→host rule the escape suite
   *      already pins).
   *  The parse runs inside the guest, so its cost is bounded by the instance's own memory + stack caps
   *  (a pathological nesting depth is a contained guest `RangeError`, reported here as the refusal). */
  private parseArgs(json: string): QuickJSHandle | string {
    const result = this.marshal.parseIntoGuest(json);
    if (result.error) {
      const detail = readError(this.marshal, result.error);
      result.error.dispose();
      return `plugin host: handler args must be a JSON document (${detail.message})`;
    }
    return result.value;
  }

  /** Tear down the instance — disposes every resident handler handle, then the context (and all realm handles).
   *  Idempotent-safe: guarded on `alive`. WASM memory is reclaimed; the process module stays loaded. */
  dispose(): void {
    // Drain host-call deferreds still UNSETTLED (a guest fire-and-forget that outlived its invocation) BEFORE
    // tearing down the context. An unsettled guest Promise left in the heap makes `JS_FreeRuntime` ABORT the
    // shared WASM module (`list_empty(&rt->gc_obj_list)`) — a guest-REACHABLE host crash (fire a host call, never
    // await it, end the invocation). Disposing the deferred frees its promise + resolver handles so teardown is
    // clean; a late host-side settle is separately dropped by the `ctx.alive` guard in the membrane (attachAsync).
    this.abortHostOperations();
    this.drainPending();
    for (const handle of this.state.handlers.values()) {
      handle.dispose();
    }
    this.state.handlers.clear();
    if (this.ctx.alive) {
      // BEFORE the context: a handle disposed after `ctx.dispose()` is a use-after-free, and gating both on
      // `alive` is what keeps this method re-entrant (`[Symbol.dispose]` + an explicit `dispose()`).
      releaseRejections(this.ctx);
      this.marshal[Symbol.dispose]();
      this.ctx.dispose();
    }
  }

  /** `Disposable` so a NON-resident sandbox (the snippet one-shot) can be a `using` declaration — the teardown
   *  above is the only thing it does, and it is re-entrant (the drained sets are cleared, the ctx teardown is
   *  `alive`-guarded). A RESIDENT sandbox is explicitly NOT scope-owned: `createInstance` hands ownership to the
   *  `runtimes` registry and `PluginHostPort.dispose(instance)` frees it, so that path keeps the hand call. */
  [Symbol.dispose](): void {
    this.dispose();
  }
}
