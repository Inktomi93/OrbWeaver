import type { BuddyBranchId } from "@orb/kit/ids";
import { CtClientProviders } from "@orb/testkit/browser";
import { Container } from "@orb/ui/layout";
import type { ReactElement } from "react";
import { DenHistory } from "#client/features/buddy/components/den-history.tsx";

/** The familiar's Changes view for one session at a fixed width, as the Den's content pane mounts it. */
export function DenHistoryStory({ sessionId, width }: { readonly sessionId: BuddyBranchId; readonly width: number }): ReactElement {
  return (
    <CtClientProviders>
      <Container data-slot="den-history-subject" style={{ inlineSize: width }}>
        <DenHistory sessionId={sessionId} />
      </Container>
    </CtClientProviders>
  );
}
