// Applies adjudicated JSX prop and anatomy changes, which need semantic review: each planned opening, closing or import
// is replaced only while its text is still exactly the text the review saw.
//
// Plan, `codemod-voice-map.json`: `[{ "site": "<path>#<enclosing names>#<kind>#<ordinal>", "before": "...", "after": "..." }]`,
// the ordinal counting the file's openings, closings and imports in the scope. The `positions` param keys the review's
// rows, `[{ "file", "line", "column"?, "before", "after" }]`, into that plan in a run that rewrites nothing.
import type { Codemod, Edit, GetSelector, RuleConfig } from "codemod/ast-grep";
import type TSX from "codemod/ast-grep/langs/tsx";
import { optionalField, planField, planList, planNumber, planObject, planSites, planString, readPlan } from "../../lib/plan.ts";
import type { PositionedEntry } from "../../lib/positions.ts";
import { KEYED, keyPositions, shapeKeys, UNKEYED } from "../../lib/positions.ts";
import { attach, count, withCounts } from "../../tally.ts";
import { DEFAULT_MAP_FILE } from "./plan-file.ts";

const OPENING: RuleConfig<TSX> = {
  rule: { any: [{ kind: "jsx_opening_element" }, { kind: "jsx_self_closing_element" }, { kind: "jsx_closing_element" }, { kind: "import_statement" }] },
};
export const getSelector: GetSelector<TSX> = () => OPENING;

/** The review's rows a keying run reads, each carrying its text before and after. */
export function readVoiceRows(path: string): readonly PositionedEntry[] {
  return readPlan(
    path,
    planList((value, at) => {
      const row = planObject(value, at);
      const column = optionalField(row, at, "column", planNumber);
      return {
        position: { path: planField(row, at, "file", planString), line: planField(row, at, "line", planNumber), ...(column === undefined ? {} : { column }) },
        payload: { before: planField(row, at, "before", planString), after: planField(row, at, "after", planString) },
      };
    }),
  );
}

const codemod: Codemod<TSX> = withCounts((root, options) => {
  const file = root.relativeFilename();
  const nodes = root.root().findAll(OPENING);
  const positions = options.params["positions"];
  if (positions !== undefined) {
    const keyed = keyPositions(file, nodes, readVoiceRows(positions), (node, payload) => payload["before"] === node.text());
    attach(KEYED, keyed[KEYED]);
    attach(UNKEYED, keyed[UNKEYED]);
    return Promise.resolve(null);
  }
  const plan = readPlan(
    options.params["map"] ?? DEFAULT_MAP_FILE,
    planSites((record, at) => ({ before: planField(record, at, "before", planString), after: planField(record, at, "after", planString) })),
  );
  const keys = shapeKeys(file, nodes);
  const edits: Edit[] = [];
  for (const [index, node] of nodes.entries()) {
    const planned = plan.get(keys[index] ?? "");
    if (planned === undefined) {
      continue;
    }
    if (planned.before !== node.text()) {
      count("skipped", "text changed");
      continue;
    }
    edits.push(node.replace(planned.after));
    count("replaced", node.kind());
  }
  return Promise.resolve(edits.length === 0 ? null : root.root().commitEdits(edits));
});

export default codemod;
