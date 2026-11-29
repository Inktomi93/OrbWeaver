// Reading visibility and model-wire policy are independent (D285).
// Member authorization is separate: the server removes hidden bodies before member delivery.

import type { ContentSpanKind } from "@orb/kit/content";

/** A content class's reading visibility and baseline model-wire projection. */
export interface ContentClassPolicy {
  readonly reading: "show" | "hide";
  readonly wire: "full" | "stub" | "drop";
}

/**
 * Canonical policy consumed by the reading projection and the model-wire conversion.
 *
 * @remarks
 * The server's wire conversion (`packages/server/src/domain/chat/substrate/wire-history.ts`) dispatches on each
 * row's `wire` class, so a row change moves model input. The literal row types are kept because that dispatch
 * types each wire-class handler by the span kinds the table assigns it: moving a kind into `stub` fails to build
 * until the stub handler accepts that span. `full` sends a span's stored bytes, `stub` sends a card's stub
 * outside the retention window, and `drop` sends nothing, except that an owned attachment resolves or degrades
 * by media capability and any other image becomes a display-only text marker.
 * A reading policy change never grants access to hidden bodies or changes model input.
 */
export const CONTENT_CLASS_POLICY = {
  text: { reading: "show", wire: "full" },
  dice: { reading: "show", wire: "full" },
  image: { reading: "show", wire: "drop" },
  hidden: { reading: "hide", wire: "full" },
  card: { reading: "show", wire: "stub" },
  choices: { reading: "show", wire: "drop" },
  "unknown-directive": { reading: "hide", wire: "full" },
} as const satisfies Readonly<Record<ContentSpanKind, ContentClassPolicy>>;
