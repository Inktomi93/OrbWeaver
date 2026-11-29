// The Den's inbox: every buddy change that waits for the user, each with its evidence read from the bundle and the diff,
// never from the buddy's words. Review opens the Workshop on that session, where the approval screen answers it. The
// settings and automation proposals join this list when the server's proposal items land (piece 12).

import type { BuddyBranchId } from "@orb/kit/ids";
import { Badge } from "@orb/ui/badge";
import { Button } from "@orb/ui/button";
import { Row, Section, Stack } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import type { ReactElement, Ref } from "react";
import { MutedLine, QueryBoundary } from "#components";
import { QueryErrorState, useSuspenseQuery, useTRPC } from "#data";
import { selectBuddySession } from "#state";
import {
  DEN_INBOX_EMPTY,
  DEN_INBOX_HEADING,
  DEN_INBOX_KIND_PLUGIN,
  DEN_INBOX_REVIEW,
  DEN_INBOX_ROUTE,
  denInboxSummary,
  denProposalEvidence,
  denReviewProposalName,
} from "../lib/buddy-copy.ts";

function ProposalEvidence({ sessionId }: { readonly sessionId: BuddyBranchId }): ReactElement {
  const trpc = useTRPC();
  const { data: approval } = useSuspenseQuery(trpc.buddy.reviewSession.queryOptions({ sessionId }));
  return (
    <Text voice="gloss" ink="muted">
      {denProposalEvidence(approval.review.manifest.capabilities.length, approval.files.length)}
    </Text>
  );
}

export function DenInbox({ ref }: { readonly ref: Ref<HTMLElement> }): ReactElement {
  const trpc = useTRPC();
  const { data: proposals } = useSuspenseQuery(trpc.buddy.listProposals.queryOptions());
  return (
    <Section
      ref={ref}
      tabIndex={-1}
      level={2}
      kicker={DEN_INBOX_HEADING}
      trailing={
        <Text voice="gloss" ink="muted">
          {denInboxSummary(proposals.length)}
        </Text>
      }
      data-slot="den-inbox"
    >
      {proposals.length === 0 ? (
        <MutedLine>{DEN_INBOX_EMPTY}</MutedLine>
      ) : (
        <Stack role="list" gap="block">
          {proposals.map((session) => (
            <Stack role="listitem" key={session.id} gap="tight">
              <Row align="center" justify="between" gap="row" wrap={true}>
                <Row align="center" gap="field" minWidth="shrinks">
                  <Badge size="sm">{DEN_INBOX_KIND_PLUGIN}</Badge>
                  <Text voice="label" truncate={true}>
                    {session.name}
                  </Text>
                </Row>
                <Button size="sm" aria-label={denReviewProposalName(session.name)} onClick={(): void => selectBuddySession(session.id, "workshop")}>
                  {DEN_INBOX_REVIEW}
                </Button>
              </Row>
              <QueryBoundary
                resetKeys={[session.headSnapshotId]}
                fallback={null}
                renderError={(_error, retry): ReactElement => <QueryErrorState label={`the evidence for "${session.name}"`} onRetry={retry} />}
              >
                <ProposalEvidence sessionId={session.id} />
              </QueryBoundary>
            </Stack>
          ))}
        </Stack>
      )}
      <Text voice="gloss" ink="muted">
        {DEN_INBOX_ROUTE}
      </Text>
    </Section>
  );
}
