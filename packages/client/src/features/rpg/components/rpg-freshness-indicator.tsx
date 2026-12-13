// The takeover's STATE-FRESHNESS indicator (an owner ruling:
// a post-commit round's transient lag is ACCEPTED as long as an indicator surfaces it — visibility doctrine
// applied to freshness; nothing silently pretends the tracker is live when it isn't). A pure, calm hint —
// TEXT is the datum (the tracker-kit a11y model: the animated pulse is aria-hidden, the accessible content
// is the label), never a banner.
//
// IT READS WHAT THE CONNECTION DOES, NOT THE KNOB (D112 (4)). Keying on the game's `extractionMode` would claim
// "Live" for every `folded` game, including the ones that cannot fold (a wire that goes mute when tools ride it
// — the local-engine fold guard; a wire with no terminal channel at all), while the post-commit round ran behind.
// It reads `RpgGameView.effectiveDelivery` — what the room's connection ACTUALLY does with the knob, derived server-side
// off the same capability resolve the gather gates its pre-commit mount on. The three honest arms:
//   • folded     — the character turn co-emitted its own state, so by the time the reply exists the state is in
//     hand and the flush is a DB write ⇒ a minimal "Live" affordance (never a fake lag label — the owner
//     ruling's explicit floor). `pending` is ignored here: there is no extraction window to wait on.
//   • tool-round — a dedicated post-commit model call writes this beat's state AFTER the character turn commits,
//     so briefly the panel still shows the previous recorded state. Idle ⇒ "Last recorded beat"; a live turn
//     or tracker refetch opens that window ⇒ "Updating…". `fallbackReason` decides only the HINT: a host who picked the
//     two-call arm gets the plain explanation, a folded game that was downgraded gets told WHY.
//   • none       — the connection has no model write path at all, so no vehicle runs and neither label is true.
//     This renders NOTHING: the band's Read-only pill is the honest word there, and a freshness claim beside it
//     would be the same class of lie this file exists to kill.
//
// RESIDUAL (documented, not hidden): the `no-terminal-channel` arm — a fold that was eligible and failed at
// runtime (an unbuildable mount, a hook miss) — is only knowable after a turn completes and is not persisted, so
// a room in that state still reads "Live" here while its `rpg.extraction.path` WARN carries the truth. Surfacing
// a guess would trade one lie for another; closing it needs a durable last-turn-delivery source.

import type { RpgDeliveryPath, RpgEffectiveDelivery, RpgFoldFallbackReason } from "@orb/contracts/rpg";
import { Badge } from "@orb/ui/badge";
import { HintTrigger } from "@orb/ui/hint-trigger";
import { Clock, History, Icon } from "@orb/ui/icons";
import { Text } from "@orb/ui/text";
import type { ReactElement } from "react";

export interface RpgFreshnessIndicatorProps {
  /** What the room's delivery knob RESOLVES to (never the bare knob, which overclaims "Live"). */
  readonly delivery: RpgEffectiveDelivery;
  /** The post-commit state-round window is open (a character turn is live) — the panel is about to change.
   *  Ignored on the folded path. */
  readonly pending: boolean;
}

/** Does this path land its state WITH the turn (no post-commit model call)? A mapped Record over the closed
 *  delivery axis, so a new path member cannot inherit another's freshness claim by accident. */
const LIVE_AT_COMMIT: Readonly<Record<RpgDeliveryPath, boolean>> = { folded: true, "tool-round": false, none: false };

/** WHY this room is rounding, in host words — keyed over the total fallback vocabulary so a new cause cannot
 *  ship without its explanation. `null` = the host asked for the two-call arm; nothing was downgraded. */
const ROUNDING_REASON: Readonly<Record<RpgFoldFallbackReason, string>> = {
  "local-engine-fold-guard": "This room's model goes silent when it's asked to record state inside the reply, so a second pass does it after the turn instead.",
  "no-terminal-channel": "This room's model can't record state inside the reply, so a second pass does it after the turn instead.",
  "no-terminal-calls": "The reply skipped its state bookkeeping, so a second pass records the beat instead.",
  // A HOST-fixable cause, unlike the three above: the model and the room are fine, an installed
  // contributor claimed a tool name this room's bookkeeping needs. Said in host words, without naming the
  // collided tools (the server log owns that detail; a name here would read as a setting the host can edit).
  "terminal-declaration-collided": "Another tool in this room claimed a name the state bookkeeping needs, so a second pass records the beat instead.",
  "terminal-tools-withheld": "This connection can't take the state tools as they are written, so a second pass records the beat instead.",
};
const HOST_CHOSE_ROUNDING = "A dedicated pass records each beat's state after the turn commits. The delivery model you picked.";
// The host picked "Structured reply" on the Game tab and this room's model can't give one. Independent of the
// rounding reason above, so a folded room whose model can neither fold nor give a structured reply states both.
const STRUCTURED_UNAVAILABLE_REASON =
  "This game asks for a structured reply, but this room's model can't give one, so a pass after the turn records state with tool calls instead.";

/** The calm freshness hint — one soft pill whose label IS the accessible datum. `null` when nothing delivers
 *  state at all (the Read-only pill speaks for that room; two contradictory pills is the lie, not the fix). */
export function RpgFreshnessIndicator({ delivery, pending }: RpgFreshnessIndicatorProps): ReactElement | null {
  if (delivery.path === "none") {
    return null;
  }
  if (LIVE_AT_COMMIT[delivery.path]) {
    // Current-beat fresh at commit — a minimal honest "Live" affordance (never a fake lag label).
    return (
      <>
        <Badge tone="success" size="sm" data-slot="rpg-freshness">
          <Icon icon={Clock} size="xs" />
          <Text as="span" voice="gloss" ink="inherit">
            Live
          </Text>
        </Badge>
        <HintTrigger className="" hint="The reply records its own state. The panel is current with this beat." subject="the panel's freshness" />
      </>
    );
  }
  const why = [
    delivery.fallbackReason === null ? HOST_CHOSE_ROUNDING : ROUNDING_REASON[delivery.fallbackReason],
    ...(delivery.structuredUnavailable ? [STRUCTURED_UNAVAILABLE_REASON] : []),
  ].join(" ");
  if (pending) {
    // The window between the turn committing and the state round landing — this beat's state is being
    // written by a second model call. The pulse is decorative (aria-hidden); the label is the datum.
    return (
      <>
        <Badge size="sm" data-slot="rpg-freshness">
          {/* Icon is decorative by default (no `label` ⇒ aria-hidden); the pulse is purely visual. */}
          <Icon icon={History} pulse={true} size="xs" />
          <Text as="span" voice="gloss" ink="inherit">
            Updating…
          </Text>
        </Badge>
        <HintTrigger className="" hint={`Writing this beat's state now: the panel refreshes when it lands. ${why}`} subject="the panel's freshness" />
      </>
    );
  }
  // Idle means only that no write/refetch is in flight. "Last recorded" stays honest if a provider pass failed:
  // the panel is the most recently persisted state, which is not necessarily the latest narrative beat.
  return (
    <>
      <Badge size="sm" data-slot="rpg-freshness">
        <Icon icon={History} size="xs" />
        <Text as="span" voice="gloss" ink="inherit">
          Last recorded beat
        </Text>
      </Badge>
      <HintTrigger className="" hint={`Showing the latest game state successfully recorded. ${why}`} subject="the panel's freshness" />
    </>
  );
}
