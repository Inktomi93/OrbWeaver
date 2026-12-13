// Gives each object-constructor site a plan names its declared unknown-key mode: `strict` becomes `z.strictObject(`,
// `strip` gains an explicit `.strip()`, and `loose` turns `z.object(...).loose()` into `z.looseObject(...)`.
//
// Plan, `codemod-strict-object-sites.json`: `[{ "site": "<path>#<enclosing names>#<kind>#<ordinal>", "mode": "strict" }]`, the
// ordinal counting the `z.object`, `z.strictObject` and `z.looseObject` calls in the scope by their constructor name;
// counting all three keeps a site's key stable after a rewrite. Write it with the `positions` param: a JSON object of
// `"<path>:<line>:<ordinal on the line>": "<mode>"`, keyed in a run that rewrites nothing.

import type { Codemod, Edit, GetSelector, RuleConfig, SgNode } from "codemod/ast-grep";
import type TS from "codemod/ast-grep/langs/typescript";
import type { PlanReader } from "../../lib/plan.ts";
import { PlanError, planEntries, planField, planSites, readPlan } from "../../lib/plan.ts";
import type { PositionedEntry } from "../../lib/positions.ts";
import { KEYED, keyPositions, parseLineOrdinal, shapeKeys, UNKEYED } from "../../lib/positions.ts";
import { attach, count, withCounts } from "../../tally.ts";
import { DEFAULT_SITES_FILE } from "./plan-file.ts";

const OBJECT_MODES = ["strict", "strip", "loose"] as const;
type ObjectMode = (typeof OBJECT_MODES)[number];

const CONSTRUCTOR_CALL: RuleConfig<TS> = {
  rule: { kind: "call_expression", any: [{ pattern: "z.object($$$)" }, { pattern: "z.strictObject($$$)" }, { pattern: "z.looseObject($$$)" }] },
};

/** Every object-constructor call; the plan decides which ones change. */
export const getSelector: GetSelector<TS> = () => CONSTRUCTOR_CALL;

const planMode: PlanReader<ObjectMode> = (value, at) => {
  const mode = OBJECT_MODES.find((each) => each === value);
  if (mode === undefined) {
    throw new PlanError(at, `one of ${OBJECT_MODES.join(", ")}`);
  }
  return mode;
};

/** The positions a hand plan of `"<path>:<line>:<ordinal>": "<mode>"` names, each carrying its mode. */
export function readModePositions(path: string): readonly PositionedEntry[] {
  return [...readPlan(path, planEntries(planMode))].map(([site, mode]) => {
    const position = parseLineOrdinal(site);
    if (position === undefined) {
      throw new PlanError(site, "a <path>:<line>:<ordinal> position", { file: path });
    }
    return { position, payload: { mode } };
  });
}

// The method a call is the receiver of, as in `.strip` for `z.object({}).strip()`, with the call that applies it.
function chainedMethod(call: SgNode<TS>): { readonly name: string; readonly call: SgNode<TS> } | null {
  const member = call.parent();
  const name = member?.kind() === "member_expression" ? member.field("property")?.text() : undefined;
  const applied = member?.parent();
  return name !== undefined && applied?.kind() === "call_expression" ? { name, call: applied } : null;
}

// Edits never span the call's arguments, so a nested site's own edit stays disjoint from its parent's.
function editsFor(call: SgNode<TS>, property: SgNode<TS>, mode: ObjectMode, site: string): readonly Edit[] {
  const chained = chainedMethod(call);
  const end = call.range().end.index;
  if (mode === "strict") {
    // A site that already declared `.strip()` drops it: the strict constructor is the whole declaration.
    const dropStrip = chained?.name === "strip" ? [{ startPos: end, endPos: chained.call.range().end.index, insertedText: "" }] : [];
    return [property.replace("strictObject"), ...dropStrip];
  }
  if (mode === "strip") {
    return chained?.name === "strip" ? [] : [{ startPos: end, endPos: end, insertedText: ".strip()" }];
  }
  if (chained?.name !== "loose") {
    throw new Error(`${site}: a loose site must already read z.object(...).loose(); the plan would widen it`);
  }
  return [property.replace("looseObject"), { startPos: end, endPos: chained.call.range().end.index, insertedText: "" }];
}

const codemod: Codemod<TS> = withCounts((root, options) => {
  const rootNode = root.root();
  const calls: readonly SgNode<TS>[] = options.matches ?? rootNode.findAll(CONSTRUCTOR_CALL);
  const file = root.relativeFilename();
  const sited = calls
    .flatMap((call) => {
      const property = call.field("function")?.field("property");
      return property === undefined || property === null ? [] : [{ call, property }];
    })
    .toSorted((a, b) => a.property.range().start.index - b.property.range().start.index);
  const properties = sited.map(({ property }) => property);
  const positions = options.params["positions"];
  if (positions !== undefined) {
    const keyed = keyPositions(file, properties, readModePositions(positions));
    attach(KEYED, keyed[KEYED]);
    attach(UNKEYED, keyed[UNKEYED]);
    return Promise.resolve(null);
  }
  const plan = readPlan(
    options.params["sites"] ?? DEFAULT_SITES_FILE,
    planSites((record, at) => planField(record, at, "mode", planMode)),
  );
  const keys = shapeKeys(file, properties);
  const edits: Edit[] = [];
  for (const [index, { call, property }] of sited.entries()) {
    const site = keys[index] ?? "";
    const mode = plan.get(site);
    if (mode === undefined || property.text() !== "object") {
      continue;
    }
    edits.push(...editsFor(call, property, mode, site));
    count("declared", mode);
  }
  return Promise.resolve(edits.length === 0 ? null : rootNode.commitEdits(edits));
});

export default codemod;
