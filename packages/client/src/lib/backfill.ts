import type { ImportWindow } from "@orb/contracts/chat";

/** The span covering both windows. Two imports' spans merge into one offer; any other chat the same owner imported
 *  in between is in scope too, which is the owner's own library. */
export function mergeImportWindows(a: ImportWindow, b: ImportWindow): ImportWindow {
  return { from: Math.min(a.from, b.from), to: Math.max(a.to, b.to) };
}
