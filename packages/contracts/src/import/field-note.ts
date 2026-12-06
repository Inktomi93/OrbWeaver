// The one note an import door writes about a file it read: where a thing sat and what became of it. Every serde and
// every door reports through it, so a card, a world file, a preset and a regex list name a loss the same way.

import type { VersionedLeafFallback } from "../versioned-config/index.ts";

/** One thing an import left out or changed, by where it sits in the file. `clamped` is present when the value was
 *  imported with its number brought into range, which a door reads instead of matching the reason's text. */
export interface ImportFieldNote {
  readonly field: string;
  readonly reason: string;
  readonly clamped?: { readonly sent: number; readonly landedAs: number };
  /** Present when a setting the file carried was rejected: what took its place, which a door reads instead of matching the reason's text. */
  readonly fallback?: VersionedLeafFallback;
}

/** A note as one line of text: the field, then why. */
export function importNoteLine({ field, reason }: ImportFieldNote): string {
  return `\`${field}\` — ${reason}`;
}
