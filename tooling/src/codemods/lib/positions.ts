// Keying a producer's line positions onto plan site keys. A producer (an ESLint report, a census row list) names a site
// by line, and a line moves when anything above it changes, so a plan never stores one: a codemod's keying mode reads
// the producer's fresh positions, keys the matches at them, and writes the plan the rewrite reads.
//
// - A codemod keys its own shape's matches: `<path>#<enclosing names>#value#<ordinal>`, the ordinal counting that shape's
//   matches in the scope, in source order. Keying and rewriting run the same selector, so both count the same matches.
// - A position names the match that starts on its line; a column picks among several, and so does an ordinal, which
//   counts the line's matches from 0.

import type { TransformData } from "codemod/ast-grep";
import { PlanError, planList, planString, readPlan } from "./plan.ts";
import type { ReferenceKind } from "./site-key.ts";
import { SiteKeys } from "./site-key.ts";
import type { Syntax } from "./syntax.ts";

// Every match of one shape counts in one ordinal sequence per scope, whatever reference it is, and its keys carry this
// kind: `<path>#<enclosing names>#value#<ordinal>`.
const SHAPE_KIND: ReferenceKind = "value";

/** A site as a producer names it: the path relative to the target, a 1-based line, and optionally a 1-based column or a 0-based ordinal among the line's matches. */
export interface Position {
  readonly path: string;
  readonly line: number;
  readonly column?: number;
  readonly ordinal?: number;
}

const POSITION = /^(?<path>.+?):(?<line>\d+)(?::(?<column>\d+))?$/u;

/** A `path:line` or `path:line:column` position, or undefined for any other text. */
export function parsePosition(text: string): Position | undefined {
  const groups = POSITION.exec(text)?.groups;
  const path = groups?.["path"];
  const line = groups?.["line"];
  if (path === undefined || line === undefined) {
    return undefined;
  }
  const column = groups?.["column"];
  return { path, line: Number(line), ...(column === undefined ? {} : { column: Number(column) }) };
}

const LINE_ORDINAL = /^(?<at>.+:\d+):(?<ordinal>\d+)$/u;

/** A `path:line:ordinal` position, the ordinal counting the line's matches from 0; undefined for any other text. */
export function parseLineOrdinal(text: string): Position | undefined {
  const groups = LINE_ORDINAL.exec(text)?.groups;
  const at = groups?.["at"];
  const position = at === undefined ? undefined : parsePosition(at);
  return position === undefined ? undefined : { ...position, ordinal: Number(groups?.["ordinal"]) };
}

/** The position as a producer prints it, for a refusal. */
export const positionText = ({ path, line, column, ordinal }: Position): string =>
  `${path}:${String(line)}${column === undefined ? "" : `:${String(column)}`}${ordinal === undefined ? "" : `#${String(ordinal)}`}`;

/** The plan keys of one codemod's shape in one file: hand it the matches in source order. */
export class ShapeKeys {
  readonly #keys: SiteKeys;

  constructor(path: string) {
    this.#keys = new SiteKeys(path);
  }

  keyOf<N extends Syntax<N>>(match: N): string {
    return this.#keys.keyOf(match, SHAPE_KIND);
  }
}

/** The plan key of each match of a codemod's shape in one file, parallel to `matches`, which must be in source order. */
export function shapeKeys<N extends Syntax<N>>(path: string, matches: readonly N[]): readonly string[] {
  const keys = new ShapeKeys(path);
  return matches.map((match) => keys.keyOf(match));
}

// The index in `matches` of the match `position` names, or undefined when none starts there. `fits` narrows the line's
// matches to the ones the producer's row describes, such as a declaration of the row's name.
function matchAt<N extends Syntax<N>>(matches: readonly N[], position: Position, fits: (match: N) => boolean): number | undefined {
  const onLine = matches.flatMap((match, index) => {
    const { line, column } = match.range().start;
    const atColumn = position.column === undefined || column + 1 === position.column;
    return line + 1 === position.line && atColumn && fits(match) ? [index] : [];
  });
  if (position.ordinal !== undefined) {
    return onLine[position.ordinal];
  }
  return onLine.length === 1 ? onLine[0] : undefined;
}

/** The data key of a keying run's plan entries, each `{ site, ...payload }`. */
export const KEYED = "keyed";
/** The data key of a keying run's positions that name no match. */
export const UNKEYED = "unkeyed";

/** A producer position in one file, with what its plan entry carries beside the key. */
export interface PositionedEntry {
  readonly position: Position;
  readonly payload: { readonly [key: string]: TransformData };
}

/** The plan entries of the positions in one file, keyed among `matches`, and the positions no match starts at. */
export function keyPositions<N extends Syntax<N>>(
  path: string,
  matches: readonly N[],
  positioned: readonly PositionedEntry[],
  fits: (match: N, payload: PositionedEntry["payload"]) => boolean = () => true,
): { readonly [KEYED]: TransformData; readonly [UNKEYED]: TransformData } {
  const keys = shapeKeys(path, matches);
  const keyed: TransformData[] = [];
  const unkeyed: string[] = [];
  for (const { position, payload } of positioned.filter((each) => each.position.path === path)) {
    const index = matchAt(matches, position, (match) => fits(match, payload));
    const site = index === undefined ? undefined : keys[index];
    if (site === undefined) {
      unkeyed.push(positionText(position));
    } else {
      keyed.push({ site, ...payload });
    }
  }
  return { [KEYED]: keyed, [UNKEYED]: unkeyed };
}

/** A producer's list of `path:line` or `path:line:column` positions, each with an empty payload. */
export function readPositionList(path: string): readonly PositionedEntry[] {
  return readPlan(
    path,
    planList((value, at) => {
      const position = parsePosition(planString(value, at));
      if (position === undefined) {
        throw new PlanError(at, "a path:line or path:line:column position");
      }
      return { position, payload: {} };
    }),
  );
}
