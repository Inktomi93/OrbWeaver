// The context-boundary divider, apart from message-row-parts — one renderer,
// one consumer (message-row.tsx). Everything else about the row stays in message-row-parts.
import { Row } from "@orb/ui/layout";
import { Separator } from "@orb/ui/separator";
import { Text } from "@orb/ui/text";
import type { ReactNode } from "react";
import { Fragment } from "react";
import { contextDividerText } from "../lib/chat-surface-names.ts";
import { CompactSummaryPeek } from "./compact-summary-peek.tsx";

export function renderContextBoundaryDivider(show: boolean, budgetSegments: readonly string[] = [], compactSummary?: string | null | undefined): ReactNode {
  if (!show) {
    return null;
  }
  const compacted = compactSummary !== null && compactSummary !== undefined && compactSummary.length > 0;
  const words = [contextDividerText(compacted), ...budgetSegments];
  const runs = words.map((word, index) => ({ word, text: index < words.length - 1 ? `${word} ·` : word }));
  return (
    <Row gap="field" align="center" data-slot="context-boundary-divider" width="full">
      <Separator grow={true} tone="primary" />
      {/* The divider NAMES a region of the transcript ("everything below is in context") — the `kicker`
          voice, which is exactly the caps-micro-with-a-hairline shape this line was already assembling by
          hand. The noun is COMPACTION, never memory: compaction writes `chats.compactSummary`, its own
          summary — the Memory plane is a different subsystem (vocab repair, 2026-08-02). */}
      {/* On the reading plate (D144(b)): the line crosses the room's background art, and the numbers on it must read
          at AA whatever part of the photo sits behind them. The hairlines meet the plate, not the text. */}
      <Row gap="field" align="center" plate="island" paddingInline="tight">
        {/* One run per segment, so a phone's narrow line breaks between segments and never inside one. Each separator
            trails the segment it follows, so no line starts with one. */}
        <Text voice="kicker" ink="inherit">
          {runs.map(({ word, text }, index) => (
            <Fragment key={word}>
              {index === 0 ? null : " "}
              <Text as="span" ink="inherit" voice="kicker" whitespace="nowrap">
                {text}
              </Text>
            </Fragment>
          ))}
        </Text>
        {compacted ? <CompactSummaryPeek summary={compactSummary} /> : null}
      </Row>
      <Separator grow={true} tone="primary" />
    </Row>
  );
}
