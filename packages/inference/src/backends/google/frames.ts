// The Google GenerateContent stream's PART vocabulary, checked before the SDK's transform walks it. The SDK's
// `content.parts` cascade (`@ai-sdk/google@4.0.102` dist, `doStream`'s part loop) has no final `else`: a part
// carrying a key it does not model is skipped with no error and no stream part, so a vendor that starts
// streaming a new content kind would lose it in silence. This table is the allowlist — a part that carries none
// of the modelled keys is a NAMED refusal, never a skip.
//
// The kinds are pinned to the installed SDK's cascade. Each one maps to a stream part the shared V4 fold reads:
//   text (with `thought`) → text or reasoning; inlineData → file / reasoning-file; functionCall → tool-input
//   triple + tool-call; executableCode / codeExecutionResult / toolCall / toolResponse → provider-executed calls.
// A new kind is a row here before the wire may carry it; an unlisted key set fails the turn naming the keys.

import { z } from "zod";
import { ProviderError } from "#contract";

export const GOOGLE_PART_KINDS = ["text", "inlineData", "executableCode", "codeExecutionResult", "toolCall", "toolResponse", "functionCall"] as const;
type GooglePartKind = (typeof GOOGLE_PART_KINDS)[number];

/** What the SDK's transform turns each modelled kind into. Total over the tuple, so a kind added without its
 *  handling fails `tsc`; the refusal quotes this table, so a reader of the error sees what WAS modelled. */
const GOOGLE_PART_HANDLING = {
  text: "text or reasoning",
  inlineData: "an inline file",
  executableCode: "a provider-executed call",
  codeExecutionResult: "a provider-executed result",
  toolCall: "a provider-executed call",
  toolResponse: "a provider-executed result",
  functionCall: "a tool-input triple",
} as const satisfies Record<GooglePartKind, string>;

const partSchema = z.record(z.string(), z.unknown());
const frameSchema = z.looseObject({
  candidates: z.array(z.looseObject({ content: z.looseObject({ parts: z.array(partSchema).nullish() }).nullish() })).nullish(),
});

/** The kind a part carries, or `undefined` when it carries none of the modelled keys. */
function modelledPartKindOf(part: Record<string, unknown>): GooglePartKind | undefined {
  return GOOGLE_PART_KINDS.find((kind) => part[kind] !== undefined);
}

/** Refuse a raw GenerateContent chunk whose candidate part the SDK's transform would skip. A chunk with no
 *  candidates (a prompt block carries `promptFeedback` only) has nothing to check and passes. */
export function assertModelledGoogleFrame(raw: unknown, label: string): void {
  const frame = frameSchema.safeParse(raw);
  if (!frame.success) {
    return;
  }
  for (const candidate of frame.data.candidates ?? []) {
    for (const part of candidate.content?.parts ?? []) {
      if (modelledPartKindOf(part) !== undefined) {
        continue;
      }
      const carried = Object.keys(part).sort().join(", ");
      const modelled = GOOGLE_PART_KINDS.map((kind) => `${kind} (${GOOGLE_PART_HANDLING[kind]})`).join(", ");
      throw new ProviderError({
        kind: "invalid",
        retryable: false,
        message: `${label}: the Google stream sent a content part carrying none of the modelled keys (${modelled}): ${carried === "" ? "an empty object" : carried}`,
      });
    }
  }
}
