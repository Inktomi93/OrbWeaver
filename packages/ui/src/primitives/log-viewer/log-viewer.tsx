import type { ReactElement, ReactNode, UIEvent } from "react";
import { useLayoutEffect, useRef, useState } from "react";
import type { VariantProps } from "tailwind-variants";
import { cn, prefersReducedMotionNow } from "#lib";
import { Button } from "#primitives/button";
import { CopyButtonFallback, CopyButtonRoot, CopyButtonStatus, CopyButtonSubject, CopyButtonTrigger } from "#primitives/copy-button";
import { CircleAlert, Icon, Info, TriangleAlert } from "#primitives/icons";
import type { MessageListHandle } from "#primitives/message-list";
import { MessageList } from "#primitives/message-list";
import { Text } from "#primitives/text";
import type { Tone } from "#tokens";
import { LENGTH_BASE_PX } from "#tokens";
import { LOG_FOLD_LINES, LOG_FOLD_NAME, logUnfoldName, UNNAMED_LOG_NAME } from "./log-viewer-names.ts";
import { logViewerBoxVariants, logViewerVariants } from "./variants.ts";

const LOG_LINE_LEVELS = ["info", "warn", "error"] as const;
export type LogLineLevel = (typeof LOG_LINE_LEVELS)[number];

const LEVEL_GLYPH: Record<LogLineLevel, typeof Info> = {
  info: Info,
  warn: TriangleAlert,
  error: CircleAlert,
};

// The glyph doubles as the accessible name for the level (Icon's `label` prop) — a second,
// non-visual signal alongside the intent-token color for the "never color alone" contract.
const LEVEL_LABEL: Record<LogLineLevel, string> = {
  info: "Info",
  warn: "Warning",
  error: "Error",
};

/** Who wrote a line, and the tone their name takes. */
export interface LogLineSpeaker {
  readonly label: string;
  readonly tone: Tone;
}

/**
 * A single log line: a plain string (unleveled, the common case) or the object form. The object form adds a `level`
 * treatment, and a console's columns: `at` (when, as the caller formats it), `speaker` and `source` (a quiet gloss after
 * the text, such as where a line came from). Arrays may freely mix both forms.
 */
export type LogLine =
  | string
  | {
      readonly text: string;
      readonly level?: LogLineLevel;
      readonly at?: string;
      readonly speaker?: LogLineSpeaker;
      readonly source?: string;
      /** Output, not prose: a tool's result, a stream or a check's output. Past `LOG_FOLD_LINES` it folds behind a
       *  control that shows the rest. */
      readonly fold?: boolean;
      /** A speaker's prose, drawn by the viewer's `prose` renderer when its surface hands one in. */
      readonly prose?: boolean;
    };

// The copied text keeps every column a reader saw, in reading order.
function textOf(line: LogLine): string {
  if (typeof line === "string") {
    return line;
  }
  const head = [line.at, line.speaker?.label].filter((part) => part !== undefined).join(" ");
  const body = line.source === undefined ? line.text : `${line.text} · ${line.source}`;
  return head === "" ? body : `${head} ${body}`;
}

function levelOf(line: LogLine): LogLineLevel | undefined {
  return typeof line === "string" ? undefined : line.level;
}

// Above this many visible lines, the line region virtualizes instead of mapping every line to a
// plain `<div>`; a typical short log stays on the plain path and skips the bounded-height requirement.
const VIRTUALIZE_THRESHOLD = 200;

// A single line's box is the root's `leading-label-relaxed` line height. A guess off by even 4px moved the reader's
// lines after every scroll that revealed rows, as each one measured and virtual-core corrected scrollTop.
const ESTIMATED_LINE_HEIGHT_PX = LENGTH_BASE_PX["leading.label-relaxed"];

/** How a surface draws a prose line's text, such as through the markdown renderer. */
export type LogProseRenderer = (text: string) => ReactNode;

interface LogLineRowProps {
  readonly line: LogLine;
  readonly slots: ReturnType<typeof logViewerVariants>;
  readonly prose: LogProseRenderer | undefined;
}

// An output line past the fold shows its first lines and a control for the rest, as a coding agent's console folds a long
// tool result. The copy control still copies every line.
function FoldedText({ text, slots }: { readonly text: string; readonly slots: ReturnType<typeof logViewerVariants> }): ReactNode {
  const [open, setOpen] = useState(false);
  const lines = text.split("\n");
  if (lines.length <= LOG_FOLD_LINES) {
    return text;
  }
  return (
    <>
      {open ? text : lines.slice(0, LOG_FOLD_LINES).join("\n")}
      <span className={slots.fold()}>
        <Button size="chip" variant="ghost" aria-expanded={open} onClick={(): void => setOpen(!open)} data-slot="log-viewer-fold">
          {open ? LOG_FOLD_NAME : logUnfoldName(lines.length)}
        </Button>
      </span>
    </>
  );
}

/** One rendered line — shared by the plain and virtualized paths so the markup lives once. */
function LogLineRow({ line, slots, prose }: LogLineRowProps): ReactElement {
  const level = levelOf(line);
  if (typeof line === "string") {
    return (
      <div data-log-line="" data-slot="log-viewer-line" className={slots.line()}>
        <span className={slots.text()}>{line}</span>
      </div>
    );
  }
  const spoken = line.speaker !== undefined;
  let text: ReactNode = line.text;
  if (line.prose === true && prose !== undefined) {
    text = prose(line.text);
  } else if (line.fold === true) {
    text = <FoldedText text={line.text} slots={slots} />;
  }
  return (
    <div data-log-line="" data-level={level} data-slot="log-viewer-line" className={slots.line({ level, spoken })}>
      {level === undefined ? null : (
        <Icon icon={LEVEL_GLYPH[level]} size="sm" label={LEVEL_LABEL[level]} className={slots.glyph()} data-slot="log-viewer-glyph" />
      )}
      {line.at === undefined ? null : (
        <Text as="span" voice="datumMono" className={slots.at()} data-slot="log-viewer-at">
          {line.at}
        </Text>
      )}
      {line.speaker === undefined ? null : (
        <Text as="span" voice="code" tone={line.speaker.tone} className={slots.speaker()} data-slot="log-viewer-speaker">
          {line.speaker.label}
        </Text>
      )}
      <span className={slots.text({ spoken })}>
        {text}
        {line.source === undefined ? null : (
          <Text as="span" voice="datumMono" data-slot="log-viewer-source">
            {` · ${line.source}`}
          </Text>
        )}
      </span>
    </div>
  );
}

// Slack absorbing sub-pixel scroll rounding so a reader exactly at bottom isn't read as "scrolled up".
const NEAR_BOTTOM_SLACK_PX = 4;

// Tail threshold for the virtualized path — recomputed from the raw scroll node's live geometry
// rather than the virtualizer's own isAtEnd(), so it never depends on virtual-core's internal offset
// being flushed first.
const VIRTUAL_TAIL_SLACK_PX = 80;

// A log that states no subject keeps the generic pair with UNNAMED_LOG_NAME; one that does is named by it.
const UNNAMED_LOG_SUBJECT = "log";

export interface LogViewerProps extends VariantProps<typeof logViewerBoxVariants> {
  readonly lines: readonly LogLine[];
  /** Cap the rendered window to the most recent N lines — a display cap; the caller owns the full log. */
  readonly maxLines?: number;
  /** What the log holds. It names the copy control `Copy <what>` and the log region itself, so two logs on one
   *  surface name their own. Without it the control reads `Copy log` and the region `Log entries`. */
  readonly what?: string;
  /** Where a log opens: at its newest line (a live log, the default), or at its first (a finished list read from the top). */
  readonly start?: "head" | "tail";
  /** Keep each entry on one line and scroll sideways to read a long one, rather than wrapping it. */
  readonly nowrap?: boolean;
  /** How a line marked `prose` draws its text. Without it a prose line is plain text. */
  readonly prose?: LogProseRenderer;
  readonly className?: string;
}

/**
 * LogViewer — a read-only monospace line panel. PIN-not-yank autoscroll on append (never yanks a
 * reader who scrolled up to read history), a copy-to-clipboard affordance, and a `level`
 * glyph+intent-token pair per line (never color alone). Virtualizes above `VIRTUALIZE_THRESHOLD`
 * lines via `message-list`, which then requires a bounded height on `className` (e.g. `h-(--height-scroll-md)`).
 */
export function LogViewer({ lines, maxLines, maxHeight, frame, fill, what, start = "tail", nowrap = false, prose, className }: LogViewerProps): ReactElement {
  const logName = what ?? UNNAMED_LOG_NAME;
  const scrollRef = useRef<HTMLDivElement | null>(null);
  // Updated only from a real scroll event, never from the autoscroll effect — reflects "was the
  // reader at the bottom before this append". Starts true: an empty/short log begins pinned.
  const isNearBottomRef = useRef(true);
  const visible = maxLines === undefined ? lines : lines.slice(-maxLines);
  const slots = logViewerVariants({ nowrap });
  const shouldVirtualize = visible.length >= VIRTUALIZE_THRESHOLD;
  // Offset by how far a sliding `maxLines` window has moved, so a line's key stays stable across
  // its whole life instead of misattributing to a plain visible-index as the window slides.
  const keyOffset = lines.length - visible.length;

  const listHandleRef = useRef<MessageListHandle | null>(null);
  // Mirrors isNearBottomRef for the virtualized path — updated only from a real scroll.
  const wasAtEndRef = useRef(true);
  const virtualScrollNodeRef = useRef<HTMLDivElement | null>(null);
  // Computes tail-proximity from the scroll node's live geometry rather than the virtualizer's own
  // isAtEnd(), which reads its own cached offset and can race a sibling scroll listener, wrongly
  // reading a reader who just scrolled up as "at the tail" and yanking them on the next append.
  const handleVirtualScrollRef = useRef((): void => {
    const node = virtualScrollNodeRef.current;
    wasAtEndRef.current = node === null || node.scrollHeight - node.scrollTop - node.clientHeight <= VIRTUAL_TAIL_SLACK_PX;
  });

  // Removes from the prior node first so a node swap never double-binds.
  const registerVirtualScrollNode = (node: HTMLDivElement | null): void => {
    const previous = virtualScrollNodeRef.current;
    if (previous !== null) {
      previous.removeEventListener("scroll", handleVirtualScrollRef.current);
    }
    virtualScrollNodeRef.current = node;
    if (node !== null) {
      node.addEventListener("scroll", handleVirtualScrollRef.current, { passive: true });
    }
  };

  // Content signature (length + last line) so the effect below fires on real content change, not
  // every re-render, without a dependency array (its body doesn't reference these directly).
  const lastLine = visible.at(-1);
  const contentSignature = `${visible.length}:${lastLine === undefined ? "" : textOf(lastLine)}`;
  const previousSignatureRef = useRef<string | null>(null);

  // PIN-not-yank autoscroll: only re-scrolls when the reader was already at/near the bottom.
  // Virtualized path also drives scrollToEnd() explicitly for a maxLines ring buffer, whose
  // constant count never re-triggers message-list's own followOnAppend.
  useLayoutEffect(() => {
    if (previousSignatureRef.current === contentSignature) {
      return;
    }
    previousSignatureRef.current = contentSignature;
    if (start === "head") {
      return;
    }
    if (shouldVirtualize) {
      if (wasAtEndRef.current) {
        listHandleRef.current?.scrollToEnd();
      }
      return;
    }
    const el = scrollRef.current;
    if (el === null || !isNearBottomRef.current) {
      return;
    }
    el.scrollTo({ top: el.scrollHeight, behavior: prefersReducedMotionNow() ? "auto" : "smooth" });
  });

  // The virtualized list scrolls itself to its end on mount; a log that opens at its head is moved back before it paints.
  useLayoutEffect(() => {
    if (start === "head" && virtualScrollNodeRef.current !== null) {
      virtualScrollNodeRef.current.scrollTop = 0;
    }
  }, [start]);

  const handleScroll = (event: UIEvent<HTMLDivElement>): void => {
    const el = event.currentTarget;
    isNearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= NEAR_BOTTOM_SLACK_PX;
  };

  return (
    // A failed copy's field takes the BODY's place, not a line in the toolbar: the root clips to its own
    // height, so a field added to the fixed toolbar would push the body out of view and be cut off itself.
    <CopyButtonRoot
      className={cn(slots.root(), logViewerBoxVariants({ maxHeight, frame, fill, className }))}
      data-slot="log-viewer-root"
      text={visible.map(textOf).join("\n")}
      what={what ?? UNNAMED_LOG_SUBJECT}
    >
      <div className={slots.toolbar()} data-slot="log-viewer-toolbar">
        {/* Status first: the toolbar is end-aligned, so its text grows leftward and the button never moves. */}
        <CopyButtonStatus />
        <CopyButtonTrigger iconOnly={true} variant="ghost" />
      </div>
      <CopyButtonSubject>
        {shouldVirtualize ? (
          // message-list already owns the scroll container + the role="log"/live-region pair (its liveness
          // is the TAIL ROW — announce.ts), so this is NOT wrapped in a second role="log" div. The plain
          // arm below keeps its container-level `aria-live`: it is append-only and mounts no history.
          <MessageList
            ref={listHandleRef}
            ariaLabel={logName}
            items={visible}
            getItemKey={(_line, index): number => keyOffset + index}
            estimateSize={(): number => ESTIMATED_LINE_HEIGHT_PX}
            renderItem={(line): ReactElement => <LogLineRow line={line} slots={slots} prose={prose} />}
            scrollContainerRef={registerVirtualScrollNode}
            // This component owns its own pin-not-yank logic above; opt out of message-list's built-in
            // tail-follow so the two don't both drive the scroll.
            followTail={false}
            className={slots.scroll()}
          />
        ) : (
          <div
            ref={scrollRef}
            role="log"
            aria-label={logName}
            aria-live="polite"
            // biome-ignore lint/a11y/noNoninteractiveTabindex: WCAG 2.1.1 keyboard-scrollable overflow region — tabIndex=0 makes arrow/Page-key scrolling reachable without a mouse; not an accidental tab-stop.
            tabIndex={0} // eslint-disable-line jsx-a11y/no-noninteractive-tabindex -- same justification as the biome-ignore above
            onScroll={handleScroll}
            className={slots.scroll()}
            data-slot="log-viewer-scroll"
          >
            {visible.map((line, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: line rows contain controlled text/glyphs only; the sliding window carries no row-local state or actions.
              <LogLineRow key={index} line={line} slots={slots} prose={prose} />
            ))}
          </div>
        )}
      </CopyButtonSubject>
      <CopyButtonFallback className={slots.fallback()} />
    </CopyButtonRoot>
  );
}
