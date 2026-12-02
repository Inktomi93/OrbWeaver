// B2 — the RULES surface's host-facing COPY: everything that turns a wire value into a sentence a host can
// read. One home, because the same three translations were being skipped in three places at once
// (side-eye 2026-08-24, #621): the rule row subtitled the raw camelCase trigger discriminator plus an arm
// COUNT, the fire log rendered the same raw discriminator in its middle column, and `FireView.detail` — the
// per-arm result / error / preview the contract documents at `contract/results.ts:31` — was never rendered
// at all, while the Run-now error toast pointed the host AT the fire log to find it.
//
// VOCABULARY (owner ruling, #599): bare "preset" means a GENERATION preset in this app, so nothing here
// says it — these are rule presets, and a rule is a "rule".
//
// THE DISPATCHES ARE SWITCHES, NOT OBJECT LITERALS: the wire vocabularies are snake_case (`set_variable`)
// and dotted (`character.updated`), and an object literal keyed by them fights `useNamingConvention`. Each
// switch is exhaustive over its closed tuple with a `never` default, so a new trigger/arm/outcome fails `tsc`
// HERE until it is given copy (§5.5). `fireOutcomeView` (the outcome→badge dispatch) lives here for that
// one-home reason: it was co-located with the per-rule log until B11 added a SECOND fire surface (the room
// Activity log), at which point re-spelling the outcome vocabulary in two places would break §5.5.
//
// The trigger and arm phrases, the scope label and the rule gloss live in `@orb/contracts/automation` and reach
// this feature through `#lib`, where the buddy's approval cards read them too.

import type {
  AutomationActionType,
  AutomationFireOutcome,
  AutomationRunOutcome,
  ChatTriggerType,
  DomainTriggerType,
  RuleOrigin,
} from "@orb/contracts/automation";
import { AUTOMATION_ACTION_TYPES, AUTOMATION_ARM_BINDING_TASK, automationRuleClockZone, RULE_ORIGINS, SPEND_ARM_TYPES } from "@orb/contracts/automation";
import type { RoutableTask } from "@orb/contracts/inference";
import type { Notify } from "#lib";
import { armLabel, ITEM_ENABLED_SETTING, itemSwitchName, timeLib } from "#lib";
import type { FireOutcomeView } from "./fire-outcome.ts";

export type { FireOutcomeView } from "./fire-outcome.ts";

/** The trigger picker's groups, in display order; every trigger belongs to exactly one (`TRIGGER_GROUP_OF`). */
const TRIGGER_GROUPS = ["chat", "messages", "replies", "worldBooks", "library"] as const;
type TriggerGroup = (typeof TRIGGER_GROUPS)[number];

const TRIGGER_GROUP_LABELS: Record<TriggerGroup, string> = {
  chat: "This chat",
  messages: "Messages",
  replies: "Replies",
  worldBooks: "World books",
  library: "Your library",
};

const TRIGGER_GROUP_OF: Record<ChatTriggerType | DomainTriggerType, TriggerGroup> = {
  chatOpened: "chat",
  chatCreated: "chat",
  chatUpdated: "chat",
  personaSwitched: "chat",
  messageCommitted: "messages",
  messageEdited: "messages",
  messageHidden: "messages",
  messagesDeleted: "messages",
  reactionsChanged: "messages",
  turnStarted: "replies",
  turnCompleted: "replies",
  turnAborted: "replies",
  variantSelected: "replies",
  worldInfoActivated: "worldBooks",
  wiEntryAttached: "worldBooks",
  wiEntryDetached: "worldBooks",
  ["character.updated"]: "library",
  ["asset.created"]: "library",
  ["persona.updated"]: "library",
  ["world-info.updated"]: "library",
};

/** `types` sorted into the trigger picker's labelled groups, in group order; a group with none of them is left out. */
export function triggerGroups(
  types: readonly (ChatTriggerType | DomainTriggerType)[],
): { readonly label: string; readonly types: readonly (ChatTriggerType | DomainTriggerType)[] }[] {
  return TRIGGER_GROUPS.map((group) => ({ label: TRIGGER_GROUP_LABELS[group], types: types.filter((type) => TRIGGER_GROUP_OF[type] === group) })).filter(
    (group) => group.types.length > 0,
  );
}

/** The group that holds a stored event this rule can no longer use, so it never sits among the usable ones. */
export const TRIGGER_UNAVAILABLE_GROUP = "Not available here";

/** The action picker's groups, in display order; every arm belongs to exactly one (`ARM_GROUP_OF`). */
const ARM_GROUPS = ["chat", "story", "media", "advanced"] as const;
type ArmGroup = (typeof ARM_GROUPS)[number];

const ARM_GROUP_LABELS: Record<ArmGroup, string> = { chat: "Chat", story: "Story", media: "Media", advanced: "Advanced" };

const ARM_GROUP_OF: Record<AutomationActionType, ArmGroup> = {
  ["post_notification"]: "chat",
  ["surface_quick_reply"]: "chat",
  ["trigger_turn"]: "chat",
  ["set_chat_background"]: "chat",
  ["set_variable"]: "story",
  ["insert_world_info_entry"]: "story",
  ["run_analysis"]: "story",
  ["generate_image"]: "media",
  ["transform_draft"]: "advanced",
  ["run_tool"]: "advanced",
};

/** `types` sorted into the picker's labelled groups, in group order; a group with none of them is left out. */
export function armGroups(types: readonly AutomationActionType[]): { readonly label: string; readonly types: readonly AutomationActionType[] }[] {
  return ARM_GROUPS.map((group) => ({ label: ARM_GROUP_LABELS[group], types: types.filter((type) => ARM_GROUP_OF[type] === group) })).filter(
    (group) => group.types.length > 0,
  );
}

/** Does this rule's arm list contain one that COSTS a model call? Drives the row's spend affordance — the
 *  FIRST client consumer of `SPEND_ARM_TYPES`, which shipped with none (side-eye #621 P1-1/P1-2: Test,
 *  Run-now and Delete all painted as the same ghost control while only one of them spends and only one is
 *  irreversible). The set is the contract's, never re-spelled here. */
export function hasSpendArm(actions: readonly { readonly type: AutomationActionType }[]): boolean {
  return actions.some((action) => (SPEND_ARM_TYPES as readonly AutomationActionType[]).includes(action.type));
}

/** The tasks a rule's arms spend through its own binding, in no particular order and without repeats. */
export function ruleBindingTasks(actions: readonly { readonly type: AutomationActionType }[]): readonly RoutableTask[] {
  return [...new Set(actions.map((action) => AUTOMATION_ARM_BINDING_TASK[action.type]).filter((task): task is RoutableTask => task !== null))];
}

/** What an unset rule slot does, said in the slot's readout when the author's own role is unset too. A rule's unset slot follows that role, so the sentence names it. */
export const RULE_UNSET_EFFECTS: Partial<Record<RoutableTask, string>> = {
  chat: "Uses your Chat role, which isn't set, so the turns this rule starts won't run.",
  generateImage: "Uses your Image generation role, which isn't set, so this rule can't draw.",
};

// ── B4, the rate-capped OFFER toggle's copy ─────────────────────────────────────────────────────────────
// The wire calls it `suggestOnRefusal` and the spec calls it RULED F4; a host is told neither. What they
// actually see when it is ON is the invitation card the server writes as `“<rule>” hit its rate cap (…).
// Run it now?` (`domain/automation/substrate/suggestions.ts::summarizeRateRefusal`), so the switch is named
// for THAT — the offer, not the ruling. It is shown only on a rule that can raise one at all (a SPEND arm),
// because a switch that provably changes nothing is worse than no switch.

/** The rule list's door to a rule written from nothing, beside the preset picker. */
export const RULE_WRITE_OWN_NAME = "Write your own";

// ── The familiar's rules (D364): a rule the familiar proposed shows its origin, and one control switches off
// every one of them. The wire calls the familiar `buddy`; a host reads "familiar".

const [, FAMILIAR_ORIGIN] = RULE_ORIGINS;

/** Whether the familiar made this rule: the wire's `origin` is `buddy`, never user-settable. */
export function isFamiliarRule(rule: { readonly origin: RuleOrigin }): boolean {
  return rule.origin === FAMILIAR_ORIGIN;
}

/** The badge on a familiar-made rule's closed face, so the origin is a word and never colour alone. */
export const FAMILIAR_RULE_BADGE = "Familiar";

export const FAMILIAR_RULE_LINE = "Made by your familiar.";

/** The one control that switches off every familiar-made rule, in every chat and in the library. */
export const FAMILIAR_RULES_OFF_NAME = "Turn off rules your familiar made";

export const FAMILIAR_RULES_OFF_HELP = "Switches off every rule your familiar made, in every chat and in your library. Rules you wrote stay as they are.";

/** Why the control is disabled: every familiar-made rule is already off. */
export const FAMILIAR_RULES_ALL_OFF_LINE = "None of the rules your familiar made are on.";

/** The VISIBLE label beside the switch. The accessible name is built to CONTAIN this string verbatim
 *  (WCAG 2.5.3 label-in-name) — see {@link suggestOnRefusalAccessibleName}. */
export const SUGGEST_ON_REFUSAL_LABEL = "Offer to run it when rate-capped";

/** The switch's help line — what the host will SEE if they leave it on, and what "off" buys them. */
export const SUGGEST_ON_REFUSAL_HELP =
  "When this rule hits a fire-rate cap, you get a card to run it anyway. Turn it off to let this one rule stay quiet when it's capped.";

/** N rules give N identical switches, so the accessible name carries the rule's own name to tell them apart
 *  — appended AFTER the visible label so the visible text is contained exactly, which is what 2.5.3 asks
 *  and what a voice-control user speaks. */
export function suggestOnRefusalAccessibleName(ruleName: string): string {
  return itemSwitchName(SUGGEST_ON_REFUSAL_LABEL, ruleName);
}

/** A rule row's enable switch: `Enabled: <rule>`, one stable name per rule with `aria-checked` carrying the state. */
export function ruleEnabledSwitchName(ruleName: string): string {
  return itemSwitchName(ITEM_ENABLED_SETTING, ruleName);
}

/** The rule row's STATE line: when it last did anything. `lastFiredAt` was on the view and rendered
 *  nowhere, which is why two rules could look byte-identical. Only a successful fire stamps it, so a rule
 *  that `errored` without one has run; it has only never succeeded. */
export function lastRunLine(lastFiredAt: number | null, errored = false): string {
  if (lastFiredAt !== null) {
    return `Last ran ${timeLib.formatRelativeAgo(lastFiredAt)}.`;
  }
  return errored ? "Hasn't run successfully yet." : "Hasn't run yet.";
}

/** The editor's CLOCK line: which zone the rule's hours and dates read in, and whether the next save moves
 *  it to the viewer's. `stored` is `undefined` for a rule not yet created (its first save stamps the
 *  viewer's zone), `null` for a rule saved before rules carried a zone (it reads UTC until edited).
 *  `unknownZone` is the viewer's zone when this editor's last save found the server did not know it: that
 *  save stored UTC, and promising a switch on the next edit would be false. */
export function ruleClockLine(clock: { readonly stored: string | null | undefined; readonly viewerZone: string; readonly unknownZone: string | null }): string {
  const { stored, viewerZone, unknownZone } = clock;
  const zone = stored === undefined ? viewerZone : automationRuleClockZone(stored);
  if (unknownZone !== null) {
    return `The server does not recognise your timezone, ${unknownZone}, so times in this rule use ${zone}.`;
  }
  return zone === viewerZone
    ? `Times in this rule use your timezone, ${zone}.`
    : `Times in this rule use ${zone}. Your next edit switches them to your timezone, ${viewerZone}.`;
}

/** The caps a `budget_refused` fire needs to become an ANSWER instead of a label ("Rate-capped" tells a
 *  host nothing; "it had already run 30 times this hour" tells them what to change). */
export interface RuleFireCaps {
  readonly cooldownSeconds: number;
  readonly maxFiresPerHour: number;
}

/** Read one string field off a fire's detail object (`FireView.detail`, any JSON object). */
function detailString(detail: Record<string, unknown>, key: string): string | null {
  const value = detail[key];
  return typeof value === "string" && value !== "" ? value : null;
}

/** Read one number field off an open detail blob. */
function detailNumber(detail: Record<string, unknown>, key: string): number | null {
  const value = detail[key];
  return typeof value === "number" ? value : null;
}

/** Arm discriminator → label for a detail blob whose `armType` is an untyped string. Derived from the
 *  contract tuple through the exhaustive switch above, so it can never drift from either. */
const ARM_LABELS: Readonly<Record<string, string>> = Object.fromEntries(AUTOMATION_ACTION_TYPES.map((type) => [type, armLabel(type)]));

/** The `action_error` sentence: WHICH arm aborted and why. The engine writes
 *  `{armIndex, armType, error}` (`engine/dispatch.ts::runArms`) — or a bare `{error}` when an arm THREW. */
function actionErrorLine(detail: Record<string, unknown>): string {
  const error = detailString(detail, "error") ?? "no reason recorded";
  const armType = detailString(detail, "armType");
  if (armType === null) {
    return `An action failed: ${error}`;
  }
  const index = detailNumber(detail, "armIndex");
  const which = index === null ? "" : ` (step ${index + 1})`;
  return `Couldn't ${ARM_LABELS[armType] ?? armType}${which}: ${error}`;
}

/** The `budget_refused` sentence — which cap turned the rule away, with the number a host can act on.
 *  `caps` is `null` on the room ACTIVITY log (B11): that surface spans every rule, so it holds no single
 *  rule's caps and the cooldown/rule-hourly arms fall to the generic line (the number would be a lie).
 *
 *  THE NUMBER IS ATTRIBUTED TO NOW, NEVER TO THEN (#1502). Every row in this log is HISTORICAL, and the
 *  only caps any caller can supply are the rule's CURRENT ones — the engine records which limit refused
 *  (`engine/dispatch.ts` writes `{ limit }`) and no threshold, so what was in force at the time is simply
 *  not on the record. The old wording spent that gap: raise a rule's hourly cap from 3 to 30 and every
 *  past refusal re-read as "it had already run 30 times this hour", a count that never happened under a
 *  cap that did not exist yet — the log retroactively rewriting its own history. So the past clause states
 *  only what the row actually proves (a cap turned it away) and the number is presented as the rule's
 *  present setting, which is both true and the thing a host is about to act on. */
function budgetRefusedLine(detail: Record<string, unknown>, caps: RuleFireCaps | null): string {
  // `?? ""` rather than a `case null`: the switch is over a HOST-facing vocabulary, and "absent" and
  // "unrecognized" get the same honest generic line.
  switch (detailString(detail, "limit") ?? "") {
    case "cooldown":
      return caps === null ? "Its cooldown hadn't elapsed." : `Its cooldown hadn't elapsed: it now runs at most once every ${caps.cooldownSeconds}s.`;
    case "rule_hourly":
      return caps === null ? "It had already hit its own hourly cap." : `It had already hit its own hourly cap: now ${caps.maxFiresPerHour} per hour.`;
    case "chat_hourly":
      return "This chat had already hit its hourly cap across all rules.";
    default:
      return "A fire-rate cap turned it away.";
  }
}

/** The dry-run (`test_run`) verdict a stored fire carries: `{predicate, arms}`, the same shape `testRule`
 *  returns. Only the predicate half fits a log line; the arm previews are the inline Test verdict's job. */
function testRunLine(detail: Record<string, unknown>): string {
  const predicate = detail["predicate"];
  if (typeof predicate === "boolean") {
    return predicate ? "Dry run: its condition would have matched." : "Dry run: its condition would NOT have matched.";
  }
  return "Dry run: nothing was executed.";
}

/** ONE fire row's detail as a host-facing sentence, or `null` when the row genuinely has nothing to add
 *  (a plain condition-not-met fire is fully described by its badge). This is the read the contract
 *  promised and the surface never made: without it the Run-now toast's "see the fire log" pointed at a log
 *  that showed a badge, a raw discriminator, and a timestamp. */
export function fireDetailLine(outcome: string, detail: Record<string, unknown> | null, caps: RuleFireCaps | null): string | null {
  if (detail === null) {
    return null;
  }
  switch (outcome) {
    case "action_error":
      return actionErrorLine(detail);
    case "predicate_error":
      return `Its condition errored: ${detailString(detail, "error") ?? "no reason recorded"}`;
    case "budget_refused":
      return budgetRefusedLine(detail, caps);
    case "depth_refused": {
      const depth = detailNumber(detail, "eventDepth");
      return depth === null ? "It was refused: too many rules had already chained." : `It was refused: another rule had already chained ${depth} deep.`;
    }
    case "authority_refused":
      return "Its author no longer hosts this chat, so it may not act here.";
    case "fired":
      return detail["runNow"] === true ? "You ran this by hand." : null;
    case "test_run":
      return testRunLine(detail);
    default:
      return null;
  }
}

/** A run-now outcome as a host-facing line PLUS the channel it belongs on (side-eye #621 P2-1: every
 *  outcome — including `action_error` and `authority_refused` — went out as a SUCCESS toast, which is the
 *  notify seam's own header argument made concrete). `warn` is the honest-degrade channel: the rule is
 *  healthy, it simply declined to act; `error` is reserved for the two arms where something BROKE. */
export function runOutcomeNotice(
  name: string,
  outcome: AutomationRunOutcome,
): { readonly channel: Extract<keyof Notify, "success" | "warn" | "error">; readonly line: string } {
  switch (outcome) {
    case "fired":
      return { channel: "success", line: `Ran "${name}": it fired.` };
    case "suggested":
      return { channel: "success", line: `Ran "${name}": it raised a suggestion card.` };
    case "predicate_false":
      return { channel: "warn", line: `Ran "${name}": its condition did not hold, so nothing happened.` };
    case "predicate_error":
      return { channel: "error", line: `Ran "${name}": its condition errored. Its recent activity has the reason.` };
    case "budget_refused":
      return { channel: "warn", line: `Ran "${name}": the fire-rate cap turned it away.` };
    case "depth_refused":
      return { channel: "warn", line: `Ran "${name}": the cascade-depth cap turned it away.` };
    case "action_error":
      return { channel: "error", line: `Ran "${name}": an action errored. Its recent activity has the reason.` };
    case "authority_refused":
      return { channel: "warn", line: `Ran "${name}": you no longer hold the authority it needs.` };
    // D146-d: the rule is HOLDING for a plugin that is switched off, not broken. `warn`, never `error` — the
    // whole point of the pause terminal is that nothing went wrong and nothing was spent, so the line says
    // what to DO (turn the plugin back on) instead of sending the host to a fire log with nothing in it.
    case "paused":
      return { channel: "warn", line: `Ran "${name}": it uses a tool from a plugin that isn't enabled, so it's paused until you turn that plugin back on.` };
    case "test_run":
      return { channel: "success", line: `Ran "${name}".` };
    default: {
      const exhaustive: never = outcome;
      throw new Error(`unhandled automation run outcome: ${JSON.stringify(exhaustive)}`);
    }
  }
}

/** One fire outcome's host-facing copy + badge tone, dispatched EXHAUSTIVELY (§5.5 — a new
 *  `AutomationFireOutcome` fails `tsc` at the `never` default). `fired` is the only success; the refusals are
 *  neutral facts (the rule is healthy, its condition simply did not hold), and the error terminals are the
 *  ones a host must notice. `test_run` marks a dry run so a Test press does not read as a real fire. A switch
 *  (not an object literal) keeps the snake_case wire terminals off the `useNamingConvention` lint.
 *
 *  ONE HOME for both fire surfaces (§5.5): the per-rule `RuleFireLog` and B11's room `RoomActivityLog` render
 *  the SAME badge from this dispatch, so a new terminal is written once. */
export function fireOutcomeView(outcome: AutomationFireOutcome): FireOutcomeView {
  switch (outcome) {
    case "fired":
      return { label: "Fired", tone: "success" };
    case "predicate_false":
      return { label: "Condition not met", tone: "neutral" };
    case "predicate_error":
      return { label: "Condition errored", tone: "destructive" };
    case "budget_refused":
      return { label: "Rate-capped", tone: "warning" };
    case "depth_refused":
      return { label: "Cascade-capped", tone: "warning" };
    case "action_error":
      return { label: "Action errored", tone: "destructive" };
    case "authority_refused":
      return { label: "No authority", tone: "destructive" };
    case "test_run":
      return { label: "Test run", tone: "info" };
    default: {
      const exhaustive: never = outcome;
      throw new Error(`unhandled automation fire outcome: ${JSON.stringify(exhaustive)}`);
    }
  }
}
