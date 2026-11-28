// @subject packages/client/src/lib/bug-report-public.ts
// The public report's diagnostics state how many browser errors the ring had already dropped, so a short list never reads as a quiet page.

import type { SafeErrorRingRead } from "@orb/client/lib";
import { buildPublicBugReport } from "@orb/client/lib";
import { resolveEvidenceWindow } from "@orb/kit/evidence-window";
import { createFrozenClock } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";

const WINDOW_MINUTES = 5;
const DROPPED = 7;

function reportWithDropped(dropped: number): ReturnType<typeof buildPublicBugReport> {
  const clock = createFrozenClock();
  const record: SafeErrorRingRead["records"][number] = { source: "uncaught", at: clock.now(), errorType: "TypeError", frames: [], section: null, job: null };
  return buildPublicBugReport({
    whatHappened: "The page broke.",
    when: "just now",
    window: resolveEvidenceWindow(clock.now(), WINDOW_MINUTES),
    server: { version: null, diagnostics: null },
    browser: {
      userAgent: "Mozilla/5.0 (X11; Linux x86_64) Chrome/130.0 Safari/537.36",
      viewport: { width: 1280, height: 800 },
      devicePixelRatio: 1,
      maxTouchPoints: 0,
      pointerCoarse: false,
      prefersReducedMotion: false,
    },
    pathname: "/chat",
    browserErrors: { records: [record], dropped },
  });
}

/** The numbers on the diagnostics' browser-errors line, in reading order. */
function browserErrorNumbers(diagnostics: string): readonly string[] {
  const line = diagnostics.split("\n").find((candidate) => candidate.startsWith("- **Browser errors in the window:**"));
  return line?.match(/\d+/gu) ?? [];
}

test("the diagnostics name the dropped count beside the window's count, and a ring that dropped none adds no number", () => {
  const dropped = reportWithDropped(DROPPED);
  expect(dropped.bundle.browserErrors.dropped).toBe(DROPPED);
  expect(browserErrorNumbers(dropped.diagnostics)).toEqual(["1", String(DROPPED)]);
  expect(dropped.summary).toContain(dropped.diagnostics);

  // Control: the same report from a ring that dropped nothing carries the window's count alone.
  expect(browserErrorNumbers(reportWithDropped(0).diagnostics)).toEqual(["1"]);
});
