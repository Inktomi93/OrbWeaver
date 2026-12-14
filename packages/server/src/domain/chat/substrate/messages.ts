import type { MessageAssetOrigin, MessageView, ModalitySplit, StandaloneVariableDeltas, VariantMetadata } from "@orb/contracts/chat";
import { standaloneVariableDeltaSchema } from "@orb/contracts/chat";
import type { TokenDetails } from "@orb/contracts/inference";
import { z } from "zod";
import { wordCutCountsOf } from "./index.ts";

/** The ONE origin `substrate/wire-history` rides back to the model as an assistant image part —
 *  named because three sites must agree on it exactly: the commit that STAMPS it (the turn's inline-reply
 *  asset rows), the loader that reads the origin set, and the predicate that admits it. A fourth spelling of
 *  the literal is how a fence silently widens to every assistant-row asset. */
export const INLINE_REPLY_ORIGIN: MessageAssetOrigin = "inline-reply";
/** The longest file name a sent attachment is named by in the transcript and to the model. */
export const ATTACHMENT_NAME_MAX_CHARS = 200;

/** The view's split of a stored {@link TokenDetails}. */
export function modalitySplitOf(details: TokenDetails | null): ModalitySplit | null {
  return details === null ? null : { input: details.input ?? [], output: details.output ?? [] };
}

/** The room's part of the native phrase ban's record on a variant: the cut counts, absent when it cut nothing. The one
 *  projection the read seam and the commit seam share, so no member view ever carries a phrase. */
export function variantWordCutsOf(metadata: VariantMetadata | null | undefined): Pick<MessageView, "wordCuts"> {
  const counts = wordCutCountsOf(metadata?.wordCuts);
  return counts === undefined ? {} : { wordCuts: counts };
}

// Annotated so the emitted declaration names the element schema, not the delta type the chat door keeps internal.
export const standaloneVariableDeltasSchema: z.ZodArray<typeof standaloneVariableDeltaSchema> = z.array(
  standaloneVariableDeltaSchema,
) satisfies z.ZodType<StandaloneVariableDeltas>;

/** The most slots one `reattributeMessages` call may re-voice. Each slot writes per-variant rollup deltas in one batch. */
export const REATTRIBUTE_MESSAGES_MAX = 100;
