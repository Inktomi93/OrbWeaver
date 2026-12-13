// The log of contained frame faults and degrades (D375): a warning naming the class and the surface, never the
// document's bytes. A warning, not a thrown error, because a contained fault is no page error.
import type { FrameDegrade, FrameFault, FrameKind } from "@orb/ui/frame-fault";
import { CONSOLE_STYLES } from "./console-styles.ts";

/** Log a contained fault once, from the site that decided it. */
export function logFrameFault(kind: FrameKind, fault: FrameFault): void {
  console.warn(`%c[frame]%c ${kind} fault: ${fault}`, CONSOLE_STYLES.warning, CONSOLE_STYLES.muted);
}

// A degrade repeats on every build of every frame that reads the same stylesheet, so each class is logged once a page.
const loggedDegrades = new Set<FrameDegrade>();

/** Log the degrades one frame document survived, each class once a page. */
export function logFrameDegrades(degrades: Iterable<FrameDegrade>): void {
  for (const degrade of degrades) {
    if (!loggedDegrades.has(degrade)) {
      loggedDegrades.add(degrade);
      console.warn(`%c[frame]%c degrade: ${degrade}`, CONSOLE_STYLES.warning, CONSOLE_STYLES.muted);
    }
  }
}
