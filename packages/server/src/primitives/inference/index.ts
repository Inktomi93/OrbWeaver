import type {
  AdminProviderView,
  Capability,
  CapabilityExplanation,
  ConnectionDraftCheck,
  GenerationRead,
  GenerationUsage,
  ProviderDef,
  ProviderDefInput,
  ProviderDefinitionKey,
  ServerFactFix,
  UncomposableTurn,
} from "@orb/contracts/inference";
import {
  ADMIN_PROVIDER_LABEL_MAX_CHARS,
  adminProviderViewObjectSchema,
  CONFLICTS_SEPARATOR,
  canEmbedImages,
  capabilityFactsSchema,
  capabilitySchema,
  connectionDraftSchema,
  generationUsageShape,
  isGuessed,
  KEY_NEEDS,
  leafAt,
  modelIdSchema,
  providerDefSchema,
  routeKeySchema,
  SERVER_FACT_DETAIL_KEYS,
  storedWithCost,
  UNCOMPOSABLE_DETAIL_KEYS,
  UNMEASURED_CAUSES,
  WINDOW_KEYS,
} from "@orb/contracts/inference";
import type { DomainOperationDetail } from "@orb/kit/errors";
import { brandedId, ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { stableStringify } from "@orb/kit/stable-stringify";
import { TOKEN_COUNT_MECHANISMS } from "@orb/kit/tokens";
import { z } from "zod";

/** A row as an admin create sends it: either authored spelling, with its label bounded. The editor drafts a routed
 *  document, one entry per route, so one server, one credential and several wires is reachable through the one door. The
 *  bound is a `too_big` string issue, the code the pane's refusal reads. */
export const adminProviderCreateSchema: z.ZodType<ProviderDef, ProviderDefInput> = providerDefSchema.superRefine((row, ctx) => {
  if (row.label.length > ADMIN_PROVIDER_LABEL_MAX_CHARS) {
    ctx.addIssue({
      code: "too_big",
      origin: "string",
      maximum: ADMIN_PROVIDER_LABEL_MAX_CHARS,
      inclusive: true,
      path: ["label"],
      message: `an admin provider label carries at most ${ADMIN_PROVIDER_LABEL_MAX_CHARS} characters`,
    });
  }
});

export const adminProviderViewSchema: z.ZodType<AdminProviderView> = adminProviderViewObjectSchema;

export const capabilityExplanationSchema: z.ZodType<CapabilityExplanation> = z.strictObject({
  model: modelIdSchema,
  capability: capabilitySchema,
  countMechanism: z.enum(TOKEN_COUNT_MECHANISMS),
  unmeasured: z.array(z.enum(UNMEASURED_CAUSES)),
  route: routeKeySchema,
  facts: capabilityFactsSchema,
});

/** Is the window itself a guess? Unlike {@link contextLimitSource}, a route that sends the window still answers yes:
 *  it runs whatever it sends, but nobody stated that number. The buddy refusal and the preview's unknown-window flag
 *  read this, because both ask whether anyone stated the window. A preset's window is a stated attempt. */
export function isWindowGuessed(read: GenerationRead): boolean {
  return isGuessed(leafAt(read.leaves, WINDOW_KEYS));
}

/** May this resolved capability produce IMAGE vectors at all? `null` (the task has no connection bound), a
 *  non-embedding kind, or an embedder that does not take an `image` input all answer `false`, which is not an error: it
 *  is the signal to fall back to the captioned text in the `embed` space. `embed` and `imageEmbed` are one model or
 *  `imageEmbed` falls to the caption, so the indexer's write arm and search's read arm cannot disagree about which space
 *  an owner's pictures live in. */
export function servesImageVectors(capability: Capability | null): boolean {
  return capability !== null && capability.kind === "embedding" && canEmbedImages(capability.embedding);
}

/** The wire form of {@link ConnectionDraftCheck}: what a host-rendered card reads. */
export const connectionDraftCheckSchema = z.discriminatedUnion("admitted", [
  z.strictObject({
    admitted: z.literal(true),
    draft: connectionDraftSchema,
    providerLabel: z.string(),
    endpoint: z.string().nullable(),
    keyNeed: z.enum(KEY_NEEDS),
  }),
  z.strictObject({ admitted: z.literal(false), issues: z.array(z.string()).readonly() }),
]) satisfies z.ZodType<ConnectionDraftCheck>;

export const connectionRefSchema = z.strictObject({ connectionId: typeIdSchema(ID_PREFIX.userConnection) });

const providerDefinitionKeySchema = brandedId("ProviderDefinitionKey");

/** The one spelling of a definition's identity, which the owner's provider claim hashes and a plugin upgrade compares.
 *  Object keys are sorted at every depth, because a record leaf (`samplerKeys`, a price's `inputByModality`) keeps the
 *  order its author wrote, and a reordered release is the same provider; route and list order stay part of the
 *  definition. */
export function providerDefinitionKey(def: ProviderDef): ProviderDefinitionKey {
  return providerDefinitionKeySchema.parse(stableStringify(def));
}

/** The fact as `data.detail`. */
export function serverFactDetail(fix: ServerFactFix): DomainOperationDetail {
  switch (fix.kind) {
    case "sampler":
      return { [SERVER_FACT_DETAIL_KEYS.kind]: fix.kind, [SERVER_FACT_DETAIL_KEYS.knob]: fix.knob };
    case "parallel-control":
      return { [SERVER_FACT_DETAIL_KEYS.kind]: fix.kind };
    case "roles":
      return { [SERVER_FACT_DETAIL_KEYS.kind]: fix.kind, [SERVER_FACT_DETAIL_KEYS.floor]: fix.floor };
    case "tools-off":
      return { [SERVER_FACT_DETAIL_KEYS.kind]: fix.kind };
    default:
      return fix satisfies never;
  }
}

/** The most words one editor read may ask about; the editor sends one bias list at a time. */
export const TOKENIZE_WORDS_MAX = 64;

/** The longest word or phrase one lookup takes; a bias phrase is a few tokens, never a passage. */
export const TOKENIZE_WORD_CHARS_MAX = 64;

/** The turn as `data.detail`. The connection's id never rides: a member's copy of the error would carry the host's row. */
export function uncomposableDetail(turn: UncomposableTurn): DomainOperationDetail {
  return {
    ...(turn.pinned === null ? {} : { [UNCOMPOSABLE_DETAIL_KEYS.pinned]: turn.pinned }),
    ...(turn.auto === null ? {} : { [UNCOMPOSABLE_DETAIL_KEYS.auto]: turn.auto }),
    ...(turn.conflicts.length === 0 ? {} : { [UNCOMPOSABLE_DETAIL_KEYS.conflicts]: turn.conflicts.join(CONFLICTS_SEPARATOR) }),
  };
}

/** Database rows include private identity columns; project the normalized fields without widening wire output. */
export const storedGenerationUsageSchema = storedWithCost(generationUsageShape) satisfies z.ZodType<GenerationUsage>;
