// The Den's inbox: every buddy change that waits for the user, each with its evidence read from the bundle, the diff and
// the proposal files, never from the buddy's words. Review opens the Workshop on that session, where the approval screen
// answers it.

import type { BuddyBranchId } from "@orb/kit/ids";
import { Badge } from "@orb/ui/badge";
import { Button } from "@orb/ui/button";
import { Card } from "@orb/ui/card";
import { Row, Section, Stack } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import type { ReactElement, Ref } from "react";
import { MutedLine, QueryBoundary } from "#components";
import { QueryErrorState, useSuspenseQuery, useTRPC } from "#data";
import { selectBuddySession } from "#state";
import {
  DEN_INBOX_EMPTY,
  DEN_INBOX_HEADING,
  DEN_INBOX_KIND_ITEMS,
  DEN_INBOX_KIND_PLUGIN,
  DEN_INBOX_REVIEW,
  DEN_INBOX_ROUTE,
  denInboxSummary,
  denItemsEvidence,
  denProposalEvidence,
  denReviewProposalName,
} from "../lib/buddy-copy.ts";
import { DenDrafts } from "./den-drafts.tsx";

// What a session proposes: a plugin change, rule and settings changes, or both, each with its own evidence line.
function ProposalEvidence({ sessionId }: { readonly sessionId: BuddyBranchId }): ReactElement {
  const trpc = useTRPC();
  const { data: approval } = useSuspenseQuery(trpc.buddy.reviewSession.queryOptions({ sessionId }));
  const { plugin, proposals } = approval;
  return (
    <Stack gap="tight">
      <Row gap="field" wrap={true}>
        {plugin === null ? null : <Badge size="sm">{DEN_INBOX_KIND_PLUGIN}</Badge>}
        {proposals.length === 0 ? null : <Badge size="sm">{DEN_INBOX_KIND_ITEMS}</Badge>}
      </Row>
      {plugin === null ? null : (
        <Text voice="gloss" ink="muted">
          {denProposalEvidence(plugin.review.manifest.capabilities.length, plugin.files.length)}
        </Text>
      )}
      {proposals.length === 0 ? null : (
        <Text voice="gloss" ink="muted">
          {denItemsEvidence(proposals.length)}
        </Text>
      )}
    </Stack>
  );
}

export function DenInbox({ ref }: { readonly ref: Ref<HTMLElement> }): ReactElement {
  const trpc = useTRPC();
  const { data: proposals } = useSuspenseQuery(trpc.buddy.listProposals.queryOptions());
  const { data: drafts } = useSuspenseQuery(trpc.buddy.reviewDrafts.queryOptions());
  const waiting = proposals.length + drafts.drafts.length;
  return (
    <Card frame="panel">
      <Section
        ref={ref}
        tabIndex={-1}
        level={2}
        kicker={DEN_INBOX_HEADING}
        trailing={
          <Text voice="gloss" ink="muted">
            {denInboxSummary(waiting)}
          </Text>
        }
        data-slot="den-inbox"
      >
        {waiting === 0 ? (
          <MutedLine>{DEN_INBOX_EMPTY}</MutedLine>
        ) : (
          <Stack role="list" gap="block">
            {proposals.map((session) => (
              <Card role="listitem" key={session.id} frame="soft" variant="soft" tone="primary">
                <Stack gap="tight">
                  <Row align="center" justify="between" gap="row" wrap={true}>
                    <Text voice="label" truncate={true}>
                      {session.name}
                    </Text>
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
              </Card>
            ))}
          </Stack>
        )}
        <DenDrafts />
        <Text voice="gloss" ink="muted">
          {DEN_INBOX_ROUTE}
        </Text>
      </Section>
    </Card>
  );
}
