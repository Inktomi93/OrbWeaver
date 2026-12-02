// The Den's console: the session's spoken record, the command chips, and the prompt. A typed line that is exactly a
// command runs that command; anything else is a message to the familiar. A command the Den does not know prints its
// refusal under the prompt and sends nothing. The log fills the pane and keeps its newest line in view; an open
// question's choices sit pinned with the prompt under it. /build opens the Changes tab, /inbox the Den's list, where
// what waits sits on top, and /talk the chat with the familiar.

import type { BuddyBranchId } from "@orb/kit/ids";
import { Badge } from "@orb/ui/badge";
import { Button } from "@orb/ui/button";
import { Send } from "@orb/ui/icons";
import { Input } from "@orb/ui/input";
import { Row } from "@orb/ui/layout";
import { ScrollArea } from "@orb/ui/scroll-area";
import { Text } from "@orb/ui/text";
import type { ReactElement, ReactNode, SubmitEvent } from "react";
import { useId, useState } from "react";
import { MutedLine } from "#components";
import { useInvalidation, useSuspenseQuery, useTRPC } from "#data";
import { rethrowUnlessTrpcFailure } from "#lib";
import { openDenChat, revealDenList, showDenSessionView } from "#state";
import { useBuddyBuildStream } from "../hooks/use-buddy-build-stream.ts";
import { useCompactBuddySession, useSendToBuddy } from "../hooks/use-buddy-mutations.ts";
import { useDenSessionBuild } from "../hooks/use-den-session.ts";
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
import { openChoices } from "../lib/den-model.ts";
import { denTranscript } from "../lib/den-transcript.ts";
import { DenTerminal } from "./den-terminal.tsx";
import { DenTranscript } from "./den-transcript.tsx";
import { DenWorkingLoader } from "./den-working-loader.tsx";

const COMMANDS = Object.keys(DEN_COMMANDS) as DenCommand[];

function commandOf(text: string): DenCommand | undefined {
  return COMMANDS.find((command) => DEN_COMMANDS[command].command === text);
}

export interface DenConsoleProps {
  readonly sessionId: BuddyBranchId;
  /** What waits for the user across every session: the /inbox chip's count. */
  readonly waiting: number;
  readonly onNewSession: () => void;
  /** What heads the log: a fork's merge banner. */
  readonly lead?: ReactNode;
}

export function DenConsole({ sessionId, waiting, onNewSession, lead }: DenConsoleProps): ReactElement {
  const { build, state, busy } = useDenSessionBuild(sessionId);
  const ending: DenEnding = {
    state,
    end: build?.result?.end ?? null,
    failedCheck: build?.result?.failedCheck ?? null,
    limitEstimate: build?.result?.limitEstimate ?? null,
    error: build?.error ?? null,
  };
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const { data: transcript } = useSuspenseQuery(trpc.buddy.transcript.queryOptions({ sessionId }));
  const send = useSendToBuddy({ trpc, invalidation });
  const compact = useCompactBuddySession({ trpc, invalidation });
  const [draft, setDraft] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const busyId = useId();
  // The step the model is generating right now (4437): its text and reasoning arrive as live frames and print under the
  // stored transcript; the moment the step's own entry lands, the tail is empty and the stored rows say the same thing.
  const live = useBuddyBuildStream(busy ? (build?.id ?? null) : null, sessionId);
  const rows = denTranscript(transcript, ending, live);
  // The question's choices are read from the transcript: while the build holds the turn open its answer must be
  // sendable, so the build's being active no longer hides them (4463).
  const choices = openChoices(transcript);
  // A question holds the build open; the prompt and its choices are the answer, so they stay enabled.
  const asking = state === "asking";

  const run = (command: DenCommand): void => {
    setNote(null);
    switch (command) {
      case "build":
        showDenSessionView("changes");
        return;
      case "inbox":
        revealDenList();
        return;
      case "talk":
        openDenChat();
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

  // The chips keep one line that scrolls sideways, its edges fading while they hide a chip, so the prompt stays put.
  const chips = (
    <Row role="group" aria-label={DEN_COMMANDS_NAME} gap="field" wrap={false} paddingBlock="tight">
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
  );
  const chipRail = <ScrollArea scrollFade="x">{chips}</ScrollArea>;
  const prompt = (
    <form aria-label={DEN_PROMPT_NAME} onSubmit={submit}>
      <Row gap="field" align="center">
        <Input
          aria-label={DEN_PROMPT_NAME}
          placeholder={DEN_PROMPT_PLACEHOLDER}
          value={draft}
          onValueChange={setDraft}
          autoComplete="off"
          {...(busy && !asking ? { "aria-describedby": busyId } : {})}
        />
        <Button type="submit" size="md" square={true} focal={false} aria-label={DEN_SEND_NAME} disabled={busy && !asking} loading={send.isPending}>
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
            wrap={true}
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
    <DenTerminal
      label={DEN_LOG_NAME}
      slot="den-console"
      lead={lead}
      log={rows.length === 0 ? <MutedLine>{DEN_LOG_EMPTY}</MutedLine> : <DenTranscript rows={rows} label={DEN_LOG_NAME} />}
      writing={
        <>
          {answers}
          {ending.state === "capped" ? (
            <Row>
              <Button size="sm" variant="outline" onClick={(): void => showDenSessionView("changes")}>
                {DEN_RAISE_LIMIT_ACTION}
              </Button>
            </Row>
          ) : null}
          {chipRail}
          {prompt}
          {busy && !asking ? (
            <Row gap="row" align="center">
              <DenWorkingLoader state={state} />
              <Text id={busyId} voice="gloss" ink="muted">
                {DEN_BUSY_NOTE}
              </Text>
            </Row>
          ) : null}
          {note === null ? null : (
            <Text role="status" voice="gloss">
              {note}
            </Text>
          )}
        </>
      }
    />
  );
}
