export function statedOn(level: number): number {
  return level * 2;
}

export const resolved = (level: number): number => statedOn(level);
