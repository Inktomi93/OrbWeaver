// @orb/contracts/plugin/registrations — the infra↔domain WIRE shapes for a resident guest instance's collected
// registrations. These cross the sealed `infra/plugin-host` → `domain/plugin` seam BOTH ways: the
// runtime PRODUCES them at activation (what `main.js` registered), the domain CONSUMES them (hands each to its
// registrar). A cross-tier shape has exactly ONE home BELOW server — contracts (the cake) — so infra can mint a
// real `PluginInstance` without importing a domain (plugin-no-ambient), and the domain reads the same shape.

import type { Branded } from "@orb/kit/ids";
import { z } from "zod";
import type { ChatTriggerType, DomainTriggerType } from "#automation";
import type { PromptTransformPoint } from "#chat";
import type { PluginCommandRegistrationMeta, PluginFrameBody, PluginSurfaceRegistrationMeta } from "./ui.ts";
import type { PluginLogView } from "./view.ts";

/** An opaque ref to a guest-registered callback, minted host-side during activation and carried on a collected
 *  registration. The port's `invoke` resolves it back into the resident guest; the domain treats it as opaque
 *  (never forges or inspects it — the membrane principle). */
export type PluginHandlerRef = Branded<"PluginHandlerRef">;

/** The JSON payload one handler invocation carries into the guest — either a FIXED string, or a BUILDER the
 *  runtime calls with this invocation's opaque chat handle.
 *
 *  WHY THE BUILDER ARM EXISTS (the room dimension, and it is the only shape that works). A chat-scoped handler's argument
 *  object is supposed to carry `chat: ChatHandle | null` (`PluginHostV1["ui"]["register"]`'s `onAction`), and
 *  that handle is the per-invocation opaque token — which is MINTED INSIDE the runtime when the invocation's
 *  chat scope is set, i.e. strictly after the domain has finished building its arguments. A domain caller
 *  therefore cannot put the real handle in a string it hands down, and the two alternatives are both wrong: the
 *  token cannot be handed UP (it is a security token whose whole point is that only the guest and the membrane
 *  ever see it, and the membrane validates by identity), and passing `chat: null` into a room-scoped action
 *  would hand the guest a lie it has no way to detect.
 *
 *  So the caller passes a function of the handle and the runtime applies it at the one moment the handle
 *  exists. Every EXISTING caller keeps passing a plain string — the arm is additive, and a handler with no chat
 *  scope is called with `null`. */
export type PluginInvokeArgs = string | ((chatHandle: string | null) => string);

/** A tool the guest registered via `host.tools.register` — collected at activation. `parameters` is the
 *  guest-supplied raw JSON Schema (lifted host-side at registration); `name` is the guest-local name the
 *  host namespaces to `plugin_<slug'>_<name>` before registering into the ONE tool-use registry
 *  ({@link pluginToolWireName} — `slug'` doubles the slug's hyphens, and that is load-bearing). */
export interface PluginToolRegistration {
  readonly name: string;
  readonly displayName?: string;
  readonly replayHistory?: boolean;
  readonly description: string;
  readonly parameters: Record<string, unknown>;
  readonly handler: PluginHandlerRef;
}

/** THE ONE MINT of a plugin tool's MODEL-VISIBLE wire name, `plugin_<slug'>_<name>` (`slug'` = the install
 *  slug with `-` → `__`, because the OpenAI/MCP function-name charset has no hyphen; the DOUBLING is what
 *  makes the mint injective — the proof is on {@link pluginToolWireName} below).
 *
 *  WHY IT IS A FUNCTION AND NOT A TEMPLATE LITERAL AT THE REGISTRAR: two call sites need the same
 *  answer — `entry/compose` mints it when it registers the guest's tool, and `plugin.listSurfaces` derives it
 *  so a `tool-card` surface can be MATCHED to a persisted `ToolCallRecord.name` on the client. A second
 *  spelling of the rule would silently unmatch every card the day either changed. It lives in `contracts`
 *  because both callers are above it and the format is part of what a plugin author is promised.
 *
 *  The client never derives this: it consumes the projected name (the slug is not part of the surface wire
 *  shape, and a client-side re-spelling would be a third home). What the client DOES take from here is
 *  {@link PLUGIN_TOOL_NAME_PREFIX} — the namespace the first-party `pluginToolRenderer` claims — so the prefix
 *  it matches on and the prefix this mint emits are the same string by construction. */
export const PLUGIN_TOOL_NAME_PREFIX = "plugin_";

/** INJECTIVE, and the proof lives here because the whole app depends on it.
 *
 *  THE PROOF. `SLUG_RE` (`manifest.ts`) is `^[a-z0-9][a-z0-9-]{1,N}$` and `PLUGIN_TOOL_NAME_RE` (`ui.ts`)
 *  is `^[a-z][a-z0-9_]{0,M}$` for whatever `N`/`M` the wire-mint budget (`manifest.ts` `PLUGIN_SLUG_MAX`/
 *  `PLUGIN_TOOL_NAME_LOCAL_MAX`) currently sets — the injectivity proof below depends only on the
 *  CHARSETS, never the lengths, so it survives either cap moving: a slug contains NO `_` and never begins
 *  with `-`; a name never begins with `_`. Doubling each hyphen
 *  gives a flattened slug in which every maximal `_` run has EVEN length (exactly 2 per hyphen) and which
 *  never begins with `_`. The single `_` separator therefore lands at the end of a run of length `2k+1`
 *  (`k` = the slug's trailing hyphens) — ODD — and every run before it is even.
 *
 *  DECODE RULE (the constructive half — strip {@link PLUGIN_TOOL_NAME_PREFIX}, scan maximal `_` runs left to
 *  right, take the FIRST odd-length run; its LAST byte is the separator; everything before it is the
 *  flattened slug, `__` → `-`, and everything after it is the name). Decode is total on the image, so the
 *  mint is injective. It is stated rather than shipped: nothing in the app decodes a wire name — the client
 *  consumes the server's projected `toolWireName` and the tool-name data migration keys off the installed
 *  plugins' own slugs — so a production decoder would be an unused second home for the rule. The rule is
 *  stated here, not executed.
 *
 *  LENGTH IS A SEPARATE WALL, closed at the INPUT boundaries rather than left as a downstream refusal:
 *  `domain/tool-use`'s `TOOL_NAME_RE` caps
 *  a registry name at 64 bytes (`manifest.ts` `PLUGIN_TOOL_WIRE_NAME_MAX`, pinned to that regex by a
 *  cross-package test), and `manifest.ts`'s `PLUGIN_SLUG_MAX`/`PLUGIN_TOOL_NAME_LOCAL_MAX` are sized so
 *  `PLUGIN_TOOL_NAME_PREFIX.length + 2*slug.length + 1 + name.length` can NEVER exceed it — a slug over
 *  budget is refused at the manifest parse (contracts), a name over budget is refused at the membrane's
 *  `tools.register` (`infra/plugin-host/membrane.ts`, the guest-input trust boundary), and BOTH refusals
 *  name the length, not "collision". `registerPluginTool`'s `TOOL_NAME_RE.test` is therefore a pure
 *  BACKSTOP — unreachable by construction for a plugin-sourced name (kept loud in case a
 *  future caller bypasses either boundary), never the primary wall.
 *
 *  THE COLLISION REFUSAL AT `registerPluginTool` SURVIVES and is still reachable: one plugin
 *  registering the same tool twice, a second copy of the same slug on one shelf, and a name a first-party
 *  tool already holds. Two DIFFERENT slugs cannot flatten alike — that arm
 *  is unreachable by construction, and the proof above is what proves it. */
export function pluginToolWireName(slug: string, name: string): string {
  return `${PLUGIN_TOOL_NAME_PREFIX}${slug.replaceAll("-", "__")}_${name}`;
}

/** THE ONE MINT of a plugin's PER-CARD state key inside a character card's `data.extensions` object —
 *  `plugin_<slug>` (D148). The RESERVED residual-extensions namespace a plugin's `host.character.setCardData` /
 *  `getCardData` writes and reads (the write host-fn D148 clause b/d governs). It is a sibling of
 *  {@link pluginToolWireName}, and homed here for the SAME reason: the slug is host knowledge (the bridge stamps
 *  it from the re-validated manifest, never guest input), the format is part of what a plugin author is
 *  promised (a portable per-card blob that survives import↔export), and both
 *  the persistence write op and any reader must derive the exact same key or silently target the wrong field.
 *
 *  UNLIKE `pluginToolWireName` it does NOT transliterate the slug's hyphens at all: a card extensions object
 *  key is a JSON string with
 *  no charset restriction (the OpenAI/MCP function-name charset that forces the tool-name substitution does not
 *  apply), so D148's `plugin_<slug>` uses the RAW slug verbatim. That is unambiguous because a slug can never
 *  contain `_` (`SLUG_RE` is `[a-z0-9][a-z0-9-]{1,63}`), so the ONE `_` in the key is always the separator — and
 *  the key can collide with no promoted-to-column field (`depth_prompt`/`regex_scripts`/`fav` do not start with
 *  `plugin_`), which is the structural half of D148's inertness wall. */
export function pluginCardStateKey(slug: string): string {
  return `${PLUGIN_TOOL_NAME_PREFIX}${slug}`;
}

/** THE ONE MINT of a plugin prompt transform's registry id: `plugin:<slug>:<name>:<seq>`, where `seq` is the host's
 *  process-wide registration counter. The id is the registry's key and a log line's name, never shown to a person: it
 *  carries the slug and a counter that moves with every activation. */
export function pluginTransformId(slug: string, name: string, seq: number): string {
  return `plugin:${slug}:${name}:${seq}`;
}

/** A D50 prompt transform the guest registered via `host.transforms.register` — collected at
 *  activation. Occupies the plugin band (order 1000+, assigned by activation order). */
export interface PluginTransformRegistration {
  readonly name: string;
  readonly point: PromptTransformPoint;
  readonly handler: PluginHandlerRef;
}

/** What the host reads off a guest prompt transform's answer, written by the sandbox and read by the domain. The sandbox
 *  classifies the guest's value itself: a string is the rewritten draft, an object holding a string `abort` is the refusal
 *  of the turn, and anything else answers nothing. A guest string that happens to parse as JSON stays a draft, because the
 *  kind is the host's, never the text's. */
export const pluginTransformAnswerSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("draft"), text: z.string() }),
  z.strictObject({ kind: z.literal("abort"), reason: z.string() }),
  z.strictObject({ kind: z.literal("none") }),
]);

/** One classified answer of a guest prompt transform. */
export type PluginTransformAnswer = z.infer<typeof pluginTransformAnswerSchema>;

/** A DISPLAY transform the guest registered via `host.transforms.registerDisplay` — collected at activation.
 *  Unlike its D50 sibling it needs NO external registrar: it is read
 *  directly off the resident instance by the display round-trip verb and re-entered through the port's
 *  `invoke`, exactly as a `PluginSurfaceRegistration`'s `onAction` is. Order among a plugin's own display
 *  transforms is REGISTRATION order (the collected array's order) — the same "the guest declared it first"
 *  rule the D50 plugin band uses, and the only ordering a per-viewer fold can honestly claim. */
export interface PluginDisplayTransformRegistration {
  readonly name: string;
  readonly handler: PluginHandlerRef;
}

/** A macro the guest registered via `host.macros.register` — collected at activation.
 *  `name` is the HOST-NAMESPACED spelling (`plugin_<slug'>_<name>`, assigned domain-side from the re-validated
 *  manifest slug — never guest-supplied, and minted through {@link pluginToolWireName} so the tool plane and
 *  the macro plane can never spell one namespace two ways), so a plugin macro can shadow neither a builtin
 *  nor another plugin's.
 *  `handler` is re-entered ONCE PER TURN by the assembly pre-pass, and its (neutralized) answer is registered
 *  as that turn's value for the macro — plugin macros are DATA into the ONE kit engine, never a second one. */
export interface PluginMacroRegistration {
  readonly name: string;
  readonly description: string;
  readonly handler: PluginHandlerRef;
}

/** An event subscription the guest registered via `host.events.on` — the type is the SAME closed
 *  Tier-1 trigger taxonomy the automation watcher reads (plugins get no private event vocabulary). */
export interface PluginEventSubscription {
  readonly type: ChatTriggerType | DomainTriggerType;
  readonly handler: PluginHandlerRef;
}

/** A PRIVATE plugin-event subscription the guest registered via `host.pubsub.on`. This is
 *  a DIFFERENT plane from {@link PluginEventSubscription} and the difference is the whole forgery wall: the
 *  Tier-1 trigger taxonomy is the DOMAIN's closed vocabulary (a plugin-emitted one would be a forged fact),
 *  whereas this plane is INSTALLER-PRIVATE and plugin-authored — `emitterSlug`/`name` are free-text
 *  channel coordinates, never a `TriggerFact`, never entering a domain/chat bus, and never crossing to another
 *  user. `emitterSlug` names WHICH of the installer's plugins to listen to (the emitter stamps its own slug
 *  host-side, so a subscriber can listen but never forge a publication). */
export interface PluginPubsubSubscription {
  readonly emitterSlug: string;
  readonly name: string;
  readonly handler: PluginHandlerRef;
}

/** A private-event channel NAME — the surface-id ident grammar (a bounded programmatic key, never arbitrary
 *  text): a channel coordinate keys the resident bus map, so an unbounded one is an unbounded-key DoS. */
export const PLUGIN_PUBSUB_NAME_RE = /^[a-z][a-z0-9_]{0,40}$/;
/** How many `host.pubsub.on` subscriptions ONE resident plugin may register. Each pins a guest handler handle for
 *  the instance lifetime + a resident bus map entry; bounding the count keeps the bus map bounded (the count is
 *  small because a plugin listens to a handful of sibling channels, not hundreds). Extra subscriptions past the
 *  cap are a REGISTRATION refusal (logged, the subscription absent), never activation-fatal. */
export const PLUGIN_PUBSUB_SUBSCRIPTIONS_MAX = 32;
/** The per-emit `data` serialized-size ceiling — a private plugin event is a SIGNAL, not a document (the
 *  `ui.setState` 16 KiB posture). It bounds the fan-out cost: one emit is re-delivered to every subscriber, so a
 *  tight per-emit cap is what keeps a fan-out bounded. Over cap is a REFUSAL (a rejected guest promise). */
export const PLUGIN_PUBSUB_PAYLOAD_MAX_BYTES = 16_384;
/** The deepest cascade level a plugin's handler may run at. A handler run its installer's own plugin command caused,
 *  a pubsub delivery that command's emit opened or a trigger fact its host call raised, runs one level deeper than that
 *  command; every other invocation runs at 0. So an announcement reaches its listeners and one reply from them reaches
 *  theirs, and a plugin that wakes itself, or two that wake each other, stop there at any rate. */
export const PLUGIN_CASCADE_DEPTH_MAX = 2;

/** A UI surface the guest registered via `host.ui.register` — collected at activation.
 *  Unlike tools/transforms/events, a surface needs NO external registrar: it is READ directly off
 *  the resident instance by `plugin.listSurfaces`, and its `onAction` handler is re-entered by
 *  `plugin.invokeUiAction` through the port's `invoke`. `spec` is the guest-supplied declarative node tree
 *  (zod-validated host-side at collection — an invalid spec is a REGISTRATION refusal, the surface absent, never
 *  activation-fatal); `onAction` is the opaque handler ref the action round-trip re-invokes (absent = a
 *  display-only surface with no actions). `anchor`/`tier`/`spec` are the shared vocabulary (`ui.ts`). */
export type PluginSurfaceRegistration = PluginSurfaceRegistrationMeta &
  (
    | {
        readonly tier: Exclude<PluginSurfaceRegistrationMeta["tier"], "frame">;
        readonly onAction?: PluginHandlerRef;
        readonly frame?: never;
      }
    | {
        readonly tier: "frame";
        /** Frame document bytes stay on the server; only the owner's plugin-frame route reads them. */
        readonly frame: PluginFrameBody;
        readonly onAction?: never;
      }
  );

/** A COMMAND the guest registered via `host.ui.registerCommand` — collected at activation.
 *  Like a surface it needs NO external registrar: it is read directly off the resident instance by
 *  `plugin.listCommands` (which the `/plugin` dispatcher and the command palette both fan off) and re-entered
 *  by `plugin.invokeUiCommand` through the port's `invoke`. `onRun` is REQUIRED — unlike a surface, a command
 *  with nothing to run is not a display-only affordance, it is a dead menu row. */
export type PluginCommandRegistration = PluginCommandRegistrationMeta & {
  readonly onRun: PluginHandlerRef;
};

/** A resident guest instance's collected registrations — what `main.js` registered at activation. The
 *  concrete runtime carries the guest handles + log ring internally (opaque to the domain, read via the port);
 *  the domain reads only these registration records to hand to the registrar ops (tools/transforms/events) or,
 *  for `surfaces`/`commands`, to project directly to the client + re-enter on an action. */
export interface PluginInstance {
  readonly tools: readonly PluginToolRegistration[];
  readonly transforms: readonly PluginTransformRegistration[];
  readonly events: readonly PluginEventSubscription[];
  readonly surfaces: readonly PluginSurfaceRegistration[];
  readonly commands: readonly PluginCommandRegistration[];
  /** Read directly off the instance by the display round-trip (no registrar), like `surfaces`. */
  readonly displayTransforms: readonly PluginDisplayTransformRegistration[];
  /** Handed to the macro registrar, which resolves each ONCE per turn into the turn's registry. */
  readonly macros: readonly PluginMacroRegistration[];
  /** The private plugin-event subscriptions, handed to the pubsub registrar (the `events` pattern),
   *  which wires each onto the INSTALLER-scoped resident plugin-event bus. Never the domain fan-out. */
  readonly pubsub: readonly PluginPubsubSubscription[];
}

/** What a dev run asks of a bundle: its activation alone, or one registered tool or command after it. */
export type PluginTrialCall =
  | { readonly kind: "activate" }
  | { readonly kind: "tool"; readonly name: string; readonly args: string }
  | { readonly kind: "command"; readonly name: string };

/** What a dev run registered, by kind: each tool, transform, command, display transform and macro by name, each event
 *  by type, each surface by id and each private subscription by emitter and name. */
export type PluginTrialRegistrations = Readonly<Record<keyof PluginInstance, readonly string[]>>;

/** One broker budget an owner draws on: what it holds now against what it may hold now. */
export interface PluginBudgetUse {
  readonly used: number;
  readonly limit: number;
}

/** The limits one guest run ends at, in milliseconds. A run ends at its CPU account, and a run that stops executing
 *  bytecode ends at its wall. */
export interface PluginRunLimits {
  /** A `js` script: no grants, no host bridge. */
  readonly scriptCpuMs: number;
  readonly scriptWallMs: number;
  /** A dev run's plugin: its activation and its one call each run under a resident invocation's limits. */
  readonly devRunCpuMs: number;
  readonly devRunWallMs: number;
}

/** What one owner's plugin runs draw on at the broker (D349). `workers` is the Workers the owner has in use against
 *  the most it may hold, which is every Worker while it is the only owner who can run plugin code and all but one once
 *  another can. `queue` is its requests waiting for a Worker against the most it may queue. */
export interface PluginOwnerBudgets {
  readonly workers: PluginBudgetUse;
  readonly queue: PluginBudgetUse;
  readonly run: PluginRunLimits;
}

/** How a dev run went: the funnel refused the bundle, its `main.js` failed, or it activated and ran the call. */
export type PluginTrialOutcome =
  | { readonly kind: "refused"; readonly error: string }
  | { readonly kind: "activation-failed"; readonly error: string; readonly log: readonly PluginLogView[] }
  | {
      readonly kind: "ran";
      readonly registrations: PluginTrialRegistrations;
      readonly log: readonly PluginLogView[];
      /** The handler's answer or failure; absent for an activation-only run. */
      readonly call?: { readonly ok: true; readonly value: string } | { readonly ok: false; readonly error: string };
    };
