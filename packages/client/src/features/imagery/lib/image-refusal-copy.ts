// The user's words for why the image planner refused a picture request. A total record over the contracts tuple, so a
// new refusal cause fails `tsc` until it has words.

import type { ImageRefusalCause } from "@orb/contracts/inference";

/** Each refusal cause, as a sentence the generate toast shows. */
export const IMAGE_REFUSAL_COPY: Readonly<Record<ImageRefusalCause, string>> = {
  "no-image-wire": "This connection's protocol can't make pictures.",
  "no-image-output": "This model doesn't make pictures.",
  "feature-refused": "This connection can't carry one of the picture settings.",
  "ratio-unlisted": "This model doesn't take that aspect ratio.",
};

/** The generate toast for a refused request: each cause's sentence, in vocabulary order. */
export function imageRefusalToast(causes: readonly ImageRefusalCause[]): string {
  return causes.map((cause) => IMAGE_REFUSAL_COPY[cause]).join(" ");
}
