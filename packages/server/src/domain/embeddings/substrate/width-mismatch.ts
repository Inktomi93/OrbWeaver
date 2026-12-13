import type { VectorWidthMismatch } from "@orb/inference";
import { ProviderError } from "@orb/inference";
import { SpaceMismatchError } from "../contract/errors.ts";

/** The two widths a failed width probe names: a backend's fit refusal, or the probe's own length check. */
export function widthMismatchOf(error: unknown): VectorWidthMismatch | null {
  if (error instanceof SpaceMismatchError) {
    return { stated: error.expectedDim, measured: error.actualDim };
  }
  return error instanceof ProviderError && error.width !== undefined ? error.width : null;
}
