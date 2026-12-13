// The unit pins build nodes by hand, so they prove the logic and not the shape. This walks the AST babel really
// emits, in both directions: a real exhaustive arm must match, and a reachable case must not.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "@babel/parser";
import { isPlainObject } from "@orb/kit/guards";
import { expect, test } from "@orb/testkit/tooling";
import { shouldIgnoreArid } from "@orb/tooling/mutation-arid";

/** The canonical two-arm dispatcher: the `can()` kernel, whose two `default:` clauses are the house exhaustiveness shape. */
const SUBJECT = "packages/server/src/domain/guards/guard.ts";

/** Babel attaches these back-references and position blobs to most nodes; walking them re-visits the same
 *  subtree (and, for `loc`, adds nothing the predicate reads). */
const SKIP_KEYS = new Set(["loc", "leadingComments", "trailingComments"]);

interface Walked {
  readonly switchCases: number;
  readonly defaultArms: number;
  readonly matchedLines: readonly number[];
  readonly matchedTypes: readonly string[];
}

/** The mutable half of `Walked`, threaded through the walk so the recursion stays a pure function of
 *  (node, parent) instead of a closure over four captured counters. */
interface Tally {
  switchCases: number;
  defaultArms: number;
  readonly matchedLines: number[];
  readonly matchedTypes: string[];
}

type AridPath = Parameters<typeof shouldIgnoreArid>[0];

/** The node shape the rule reads, plus the position babel attaches to it. */
type BabelNode = AridPath["node"] & { readonly loc?: { readonly start: { readonly line: number } } };

/** A babel node's only key the rule requires is `type`; it reads every other key defensively, as it does off Stryker's untyped path. */
function isBabelNode(value: unknown): value is BabelNode {
  return isPlainObject(value) && typeof value["type"] === "string";
}

/** Census one node: count the arm if it is a `SwitchCase`, and record it if the predicate claims it.
 *  `path` is the node plus its parent chain, the shape Stryker hands the rule. */
function census(path: AridPath & { readonly node: BabelNode }, tally: Tally): void {
  const n = path.node;
  if (n.type === "SwitchCase") {
    tally.switchCases += 1;
    const { test: caseValue } = n;
    if (caseValue === null || caseValue === undefined) {
      tally.defaultArms += 1;
    }
  }
  if (shouldIgnoreArid(path) !== undefined) {
    const loc = n.loc;
    tally.matchedLines.push(loc === undefined ? -1 : loc.start.line);
    tally.matchedTypes.push(n.type);
  }
}

function walk(node: unknown, parentPath: AridPath | null, tally: Tally): void {
  if (Array.isArray(node)) {
    for (const child of node) {
      walk(child, parentPath, tally);
    }
    return;
  }
  if (!isBabelNode(node)) {
    return;
  }
  const path = { node, parentPath };
  census(path, tally);
  for (const [key, child] of Object.entries(node)) {
    if (!SKIP_KEYS.has(key)) {
      walk(child, path, tally);
    }
  }
}

const PROSE_TYPES: readonly string[] = ["StringLiteral", "TemplateLiteral"];

function walkReal(repoRoot: string): Walked {
  const ast = parse(readFileSync(join(repoRoot, SUBJECT), "utf8"), { sourceType: "module", plugins: ["typescript"] });
  const tally: Tally = { switchCases: 0, defaultArms: 0, matchedLines: [], matchedTypes: [] };
  walk(ast.program, null, tally);
  return tally;
}

test("family (2) fires on the AST babel really emits — and only on the unreachable arms", ({ repoRoot }) => {
  const seen = walkReal(repoRoot);

  // The corpus this is measured against, so a REFACTOR of guard.ts that removes its dispatchers turns this
  // into a loud red rather than a vacuous green (matched:0 would otherwise "pass" the absence arm).
  expect(seen.switchCases, "guard.ts must still be a dispatcher — otherwise this pin proves nothing").toBeGreaterThan(0);
  expect(seen.defaultArms, "guard.ts must still carry `default:` exhaustiveness arms").toBe(2);

  // POSITIVE: both arms matched. The rule matches the SwitchCase and the BlockStatement inside it; Stryker
  // ignores the subtree under whichever it hits first, so both is redundant, never wrong.
  expect(seen.matchedLines.length, "the real `default:` arms must be recognised").toBeGreaterThan(0);
  expect(new Set(seen.matchedTypes)).toEqual(new Set(["SwitchCase", "BlockStatement", ...PROSE_TYPES]));

  // NEGATIVE: exactly the default arms, never a reachable `case`. guard.ts has 6 cases and 2 defaults, so a
  // rule that leaked onto reachable arms would show more matched SwitchCases than defaults.
  const matchedSwitchCases = seen.matchedTypes.filter((t) => t === "SwitchCase").length;
  expect(matchedSwitchCases, "only the `default:` arms may match — a reachable case is live code").toBe(seen.defaultArms);
});

test("family (3) fires on the error prose babel really emits, and on nothing else that is a string", ({ repoRoot }) => {
  const prose = walkReal(repoRoot).matchedTypes.filter((type) => PROSE_TYPES.includes(type));
  // The fourth message interpolates `JSON.stringify`, so it stays scored as a template holding more than a plain read.
  expect(prose.toSorted()).toEqual(["StringLiteral", "TemplateLiteral", "TemplateLiteral"]);
});
