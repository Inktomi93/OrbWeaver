interface Shape {
  readonly size: number;
}

export type Size = Shape["size"];

export function moved(shape: Shape): Size {
  return shape.size;
}

export function stays(shape: Shape): Size {
  return shape.size;
}
