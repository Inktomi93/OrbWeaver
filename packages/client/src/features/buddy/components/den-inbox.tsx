// The Den's inbox: every buddy change that waits for the user, each with its evidence read from the bundle, the diff and
// the proposal files, never from the buddy's words. Review opens the Workshop on that session with its approval screen
// in view and focused. On a phone the inbox folds under its count and each card stacks its Review under the evidence.

import type { BuddyBranchId } from "@orb/kit/ids";
import { Badge } from "@orb/ui/badge";
import { Button } from "@orb/ui/button";
import { Card } from "@orb/ui/card";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@orb/ui/collapsible";
import { Row, Section, Stack } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import type { ReactElement, Ref } from "react";
import { MutedLine, QueryBoundary } from "#components";
import { QueryErrorState, SkeletonRows, useSuspenseQuery, useTRPC } from "#data";
import { useMobileViewport } from "#state";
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
  denProposalTitle,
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

// The card's title is the plugin the session holds, read from the same review as its evidence; a session that holds no
// plugin change, only rule or settings items, keeps its own name.
function ProposalTitle({ session }: { readonly session: { readonly id: BuddyBranchId; readonly name: string } }): ReactElement {
  const trpc = useTRPC();
  const { data: approval } = useSuspenseQuery(trpc.buddy.reviewSession.queryOptions({ sessionId: session.id }));
  const manifest = approval.plugin?.review.manifest;
  const installed = approval.plugin?.review.installed;
  return (
    <Text voice="label" truncate={true}>
      {manifest === undefined ? session.name : denProposalTitle(manifest.name, manifest.version, installed?.version ?? null)}
    </Text>
  );
}

export interface DenInboxProps {
  readonly ref: Ref<HTMLElement>;
  /** Review on a session's card: the Den opens that session's Workshop on its approval screen. */
  readonly onReview: (sessionId: BuddyBranchId) => void;
}

export function DenInbox({ ref, onReview }: DenInboxProps): ReactElement {
  const trpc = useTRPC();
  const { data: proposals } = useSuspenseQuery(trpc.buddy.listProposals.queryOptions());
  const { data: drafts } = useSuspenseQuery(trpc.buddy.reviewDrafts.queryOptions());
  const waiting = proposals.length + drafts.drafts.length;
  const phone = useMobileViewport();
  const summary = denInboxSummary(waiting);
  const list =
    waiting === 0 ? (
      <MutedLine>{DEN_INBOX_EMPTY}</MutedLine>
    ) : (
      <Stack role="list" gap="block">
        {proposals.map((session) => {
          const review = (
            <Button size="sm" aria-label={denReviewProposalName(session.name)} onClick={(): void => onReview(session.id)}>
              {DEN_INBOX_REVIEW}
            </Button>
          );
          const name = (
            <QueryBoundary
              resetKeys={[session.headSnapshotId]}
              fallback={<SkeletonRows count={1} shape="line" />}
              renderError={(): ReactElement => (
                <Text voice="label" truncate={true}>
                  {session.name}
                </Text>
              )}
            >
              <ProposalTitle session={session} />
            </QueryBoundary>
          );
          return (
            <Card role="listitem" key={session.id} frame="soft" variant="soft" tone="primary">
              <Stack gap="tight">
                {phone ? (
                  name
                ) : (
                  <Row align="center" justify="between" gap="row" wrap={true}>
                    {name}
                    {review}
                  </Row>
                )}
                <QueryBoundary
                  resetKeys={[session.headSnapshotId]}
                  fallback={null}
                  renderError={(_error, retry): ReactElement => <QueryErrorState label={`the evidence for "${session.name}"`} onRetry={retry} />}
                >
                  <ProposalEvidence sessionId={session.id} />
                </QueryBoundary>
                {/* A phone stacks the action under the evidence, where a thumb reaches it at the touch floor. */}
                {phone ? <Row>{review}</Row> : null}
              </Stack>
            </Card>
          );
        })}
      </Stack>
    );
  const route = (
    <Text voice="gloss" ink="muted" cap="prose">
      {DEN_INBOX_ROUTE}
    </Text>
  );
  if (phone) {
    // A phone draws the inbox without a frame of its own, so each proposal's card is the only frame, and folds it until
    // something waits.
    return (
      <Section ref={ref} tabIndex={-1} level={2} kicker={DEN_INBOX_HEADING} data-slot="den-inbox">
        <Collapsible defaultOpen={waiting > 0}>
          <CollapsibleTrigger width="full">{summary}</CollapsibleTrigger>
          <CollapsiblePanel>
            <Stack gap="block" paddingBlockStart="row">
              {list}
              <DenDrafts />
              {route}
            </Stack>
          </CollapsiblePanel>
        </Collapsible>
      </Section>
    );
  }
  return (
    <Card frame="panel">
      <Section
        ref={ref}
        tabIndex={-1}
        level={2}
        kicker={DEN_INBOX_HEADING}
        trailing={
          <Text voice="gloss" ink="muted">
            {summary}
          </Text>
        }
        data-slot="den-inbox"
      >
        {list}
        <DenDrafts />
        {route}
      </Section>
    </Card>
  );
}
