const pair = [1, 2] as const;
const [first, second] = pair;
const { left, right: renamed } = { left: 3, right: 4 };

export const moved = (): number => first + left;
export const alsoMoved = (): number => second;

export function stays(): number {
  return renamed;
}
