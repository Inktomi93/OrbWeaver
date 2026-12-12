import { CtIsolation } from "@orb/testkit/browser";
import { useSmoothText } from "@orb/ui/stream";
import type { ReactElement } from "react";

export interface SmoothTextStoryProps {
  readonly target: string;
  readonly cps: number;
}

/** The pacer's output as the paragraph's text, so a case reads exactly what a reader would see. */
export function SmoothTextStory({ target, cps }: SmoothTextStoryProps): ReactElement {
  const paced = useSmoothText(target, { enabled: true, cps });
  return (
    <CtIsolation subject="Smooth-text pacing" isolates="The pacer hook alone, over a target the case grows">
      <p>{paced}</p>
    </CtIsolation>
  );
}
