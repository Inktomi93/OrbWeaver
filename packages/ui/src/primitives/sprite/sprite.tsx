import type { SpritePack } from "@orb/kit/sprite-atlas";
import type { ComponentProps, ReactElement } from "react";
import { useEffect, useState } from "react";
import type { VariantProps } from "tailwind-variants";
import { usePrefersReducedMotion, variantProps } from "#lib";
import { spriteVariants } from "./variants.ts";

export interface SpriteProps<Pose extends string>
  extends Omit<ComponentProps<"span">, "children" | "role" | "aria-label" | "style">,
    VariantProps<typeof spriteVariants> {
  /** The sheet, its atlas and the row each pose plays, built by `defineSpritePack`. */
  readonly pack: SpritePack<Pose>;
  /** The pose that plays. Changing it restarts at its row's first frame. */
  readonly pose: NoInfer<Pose>;
  /** What the picture shows: the sprite is an image, so it is named, never decorative. */
  readonly label: string;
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
 * first frame. The frame position, the sheet scale and the cell aspect are runtime values from the atlas, so they ride
 * `style`; the width is a token step on `size`.
 */
export function Sprite<Pose extends string>({ pack, pose, label, size, className, ...props }: SpriteProps<Pose>): ReactElement {
  const reduced = usePrefersReducedMotion();
  const row = pack.rows[pose];
  const [shown, setShown] = useState({ pose, frame: 0 });
  // A new pose restarts its row at frame 0 in the same render, never one frame late.
  if (shown.pose !== pose) {
    setShown({ pose, frame: 0 });
  }
  const frame = reduced || shown.pose !== pose ? 0 : shown.frame;

  useEffect(() => {
    if (reduced) {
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
  }, [reduced, row, pose]);

  const { columns, rows, cell } = pack.atlas;
  return (
    <span
      data-slot="sprite"
      data-pose={pose}
      data-frame={frame}
      role="img"
      aria-label={label}
      {...variantProps(spriteVariants, { size }, className)}
      {...props}
      style={{
        backgroundImage: `url("${pack.url}")`,
        backgroundSize: `${String(columns * PERCENT)}% ${String(rows * PERCENT)}%`,
        backgroundPosition: `${cellOffset(frame, columns)} ${cellOffset(row.row, rows)}`,
        aspectRatio: `${String(cell.width)} / ${String(cell.height)}`,
      }}
    />
  );
}
