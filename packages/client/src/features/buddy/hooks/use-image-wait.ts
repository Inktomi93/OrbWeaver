// The Image generation role as the hatch's drawing steps read it: why a picture waits and what to do about it, by the id of
// the line that says why. One home for those words, so the control that holds on the role and the line it describes itself
// by cannot drift apart.

import { useId } from "react";
import { useImageModel } from "#components";
import { HATCH_IMAGE_BLOCKED, HATCH_IMAGE_BLOCKED_NEXT, HATCH_IMAGE_NO_ROLE, HATCH_IMAGE_NO_ROLE_NEXT } from "../lib/hatch-run-copy.ts";

/** Why the pictures wait, and what to do about it. */
interface ImageWaitReason {
  readonly reason: string;
  readonly next: string;
}

/** A wait by the id of the line that says why, so a held control can describe itself by that line. */
export type ImageWait = (ImageWaitReason & { readonly id: string }) | null;

function waitReason(state: ReturnType<typeof useImageModel>): ImageWaitReason | null {
  switch (state.kind) {
    case "unset":
      return { reason: HATCH_IMAGE_NO_ROLE, next: HATCH_IMAGE_NO_ROLE_NEXT };
    case "blocked":
      return { reason: HATCH_IMAGE_BLOCKED, next: HATCH_IMAGE_BLOCKED_NEXT };
    case "unknown":
    case "ready":
      return null;
  }
}

/** The Image generation role's wait with the id of its line; `null` while it can draw or the role is still being read. */
export function useImageWait(): ImageWait {
  const reason = waitReason(useImageModel());
  const id = useId();
  return reason === null ? null : { ...reason, id };
}
