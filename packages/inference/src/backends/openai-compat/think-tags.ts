// The inline-`<think>` split at stream time. A server that emits its reasoning inline in the reply text (no `reasoning`
// or `reasoning_content` delta field, just prose with a `<think>…</think>` block in it) would otherwise reach the bus
// as prose until the turn ends, so the reasoning channel stays empty for the whole generation and the reply pane
// renders the raw tags. The post-hoc split in `packages/server/src/domain/chat/engine/pipeline.ts`
// (`applyReceiveTransforms`, gated on `reasoningParse.autoParse` and an empty native reasoning channel) stays as the
// fallback for every case this middleware does not take.
//
// `ai`'s `extractReasoningMiddleware` splits at stream time into real `reasoning-start` and `reasoning-delta` parts,
// and it handles a tag arriving split across two SSE chunks. It is a pure `LanguageModelMiddleware` over the V4 parts,
// applied through `wrapLanguageModel`; it pulls in no `streamText`, agent loop, UI stream or tool executor.
//
// When it applies:
//   • `features.reasoningKeys` must be absent. A row that names its reasoning delta field has a native channel; running
//     the tag split over it would look for tags in text that never contains any, and on a model that emits both would
//     double-count the trace.
//   • The preset's tag pair must be splittable: a matched XML `<X>`/`</X>` (the middleware builds the pair from the bare
//     name), or any other pair taken verbatim as `{ opening, closing }`, such as a user's `[thinking]`/`[/thinking]` or
//     a mismatched `<think>`/`</reasoning>`. A pair with an empty side, or two identical delimiters, yields no
//     middleware and falls to the post-hoc split.
// The preset stays the user control either way (`reasoningParse.autoParse` gates both halves).

import type { ReasoningTagPair } from "@orb/contracts/preset";
import type { LanguageModelMiddleware } from "ai";
import { extractReasoningMiddleware } from "ai";

const XML_OPEN_RE = /^<(?<name>[A-Za-z][\w:-]*)>$/u;

type TagName = Parameters<typeof extractReasoningMiddleware>[0]["tagName"];

// The middleware's `tagName`: the bare name for a matched `<X>`/`</X>`, the literal delimiters for any other
// non-empty, unequal pair, `undefined` for a malformed one (the post-hoc split keeps that case).
function tagNameOf(tags: ReasoningTagPair | undefined): TagName | undefined {
  if (tags === undefined) {
    return;
  }
  const name = XML_OPEN_RE.exec(tags.prefix)?.groups?.["name"];
  if (name !== undefined && tags.suffix === `</${name}>`) {
    return name;
  }
  return tags.prefix.length > 0 && tags.suffix.length > 0 && tags.prefix !== tags.suffix ? { opening: tags.prefix, closing: tags.suffix } : undefined;
}

/** The middleware list for one call — EMPTY unless the row has no native reasoning field AND the preset's
 *  tags are splittable. Empty ⇒ the caller must not wrap at all (a `wrapLanguageModel` with no middleware is
 *  a pointless extra layer over every turn on every other row). */
export function thinkTagMiddleware(args: {
  readonly reasoningKeys: readonly string[] | undefined;
  readonly tags: ReasoningTagPair | undefined;
}): LanguageModelMiddleware[] {
  if (args.reasoningKeys !== undefined) {
    return [];
  }
  const tagName = tagNameOf(args.tags);
  return tagName === undefined ? [] : [extractReasoningMiddleware({ tagName })];
}
