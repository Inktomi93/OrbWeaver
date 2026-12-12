// The reply of a one-input summarize or structured batch. A batch's items are index-aligned with its inputs, so a
// one-input call answers at most one item; a provider can still answer none (an empty or filtered reply), which is a
// real outcome a caller decides about, never a fault.

import type { SummarizeResult } from "@orb/contracts/providers";
import type { SoleReply } from "#src/contract/roles.ts";

/** The reply a one-input batch answered, or `empty` for a provider that answered no item. */
export function soleReplyOf(result: SummarizeResult): SoleReply {
  const [item] = result.items;
  return item === undefined ? { kind: "empty" } : { kind: "answered", item };
}

/** The text a one-input batch answered, where the caller reads an empty reply as a blank one: a structured turn that
 *  retries a reply holding no JSON, or a caller that already skips blank text. A caller that must tell the two apart
 *  reads {@link soleReplyOf}. */
export function soleItemText(result: SummarizeResult): string {
  const reply = soleReplyOf(result);
  return reply.kind === "answered" ? reply.item.text : "";
}
