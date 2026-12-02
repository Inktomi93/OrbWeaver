// The Den's console: the session's spoken record, the command chips, and the prompt. A typed line that is exactly a
// command runs that command; anything else is a message to the familiar. A command the Den does not know prints its
// refusal under the prompt and sends nothing. The log fills the pane and keeps its newest line in view; an open
// question's choices sit pinned with the prompt under it. /build opens the Changes tab, /inbox the Den's list, where
// what waits sits on top, and /talk the chat with the familiar.
//
// The session's wait on the user is ONE derivation (`denQuestion`, 4508): a stored ask a running build still holds is
// OPEN, and its choices and the prompt are the answer; a server waiting with no stored step — the agent-sdk wire stores a
// step at its turn's end (D370) — is WAITING, and the console says so in words, because the question cannot print; a
// stored ask no build holds is LAPSED, so its question stays in the log, its choices are gone, and the prompt starts the
// next build instead of sending a bare label as an answer.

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
  DEN_ANSWER_WAITED_LINE,
  DEN_ASK_CLOSED_LINE,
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
import type { DenEnding, DenQuestion } from "../lib/den-model.ts";
import { denQuestion } from "../lib/den-model.ts";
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

// The line the console adds for a wait its own question cannot carry: the worded wait on the agent-sdk wire, or the closed
// build whose question stayed unanswered (4508). An open question's choices and a quiet session add nothing.
function DenQuestionNote({ question, waitId }: { readonly question: DenQuestion; readonly waitId: string }): ReactElement | null {
  if (question.kind === "waiting") {
    return (
      <Text id={waitId} voice="gloss" ink="muted">
        {DEN_ANSWER_WAITED_LINE}
      </Text>
    );
  }
  if (question.kind === "lapsed") {
    return (
      <Text voice="gloss" ink="muted">
        {DEN_ASK_CLOSED_LINE}
      </Text>
    );
  }
  return null;
}

// What describes the prompt: the worded wait while the answer's question cannot print, the busy note while the build works
// and nothing waits on the person, and nothing at rest.
function promptDescription(question: DenQuestion, busy: boolean, responds: boolean, ids: { readonly wait: string; readonly busy: string }): string | undefined {
  if (question.kind === "waiting") {
    return ids.wait;
  }
  return busy && !responds ? ids.busy : undefined;
}

/** One console command's effect, kept out of the component so its switch is not part of the console's own complexity. */
function commandRunner(deps: {
  readonly setNote: (note: string | null) => void;
  readonly compact: (sessionId: DenConsoleProps["sessionId"]) => Promise<unknown>;
  readonly sessionId: DenConsoleProps["sessionId"];
  readonly onNewSession: () => void;
}): (command: DenCommand) => void {
  return (command) => {
    deps.setNote(null);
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
        deps.compact(deps.sessionId).catch(rethrowUnlessTrpcFailure);
        return;
      case "new":
        deps.onNewSession();
        return;
      case "help":
        deps.setNote(DEN_HELP_LINE);
        return;
    }
  };
}

/** The console's command chips: one line that scrolls sideways, each chip labelled with what it runs. Kept beside the
 *  console so a per-chip label's ternaries are not part of the console's own complexity. */
function CommandChips({ waiting, busy, run }: { readonly waiting: number; readonly busy: boolean; readonly run: (command: DenCommand) => void }): ReactElement {
  return (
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
}

/** The prompt's submit, kept out of the component so its three exits are not part of the console's own complexity. */
function submitHandler(deps: {
  readonly draft: string;
  readonly sessionId: DenConsoleProps["sessionId"];
  readonly run: (command: DenCommand) => void;
  readonly setDraft: (text: string) => void;
  readonly setNote: (note: string | null) => void;
  readonly send: (text: string) => Promise<unknown>;
}): (event: SubmitEvent<HTMLFormElement>) => void {
  return (event) => {
    event.preventDefault();
    const text = deps.draft.trim();
    if (text === "") {
      return;
    }
    const command = commandOf(text);
    if (command !== undefined) {
      deps.setDraft("");
      deps.run(command);
      return;
    }
    if (text.startsWith("/")) {
      deps.setNote(denUnknownCommandLine(text));
      return;
    }
    deps.setNote(null);
    // useSendToBuddy carries its errorToast; the draft stays when the send is refused.
    deps
      .send(text)
      .then(() => deps.setDraft(""))
      .catch(rethrowUnlessTrpcFailure);
  };
}

/** The transcript's ending view from the build row; a build that has not finished has no end to name. */
function endingOf(build: ReturnType<typeof useDenSessionBuild>["build"], state: DenEnding["state"]): DenEnding {
  return {
    state,
    end: build?.result?.end ?? null,
    failedCheck: build?.result?.failedCheck ?? null,
    limitEstimate: build?.result?.limitEstimate ?? null,
    error: build?.error ?? null,
  };
}

export function DenConsole({ sessionId, waiting, onNewSession, lead }: DenConsoleProps): ReactElement {
  const { build, state, busy, asking, held } = useDenSessionBuild(sessionId);
  const ending = endingOf(build, state);
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const { data: transcript } = useSuspenseQuery(trpc.buddy.transcript.queryOptions({ sessionId }));
  const send = useSendToBuddy({ trpc, invalidation });
  const compact = useCompactBuddySession({ trpc, invalidation });
  const [draft, setDraft] = useState("");
  const [note, setNote] = useState<string | null>(null);
  // The question a tap just answered: its own log row takes focus once the button that had it goes away.
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const busyId = useId();
  const answerId = useId();
  // The step the model is generating right now (4437): its text and reasoning arrive as live frames and print under the
  // stored transcript; the moment the step's own entry lands, the tail is empty and the stored rows say the same thing.
  const live = useBuddyBuildStream(busy ? (build?.id ?? null) : null, sessionId);
  // The session's one wait: the record's open ask while a running build holds it, the server's wait with no stored step,
  // and a stored ask no build holds any more (4508).
  const question = denQuestion(transcript, { asking, held });
  const rows = denTranscript(transcript, ending, live, question);
  // A question holds the build open; the prompt is its answer while the server waits, stored step or not (4463). A lapsed
  // ask is no answer at all: the prompt starts the next build.
  const responds = question.kind === "open" || question.kind === "waiting";
  const describedBy = promptDescription(question, busy, responds, { wait: answerId, busy: busyId });
  const choices = question.kind === "open" ? question.choices : [];

  const run = commandRunner({
    setNote,
    compact: (id) => compact.mutateAsync({ sessionId: id }),
    sessionId,
    onNewSession,
  });

  const submit = submitHandler({
    draft,
    sessionId,
    run,
    setDraft,
    setNote,
    send: (text) => send.mutateAsync({ sessionId, text }),
  });

  // A tapped choice is the user's reply, sent through the door the typed one takes; the draft in the prompt is theirs and stays.
  const answer = (label: string): void => {
    setNote(null);
    // The pressed button is about to leave with the question, so focus goes to the question's own log row.
    if (question.kind === "open") {
      setFocusKey(`ask-${question.toolCallId}`);
    }
    // useSendToBuddy carries its errorToast.
    send.mutateAsync({ sessionId, text: label }).catch(rethrowUnlessTrpcFailure);
  };

  // The chips keep one line that scrolls sideways, its edges fading while they hide a chip, so the prompt stays put.
  const chipRail = (
    <ScrollArea scrollFade="x">
      <CommandChips waiting={waiting} busy={busy} run={run} />
    </ScrollArea>
  );
  const prompt = (
    <form aria-label={DEN_PROMPT_NAME} onSubmit={submit}>
      <Row gap="field" align="center">
        <Input
          aria-label={DEN_PROMPT_NAME}
          placeholder={DEN_PROMPT_PLACEHOLDER}
          value={draft}
          onValueChange={setDraft}
          autoComplete="off"
          {...(describedBy === undefined ? {} : { "aria-describedby": describedBy })}
        />
        <Button type="submit" size="md" square={true} focal={false} aria-label={DEN_SEND_NAME} disabled={busy && !responds} loading={send.isPending}>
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
      log={
        rows.length === 0 ? (
          <MutedLine>{DEN_LOG_EMPTY}</MutedLine>
        ) : (
          <DenTranscript focusKey={focusKey} label={DEN_LOG_NAME} onFocusSettled={(): void => setFocusKey(null)} rows={rows} />
        )
      }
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
          <DenQuestionNote question={question} waitId={answerId} />
          {prompt}
          {busy && !responds ? (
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
