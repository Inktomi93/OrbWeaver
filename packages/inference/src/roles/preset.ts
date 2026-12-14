import type { ReasoningTagPair, UserIntent } from "@orb/contracts/preset";
import { materializeOutputReserve } from "@orb/contracts/preset";

/** Pins the effective output length to a concrete number: an explicit `maxOutputTokens` (preset/per-turn, clamped later
 *  against the model's `output.maxTokens` at `resolveChat`) passes through; unset resolves to {@link
 *  materializeOutputReserve}. Returned BY REFERENCE when already set (byte-identical intent). */
export function materializeMaxOutput(intent: UserIntent): UserIntent {
  return intent.maxOutputTokens !== undefined ? intent : { ...intent, maxOutputTokens: materializeOutputReserve(intent.maxOutputTokens) };
}

const XML_OPEN_TAG_RE = /^<(?<name>[A-Za-z][\w:-]*)>$/u;

/** A tag pair as the stream splitter carries it: trimmed (an imported pair wraps the tags in newlines), and
 *  only when it is an XML-shaped `<x>`/`</x>`. `undefined` for any other pair, which would split nothing. The same
 *  shape rule as the openai-compat splitter (`think-tags.ts`). */
export function splittableTagPair(pair: ReasoningTagPair | undefined): ReasoningTagPair | undefined {
  if (pair === undefined) {
    return;
  }
  const prefix = pair.prefix.trim();
  const suffix = pair.suffix.trim();
  const name = XML_OPEN_TAG_RE.exec(prefix)?.groups?.["name"];
  return name !== undefined && suffix === `</${name}>` ? { prefix, suffix } : undefined;
}
