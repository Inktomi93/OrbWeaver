// The Den's chat with the familiar (D364), a terminal like the console: the user talks with the familiar outside any
// workspace. A turn explains a setting or drafts a change; the draft waits here as a card the user applies or turns down,
// and nothing it names changes until they apply. This is the drafts' one home in the Den.
// Chat carries no workspace limit, so no limit shows here. Every read is the caller's own.

import { Button } from "@orb/ui/button";
import { Send } from "@orb/ui/icons";
import { Input } from "@orb/ui/input";
import { Row, Stack } from "@orb/ui/layout";
import { LogViewer } from "@orb/ui/log-viewer";
import { Text } from "@orb/ui/text";
import type { ReactElement, SubmitEvent } from "react";
import { useState } from "react";
import { MutedLine, QueryBoundary } from "#components";
import { QueryErrorState, useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import { rethrowUnlessTrpcFailure } from "#lib";
import { useChatWithBuddy } from "../hooks/use-buddy-mutations.ts";
import {
  DEN_CHAT_LOG_EMPTY,
  DEN_CHAT_LOG_NAME,
  DEN_CHAT_NOTE,
  DEN_CHAT_PROMPT_NAME,
  DEN_CHAT_PROMPT_PLACEHOLDER,
  DEN_CHAT_SEND_NAME,
} from "../lib/buddy-copy.ts";
import type { DenEnding } from "../lib/den-model.ts";
import { denLines, settingLinksOf } from "../lib/den-model.ts";
import { DenDrafts } from "./den-drafts.tsx";
import { DenSettingLinks } from "./den-setting-links.tsx";
import { DenProse, DenTerminal } from "./den-terminal.tsx";

// A chat has no build, so its log has no ending to close on.
const NO_BUILD: DenEnding = { state: "idle", failedCheck: null, limitEstimate: null, error: null };

function ChatLog(): ReactElement {
  const trpc = useTRPC();
  const { data: transcript } = useSuspenseQuery(trpc.buddy.chatTranscript.queryOptions());
  const lines = denLines(transcript, NO_BUILD);
  return lines.length === 0 ? (
    <MutedLine>{DEN_CHAT_LOG_EMPTY}</MutedLine>
  ) : (
    <LogViewer lines={lines} what={DEN_CHAT_LOG_NAME} frame="none" fill={true} prose={(text): ReactElement => <DenProse text={text} />} />
  );
}

function ChatLinks(): ReactElement | null {
  const trpc = useTRPC();
  const { data: transcript } = useSuspenseQuery(trpc.buddy.chatTranscript.queryOptions());
  return <DenSettingLinks links={settingLinksOf(transcript)} />;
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
    <DenTerminal
      label={DEN_CHAT_LOG_NAME}
      slot="den-chat"
      lead={
        <Stack gap="row">
          <Text voice="gloss" ink="muted" cap="prose">
            {DEN_CHAT_NOTE}
          </Text>
          <DenDrafts />
        </Stack>
      }
      log={
        <QueryBoundary
          resetKeys={[]}
          fallback={null}
          renderError={(_error, retry): ReactElement => <QueryErrorState label="your chat with your familiar" onRetry={retry} />}
          reserveKey="den.chat"
          fill={true}
        >
          <ChatLog />
        </QueryBoundary>
      }
      writing={
        <>
          <QueryBoundary resetKeys={[]} fallback={null} renderError={(): null => null}>
            <ChatLinks />
          </QueryBoundary>
          <form aria-label={DEN_CHAT_PROMPT_NAME} onSubmit={submit}>
            <Row gap="field" align="center">
              <Input aria-label={DEN_CHAT_PROMPT_NAME} placeholder={DEN_CHAT_PROMPT_PLACEHOLDER} value={draft} onValueChange={setDraft} autoComplete="off" />
              <Button type="submit" size="md" square={true} aria-label={DEN_CHAT_SEND_NAME} loading={chat.isPending}>
                <Send aria-hidden={true} />
              </Button>
            </Row>
          </form>
        </>
      }
    />
  );
}
