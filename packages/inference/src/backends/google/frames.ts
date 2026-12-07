// The Google GenerateContent stream's PART vocabulary, read off the raw chunks beside the SDK's transform. The SDK's
// `content.parts` cascade (`@ai-sdk/google@4.0.133` dist, `doStream`'s part loop) has no final `else`: a part
// carrying a key it does not model is skipped with no error and no stream part, so a vendor that starts
// streaming a new content kind would lose it in silence. A part that carries none of the modelled keys is therefore
// WITNESSED (decision 18): the turn goes on with an `unmodelled_wire_field` warning naming the keys, and is refused only
// when it ends with no content (`backends/wire/unmodelled-witness.ts`).
//
// The kinds are pinned to the installed SDK's cascade. Each one maps to a stream part the shared V4 fold reads:
//   text (with `thought`) → text or reasoning; inlineData → file / reasoning-file; functionCall → tool-input
//   triple + tool-call; executableCode / codeExecutionResult / toolCall / toolResponse → provider-executed calls.
// A new kind is a row here before the wire may carry it as modelled.

import { z } from "zod";
import type { WitnessBook } from "../wire/unmodelled-witness.ts";

const GOOGLE_PART_KINDS = ["text", "inlineData", "executableCode", "codeExecutionResult", "toolCall", "toolResponse", "functionCall"] as const;
type GooglePartKind = (typeof GOOGLE_PART_KINDS)[number];

/** What a part with no keys at all is named in the warning. */
const EMPTY_PART = "an empty object";

const partSchema = z.record(z.string(), z.unknown());
const frameSchema = z.looseObject({
  candidates: z.array(z.looseObject({ content: z.looseObject({ parts: z.array(partSchema).nullish() }).nullish() })).nullish(),
});

/** The kind a part carries, or `undefined` when it carries none of the modelled keys. */
function modelledPartKindOf(part: Record<string, unknown>): GooglePartKind | undefined {
  return GOOGLE_PART_KINDS.find((kind) => part[kind] !== undefined);
}

/** Record every candidate part of a raw GenerateContent chunk that the SDK's transform would skip. A chunk with no
 *  candidates (a prompt block carries `promptFeedback` only) has nothing to read and records nothing. */
export function witnessUnmodelledGoogleParts(raw: unknown, book: WitnessBook): void {
  const frame = frameSchema.safeParse(raw);
  if (!frame.success) {
    return;
  }
  for (const candidate of frame.data.candidates ?? []) {
    for (const part of candidate.content?.parts ?? []) {
      if (modelledPartKindOf(part) === undefined) {
        book.add("content part", Object.keys(part).sort().join(", ") || EMPTY_PART);
      }
    }
  }
}
