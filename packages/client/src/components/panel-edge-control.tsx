// The one control for a side panel's collapse, drawn at the panel's outer edge. Open, it is the panel's header
// control; closed, it is the slim tab left behind, and the host anchors both states to the same corner so the
// control never moves under the pointer. It names itself with the house verbs ("Hide <noun>" / "Show <noun>"),
// reports its state with `aria-expanded`, and carries a tooltip with the same words.

import { Button } from "@orb/ui/button";
import type { LucideIcon } from "@orb/ui/icons";
import { ArrowLeftFromLine, ArrowLeftToLine, ArrowRightFromLine, ArrowRightToLine, Icon } from "@orb/ui/icons";
import { Row } from "@orb/ui/layout";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@orb/ui/tooltip";
import type { ReactElement, Ref } from "react";
import { panelEdgeName } from "#lib";

const PANEL_EDGE_SIDES = ["start", "end"] as const;
/** Which edge of the screen a panel sits against. */
export type PanelEdgeSide = (typeof PANEL_EDGE_SIDES)[number];

export interface PanelEdgeControlProps {
  /** Whether the panel is showing. */
  readonly expanded: boolean;
  /** What the panel is, in the words of its verbs: "sidecar panels" reads "Hide sidecar panels". */
  readonly noun: string;
  /** Which edge of the screen the panel sits against. The glyph's bar is that edge: hide points into it, show out of it. */
  readonly edge: PanelEdgeSide;
  /** What the panel holds, drawn beside the arrow so this control reads apart from another edge control on the same side. */
  readonly mark?: LucideIcon;
  /** The panel element this control shows and hides. */
  readonly controls?: string;
  readonly onToggle: () => void;
  /** The host's durable focus-return target: it hands focus back here after a sheet closes. */
  readonly focusReturnMarker?: string;
  /** The host's handle for handing focus back after a close it ran itself (Escape, an outside click). */
  readonly ref?: Ref<HTMLButtonElement>;
}

// Edge glyphs, not chevrons: a bare chevron reads as the transcript's own Previous/Next variant control.
const GLYPHS = {
  end: { hide: ArrowRightToLine, show: ArrowLeftFromLine },
  start: { hide: ArrowLeftToLine, show: ArrowRightFromLine },
} as const;

export function PanelEdgeControl({ expanded, noun, edge, mark, controls, onToggle, focusReturnMarker, ref }: PanelEdgeControlProps): ReactElement {
  const label = panelEdgeName(noun, expanded);
  const arrow = expanded ? GLYPHS[edge].hide : GLYPHS[edge].show;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            aria-controls={controls}
            aria-expanded={expanded}
            aria-label={label}
            data-expanded={expanded ? "true" : "false"}
            data-focus-return-marker={focusReturnMarker}
            data-slot="panel-edge-control"
            variant={expanded ? "ghost" : "outline"}
            onClick={onToggle}
            ref={ref}
            size="sm"
            square={true}
            type="button"
          >
            {mark === undefined ? (
              <Icon icon={arrow} size="sm" />
            ) : (
              <Row align="center" gap="tight">
                <Icon icon={mark} size="xs" />
                <Icon icon={arrow} size="xs" />
              </Row>
            )}
          </Button>
        }
      />
      <TooltipPopup side={edge === "end" ? "left" : "right"}>{label}</TooltipPopup>
    </Tooltip>
  );
}
