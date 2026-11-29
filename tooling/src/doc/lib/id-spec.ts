// The `--ids` grammar: comma-separated item ids and inclusive ranges, `4218-4228,4230`. Pure; the parser turns a
// bad spec into a usage error.

const PART_RE = /^(\d+)(?:-(\d+))?$/u;
/** A range this wide is a typo, not a request: the board never holds a tenth of it. */
const MAX_RANGE = 10_000;

/** The ids a spec names, ascending and unique, or the one sentence saying why it is no spec. */
export function parseIdSpec(spec: string): { readonly ids: readonly number[] } | { readonly error: string } {
  const ids = new Set<number>();
  for (const part of spec.split(",").map((entry) => entry.trim())) {
    const match = PART_RE.exec(part);
    if (match === null) {
      return { error: `"${part}" is not an id or a range like 4218-4228` };
    }
    const low = Number(match[1]);
    const high = match[2] === undefined ? low : Number(match[2]);
    if (high < low) {
      return { error: `the range ${part} runs backwards` };
    }
    if (high - low >= MAX_RANGE) {
      return { error: `the range ${part} spans more than ${String(MAX_RANGE)} ids` };
    }
    for (let id = low; id <= high; id += 1) {
      ids.add(id);
    }
  }
  return { ids: [...ids].toSorted((left, right) => left - right) };
}
