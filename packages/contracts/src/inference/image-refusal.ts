import type { DomainOperationDetail } from "@orb/kit/errors";

// An image request the image planner refused, as the wire states it beside the `invalid` failure kind: the rule behind
// each refusal. A client words each cause itself from the detail and reads no sentence. The planner's sentences still
// ride the failure's own message (an `invalid` error carries its message across), so a log line and a raw response
// show them. The detail is flat scalars (`DomainOperationDetail`), so the causes ride as one joined string, and this
// module writes and reads it.

/** The image planner's refusal rules: the route has no image wire, the model makes no image, the route cannot carry a
 *  feature the request states, or the model's row lists no such aspect ratio. */
export const IMAGE_REFUSAL_CAUSES = ["no-image-wire", "no-image-output", "feature-refused", "ratio-unlisted"] as const;
export type ImageRefusalCause = (typeof IMAGE_REFUSAL_CAUSES)[number];

/** The `data.detail` key an image refusal states its causes under. */
export const IMAGE_REFUSAL_DETAIL_KEY = "imageRefusals";

export const CAUSES_SEPARATOR = ",";

/** The causes as `data.detail`, each once. */
export function imageRefusalDetail(causes: readonly ImageRefusalCause[]): DomainOperationDetail {
  return { [IMAGE_REFUSAL_DETAIL_KEY]: [...new Set(causes)].join(CAUSES_SEPARATOR) };
}
