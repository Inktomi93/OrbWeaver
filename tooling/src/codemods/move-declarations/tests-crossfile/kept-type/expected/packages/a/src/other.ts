import type { Shape, Size } from "./engine.ts";

export function moved(shape: Shape): Size {
  return shape.size;
}
