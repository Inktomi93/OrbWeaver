// @orb/contracts/automation — the automation vocabulary: the closed trigger taxonomy + fire-outcome tuple
// (rider slice, so the `@orb/db` CHECKs can derive them), the global-variable plane, the action union,
// the `TriggerFact` + CEL-env shapes and the `AutomationBusEvent` union. The trigger id IS the source event
// discriminator — no third event vocabulary. Every tuple member is wired: a member enters a tuple only with its
// emit sites and its fact shape. A rule op another server domain reads keeps its params here (D367). The closed
// trigger/action tuples and their caps live in `./vocabulary.ts`, a leaf the label and teaching modules can name
// at runtime without cycling back through this barrel.

// Strip mode: these schemas also read stored rows, which can carry keys this release does not declare; the wire parses a strict form (`strictTwin` or a `.strict()` view).
import type { AutomationFireId, AutomationRuleId, AutomationSuggestionId, ChatId, MessageId, PluginId, UserId } from "@orb/kit/ids";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import type { JsonObject } from "@orb/kit/json";
import { boundedJsonObjectSchema, jsonObjectSchema } from "@orb/kit/json";
import { stableStringify } from "@orb/kit/stable-stringify";
import type { MemberMap } from "@orb/kit/strings";
import type { IanaTimeZone } from "@orb/kit/time";
import { reportedTimeZoneSchema, UTC_TIME_ZONE } from "@orb/kit/time";
import { ENTRY_POSITIONS } from "@orb/kit/world-info";
import { z } from "zod";
import type { VisibleRoomRef } from "#chat";
import { PROMPT_TRANSFORM_POINTS, visibleRoomRefSchema } from "#chat";
import type { Principal } from "#identity";
import { generateImageActionArgsSchema } from "#imagery";
import { AUTOMATION_NOTICE_COOLDOWN_SECONDS, NOTIFICATION_RECIPIENTS } from "#notifications";
import type { TurnOrigin } from "../chat/bus.ts";
import type { RoutableTask } from "../inference/tasks.ts";
import type { AutomationCelEnv, TriggerFact } from "./cel.ts";
import type { RulePresetId, RulePresetKnobValues, RulePresetView } from "./presets.ts";
import { rulePresetIdSchema, rulePresetKnobOutputValuesSchema } from "./presets.ts";
import type { AutomationActionType, ChatTriggerType, DomainTriggerType } from "./vocabulary.ts";
import {
  AUTOMATION_ACTION_TYPES,
  AUTOMATION_RULE_DEFAULT_MAX_FIRES_PER_HOUR,
  AUTOMATION_RULE_MAX_FIRES_PER_HOUR,
  AUTOMATION_RULE_NAME_MAX_CHARS,
  CHAT_TRIGGER_TYPES,
  DOMAIN_TRIGGER_TYPES,
} from "./vocabulary.ts";

// The closed trigger/action vocabulary and the caps it is described by live in `./vocabulary.ts`, a LEAF: the label
// and teaching modules this barrel re-exports must name them at RUNTIME, and an import of this file from either
// would be a cycle. Imported here for the schemas below, re-exported at the tail so consumers keep one door.

// A rule's trigger: `{bus, type}` where `type` is a member of that bus's source union — no third
//  vocabulary. The db pairs the two columns with a bus↔tuple CHECK derived from the same tuples.
const automationTriggerSchema = z.discriminatedUnion("bus", [
  z.strictObject({ bus: z.literal("chat"), type: z.enum(CHAT_TRIGGER_TYPES) }),
  z.strictObject({ bus: z.literal("domain"), type: z.enum(DOMAIN_TRIGGER_TYPES) }),
]);
export type AutomationTrigger = z.infer<typeof automationTriggerSchema>;

/** The two trigger tuples as MEMBERSHIP sets — the one mechanism every bus classification reads.
 *  Built once at module load; the tuples are `as const`, so a widening is a tuple edit and nothing else. */
const CHAT_TRIGGER_SET: ReadonlySet<string> = new Set(CHAT_TRIGGER_TYPES);
const DOMAIN_TRIGGER_SET: ReadonlySet<string> = new Set(DOMAIN_TRIGGER_TYPES);

/** WHICH BUS an event type is trigger vocabulary on — `null` when it is on NEITHER tuple (a bus member
 *  automation does not trigger on: a `delta`/`warning` chat beat, a `crew.*`/`rpg.*` domain mirror).
 *
 *  IT IS TUPLE MEMBERSHIP, NEVER PUNCTUATION. Classifying by "does the type contain a dot" reads a property
 *  of today's NAMES rather than of the taxonomy: nothing makes every `DomainEventType` dot-namespaced or
 *  forbids a `ChatBusEvent` from carrying a dot, so a future member of either union would silently route
 *  through the WRONG pre-check and rule loader while sitting correctly in the trigger map. The tuples above
 *  are the authority the db's bus↔type CHECK is generated from; reading them is the only classification that
 *  cannot drift from what a rule can store.
 *
 *  The two tuples are DISJOINT, because
 *  membership order would otherwise decide a shared member's bus silently. */
export function triggerBusOf(type: string): AutomationTriggerBus | null {
  if (CHAT_TRIGGER_SET.has(type)) {
    return "chat";
  }
  return DOMAIN_TRIGGER_SET.has(type) ? "domain" : null;
}

/** The `AutomationTrigger` for one trigger TYPE — the bus DERIVED from which tuple the member belongs to.
 *
 *  ONE HOME FOR THE PAIRING. The db binds `trigger_bus` to `trigger_type` with a CHECK generated from
 *  these same two tuples, so any producer that spells the pair by hand can spell it wrong and only discover
 *  it at the insert. Preset defs name a TYPE and let this answer for the bus, which makes a cross-bus pair
 *  unrepresentable rather than merely refused.
 *
 *  Closed input, total answer: the parameter is the union of both tuples, so {@link triggerBusOf} cannot
 *  return `null` here and the `domain` test is the whole branch. */
export function automationTriggerFor(type: ChatTriggerType | DomainTriggerType): AutomationTrigger {
  return triggerBusOf(type) === "domain" ? { bus: "domain", type: type as DomainTriggerType } : { bus: "chat", type: type as ChatTriggerType };
}

/** The two source buses — tied to the trigger union's discriminant. */
export const AUTOMATION_TRIGGER_BUSES = ["chat", "domain"] as const satisfies readonly AutomationTrigger["bus"][];
export type AutomationTriggerBus = (typeof AUTOMATION_TRIGGER_BUSES)[number];

/** Who made a rule: its user through the rule editor or a preset, or their buddy through an approved proposal (D364).
 *  Only the buddy's approval path stamps `buddy`; no rule input carries the field. */
export const RULE_ORIGINS = ["user", "buddy"] as const;
export type RuleOrigin = (typeof RULE_ORIGINS)[number];

/** Every terminal a dispatch can record for a rule×event: the fire log is the per-hour RATE-cap source
 *  + the host's "why didn't my rule fire" answer + testRun provenance. `budget_refused` = the fire-rate
 *  cap (cooldown / per-rule-hour / per-chat-hour) turned the rule away this event — the rule stays healthy. */
export const AUTOMATION_FIRE_OUTCOMES = [
  "fired",
  "predicate_false",
  "predicate_error",
  "budget_refused",
  "depth_refused",
  "action_error",
  "authority_refused",
  "test_run",
] as const;
export type AutomationFireOutcome = (typeof AUTOMATION_FIRE_OUTCOMES)[number];
const automationFireOutcomeSchema = z.enum(AUTOMATION_FIRE_OUTCOMES) satisfies z.ZodType<AutomationFireOutcome>;

/** The `automation.listFires` fire-log page CEILING, enforced at the transport trust boundary (the
 *  `CHARACTER_LIST_MAX_LIMIT` precedent) — the host-only debug surface is a growing per-rule catalog, so an
 *  over-bound ask is a BAD_REQUEST rather than an unbounded log fetch. */
export const AUTOMATION_FIRES_LIST_MAX_LIMIT = 200;

// ── the per-user global-variable plane ────────────────────────────────────────────────────────────
// The KV substrate caps live here (the ONE home) — `@orb/db`'s CHECK-generating DDL imports them so the
// SQL bound and the app-validation bound can never drift. `key` is char-capped; `value` is a string with
// a BYTE cap (JSON-in-a-string for structure) enforced at the verb (SQLite counts chars, the app counts
// bytes — the DDL casts to blob to match).

export const GLOBAL_VARIABLE_KEY_MAX_CHARS = 128;
export const GLOBAL_VARIABLE_VALUE_MAX_BYTES = 65_536; // 64 KiB
/** The distinct keys one chat turn's `{{setglobalvar}}` writes may store; card text is untrusted, so a later key is dropped. */
export const GLOBAL_VARIABLE_TURN_WRITES_MAX = 16;
/** A chat turn's `{{setglobalvar}}` creates no new key once its owner holds this many; it may still update a held key. */
export const GLOBAL_VARIABLE_MACRO_KEYS_MAX = 256;
/** The owner's per-user global plane as one chat turn's macro read cache; automation owns the table. */
export type LoadGlobalVariablesOp = (ownerId: UserId) => Promise<Record<string, string>>;

const NUL = "\u0000";

/** Whether `text` holds a NUL. A store whose text a guest or plugin UI writes refuses one: the database driver
 *  returns TEXT cut at its first NUL, so a stored NUL would read back as a different string. */
export function containsNul(text: string): boolean {
  return text.includes(NUL);
}

/** `schema` refusing a string that holds a NUL ({@link containsNul}). */
export function withoutNul<S extends z.ZodType<string, string>>(schema: S): S {
  return schema.refine((text) => !containsNul(text), { error: "must not contain a NUL character" });
}

export const globalVariableKeySchema = withoutNul(z.string().min(1).max(GLOBAL_VARIABLE_KEY_MAX_CHARS));

/** The CEILING on the per-owner rate-cap belt.
 *
 *  A BELT NEEDS A TOP OR IT IS NOT A BELT. The per-RULE cap is 0..240 (`persistence/validate.ts`), and
 *  without an upper bound here the wire's `int().min(0)` and the verb's "take whatever arrived" let an owner
 *  set a nine-digit ceiling, so the loop-safety belt bounds nothing while still reading as configured.
 *  3600 = one fire per second, the rate past which "cap" stops describing anything a runaway
 *  rule could be held to — well above the 120 default and above any plausible sum of per-rule caps.
 *
 *  ONE HOME, TWO ENFORCERS (the `AUTOMATION_VARIABLE_VALUE_MAX` posture): the domain verb
 *  (`setOwnerBudgets`) holds the AUTHORITATIVE bound — it is reachable from compose without the
 *  transport — and the tRPC input schema mirrors it so an over-bound ask is a BAD_REQUEST at the trust
 *  boundary rather than a domain throw. */
export const AUTOMATION_BUDGET_MAX_FIRES_PER_HOUR = 3600;

// ── the per-OWNER rate-cap plane (the owner-global lane's loop-safety belt) ────────────────────
// The per-chat belt above counts a chat's fires, so it cannot bound a global (chat-less) rule. A global rule
// therefore counts against an owner-keyed table (`automation_owner_budgets`), and the dispatch reads
// whichever belt matches the rule's own scope.
//
// WHY A GLOBAL RULE NEEDS ITS OWN BELT AT ALL: the per-rule/hour cap still applies to it, but the SECOND
// belt — the one that bounds a whole scope rather than one rule — has no chat to key on. Without this
// table a runaway global rule multiplies by the owner's entire library instead of by one room, which is
// exactly the hammering the belt exists to bound. It is a runaway-loop belt and NOT a spend ceiling.

/** The per-OWNER fire-rate ceiling default — the value the write path stamps on a fresh
 *  `automation_owner_budgets` row (mirrored by that table's DDL column default: ONE app-side home, the DDL
 *  derives it).
 *
 *  It is the SAME 120 as the per-chat cap, and that is a decision rather than a copy: an owner-global rule
 *  fires on DOMAIN events (a card import, a book edit) — bursty but human-paced — so the honest starting
 *  ceiling is the one the per-chat belt already proved liveable, and the owner raises it from the pane. */
export const AUTOMATION_OWNER_BUDGET_DEFAULTS = {
  maxFiresPerHour: 120,
} as const;

/** The owner-global rate-cap read model (`getOwnerBudgets`) — the caller's own ceiling. Carries no
 *  `ownerId`: the plane is single-owned, so a view is always the caller's own. */
export interface OwnerBudgetView {
  readonly maxFiresPerHour: number;
}

export const ownerBudgetViewSchema = z.strictObject({ maxFiresPerHour: z.number() }) satisfies z.ZodType<OwnerBudgetView>;

// ── the action union ─────────────────────────────────────────────────────────────────────────────
// Every arm: a snake_case `type` discriminator, an inline arg schema, capped rendered outputs. The
// agents/rpg/force-activate domains have no arm typed here — a rebuild mints theirs onto
// `AUTOMATION_ACTION_TYPES`. The `generate_image` arm does NOT own its shape — it
// EXTENDS `@orb/contracts/imagery`'s `generateImageActionArgsSchema` (one home per shape —
// Spine-TypeScript-and-Patterns §7.5).

/** The closed action-arm discriminators. A new arm fails the `ARM_EXECUTORS` mapped-type in the
 *  domain engine (exhaustive-dispatch).
 *
 *  `run_tool` is D146 clause (a) made concrete, and it is the reason that clause exists: a PLUGIN extends what
 *  automation can DO without this tuple growing per contributor. The union member is FIRST-PARTY and
 *  `tsc`-forced like every other member; the open-world contributor name rides INSIDE its payload
 *  (`run_tool.name`). Adding an open arm — a `type: string` escape, a `plugin_*` wildcard member — is the
 *  banned move: it defeats every exhaustive dispatch downstream (Spine-TypeScript-and-Patterns.md "String-union dispatch discipline"). */
// The SCOPE an arm needs from the rule that carries it. A rule is `chatId: ChatId | null` and NULL
//  means owner-global (`db/schema/automation.ts`), so half the arm surface has no room to act in.
const AUTOMATION_ARM_SCOPES = ["chat-required", "chat-independent"] as const;
export type AutomationArmScope = (typeof AUTOMATION_ARM_SCOPES)[number];

/** THE VARIABLE PLANE an arm writes: the room's own runtime fold, or the AUTHOR's per-user globals. Two arms
 *  name it (`set_variable.scope`, `run_tool.resultScope`) and both must mean the same thing by it.
 *
 *  IT IS A DIFFERENT AXIS FROM `RULE_PRESET_SCOPES`, which happens to share its members, and homing it
 *  separately is the point rather than an accident: one answers "which KV store does this write land in", the
 *  other "which lane does this rule live on". They are equal today by coincidence — a third variable plane
 *  would grow this tuple and must NOT grow that one — so deriving either from the other would couple two
 *  unrelated vocabularies through their current spelling. */
export const AUTOMATION_VARIABLE_SCOPES = ["chat", "global"] as const;
export type AutomationVariableScope = (typeof AUTOMATION_VARIABLE_SCOPES)[number];

// The ordered action arms live in `./vocabulary.ts` (a leaf: the label module and the teaching name them at runtime).

/** WHICH ARMS NEED A ROOM. The exhaustive `Record<AutomationActionType, AutomationArmScope>` the scope
 *  axis is decided by: a new arm fails `tsc` here until it declares, so "can this act happen with no chat?"
 *  can never be answered by omission. The domain's mint validation reads THIS and nothing else for the
 *  per-TYPE half of the question (`domain/automation/persistence/validate.ts`).
 *
 *  EVERY `chat-required` ROW IS A CODE FACT, not a judgment call — each names the thing that would be
 *  `undefined` without a chat:
 *   • `surface_quick_reply` — the chips ride the per-CHAT automation bus (`quickReplySurfaced.chatId`).
 *   • `trigger_turn` — a turn happens IN a room (`AutomationTurnRequest.chatId`).
 *   • `set_chat_background` — the written background is the CHAT's carried one.
 *   • `transform_draft` — it rewrites a turn's draft, and a turn is a room's.
 *   • `post_notification` — the `automation-notice` wire member's `chatId` is REQUIRED
 *     (`@orb/contracts/notifications`) AND its recipients are resolved over the chat's present members.
 *   • `run_analysis` — every read window it thinks over is a chat-scoped canon read.
 *  This Record is the corrected home of that list.
 *
 *  `generate_image` IS `chat-independent`: the request's `chatId` is nullable so the owner-global lane's
 *  living-library preset is admissible at all. It is admissible NARROWLY — a global `generate_image` must be
 *  `quiet` (a non-quiet generation POSTS into a chat) and must ride a caption mode (the text-EXTRACTION modes
 *  read a chat's recent canon through the quiet shaper). Both refinements are the domain's, beside the two
 *  per-arm PLANE refinements this per-TYPE Record structurally cannot express: `set_variable.scope` and
 *  `run_tool.resultScope` may name the `chat` plane, which is a room's variable fold.
 *
 *  THE KEYS ARE BRACKETED (`["set_variable"]:`) for the reason `IMAGERY_CAPTION_SLOT_IDS` is
 *  (`@orb/contracts/imagery`): the arm vocabulary is snake_case WIRE data, and a bare snake_case PROPERTY
 *  name trips `useNamingConvention` — a computed string key is DATA and does not, so this Record needs no
 *  suppression. The `Record<…>` ANNOTATION (not `satisfies`) is the exhaustiveness pin: a missing arm and an
 *  unknown arm are both `tsc` errors, which is the whole enforcement this axis claims. */
export const AUTOMATION_ARM_SCOPE: Record<AutomationActionType, AutomationArmScope> = {
  ["set_variable"]: "chat-independent",
  ["transform_draft"]: "chat-required",
  ["insert_world_info_entry"]: "chat-independent",
  ["surface_quick_reply"]: "chat-required",
  ["post_notification"]: "chat-required",
  ["trigger_turn"]: "chat-required",
  ["generate_image"]: "chat-independent",
  ["set_chat_background"]: "chat-required",
  ["run_analysis"]: "chat-required",
  ["run_tool"]: "chat-independent",
};

/** WHICH ROUTABLE TASK an arm spends through the RULE'S OWN binding: compose passes the rule as the binding actor
 *  on exactly these arms' resolves (`entry/compose/automation-plugin.ts`), so a connection the author bound to the
 *  rule is used before their own role binding. `run_analysis` is `chat` because its confirmed turn suggestion rides
 *  the same turn seam. `null` ⇒ the arm spends nothing through a rule binding. A rule's connection editor offers
 *  exactly these tasks. Bracketed keys for the reason {@link AUTOMATION_ARM_SCOPE} states. */
export const AUTOMATION_ARM_BINDING_TASK: Record<AutomationActionType, RoutableTask | null> = {
  ["set_variable"]: null,
  ["transform_draft"]: null,
  ["insert_world_info_entry"]: null,
  ["surface_quick_reply"]: null,
  ["post_notification"]: null,
  ["trigger_turn"]: "chat",
  ["generate_image"]: "generateImage",
  ["set_chat_background"]: null,
  ["run_analysis"]: "chat",
  ["run_tool"]: null,
};

// Rendered/stored bounds (named — `noMagicNumbers`).
const VAR_KEY_MAX = 128;
/** A variable key a rule names (`set_variable.key`, `run_tool.resultVar`, `run_analysis`'s score key). It refuses a
 *  NUL at authoring for the reason {@link containsNul} gives: the key would read back as a different one. */
const automationVariableKeySchema = withoutNul(z.string().min(1).max(VAR_KEY_MAX));
/** The chat/global variable VALUE bound, in characters. ONE home, TWO enforcers: the `set_variable` arm's
 *  authoring cap (its `value` is a template a human wrote), and the `run_tool` arm's CAPTURE truncation, where
 *  the bound stops being cosmetic — a captured tool result is a CONTRIBUTOR's bytes, and the variable plane is
 *  a small KV that rides the CEL env into every later predicate and every later template render on that chat,
 *  not a document store. Exported for that second enforcer (the arm executor truncates to it). */
export const AUTOMATION_VARIABLE_VALUE_MAX = 4096;
const TRANSFORM_TEMPLATE_MAX = 8192;
const WI_ENTRY_KEY_MAX = 256;
const WI_KEYS_MAX = 16;
const WI_CONTENT_MAX = 8192;
/** Quick-reply chip caps, shared by the rule arm's authoring schema and the plugin emitter. */
export const QUICK_REPLY_LABEL_MAX = 80;
export const QUICK_REPLY_SEND_MAX = 2048;
const QUICK_REPLY_MIN_CHOICES = 1;
export const QUICK_REPLY_MAX_CHOICES = 4;
const NOTIFICATION_MESSAGE_MAX = 200;
const GUIDED_TEMPLATE_MAX = 4096;
const AUTOBG_INSTRUCTION_MAX = 512;
/** The `run_tool` arm's tool-NAME cap. LENGTH only, deliberately: the authoritative name contract is the
 *  registry's own charset (`TOOL_NAME_RE`, `domain/tool-use/contract/params.ts` — the OpenAI-function ∩
 *  MCP-tool intersection), and a rule's name is checked against the LIVE REGISTRY at mint by the automation
 *  domain's `persistence/validate.ts`, which is a stronger test than any regex re-spelling here. Re-declaring it
 *  in `contracts` would be a second home for one shape (§5.4) that could drift from the registry it describes;
 *  the cap is here only so an oversized string cannot be stored. 64 = the registry charset's own bound. */
const TOOL_NAME_MAX = 64;
/** The `run_tool` arm's rendered-args cap. Sized to `TRANSFORM_TEMPLATE_MAX`'s class: the template renders to a
 *  JSON document a guest tool's lifted zod schema then parses, so the bound is "a config-authored argument
 *  object", not a prompt. */
const TOOL_ARGS_TEMPLATE_MAX = 8192;
/** The ordered action-arm cap. A rule carries 1..8 arms. */
const AUTOMATION_ACTION_ARMS_MIN = 1;
export const AUTOMATION_ACTION_ARMS_MAX = 8;
/** Consecutive predicate, action or authority errors after which the dispatch turns a rule off. */
export const AUTOMATION_CONSECUTIVE_ERROR_CEILING = 20;

/** The `run_analysis` arm's stored-GUIDANCE cap, in characters. ONE home, TWO enforcers (the
 *  `GLOBAL_VARIABLE_*` pattern above): the analysis applier SLICES the model's guidance to this bound at the
 *  write boundary, and the `automation_rule_state.guidance` DDL CHECK mirrors the same value — so the app
 *  bound and the SQL bound can never drift. Sized to the steer-line class (a guidance line is ONE concrete
 *  narrator instruction, not a document). */
export const ANALYSIS_GUIDANCE_MAX = 600;
/** The `run_analysis` arm's authored TASK BRIEF cap — a paragraph-class instruction (the `LORE_NOTE` class),
 *  not the 8 KiB template ceiling: the brief rides every pass's prompt, so its bound is a prompt budget. */
const ANALYSIS_BRIEF_MAX = 2000;
/** The host's standing STEER knob cap — one steer-line-class sentence rides every pass. */
const ANALYSIS_STEER_MAX = 600;
/** A route's APPLY posture: `direct` executes at fire time; `confirm` raises a confirm card and executes
 *  only on the host's yes. Declared ONCE as a tuple and derived (§5.5 — no inline union re-spell). */
export const ANALYSIS_APPLY_MODES = ["direct", "confirm"] as const;
/** The `setVariable` route's NUMERIC-SCORE value contract: the ONLY shape an analysis pass may publish
 *  into the member-visible chat-vars plane (the needle — the single ruled exception). The
 *  applier writes `String(clamp(int(score), 0..ANALYSIS_SCORE_MAX))` and NOTHING ELSE — arcs, twists and
 *  guidance are disjoint payload fields no code path hands to the vars writer. */
export const ANALYSIS_SCORE_MAX = 10;
/** The prose-audit route's REWRITE body cap, in characters. It bounds three things at once and they
 *  must agree: the model's emitted `rewrite.text`, the before/after strings the host-only card event carries
 *  for its diff, and the content the confirmed apply writes into a message variant. Sized to a long RP reply
 *  (the class `WI_CONTENT_MAX` is sized for) rather than a document — a rewrite that would not fit was never a
 *  conservative repair of one reply. */
export const ANALYSIS_REWRITE_MAX = 8000;
/** The one-phrase FLAW the audit names on the card ("contradicts the locked door", "speaks for Mira").
 *  Summary-class: it rides `AUTOMATION_SUGGESTION_SUMMARY_MAX` after the question wrapper. */
export const ANALYSIS_REWRITE_ISSUE_MAX = 120;
/** The needle — the ONE chat variable the tension score publishes into, shared by the preset that
 *  authors the `vars` route and the client meter that renders it.
 *
 *  IT LIVES IN `contracts` FOR THE SAME REASON EVERY WIRE SHAPE DOES: two packages must agree on it and
 *  neither may re-spell it. The remaining preset variable keys (`debt`, `lastBeatMs`) are domain-local
 *  constants because nothing outside the server reads them yet; this one and the clock pair below are read by
 *  a client surface, so a server-side literal would make the client's own literal the second home of one
 *  name. It is a CONSTANT and never a knob for the reason `contract/presets.ts` states: a knob-supplied key is
 *  interpolated into a CEL IDENTIFIER position (`has(vars.<k>)`), which is both an injection surface and a
 *  value the meter would have no way to learn. */
export const NEEDLE_TENSION_VAR_KEY = "tension";

/** The clock pair (`clockFires`) — the two chat variables the `SegmentedClock` flank widget renders:
 *  the current FILL and the threshold it fills TO. Both live in `contracts` for the `NEEDLE_TENSION_VAR_KEY`
 *  reason: the clock preset AUTHORS them into the member-visible `vars` plane (one rule increments the fill and
 *  publishes the max, both free `set_variable` arms) and the client meter READS them back through
 *  `chat.getRuntimeVariables`, so the two packages must agree on one spelling.
 *
 *  WHY THE MAX IS A PUBLISHED VARIABLE and not read from the rule: the threshold is a mint-time knob that
 *  lands as a LITERAL inside the rule's CEL predicate (`int(vars.clock) >= N`), which no member-visible read exposes
 *  and which the client may not re-derive (a predicate is server logic — `contract/presets.ts`). Publishing N
 *  as a sibling variable is the correct home: the data the widget needs comes from the plane it already
 *  reads, member-gated exactly like the fill. Both are CONSTANTS, never knobs, for the CEL-identifier reason
 *  above. */
export const CLOCK_VAR_KEY = "clock";
export const CLOCK_MAX_VAR_KEY = "clockMax";

/** How a surfaced chip's text is CONSUMED when the member clicks it (the in-chat control seam):
 *  `send` fires it as that member's next turn immediately; `compose` seeds their composer draft so they
 *  own and edit it before sending. The pair is the wire half of the client's control-mode axis (the
 *  client's `CHAT_CONTROL_MODES` derives from this tuple and adds `execute`, which no chip can carry — an
 *  arm-surfaced control never runs a verb). WHY the field exists: the authoring law "chip text is diegetic
 *  or compose-mode, never member-attributed director voice" has no lever without it — a per-chat GAME knob
 *  (`cyoaChoiceBehavior`) is readable by the `:::choices` fence renderer but not by a rule-surfaced chip. */
export const QUICK_REPLY_MODES = ["send", "compose"] as const;
export type QuickReplyMode = (typeof QUICK_REPLY_MODES)[number];

/** The arms that COST something to run: a model call the rule author funds. The machine-readable spend
 *  set the fire-rate REFUSAL path reads: a `budget_refused` on a
 *  rule carrying one of these raises the "rate-capped — run it now?" invitation, ON by default.
 *  The tuple is exact-as-built, never forward-declared: an arm joins only on its own landing.
 *
 *  NOT the same axis as the CONFIRM-FIRST (suggestible) set below: SPEND is about who pays and therefore what
 *  a rate refusal may offer to re-run; suggestible is about CONSENT — which arms a host may be asked to
 *  approve before they act. `set_chat_background` is suggestible and not spend-classed for exactly that
 *  reason (its quiet pick is cheap, but it changes what the room LOOKS like).
 *
 *  `run_tool` is spend-classed CONSERVATIVELY and that is the honest reading, not a guess: the arm hands control
 *  to a contributor's own code, and the capabilities a plugin can hold include `llm.quiet` (a model call on the
 *  installer's connection), `net.fetch`, and image generation. The host therefore gets the "rate-capped — run
 *  it now?" invitation when a run_tool rule is turned away by the fire-rate cap, which is the correct offer:
 *  the money at stake is the author's own. */
export const SPEND_ARM_TYPES = ["trigger_turn", "generate_image", "run_analysis", "run_tool"] as const satisfies readonly AutomationActionType[];

/** The CONFIRM-FIRST flag, carried by the SUGGESTIBLE arms and by nothing else (the shape IS the
 *  vocabulary: `SuggestibleArmType` below is derived from which arms carry it, so the two can never drift).
 *  `true` ⇒ at fire time the arm STASHES a pending suggestion instead of acting, and a HOST confirm executes
 *  the stored arm.
 *
 *  WHY IT LIVES ON THE ARM AND NOT ON THE RULE: the stored record's executable half is ONE arm
 *  (`resolvedArm`), so the arm is the unit whose posture this describes; and `automation_rules` carries no
 *  `confirm_first` column — the pending ask lives in RAM, and a rule COLUMN for the authoring
 *  half would be a schema change this shape does not own. A preset's own `confirmFirst` substitutes onto its
 *  arms at mint. `.default(false)` keeps every stored rule byte-identical in behavior. */
const confirmFirstSchema = z.boolean().default(false);

export const automationActionSchema = z.discriminatedUnion("type", [
  // 1.1 set a chat/global variable (free — no model call).
  z
    .object({
      type: z.literal("set_variable"),
      scope: z.enum(AUTOMATION_VARIABLE_SCOPES),
      key: automationVariableKeySchema,
      op: z.enum(["set", "inc", "dec", "delete"]),
      value: z.string().max(AUTOMATION_VARIABLE_VALUE_MAX).optional(),
    })
    .strip(),
  // 1.2 run a macro template over the draft (the D50 PromptTransform seam).
  // `.min(1)` like the `run_analysis.brief` / `run_tool.name` arms: an arm with NO BODY is not a
  // configuration, it is an unfinished one, and this arm's blank would be DESTRUCTIVE rather than inert — a blank
  // template renders to "" and REPLACES the user's draft with nothing. The runtime half is
  // held at the seam (an empty render is a skip, not a rewrite); this half stops the rule being authorable.
  z
    .object({
      type: z.literal("transform_draft"),
      target: z.enum(PROMPT_TRANSFORM_POINTS),
      template: z.string().min(1).max(TRANSFORM_TEMPLATE_MAX),
    })
    .strip(),
  // 1.3 upsert a world-info entry into a book attached to the rule's chat.
  z
    .object({
      type: z.literal("insert_world_info_entry"),
      bookId: typeIdSchema(ID_PREFIX.worldBook),
      entryKey: z.string().max(WI_ENTRY_KEY_MAX),
      keys: z.array(z.string()).max(WI_KEYS_MAX),
      contentTemplate: z.string().max(WI_CONTENT_MAX),
      position: z.enum(ENTRY_POSITIONS).default("before"),
      confirmFirst: confirmFirstSchema,
    })
    .strip(),
  // 1.4 surface transient quick-reply chips. The template is rendered at FIRE time in the rule author's env
  // (`arm-executors.ts` renderArmTemplate), never at click time; the rendered text then reaches the clicking
  // member's own surface, where `mode` decides whether the click SENDS it as their turn or seeds their
  // composer draft. `mode` defaults to `send`, which is the arm's built semantic (a chip has always fired as
  // the clicking member's message) — an author who wants the member to own and edit the text says so.
  z
    .object({
      type: z.literal("surface_quick_reply"),
      choices: z
        .array(
          // Both `.min(1)`: a blank label reaches the member's chat surface as an INVISIBLE button,
          // and a blank `sendTemplate` sends/seeds nothing when they click it.
          z
            .object({
              label: z.string().min(1).max(QUICK_REPLY_LABEL_MAX),
              sendTemplate: z.string().min(1).max(QUICK_REPLY_SEND_MAX),
              mode: z.enum(QUICK_REPLY_MODES).default("send"),
            })
            .strip(),
        )
        .min(QUICK_REPLY_MIN_CHOICES)
        .max(QUICK_REPLY_MAX_CHOICES),
    })
    .strip(),
  // 1.5 post an inbox notification (host-authored capped string — an argued exception).
  z
    .object({
      type: z.literal("post_notification"),
      recipient: z.enum(NOTIFICATION_RECIPIENTS),
      // `.min(1)` — a blank message is delivered as an empty toast / an empty inbox row.
      messageTemplate: z.string().min(1).max(NOTIFICATION_MESSAGE_MAX),
    })
    .strip(),
  // 1.6 trigger an autonomous chat turn (SPEND-classed).
  z
    .object({
      type: z.literal("trigger_turn"),
      speakerCharacterId: typeIdSchema(ID_PREFIX.character).optional(),
      guidedTemplate: z.string().max(GUIDED_TEMPLATE_MAX).optional(),
      confirmFirst: confirmFirstSchema,
    })
    .strip(),
  // 1.7 generate an image (SPEND-classed). Args home in @orb/contracts/imagery (Spine-TypeScript-and-Patterns §7.5).
  z.discriminatedUnion("mode", [
    generateImageActionArgsSchema.options[0].extend({ type: z.literal("generate_image"), confirmFirst: confirmFirstSchema }),
    generateImageActionArgsSchema.options[1].extend({ type: z.literal("generate_image"), confirmFirst: confirmFirstSchema }),
  ]),
  // 1.8 auto-background: an LLM QUIET-pick over the author's owned background library,
  // writing the CHAT background (host-scoped; scope-safe precisely because the composition rule makes a
  // chat background INERT for every viewer outside a true-solo room). `instruction` optionally biases the
  // pick (macro-rendered). No arg selects a background directly — the pick is the model's, over real names.
  z
    .object({
      type: z.literal("set_chat_background"),
      instruction: z.string().max(AUTOBG_INSTRUCTION_MAX).optional(),
      confirmFirst: confirmFirstSchema,
    })
    .strip(),
  // 1.8b run_analysis (SPEND-classed) — the QUIET schema-constrained analysis pass: the think-first loop
  // expressed as ONE structured call. A fire runs ONE structured model call over {the read window,
  // the rule's stored state, the host's steer} and routes each OUTPUT CLASS through the domain's closed union
  // (setState · steer · upsertLoreEntry · suggest · setVariable — `domain/automation/contract/analysis.ts`).
  //
  // `routes` IS the consent-and-capability surface, and ABSENCE is the off switch: a route the author did not
  // spell is not merely skipped — it is REMOVED from the model's enforced response schema (the xgrammar lever),
  // so the pass cannot even emit that output class. The `vars` route is the needle's publication gate
  // (OFF by default): no default, and no shipped preset authors it — a host opts a room in by
  // spelling it, and the ONLY value that can cross into member-visible chat vars is the clamped NUMERIC score
  // ({@link ANALYSIS_SCORE_MAX}); arcs/twists/guidance NEVER cross (the wall, held by disjoint payload fields).
  //
  // NOT suggestible (no `confirmFirst`): consent is PER-ROUTE (`apply: "confirm"`), because one pass can mix
  // postures — a direct steer beside a confirm-first lore write. `brief`/`steer` are HOST-authored and render
  // as templates like every arm field; the model's OUTPUTS are machine-authored DATA and never render (laws 6/7).
  z
    .object({
      type: z.literal("run_analysis"),
      /** The analysis TASK the pass runs (preset-authored, host-editable) — what to watch, what to maintain. */
      brief: z.string().min(1).max(ANALYSIS_BRIEF_MAX),
      /** The host's standing direction ("slow burn", "keep it cozy") — rides every pass. Absent ⇒ no steer. */
      steer: z.string().max(ANALYSIS_STEER_MAX).optional(),
      routes: z
        .object({
          /** The guidance slot: ONE narrator-facing instruction, stored verbatim, delivered by the teaching
           *  contribution. The pacing preset applies it DIRECT. */
          steer: z
            .object({ apply: z.enum(ANALYSIS_APPLY_MODES).default("direct") })
            .strip()
            .optional(),
          /** Durable lore distillation into an attached book (settled-span windowed, watermarked,
           *  `neutralizeMacros`-belted). Defaults CONFIRM — a durable canon write earns a card. */
          lore: z
            .object({ apply: z.enum(ANALYSIS_APPLY_MODES).default("confirm"), bookId: typeIdSchema(ID_PREFIX.worldBook) })
            .strip()
            .optional(),
          /** Model-suggested guided-turn asks as confirm cards. Confirm-class BY NATURE (a suggestion IS an ask), so
           *  it carries no apply knob — an empty object is the enable switch. */
          suggest: z.object({}).strip().optional(),
          /** THE PROSE AUDIT: the pass reads the newest reply and offers a conservative rewrite on a card that
           *  PINS the audited variant + a hash of its bytes. Confirm-class BY NATURE — a rewrite of settled canon
           *  is never a direct write, so like `suggest` it carries no apply knob and an empty object is the enable
           *  switch. The pinning is what makes the confirm safe across time: a swipe or an edit between the ask and
           *  the yes REFUSES typed, touching nothing (the stale-accept guard). */
          rewrite: z.object({}).strip().optional(),
          /** The needle's score publication (host-OPT-IN — see the header). `key` is the ONE chat var the clamped
           *  score lands in; fixed at authoring, never model-chosen. Direct BY NATURE (a cadence meter). */
          vars: z.object({ key: automationVariableKeySchema }).strip().optional(),
        })
        .strip(),
    })
    .strip(),
  // 1.9 run a registered TOOL by name (SPEND-classed — a tool may call a model, fetch, or generate an image).
  //
  // D146 (a): THIS IS THE CLOSED/OPEN BOUNDARY. The arm is first-party and `tsc`-forced; `name` is the
  // open-world string a CONTRIBUTOR registered. Everything that dispatches on the arm vocabulary stays
  // exhaustive, and everything that varies per contributor lives in one string field.
  //
  // `name` carries NO charset check here on purpose (see {@link TOOL_NAME_MAX}) — the registry is the
  // authority and `createRule` resolves the name against it, so an unknown, malformed or NOT-YOURS name is a
  // typed refusal at MINT rather than a stored rule that can only ever fail. `argsTemplate` is macro-rendered
  // at FIRE time in the rule author's env (every arm's template discipline) and must render to a JSON object;
  // the tool's own schema parses it, so a bad shape is the tool's errors-as-data answer, never a crash.
  //
  // NOT SUGGESTIBLE (no `confirmFirst`), decided with reasons rather than by omission: the four suggestible
  // arms all describe a concrete, human-weighable act ("Take a turn", "Save a lore entry for X", "Illustrate
  // the scene", "Change the room's background"). A confirm card for this arm could name the TOOL and nothing
  // about what it will do — the effect lives in third-party code behind a name — so the ask would be a
  // click-through, not consent (the same law that keeps `set_variable` out: a delta a host cannot weigh).
  // Consent has also already happened twice by the time this arm can exist: the owner GRANTED `tools.register`
  // at install, and the rule's author is both the chat host and the tool's own installer (the mint gate below
  // admits nothing else).
  z
    .object({
      type: z.literal("run_tool"),
      name: z.string().min(1).max(TOOL_NAME_MAX),
      /** The macro-rendered JSON argument document. Defaults to the empty object — a zero-arg tool. */
      argsTemplate: z.string().max(TOOL_ARGS_TEMPLATE_MAX).default("{}"),
      /** Optionally capture the tool's result STRING into a variable, so a later arm / a later rule's predicate
       *  can read it. Absent ⇒ nothing is captured. NEVER prose: a tool result is DATA back to the arm, and no
       *  message-write op exists on this surface (the class-1 wall). The captured value is TRUNCATED to
       *  {@link AUTOMATION_VARIABLE_VALUE_MAX} by the executor — see that constant for why the bound matters
       *  more here than on an authored template. */
      resultVar: automationVariableKeySchema.optional(),
      /** Which variable plane `resultVar` writes — the SAME vocabulary `set_variable.scope` uses (one axis, one
       *  spelling). `chat` (the default) writes the room's runtime fold; `global` writes the AUTHOR's own plane. */
      resultScope: z.enum(AUTOMATION_VARIABLE_SCOPES).default("chat"),
    })
    .strip(),
]);
export type AutomationAction = z.infer<typeof automationActionSchema>;

/** The AUTHORING shape of an arm — the schema's INPUT, where every defaulted field (`mode`, `position`,
 *  `confirmFirst`, the imagery args) is optional. `AutomationAction` is the STORED/DISPATCHED shape, where
 *  the same fields are present because the parse filled them.
 *
 *  WHY BOTH EXIST, and which surfaces take which: anything that AUTHORS arms (a preset builder, a
 *  `createRule` caller, a test fixture) hands over what a human wrote and the verb NORMALIZES it —
 *  `validateRuleInput` parses, and `createRule` persists the PARSED result, never its own params. Typing
 *  those surfaces as the output type instead is what makes every added default a repo-wide churn wave: it
 *  demands `confirmFirst: false` on literals whose author never heard of confirm-first. Everything DOWNSTREAM
 *  of the parse — the dispatcher, the arm executors, the stored row — keeps the output type, so a defaulted
 *  field is never `undefined` where it is read. */
export type AutomationActionInput = z.input<typeof automationActionSchema>;

/** The SUGGESTIBLE arms, DERIVED from the shape (which arms carry `confirmFirst`) rather than listed:
 *  the tuple-and-union pair cannot drift because there is no second list. The domain holds the exhaustive
 *  `Record<SuggestibleArmType, summary>` that is the enforcer — an arm that GAINS the field
 *  without a summary line fails `tsc` there.
 *
 *  Consent, not cost: this is "which arms may be held for a host's yes", a DIFFERENT axis from
 *  {@link SPEND_ARM_TYPES} ("which arms cost the author money"). They overlap on `trigger_turn` /
 *  `generate_image` and diverge on `set_chat_background` (suggestible, not spend) — never collapse them. */
export type SuggestibleArmType = Extract<AutomationAction, { readonly confirmFirst: boolean }>["type"];
/** One suggestible arm, narrowed — the shape the pending store holds as its executable half. */
export type SuggestibleAction = Extract<AutomationAction, { readonly confirmFirst: boolean }>;

/** Whether an authored arm asked to be CONFIRMED rather than run. The runtime half of the type above (the
 *  field is unspellable on the other four arms, so the `in` test IS the narrowing). */
export function isConfirmFirstArm(action: AutomationAction): action is SuggestibleAction {
  return "confirmFirst" in action && action.confirmFirst;
}

/** The stored ordered action list (1..8 arms) — the `automation_rules.actions` json column. */
export type AutomationActions = readonly AutomationAction[];
export const automationActionsSchema = z
  .array(automationActionSchema)
  .min(AUTOMATION_ACTION_ARMS_MIN)
  .max(AUTOMATION_ACTION_ARMS_MAX)
  .transform((actions): AutomationActions => actions) satisfies z.ZodType<AutomationActions>;

// ── TriggerFact + the CEL activation ────────────────────────────────────────────────────────────
// `TriggerFact` and the CEL env live in `./cel.ts`, a LEAF the teaching names its roots from (see its header);
// imported here for the views that carry them and re-exported at the tail.

/** The zone a rule's clock reads in. A rule saved before rules carried a zone has none and keeps reading
 *  UTC until its next save stamps the saver's zone; nothing migrates it silently. Generic because the rule
 *  view carries the stored text unchecked, and the editor applies the same rule to it. */
export function automationRuleClockZone<Zone extends string = IanaTimeZone>(timeZone: Zone | null): Zone | IanaTimeZone {
  return timeZone ?? UTC_TIME_ZONE;
}

// ── the suggest/confirm vocabulary ────────────────────────────────────────────────────────────
// The three-posture law over rules AND plugins: standing authority ⇒ act; no standing authority ⇒ ASK
// the host. A PLUGIN joins the same law and the same inbox — a plugin whose installer is not host of the
// invocation chat raises an ask instead of taking a flat refusal (`domain/plugin`; the act vocabulary is
// `@orb/contracts/plugin`'s `PluginSuggestedAct`). One store, one card surface, one host answer: a second
// proposal system would mean a second TTL, a second sweep and two places to look.
//
// TWO classes, and the difference is what the pending record can hold:
//   • `confirm`    — a confirm-first ARM stashed its resolved self at fire time (after predicate + env), so
//                    the confirm executes THAT arm, in the author's frame, exactly as it would have run.
//   • `invitation` — a `budget_refused` fires BEFORE the predicate and before any env exists
//                    (`engine/dispatch.ts` runGates), so NO arm can have rendered: the ask carries the RULE
//                    REFERENCE only and its confirm is a FRESH host run (`runRuleNow`). No stored payload,
//                    therefore no TOCTOU by construction.

const AUTOMATION_SUGGESTION_KINDS = ["confirm", "invitation"] as const;
export type AutomationSuggestionKind = (typeof AUTOMATION_SUGGESTION_KINDS)[number];

/** The rendered ask's cap. A card is one line of host-facing prose, not a preview pane. */
export const AUTOMATION_SUGGESTION_SUMMARY_MAX = 200;

// What ONE dispatch of a rule DID, as a VERB RESULT reports it (`runRuleNow`): a fire
//  terminal, or one of the two NON-FIRE terminals below.
//
//  Neither `suggested` nor `paused` is a member of {@link AUTOMATION_FIRE_OUTCOMES}, and the distinction is the
//  fire log's honesty: NO row is written for either, because neither is a fire. Adding a
//  terminal to the outcome TUPLE is a CHECK edit on a generated baseline, so this
//  union is the house home for "a terminal a verb must be able to report and the log must not claim". It exists
//  so a verb can ANSWER "what happened?" without either lying (`fired`) or going silent.
//
//  • `suggested` — the arms raised a pending ask instead of acting. The CONFIRMED execution writes `fired`,
//    stamped with the confirmer.
//  • `paused` — D146 clause (d), THE CLAUSE WITH NO FIRST-PARTY ANALOGUE. A rule naming a CONTRIBUTOR's tool
//    (`run_tool`) whose contributor is not currently available to the rule's author does not act, and does not
//    ERROR. It must not error: an `arm_error` increments `consecutive_errors` and a rule auto-disables at 20
//    (`domain/automation/engine/dispatch.ts`), so treating a disabled plugin as a fault would silently eat
//    every rule naming its tools, and re-enabling the plugin would not bring them back. `paused` is
//    self-healing by construction — it changes NO stored state, so the very next event after the plugin comes
//    back dispatches normally. A first-party contributor cannot vanish; a plugin does so by ordinary user
//    action, which is why this terminal exists at all.
const AUTOMATION_RUN_OUTCOMES = [...AUTOMATION_FIRE_OUTCOMES, "suggested", "paused"] as const;
export type AutomationRunOutcome = (typeof AUTOMATION_RUN_OUTCOMES)[number];
const automationRunOutcomeSchema = z.enum(AUTOMATION_RUN_OUTCOMES) satisfies z.ZodType<AutomationRunOutcome>;

// ── the automation bus ──────────────────────────────────────────────────────────────────────────────
/** Who SURFACED a member-visible bus emission — a rule (the automation lane) OR a plugin (the membrane's
 *  `chat.quick_reply` capability rides the SAME per-chat bus). A discriminated union, NOT a
 *  synthetic rule id: a plugin-surfaced reply has no rule, so the source carries the ACTUAL origin id. Both
 *  emitters + every consumer discriminate on `kind`. */
export type AutomationEmitSource = { kind: "rule"; ruleId: AutomationRuleId } | { kind: "plugin"; pluginId: PluginId };

/** The automation's OWN per-chat SSE feedback bus (its own bus, NOT the frozen chat bus; the
 *  the chat bus). `quickReplySurfaced` is the one MEMBER-visible event (rendered display strings, not
 *  ids — the chips are transient, there is no row to re-read); everything else is host-only + id-only. The
 *  chips can be surfaced by a rule OR a plugin, so `quickReplySurfaced` carries the `AutomationEmitSource`
 *  union (the rest are rule-lifecycle events — rule-only by construction).
 *
 *  `suggestionRaised` is HOST-ONLY like the rest, and needed NO transport edit to be so: the room
 *  source's member filter is DEFAULT-DENY — it forwards exactly `quickReplySurfaced` to a member-tier
 *  subscriber and drops everything else (`transport/trpc/stream/sources/automation.ts`). It carries display
 *  strings for the same reason the chips do: the pending record is in RAM, so there is nothing to
 *  re-read. */
// The optional STRUCTURED half of a raised ask — what a card needs to show that one line of summary prose
//  cannot. Each arm exists because the host must see exactly what they approve before they say yes:
//  - `rewrite`: WHAT WOULD CHANGE. A "Fix the prose?" summary is not that. Both strings are capped at
//    {@link ANALYSIS_REWRITE_MAX} at the producer.
//  - `steer`: a plugin turn's whole steer. The summary is cut to {@link AUTOMATION_SUGGESTION_SUMMARY_MAX}, and
//    the host pays for the turn the full steer drives. Capped at the chat steer cap at the bridge.
//
//  IT RIDES THE EVENT rather than a query for the same reason `summary` does: the pending record is in RAM
//  in RAM, so there is no row to re-read. And it is safe to ride a host-only event: `suggestionRaised` is
//  never forwarded to a member subscriber (the room source's member filter is default-deny), so the text
//  crosses only to the host being asked.
export type SuggestionCardDetail =
  | {
      readonly kind: "rewrite";
      /** The audited variant's bytes AS THEY WERE at the ask — the diff's left side and the host's "before". */
      readonly before: string;
      readonly after: string;
    }
  | { readonly kind: "steer"; readonly text: string };

export type AutomationBusEvent =
  | { type: "quickReplySurfaced"; chatId: ChatId; source: AutomationEmitSource; choices: readonly { label: string; sendText: string; mode: QuickReplyMode }[] }
  | {
      type: "suggestionRaised";
      chatId: ChatId;
      /** WHO is asking — the SAME `AutomationEmitSource` union `quickReplySurfaced` already carries, and for
       *  the same reason: a plugin ask has no rule, so the source names the ACTUAL origin id rather than a
       *  synthetic rule. It is also the replace-per-kind key on both sides (server store + client fold), so a
       *  cadence rule and a chatty plugin each keep exactly ONE live card. */
      source: AutomationEmitSource;
      suggestionId: AutomationSuggestionId;
      kind: AutomationSuggestionKind;
      /** The rendered ASK the host reads on the card — display text, not an id to re-read (there is no row;
       *  the pending record is in RAM). Capped at {@link AUTOMATION_SUGGESTION_SUMMARY_MAX}. */
      summary: string;
      /** The injected-clock deadline the pending record dies at — the client drops its card on the same
       *  edge the server sweeps, so a stale card never sits offering an ask that would refuse. */
      expiresAt: number;
      /** The handle of the member who installed the asking plugin; present exactly for a plugin-origin ask. It is
       *  its own field, never part of `summary`: the summary carries the plugin's own name, which is free text,
       *  so an attribution inside it could be imitated by that text. */
      installerHandle?: string;
      /** OPTIONAL structured body ({@link SuggestionCardDetail}) — present only for the ask classes whose card
       *  shows more than a question (a rewrite diff, a plugin turn's steer). Absent ⇒ the card is title +
       *  actions. */
      detail?: SuggestionCardDetail;
    }
  /** The RETIREMENT twin (host-only, id-only) — the twin of `suggestionRaised`: a pending ask was ANSWERED
   *  (confirmed or dismissed) and deleted from the in-RAM store, so every attached HOST tab drops its card.
   *  Emitted the moment the ask leaves the store — at the take-once CLAIM (confirm, before any re-check, so a
   *  refused confirm retires the card too) and the DROP (dismiss). Id-only: there is no row to re-read
   *  (the pending record is in RAM); the client fold filters the matching `asks` entry out. The acting tab also retires
   *  optimistically (the mount's per-call `onSuccess`), but the host's OTHER tabs/devices have no query and no
   *  replay behind this live-only room, so without this member their card would sit dead until TTL. */
  | { type: "suggestionResolved"; chatId: ChatId; suggestionId: AutomationSuggestionId }
  | { type: "ruleFired"; chatId: ChatId; ruleId: AutomationRuleId }
  | { type: "ruleErrored"; chatId: ChatId; ruleId: AutomationRuleId }
  | { type: "ruleAutoDisabled"; chatId: ChatId; ruleId: AutomationRuleId }
  | { type: "rulesChanged"; chatId: ChatId };

/** The OWNER-scoped twin of `ruleFired`/`ruleErrored`: one rule wrote a fire row. It rides the per-USER bus
 *  (`@orb/contracts/user-bus`) because the read it moves — the Den's Rule fires tab (`listBuddyFires`) — is
 *  owner-scoped and NOT inside a chat, and a chat-less (owner-GLOBAL) rule has no room to publish into.
 *  INVALIDATION ONLY: the fire row is the durable record, so the client re-reads the log and renders nothing off
 *  this event. `ruleId?` is the event's subject on a live terminal; it is absent when the event is the quiet-bulk
 *  coalescer's terminal or the reconnect gap-heal's bare discriminator, where the class is all that moved. */
export interface AutomationFiresChanged {
  type: "firesChanged";
  ruleId?: AutomationRuleId;
}

export type { AnalysisState } from "./analysis-state.ts";
export { analysisStateSchema } from "./analysis-state.ts";
// The rule-PRESET wire slice: the committed id tuple + the picker's read model (knob descriptors).
// A preset is data OVER this action vocabulary — it mints ordinary rules, it adds no arm. The CEL sources
// and the mint handlers stay domain-side (`domain/automation/contract/presets.ts`).
export type {
  RulePresetChoiceKnobDescriptor,
  RulePresetEntityKind,
  RulePresetEntityRefKnobDescriptor,
  RulePresetId,
  RulePresetKnobDescriptor,
  RulePresetKnobValue,
  RulePresetKnobValueInput,
  RulePresetKnobValueInputs,
  RulePresetKnobValueOf,
  RulePresetKnobValues,
  RulePresetKnobView,
  RulePresetNumberKnobDescriptor,
  RulePresetScope,
  RulePresetTextKnobDescriptor,
  RulePresetTextListKnobDescriptor,
  RulePresetView,
} from "./presets.ts";
export {
  RULE_PRESET_ENTITY_NOUNS,
  RULE_PRESET_ENTITY_REF_SCHEMAS,
  RULE_PRESET_IDS,
  rulePresetIdSchema,
  rulePresetKnobBagsEqual,
  rulePresetKnobBagToInputs,
  rulePresetKnobOutputValuesSchema,
  rulePresetKnobValuesSchema,
  rulePresetViewSchema,
} from "./presets.ts";
// The prose slot table — the `set_chat_background` quiet pick's two authored clauses.
// `#prose` imports this to compose `PROSE_SLOTS`; it lives beside the action vocabulary it teaches.
export { AUTOMATION_PROSE_SLOTS } from "./prose.ts";

// These projections police typed wire additions, not persisted action normalization or dynamic fire detail.
export const automationTriggerViewSchema = z.union(automationTriggerSchema.options.map((option) => option.strict())) satisfies z.ZodType<AutomationTrigger>;
const [variableAction, draftAction, loreAction, quickReplyAction, noticeAction, turnAction, imageAction, backgroundAction, analysisAction, toolAction] =
  automationActionSchema.options;
const analysisRoutes = analysisAction.shape.routes;
export const automationActionViewSchema = z.union([
  variableAction.strict(),
  draftAction.strict(),
  loreAction.strict(),
  quickReplyAction
    .strict()
    .extend({ choices: z.array(quickReplyAction.shape.choices.element.strict()).min(QUICK_REPLY_MIN_CHOICES).max(QUICK_REPLY_MAX_CHOICES) }),
  noticeAction.strict(),
  turnAction.strict(),
  z.discriminatedUnion("mode", [imageAction.options[0].strict(), imageAction.options[1].strict()]),
  backgroundAction.strict(),
  analysisAction.strict().extend({
    routes: analysisRoutes.strict().extend({
      steer: analysisRoutes.shape.steer.unwrap().strict().optional(),
      lore: analysisRoutes.shape.lore.unwrap().strict().optional(),
      suggest: analysisRoutes.shape.suggest.unwrap().strict().optional(),
      rewrite: analysisRoutes.shape.rewrite.unwrap().strict().optional(),
      vars: analysisRoutes.shape.vars.unwrap().strict().optional(),
    }),
  }),
  toolAction.strict(),
]) satisfies z.ZodType<AutomationAction>;

/** A complete authored replacement, excluding authority, lifecycle and birth metadata. */
export const automationRuleEditableSchema = z.strictObject({
  // SQLite's name CHECK counts code points, not UTF-16 units; existing astral names must remain editable.
  name: z.string().refine((name) => name.length > 0 && Array.from(name).length <= AUTOMATION_RULE_NAME_MAX_CHARS, {
    error: `name must contain 1..${AUTOMATION_RULE_NAME_MAX_CHARS} characters`,
  }),
  description: z.string().nullable().optional(),
  trigger: automationTriggerViewSchema,
  predicateCel: z.string().nullable().optional(),
  actions: z.array(automationActionViewSchema).min(AUTOMATION_ACTION_ARMS_MIN).max(AUTOMATION_ACTION_ARMS_MAX),
  matchAutomationEvents: z.boolean().default(false),
  cooldownSeconds: z.int().nonnegative().default(0),
  maxFiresPerHour: z.int().min(0).max(AUTOMATION_RULE_MAX_FIRES_PER_HOUR).default(AUTOMATION_RULE_DEFAULT_MAX_FIRES_PER_HOUR),
});
export type AutomationRuleEditable = z.infer<typeof automationRuleEditableSchema>;

/** The editable half of a stored rule, as a row or a view holds it. The two fields the schema allows to be absent are
 *  optional here too, so the editor's own saved projection and a stored row are both sources. */
export interface AutomationRuleEditableSource {
  readonly name: string;
  readonly description?: string | null | undefined;
  readonly trigger: AutomationTrigger;
  readonly predicateCel?: string | null | undefined;
  readonly actions: readonly AutomationAction[];
  readonly matchAutomationEvents: boolean;
  readonly cooldownSeconds: number;
  readonly maxFiresPerHour: number;
}

/** Project a stored rule onto the fields an edit replaces, filling the schema's defaults exactly as the editor's
 *  autosave does. ONE HOME: the editor's save session and the buddy's tune proposal compare the same projection.
 *  The projection is EXPLICIT because the schema is strict — a row or a view carries far more than an edit writes. */
export function automationRuleEditableOf(row: AutomationRuleEditableSource): AutomationRuleEditable {
  return automationRuleEditableSchema.parse({
    name: row.name,
    description: row.description,
    trigger: row.trigger,
    predicateCel: row.predicateCel,
    actions: row.actions,
    matchAutomationEvents: row.matchAutomationEvents,
    cooldownSeconds: row.cooldownSeconds,
    maxFiresPerHour: row.maxFiresPerHour,
  });
}

/** A stored rule's edit fingerprint — the string a tune proposal names and the door re-checks before writing. Stable
 *  key order, so the same editable fields always produce the same digest.
 *
 *  A DIGEST, never the row itself: a fingerprint rides in every rule list row AND in every tune proposal file, and a
 *  rule's own values can run to tens of kilobytes (an 8-kiB template is legal). Carrying the canonical text would push
 *  one rule past the buddy's tool-result cap and make every long rule unreadable and untunable. Sixteen hex digits keep
 *  a collision as unlikely as any accidental edit that would matter here; this guards a race, not a forgery, since the
 *  writer's authority and the whole payload are checked again at the door. */
export function automationRuleFingerprint(row: AutomationRuleEditableSource): string {
  return fnv1a64(stableStringify(automationRuleEditableOf(row)));
}

// FNV-1a's 64-bit basis and prime, two unsigned 32-bit lanes. FNV's xor is written as ADDITION and its shift as
// division, with `Math.imul` supplying the exact modulo-2^32 multiply: this repo bans bitwise operators, and the
// mixing only has to keep a stale fingerprint from matching a changed projection. `@orb/kit/slug`'s `nameTag`
// makes the same arithmetic stand-in for the same reason.
const FNV_OFFSET_LOW = 0x84_22_23_25;
const FNV_OFFSET_HIGH = 0xcb_f2_9c_e4;
const FNV_PRIME = 0x01_00_01_93;
const U32 = 4_294_967_296;
/** 2^15 — the 64-bit fold's right shift of the low lane. */
const FOLD_DIVISOR = 32_768;
const HEX_RADIX = 16;
const HEX_LANE = 8;

/** FNV-1a over the text in two counters, low and high, with the low lane folded into the high so the pair mixes. */
function fnv1a64(text: string): string {
  let low = FNV_OFFSET_LOW;
  let high = FNV_OFFSET_HIGH;
  for (let index = 0; index < text.length; index += 1) {
    const unit = text.charCodeAt(index);
    low = (Math.imul(low + unit, FNV_PRIME) + U32) % U32;
    high = (Math.imul(high + unit, FNV_PRIME) + U32) % U32;
    high = (high + Math.floor(low / FOLD_DIVISOR)) % U32;
  }
  return low.toString(HEX_RADIX).padStart(HEX_LANE, "0") + high.toString(HEX_RADIX).padStart(HEX_LANE, "0");
}

// The machine codes a rule write is refused with. The wire reason is `automation_rule_<code>` ({@link ruleRefusalReason}),
//  which the editor maps to field copy, so a new code fails `tsc` where the server throws it and where the editor reads it.
const AUTOMATION_RULE_REFUSAL_CODES = [
  "active_game",
  "analysis_confirm_slots",
  "analysis_no_routes",
  "bad_action",
  "bad_cel",
  "cooldown_floor",
  "cooldown_negative",
  "fires_cap",
  "global_arm_scope",
  "global_predicate_scope",
  "global_trigger_bus",
  "name",
  "preset_knob",
  "preset_scope",
  "rule_disabled",
  "transform_mix",
  "transform_not_runnable",
  "transform_trigger",
  "unattached_book",
  "unknown_tool",
] as const;
export type AutomationRuleRefusalCode = (typeof AUTOMATION_RULE_REFUSAL_CODES)[number];
/** Each rule refusal code by name, so a throw imports the code it refuses with. */
export const AUTOMATION_RULE_REFUSAL_CODE = {
  activeGame: "active_game",
  analysisConfirmSlots: "analysis_confirm_slots",
  analysisNoRoutes: "analysis_no_routes",
  badAction: "bad_action",
  badCel: "bad_cel",
  cooldownFloor: "cooldown_floor",
  cooldownNegative: "cooldown_negative",
  firesCap: "fires_cap",
  globalArmScope: "global_arm_scope",
  globalPredicateScope: "global_predicate_scope",
  globalTriggerBus: "global_trigger_bus",
  name: "name",
  presetKnob: "preset_knob",
  presetScope: "preset_scope",
  ruleDisabled: "rule_disabled",
  transformMix: "transform_mix",
  transformNotRunnable: "transform_not_runnable",
  transformTrigger: "transform_trigger",
  unattachedBook: "unattached_book",
  unknownTool: "unknown_tool",
} as const satisfies MemberMap<AutomationRuleRefusalCode>;

const RULE_REFUSAL_PREFIX = "automation_rule_";

/** The wire reason a rule refusal carries: the prefix and one refusal code. */
export type AutomationRuleReason = `${typeof RULE_REFUSAL_PREFIX}${AutomationRuleRefusalCode}`;

/** The wire reason a rule refusal carries for `code`. */
export function ruleRefusalReason(code: AutomationRuleRefusalCode): AutomationRuleReason {
  return `${RULE_REFUSAL_PREFIX}${code}`;
}

/** The refusal code a wire reason names, or `null` when it is not a rule refusal. */
export function ruleRefusalCodeOf(reason: string): AutomationRuleRefusalCode | null {
  const code = reason.startsWith(RULE_REFUSAL_PREFIX) ? reason.slice(RULE_REFUSAL_PREFIX.length) : null;
  return AUTOMATION_RULE_REFUSAL_CODES.find((member) => member === code) ?? null;
}

/** Whether a rule breaks the notice floor: a rule that posts a notice waits `AUTOMATION_NOTICE_COOLDOWN_SECONDS`
 *  between runs. The server refuses such a write and the editor marks Cooldown before sending it, from this predicate. */
export function noticeCooldownTooShort(rule: { readonly actions: readonly Pick<AutomationAction, "type">[]; readonly cooldownSeconds: number }): boolean {
  return rule.actions.some((action) => action.type === "post_notification") && rule.cooldownSeconds < AUTOMATION_NOTICE_COOLDOWN_SECONDS;
}
export type AutomationRuleEditableInput = z.input<typeof automationRuleEditableSchema>;

/** The saver's browser zone, stamped on every create, update and preset mint: the rule's clock reads in it.
 *  It travels beside the authored body, never inside it, so opening an editor never dirties a draft. A zone
 *  the server does not know is stored as UTC, never refused; the editor reports that from the saved row. */
export const automationRuleTimeZoneSchema = z.strictObject({ timeZone: reportedTimeZoneSchema }) satisfies z.ZodType<Pick<AutomationCelEnv, "timeZone">>;

export const automationRuleCreateSchema = automationRuleEditableSchema.extend({
  ...automationRuleTimeZoneSchema.shape,
  chatId: typeIdSchema(ID_PREFIX.chat).nullable(),
  creationRequestId: typeIdSchema(ID_PREFIX.automationRuleCreation),
});

export type AutomationRuleCreateInput = z.input<typeof automationRuleCreateSchema>;

export const automationRuleUpdateSchema = automationRuleEditableSchema.extend({
  ...automationRuleTimeZoneSchema.shape,
  ruleId: typeIdSchema(ID_PREFIX.automationRule),
});

export type AutomationRuleUpdateInput = z.input<typeof automationRuleUpdateSchema>;

export const automationRuleReorderSchema = z.strictObject({
  chatId: typeIdSchema(ID_PREFIX.chat).nullable(),
  orderedIds: z.array(typeIdSchema(ID_PREFIX.automationRule)),
});
export type AutomationRuleReorder = z.output<typeof automationRuleReorderSchema>;

/** Caller-drivable metadata only; arbitrary parameter keys remain JSON, never executable registry state. */
export const automationRuleToolViewSchema = z.strictObject({
  name: z.string(),
  description: z.string(),
  // Checked in full: the server builds this from a projected tool schema, not from JSON text.
  parameters: boundedJsonObjectSchema,
});
export type AutomationRuleToolView = z.infer<typeof automationRuleToolViewSchema>;
export const automationRuleToolsSchema = z.array(automationRuleToolViewSchema);
export type AutomationRuleTools = z.output<typeof automationRuleToolsSchema>;

// Canon-room projections consumed by the automation fact resolver.

// A turn's origin as the cascade guard reads it (chat's `getTurnOrigin`) — the depth
//  the turn ran at. `null` when the ref names no committed reply slot in the chat.
export interface ChatAutomationReads {
  /** The triggering message projected to the CEL fact (the SELECTED variant's content, D26). `null` when
   *  the id names no live slot (a raced delete). */
  readonly getMessageFact: (chatId: ChatId, messageId: MessageId) => Promise<NonNullable<TriggerFact["message"]> | null>;

  /** The cascade-guard depth read off a committed reply slot. `null` = no such slot / a human turn. */
  readonly getTurnOrigin: (chatId: ChatId, messageId: MessageId) => Promise<TurnOrigin | null>;

  /** The chat's CURRENT runtime variables — the materialized delta-fold cache (CEL `vars`). */
  readonly readVariables: (chatId: ChatId) => Promise<Record<string, string>>;

  /** The chat's config-plane ChoiceBlock picks (CEL `choice`). */
  readonly readChoicePicks: (chatId: ChatId) => Promise<Record<string, string>>;
}

/** A registered plugin event subscriber — a NON-RULE consumer of the SAME resolved `TriggerFact` the rule
 *  dispatch consumes. The membrane host (`infra/plugin-host`, injected UP at compose — infra never imports a
 *  domain) builds ONE per plugin INSTANCE (aggregating the guest's `events.on(type,…)` calls) and registers it
 *  via `PluginSubscriberRegistry.register`; the watcher fan-out delivers matching, AUTHORIZED facts to
 *  `deliver`. The three delivery gates live in `engine/plugin-subscribers`, ALL fail-closed (this delivers
 *  to UNTRUSTED guests). */
export interface PluginTriggerSubscriber {
  /** The INSTALLING user — the VISIBILITY principal. A fact delivers only for a chat/resource this user can
   *  SEE (present chat membership; owned character/asset for chat-less domain facts). A push delivery carries
   *  no admitted opaque handle, so the fan-out itself is the caller-gate (INFO-5 / injected-op-caller-gate). */
  readonly installer: UserId;
  /** The trigger types this plugin DECLARED (its `events.on(type,…)` registrations) — only these deliver
   *  (the declared-match gate). A plugin gets no private event vocabulary — the SAME closed taxonomy. */
  readonly declaredEvents: ReadonlySet<AutomationTrigger["type"]>;
  /** Cascade opt-in — mirrors the rule's `matchAutomationEvents` column so ONE depth guard serves both
   *  `false` ⇒ only human-plane (depth 0) facts reach this plugin; a depth ≥ 1 cascade fact
   *  is suppressed. The HARD depth cap (`AUTOMATION_DEPTH_HARD_CAP`) applies regardless of this opt-in. */
  readonly matchAutomationEvents: boolean;
  /** Deliver one matched, authorized fact into the guest, tagged with the fact's resolved cascade depth (the
   *  depth of the turn that triggered it — the plugin host runs the event handler at that depth, so every child
   *  write from the handler, a `chat.requestTurn` or a library ingest, stamps `depth + 1`, closing the
   *  loop-prevention belt across the realm boundary). Fire-and-forget: the fan-out never awaits guest work and
   *  swallows a throw (self-safe — a hostile/broken guest never breaks the fan-out or the bus loop). */
  readonly deliver: (fact: TriggerFact, automationDepth: number) => void;
}

/** The in-process registry the membrane host registers plugin subscribers into. `ASSUMES(single-replica)`
 *  (the enabled-index / chat replay-ring annotation) — a per-process registration set. Created ONCE at compose,
 *  injected into `AutomationContext` (the fan-out reads it) and handed to the plugin-host wiring (`register`
 *  is the seam `events.on` closes over). */
export interface PluginSubscriberRegistry {
  /** Register a subscriber; returns an IDEMPOTENT unregister the membrane calls on disable/uninstall. */
  readonly register: (subscriber: PluginTriggerSubscriber) => () => void;
  /** Whether ANY registered subscriber declared `type` — the watcher's cheap pre-check (resolve no fact when
   *  neither a rule nor a plugin wants the event; preserves the "zero reads when unwatched" contract). */
  readonly hasSubscriberFor: (type: string) => boolean;
  /** Snapshot the current subscribers (the fan-out iterates this once per resolved event). */
  readonly list: () => readonly PluginTriggerSubscriber[];
}

/** One host-authored automation rule, projected for the editor + list surfaces. `actions` is the
 *  lazy-parsed arm list; `trigger` recomposes the stored `{bus, type}` pair. */
export interface RuleView {
  readonly id: AutomationRuleId;
  /** The rule's scope: the room it watches, or `null` for an owner-global rule. */
  readonly chatId: ChatId | null;
  readonly name: string;
  readonly description: string | null;
  readonly enabled: boolean;
  /** Who made the rule; a surface labels a buddy-made rule, and the buddy kill switch disables exactly those. */
  readonly origin: RuleOrigin;
  readonly position: number;
  readonly trigger: AutomationTrigger;
  readonly predicateCel: string | null;
  readonly actions: readonly AutomationAction[];
  /** The stored `actions` blob did not parse, so {@link RuleView.actions} above is EMPTY BECAUSE IT
   *  IS UNREADABLE, not because the rule has no arms. Without this the two states projected identically and a
   *  broken rule read as benign in management until an event happened to dispatch it (which is where the
   *  auto-disable lives). A surface renders the difference; nothing else about the row is changed by it. */
  readonly actionsCorrupt: boolean;
  /** The dispatch turned this rule off after `AUTOMATION_CONSECUTIVE_ERROR_CEILING` errors in a row, and
   *  nobody has switched it back on. Derived from the row: re-enabling resets the count, so it clears itself. */
  readonly autoDisabled: boolean;
  /** Mint provenance: the rule preset this rule was minted from, or NULL for a
   *  hand-authored/hand-EDITED rule (`updateRule` clears the pair). Both-or-neither with
   *  {@link RuleView.rulePresetKnobs} (db CHECK). The saved-cast capture and the knob editor read these. */
  readonly rulePresetId: RulePresetId | null;
  /** The COMPLETE resolved knob bag the mint ran with. */
  readonly rulePresetKnobs: RulePresetKnobValues | null;
  readonly matchAutomationEvents: boolean;
  /** The per-rule opt-out on a RATE REFUSAL of this rule still offers the host
   *  the "run it now?" invitation. Defaults TRUE (the ruling's own default); the host turns it off per
   *  rule via `setRuleSuggestOnRefusal`. Only observable on a rule carrying a SPEND arm — the arm shape
   *  still decides whether a refusal could earn an ask at all. */
  readonly suggestOnRefusal: boolean;
  readonly cooldownSeconds: number;
  readonly maxFiresPerHour: number;
  /** The STORED zone the rule's clock reads in, or NULL for a rule saved before rules carried one (it reads
   *  UTC — `automationRuleClockZone`). The editor shows it; the next save replaces it with the saver's zone.
   *  Plain text on purpose: a stored zone the server's ICU stops knowing must still list, or the host could
   *  never reopen the editor to re-save it. Saves are gated on input (`automationRuleTimeZoneSchema`). */
  readonly timeZone: string | null;
  readonly lastError: string | null;
  readonly lastFiredAt: number | null;
  readonly createdAt: number;
}

export interface CreateRuleFromPresetParams {
  readonly principal: Principal;
  /** The room to mint into, or NULL for the owner-GLOBAL lane. It must AGREE with the named preset's own
   *  declared `scope` and the verb refuses a mismatch typed — a preset's rules are written against a scope
   *  (a global preset's arms may not touch a room), so pairing them wrongly is an authoring error the mint
   *  names rather than a configuration the engine tries to honour. */
  readonly chatId: ChatId | null;
  readonly presetId: RulePresetId;
  /** A PARTIAL bag: an absent key takes its descriptor default, an unknown key is refused. */
  readonly knobs?: RulePresetKnobValues;
  /** The minting caller's zone, stamped on every rule of the set (an hours knob means the caller's hours). */
  readonly timeZone: IanaTimeZone;
  /** VERB-ONLY (never on the tRPC wire — the mint's input schema does not spell it, so a client can never claim a
   *  preset's rules as another's): the buddy approval path stamps `buddy`, which is what the one kill switch turns
   *  off; every other caller leaves it out and the set is its user's own. */
  readonly origin?: RuleOrigin;
}

export interface SetRuleEnabledParams {
  readonly principal: Principal;
  readonly ruleId: AutomationRuleId;
  readonly enabled: boolean;
}

export interface DeleteRuleParams {
  readonly principal: Principal;
  readonly ruleId: AutomationRuleId;
}

export interface ListRulesParams {
  readonly principal: Principal;
  readonly chatId: ChatId;
}

/** Mint a preset's ordered rule set into a chat, or into the owner-global lane. */
export type CreateRuleFromPresetOp = (params: CreateRuleFromPresetParams) => Promise<RuleView[]>;
/** Enable or disable a rule (host-only). */
export type SetRuleEnabledOp = (params: SetRuleEnabledParams) => Promise<void>;
/** Delete a rule (host-only). */
export type DeleteRuleOp = (params: DeleteRuleParams) => Promise<void>;
/** List a chat's rules (host-only), ordered by position. */
export type ListRulesOp = (params: ListRulesParams) => Promise<RuleView[]>;
/** The preset picker's read model: the committed catalogue projected to the wire view, in catalogue order. */
export type ListRulePresetsOp = () => RulePresetView[];

/** One fire-log row — the host's "why didn't my rule fire" surface (`listFires`). `detail` carries the
 *  per-arm results / the error / the rendered previews (test_run), read-seam parsed. */
export interface FireView {
  readonly id: AutomationFireId;
  readonly ruleId: AutomationRuleId;
  readonly triggerType: string;
  readonly outcome: AutomationFireOutcome;
  readonly detail: JsonObject | null;
  readonly firedAt: number;
}

/** Where a fire's rule watches. A chat-scoped rule names its room only while its owner can still open it —
 *  the room is chat's own naming shape, resolved through the owner's present memberships — and a room it can no
 *  longer open says that instead of reading as an owner-global rule. Every fire row answers the question. */
export type BuddyFireRoom =
  | { readonly scope: "room"; readonly room: VisibleRoomRef }
  | { readonly scope: "everyChat" }
  | { readonly scope: "left"; readonly chatId: ChatId };

/** One fire raised by a rule the caller's familiar authored (`listBuddyFires`) — the Den's read. The
 *  rule's name and its stored arms ride ON the fire row because a clean `fired` row's own `detail` is silent:
 *  the effect a person reads is the rule's, so it is projected from the rule the fire joined, never inferred
 *  from a transcript. A fire row always has a rule (the FK cascades), so both fields are present. */
export interface BuddyFireView extends FireView {
  /** The rule's name at the read — a rename reads as the rule reads now, and the fire names no vanished rule. */
  readonly ruleName: string;
  /** What the rule does: the arms it stores, in the order they ran. */
  readonly actions: readonly AutomationAction[];
  /** The stored arm blob did not parse, so `actions` is empty because it is UNREADABLE (the `RuleView` flag's
   *  contract, one read over). A surface renders the difference instead of "does nothing". */
  readonly actionsCorrupt: boolean;
  /** The room the rule watches, or the plain fact that it watches every chat. */
  readonly room: BuddyFireRoom;
}

/** One arm's dry-run preview (`testRule`): the macro-rendered template, or the render error. Executes
 *  NOTHING — no op is called, no budget debited. */
export type ArmPreview = { readonly type: AutomationActionType } & (
  | { readonly renderedPreview?: never; readonly error?: never }
  | { readonly renderedPreview: string; readonly error?: never }
  | { readonly renderedPreview?: never; readonly error: string }
);

/** The `testRule` dry-run contract: the predicate verdict (or its error) + every arm's rendered
 *  preview. A template bug — the dominant authoring failure — surfaces here without a spend. */
export interface TestRunResult {
  readonly predicate: boolean | { readonly error: string };
  readonly arms: readonly ArmPreview[];
}

/** What a host's "run it now" produced. `outcome` is the SAME fire terminal the bus-driven dispatch
 *  records, so the answer to "I pressed Run now, what happened?" is one word in the same vocabulary the fire
 *  log speaks (a `predicate_false` is the common honest answer — the rule's own condition no longer holds). */
export interface RunRuleNowResult {
  readonly outcome: AutomationRunOutcome;
}

export const ruleViewSchema = z.strictObject({
  id: typeIdSchema(ID_PREFIX.automationRule),
  chatId: typeIdSchema(ID_PREFIX.chat).nullable(),
  name: z.string(),
  description: z.string().nullable(),
  enabled: z.boolean(),
  origin: z.enum(RULE_ORIGINS),
  position: z.number(),
  trigger: automationTriggerViewSchema,
  predicateCel: z.string().nullable(),
  actions: z.array(automationActionViewSchema).readonly(),
  actionsCorrupt: z.boolean(),
  autoDisabled: z.boolean(),
  rulePresetId: rulePresetIdSchema.nullable(),
  rulePresetKnobs: rulePresetKnobOutputValuesSchema.nullable(),
  matchAutomationEvents: z.boolean(),
  suggestOnRefusal: z.boolean(),
  cooldownSeconds: z.number(),
  maxFiresPerHour: z.number(),
  timeZone: z.string().nullable(),
  lastError: z.string().nullable(),
  lastFiredAt: z.number().nullable(),
  createdAt: z.number(),
}) satisfies z.ZodType<RuleView>;

export const fireViewSchema = z.strictObject({
  id: typeIdSchema(ID_PREFIX.automationFire),
  ruleId: typeIdSchema(ID_PREFIX.automationRule),
  triggerType: z.string(),
  outcome: automationFireOutcomeSchema,
  detail: jsonObjectSchema.nullable(),
  firedAt: z.number(),
}) satisfies z.ZodType<FireView>;

/** The room a fire's rule watches: its own (with chat's naming inputs), every chat, or one the owner has left. */
const buddyFireRoomSchema = z.discriminatedUnion("scope", [
  z.strictObject({ scope: z.literal("room"), room: visibleRoomRefSchema }),
  z.strictObject({ scope: z.literal("everyChat") }),
  z.strictObject({ scope: z.literal("left"), chatId: typeIdSchema(ID_PREFIX.chat) }),
]) satisfies z.ZodType<BuddyFireRoom>;

/** The familiar-rule fire row: the fire, its rule's name, the choices that rule stores, and the room it watches. */
export const buddyFireViewSchema = z.strictObject({
  ...fireViewSchema.shape,
  ruleName: z.string(),
  actions: z.array(automationActionViewSchema).readonly(),
  actionsCorrupt: z.boolean(),
  room: buddyFireRoomSchema,
}) satisfies z.ZodType<BuddyFireView>;

const armPreviewFields = { type: z.enum(AUTOMATION_ACTION_TYPES) };
const armPreviewSchema = z.union([
  z.strictObject({ ...armPreviewFields, renderedPreview: z.never().optional(), error: z.never().optional() }).transform(({ type }): ArmPreview => ({ type })),
  z
    .strictObject({ ...armPreviewFields, renderedPreview: z.string(), error: z.never().optional() })
    .transform(({ type, renderedPreview }): ArmPreview => ({ type, renderedPreview })),
  z
    .strictObject({ ...armPreviewFields, renderedPreview: z.never().optional(), error: z.string() })
    .transform(({ type, error }): ArmPreview => ({ type, error })),
]) satisfies z.ZodType<ArmPreview>;

export const testRunResultSchema = z.strictObject({
  predicate: z.union([z.boolean(), z.strictObject({ error: z.string() })]),
  arms: z.array(armPreviewSchema).readonly(),
}) satisfies z.ZodType<TestRunResult>;

export const runRuleNowResultSchema = z.strictObject({ outcome: automationRunOutcomeSchema }) satisfies z.ZodType<RunRuleNowResult>;

export const automationChatInputSchema = z.strictObject({ chatId: typeIdSchema(ID_PREFIX.chat) });

/** The automation feedback-bus sink: fans one bus event to its chat's `automation.stream` subscribers. The
 *  `surface_quick_reply` arm's `quickReplySurfaced` is the one MEMBER-visible event; the rest are host-only. */
export type EmitAutomationEvent = (event: AutomationBusEvent) => void;

/** Why the rule mint would refuse `predicateCel` on a rule of this scope (`global`: no chat), or `null` when it passes. */
export type CheckRuleCondition = (params: { readonly global: boolean; readonly predicateCel: string }) => string | null;

export type { AutomationCelClock, AutomationCelEnv, AutomationCelPlanes, TriggerFact } from "./cel.ts";
// The host's words for a rule and the engine's teaching for it. Re-exported from the barrel last, so the modules
// that name this one's vocabulary read these bindings inside functions, never at load.
export { armLabel, armTitle, ruleActsLine, ruleGloss, ruleScopeLabel, triggerLabel } from "./rule-labels.ts";
export type { AutomationTriggerFactShape } from "./teaching.ts";
export {
  AUTOMATION_CEL_ROOTS,
  AUTOMATION_TRIGGER_FACT_SHAPE,
  automationBudgetTeaching,
  CHAT_KEYED_CEL_ROOTS,
  CHAT_LESS_CEL_ROOTS,
  RULE_ACTION_TEACHING,
  RULE_TRIGGER_TEACHING,
} from "./teaching.ts";
export type { AutomationActionType, ChatTriggerType, DomainTriggerType } from "./vocabulary.ts";
// The closed vocabulary and its caps, re-exported from the LEAF that the label and teaching modules — re-exported
// just above — read at runtime. See `vocabulary.ts`'s header for why it must not import this file.
export {
  AUTOMATION_ACTION_TYPES,
  AUTOMATION_CHAT_MAX_FIRES_PER_HOUR,
  AUTOMATION_RULE_DEFAULT_MAX_FIRES_PER_HOUR,
  AUTOMATION_RULE_MAX_FIRES_PER_HOUR,
  AUTOMATION_RULE_NAME_MAX_CHARS,
  CHAT_TRIGGER_TYPES,
  DOMAIN_TRIGGER_TYPES,
} from "./vocabulary.ts";

/** Why a confirmed suggestion was refused after its claim: each code a client keys the refusal on. */
export const AUTOMATION_SUGGESTION_REFUSAL_CODE = {
  actFailed: "automation_suggestion_act_failed",
  authorLostAuthority: "automation_suggestion_author_lost_authority",
  noStashedArm: "automation_suggestion_no_stashed_arm",
  notRunnable: "automation_suggestion_not_runnable",
  ruleDisabled: "automation_suggestion_rule_disabled",
  ruleGone: "automation_suggestion_rule_gone",
} as const;
export type AutomationSuggestionRefusalCode = (typeof AUTOMATION_SUGGESTION_REFUSAL_CODE)[keyof typeof AUTOMATION_SUGGESTION_REFUSAL_CODE];

/** Why a rule reorder was refused: a duplicate or foreign id, an incomplete order, or a set that changed first. */
export const AUTOMATION_REORDER_REFUSAL_CODE = {
  changed: "automation_reorder_changed",
  duplicate: "automation_reorder_duplicate",
  foreign: "automation_reorder_foreign",
  incomplete: "automation_reorder_incomplete",
} as const;
export type AutomationReorderRefusalCode = (typeof AUTOMATION_REORDER_REFUSAL_CODE)[keyof typeof AUTOMATION_REORDER_REFUSAL_CODE];

/** The other coded automation refusals: a global variable past its cap, a birth request reused in another scope, a
 *  fire-rate budget out of range, and a plugin's quick-reply chips past the caps a rule's chips carry. */
export const AUTOMATION_REFUSAL_CODE = {
  budgetInvalid: "automation_budget_invalid",
  globalVariableInvalid: "global_variable_invalid",
  quickReplyOverCap: "automation_quick_reply_over_cap",
  ruleCreationScopeConflict: "automation_rule_creation_scope_conflict",
} as const;
