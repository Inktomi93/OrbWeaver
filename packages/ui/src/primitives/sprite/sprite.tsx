import type { SpritePack } from "@orb/kit/sprite-atlas";
import type { ComponentProps, CSSProperties, ReactElement } from "react";
import { useEffect, useState } from "react";
import type { VariantProps } from "tailwind-variants";
import { usePrefersReducedMotion, variantProps } from "#lib";
import { spriteVariants } from "./variants.ts";

export interface SpriteProps<Pose extends string>
  extends Omit<ComponentProps<"span">, "children" | "role" | "aria-label" | "aria-hidden" | "style">,
    VariantProps<typeof spriteVariants> {
  /** The sheet, its atlas and the row each pose plays, built by `defineSpritePack`. */
  readonly pack: SpritePack<Pose>;
  /** The pose that plays. Changing it restarts at its row's first frame. */
  readonly pose: NoInfer<Pose>;
  /** What the picture shows, read as an image's name; `null` for art beside text that already says it (hidden from
   *  assistive tech). */
  readonly label: string | null;
  /** Hold this frame of the pose's row instead of playing it: a step meter's picture of its value. Past the row's last
   *  frame it holds the last. */
  readonly frame?: number;
}

const PERCENT = 100;

// One cell's offset inside a sheet scaled to `columns x rows` boxes: the last cell sits at 100%, so the step is
// 100 / (count - 1); a one-cell axis has no step.
function cellOffset(index: number, count: number): string {
  return count <= 1 ? "0%" : `${String((index * PERCENT) / (count - 1))}%`;
}

/**
 * Sprite — one frame of a sprite sheet at a time, stepping through the pose's row at the atlas's own per-frame
 * durations. The pack's pose table picks the row, so any pack plays any caller's poses. Reduced motion holds the row's
 * first frame, and a `frame` holds that frame. The frame position, the sheet scale, the cell aspect and the cell width
 * are runtime values from the atlas, so they ride `style`; the width is a token step on `size`, or whole art pixels at
 * `size="pixel"`.
 */
export function Sprite<Pose extends string>({ pack, pose, label, frame: held, size, zoom, className, ...props }: SpriteProps<Pose>): ReactElement {
  const reduced = usePrefersReducedMotion();
  const row = pack.rows[pose];
  const [shown, setShown] = useState({ pose, frame: 0 });
  // A new pose restarts its row at frame 0 in the same render, never one frame late.
  if (shown.pose !== pose) {
    setShown({ pose, frame: 0 });
  }
  const still = held !== undefined || reduced;
  const playing = reduced || shown.pose !== pose ? 0 : shown.frame;
  const frame = held === undefined ? playing : Math.min(Math.max(0, held), row.frames - 1);

  useEffect(() => {
    if (still) {
      return;
    }
    let current = 0;
    let timer: ReturnType<typeof setTimeout>;
    const advance = (): void => {
      timer = setTimeout(() => {
        current = (current + 1) % row.frames;
        setShown({ pose, frame: current });
        advance();
      }, row.durationsMs[current] ?? 0);
    };
    advance();
    return (): void => {
      clearTimeout(timer);
    };
  }, [still, row, pose]);

  const { columns, rows, cell } = pack.atlas;
  const style: CSSProperties & Record<"--orb-sprite-cell", number> = {
    backgroundImage: `url("${pack.url}")`,
    backgroundSize: `${String(columns * PERCENT)}% ${String(rows * PERCENT)}%`,
    backgroundPosition: `${cellOffset(frame, columns)} ${cellOffset(row.row, rows)}`,
    aspectRatio: `${String(cell.width)} / ${String(cell.height)}`,
    "--orb-sprite-cell": cell.width,
  };
  return (
    <span
      data-slot="sprite"
      data-pose={pose}
      data-frame={frame}
      {...(label === null ? { "aria-hidden": true } : { role: "img", "aria-label": label })}
      {...variantProps(spriteVariants, { size, zoom }, className)}
      {...props}
      style={style}
    />
  );
}
