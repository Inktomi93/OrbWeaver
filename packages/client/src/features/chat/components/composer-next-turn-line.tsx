// The line under the composer that says why the room cannot reply: no chat connection set, or a check
// failed (the room's send-availability read, or the host's chat-role read). Owner ruling: the chat page names no
// model or connection, so a room that can reply shows nothing.
// The chat-role read is the host viewer's own, so a member never fires it: the turn runs on the host's
// connection, and the member's own chat binding would name the wrong row.

import type { ChatId } from "@orb/kit/ids";
import { InlineAction } from "@orb/ui/inline-action";
import { Container } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import { skipToken, useQuery } from "@tanstack/react-query";
import type { ReactElement } from "react";
import { roomRosterOptions, useTRPC } from "#data";
import { openConfigTo } from "#state";
import { useCreditConnections } from "../hooks/use-credit-connections.ts";
import type { SendGate } from "../hooks/use-send-availability.ts";
import { Track } from "../lib/chat-track.tsx";
import { lineRefusal, nextTurnLine, nextTurnReadsChatRole } from "../lib/next-turn-line.ts";

export interface ComposerNextTurnLineProps {
  readonly chatId: ChatId;
  /** The room's pre-send verdict (`useSendAvailability()`), shared with the Send gate. */
  readonly availability: Pick<SendGate, "cause" | "failed">;
  /** The line's element id: the composer's disabled controls are described by it while it states the refusal. */
  readonly id: string;
}

// Each refusal's tone: an unset connection warns, a failed read is an error.
const STATE_TONE = {
  unset: "warning",
  failed: "destructive",
} as const;

export function ComposerNextTurnLine({ chatId, availability, id }: ComposerNextTurnLineProps): ReactElement | null {
  const trpc = useTRPC();
  const chat = useQuery(roomRosterOptions(trpc, { chatId }));
  // `null` is the tRPC no-data wire shape (a CT stub yields it): an unknown viewer, never a host.
  const viewerIsHost = chat.data?.viewerIsHost ?? undefined;
  const readsChatRole = nextTurnReadsChatRole(viewerIsHost, availability.cause);
  const resolve = useQuery(trpc.connection.resolveChatCapability.queryOptions(readsChatRole ? undefined : skipToken));
  const connections = useCreditConnections();
  const line = nextTurnLine({
    viewerIsHost,
    availabilityCause: availability.cause,
    availabilityFailed: availability.failed,
    resolved: resolve.data ?? undefined,
    resolveFailed: resolve.isError,
    connections,
  });
  // Naming the connection and model, or checking it, is attribution the chat page does not carry.
  const refusal = lineRefusal(line);
  if (refusal === undefined) {
    return null;
  }
  const { door } = refusal;
  return (
    // The card's own track, so the fill spans the card's width AND the text starts at the card's edge — the
    // horizontal inset rides the paragraph's own padding (which insets its content, not its box), never the
    // container's, or the fill's left edge stops matching the composer's. This line sits below the
    // composer's opaque card, directly on the room's art. The transcript's translucent reading plate has a
    // stated dark-arm hole for a custom pivot palette (D144(d)), so the line takes an opaque fill: `bg-card`'s
    // AA floor holds for every ink it paints. No `rounded-card`: a text
    // backdrop is not a second elevated surface (UI-Density-Law.md §3/§5.1).
    <Track of={Container} track="composer" className="shrink-0" ground="card">
      <Text
        as="p"
        voice="quiet"
        tone={STATE_TONE[refusal.state]}
        className="min-inline-0"
        inset="control"
        cap="prose"
        wrap="word"
        data-slot="composer-next-turn"
        data-unset={refusal.state === "unset" ? "" : undefined}
        data-failed={refusal.state === "failed" ? "" : undefined}
        id={id}
      >
        {refusal.text}
        {door === undefined ? null : (
          <>
            {` ${door.lead} `}
            <InlineAction variant="link" onClick={(): void => openConfigTo("connections", door.sub, door.setting)} step="body" type="button">
              {door.label}
            </InlineAction>
          </>
        )}
      </Text>
    </Track>
  );
}
