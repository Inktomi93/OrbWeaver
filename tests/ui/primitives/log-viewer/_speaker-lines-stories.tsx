import { CtIsolation } from "@orb/testkit/browser";
import type { LogLine } from "@orb/ui/log-viewer";
import { LogViewer } from "@orb/ui/log-viewer";
import type { ReactElement } from "react";

/** One log at a fixed width: the console width the Den gives it, or a phone column. */
export function SpeakerLinesStory({ lines, width, what }: { readonly lines: readonly LogLine[]; readonly width: number; readonly what: string }): ReactElement {
  return (
    <CtIsolation subject="LogViewer" isolates="A log's line layout needs no application services.">
      <div style={{ inlineSize: width }}>
        <LogViewer lines={lines} what={what} />
      </div>
    </CtIsolation>
  );
}
