// One run of a styled reply drawn in ONE routed card frame (D354): a display script's own markup made this row
// styled, and the row's tier is the sandboxed one, so the reply renders with its own CSS behind the frame's
// boundary. Nothing styled reaches the main document.
//
// THE ONE IMPORTER of `@orb/ui/frame-markdown` (policy `ui-frame-markdown-frame-only`), whose output keeps raw HTML
// unsanitized: the body below is rendered to a string for the frame document and never mounted in this one.
//
// THE FRAME DRAWS ONLY ON THE ROUTED DELIVERY. While the frame document builds and the mint is pending, the run shows
// `held`: its prose, with every HTML block a forming chip that carries none of the template's bytes. When the frame
// cannot come (no room, or a frame fault: a refused mint, a handle lost twice, a frame fallen to its floor for taking
// the reader's focus or for a document that loaded and never reported), it shows the inert `fallback`, and under a
// fault the frame's error state naming its class (D375), so a reply never goes plain in silence. The srcdoc floor is script-dead, so it could neither measure the reply's height nor hand
// a link to the host, and a reply must not become a clipped box with dead links. Once routed, the frame loads with no height or paint behind the held run, and replaces
// it only when its document reports its first height, so the reader never sees an empty frame while it loads, however
// long that takes. The run takes the whole measure in every state
// (FILLS_MEASURE): the frame's document cannot size the bubble around it, and a body that hugged its text would make
// the swap a width jump.
//
// A link clicked inside the frame opens only through the shared confirm (`packages/client/src/components/framed-link-confirm.tsx`), the one a
// framed card uses too; focus returns to this run's own stop.
//
// A HANDLE THAT IS GONE (expired, or evicted under store pressure) loads the server's miss notice, which says so.
// The frame then mints again once (`useCardFrame`); a second miss renders the inert fallback and the lost handle's
// error state, never the miss notice in place of the reply.
//
// A FORMING frame draws one complete panel of a reply still streaming (`forming-panel.tsx`). Its mint asks for the
// forming cap, so the server builds it static with no external media whatever the speaker's step (D354): its scripts
// start only in the settled reply's frame, so it raises no script or media notice of its own.

import { CARD_FRAME_OPEN_PANELS_ATTRIBUTE, cardFrameOpenPanelsValue, readCardFramePanels } from "@orb/kit/card-frame";
import type { FrameStyleSheet } from "@orb/kit/content";
import type { CharacterId } from "@orb/kit/ids";
import type { FrameFault } from "@orb/ui/frame-fault";
import { FrameMarkdown, useFrameDocument } from "@orb/ui/frame-markdown";
import { Stack } from "@orb/ui/layout";
import { FILLS_MEASURE } from "@orb/ui/lib";
import { holdsExternalMedia, holdsScript, resolveFrameReplyLook, SandboxFrame, useSandboxTheme } from "@orb/ui/sandbox-frame";
import { ThemeScope } from "@orb/ui/theme-scope";
import type { ReactElement, ReactNode, RefObject } from "react";
import { useEffect, useId, useRef, useState } from "react";
import { FrameFaultNotice, useFramedLinkConfirm, useReportFrameTrust } from "#components";
import { readFramePanels, rememberFramePanels, useCardFrame } from "#data";
import { logFrameDegrades, logFrameFault } from "#lib";
import { REPLY_FRAME_UNNAMED_TITLE } from "../lib/reply-frame-names.ts";
import type { FrameReplySegment, ReplyRunStyles } from "../lib/reply-parts.ts";
import type { CardOrigin } from "./card-block.tsx";
import { HoldsRowDraw } from "./row-handover.tsx";

export interface ReplyFrameProps {
  readonly segments: readonly FrameReplySegment[];
  /** The stylesheets of the reply's other frame runs, which this run's document carries too. */
  readonly styles: ReplyRunStyles;
  readonly colorQuotes: boolean;
  /** The room and speaker the reply was written in: the mint's policy selector. Absent ⇒ no frame, the fallback. */
  readonly cardOrigin: CardOrigin | undefined;
  /** The frame's accessible name: the speaking character's name. */
  readonly speakerName: string | undefined;
  /** The run while its frame is on the way: its prose, with each HTML block held as a forming chip. */
  readonly held: ReactNode;
  /** The inert rendering of the same run, shown whenever the frame cannot draw it. */
  readonly fallback: ReactNode;
  /** A panel of a reply still streaming, minted under the forming cap. Absent ⇒ a settled run's frame. */
  readonly forming?: boolean | undefined;
}

const BUBBLE_SLOT = "message-bubble";

function bodySegment(segment: FrameReplySegment, index: number, colorQuotes: boolean): ReactElement {
  if (segment.kind === "card") {
    // biome-ignore lint/security/noDangerouslySetInnerHtml: static markup for the sandboxed frame document only; this tree is rendered to a string, never mounted.
    return <div key={index} dangerouslySetInnerHTML={{ __html: segment.html }} />; // ast-grep-ignore: tsx-dangerously-set-html -- the same verified case as the Biome line above.
  }
  const markdown = <FrameMarkdown colorQuotes={colorQuotes}>{segment.markdown}</FrameMarkdown>;
  return segment.tokens === undefined ? (
    <div key={index}>{markdown}</div>
  ) : (
    <ThemeScope key={index} tokens={segment.tokens}>
      {markdown}
    </ThemeScope>
  );
}

// The reply's other runs' stylesheets, each a bare style element: one applies wherever it sits and needs no box, so
// nothing the reply's CSS does to a box can show it. Only the text and `media` are carried (`frameStyleElements`).
// THE TEXT CAN HOLD NO CLOSE HTML READS: the reader ends a body at the first `</style` HTML would end it at, so a
// carried copy can never end its element early and let what follows run in another run's document.
function runStyles(sheets: readonly FrameStyleSheet[], side: string): readonly ReactElement[] {
  return sheets.map((sheet, index) => (
    // biome-ignore lint/security/noDangerouslySetInnerHtml: the same reply's own stylesheet text, for the sandboxed frame document only; this tree is rendered to a string, never mounted.
    <style key={`${side}-${String(index)}`} media={sheet.media} dangerouslySetInnerHTML={{ __html: sheet.css }} /> // ast-grep-ignore: tsx-dangerously-set-html -- the same verified case as the Biome line above.
  ));
}

// The frame document's body: the bubble slot the transcript's reading typography keys on, then each run in order,
// between the stylesheets of the reply's runs before and after this one.
function replyBody(segments: readonly FrameReplySegment[], styles: ReplyRunStyles, colorQuotes: boolean): ReactElement {
  return (
    <div data-slot={BUBBLE_SLOT} data-frame-reply="">
      {runStyles(styles.sheets.slice(0, styles.own.start), "before")}
      <Stack gap="row">{segments.map((segment, index) => bodySegment(segment, index, colorQuotes))}</Stack>
      {runStyles(styles.sheets.slice(styles.own.end), "after")}
    </div>
  );
}

// Which body the run shows: the frame, the held run while the frame is on the way, or the inert run when it cannot come.
const DELIVERIES = ["routed", "held", "fallback"] as const;
type Delivery = (typeof DELIVERIES)[number];

function deliveryOf(input: { readonly routed: boolean; readonly framedable: boolean; readonly fault: FrameFault | undefined }): Delivery {
  if (input.routed) {
    return "routed";
  }
  return !input.framedable || input.fault !== undefined ? "fallback" : "held";
}

// The open panels a run's next document restores: read once per frame (its origin and its bytes), so a toggle the reader
// makes is kept for a later mount and never re-mints the frame on show. A run with no origin mints no frame.
function useRestoredPanels(origin: CardOrigin | undefined, bytes: string): readonly number[] | undefined {
  const read = (): readonly number[] | undefined => (origin === undefined ? undefined : readFramePanels(origin, bytes));
  const [restored, setRestored] = useState(() => ({ chatId: origin?.chatId, characterId: origin?.characterId, bytes, panels: read() }));
  if (restored.chatId !== origin?.chatId || restored.characterId !== origin?.characterId || restored.bytes !== bytes) {
    const next = { chatId: origin?.chatId, characterId: origin?.characterId, bytes, panels: read() };
    setRestored(next);
    return next.panels;
  }
  return restored.panels;
}

// A run's built document: its markup and the look read off the page for it.
interface BuiltReply {
  readonly html: string;
  readonly look: ReturnType<typeof resolveFrameReplyLook>;
}

// A run's frame document, built off the render path. The builder and the look read return what they decided; the
// client logs the fault and the degrades (D375).
function useReplyDocument({
  segments,
  styles,
  colorQuotes,
  sandbox,
  host,
}: Pick<ReplyFrameProps, "segments" | "styles" | "colorQuotes"> & {
  readonly sandbox: ReturnType<typeof useSandboxTheme>;
  readonly host: RefObject<HTMLDivElement | null>;
}): ReturnType<typeof useFrameDocument<BuiltReply | undefined>> {
  // The sandbox theme is in the key, so a theme flip, a custom theme or a text scale reads the page's look again.
  const framed = useFrameDocument(
    JSON.stringify([segments, styles, colorQuotes, sandbox]),
    () => replyBody(segments, styles, colorQuotes),
    (html): BuiltReply | undefined => {
      if (host.current === null) {
        return undefined;
      }
      const look = resolveFrameReplyLook(host.current, html);
      logFrameDegrades(look.degrades);
      return { html, look };
    },
  );
  const fault = framed.state === "failed" ? framed.fault : undefined;
  useEffect(() => {
    if (fault !== undefined) {
      logFrameFault("reply", fault);
    }
  }, [fault]);
  return framed;
}

// The other characters whose room sheets the run carries: the speaker's own sheets need no second read of its grant.
function carriedAuthors(styles: ReplyRunStyles, cardOrigin: CardOrigin | undefined): readonly CharacterId[] {
  return styles.authors.filter((author) => author !== cardOrigin?.characterId);
}

// The mint for a built run: its bytes, the viewer's sandbox slice, the panels a reader left open, the forming cap, and
// the authors whose sheets it carries, each of whose media grants narrows the frame's.
function frameRequest(input: {
  readonly cardOrigin: CardOrigin | undefined;
  readonly built: BuiltReply | undefined;
  readonly sandbox: ReturnType<typeof useSandboxTheme>;
  readonly restoredPanels: readonly number[] | undefined;
  readonly forming: boolean;
  readonly carriedFrom: readonly CharacterId[];
}): Parameters<typeof useCardFrame>[0] {
  const { cardOrigin, built, sandbox, restoredPanels, forming, carriedFrom } = input;
  if (cardOrigin === undefined || built === undefined) {
    return undefined;
  }
  return {
    ...cardOrigin,
    html: built.html,
    css: built.look.css,
    // The frame's base rule paints from the sandbox slice, which the page's own token set does not name.
    themeTokens: { ...built.look.themeTokens, ...sandbox.themeTokens },
    styleTokens: sandbox.styleTokens,
    fontFamily: sandbox.fontFamily,
    rootAttributes:
      restoredPanels === undefined
        ? built.look.rootAttributes
        : { ...built.look.rootAttributes, [CARD_FRAME_OPEN_PANELS_ATTRIBUTE]: cardFrameOpenPanelsValue(restoredPanels) },
    ...(forming ? { forming: true } : {}),
    ...(carriedFrom.length === 0 ? {} : { carriedFrom: [...carriedFrom] }),
  };
}

export function ReplyFrame({ segments, styles, colorQuotes, cardOrigin, speakerName, held, fallback, forming = false }: ReplyFrameProps): ReactElement {
  const host = useRef<HTMLDivElement>(null);
  const sandbox = useSandboxTheme();
  const panelsBytes = JSON.stringify([segments, styles]);
  const restoredPanels = useRestoredPanels(cardOrigin, panelsBytes);
  const framed = useReplyDocument({ segments, styles, colorQuotes, sandbox, host });
  const documentFault = framed.state === "failed" ? framed.fault : undefined;
  const noticeId = useId();
  const built = framed.state === "ready" ? framed.value : undefined;
  const carriedFrom = carriedAuthors(styles, cardOrigin);
  const frame = useCardFrame(frameRequest({ cardOrigin, built, sandbox, restoredPanels, forming, carriedFrom }), "reply");
  const { mint } = frame;
  // The document's own fault comes first: a document that never built never minted.
  const mintFault = mint.state === "faulted" ? mint.fault : undefined;
  const fault = documentFault ?? mintFault;
  // A document that failed sent no mint, so a mint's retry is the only one.
  const retry = mint.state === "faulted" ? mint.retry : undefined;
  const delivery = deliveryOf({ routed: mint.state === "routed", framedable: cardOrigin !== undefined, fault });
  // A run that lost its frame says so; a forming panel does not, because its settled row says it.
  const faulted = delivery === "fallback" && fault !== undefined && !forming;
  // The held run is the one stand-in: while it shows, the settled row's hand-over waits (`row-handover.tsx`).
  const holding = <HoldsRowDraw>{held}</HoldsRowDraw>;
  const unframed = delivery === "held" ? holding : fallback;
  const links = useFramedLinkConfirm();
  // A routed settled run tells the row's one trust notice what its grant held back; a forming panel says nothing,
  // because its settled row says it.
  useReportFrameTrust(
    mint.state !== "routed" || built === undefined || cardOrigin === undefined || forming
      ? undefined
      : {
          chatId: cardOrigin.chatId,
          characterId: cardOrigin.characterId,
          carriedFrom,
          granted: mint.granted,
          needsScripts: holdsScript(built.html),
          needsMedia: holdsExternalMedia(built.html, built.look.css),
        },
  );

  return (
    <Stack ref={host} {...FILLS_MEASURE} tabIndex={-1} data-slot="reply-frame" data-delivery={delivery} aria-describedby={faulted ? noticeId : undefined}>
      {mint.state === "routed" ? (
        <SandboxFrame
          src={mint.url}
          html=""
          title={speakerName === undefined || speakerName === "" ? REPLY_FRAME_UNNAMED_TITLE : speakerName}
          holds="reply"
          onLink={(url): void => {
            links.requestLink(url, host.current);
          }}
          onMissing={frame.onMissing}
          onHostMessage={(data): void => {
            // SandboxFrame proved the sender is this frame's window; the parse bounds what the report may say.
            const panels = readCardFramePanels(data);
            if (panels !== undefined && cardOrigin !== undefined) {
              rememberFramePanels(cardOrigin, panelsBytes, panels);
            }
          }}
          pending={holding}
          onFloor={frame.giveUp}
        />
      ) : (
        unframed
      )}
      {links.confirm}
      {faulted ? <FrameFaultNotice kind="reply" fault={fault} onRetry={retry} id={noticeId} /> : null}
    </Stack>
  );
}
