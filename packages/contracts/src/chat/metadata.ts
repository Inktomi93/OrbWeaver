// @orb/contracts/chat/metadata — the `chats.metadata` room-behavior blob (D16) and its fault-isolated
// sub-blobs: room overrides (host-only three-field allowlist), the member-card visibility dial (D22), the
// group arbitration config, the opening policy, and the guided-steer wire contract. These are chat verb /
// assemble / client-form shapes, NOT the settings KV. ONE HOME here so the `db` `$type` and the server
// parser derive, never re-spell.

import { GUIDED_GAME_STEER_KINDS } from "@orb/kit/guided";
import type { UserId } from "@orb/kit/ids";
import type { MessageRole } from "@orb/kit/message-role";
import { z } from "zod";
import type { ChatDocumentVisibility } from "#databank";
import { GUIDED_IMPERSONATE_PERSONS, guidedActionKindSchema, REWRITE_TOGGLE_IDS } from "#preset";
import type { ChatRpgPointer } from "#rpg";
import type { ThemeBackground } from "#theme";
import { RERANK_MODEL_LABEL, UTILITY_MODEL_LABEL } from "../settings-catalog/connections.ts";
import type { RegexTierAllow } from "./regex-tiers.ts";

// ── Room overrides (host-only; exactly three fields) ──
const OVERRIDE_FIELD_MAX = 100_000;
const overrideField = z.string().max(OVERRIDE_FIELD_MAX);

// RETIRED KEY — `authorsNote`: the room author's note was a SECOND home for a concept `chat_injections`
// already owns (both land as the same `in_chat` at-depth splice, a system note at depth 4 IS the author's
// note). Strictness therefore REJECTS a stored or wired one: the sub-blob heals to absent at the read seam
// (`domain/chat/contract/metadata.ts`) and the write verb refuses it (`forbiddenOverride`).

/** The host-only per-room overrides — exactly three PLAIN-TEXT section overrides ("jailbreak" IS
 *  post_history). `z.strictObject` default-denies a stray key (an enforcer, not prose). Each field absent ⇒
 *  inherit the card/scope fallback (resolved in SHAPE — INERT here). Stored in `chatMetadata` (an FK-clean
 *  JSON sub-blob). At-depth steering is NOT here — it is a `chat_injections` row. */
export const roomOverridesSchema = z.strictObject({
  scenario: overrideField.optional(),
  mainPrompt: overrideField.optional(),
  postHistory: overrideField.optional(),
});
export type RoomOverrides = z.infer<typeof roomOverridesSchema>;

/** Empty ⇒ inherit everything (the off path is byte-identical). */
export const DEFAULT_ROOM_OVERRIDES: RoomOverrides = {};

// ── Member card visibility (D22 — the host-set per-room dial) ──
/** How much of a roster character's card a present human member may read (D22). Levels
 *  widen left→right: `name-avatar` (the conservative floor) → `sheet` (presentable identity) → `sheet+lore`
 *  (+ the character's world-info) → `full` (+ prompt-steering internals). Host-set; the owner/host always
 *  sees `full`; the member view is read-only + while-present. */
export const MEMBER_CARD_VISIBILITY_LEVELS = ["name-avatar", "sheet", "sheet+lore", "full"] as const;
export type MemberCardVisibility = (typeof MEMBER_CARD_VISIBILITY_LEVELS)[number];
export const memberCardVisibilitySchema = z.enum(MEMBER_CARD_VISIBILITY_LEVELS) satisfies z.ZodType<MemberCardVisibility>;

// ── Group config (the `chatMetadata.group` sub-blob) ──
/** The canonical arbitration-policy union (Spine-TypeScript-and-Patterns §7.4 — ONE importable tuple; the derived Select items +
 *  a total `Record` label map in `group-config-form.tsx` fail `tsc` when a member is added/renamed). The
 *  `.catch().default()` on the schema hides `.options`, so the tuple is the shared source, not the enum. */
export const GROUP_POLICIES = ["natural", "list", "pooled", "manual", "smart"] as const;
export type GroupPolicy = (typeof GROUP_POLICIES)[number];
// Arbitration policy (WHO speaks each round). `@mention` is NOT a policy value — it is a hard override
//  applied BEFORE the policy (and in a NARRATOR room it COERCES the round to per-speaker for the named
//  character, like the other two forced doors). `smart` picks the one next speaker with the room's
//  {@link SmartPicker}: the bound reranker by default (`domain/chat/engine/rerank-pick`), or the Utility-model
//  arbiter (`domain/chat/engine/smart-arbitrate`) as the opt-in upgrade. `natural` is its DEGRADE arm, and the
//  degrade says so out loud (D41). A NARRATOR round never buys either pick (see the arm below).
const groupPolicySchema = z.enum(GROUP_POLICIES).catch("natural").default("natural") satisfies z.ZodType<GroupPolicy>;

/** The policies a NARRATOR room can hold: every one but `smart`. A narrator round voices all the seated characters in
 *  one generation and schedules no speaker, so a Smart pick there would decide nothing. */
export type NarratorGroupPolicy = Exclude<GroupPolicy, "smart">;
/** The policy a narrator room holds for `policy`: `smart` becomes `natural`, every other policy is kept. The ONE
 *  mapping the narrator arm's parse, the importer and the Group tab share. */
export function narratorPolicyOf(policy: GroupPolicy): NarratorGroupPolicy {
  return policy === "smart" ? "natural" : policy;
}
/** The narrator arm's policy: any stored or written `smart` (an ST import, an old room) reads as `natural`, the
 *  same as every other parse heals a bad value. One behavior at every boundary: normalized, never refused. */
const narratorPolicySchema = groupPolicySchema.transform(narratorPolicyOf);

/** The policy names the host reads on the room's Group tab. A guest's invite preview says how the room plays in its
 *  own words instead. */
export const GROUP_POLICY_LABELS: Record<GroupPolicy, string> = {
  natural: "Natural",
  list: "Everyone, in order",
  pooled: "Round-robin",
  manual: "Only when I pick",
  smart: "Smart",
};

// What Smart picks with: the bound rerank role by default, free and local on the
//  built-in reranker, or the Utility-model arbiter as the opt-in upgrade. A sub-setting of `smart`, never a
//  policy of its own; every other policy ignores it.
const SMART_PICKERS = ["reranker", "utility"] as const;
export type SmartPicker = (typeof SMART_PICKERS)[number];
/** The picker names the host reads under Smart on the Group tab. */
export const SMART_PICKER_LABELS: Record<SmartPicker, string> = {
  reranker: RERANK_MODEL_LABEL,
  utility: UTILITY_MODEL_LABEL,
};
/** The Group-tab switch that turns on Smart's Utility-model picker; the arbiter prompt's editor copy names it too. */
export const SMART_UTILITY_SWITCH_LABEL = `Use the ${SMART_PICKER_LABELS.utility} instead`;
// `.catch().default()`: a blob written before this key existed parses to the default rather than failing.
const smartPickerField = {
  smartPicker: z.enum(SMART_PICKERS).catch("reranker").default("reranker"),
} as const;

// Auto-mode (opt-in AI→AI chaining) — MUST live on BOTH union arms (both arms are strict).
// Defaults make the OFF path byte-identical (no timer / no auto-turn / no scheduling).
const AUTO_MODE_MAX_TURNS_MIN = 1;
const AUTO_MODE_MAX_TURNS_MAX = 20;
const AUTO_MODE_MAX_TURNS_DEFAULT = 6;
const AUTO_MODE_DELAY_MS_MIN = 0;
const AUTO_MODE_DELAY_MS_MAX = 60_000;
const AUTO_MODE_DELAY_MS_DEFAULT = 1500;
const autoModeFields = {
  autoMode: z.boolean().catch(false).default(false),
  autoModeMaxTurns: z.int().min(AUTO_MODE_MAX_TURNS_MIN).max(AUTO_MODE_MAX_TURNS_MAX).catch(AUTO_MODE_MAX_TURNS_DEFAULT).default(AUTO_MODE_MAX_TURNS_DEFAULT),
  autoModeDelayMs: z.int().min(AUTO_MODE_DELAY_MS_MIN).max(AUTO_MODE_DELAY_MS_MAX).catch(AUTO_MODE_DELAY_MS_DEFAULT).default(AUTO_MODE_DELAY_MS_DEFAULT),
  allowSelfResponses: z.boolean().catch(false).default(false),
} as const;

// Wait for everyone: in this mode a send posts without starting a reply until every present human has written
// since the last reply. It decides WHEN a round starts, never who speaks in it, so it rides both arms beside the
// policy. A room with one present human never waits, so the default is off and an existing room is unchanged.
const waitForEveryoneField = {
  waitForEveryone: z.boolean().catch(false).default(false),
} as const;

// RETIRED KEY — `groupCharacterId`: the synthetic group character is resolved by HANDLE
// (`__group__<chatId>`, a find-or-mint), so this key never had a writer or a reader. Both arms REFUSE it
// (strictObject) at every write boundary, and the STORED read STRIPS it rather than healing the sub-blob to
// absent — that heal would silently revert a narrator room (or a user's saved room defaults) to the
// per-speaker default. See `storedGroupConfigSchema` below, the ONE strip home both stored readers share.

// `memberCardVisibility` (D22) — host-set, default `sheet`; on BOTH arms (both arms are strict).
const memberCardVisibilityField = {
  memberCardVisibility: memberCardVisibilitySchema.catch("sheet").default("sheet"),
} as const;

/** Per-room generation behavior. `output` is the discriminator: a `narrator` turn voices all the seated characters in
 *  one message and has NO per-speaker card-scope — the `narrator ⇒ merged` constraint is made
 *  unrepresentable by OMITTING `cardScope` from that arm (and `z.strictObject` REJECTS a stray `cardScope`, an
 *  enforcer not prose). `per-speaker` (default) emits one message per speaker and carries `cardScope`. */
export const groupConfigSchema = z.discriminatedUnion("output", [
  z.strictObject({
    output: z.literal("narrator"),
    /** A narrator round voices all the seated characters in ONE generation authored by the synthetic group
     *  character, so it consumes no arbitrated speaker and `smart` is not a narrator policy (it heals to
     *  `natural`). Nor does the policy gate the ROUND: a narrator room narrates every send, `manual` included —
     *  the one thing it governs here is the auto-chain's cheap deterministic continue/stop probe, so `manual`
     *  ends a narrator chain after the first beat. */
    policy: narratorPolicySchema,
    ...smartPickerField,
    speakerTags: z.boolean().catch(true).default(true),
    groupNudge: z.boolean().catch(true).default(true),
    ...autoModeFields,
    ...memberCardVisibilityField,
    ...waitForEveryoneField,
  }),
  // `z.strictObject` on THIS arm too: both arms are enforcers, so a typo'd knob on a `setGroupConfig`
  // write is refused loudly instead of stripped-and-healed into a silently-wrong room.
  z.strictObject({
    output: z.literal("per-speaker"),
    policy: groupPolicySchema,
    ...smartPickerField,
    cardScope: z.enum(["merged", "scoped"]).catch("merged").default("merged"),
    speakerTags: z.boolean().catch(false).default(false),
    groupNudge: z.boolean().catch(true).default(true),
    ...autoModeFields,
    ...memberCardVisibilityField,
    ...waitForEveryoneField,
  }),
]);
export type GroupConfig = z.infer<typeof groupConfigSchema>;

/** The output names a person reads, beside {@link GROUP_POLICY_LABELS}. */
export const GROUP_OUTPUT_LABELS: Record<GroupConfig["output"], string> = {
  "per-speaker": "Per-speaker",
  narrator: "Narrator",
};

/** Keys a STORED group blob may still carry from a retired field (above: `groupCharacterId`). Finite and
 *  non-growing BY CONSTRUCTION — every WRITE door refuses a retired key against the strict arms, so the only
 *  way one exists is that it was written before the retirement. */
const RETIRED_GROUP_KEYS: readonly string[] = ["groupCharacterId"];

/** Drop the retired keys; anything that is not a plain object passes through untouched (the union's own
 *  parse owns that refusal). */
function stripRetiredGroupKeys(raw: unknown): unknown {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return raw;
  }
  return Object.fromEntries(Object.entries(raw).filter(([key]) => !RETIRED_GROUP_KEYS.includes(key)));
}

/** The STORED-blob read of {@link groupConfigSchema}: retired keys are stripped BEFORE the strict arms see
 *  them. ONE HOME for every fault-isolated stored read of a group config — the `chats.metadata.group`
 *  sub-blob (`domain/chat/contract/metadata.ts`).
 *
 *  WHY a strip and not the `authorsNote` heal-to-absent precedent: both of those seams wrap this schema in a
 *  `.catch(...)`, and for a group config that catch is NOT free. A retired key would fail the strict parse
 *  and the room would heal to the per-speaker DEFAULT — silently reverting a narrator room (or a user's saved
 *  room defaults) to a different mode. `roomOverrides` heals to "inherit", which costs nothing; this heals to
 *  "a different room", which is a data-loss disguised as fault isolation. Use the raw
 *  {@link groupConfigSchema} at every WRITE boundary, where a stray key must still be refused loudly. */
export const storedGroupConfigSchema = z.preprocess(stripRetiredGroupKeys, groupConfigSchema) satisfies z.ZodType<GroupConfig>;
/** The LENIENT input (pre-default): callers may omit the defaulted knobs; `setGroupConfig` parses to
 *  {@link GroupConfig} before persisting, so a stored blob is always fully-defaulted. */
export type GroupConfigInput = z.input<typeof groupConfigSchema>;

const [narratorGroupSchema, perSpeakerGroupSchema] = groupConfigSchema.options;
const groupInputFields = {
  policy: groupPolicySchema.unwrap().unwrap().optional(),
  smartPicker: smartPickerField.smartPicker.unwrap().unwrap().optional(),
  speakerTags: narratorGroupSchema.shape.speakerTags.unwrap().unwrap().optional(),
  groupNudge: narratorGroupSchema.shape.groupNudge.unwrap().unwrap().optional(),
  autoMode: autoModeFields.autoMode.unwrap().unwrap().optional(),
  autoModeMaxTurns: autoModeFields.autoModeMaxTurns.unwrap().unwrap().optional(),
  autoModeDelayMs: autoModeFields.autoModeDelayMs.unwrap().unwrap().optional(),
  allowSelfResponses: autoModeFields.allowSelfResponses.unwrap().unwrap().optional(),
  memberCardVisibility: memberCardVisibilityField.memberCardVisibility.unwrap().unwrap().optional(),
  waitForEveryone: waitForEveryoneField.waitForEveryone.unwrap().unwrap().optional(),
};

/** Validates the raw input plane without applying the parsed room defaults or corruption heals. The one
 *  normalization it shares with the room parse is the narrator arm's {@link narratorPolicyOf}, so no reader of a
 *  stored input (a roster preset's view) ever shows a narrator room holding Smart. */
export const groupConfigInputSchema = z.discriminatedUnion("output", [
  z.strictObject({
    output: narratorGroupSchema.shape.output,
    ...groupInputFields,
    // A transform has no JSON Schema output form, so this schema (and the roster preset view that embeds it)
    // can only be projected with `io: "input"`.
    policy: groupInputFields.policy.unwrap().transform(narratorPolicyOf).optional(),
  }),
  z.strictObject({
    output: perSpeakerGroupSchema.shape.output,
    ...groupInputFields,
    cardScope: perSpeakerGroupSchema.shape.cardScope.unwrap().unwrap().optional(),
  }),
]);
/** The normalized partial output; omitted room knobs stay omitted rather than acquiring defaults. */
export type NormalizedGroupConfigInput = z.output<typeof groupConfigInputSchema>;

/** The default room behavior: per-speaker × merged, natural arbitration, no speaker tags,
 *  group-nudge on, auto-mode OFF, member cards visible at `sheet` (D22), every send starts a reply. */
export const DEFAULT_GROUP_CONFIG: GroupConfig = {
  output: "per-speaker",
  policy: "natural",
  smartPicker: "reranker",
  cardScope: "merged",
  speakerTags: false,
  groupNudge: true,
  autoMode: false,
  autoModeMaxTurns: AUTO_MODE_MAX_TURNS_DEFAULT,
  autoModeDelayMs: AUTO_MODE_DELAY_MS_DEFAULT,
  allowSelfResponses: false,
  memberCardVisibility: "sheet",
  waitForEveryone: false,
};

/** One canon row as the wait count reads it. */
export interface WaitCountRow {
  readonly role: MessageRole;
  readonly authorUserId: UserId | null;
}

/**
 * The present humans a {@link GroupConfig.waitForEveryone} room still waits on: each one with no user line after
 * the room's last reply. The server's send and the composer's waiting line both read this, so the two agree on
 * who the room waits on. Pass the room's present human ids in roster order and its canon oldest first.
 *
 * @remarks A system row is neither a reply nor a write. A user row with no author, such as an imported line,
 * counts for nobody.
 */
export function humansYetToWrite(presentHumanUserIds: readonly UserId[], canon: readonly WaitCountRow[]): readonly UserId[] {
  const since = canon.slice(canon.findLastIndex((row) => row.role === "assistant") + 1);
  const written = new Set(since.flatMap((row) => (row.role === "user" && row.authorUserId !== null ? [row.authorUserId] : [])));
  return presentHumanUserIds.filter((userId) => !written.has(userId));
}

// ── Opening policy (HOW a new room opens — the start-chat union) ──
/** Opening policy for a chat's founding characters. `greet-all` = each founding AI greets (the group default);
 *  `generate` = the model writes a characters-aware opening; `none` = seed no greeting; `first-message` = the
 *  solo degenerate (the primary's greeting at seq 1). No `.catch`/`.default`: optional at every boundary,
 *  the server resolves absent → greet-all-vs-first-message by roster size. */
export const openingPolicySchema = z.enum(["greet-all", "generate", "none", "first-message"]);
export type OpeningPolicy = z.infer<typeof openingPolicySchema>;

// ── The guided-steer wire contract (the transport trust boundary for the composer wand) ──
// The one-turn typed steer every generating chat verb accepts. DERIVED, never re-spelled: `action` from
// `guidedActionKindSchema` (#preset) and `person` from `GUIDED_IMPERSONATE_PERSONS` (#preset). This schema IS
// the trust boundary: before it the six turn verbs
// rode `z.any()` and a garbage `action` dereferenced `undefined.prompt`, so any authed participant could 500
// the turn with a malformed body. The domain re-exports this exact `GuidedSteer` type
// (`domain/chat/contract/params.ts`), so there is one shape and no drift to guard.
/** The steer text cap — the house user-prose bound ({@link OVERRIDE_FIELD_MAX}); a steer is a short one-turn
 *  nudge, so this ceiling is only a wire-abuse floor, never a real-usage limit. */
export const GUIDED_STEER_INPUT_MAX = OVERRIDE_FIELD_MAX;
export const guidedSteerSchema = z.strictObject({
  action: guidedActionKindSchema,
  input: z.string().max(GUIDED_STEER_INPUT_MAX).optional(),
  /** The `{{person}}` word for impersonate's 1st/2nd/3rd-person templates; ignored by other actions. */
  person: z.enum(GUIDED_IMPERSONATE_PERSONS).optional(),
  /** A wand-fired one-shot GAME steer KIND (the Plot submenu + "Offer choices"). When
   *  present, the assembly resolves the kit-homed SYSTEM template (`GUIDED_GAME_STEERS`) through the macro
   *  engine (the rpg data macros read the game turn's gather feed) and delivers it as a depth-0 system
   *  injection — `input`/the action config are ignored. Enum-validated: the wire carries only the kind,
   *  never template text (a member cannot smuggle macros onto the trusted template side). */
  gameSteer: z.enum(GUIDED_GAME_STEER_KINDS).optional(),
  /** The Rewrite modal's picked toggle KINDS (owner ruling). Enum-validated
   *  for the same reason `gameSteer` is: the wire carries the kind, the SERVER holds the bytes. Each id names
   *  a `preset.rewriteToggle.*` prose slot the assembly resolves against the turn's preset overrides and
   *  joins — in CATALOG order, never wire order — ahead of `input` (the host's own free text) into the ONE
   *  steer that becomes `{{input}}`. Absent/empty ⇒ `input` alone, byte-identical to a plain steered rewrite.
   *  Riding a non-`rewrite` action is harmless and composes the same way; only the Rewrite modal sends it. */
  rewriteToggles: z.array(z.enum(REWRITE_TOGGLE_IDS)).optional(),
});
export type GuidedSteer = z.infer<typeof guidedSteerSchema>;

/** The parsed `chats.metadata` room-behavior blob (D16). No single schema spans it — the column composes
 *  independently fault-isolated sub-blobs, each optional (absent ⇒ the consumer applies its canonical
 *  default; the off-path is byte-identical). ONE HOME here in `contracts` so the `db` `$type` and the
 *  server parser (`domain/chat/contract/metadata.ts` — the runtime lenient-parse machinery) share the shape
 *  instead of re-spelling it. */
export interface ChatMetadata {
  group?: GroupConfig;
  roomOverrides?: RoomOverrides;
  /** A chat-level knob (in a multi-human room the loop spends the host's money, so the funder tunes it). */
  toolRecurseLimit?: number;
  /** The host's per-document databank retrieval-visibility override (D85 — the membership-widened chat scope's
   *  governance knob). Absent ⇒ nothing hidden. Written by the host-gated `chat.setChatDocumentVisibility`
   *  verb; READ by `databank/persistence/scope.ts` (the union filter). Schema is databank's (documentId vocab)
   *  — the databankVisibility precedent. */
  databankVisibility?: ChatDocumentVisibility;
  /** The host-set per-chat carried BACKGROUND source. Absent ⇒ no chat background (the card-carried
   *  twin, then the viewer's own appearance, wins). Written ONLY by the host-gated `chat.setChatBackground`
   *  verb; READ client-side (getChat carries it), applied at the app-root background layer in a TRUE-SOLO room.
   *  Schema is theme's (`ThemeBackground`) — the databankVisibility precedent. */
  background?: ThemeBackground;
  /** The OPAQUE rpg sync pointer — mode-free `{gameId}`, written ONCE by `createGame`
   *  through the `setRpgPointer` chat op, stored BLIND (chat never dereferences it). The truth is `rpg_games`;
   *  this is a SYNC SIGNAL so the client's takeover gate is a read off data it already holds. A corrupt blob
   *  heals to absent at the parser (`.catch(undefined)`). Schema is rpg's (`ChatRpgPointer`) — the
   *  databankVisibility/background foreign-schema precedent. */
  rpg?: ChatRpgPointer;
  /** Whether the room shares its host's display scripts with members. Absent or
   *  `true` ⇒ shared: the room's display tiers, resolved under the host, render for every member, and each
   *  viewer's own scripts still apply on top, so a viewer can always counter-style. A member then also receives
   *  those scripts, patterns and replacement text included, and sees them in the room's roster. `false` ⇒ the
   *  host switched it off: a member receives none of the host's scripts and sees only their own.
   *
   *  Absent is told from off by the key's presence: only `chat.setHostDisplayScripts` writes it, always as an
   *  explicit boolean. Resolve through {@link resolveHostDisplayScripts}. It governs render only; no wire
   *  payload, canon or composer text changes on either side. */
  hostDisplayScripts?: boolean;
  /** The per-room "offer choices" POSTURE: whether this chat's model is taught the standing
   *  `:::choices` fence (the reading surface renders the options as click-to-compose affordances).
   *
   *  TRI-STATE BY ABSENCE, and that is the whole point: `true`/`false` are the host's explicit per-room
   *  choice, and ABSENT means INHERIT the host's own per-user default (`UserSettings.chat.offerChoices`) —
   *  which is what makes a NEWLY-CREATED room born with the posture its host plays in, without any
   *  create-time copy of the value into the blob. Resolve through {@link resolveOfferChoices}, never with an
   *  ad-hoc `?? false`. Host-set (`chat.setOfferChoices`); room-public on the read (a member sees why the
   *  model keeps offering choices). Distinct from the GAME's own `features.cyoa` knob, which is rpg's and
   *  untouched — a chat with both on gets ONE teach (the double-teach guard, `substrate/teaching.ts`). */
  offerChoices?: boolean;
  /** The per-room "characters can react" POSTURE: whether this chat's turns attach the `react` tool,
   *  letting the model have a PRESENT character drop an emoji reaction on the newest message mid-turn.
   *
   *  The `offerChoices` shape exactly: tri-state by absence — `true`/`false` are the host's explicit
   *  per-room choice, ABSENT inherits the host's per-user default (`UserSettings.chat.charactersCanReact`).
   *  Resolve through {@link resolveCharactersCanReact}, never an ad-hoc `?? false`. Host-set
   *  (`chat.setCharactersCanReact`). DEFAULT OFF end to end (owner requirement): an autonomous AI reacting
   *  is opt-in — a room whose host never touched either tier never attaches the tool. Also gated by
   *  {@link ChatMetadata.reactionsEnabled}: a room with the reaction plane off attaches nothing. */
  charactersCanReact?: boolean;
  /** The per-room MASTER switch for the reaction plane (pills, picker, toggles, the react tool,
   *  the prompt-attribution loop). Same tri-state shape; per-user default
   *  `UserSettings.chat.reactionsEnabled`, which DEFAULTS ON — the shipped feature stays on; this knob
   *  makes it disableable, never silently off. Resolve through {@link resolveReactionsEnabled}. Host-set
   *  (`chat.setReactionsEnabled`). Resolved OFF is ENFORCED server-side: `listReactions` answers
   *  `{enabled:false, groups:[]}` and `toggleReaction`/the react tool refuse — hidden is not the
   *  mechanism, refused is. */
  reactionsEnabled?: boolean;
  /** The room's regex MASTER — the section's "Run regex in this chat" switch.
   *  Absent ⇒ ON, and that default is why it is not tri-state like its `offerChoices` neighbours:
   *  there is no per-user "do I run regex" default to inherit — the library IS the host's default, and this
   *  key exists only so the debugger can bisect ONE room without disturbing it. `false` drops the whole
   *  host-tier union for this chat (`substrate/regex-tier.ts`); the display leg is untouched by it, because
   *  the display leg is viewer-library-wide and attachment-blind (owner ruling). Host-set
   *  (`chat.setRegexAllow`); room-public on the read. */
  regexEnabled?: boolean;
  /** The room's per-TIER allows, a SPARSE override map keyed by {@link RegexTierKey} (`global` ·
   *  `preset` · `character:<id>` per seat · `chat`). Absent, or a key absent, ⇒ that tier runs, so an
   *  existing room is byte-identical. Written by the same host-gated `chat.setRegexAllow` verb; READ by the
   *  host-tier resolver, which drops a disallowed tier's rows BEFORE the dedup (see the schema's header —
   *  dropping after would let a switched-off tier swallow a script that another tier still runs). Schema is
   *  `regexTierAllowSchema` — the `databankVisibility` id-keyed sub-blob precedent. */
  regexTiers?: RegexTierAllow;
  /** Whether the world-info books attached to a MEMBER's persona join this room's shared prompt. Absent ⇒
   *  ON (member lore joins). `false` keeps every persona book not owned by the host out of the pool
   *  (`assembly/world-info/pool.ts`); the host's own persona books and every other scope are untouched.
   *  Host-set (`chat.setMemberPersonaLore`); room-public on the read. */
  memberPersonaLore?: boolean;
  /** Whether a member may ask for a picture or prompt preview of a character the room seats, spending the host's
   *  authority over that character's card and avatar. Absent ⇒ ON. `false` refuses such a request with
   *  `MEMBER_CHARACTER_PICTURES_OFF_OP_CODE`, as it does every member portrait. A member's scene, background or free
   *  picture still runs, but joins no host character's gallery (D298).
   *  Host-set (`chat.setMemberCharacterPictures`); room-public on the read. */
  memberCharacterPictures?: boolean;
  /** Whether this room's turns offer the model the `generate_image` tool, which spends the host's image connection.
   *  Absent ⇒ OFF. A member-started turn's picture still passes the member-pictures switch (D298).
   *  Host-set (`chat.setModelPictures`); room-public on the read. */
  modelPictures?: boolean;
}

/** THE PRECEDENCE, one home: **the room's explicit choice wins; an absent room value inherits the host's
 *  per-user default** (`UserSettings.chat.offerChoices`, itself defaulting to off). Two callers by design —
 *  the SERVER resolves it per turn into the turn's teaching knobs, and the CLIENT resolves it to seat the host's
 *  toggle — so the rule lives here in `contracts` rather than being spelled `?? default` on both sides of the
 *  wire, where the two spellings could drift into a toggle that lies about what the model is being told. */
export function resolveOfferChoices(roomValue: boolean | undefined, userDefault: boolean): boolean {
  return roomValue ?? userDefault;
}

/** Whether the room shares its host's display scripts with members ({@link ChatMetadata.hostDisplayScripts}): on
 *  unless the host switched it off. Absent is a room whose host never touched the switch, and it shares; only the
 *  host's explicit `false` withholds. One home because the member read and the room detail must agree. */
export function resolveHostDisplayScripts(roomValue: boolean | undefined): boolean {
  return roomValue !== false;
}

/** The "characters can react" precedence — the {@link resolveOfferChoices} rule for its knob: the
 *  room's explicit choice wins, absent inherits the host's per-user default (itself defaulting OFF —
 *  the react tool is opt-in at both tiers). Same two callers by design: the server resolves it into the
 *  turn's teaching knobs, the client resolves it to seat the host's toggle. */
export function resolveCharactersCanReact(roomValue: boolean | undefined, userDefault: boolean): boolean {
  return roomValue ?? userDefault;
}

/** The reaction-plane master precedence — same rule, OPPOSITE default direction: the per-user default
 *  ships ON (`UserSettings.chat.reactionsEnabled` defaults `true`; this knob makes the shipped feature
 *  disableable rather than quietly off). One home because THREE surfaces resolve the same pair —
 *  the toggle-verb gate, the `listReactions` verdict, and the host's switch — and a drifted spelling here
 *  is a room whose pills disagree with its writes. */
export function resolveReactionsEnabled(roomValue: boolean | undefined, userDefault: boolean): boolean {
  return roomValue ?? userDefault;
}
