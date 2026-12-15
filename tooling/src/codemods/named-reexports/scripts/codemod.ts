// Replaces each planned bare `export * from "./x"` with `export { … } from "./x"`, taking the names and type-only
// flags from the checker-built plan. The transform never invents an export list or a collision resolution.

import type { Codemod, Edit, GetSelector, RuleConfig } from "codemod/ast-grep";
import type TS from "codemod/ast-grep/langs/typescript";
import { isAbsolute, join, relative, sep } from "path";
import { readPlan } from "../../lib/plan.ts";
import { stringText } from "../../lib/syntax.ts";
import type { PlannedStar } from "./plan-file.ts";
import { DEFAULT_PLAN_FILE, readNamedReexportPlan } from "./plan-file.ts";

// A bare `export * from "..."`; the regex excludes a named export clause, a namespace export and no-source statements.
const STAR_EXPORT: RuleConfig<TS> = {
  rule: {
    kind: "export_statement",
    regex: "^export\\s+\\*\\s+from\\b",
  },
};

/** Pre-filter so only files with a bare star export enter the transform. */
export const getSelector: GetSelector<TS> = () => STAR_EXPORT;

// The target-relative file path with forward slashes, matching the plan's paths.
function fileOf(filename: string, targetDir: string): string {
  const absolute = isAbsolute(filename) ? filename : join(targetDir, filename);
  return relative(targetDir, absolute).split(sep).join("/");
}

// The export clause for one star's names: all-type lists use `export type`, mixed lists mark each type name.
function clauseOf(names: PlannedStar["names"]): string {
  if (names.length === 0) {
    return "{}";
  }
  if (names.every((each) => each.typeOnly)) {
    return `type { ${names.map((each) => each.name).join(", ")} }`;
  }
  return `{ ${names.map((each) => (each.typeOnly ? `type ${each.name}` : each.name)).join(", ")} }`;
}

const codemod: Codemod<TS> = (root, options) => {
  const rootNode = root.root();
  const file = fileOf(root.filename(), options.targetDir);
  const plan = readPlan(join(options.targetDir, options.params["plan"] ?? DEFAULT_PLAN_FILE), readNamedReexportPlan);
  const door = plan.doors.find((entry) => entry.file === file);
  if (door === undefined) {
    return Promise.resolve(null);
  }
  const matches = options.matches ?? rootNode.findAll(STAR_EXPORT);
  if (matches.length !== door.stars.length) {
    throw new Error(`${file}: plan lists ${String(door.stars.length)} star(s) but the file has ${String(matches.length)}`);
  }
  const edits: Edit[] = [];
  for (const [index, match] of matches.entries()) {
    const planned = door.stars[index];
    const sourceNode = match.field("source");
    if (planned === undefined || sourceNode === null) {
      throw new Error(`${file}: a matched star export has no planned entry or source`);
    }
    const source = stringText(sourceNode);
    if (source !== planned.source) {
      throw new Error(`${file}: planned star ${JSON.stringify(planned.source)} does not match ${JSON.stringify(source)}`);
    }
    edits.push(match.replace(`export ${clauseOf(planned.names)} from ${sourceNode.text()};`));
  }
  return Promise.resolve(edits.length === 0 ? null : rootNode.commitEdits(edits));
};

export default codemod;
