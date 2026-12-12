// Where a transcript row seats its parts: its alignment in the track, the identity rail and the header's shape, read
// by `MessageRow` and `GhostMessageRow` alike so neither pays for the decision in complexity.

import type { MessageView } from "@orb/contracts/chat";
import type { MessageId } from "@orb/kit/ids";
import type { MessageRole } from "@orb/kit/message-role";
import type { StackProps } from "@orb/ui/layout";
import type { RowSkin } from "./message-row-variants.ts";

/** {@link headerShape}'s answer: whether the bar names the speaker, and whether it takes a line. */
export interface HeaderShape {
  readonly identity: boolean;
  readonly ownLine: boolean;
}

/** Whether this row sits mirrored at the trailing edge: a USER row in a skin that mirrors it. */
export function rowMirrored(skin: RowSkin, role: MessageRole): boolean {
  return role === "user" && skin.mirrorUser;
}

const GUTTER_RAILS = ["none", "leading", "trailing"] as const;
/** The grid rail an identity chip sits in: `none` for a chip that stays in the row's own flex line. */
export type GutterRail = (typeof GUTTER_RAILS)[number];

/** WHICH GRID RAIL this row's identity chip sits in under `columnPlacement: "gutterCentred"`, or `"none"`
 *  for an `anchored` skin whose body is still a flex line (arm B). A bare helper, not inlined, so
 *  `MessageRow` and `GhostMessageRow` read the SAME decision and neither pays for it in complexity. */
export function gutterRailFor(skin: RowSkin, role: MessageRole): GutterRail {
  if (skin.columnPlacement === "anchored" || skin.chipPlacement === "header") {
    return "none";
  }
  return rowMirrored(skin, role) ? "trailing" : "leading";
}

/** Where each identity node of a row goes: the gutter beside the column (leading, or trailing for a mirrored row), the
 *  header inside the card, or nowhere because a welded portrait (ripple) is the row's identity. */
export function identitySlots<Node>(
  skin: RowSkin,
  mirrored: boolean,
  welded: boolean,
  avatar: Node,
): { readonly leading: Node | null; readonly trailing: Node | null; readonly header: Node | null } {
  if (welded) {
    return { leading: null, trailing: null, header: null };
  }
  if (skin.chipPlacement === "header") {
    return { leading: null, trailing: null, header: avatar };
  }
  return mirrored ? { leading: null, trailing: avatar, header: null } : { leading: avatar, trailing: null, header: null };
}

// A user row sits at the trailing edge; every other speaker's at the leading edge.
const ROLE_ALIGN = {
  user: "end",
  assistant: "start",
  system: "start",
} as const satisfies Readonly<Record<MessageRole, NonNullable<StackProps["align"]>>>;

/** Where the row body sits across the track: a user row at the trailing edge in a skin that aligns by role. */
export function rowAlignFor(skin: RowSkin, role: MessageRole): Extract<NonNullable<StackProps["align"]>, "start" | "center" | "end"> {
  if (skin.rowAlign === "role") {
    return ROLE_ALIGN[role];
  }
  return skin.rowAlign;
}

/** The header bar's shape for this skin and row. A bar that names its speaker always takes a line; an
 *  actions-only bar (`RowSkin.actionsRow`, stock document) takes one where its actions show at rest, the last row and
 *  every row where the primary input cannot hover, and otherwise overlays the row's top trailing corner, so the page runs
 *  on without a gap per message. */
export function headerShape(skin: RowSkin, lastRow: boolean, canHover: boolean): HeaderShape {
  const identity = skin.actionsRow.identity;
  return { identity, ownLine: identity || lastRow || !canHover };
}

/** The settled transcript's last row id. While a turn is live the ghost is the tail, so no row is last. */
export function settledLastRowId(messages: readonly MessageView[], live: boolean): MessageId | undefined {
  return live ? undefined : messages.at(-1)?.id;
}
