// The Den's console: the session's spoken record, the command chips, and the prompt. A typed line that is exactly a
// command runs that command; anything else is a message to the buddy. A command the Den does not know prints its
// refusal under the prompt and sends nothing. The log keeps its newest line in view; an open question's choices sit
// under it, or on a phone pinned with the prompt.

import type { BuddyBranchId } from "@orb/kit/ids";
import { Badge } from "@orb/ui/badge";
import { Button } from "@orb/ui/button";
import { Card } from "@orb/ui/card";
import { Send } from "@orb/ui/icons";
import { Input } from "@orb/ui/input";
import { Row, Stack } from "@orb/ui/layout";
import { LogViewer } from "@orb/ui/log-viewer";
import { useScrollFadeX } from "@orb/ui/scroll-area";
import { Text } from "@orb/ui/text";
import type { ReactElement, SubmitEvent } from "react";
import { useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MutedLine } from "#components";
import { useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import { rethrowUnlessTrpcFailure } from "#lib";
import { useMobileViewport } from "#state";
import { useCompactBuddySession, useSendToBuddy } from "../hooks/use-buddy-mutations.ts";
import type { DenCommand } from "../lib/buddy-copy.ts";
import {
  DEN_BUSY_NOTE,
  DEN_CHOICES_NAME,
  DEN_COMMANDS,
  DEN_COMMANDS_NAME,
  DEN_HELP_LINE,
  DEN_LOG_EMPTY,
  DEN_LOG_NAME,
  DEN_PROMPT_NAME,
  DEN_PROMPT_PLACEHOLDER,
  DEN_RAISE_LIMIT_ACTION,
  DEN_SEND_NAME,
  denChoiceName,
  denCommandName,
  denInboxCountName,
  denUnknownCommandLine,
} from "../lib/buddy-copy.ts";
import type { DenEnding } from "../lib/den-model.ts";
import { denLines, openChoices } from "../lib/den-model.ts";

const COMMANDS = Object.keys(DEN_COMMANDS) as DenCommand[];

function commandOf(text: string): DenCommand | undefined {
  return COMMANDS.find((command) => DEN_COMMANDS[command].command === text);
}

export interface DenConsoleProps {
  readonly sessionId: BuddyBranchId;
  /** A build holds the session: sending waits, and the reason shows beside the prompt. */
  readonly busy: boolean;
  readonly waiting: number;
  /** How the newest build ended: the console closes on a stop at the limit or on failing checks. */
  readonly ending: DenEnding;
  readonly onOpenWorkshop: () => void;
  readonly onOpenChat: () => void;
  readonly onShowInbox: () => void;
  readonly onNewSession: () => void;
  /** Where a phone pins the prompt: the Den's own footer, so it stays on screen while the Den scrolls. `null` keeps it here. */
  readonly promptDock: HTMLElement | null;
}

export function DenConsole({
  sessionId,
  busy,
  waiting,
  ending,
  onOpenWorkshop,
  onOpenChat,
  onShowInbox,
  onNewSession,
  promptDock,
}: DenConsoleProps): ReactElement {
  const phone = useMobileViewport();
  const chipsRef = useRef<HTMLDivElement>(null);
  useScrollFadeX(chipsRef);
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const { data: transcript } = useSuspenseQuery(trpc.buddy.transcript.queryOptions({ sessionId }));
  const send = useSendToBuddy({ trpc, invalidation });
  const compact = useCompactBuddySession({ trpc, invalidation });
  const [draft, setDraft] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const busyId = useId();
  const lines = denLines(transcript, ending);
  // A build that holds the session means the ask is already answered, so its choices are gone before the transcript shows the reply.
  const choices = busy ? [] : openChoices(transcript);

  const run = (command: DenCommand): void => {
    setNote(null);
    switch (command) {
      case "build":
        onOpenWorkshop();
        return;
      case "inbox":
        onShowInbox();
        return;
      case "talk":
        onOpenChat();
        return;
      case "compact":
        // useCompactBuddySession carries its errorToast.
        compact.mutateAsync({ sessionId }).catch(rethrowUnlessTrpcFailure);
        return;
      case "new":
        onNewSession();
        return;
      case "help":
        setNote(DEN_HELP_LINE);
        return;
    }
  };

  const submit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const text = draft.trim();
    if (text === "") {
      return;
    }
    const command = commandOf(text);
    if (command !== undefined) {
      setDraft("");
      run(command);
      return;
    }
    if (text.startsWith("/")) {
      setNote(denUnknownCommandLine(text));
      return;
    }
    setNote(null);
    // useSendToBuddy carries its errorToast; the draft stays when the send is refused.
    send
      .mutateAsync({ sessionId, text })
      .then(() => setDraft(""))
      .catch(rethrowUnlessTrpcFailure);
  };

  // A tapped choice is the user's reply, sent through the door the typed one takes; the draft in the prompt is theirs and stays.
  const answer = (label: string): void => {
    setNote(null);
    // useSendToBuddy carries its errorToast.
    send.mutateAsync({ sessionId, text: label }).catch(rethrowUnlessTrpcFailure);
  };

  const prompt = (
    <form aria-label={DEN_PROMPT_NAME} onSubmit={submit}>
      <Row gap="field" align="center">
        <Input
          aria-label={DEN_PROMPT_NAME}
          placeholder={DEN_PROMPT_PLACEHOLDER}
          value={draft}
          onValueChange={setDraft}
          autoComplete="off"
          {...(busy ? { "aria-describedby": busyId } : {})}
        />
        <Button type="submit" size="md" square={true} aria-label={DEN_SEND_NAME} disabled={busy} loading={send.isPending}>
          <Send aria-hidden={true} />
        </Button>
      </Row>
    </form>
  );

  const answers =
    choices.length === 0 ? null : (
      <Row role="group" aria-label={DEN_CHOICES_NAME} gap="field" wrap={true}>
        {choices.map((choice) => (
          <Button
            key={choice.label}
            size="sm"
            variant={choice.recommended ? "solid" : "outline"}
            aria-label={denChoiceName(choice.label, choice.recommended)}
            disabled={send.isPending}
            onClick={(): void => answer(choice.label)}
          >
            {choice.label}
          </Button>
        ))}
      </Row>
    );

  return (
    <Card frame="panel" data-slot="den-console">
      <Stack gap="row">
        {/* The log holds to a scroll height and keeps its newest line in view, so the question it ends on, and its
            choices right under it, sit near the top of the Den rather than under the whole session. */}
        {lines.length === 0 ? (
          <MutedLine>{DEN_LOG_EMPTY}</MutedLine>
        ) : (
          <LogViewer lines={lines} what={DEN_LOG_NAME} maxHeight={phone ? "scrollSm" : "scrollMd"} />
        )}
        {promptDock === null ? answers : null}
        {ending.state === "capped" ? (
          <Row>
            <Button size="sm" variant="outline" onClick={onOpenWorkshop}>
              {DEN_RAISE_LIMIT_ACTION}
            </Button>
          </Row>
        ) : null}
        {/* A phone keeps the chips on one line that scrolls sideways, its edges fading while they hide a chip. */}
        <Row
          role="group"
          aria-label={DEN_COMMANDS_NAME}
          gap="field"
          {...(phone
            ? ({ className: "overflow-x-auto", minWidth: "shrinks", paddingBlock: "tight", ref: chipsRef, scrollFade: "x" } as const)
            : { wrap: true })}
        >
          {COMMANDS.map((command) => (
            <Button
              key={command}
              size="chip"
              shape="pill"
              variant="outline"
              tone="neutral"
              aria-label={command === "inbox" ? `${denCommandName(command)}, ${denInboxCountName(waiting)}` : denCommandName(command)}
              disabled={command === "compact" && busy}
              onClick={(): void => run(command)}
            >
              <Text voice="code">{DEN_COMMANDS[command].command}</Text>
              {command === "inbox" && waiting > 0 ? (
                <Badge size="sm" tone="primary" variant="solid">
                  {waiting}
                </Badge>
              ) : null}
            </Button>
          ))}
        </Row>
        {/* Docked on a phone, an open question's choices ride with the prompt, on screen however far the Den scrolls. */}
        {promptDock === null
          ? prompt
          : createPortal(
              <Stack gap="row">
                {answers}
                {prompt}
              </Stack>,
              promptDock,
            )}
        {busy ? (
          <Text id={busyId} voice="gloss" ink="muted">
            {DEN_BUSY_NOTE}
          </Text>
        ) : null}
        {note === null ? null : (
          <Text role="status" voice="gloss">
            {note}
          </Text>
        )}
      </Stack>
    </Card>
  );
}
