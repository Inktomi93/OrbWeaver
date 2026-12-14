// The composer's terminal Send/turn-Stop slot, owned by the row-1 `Attach and send` group because it commits
// the composed message or aborts that live turn. Apart from `Composer`, so the
// honest-refusal gate's props (#54) stay with the control they gate. Stop wins while a turn is live; otherwise Send,
// which disables-with-reason when the chat's connection can't serve (`focusableWhenDisabled` -> aria-disabled
// but hoverable). Only the PERSISTENT unavailable gate carries a reason; the transient pending/empty
// disablements do not.
//
// THE UNAVAILABLE REASON HAS ONE HOME (side-eye 2026-09-19). It used to sit in a native `title` AND
// in the tooltip while `aria-label` stayed the constant "Send message" — two homes for one concept, and
// NEITHER reaches a phone: a `title` is invisible on touch and only a description to AT, and Base UI 1.7.0's
// tooltip is `mouseOnly: true` with a `:focus-visible`-gated focus fallback, so a tap opens nothing
// (#863's title-attribute lesson, and the same mechanism `composer-guided-buttons.tsx` documents). The
// `title` is gone; the reason is the control's DESCRIPTION via an `sr-only` line (so AT reads it at rest,
// on any pointer, without displacing the name a voice-control user says), and the SIGHTED touch user reads
// the same string as visible copy under the guided cluster, which renders it once for the whole band. When the
// next-turn line states the refusal, Send is described by that line instead and carries no copy of its own.

import { GlyphButton } from "@orb/ui/glyph-button";
import { Icon, Send, Square } from "@orb/ui/icons";
import { WebSpinner } from "@orb/ui/spinner";
import { Text } from "@orb/ui/text";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@orb/ui/tooltip";
import type { ReactElement } from "react";
import { useId } from "react";
import { testId } from "#lib";
import type { SendRefusal } from "../hooks/use-send-availability.ts";
import { CHAT_SEND_NAME, CHAT_STOP_NAME, CHAT_STOPPING_NAME, chatStopTooltip } from "../lib/chat-surface-names.ts";

export interface ComposerSendControlProps {
  readonly showStop: boolean;
  readonly stopping: boolean;
  readonly onStop: () => void;
  readonly onSend: () => void;
  readonly sendDisabled: boolean;
  readonly sendPending: boolean;
  /** A draft (text or attachments) is waiting: Send takes the accent ink, else it rests muted. */
  readonly hasDraft: boolean;
  readonly availability: SendRefusal;
  /** The id of the element that already states the refusal; Send is described by it and carries no copy. */
  readonly unavailableStatedBy: string | undefined;
}

export function ComposerSendControl(props: ComposerSendControlProps): ReactElement {
  const ownReasonId = useId();
  if (props.showStop) {
    // The tooltip is the name's visible twin, so it names the trigger and describes nothing; it stays reachable
    // while the control is disabled by stopping.
    return (
      <Tooltip describesTrigger={false}>
        <TooltipTrigger
          render={
            <GlyphButton
              type="button"
              variant="outline"
              glyph="lg"
              loading={props.stopping}
              disabled={props.stopping}
              explainsDisabled={true}
              aria-label={props.stopping ? CHAT_STOPPING_NAME : CHAT_STOP_NAME}
              onClick={props.onStop}
              shape="pill"
            >
              {props.stopping ? <WebSpinner size="sm" label={CHAT_STOPPING_NAME} /> : <Icon icon={Square} size="sm" />}
            </GlyphButton>
          }
        />
        <TooltipPopup side="top">{chatStopTooltip(props.stopping)}</TooltipPopup>
      </Tooltip>
    );
  }
  // A draft waiting to send: a compact solid disc at the glyph box (32px; the 44px hit area stays invisible), the
  // messenger convention, without the focal lift: the room's one focal action is not this glyph. With nothing to send
  // the glyph rests muted on no fill.
  const ready = props.hasDraft && !props.sendDisabled;
  const ownReason = props.unavailableStatedBy === undefined ? props.availability.reason : undefined;
  const describedBy = props.unavailableStatedBy ?? (ownReason === undefined ? undefined : ownReasonId);
  // `describesTrigger={false}`: this control already owns the reason's ONE description home (the `sr-only`
  // line below, or the element that states the refusal) and the tooltip is its visible twin. The seal was made to describe every trigger with its
  // own text; taking it here would restore the "two homes for one concept" this control's header records
  // as the defect — and with no reason the tooltip is the bare name "Send message".
  return (
    <Tooltip describesTrigger={false}>
      <TooltipTrigger
        {...(describedBy === undefined ? {} : { "aria-describedby": describedBy })}
        render={
          <GlyphButton
            type="button"
            {...(ready ? ({ focal: false } as const) : ({ variant: "ghost", ink: "muted" } as const))}
            glyph="lg"
            data-testid={testId("composerSend")}
            disabled={props.sendDisabled}
            focusableWhenDisabled={props.availability.unavailable}
            loading={props.sendPending}
            aria-label={CHAT_SEND_NAME}
            onClick={props.onSend}
            shape="pill"
            explainsDisabled={true}
          >
            <Icon icon={Send} size="sm" />
          </GlyphButton>
        }
      />
      <TooltipPopup side="top">{props.availability.reason ?? CHAT_SEND_NAME}</TooltipPopup>
      {ownReason === undefined ? null : (
        <Text as="span" className="sr-only" id={ownReasonId}>
          {ownReason}
        </Text>
      )}
    </Tooltip>
  );
}
