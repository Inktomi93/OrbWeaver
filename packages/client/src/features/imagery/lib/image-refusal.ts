import type { ImageRefusalCause } from "@orb/contracts/inference";
import { CAUSES_SEPARATOR, IMAGE_REFUSAL_CAUSES, IMAGE_REFUSAL_DETAIL_KEY } from "@orb/contracts/inference";

/** The causes a failure's `data.detail` states, read through `detailString` (the key's string value, or `null`), in
 *  vocabulary order. A value outside the vocabulary reads as absent, so a client never words a cause it does not know. */
export function imageRefusalCausesOf(detailString: (key: string) => string | null): readonly ImageRefusalCause[] {
  const stated = detailString(IMAGE_REFUSAL_DETAIL_KEY)?.split(CAUSES_SEPARATOR) ?? [];
  return IMAGE_REFUSAL_CAUSES.filter((cause) => stated.includes(cause));
}
