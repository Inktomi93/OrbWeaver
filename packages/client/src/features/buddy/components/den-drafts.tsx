// The drafts the familiar made in chat and the user has not answered yet (D364), as the approval cards a session's proposal
// files use. A draft belongs to no session, so every Den view that lists a session's changes shows them: the chat, the inbox
// and the Workshop. Each is the host's view of the stored draft; a stored draft that no longer passes its check is listed
// beside them by name, never drawn as a card.

import { Section, Stack } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { BuddyProposalCard, QueryBoundary } from "#components";
import { QueryErrorState, useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import { rethrowUnlessTrpcFailure, viewerTimeZone } from "#lib";
import { useApplyBuddyDrafts, useDiscardBuddyDrafts } from "../hooks/use-buddy-mutations.ts";
import { DEN_CHAT_DRAFTS_HEADING, DEN_CHAT_DRAFTS_ISSUES_HEADING, DEN_DRAFTS_NAME } from "../lib/buddy-copy.ts";
import { draftIdOf } from "../lib/den-model.ts";

function Drafts(): ReactElement | null {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const { data: review } = useSuspenseQuery(trpc.buddy.reviewDrafts.queryOptions());
  const apply = useApplyBuddyDrafts({ trpc, invalidation });
  const discard = useDiscardBuddyDrafts({ trpc, invalidation });
  if (review.drafts.length === 0 && review.issues.length === 0) {
    return null;
  }
  return (
    <Section level={2} kicker={DEN_CHAT_DRAFTS_HEADING} data-slot="den-drafts">
      <Stack gap="block">
        {review.drafts.map((card) => (
          <BuddyProposalCard
            key={card.path}
            card={card}
            applying={apply.isPending}
            rejecting={discard.isPending}
            onApply={(): void => {
              // useApplyBuddyDrafts carries its errorToast; a draft that no longer passes is refused there with its reason.
              apply.mutateAsync({ draftIds: [draftIdOf(card.path)], timeZone: viewerTimeZone() }).catch(rethrowUnlessTrpcFailure);
            }}
            onReject={(): void => {
              // useDiscardBuddyDrafts carries its errorToast.
              discard.mutateAsync({ draftIds: [draftIdOf(card.path)] }).catch(rethrowUnlessTrpcFailure);
            }}
          />
        ))}
        {review.issues.length === 0 ? null : (
          <Stack role="list" aria-label={DEN_CHAT_DRAFTS_ISSUES_HEADING} gap="tight">
            {review.issues.map((issue) => (
              <Text key={issue} role="listitem" voice="gloss" tone="warning">
                {issue}
              </Text>
            ))}
          </Stack>
        )}
      </Stack>
    </Section>
  );
}

/** The waiting drafts with their own loading and error states, so a view that lists a session can place them anywhere. */
export function DenDrafts(): ReactElement {
  return (
    <QueryBoundary resetKeys={[]} fallback={null} renderError={(_error, retry): ReactElement => <QueryErrorState label={DEN_DRAFTS_NAME} onRetry={retry} />}>
      <Drafts />
    </QueryBoundary>
  );
}
