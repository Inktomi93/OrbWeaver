import type { CardSpanOrigin } from "@orb/kit/content";
import type { ReactElement, ReactNode } from "react";
import { useId, useRef, useState } from "react";
import type { FrameFloorFault } from "#lib";
import { cn } from "#lib";
import { Button } from "#primitives/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "#primitives/collapsible";
import { Dialog, DialogClose, DialogPopup, DialogTitle } from "#primitives/dialog";
import { ChevronDown, ChevronUp, Code, Expand, Icon, X } from "#primitives/icons";
import { Tooltip, TooltipPopup, TooltipTrigger } from "#primitives/tooltip";
import { SandboxFrame, useSandboxTheme } from "../sandbox-frame/index.ts";
import { IMMERSIVE_CARD_LABELS } from "./control-labels.ts";
import { immersiveCardVariants } from "./variants.ts";

// The inline render height — mirrors the SandboxFrame default; the expand affordance is the "see it big"
// path, so the inline card stays a bounded strip in the transcript (and the collapse affordance takes it
// down to the bare title bar).
const DEFAULT_HEIGHT_PX = 320;

const UNTITLED_LABEL = "Immersive card";

export interface ImmersiveCardProps {
  /** The card's stored source — the fence body / detected block, handed to the sandbox verbatim. */
  readonly html: string;
  readonly css?: string | undefined;
  /** The `:::card title="…"` label — the chrome + lightbox label; absent renders the untitled label. */
  readonly title?: string | undefined;
  /** §4.8 provenance: `lenient` cards mark their chrome so an implicit wrap is visibly explainable. */
  readonly origin?: CardSpanOrigin | undefined;
  /** The row's resolved external-media verdict — forwarded to the sandbox CSP. Default false (fail closed). */
  readonly allowExternalMedia?: boolean | undefined;
  /** The ROUTED card-frame URL minted for these exact bytes (`SandboxFrame.src`). Absent ⇒ the srcdoc floor.
   *  Resolved by the CLIENT feature, never here: `@orb/ui` performs no I/O, and the mint is a server call. */
  readonly frameSrc?: string | undefined;
  /** What stands in the body while the routed frame is on the way: before `frameSrc` arrives, and after it until the
   *  frame reports its first height (`SandboxFrame.pending`). Absent ⇒ no wait: the srcdoc floor draws at once, and a
   *  routed frame shows from its first byte. The caller passes it only while its mint is pending or routed. */
  readonly pending?: ReactNode;
  /** `SandboxFrame.onLink`, with the app-side element of the arm that raised it, for focus to return to. */
  readonly onLink?: ((url: string, landing: HTMLElement | null) => void) | undefined;
  /** `SandboxFrame.onMissing`: the routed frame loaded the server's miss notice. */
  readonly onMissing?: (() => void) | undefined;
  /** `SandboxFrame.onFloor`: a frame fell to its floor. The caller drops `frameSrc`, so the inline card and the
   *  fullscreen view both draw the floor rather than the address that failed. */
  readonly onFloor?: ((fault: FrameFloorFault) => void) | undefined;
  /** The card's state line (D375): drawn under the header and above the body, so a reader meets it before the floor
   *  it explains, and named as the card's description. */
  readonly notice?: ReactNode;
  readonly heightPx?: number | undefined;
  readonly className?: string | undefined;
}

interface CardBodyProps {
  /** Fill the parent (the lightbox arm) instead of the fixed inline height. */
  readonly fill: boolean;
  readonly showRaw: boolean;
  readonly html: string;
  readonly css: string | undefined;
  readonly themeTokens: Readonly<Record<string, string>>;
  readonly styleTokens: Readonly<Record<string, string>>;
  readonly fontFamily: string | undefined;
  readonly label: string;
  readonly heightPx: number;
  readonly allowExternalMedia: boolean;
  readonly frameSrc: string | undefined;
  readonly pending: ReactNode;
  readonly onLink: ((url: string) => void) | undefined;
  readonly onMissing: (() => void) | undefined;
  readonly onFloor: ((fault: FrameFloorFault) => void) | undefined;
}

// The frame's optional callbacks, spread so an absent one stays absent.
function frameCallbacks(
  onLink: ((url: string) => void) | undefined,
  onMissing: (() => void) | undefined,
  onFloor: ((fault: FrameFloorFault) => void) | undefined,
): {
  readonly onLink?: (url: string) => void;
  readonly onMissing?: () => void;
  readonly onFloor?: (fault: FrameFloorFault) => void;
} {
  return {
    ...(onLink === undefined ? {} : { onLink }),
    ...(onMissing === undefined ? {} : { onMissing }),
    ...(onFloor === undefined ? {} : { onFloor }),
  };
}

/** The card's content pane: the sandboxed render, or (view-raw) the exact stored source as a code echo. */
function CardBody({
  fill,
  showRaw,
  html,
  css,
  themeTokens,
  styleTokens,
  fontFamily,
  label,
  heightPx,
  allowExternalMedia,
  frameSrc,
  pending,
  onLink,
  onMissing,
  onFloor,
}: CardBodyProps): ReactElement {
  const slots = immersiveCardVariants();
  if (showRaw) {
    return (
      <pre
        className={cn(slots.pre(), fill ? "flex-1 min-block-0" : undefined)}
        style={fill ? undefined : { height: `${heightPx}px` }}
        data-slot="immersive-card-raw"
      >
        {html}
      </pre>
    );
  }
  // The mint is still answering: the stand-in holds the body, never the floor, which would draw at the default height
  // and then be replaced by the routed frame.
  if (frameSrc === undefined && pending !== undefined) {
    return <>{pending}</>;
  }
  return (
    <SandboxFrame
      html={html}
      {...(css === undefined ? {} : { css })}
      themeTokens={themeTokens}
      styleTokens={styleTokens}
      {...(fontFamily === undefined ? {} : { fontFamily })}
      title={label}
      allowExternalMedia={allowExternalMedia}
      {...(frameSrc === undefined ? {} : { src: frameSrc })}
      {...frameCallbacks(onLink, onMissing, onFloor)}
      // The lightbox's parent owns its height, so it takes no veil (`SandboxFrame` types `pending` out of `fill`): it
      // opens on a card the inline arm already drew, with the same handle.
      {...(fill ? { fill: true } : { heightPx, ...(pending === undefined ? {} : { pending }) })}
      className={fill ? "flex-1 rounded-card border border-border bg-card inline-full min-block-0" : "rounded-none border-0 bg-card inline-full"}
    />
  );
}

/**
 * `<ImmersiveCard>` — the tierB card LIFECYCLE chrome: the inline sandbox with a header
 * band, a COLLAPSE disclosure down to the bare title bar (the "formed-collapsed" state — RV-1: a card
 * a reader is done with stops eating the transcript), a VIEW-RAW toggle (the exact stored source in a code
 * view — the in-lore "read the code the character wrote" arm and the lenient-wrap safety valve), and an
 * EXPAND affordance (a dialog lightbox at full shell size, labelled by the card title). The security
 * boundary is entirely `SandboxFrame`'s (one sandbox home); this component is chrome + state only.
 *
 * Collapse is PER-VIEWER CLIENT state, like the raw/lightbox toggles beside it: a fresh render of the row
 * is born open, so the keep-last-X wire rules and the forming-card placeholder are untouched by it.
 */
export function ImmersiveCard({
  html,
  css,
  title,
  origin,
  allowExternalMedia = false,
  frameSrc,
  pending,
  onLink,
  onMissing,
  onFloor,
  notice,
  heightPx = DEFAULT_HEIGHT_PX,
  className,
}: ImmersiveCardProps): ReactElement {
  const noticeId = useId();
  const [showRaw, setShowRaw] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [open, setOpen] = useState(true);
  // Where focus returns after a link the frame raised: the card's own stop in the app, or the fullscreen view's, never
  // the frame, whose focus gate would send focus that came back into it away as unasked.
  const inlineLanding = useRef<HTMLDivElement>(null);
  const lightboxLanding = useRef<HTMLDivElement>(null);
  const slots = immersiveCardVariants();
  const label = title !== undefined && title !== "" ? title : UNTITLED_LABEL;
  // The sandboxed iframe can't resolve the app's `var(--token)` cascade, so the base body rule is fed
  // CONCRETE theme-resolved surface/text/font values (recolors live on a theme switch).
  const { themeTokens, cardStyleTokens: styleTokens, fontFamily } = useSandboxTheme();
  const bodyProps = { showRaw, html, css, themeTokens, styleTokens, fontFamily, label, heightPx, allowExternalMedia, frameSrc, pending, onMissing, onFloor };
  const inlineLink =
    onLink === undefined
      ? undefined
      : (url: string): void => {
          onLink(url, inlineLanding.current);
        };
  const lightboxLink =
    onLink === undefined
      ? undefined
      : (url: string): void => {
          onLink(url, lightboxLanding.current);
        };

  const rawLabel = showRaw ? IMMERSIVE_CARD_LABELS.renderedCard : IMMERSIVE_CARD_LABELS.rawSource;
  // Each icon-only control keeps its pointer hint as a Tooltip; the text repeats the aria-label, so the seal does not
  // announce it a second time.
  const rawToggle = (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button variant="ghost" square={true} aria-pressed={showRaw} aria-label={rawLabel} onClick={(): void => setShowRaw((v: boolean): boolean => !v)} />
        }
      >
        <Icon icon={Code} size="sm" />
      </TooltipTrigger>
      <TooltipPopup>{rawLabel}</TooltipPopup>
    </Tooltip>
  );

  return (
    <Collapsible
      ref={inlineLanding}
      tabIndex={-1}
      open={open}
      onOpenChange={setOpen}
      className={slots.root({ className })}
      data-slot="immersive-card"
      data-origin={origin}
      aria-describedby={notice === undefined ? undefined : noticeId}
    >
      <div className={slots.header()} data-slot="immersive-card-header">
        <span className={slots.title()} data-slot="immersive-card-title">
          ✦ {label}
        </span>
        {origin === "lenient" ? (
          <span className={slots.origin()} data-slot="immersive-card-origin">
            auto
            <span className={slots.originNote()}>, rendered from raw HTML in the message</span>
          </span>
        ) : null}
        {/* View-raw acts on the inline BODY, so it is inapplicable while the card is collapsed to its title
            bar (applicability-omit, never a disabled twin). The lightbox has its own copy. */}
        {open ? rawToggle : null}
        {/* "Open card fullscreen", NOT "Expand card" (side-eye 2026-08-16 ARIA rider). This opens a LIGHTBOX
            dialog; the control immediately to its right is the accordion disclosure, named "Collapse card".
            As a pair the two old names read as one expand/collapse toggle, so a reader navigating by name
            had no way to know one of them leaves the page's flow entirely. The name now states the
            DESTINATION, which is also what §13.10 N4 asks of a verb name. */}
        <Tooltip>
          <TooltipTrigger
            render={<Button variant="ghost" square={true} aria-label={IMMERSIVE_CARD_LABELS.fullscreen} onClick={(): void => setExpanded(true)} />}
          >
            <Icon icon={Expand} size="sm" />
          </TooltipTrigger>
          <TooltipPopup>{IMMERSIVE_CARD_LABELS.fullscreen}</TooltipPopup>
        </Tooltip>
        {/* The disclosure — Base UI owns `aria-expanded`/`aria-controls` + the keyboard; the chrome stays the
            header's uniform ghost icon button (`chevron={false}` — this IS the chevron). */}
        <Tooltip>
          <TooltipTrigger
            render={
              <CollapsibleTrigger
                chevron={false}
                render={<Button variant="ghost" square={true} aria-label={open ? IMMERSIVE_CARD_LABELS.collapse : IMMERSIVE_CARD_LABELS.expand} />}
                data-slot="immersive-card-collapse"
              />
            }
          >
            <Icon icon={open ? ChevronUp : ChevronDown} size="sm" />
          </TooltipTrigger>
          <TooltipPopup>{open ? IMMERSIVE_CARD_LABELS.collapse : IMMERSIVE_CARD_LABELS.expand}</TooltipPopup>
        </Tooltip>
      </div>
      {notice === undefined ? null : (
        <div id={noticeId} className={slots.notice()} data-slot="immersive-card-notice">
          {notice}
        </div>
      )}
      <CollapsiblePanel data-slot="immersive-card-panel">
        <CardBody fill={false} {...bodyProps} onLink={inlineLink} />
      </CollapsiblePanel>
      <Dialog open={expanded} onOpenChange={setExpanded}>
        <DialogPopup size="xl" className="gap-row">
          <div className={slots.lightboxHeader()} data-slot="immersive-card-lightbox-header">
            <DialogTitle className={slots.lightboxTitle()}>{label}</DialogTitle>
            {rawToggle}
            <DialogClose render={<Button variant="ghost" square={true} aria-label={IMMERSIVE_CARD_LABELS.closeFullscreen} />}>
              <Icon icon={X} size="sm" />
            </DialogClose>
          </div>
          <div ref={lightboxLanding} tabIndex={-1} className={slots.lightboxBody()} data-slot="immersive-card-lightbox-body">
            <CardBody fill={true} {...bodyProps} onLink={lightboxLink} />
          </div>
        </DialogPopup>
      </Dialog>
    </Collapsible>
  );
}
