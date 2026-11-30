// The room frame a transcript and its writing region share: one column that fills its pane, the transcript's bounded box
// that grows and shrinks so the transcript scrolls inside it, and the writing region pinned at its foot. The page never
// grows with the transcript. Each part takes its owner's slot, because a room's slots are owner-CSS hooks and the
// stylesheets that hold the short-room and keyboard rules key on them.

import type { ComponentProps, ReactElement } from "react";
import { Stack } from "./stack.tsx";

type StackProps = ComponentProps<typeof Stack>;

interface OwnSlot {
  /** The owner-CSS hook this part is. */
  readonly ownSlot: string;
}

type RoomPaneProps = OwnSlot & Pick<StackProps, "ref" | "children" | "ground" | "aria-label" | "aria-labelledby">;

/**
 * The room's column. It scrolls itself only when a short pane cannot hold its chrome and the transcript's floor, and
 * keeps the scroll from chaining to the page. A phone keeps the transcript and the writing region near the screen edge.
 */
export function RoomPane({ ownSlot, ref, children, ground, ...named }: RoomPaneProps): ReactElement {
  return (
    <Stack
      {...named}
      className="overscroll-y-none"
      paddingBlockEnd="block"
      height="fill"
      scroll="y"
      paddingInline="block"
      paddingInlineNarrow="tight"
      focusTarget={true}
      ground={ground}
      gap="field"
      ref={ref}
      data-slot={ownSlot}
      role="group"
      tabIndex={-1}
    >
      {children}
    </Stack>
  );
}

/** Everything under the room's chrome: the transcript's box above the writing region. */
export function RoomPaneBody({ ownSlot, children }: OwnSlot & Pick<StackProps, "children">): ReactElement {
  return (
    <Stack minHeight="shrinks" grow={true} gap="field" data-slot={ownSlot}>
      {children}
    </Stack>
  );
}

/**
 * The transcript's bounded box: it grows into the room and shrinks below its content, so the transcript scrolls inside
 * it. `clearance` keeps the inline end clear of a control floating over the transcript's corner.
 */
export function RoomPaneThread({
  ownSlot,
  ref,
  children,
  clearance = false,
}: OwnSlot & Pick<StackProps, "ref" | "children"> & { readonly clearance?: boolean }): ReactElement {
  return (
    <Stack minWidth="shrinks" minHeight="roomThread" paddingInlineEnd={clearance ? "clearance" : undefined} grow={true} data-slot={ownSlot} ref={ref}>
      {children}
    </Stack>
  );
}
