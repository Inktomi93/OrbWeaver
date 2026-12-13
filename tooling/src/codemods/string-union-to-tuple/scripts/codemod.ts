// Rewrites a planned string-literal union alias into the `as const` tuple plus derived union the type law requires.
// The plan lists the aliases `orb/no-inline-union-alias` reports, each by its row key `<path>:Alias`, so an inline union
// the rule does not refuse (a one-off pair, an alias outside the rule's files) stays as it is.
//
// A planned alias that is not a module-level union of string literals alone, or whose tuple name is taken, is refused
// with its reason. A name ending in a plural `s` cannot be pluralised by rule (`Keeps`, `Axis`): the plan names its tuple.

import type { Codemod, Edit, GetSelector, SgNode } from "codemod/ast-grep";
// The TSX grammar is a superset; the TypeScript step's nodes carry the same kinds.
import type TSX from "codemod/ast-grep/langs/tsx";
import { failStep, warn } from "codemod/runtime";
import type { PlanReader } from "../../lib/plan.ts";
import { optionalField, planField, planList, planObject, planString, readPlan } from "../../lib/plan.ts";
import { declarationAt, splitRowKey } from "../../lib/site-key.ts";
import { count, withCounts } from "../../tally.ts";

const DEFAULT_PLAN = "codemod-string-union-to-tuple.json";

/** One alias to rewrite: its row key, and the tuple's name when the rule cannot make it. */
interface Site {
  readonly alias: string;
  readonly tuple: string | undefined;
}

const readSite: PlanReader<Site> = (value, at) => {
  const record = planObject(value, at);
  return { alias: planField(record, at, "alias", planString), tuple: optionalField(record, at, "tuple", planString) };
};

const readSites = (path: string): readonly Site[] => readPlan(path, (value, at) => planField(planObject(value, at), at, "sites", planList(readSite)));

/** The files the plan names, relative to the target: the workflow visits only these. */
export const plannedFiles = (path: string): readonly string[] =>
  [...new Set(readSites(path).flatMap((site) => splitRowKey(site.alias)?.path ?? []))].toSorted();

/** Every file with a type alias; the plan decides which aliases change. */
export const getSelector: GetSelector<TSX> = () => ({ rule: { kind: "type_alias_declaration" } });

const REFUSALS = ["shape", "nested", "name", "taken"] as const;
type Refusal = (typeof REFUSALS)[number];

// The last word takes `ES` after a sibilant, `IES` for a consonant and `Y`, else `S`. A word already ending in another
// `S` may be plural already, so it has no rule.
const SIBILANT_END = /(?:SS|US|X|Z|CH|SH)$/u;
const CONSONANT_Y = /[^AEIOU]Y$/u;

/** `UserRole` → `USER_ROLES`, `HTTPMethod` → `HTTP_METHODS`, `Status` → `STATUSES`; undefined for `Keeps`. */
function tupleNameFor(typeName: string): string | undefined {
  const screaming = typeName
    .replaceAll(/(?<lower>[a-z0-9])(?<upper>[A-Z])/gu, "$<lower>_$<upper>")
    .replaceAll(/(?<run>[A-Z])(?<word>[A-Z][a-z])/gu, "$<run>_$<word>")
    .toUpperCase();
  if (SIBILANT_END.test(screaming)) {
    return `${screaming}ES`;
  }
  if (CONSONANT_Y.test(screaming)) {
    return `${screaming.slice(0, -1)}IES`;
  }
  return screaming.endsWith("S") ? undefined : `${screaming}S`;
}

/** Walk back over comments that sit directly above the statement so the tuple lands above them, not between them and the type. */
function insertionStart(statement: SgNode<TSX>): number {
  let first = statement;
  let previous = statement.prev();
  while (previous !== null && previous.kind() === "comment" && previous.range().end.line + 1 >= first.range().start.line) {
    first = previous;
    previous = previous.prev();
  }
  return first.range().start.index;
}

// A union's leaves. A union that opens with `|` parses as a nested union, so nested unions flatten into their parent.
const leavesOf = (union: SgNode<TSX>): readonly SgNode<TSX>[] =>
  union.children().flatMap((child) => {
    if (!child.isNamed()) {
      return [];
    }
    return child.kind() === "union_type" ? leavesOf(child) : [child];
  });

// The union's members when it holds two or more string literals and nothing else.
function stringMembers(value: SgNode<TSX>): readonly string[] | undefined {
  const leaves = value.kind() === "union_type" ? leavesOf(value) : [];
  const strings = leaves.filter((leaf) => leaf.kind() === "literal_type" && leaf.children().every((part) => part.kind() === "string"));
  return strings.length === leaves.length && strings.length >= 2 ? strings.map((leaf) => leaf.text()) : undefined;
}

/** The edits that rewrite one planned alias, or the reason it stays. */
function rewrite(alias: SgNode<TSX>, site: Site): readonly Edit[] | Refusal {
  const parent = alias.parent();
  const statement = parent?.kind() === "export_statement" ? parent : alias;
  const name = alias.field("name");
  const value = alias.field("value");
  const members = value === null ? undefined : stringMembers(value);
  if (name === null || value === null || members === undefined || alias.field("type_parameters") !== null) {
    return "shape";
  }
  if (statement.parent()?.kind() !== "program") {
    return "nested";
  }
  const tuple = site.tuple ?? tupleNameFor(name.text());
  if (tuple === undefined) {
    return "name";
  }
  // Any name the file already spells as the tuple's would collide or shadow.
  if (
    statement
      .getRoot()
      .root()
      .find({ rule: { kind: "identifier", regex: `^${tuple}$` } }) !== null
  ) {
    return "taken";
  }
  const at = insertionStart(statement);
  // The tuple stays module-private until a dispatch table or schema imports it; an unused export is a knip finding.
  return [
    { startPos: at, endPos: at, insertedText: `const ${tuple} = [${members.join(", ")}] as const;\n` },
    // From the name through the value, so a union wrapped after `=` collapses onto one line.
    { startPos: name.range().end.index, endPos: value.range().end.index, insertedText: ` = (typeof ${tuple})[number]` },
  ];
}

const codemod: Codemod<TSX> = withCounts((root, options) => {
  const file = root.relativeFilename();
  const sites = readSites(options.params["plan"] ?? DEFAULT_PLAN).filter((site) => splitRowKey(site.alias)?.path === file);
  const rootNode = root.root();
  const edits: Edit[] = [];
  for (const site of sites) {
    const alias = declarationAt(rootNode, splitRowKey(site.alias)?.declaration ?? "");
    if (alias?.kind() !== "type_alias_declaration") {
      failStep(`the plan and the tree disagree: ${site.alias} is no type alias in ${file}`, { file });
    }
    const outcome = rewrite(alias, site);
    if (typeof outcome === "string") {
      count("refused", outcome);
      warn(`refused ${site.alias}: ${outcome}`, { site: site.alias, reason: outcome });
      continue;
    }
    count("rewritten", "alias");
    edits.push(...outcome);
  }
  return Promise.resolve(edits.length === 0 ? null : rootNode.commitEdits(edits));
});

export default codemod;
