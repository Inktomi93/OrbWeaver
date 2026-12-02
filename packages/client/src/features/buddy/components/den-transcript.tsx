// The Den console's transcript (D362, D364, item 4439): what the user said and what the familiar said, as messages, and
// the work between two of them as ONE disclosure row. The collapsed line is the finished count (`3 commands, 1 edit`);
// opening it shows each thought, each call with its ok/failed/refused verdict, the exact command or arguments the call
// ran with, and its whole stored answer — never the JSON the answer arrived in. The row carries a live mark while any of
// its work is still out, and a row holding an unanswered question says it waits for the user instead (4463); the tail of
// the list is the step being generated right now (4437), which disappears when its own stored entry lands.
//
// The rows are the console's whole log, so they ride the house transcript primitive: MessageList owns the scroll, the
// fill and the tail pin, and a disclosure row is a ListRow with an `expand` panel.

import { Row, Stack } from "@orb/ui/layout";
import { ListRow } from "@orb/ui/list-row";
import type { MessageListHandle } from "@orb/ui/message-list";
import { MessageList } from "@orb/ui/message-list";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { useEffect, useRef, useState } from "react";
import {
  BUDDY_NAME,
  BUDDY_YOU,
  DEN_ACTIVITY_LIVE,
  DEN_ACTIVITY_WAITING,
  DEN_CALL_STATUS_WORDS,
  DEN_THINKING_SOURCE,
  DEN_WAITING_ANSWER,
} from "../lib/buddy-copy.ts";
import type { DenActivityItem, DenActivityRow, DenCallPart, DenTranscriptRow } from "../lib/den-transcript.ts";
import { DenProse } from "./den-terminal.tsx";

// The first line a row draws is its label; the panel can add anything to it.
const ESTIMATE_RESTING_PX = 44;
const ESTIMATE_MESSAGE_PX = 96;

function estimateRow(row: DenTranscriptRow | undefined): number {
  return row?.kind === "message" ? ESTIMATE_MESSAGE_PX : ESTIMATE_RESTING_PX;
}

// A label over one exact piece of a call: the command it ran, an argument it took, or a stream of its answer. The text is
// the stored bytes, so line breaks and indentation survive; long tokens wrap instead of scrolling the pane sideways.
function CallPart({ part }: { readonly part: DenCallPart }): ReactElement {
  return (
    <Stack gap="tight">
      <Text voice="kicker" ink="muted">
        {part.label}
      </Text>
      <Text voice="code" whitespace="preWrap" wrap="anywhere">
        {part.text}
      </Text>
    </Stack>
  );
}

// The verdict is the row's own word for how the call ended, in the tone that word means.
const STATUS_TONE = { ok: "success", failed: "destructive", refused: "warning" } as const;

// A host row's level is the tone it prints in, and a message's speaker is the name above it.
const NOTE_TONE = { info: "info", warn: "warning", error: "destructive" } as const;
const SPEAKER_NAMES = { you: BUDDY_YOU, familiar: BUDDY_NAME } as const;

function CallItem({ item }: { readonly item: Extract<DenActivityItem, { readonly kind: "call" }> }): ReactElement {
  return (
    <Stack gap="tight">
      <Row gap="tight" align="center">
        <Text as="span" voice="code">
          {item.name}
        </Text>
        {item.ended === null ? null : (
          <Text as="span" tone={STATUS_TONE[item.ended.status]} voice="gloss">
            {DEN_CALL_STATUS_WORDS[item.ended.status]}
          </Text>
        )}
      </Row>
      {item.arguments.map((part) => (
        <CallPart key={`arg-${part.label}`} part={part} />
      ))}
      {item.ended?.result.map((part) => (
        <CallPart key={`out-${part.label}`} part={part} />
      ))}
    </Stack>
  );
}

function ActivityItemRow({ item }: { readonly item: DenActivityItem }): ReactElement | null {
  switch (item.kind) {
    case "thought":
      return (
        <Stack gap="tight">
          <Text voice="kicker" ink="muted">
            {DEN_THINKING_SOURCE}
          </Text>
          <Text ink="prose">{item.text}</Text>
        </Stack>
      );
    case "call":
      return <CallItem item={item} />;
    case "line":
      return (
        <Text voice="gloss" tone={item.level === "info" ? "info" : "warning"}>
          {item.text}
        </Text>
      );
  }
}

// The row's trailing mark: the person it waits on outranks the live mark, and a finished row carries none.
function rowMarkers(row: DenActivityRow): ReactElement | undefined {
  if (row.waiting) {
    return (
      <Text as="span" voice="kicker" ink="muted">
        {DEN_ACTIVITY_WAITING}
      </Text>
    );
  }
  if (!row.live) {
    return undefined;
  }
  return (
    <Text as="span" voice="kicker" ink="muted">
      {DEN_ACTIVITY_LIVE}
    </Text>
  );
}

function ActivityRow({ row }: { readonly row: DenActivityRow }): ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <ListRow
      title={row.waiting ? DEN_WAITING_ANSWER : row.label}
      markers={rowMarkers(row)}
      expand={{
        open,
        onOpenChange: setOpen,
        panel: (
          <Stack gap="row">
            {row.items.map((item, index) => (
              // The items of one run are append-only: a step's thought and its calls never reorder, and a call's answer
              // only ever lands in the call already there. The index is the item's place in that run.
              // biome-ignore lint/suspicious/noArrayIndexKey: the items of one run are append-only and carry no row-local state.
              <ActivityItemRow key={index} item={item} />
            ))}
          </Stack>
        ),
      }}
    />
  );
}

function MessageRow({ row }: { readonly row: Extract<DenTranscriptRow, { readonly kind: "message" }> }): ReactElement {
  return (
    <Stack gap="tight">
      <Text voice="kicker" ink="muted">
        {SPEAKER_NAMES[row.speaker]}
      </Text>
      {row.prose ? (
        <DenProse text={row.text} />
      ) : (
        <Text whitespace="preWrap" wrap="anywhere">
          {row.text}
        </Text>
      )}
    </Stack>
  );
}

function NoteRow({ row }: { readonly row: Extract<DenTranscriptRow, { readonly kind: "note" }> }): ReactElement {
  return (
    <Stack gap="tight">
      {row.source === undefined ? null : (
        <Text voice="kicker" ink="muted">
          {row.source}
        </Text>
      )}
      <Text voice="gloss" tone={NOTE_TONE[row.level]}>
        {row.text}
      </Text>
      {row.detail === undefined ? null : (
        <Text voice="code" ink="muted" whitespace="preWrap" wrap="anywhere">
          {row.detail}
        </Text>
      )}
    </Stack>
  );
}

function TranscriptRow({ row }: { readonly row: DenTranscriptRow }): ReactElement {
  switch (row.kind) {
    case "message":
      return <MessageRow row={row} />;
    case "note":
      return <NoteRow row={row} />;
    case "activity":
      return <ActivityRow row={row} />;
  }
}

export interface DenTranscriptProps {
  readonly rows: readonly DenTranscriptRow[];
  /** The log's accessible name, which the console's own label owns. */
  readonly label: string;
  /** The row focus returns to once the console has answered from it: the question's own message, by key. */
  readonly focusKey?: string | null;
  /** The focus request is spent: the row took focus, or it left the transcript before it could. */
  readonly onFocusSettled?: (() => void) | undefined;
}

/** The console's log: messages and the work between them, as the Den's transcript primitive draws rows. */
export function DenTranscript({ rows, label, focusKey = null, onFocusSettled }: DenTranscriptProps): ReactElement {
  const list = useRef<MessageListHandle>(null);
  // A tap removes the control that had focus, so the console asks for the question's row instead. The row may not be
  // rendered on the commit that asks (it is virtualized), so the request stays live across transcript changes and is
  // spent on the first one that finds its row; a row gone from the transcript spends it too, never a later focus steal.
  useEffect((): void => {
    if (focusKey === null) {
      return;
    }
    const index = rows.findIndex((row) => row.key === focusKey);
    if (index < 0) {
      onFocusSettled?.();
      return;
    }
    if (list.current?.focusIndex(index) === true) {
      onFocusSettled?.();
    }
  }, [focusKey, rows, onFocusSettled]);
  return (
    <Stack className="relative" minHeight="shrinks" height="fill">
      <MessageList
        ref={list}
        ariaLabel={label}
        items={rows}
        getItemKey={(row): string => row.key}
        estimateSize={(index): number => estimateRow(rows[index])}
        // The log is unbounded, so one row is the tab stop and the arrows move between rows.
        rowNavigation="roving"
        height="fill"
        gapToken="row"
        renderItem={(row): ReactElement => <TranscriptRow row={row} />}
      />
    </Stack>
  );
}
