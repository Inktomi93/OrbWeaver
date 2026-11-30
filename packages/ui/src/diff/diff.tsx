// Consumers: the refinery review surfaces (accept-review.tsx and context-tabs.tsx) and the buddy's approval screen.
// A line wraps anywhere it must: a manifest written on one line has no space to break at, and a phone-width pane would
// otherwise clip it.
import type { Change } from "diff";
import { diffChars, diffLines, diffWords } from "diff";
import type { ReactElement } from "react";
import { diffSegmentVariants } from "./variants.ts";

const DIFF_MODES = ["chars", "words", "lines"] as const;
type DiffMode = (typeof DIFF_MODES)[number];
const SEGMENT_KINDS = ["added", "removed", "unchanged"] as const;
type SegmentKind = (typeof SEGMENT_KINDS)[number];

const DIFF_BY_MODE: Record<DiffMode, (before: string, after: string) => Change[]> = {
  chars: diffChars,
  words: diffWords,
  lines: diffLines,
};

function kindOf(change: Change): SegmentKind {
  if (change.added) {
    return "added";
  }
  if (change.removed) {
    return "removed";
  }
  return "unchanged";
}

export interface DiffViewProps {
  readonly before: string;
  readonly after: string;
  /** @defaultValue "chars" */
  readonly mode?: DiffMode;
}

/** The jsdiff seal — renders the before/after change stream as inline segments. */
export function DiffView({ before, after, mode = "chars" }: DiffViewProps): ReactElement {
  const changes = DIFF_BY_MODE[mode](before, after);
  const segments: ReactElement[] = [];
  // Keyed by the running text offset — stable and unique, unlike an array index across recomputed diffs.
  let offset = 0;
  for (const change of changes) {
    const kind = kindOf(change);
    segments.push(
      <span key={offset} data-diff={kind} className={diffSegmentVariants({ kind })}>
        {change.value}
      </span>,
    );
    offset += change.value.length;
  }
  return <pre className="font-mono text-code leading-label-relaxed wrap-anywhere whitespace-pre-wrap">{segments}</pre>;
}
