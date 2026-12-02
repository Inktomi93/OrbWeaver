// The `--expect-named-wait` measurement: what a matched region shows while it waits. The verdict is pure
// (lib/named-wait.ts); this file owns only the page closure that reads the region.
//
// WHY A FUNCTION AND NOT A SCRIPT STRING. The tooling program is DOM-less on purpose
// (`floor/browser/browser.ts`), and the function form keeps the element the assertion actually matched.
// The DOM slice the body touches is declared locally, exactly as ops/overflow.ts answers the same limit.
import type { Locator } from "@playwright/test";
import { refuseDirectInvocation } from "../../floor/cli/entrypoint.ts";
import type { NamedWaitProbe } from "../lib/named-wait.ts";

refuseDirectInvocation(import.meta.url, "pnpm snap <route> --expect-named-wait <selector>");

/** One home each: the skeleton's slot is `@orb/ui/skeleton`'s, the live region's roles are the app's
 *  loading announcements, and a heading is how a settled subject names itself (the familiar's name is a
 *  level-2 heading in its pane). */
export const NAMED_WAIT_SELECTORS = {
  skeleton: '[data-slot="skeleton"]',
  live: '[role="status"], [role="alert"], [aria-live]',
  heading: "h1, h2, h3, h4, h5, h6",
} as const;

interface WaitElement {
  readonly textContent: string | null;
  readonly getClientRects: () => readonly unknown[];
  readonly querySelectorAll: (selector: string) => readonly WaitElement[];
}

/** The in-page half. Self-contained by contract: Playwright serializes it into the page, so it closes over
 *  nothing at module scope — every constant arrives as an argument. Rendered-only: a `display:none` twin
 *  contributes neither bars nor words, the same population rule `--expect-visible` uses. */
function readNamedWait(element: unknown, selectors: typeof NAMED_WAIT_SELECTORS): NamedWaitProbe {
  const root = element as WaitElement;
  const rendered = (node: WaitElement): boolean => node.getClientRects().length > 0;
  const saysWords = (node: WaitElement): boolean => rendered(node) && (node.textContent ?? "").trim() !== "";
  // A live NodeList is iterable in every browser this fleet drives (the local type says array); it has no
  // `.some`, which is the one place this closure cannot use the array form.
  const anySaysWords = (selector: string): boolean => {
    for (const node of root.querySelectorAll(selector)) {
      if (saysWords(node)) {
        return true;
      }
    }
    return false;
  };
  // Bars are counted RENDERED, like the words: a hidden twin is not a bar a person sees, so counting it
  // would red a pane whose visible wait is settled.
  let bars = 0;
  for (const node of root.querySelectorAll(selectors.skeleton)) {
    if (rendered(node)) {
      bars += 1;
    }
  }
  if (bars === 0) {
    return { bars, namedBy: null };
  }
  if (anySaysWords(selectors.live)) {
    return { bars, namedBy: "status" };
  }
  return { bars, namedBy: anySaysWords(selectors.heading) ? "heading" : null };
}

/** Measure one matched region: how many skeleton bars stand as its wait, and what names that wait. */
export async function probeNamedWait(region: Locator): Promise<NamedWaitProbe> {
  return await region.evaluate(readNamedWait, NAMED_WAIT_SELECTORS);
}
