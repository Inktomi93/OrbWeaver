// Metadata is data-only, outside prose; creation time sits beside the speaker, while showModelIcon credit and actions belong in the reveal cluster.
// Cache economics and the modality split follow showTokenCount; TTFT follows showGenerationTimer; the recorded cost follows
// showGenerationCost. Absent data and disabled toggles add no empty metadata row.
// Never infer an outcome notice from finish reason or edits; only persisted receipts speak: the output-cap receipt explains continuation beyond the requested limit, the stored reader stop marks a reply the reader stopped, and the phrase ban's cut counts say it reshaped the reply. Every member reads the counts; the phrases stay in the host's wire record.

import type { MessageView } from "@orb/contracts/chat";
import type { AppearanceSettings } from "@orb/contracts/settings";
import { CopyButton } from "@orb/ui/copy-button";
import { InlineAction } from "@orb/ui/inline-action";
import { Row } from "@orb/ui/layout";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";
import { Fragment, useState } from "react";
import { cacheTokensLabel, markEstimate, timeLib } from "#lib";
import { durationLabel, genDurationLabel } from "../lib/gen-duration.ts";
import { costLabel, messageNumberLabel, modalitySplitLabel, readerStoppedReply } from "../lib/message-readout.ts";
import {
  MESSAGE_REQUEST_ID_COPY_SUBJECT,
  MESSAGE_REQUEST_ID_FIELD_NAME,
  MESSAGE_RESPONSE_ID_COPY_SUBJECT,
  MESSAGE_RESPONSE_ID_FIELD_NAME,
  messageRequestIdLabel,
  messageResponseIdLabel,
  messageWordCutsLabel,
} from "../lib/message-readout-names.ts";
import { MESSAGE_STOPPED_MARK, messageRateLimitLabel } from "../lib/transcript-copy.ts";
import { VariantWireViewer } from "./variant-wire-viewer.tsx";

export type MessageMetadataVisibility = Pick<
  AppearanceSettings,
  "showTimestamps" | "showMessageId" | "showModelIcon" | "showTokenCount" | "showGenerationTimer" | "showGenerationCost"
>;

export interface MessageMetadataRowProps {
  readonly message: MessageView;
  readonly visibility: MessageMetadataVisibility;
  /** The skin seats the message number beside the portrait, so the row leaves it out. */
  readonly numberSeated?: boolean;
  /** The host's count of cuts opens the record of what the reply sent, where the phrases are; a member reads only the count. */
  readonly viewerIsHost?: boolean | undefined;
}

/** The message timestamp as quiet inline micro-mono text (D66 P5) — rendered beside the speaker name in
 *  the name row, not in the metadata footer. Null when `showTimestamps` is off, so the name row shows
 *  nothing extra. Keeps the `message-metadata-timestamp` slot (rule 0.7). */
export function MessageTimestamp({ message, show }: { readonly message: MessageView; readonly show: boolean }): ReactElement | null {
  if (!show) {
    return null;
  }
  return (
    // The stamp keeps "AM" with its time while it fits; `wrap="anywhere"` lets it break inside when the name row is narrower than the stamp itself.
    <Text as="span" ink="muted" voice="code" wrap="anywhere" data-slot="message-metadata-timestamp">
      {timeLib.formatTime(message.createdAt)}
    </Text>
  );
}

/** The message number as a quiet metadata datum. It sits in the metadata row, or under a welded portrait when the skin
 *  says so (`RowSkin.numberPlacement`). */
export function MessageNumber({ label }: { readonly label: string }): ReactElement {
  return (
    <Text as="span" ink="muted" voice="code" data-slot="message-metadata-id" width="full" textAlign="center" wrap="anywhere">
      {label}
    </Text>
  );
}

/** The token count shown per message — output tokens (the generated length, ST parity) falling back
 *  to input tokens when a variant has no output (never fabricates a sum that double-counts a resend). */
function tokenCount(message: MessageView): number | null {
  return message.tokensOut ?? message.tokensIn ?? null;
}

/** A quiet muted-mono metadata datum (the P5 voice). These are machine facts about the row, never the reply
 *  you came to read, so they take the `code` voice in the muted tone (and are NOT the `datum` voice,
 *  despite being numbers). */
function metadatum(slot: string, text: string): ReactElement {
  return (
    <Text as="span" ink="muted" voice="code" data-slot={slot}>
      {text}
    </Text>
  );
}

function numberDatum(message: MessageView, shown: boolean): readonly ReactElement[] {
  const number = shown ? messageNumberLabel(message) : null;
  return number === null ? [] : [<Fragment key="id">{metadatum("message-metadata-id", number)}</Fragment>];
}

/** The provider's response id, the handle a vendor support ticket asks for, beside the message number and under the same toggle.
 *  A reply the provider never answered (a greeting, a user line) has none. */
function responseIdDatum(message: MessageView): readonly ReactElement[] {
  const { generationId } = message;
  if (generationId === null) {
    return [];
  }
  return [
    <CopyButton
      key="response-id"
      fieldName={MESSAGE_RESPONSE_ID_FIELD_NAME}
      iconOnly={true}
      layout="inline"
      quiet={true}
      text={generationId}
      what={MESSAGE_RESPONSE_ID_COPY_SUBJECT}
      variant="ghost"
    >
      {metadatum("message-metadata-response-id", messageResponseIdLabel(generationId))}
    </CopyButton>,
  ];
}

/** The request ids the provider's response headers named, beside the response id and under the same toggle. A server that
 *  sends the same id under two listed headers shows it once. */
function requestIdData(message: MessageView): readonly ReactElement[] {
  const ids = new Set(Object.values(message.requestIds ?? {}));
  return [...ids].map((requestId) => (
    <CopyButton
      key={`request-id-${requestId}`}
      fieldName={MESSAGE_REQUEST_ID_FIELD_NAME}
      iconOnly={true}
      layout="inline"
      quiet={true}
      text={requestId}
      what={MESSAGE_REQUEST_ID_COPY_SUBJECT}
      variant="ghost"
    >
      {metadatum("message-metadata-request-id", messageRequestIdLabel(requestId))}
    </CopyButton>
  ));
}

/** Essential provenance like the cap receipt: a reply that drew a provider rate-limit warning says so, with the reset
 *  moment when the provider reported one, so a throttled connection explains itself where it happened. */
function rateLimitDatum(message: MessageView): readonly ReactElement[] {
  const { rateLimit } = message;
  if (rateLimit === null) {
    return [];
  }
  const resetAt = rateLimit.resetsAt === null ? null : timeLib.formatDateTime(rateLimit.resetsAt);
  return [<Fragment key="rate-limit">{metadatum("message-metadata-rate-limit", messageRateLimitLabel(rateLimit.status, resetAt))}</Fragment>];
}

/** The token count, then what explains it. Cache economics and the modality split each gate on presence: a backend that
 *  reported no cache columns or no split adds nothing, and a turn that neither read nor wrote cache states no economics. */
function tokenData(message: MessageView): readonly ReactElement[] {
  const items: ReactElement[] = [];
  const tokens = tokenCount(message);
  if (tokens !== null && message.tokenProvenance !== "unrecorded") {
    items.push(
      <Fragment key="tokens">{metadatum("message-metadata-tokens", markEstimate(`${tokens} tok`, message.tokenProvenance === "estimated"))}</Fragment>,
    );
  }
  const cacheLabel = cacheTokensLabel(message.cacheReadTokens, message.cacheWriteTokens);
  if (cacheLabel !== null) {
    items.push(<Fragment key="cache">{metadatum("message-metadata-cache", cacheLabel)}</Fragment>);
  }
  const splitLabel = modalitySplitLabel(message.modalitySplit);
  if (splitLabel !== null) {
    items.push(<Fragment key="modality-split">{metadatum("message-metadata-modality-split", splitLabel)}</Fragment>);
  }
  return items;
}

/** The cost the swipe recorded or why it has none, then the on-demand settled-cost readout, whose paid fetch fires only on the user's reveal
 *  click. The slot gate is the readout's OWN predicate rather than a second spelling of it: the provider's response id
 *  rides every hosted wire, so an id check would push an item whose child renders null, a `·` with nothing after it. */
function costData(message: MessageView): readonly ReactElement[] {
  const items: ReactElement[] = [];
  const recorded = costLabel(message);
  if (recorded !== null) {
    items.push(<Fragment key="recorded-cost">{metadatum("message-metadata-recorded-cost", recorded)}</Fragment>);
  }
  return items;
}

/** The opt-in per-message metadata row. Renders nothing when every gated datum is absent (a draft
 *  greeting row, or every toggle off) — never an empty `<Row>` shell. Timestamps are handled by
 *  `MessageTimestamp` in the name row, not here. */
export function MessageMetadataRow({ message, visibility, numberSeated = false, viewerIsHost = false }: MessageMetadataRowProps): ReactElement | null {
  const [cutsOpen, setCutsOpen] = useState(false);
  const items: ReactElement[] = [];

  // Essential provenance on every chat style, never gated by a metadata toggle: without it a reply cut mid-sentence reads as a failure.
  if (readerStoppedReply(message)) {
    items.push(<Fragment key="stopped">{metadatum("message-metadata-stopped", MESSAGE_STOPPED_MARK)}</Fragment>);
  }

  // Essential provenance, not an appearance preference: the persisted output number can exceed the
  // requested cap because the reply was continued after reaching it, by the runtime or by a continue. State that distinction
  // wherever the selected swipe carries the provider receipt, even when optional metadata is hidden.
  if (message.outputCapReached) {
    items.push(
      <Fragment key="output-cap">
        {metadatum("message-metadata-output-cap", "Output cap reached; this reply was continued beyond the requested limit.")}
      </Fragment>,
    );
  }

  items.push(...rateLimitDatum(message));

  // Essential provenance too: without it a reply the phrase ban reshaped reads like any other, so the ban looks idle.
  const cutLabel = messageWordCutsLabel(message.wordCuts);
  if (cutLabel !== null) {
    items.push(
      <Fragment key="word-cuts">
        {viewerIsHost ? (
          <InlineAction data-slot="message-metadata-word-cuts" onClick={(): void => setCutsOpen(true)} step="label" type="button" variant="link">
            {cutLabel}
          </InlineAction>
        ) : (
          metadatum("message-metadata-word-cuts", cutLabel)
        )}
      </Fragment>,
    );
  }

  if (visibility.showTokenCount) {
    items.push(...tokenData(message));
  }
  items.push(...numberDatum(message, visibility.showMessageId && !numberSeated));
  if (visibility.showMessageId) {
    items.push(...responseIdDatum(message));
    items.push(...requestIdData(message));
  }
  const genLabel = visibility.showGenerationTimer ? genDurationLabel(message.genStartedAt, message.genFinishedAt) : null;
  if (genLabel !== null) {
    items.push(<Fragment key="gen-duration">{metadatum("message-metadata-gen-duration", genLabel)}</Fragment>);
  }
  // Time to FIRST token, beside the duration and in the same `durationLabel` shape. It is the half
  // of the timer a reader actually feels (how long the reply sat blank), and it is recorded per variant.
  if (visibility.showGenerationTimer && message.ttftMs !== null) {
    items.push(<Fragment key="ttft">{metadatum("message-metadata-ttft", `${durationLabel(message.ttftMs)} to first token`)}</Fragment>);
  }
  if (visibility.showGenerationCost) {
    items.push(...costData(message));
  }

  if (items.length === 0) {
    return null;
  }
  return (
    // Below the bubble in every skin, outside any fill, so over a wallpaper it takes the chrome plate.
    // A datum wraps whole: no glyph sits between them, because a separator at a wrap would end one line or start the next.
    <Row gap="row" align="center" data-slot="message-metadata-row" plate="chrome" wrap={true}>
      {items}
      {cutsOpen ? (
        <VariantWireViewer chatId={message.chatId} onOpenChange={setCutsOpen} open={cutsOpen} revealCuts={true} variantId={message.selectedVariantId} />
      ) : null}
    </Row>
  );
}
