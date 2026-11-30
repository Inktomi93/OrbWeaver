import type { ScrollAreaRootProps as BaseRootProps, ScrollAreaViewportProps as BaseViewportProps } from "@base-ui/react/scroll-area";
import { ScrollArea as BaseScrollArea } from "@base-ui/react/scroll-area";
import type { ReactElement } from "react";
import { useRef } from "react";
import type { VariantProps } from "tailwind-variants";
import { cn, mergeRefs, SCROLL_FADE_X_CLASS, SCROLL_FADE_Y_CLASS } from "#lib";
import type { ScrollFadeAxis } from "./scroll-fade.ts";
import { useScrollFadeOn } from "./scroll-fade.ts";
import { scrollAreaBoxVariants, scrollAreaVariants } from "./variants.ts";

const slots = scrollAreaVariants();
const FADE_CLASS = { x: SCROLL_FADE_X_CLASS, y: SCROLL_FADE_Y_CLASS } as const satisfies Record<ScrollFadeAxis, string>;

export interface ScrollAreaViewportProps extends Omit<BaseViewportProps, "className"> {
  className?: string;
}

export interface ScrollAreaProps extends Omit<BaseRootProps, "className">, VariantProps<typeof scrollAreaBoxVariants> {
  className?: string;
  /** The `Content` wrapper takes the viewport's whole width, for a list whose rows truncate against it. @defaultValue false */
  contentFull?: boolean;
  /**
   * The child WRAPS instead of overflowing sideways — a `flex-wrap` rail, a prose column, anything whose
   * width is the viewport's. @defaultValue false
   *
   * Why it needs a prop at all: Base UI puts `min-width: fit-content` as an INLINE style on `Content` so a
   * horizontally overflowing child can measure past the viewport (its `min-w-max` class below is the same
   * intent). For a wrapping child that is exactly wrong — a flex row inside a fit-content box lays out at
   * MAX-content and therefore never wraps. Measured on the characters tag panel: 551 chips on one clipped
   * line behind a horizontal scrollbar, with the vertical cap working perfectly above it.
   * A className CANNOT express this. An inline style outranks any non-`!important` class, so the fix has to
   * be an inline style of our own — which is a decision about the SEAL, not something a call site should be
   * spelling with an `!important` escape hatch.
   */
  wrapContent?: boolean;
  /** The viewport's edges fade on this axis while content hides past them, as a sideways chip rail's do. The fade is that
   *  axis's overflow cue, so it draws no scrollbar: a bar laid over the rail would take the press meant for its controls. */
  scrollFade?: ScrollFadeAxis;
  /** Props forwarded to the scrolling Viewport, not the Root — where `onScroll`/`ref` belong for autoscroll tracking. */
  viewportProps?: ScrollAreaViewportProps;
}

/**
 * A scroll region with custom, token-skinned scrollbars — seals Base UI ScrollArea. Bundles Root →
 * Viewport → Content(children) → Scrollbar(vertical + horizontal) → Thumb → Corner so the anatomy
 * cannot be mis-assembled. Set a bounded height/width on the root (`className`) to make it scroll.
 */
export function ScrollArea(props: ScrollAreaProps): ReactElement {
  const { className, grow, maxHeight, contentFull = false, viewportProps, wrapContent = false, scrollFade, children, ...rest } = props;
  const viewport = useRef<HTMLDivElement | null>(null);
  useScrollFadeOn(viewport, scrollFade);
  return (
    <BaseScrollArea.Root className={slots.root({ className: scrollAreaBoxVariants({ grow, className }) })} data-slot="scroll-area-root" {...rest}>
      <BaseScrollArea.Viewport
        {...viewportProps}
        ref={mergeRefs(viewport, viewportProps?.ref)}
        className={slots.viewport({
          className: scrollAreaBoxVariants({
            maxHeight,
            className: cn(scrollFade === undefined ? undefined : FADE_CLASS[scrollFade], viewportProps?.className),
          }),
        })}
        data-slot="scroll-area-viewport"
      >
        <BaseScrollArea.Content
          className={slots.content({ className: cn(wrapContent ? "min-inline-0" : undefined, contentFull ? "inline-full" : undefined) })}
          data-slot="scroll-area-content"
          style={wrapContent ? { minWidth: 0 } : undefined}
        >
          {children}
        </BaseScrollArea.Content>
      </BaseScrollArea.Viewport>
      {scrollFade === "y" ? null : (
        <BaseScrollArea.Scrollbar className={slots.scrollbar()} data-slot="scroll-area-scrollbar-vertical" orientation="vertical">
          <BaseScrollArea.Thumb className={slots.thumb()} data-slot="scroll-area-thumb-vertical" />
        </BaseScrollArea.Scrollbar>
      )}
      {scrollFade === "x" ? null : (
        <BaseScrollArea.Scrollbar className={slots.scrollbar()} data-slot="scroll-area-scrollbar-horizontal" orientation="horizontal">
          <BaseScrollArea.Thumb className={slots.thumb()} data-slot="scroll-area-thumb-horizontal" />
        </BaseScrollArea.Scrollbar>
      )}
      <BaseScrollArea.Corner className={slots.corner()} data-slot="scroll-area-corner" />
    </BaseScrollArea.Root>
  );
}
