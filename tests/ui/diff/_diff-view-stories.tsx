import { CtIsolation } from "@orb/testkit/browser";
import { DiffView } from "@orb/ui/diff";
import { Container } from "@orb/ui/layout";
import type { ReactElement } from "react";

/** A line diff of `before` and `after` in a pane `width` wide. */
export function DiffViewStory({ width, before, after }: { readonly width: number; readonly before: string; readonly after: string }): ReactElement {
  return (
    <CtIsolation subject="DiffView" isolates="A line diff renders its segments from the two texts alone; it needs no application services.">
      <Container data-slot="diff-pane" style={{ inlineSize: width }}>
        <DiffView before={before} after={after} mode="lines" />
      </Container>
    </CtIsolation>
  );
}
