// The engine's two readings. Both are pure and read nothing but their argument.

/** Doubles. */
export function moved(value: number): number {
  return value * 2;
}

export function alsoMoved(value: number): number {
  return moved(value) + 1;
}
