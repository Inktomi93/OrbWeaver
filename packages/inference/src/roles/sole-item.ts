// The reply of a one-input summarize or structured batch, read as text or as an empty reply. The side-gen funnel
// (`runSideGen` in `side-gen.ts`) answers each input with one item and trims its text, so an empty reply is an
// answered item whose text is "", and it still spent what its usage reports. A filtered reply never reaches here: the
// funnel throws it as `refused`.

import type { SummarizeResult } from "@orb/contracts/providers";
import type { SoleReply } from "#src/contract/roles.ts";

/** The reply a one-input batch answered, or `empty` when its text is blank. */
export function soleReplyOf(result: SummarizeResult): SoleReply {
  const [item] = result.items;
  if (item === undefined) {
    return { kind: "empty", usage: null };
  }
  return item.text.length === 0 ? { kind: "empty", usage: item.usage } : { kind: "answered", item };
}

/** The text a one-input batch answered, "" for an empty reply. For a caller to which an empty reply is a blank one: a
 *  structured turn that retries a reply holding no JSON, or a caller that already skips blank text. A caller that must
 *  tell the two apart reads {@link soleReplyOf}. */
export function soleItemText(result: SummarizeResult): string {
  const reply = soleReplyOf(result);
  return reply.kind === "answered" ? reply.item.text : "";
}
