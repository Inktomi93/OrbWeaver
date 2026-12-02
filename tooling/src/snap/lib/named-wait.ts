// The `--expect-named-wait` verdict: pure, so the loading-state rule is provable without a browser.
// The measurement half (which slots count as bars and as words) is ops/named-wait.ts.
import type { AssertionOutcome } from "../contract/types.ts";
import { scrubPrivateText } from "./private-values.ts";

/** What a matched region showed when the assertion asked: how many skeleton bars stand as its wait, and
 *  which in-page signal named that wait, if any. */
export interface NamedWaitProbe {
  readonly bars: number;
  /** `status` = a rendered live region inside the region says the wait in words; `heading` = the region
   *  names its settled subject (the familiar's own name). Null means the bars wait silently. */
  readonly namedBy: "status" | "heading" | null;
}

/** THE RULE: bars are allowed only where words name what they wait for. A settled region carries no bars;
 *  a pre-settle region may carry shape-matched bars ONLY beside a named wait (a live region's words) or
 *  the name itself. This is the pane's own reading of 4447 — a wall of grey bars told the person who just
 *  hatched nothing, and the companion read that fills them starts when the pane mounts, which is AFTER the
 *  hatch and after `data-app-ready`. */
export function namedWaitAssertionLine(selector: string, probe: NamedWaitProbe): AssertionOutcome {
  if (probe.bars === 0) {
    return { line: scrubPrivateText(`ASSERT named-wait ${selector}: PASS settled — no skeleton bar stands as the wait`), failed: false, refused: false };
  }
  if (probe.namedBy !== null) {
    return {
      line: scrubPrivateText(`ASSERT named-wait ${selector}: PASS ${String(probe.bars)} skeleton bar(s) wait under a named ${probe.namedBy}`),
      failed: false,
      refused: false,
    };
  }
  return {
    line: scrubPrivateText(
      `ASSERT named-wait ${selector}: FAIL ${String(probe.bars)} skeleton bar(s) stand as the wait while nothing in this region says what it waits for. ` +
        "The companion read starts when this pane mounts — after the hatch, after data-app-ready was set — so a named loading line is the acceptable pre-settle state; a skeleton with no name is a silent wait.",
    ),
    failed: true,
    refused: false,
  };
}
