// RailButton — one rail affordance for BOTH regimes (the merged desktop icon button + mobile tab, after
// the §E-3 single-DOM cutover). One <button> carrying an icon + a label: shell.css shows the label under
// the icon on the mobile bottom bar and hides it on the desktop icon column (the tooltip carries it there
// instead). `aria-label` is the accessible name in BOTH regimes — the desktop label is `display:none`, so
// it contributes nothing to the name, and it never conflicts with the visible mobile label (same string).
// Visual states live in shell.css keyed off `.shell-rail-button` + `data-active`/`data-modal-open`/`data-mobile`, not inline
// utilities. Button's inset focus recipe keeps the keyboard ring inside the rail's scrollport,
// including coarse-pointer controls that fill its width; an outer offset ring would be clipped.

import { Button } from "@orb/ui/button";
import type { LucideIcon } from "@orb/ui/icons";
import { Icon } from "@orb/ui/icons";
import { IndicatorDot } from "@orb/ui/indicator-dot";
import { GRADIENT_RING_PIGMENT } from "@orb/ui/lib";
import { Text } from "@orb/ui/text";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@orb/ui/tooltip";
import type { ReactElement, ReactNode } from "react";
import type { MobileCuration, ModalSlotId, RailMark, RailStatus } from "#state";
import { useModalTrigger } from "../hooks/use-modal-trigger.ts";
import { SHELL_ACCENT_TONE } from "../lib/shell-accent.ts";

export type RailButtonProps = {
  readonly label: string;
  readonly icon: LucideIcon;
  readonly onClick: () => void;
  /** The entry's mobile fate — `"sheet"` entries are `display:none` on the mobile bar (folded into the
   *  You sheet); `"tab"` entries stay. Desktop shows every entry regardless. Defaults to `"sheet"`. */
  readonly mobile?: MobileCuration;
  /** The mobile-only "You" overflow tab — `display:none` on the desktop icon column, shown on the bar. */
  readonly mobileOnly?: boolean;
  /** An optional signal riding the control — the You tab's unread count for the widgets its sheet hosts
   *  (`sheetOverflowChrome`). Rendered inside the button beside the icon, exactly where the desktop bell
   *  puts its own badge. */
  readonly badge?: ReactNode;
  /** Ids of the nodes that SPEAK this control's badge — the tab's accessible DESCRIPTION (#1129). `aria-label`
   *  is this button's whole name, so a count rendered inside it is invisible to name computation and its
   *  `role="status"` announcement is unrecoverable once it has been made; an id reference carries the count
   *  into what the control says about itself WITHOUT the count leaving the per-entry hook that owns it. A
   *  space-separated list; ids with no node are ignored, so a gated or zero-count entry contributes nothing. */
  readonly describedById?: string;
  /** A section's live state: its mark rides the badge slot and its name replaces `label` as the accessible name. */
  readonly status?: RailStatus;
} & (
  | {
      /** The registry-owned modal this affordance opens, when it is a modal trigger. Its open state follows the
       *  store (`useModalTrigger`), never `aria-current`: a modal is not a page. */
      readonly modalId?: ModalSlotId;
      readonly active?: false;
    }
  | {
      readonly modalId?: never;
      /** Active (current section) — Ember tint + `aria-current="page"`. Modal/footer triggers pass `false`. */
      readonly active?: boolean;
    }
);

/** A section's mark: the attention dot the notification signal wears, or the same dot breathing while work runs. The
 *  state is in the button's name, so the mark is hidden from the accessibility tree. */
export function RailStatusMark({ mark }: { readonly mark: RailMark }): ReactElement {
  return <IndicatorDot aria-hidden={true} pulse={mark === "busy"} tone={mark === "busy" ? "neutral" : "primary"} variant="solid" />;
}

export function RailButton({
  label,
  icon,
  active = false,
  onClick,
  mobile = "sheet",
  mobileOnly = false,
  badge,
  describedById,
  status,
  modalId,
}: RailButtonProps): ReactElement {
  const modal = useModalTrigger(modalId);
  return (
    <Tooltip disableHoverablePopup={true}>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            // The active cell stamps the shell accent, whose roles rail.css paints; a button's own stamp would
            // otherwise reset the rail's ancestor scope to neutral. An open trigger wears it only on the phone bar,
            // the one place its sheet leaves it in view; a desktop modal's trigger keeps its rest paint.
            tone={active || (modal.open && mobileOnly) ? SHELL_ACCENT_TONE : undefined}
            square={true}
            aria-label={status?.name ?? label}
            aria-describedby={describedById === undefined || describedById === "" ? undefined : describedById}
            aria-current={active ? "page" : undefined}
            data-active={active ? "" : undefined}
            {...modal.attributes}
            data-mobile={mobile}
            data-modal-trigger={modalId}
            data-rail-mobile-only={mobileOnly ? "" : undefined}
            className="shell-rail-button"
            data-pigment={GRADIENT_RING_PIGMENT}
            focusRing="inset"
            onClick={onClick}
          >
            <Icon icon={icon} size="sm" />
            {status === undefined || status.mark === null ? null : <RailStatusMark mark={status.mark} />}
            {badge}
            {/* `label` (13px), not `micro` (10.5px): this string is the PRIMARY name of a primary-nav
                control on the phone bar, and `micro` is the ramp's kicker/gloss step — a caps section
                name or a quiet second line, never a control's own name. 10.5px also sits under the
                design-audit interactive-text floor (11px, `undersized-ui-text` ×4 on the home route at
                coarse pointer, issue #86 lead 3), and the ramp has no step between the two (D5 refused an
                11px step). `ink="inherit"` keeps the muted and active colors that the shell owns while the voice sets the type. */}
            <Text as="span" className="shell-rail-button-label" voice="label" ink="inherit">
              {label}
            </Text>
          </Button>
        }
      />
      <TooltipPopup passThrough={true} side="right">
        {label}
      </TooltipPopup>
    </Tooltip>
  );
}
