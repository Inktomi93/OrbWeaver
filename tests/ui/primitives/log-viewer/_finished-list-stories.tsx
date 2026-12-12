import { CtIsolation } from "@orb/testkit/browser";
import { LogViewer } from "@orb/ui/log-viewer";
import type { ComponentProps, ReactElement } from "react";

/** A finished list at its `start` position (its head by default), in a box narrower than its longest entry, as the token scores are. */
export function FinishedListStory({
  count,
  nowrap,
  start = "head",
}: {
  readonly count: number;
  readonly nowrap: boolean;
  readonly start?: ComponentProps<typeof LogViewer>["start"];
}): ReactElement {
  const lines = Array.from({ length: count }, (_, index) => `entry ${String(index)} ${"word ".repeat(20)}`);
  return (
    <CtIsolation subject="LogViewer" isolates="A log's opening position and wrapping need no application services.">
      <div style={{ inlineSize: 240 }}>
        <LogViewer lines={lines} maxHeight="scrollSm" nowrap={nowrap} start={start} what="finished list" />
      </div>
    </CtIsolation>
  );
}
