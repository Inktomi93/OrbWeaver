// @orb/contracts/automation — the automation ACTIVATION: the per-event `TriggerFact` (the rule predicate's `event`
// and the plugin membrane's fact) and the CEL environment a predicate reads.
//
// WHY A LEAF: `teaching.ts` names the CEL roots (`keyof AutomationCelEnv`) and the barrel re-exports the teaching, so
// an import of `./index.ts` from here — or of that file from the teaching — closes a cycle (both `noImportCycles` and
// the dependency-cruiser `no-circular` rule refuse it, type imports included). Nothing here imports the barrel;
// `index.ts` imports and re-exports this module.

import type { AssetId, CharacterId, ChatId, MessageId, MessageVariantId, PersonaId, UserId, WorldBookId, WorldEntryId } from "@orb/kit/ids";
import { sandboxWireIdSchema } from "@orb/kit/ids";
import { MESSAGE_ROLES } from "@orb/kit/message-role";
import type { IanaTimeZone } from "@orb/kit/time";
import { z } from "zod";
import { CHAT_TRIGGER_TYPES, DOMAIN_TRIGGER_TYPES } from "./vocabulary.ts";

/** The per-event fact CEL binds as `event` AND the fact a plugin `events.on` handler receives across the
 *  QuickJS realm boundary. Fields are POPULATED PER TRIGGER TYPE; unpopulated
 *  fields are absent (CEL `has()` guards them; the guest reads them behind `in`/`?.`). All scalars/lists — no
 *  handles, no credentials, no branded ids (the resolver reads only the projections listed here — the D38
 *  re-read discipline applied to automation).
 *
 *  STRUCTURED-CLONE / JSON-Schema CLEAN by construction: every leaf is a plain string / number / null /
 *  string[] — no `.transform()`, no branded-id fields, no functions. A branded id would survive structured-
 *  clone as a bare string but LIE about its type across the realm boundary (the tool-schema-no-branded-
 *  transform lesson applies to guest-marshalled shapes too), so every id — chatId, message.id, characterId,
 *  assetId, worldInfo.entryIds — crosses as an UNBRANDED string. This zod schema IS the guest-marshalling
 *  contract (the membrane may `.parse` a fact before cloning it into the guest); the TS type is DERIVED from
 *  it, one home, the `automationActionSchema` / `pluginManifestSchema` posture — the interface can never drift
 *  from the runtime validator. */
const triggerFactPayloadSchema = z.strictObject({
  chatId: sandboxWireIdSchema<ChatId>().nullable(),
  // messageCommitted / messageEdited / variantSelected / messageHidden
  message: z
    .strictObject({
      id: sandboxWireIdSchema<MessageId>(),
      role: z.enum(MESSAGE_ROLES),
      authorUserId: sandboxWireIdSchema<UserId>().nullable(),
      characterId: sandboxWireIdSchema<CharacterId>().nullable(),
      seq: z.number(),
      content: z.string(),
    })
    .optional(),
  // turnStarted / turnCompleted / turnAborted
  turn: z
    .strictObject({
      intent: z.string(),
      api: z.string(),
      // The provider REGISTRY id the turn ran on.
      provider: z.string(),
      model: z.string(),
      speakerCharacterId: sandboxWireIdSchema<CharacterId>().nullable(),
      abortReason: z.string().optional(), // turnAborted only
      automationDepth: z.number(), // 0 = human-initiated (the cascade guard reads this)
    })
    .optional(),
  // worldInfoActivated
  worldInfo: z.strictObject({ entryIds: z.array(sandboxWireIdSchema<WorldEntryId>()).readonly() }).optional(),
  /** reactionsChanged. NESTED because it carries four fields (the `message`/`turn` reason).
   *
   *  `added` is the DIRECTION — a removal fires the same trigger as an addition, and a rule that means
   *  "somebody laughed at this" must be able to say `event.reaction.added`, or every un-react re-fires it.
   *  `emoji` crosses as the raw token (never an enum): the vocabulary is open by design (the custom `:name:`
   *  arm), so pinning it to today's tuple here would make the guest-marshalling contract lie the day it
   *  widens. Ids cross UNBRANDED like every other id on this shape. The REACTOR is deliberately absent: a
   *  seat id is roster data a predicate has no way to resolve, and the useful facts are what and where. */
  reaction: z
    .strictObject({
      messageId: sandboxWireIdSchema<MessageId>(),
      variantId: sandboxWireIdSchema<MessageVariantId>(),
      emoji: z.string(),
      added: z.boolean(),
    })
    .optional(),
  // personaSwitched (the CHAT-bus member — a seat changed face mid-room). Distinct from the domain-bus
  // `personaId` below, which reports that a persona's own CONTENT was edited; two events, two shapes.
  persona: z.strictObject({ from: sandboxWireIdSchema<PersonaId>().nullable(), to: sandboxWireIdSchema<PersonaId>().nullable() }).optional(),
  // domain-bus members
  /** character.updated. NESTED because it carries TWO fields, which is the same reason `message`/`turn`/
   *  `worldInfo` nest and `assetId` does not.
   *
   *  `contentChanged` is the source event's own discriminator (`@orb/contracts/events`'s
   *  `CharacterUpdatedEvent`). Without it the domain-bus character trigger fires
   *  identically on a real card edit and on a star/archive toggle, so a rule that reacts to library
   *  content — the living-library preset is the catalogue's own case — degenerates into an edit-burst
   *  chore, firing on flags nobody thinks of as an edit. Carrying it is what lets a predicate say
   *  `event.character.contentChanged` and mean it. The field is REQUIRED inside the object (the source
   *  event always carries it), so a predicate needs only the `has(event.character)` guard law 1 already
   *  demands. */
  character: z.strictObject({ id: sandboxWireIdSchema<CharacterId>(), contentChanged: z.boolean() }).optional(),
  assetId: sandboxWireIdSchema<AssetId>().optional(), // asset.created
  personaId: sandboxWireIdSchema<PersonaId>().optional(), // persona.updated — the persona whose CONTENT changed
  worldBookId: sandboxWireIdSchema<WorldBookId>().optional(), // world-info.updated — the OWNING book of the changed row
});
export const triggerFactSchema = z.discriminatedUnion("bus", [
  triggerFactPayloadSchema.extend({ bus: z.literal("chat"), type: z.enum(CHAT_TRIGGER_TYPES) }),
  triggerFactPayloadSchema.extend({ bus: z.literal("domain"), type: z.enum(DOMAIN_TRIGGER_TYPES) }),
]);
export type TriggerFact = z.infer<typeof triggerFactSchema>;

/** The CEL activation for a rule predicate (and for `{{expr::…}}`). All values are JSON-safe
 *  scalars/lists/maps; no functions beyond CEL's builtins; no handles. */
export interface AutomationCelEnv {
  /** The resolved TriggerFact — predicate-only; absent under `{{expr::…}}` (no event there). */
  readonly event?: TriggerFact;
  /** The chat's CURRENT runtime variables — the materialized delta-fold cache. Read-only to the PREDICATE/CEL
   *  side, but the dispatch's `set_variable` arm WRITES THROUGH onto this shared map after a chat-scope mutation
   *  (arms mutate the shared env, order IS semantics): the env is built + cached once per chat
   *  per batch, so a DB-only write would be invisible to later arms + later same-chat rules in the batch. */
  readonly vars: Record<string, string>;
  /** ChoiceBlock config-plane picks, MERGED view (picks ∪ preset defaults). */
  readonly choice: Record<string, string>;
  /** The RULE AUTHOR's per-user global variables — never the triggering member's namespace. */
  readonly global: Record<string, string>;
  /** Narrow chat projections. Deliberately tiny; a predicate needing more is a Tier-2 job. */
  readonly chat: { readonly id: ChatId | ""; readonly messageCount: number };
  /** The injected clock, sampled ONCE per dispatch batch (determinism + no intra-batch skew). `hour` and
   *  `dayOfWeek` (0 = Sunday) are the instant's reading on the rule's own clock, {@link AutomationCelEnv.timeZone}. */
  readonly now: { readonly epochMs: number; readonly hour: number; readonly dayOfWeek: number };
  /** The zone the rule's clock reads in: `now.hour`/`now.dayOfWeek` and the `{{time}}`/`{{date}}` macros.
   *  Never bound into CEL. Per RULE, not per chat: the planes above are shared across a batch, the clock is not. */
  readonly timeZone: IanaTimeZone;
}

/** One rule's clock: the batch instant read in the rule's own zone. */
export type AutomationCelClock = Pick<AutomationCelEnv, "now" | "timeZone">;
/** The rule-independent planes a dispatch builds once per (scope × author) and shares across a batch. */
export type AutomationCelPlanes = Omit<AutomationCelEnv, keyof AutomationCelClock>;
