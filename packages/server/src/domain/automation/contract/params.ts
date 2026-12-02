// domain/automation/contract/params — the *Params for the automation verbs. Each wraps the acting
// `principal`; the global-variable verbs scope by `principal.userId` (single-owned plane, D18);
// the rule-lifecycle verbs gate `can(principal, "host", …)` over the chat's membership. The wire
// vocabulary (trigger/action shapes) lives in `@orb/contracts/automation`; these are server-internal call
// shapes.

import type {
  AutomationAction,
  AutomationActionInput,
  AutomationRuleEditableInput,
  AutomationRuleReorder,
  AutomationTrigger,
  RuleOrigin,
  RulePresetId,
  RulePresetKnobValues,
} from "@orb/contracts/automation";
import type { Principal } from "@orb/contracts/identity";
import type { AutomationRuleCreationId, AutomationRuleId, AutomationSuggestionId, ChatId } from "@orb/kit/ids";
import type { IanaTimeZone } from "@orb/kit/time";

/** Common to every global-variable verb: the acting principal whose `userId` scopes the plane. */
interface AutomationActorParams {
  readonly principal: Principal;
}

export interface GetGlobalVariableParams extends AutomationActorParams {
  readonly key: string;
}

export interface SetGlobalVariableParams extends AutomationActorParams {
  readonly key: string;
  readonly value: string;
}

export interface DeleteGlobalVariableParams extends AutomationActorParams {
  readonly key: string;
}

// ── rule-lifecycle verb params ──────────────────────────────────────────────────────────────────
// Every rule verb gates `can(principal, "host", {kind:"chat", membership})` over the chat's membership
// (rule authoring IS room authority in v1). The editable field set is shared by create + update (a PUT-style
// replace; `updateRule` re-runs the same validation and resets `consecutive_errors`).

/** The editable rule fields shared by `createRule` + `updateRule`. Defaults (born disabled, position, the
 *  DB budget defaults) are the verb's / schema's concern — not the caller's. */
interface RuleEditableParams extends Readonly<Omit<AutomationRuleEditableInput, "actions">> {
  /** AUTHORED arms (the schema's INPUT — defaulted fields optional). The verb PARSES them and persists
   *  the parsed result, so a caller never spells a default it did not choose. */
  readonly actions: readonly AutomationActionInput[];
  /** The saver's zone; every write stamps it, so the rule's clock follows whoever last saved it. */
  readonly timeZone: IanaTimeZone;
}

/** Mint provenance (the §3-S3 flip shape) — WHICH rule preset a mint came from, with the COMPLETE
 *  resolved knob bag. Written to `automation_rules.rule_preset_id`/`rule_preset_knobs`. */
export interface RulePresetProvenance {
  readonly rulePresetId: RulePresetId;
  readonly knobs: RulePresetKnobValues;
}

export interface CreateRuleParams extends AutomationActorParams, RuleEditableParams {
  /** WHERE the rule lives: a chat, or NULL for the owner-GLOBAL lane (C5). The two scopes take two different
   *  authority gates and two different arm sets — `verbs/create-rule.ts` states both. Required-and-nullable
   *  rather than optional, deliberately: a caller must SAY which lane it means, so an omitted field can never
   *  silently mint a global rule. */
  readonly chatId: ChatId | null;
  /** Optional only for internal/preset callers; the mounted custom create requires an owner-local key. */
  readonly creationRequestId?: AutomationRuleCreationId;
  /** VERB-ONLY (never on the tRPC wire — the router's schema does not spell it, so a hand-authored rule
   *  can never claim a preset's mint): `createRuleFromPreset` stamps this on each rule of its set, which
   *  is what holds the provenance biconditional (present ⟺ the row is exactly that preset's mint —
   *  `updateRule` clears it on any edit). */
  readonly presetProvenance?: RulePresetProvenance;
  /** VERB-ONLY, like {@link CreateRuleParams.presetProvenance}: the buddy approval path stamps `buddy`; every other
   *  caller leaves it out and the rule is its user's own. */
  readonly origin?: RuleOrigin;
}

/** A rule `createRule` would mint for `principal`, judged without a write: the scope and the authored fields. */
export interface CheckRuleParams extends AutomationActorParams, Omit<RuleEditableParams, "timeZone"> {
  readonly chatId: ChatId | null;
}

export interface UpdateRuleParams extends AutomationActorParams, RuleEditableParams {
  readonly ruleId: AutomationRuleId;
}

/** A tune of an existing rule, judged without a write: the editable replacement, the row it names, the place the
 *  proposer says it watches, and the fingerprint the proposer read. A row whose fingerprint no longer matches is
 *  refused stale; a place that disagrees with the row is refused rather than shown on a card that would lie. */
export interface CheckRuleUpdateParams extends AutomationActorParams, Omit<RuleEditableParams, "timeZone"> {
  readonly ruleId: AutomationRuleId;
  readonly chatId: ChatId | null;
  readonly fingerprint: string;
}

/** A rule preset's mint, judged without a write: the preset, the lane and the caller's knob overrides. */
export interface CheckRuleFromPresetParams extends AutomationActorParams {
  readonly chatId: ChatId | null;
  readonly presetId: RulePresetId;
  readonly knobs?: RulePresetKnobValues;
}

/** One rule a rule preset would mint, as the mint's own planner and door see it. */
export interface RulePresetPreviewRule {
  readonly name: string;
  readonly description: string;
  readonly trigger: AutomationTrigger;
  readonly predicateCel: string | null;
  readonly actions: readonly AutomationAction[];
  readonly cooldownSeconds: number;
  readonly maxFiresPerHour: number;
}

/** What the preset mint's dry run answers: the planned set, or the door's own refusal message. */
export type CheckRuleFromPresetResult =
  | { readonly ok: true; readonly rules: readonly RulePresetPreviewRule[] }
  | { readonly ok: false; readonly refusal: string };

/** RULED F4's per-rule OPT-OUT: whether a RATE REFUSAL of this rule
 *  still offers the host the "run it now?" invitation. A targeted one-column flip, shaped on
 *  `SetRuleEnabledParams` rather than folded into the create/update field set — `updateRule` is a PUT
 *  that CLEARS the mint provenance, and a preference toggle must not cost a host their saved-cast lineage. */
export interface SetRuleSuggestOnRefusalParams extends AutomationActorParams {
  readonly ruleId: AutomationRuleId;
  readonly suggestOnRefusal: boolean;
}

export interface ReorderRulesParams extends AutomationActorParams, Readonly<AutomationRuleReorder> {}

export interface ListFiresParams extends AutomationActorParams {
  readonly ruleId: AutomationRuleId;
  readonly limit?: number;
}

/** B11 — the room Activity read: a CHAT's recent fire log across ALL its rules, newest first (host-only).
 *  Chat-scoped like `listRules`, so authority is `requireChatHost(chatId)` — a non-member collapses to a
 *  leak-free NOT_FOUND. Distinct from `listFires` (per-rule): this is the room's out-of-band history in ONE
 *  indexed read (`automation_fires_chat_idx`), so the surface needs no client-side fan-out over the chat's
 *  rules. A deleted rule's fires CASCADE with it (FK `onDelete: cascade`), so the log reflects the chat's
 *  currently-live rules' activity. */
export interface ListChatActivityParams extends AutomationActorParams {
  readonly chatId: ChatId;
  readonly limit?: number;
}

/** C5 — the OWNER-GLOBAL lane's rule list (the Automation settings pane's read). Takes no id at all: the
 *  plane is single-owned, so the caller's own `principal.userId` IS the scope. There is no way to ask for someone else's lane, which is what makes the read leak-free by
 *  construction rather than by a gate. */
export type ListOwnerRulesParams = AutomationActorParams;

/** 4573 — the Den's fire read: the caller's OWN familiar-authored rules' recent fires, across every room and
 *  the library. Takes no id at all, the `listOwnerRules` posture: the scope IS `principal.userId`, so there is
 *  no other author's lane to ask for and nothing for a gate to refuse. */
export interface ListBuddyFiresParams extends AutomationActorParams {
  readonly limit?: number;
}

export type ListRuleToolsParams = AutomationActorParams;

/** C5 — read the caller's own owner-global fire-rate cap. Same single-owned posture as above. */
export type GetOwnerBudgetsParams = AutomationActorParams;

/** C5 — upsert the caller's own owner-global fire-rate cap. An absent field keeps the DB default / current
 *  value. */
export interface SetOwnerBudgetsParams extends AutomationActorParams {
  readonly maxFiresPerHour?: number;
}

/** The dry-run: a minimal fact synthesized from the rule's trigger is evaluated + every arm rendered,
 *  executing nothing. */
export interface TestRuleParams extends AutomationActorParams {
  readonly ruleId: AutomationRuleId;
}

/** R7 — the host's "run this rule now" (§6 R7): ONE fresh dispatch of `ruleId` at cascade depth 0. The
 *  `chatId` is NOT taken from the caller — the rule's own chat is authoritative and the guard gates it. */
export interface RunRuleNowParams extends AutomationActorParams {
  readonly ruleId: AutomationRuleId;
}

/** S4 — confirm a pending ask by id (host-only). The id is the CLAIM handle: a second confirm of the same id
 *  finds nothing (take-once) and refuses leak-free. */
export interface ConfirmSuggestionParams extends AutomationActorParams {
  readonly suggestionId: AutomationSuggestionId;
}

/** S4 — dismiss a pending ask by id (host-only). */
export interface DismissSuggestionParams extends AutomationActorParams {
  readonly suggestionId: AutomationSuggestionId;
}

/** The `automation.stream` subscribe-time authority resolve: the caller's tier over the chat, or a
 *  leak-free NOT_FOUND for a non-present member. Member-level (NOT host-gated) — the room-visible
 *  `quickReplySurfaced` chips reach every participant; the tier only decides whether the host-only events
 *  (fire/error/disable) also flow. */
export interface ResolveStreamAuthorityParams extends AutomationActorParams {
  readonly chatId: ChatId;
}

/** The buddy kill switch's input: the caller, whose own buddy-made rules all turn off. */
export type DisableBuddyRulesParams = AutomationActorParams;
