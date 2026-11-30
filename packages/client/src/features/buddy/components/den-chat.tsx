// The Den's chat area (D364): the user talks with the buddy outside any workspace. A turn explains a setting or drafts a
// change; the draft waits here as a card the user applies or turns down, and nothing it names changes until they apply.
// Chat carries no workspace limit, so no limit shows here. Every read is the caller's own.

import { Button } from "@orb/ui/button";
import { Card } from "@orb/ui/card";
import { Send } from "@orb/ui/icons";
import { Input } from "@orb/ui/input";
import { Row, Section, Stack } from "@orb/ui/layout";
import { LogViewer } from "@orb/ui/log-viewer";
import { Text } from "@orb/ui/text";
import type { ReactElement, SubmitEvent } from "react";
import { useState } from "react";
import { BuddyProposalCard, MutedLine, QueryBoundary } from "#components";
import { QueryErrorState, useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import { rethrowUnlessTrpcFailure, viewerTimeZone } from "#lib";
import { useApplyBuddyDrafts, useChatWithBuddy, useDiscardBuddyDrafts } from "../hooks/use-buddy-mutations.ts";
import {
  DEN_CHAT_DRAFTS_HEADING,
  DEN_CHAT_DRAFTS_ISSUES_HEADING,
  DEN_CHAT_LOG_EMPTY,
  DEN_CHAT_LOG_NAME,
  DEN_CHAT_NOTE,
  DEN_CHAT_PROMPT_NAME,
  DEN_CHAT_PROMPT_PLACEHOLDER,
  DEN_CHAT_SEND_NAME,
} from "../lib/buddy-copy.ts";
import type { DenEnding } from "../lib/den-model.ts";
import { denLines, draftIdOf } from "../lib/den-model.ts";

// The drafts waiting for the user: each is the host's view of the stored draft, and a stored draft that no longer passes its
// check is listed beside them by name, never drawn as a card.
function ChatDrafts(): ReactElement | null {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const { data: review } = useSuspenseQuery(trpc.buddy.reviewDrafts.queryOptions());
  const apply = useApplyBuddyDrafts({ trpc, invalidation });
  const discard = useDiscardBuddyDrafts({ trpc, invalidation });
  if (review.drafts.length === 0 && review.issues.length === 0) {
    return null;
  }
  return (
    <Section level={2} kicker={DEN_CHAT_DRAFTS_HEADING} data-slot="den-chat-drafts">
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

// A chat has no build, so its log has no ending to close on.
const NO_BUILD: DenEnding = { state: "idle", failedCheck: null };

function ChatLog(): ReactElement {
  const trpc = useTRPC();
  const { data: transcript } = useSuspenseQuery(trpc.buddy.chatTranscript.queryOptions());
  const lines = denLines(transcript, NO_BUILD);
  return lines.length === 0 ? <MutedLine>{DEN_CHAT_LOG_EMPTY}</MutedLine> : <LogViewer lines={lines} what={DEN_CHAT_LOG_NAME} />;
}

export function DenChat(): ReactElement {
  const trpc = useTRPC();
  const chat = useChatWithBuddy({ trpc, invalidation: useInvalidation() });
  const [draft, setDraft] = useState("");

  const submit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const text = draft.trim();
    if (text === "") {
      return;
    }
    // useChatWithBuddy carries its errorToast; the draft stays when the turn is refused.
    chat
      .mutateAsync({ text })
      .then(() => setDraft(""))
      .catch(rethrowUnlessTrpcFailure);
  };

  return (
    <Card frame="panel" data-slot="den-chat">
      <Stack gap="row">
        <Text voice="gloss" ink="muted">
          {DEN_CHAT_NOTE}
        </Text>
        <QueryBoundary
          resetKeys={[]}
          fallback={null}
          renderError={(_error, retry): ReactElement => <QueryErrorState label="your chat with your familiar" onRetry={retry} />}
          reserveKey="den.chat"
        >
          <ChatLog />
          <ChatDrafts />
        </QueryBoundary>
        <form aria-label={DEN_CHAT_PROMPT_NAME} onSubmit={submit}>
          <Row gap="field" align="center">
            <Input aria-label={DEN_CHAT_PROMPT_NAME} placeholder={DEN_CHAT_PROMPT_PLACEHOLDER} value={draft} onValueChange={setDraft} autoComplete="off" />
            <Button type="submit" size="md" square={true} aria-label={DEN_CHAT_SEND_NAME} loading={chat.isPending}>
              <Send aria-hidden={true} />
            </Button>
          </Row>
        </form>
      </Stack>
    </Card>
  );
}
