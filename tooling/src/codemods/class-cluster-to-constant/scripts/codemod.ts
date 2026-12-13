// Replaces a run of class tokens that a shared constant owns, inside a class string, with that constant, by a map read
// from the target directory: `"flex flex-col gap-field inline-full"` becomes `` `${FIELD_STACK} inline-full` ``, and a
// scattered run `"flex flex-col items-center gap-field"` becomes `` `${FIELD_STACK} items-center` ``. A run is
// what `classRuns` (tooling/src/floor/shared-facts/class-runs.ts) reads, the reader `orb/no-hand-spelled-cluster` refuses with. A
// string that is exactly one cluster becomes the bare constant. Strings that are not class text (an object key, a
// comparison, a module specifier, a type) are left alone. The import is added to the lib barrel's own statement;
// sorting it is Biome's. In a constant's own lib file no import is added, its own declaration is not a run of itself,
// and a run above the declaration that holds it is skipped, since the constant is not yet initialized there.

import type { Codemod, Edit, GetSelector, RuleConfig, SgNode } from "codemod/ast-grep";
import type TS from "codemod/ast-grep/langs/typescript";
import { join } from "path";
import type { ClassRun } from "../../../floor/shared-facts/class-runs.ts";
import { classRuns, largestFirst } from "../../../floor/shared-facts/class-runs.ts";
import { optionalField, planField, planList, planObject, planStrings, readPlan, planString as readString } from "../../lib/plan.ts";
import { count, withCounts } from "../../tally.ts";

const DEFAULT_MAP_FILE = "codemod-cluster-map.json";
const LIB_DIR = "/packages/ui/src/lib/";

interface Cluster {
  readonly name: string;
  readonly classes: ReadonlySet<string>;
  /** The file under `packages/ui/src/lib/` that exports the constant, for a file inside lib that imports it relatively. */
  readonly file: string;
}

interface ClusterMap {
  /** Largest first, so a cluster that contains another claims its tokens before the smaller one. */
  readonly clusters: readonly Cluster[];
  /** Path fragments of files the codemod leaves alone: the constants' own home and files another owner holds. */
  readonly skip: readonly string[];
  /** The module a non-lib file imports the constants from. */
  readonly from: string;
}

const STRINGS: RuleConfig<TS> = { rule: { any: [{ kind: "string" }, { kind: "template_string" }] } };

export const getSelector: GetSelector<TS> = () => STRINGS;

function readMap(targetDir: string, mapFile: string): ClusterMap {
  const parsed = readPlan(join(targetDir, mapFile), (value, at) => {
    const record = planObject(value, at);
    const cluster = planList((entry, where) => {
      const fields = planObject(entry, where);
      return {
        name: planField(fields, where, "name", readString),
        classes: planField(fields, where, "classes", planStrings),
        file: planField(fields, where, "file", readString),
      };
    });
    return {
      clusters: planField(record, at, "clusters", cluster),
      skip: optionalField(record, at, "skip", planStrings),
      from: planField(record, at, "from", readString),
    };
  });
  const clusters = largestFirst(parsed.clusters.map((entry) => ({ name: entry.name, classes: new Set(entry.classes), file: entry.file })));
  return { clusters, skip: parsed.skip ?? [], from: parsed.from };
}

/**
 * The text with each run swapped for a template substitution at its first token. A run's other tokens leave; each
 * class that stays keeps the whitespace that led it, so the site's own classes keep their order and lines.
 */
function substitute(text: string, runs: readonly ClassRun<Cluster>[]): string {
  const firsts = new Map(runs.map((run) => [run.tokens[0]?.start, run.cluster.name]));
  const dropped = new Set(runs.flatMap((run) => run.tokens.slice(1).map((token) => token.start)));
  let out = "";
  let cursor = 0;
  for (const match of text.matchAll(/\S+/gu)) {
    const lead = text.slice(cursor, match.index);
    const at = match.index;
    cursor = at + match[0].length;
    if (dropped.has(at)) {
      continue;
    }
    const name = firsts.get(at);
    out += `${lead}${name === undefined ? match[0] : `\${${name}}`}`;
  }
  return out + text.slice(cursor);
}

/** A run that is every class of the text. */
function wholeRun(text: string, runs: readonly ClassRun<Cluster>[]): ClassRun<Cluster> | undefined {
  const [only] = runs;
  return runs.length === 1 && only !== undefined && only.tokens.length === text.split(/\s+/u).filter(Boolean).length ? only : undefined;
}

const NOT_CLASS_PARENTS: ReadonlySet<string> = new Set([
  "import_statement",
  "export_statement",
  "literal_type",
  "switch_case",
  "enum_assignment",
  "ambient_declaration",
]);
const COMPARISONS: ReadonlySet<string> = new Set(["==", "===", "!=", "!=="]);

/** True when the string is not class text: a key, a comparison, a specifier, a type. */
function isNotClassText(node: SgNode<TS>): boolean {
  const parent = node.parent();
  if (parent === null) {
    return false;
  }
  if (NOT_CLASS_PARENTS.has(parent.kind())) {
    return true;
  }
  if (parent.kind() === "pair") {
    return parent.field("key")?.id() === node.id();
  }
  if (parent.kind() === "binary_expression") {
    return COMPARISONS.has(parent.field("operator")?.text() ?? "");
  }
  if (parent.kind() === "jsx_attribute") {
    const name = parent.child(0)?.text() ?? "";
    return name !== "className" && !name.endsWith("ClassName");
  }
  return false;
}

interface Planned {
  readonly edit: Edit;
  readonly names: readonly string[];
}

/** The runs a piece of one literal's text holds that the rewrite may move. */
type RunsOf = (text: string) => readonly ClassRun<Cluster>[];

// The cluster constant a literal is the initializer of, through `as` and `satisfies`, when this file declares it.
function declaredBy(node: SgNode<TS>, home: ReadonlyMap<string, number>): string | undefined {
  let value = node;
  for (
    let parent = value.parent();
    parent !== null && (parent.kind() === "as_expression" || parent.kind() === "satisfies_expression");
    parent = value.parent()
  ) {
    value = parent;
  }
  const declarator = value.parent();
  const name = declarator?.kind() === "variable_declarator" && declarator.field("value")?.id() === value.id() ? declarator.field("name")?.text() : undefined;
  return name !== undefined && home.has(name) ? name : undefined;
}

// Where this file declares each cluster it is the home of: the end of its top-level declaration.
function homeDeclarations(rootNode: SgNode<TS>, filename: string, clusters: readonly Cluster[]): ReadonlyMap<string, number> {
  const own = new Set(clusters.filter((cluster) => filename.endsWith(`${LIB_DIR}${cluster.file}`)).map((cluster) => cluster.name));
  const declared = new Map<string, number>();
  for (const declarator of rootNode.findAll({
    rule: { kind: "variable_declarator", inside: { kind: "lexical_declaration", inside: { any: [{ kind: "program" }, { kind: "export_statement" }] } } },
  })) {
    const name = declarator.field("name")?.text();
    if (name !== undefined && own.has(name)) {
      declared.set(name, declarator.range().end.index);
    }
  }
  return declared;
}

// A literal's own constant claims its run, and a constant declared in this file below the literal cannot be read there.
function runsFor(node: SgNode<TS>, clusters: readonly Cluster[], home: ReadonlyMap<string, number>): RunsOf {
  const claimed = declaredBy(node, home);
  const at = node.range().start.index;
  return (text) =>
    classRuns(text, clusters, claimed).filter((run) => {
      const declaredEnd = home.get(run.cluster.name);
      if (declaredEnd !== undefined && declaredEnd > at) {
        count("skipped", "declared below its use");
        return false;
      }
      return true;
    });
}

/** The edit for one string literal, or undefined when it holds no run or cannot be rewritten safely. */
function planString(node: SgNode<TS>, runsOf: RunsOf): Planned | undefined {
  const fragments = node.children().filter((child) => child.kind() === "string_fragment");
  const clean = fragments.length === 1 && node.children().every((child) => child.kind() !== "escape_sequence");
  const fragment = fragments[0];
  if (!clean || fragment === undefined) {
    return undefined;
  }
  const text = fragment.text();
  const runs = runsOf(text);
  if (runs.length === 0) {
    return undefined;
  }
  const inAttribute = node.parent()?.kind() === "jsx_attribute";
  const whole = wholeRun(text, runs);
  const names = runs.map((run) => run.cluster.name);
  if (whole !== undefined) {
    return { edit: node.replace(inAttribute ? `{${whole.cluster.name}}` : whole.cluster.name), names };
  }
  if (text.includes("`") || text.includes("${") || text.includes("\\")) {
    count("skipped", "string cannot become a template");
    return undefined;
  }
  const template = `\`${substitute(text, runs)}\``;
  return { edit: node.replace(inAttribute ? `{${template}}` : template), names };
}

/** The edits for one template literal: its own text chunks, or the whole literal when it is one cluster. */
function planTemplate(node: SgNode<TS>, runsOf: RunsOf): readonly Planned[] {
  const fragments = node.children().filter((child) => child.kind() === "string_fragment");
  const hasSubstitution = node.children().some((child) => child.kind() === "template_substitution");
  const only = fragments[0];
  if (!hasSubstitution && fragments.length === 1 && only !== undefined) {
    const runs = runsOf(only.text());
    const whole = wholeRun(only.text(), runs);
    if (whole !== undefined) {
      return [{ edit: node.replace(whole.cluster.name), names: [whole.cluster.name] }];
    }
  }
  return fragments.flatMap((fragment) => {
    const runs = runsOf(fragment.text());
    return runs.length === 0 ? [] : [{ edit: fragment.replace(substitute(fragment.text(), runs)), names: runs.map((run) => run.cluster.name) }];
  });
}

const LIB_BARREL = /^["'](?:#lib|@orb\/ui\/lib|(?:\.\.\/)+lib\/index\.ts)["']$/u;

/** The edit that makes `names` importable: into the lib barrel's own statement, or a new line after the last import. */
function importEdit(rootNode: SgNode<TS>, filename: string, names: readonly string[], map: ClusterMap): Edit | undefined {
  const inLib = filename.includes(LIB_DIR);
  const imports = rootNode.findAll({ rule: { kind: "import_statement" } });
  const bound = new Set(imports.flatMap((statement) => statement.findAll({ rule: { kind: "import_specifier" } }).map((specifier) => specifier.text())));
  const missing = [...new Set(names)].filter((name) => !bound.has(name)).sort();
  if (missing.length === 0) {
    return undefined;
  }
  if (inLib) {
    const byFile = new Map<string, string[]>();
    for (const name of missing) {
      const file = map.clusters.find((cluster) => cluster.name === name)?.file ?? "";
      byFile.set(file, [...(byFile.get(file) ?? []), name]);
    }
    const lines = [...byFile].map(([file, list]) => `import { ${list.join(", ")} } from "./${file}";\n`).join("");
    const last = imports.at(-1);
    return last === undefined
      ? { startPos: 0, endPos: 0, insertedText: lines }
      : { startPos: last.range().end.index, endPos: last.range().end.index, insertedText: `\n${lines.trimEnd()}` };
  }
  const barrel = imports.find((statement) => LIB_BARREL.test(statement.field("source")?.text() ?? "") && !statement.text().startsWith("import type"));
  const specifiers = barrel?.findAll({ rule: { kind: "import_specifier" } }) ?? [];
  const lastSpecifier = specifiers.at(-1);
  if (lastSpecifier !== undefined) {
    return { startPos: lastSpecifier.range().end.index, endPos: lastSpecifier.range().end.index, insertedText: `, ${missing.join(", ")}` };
  }
  const line = `import { ${missing.join(", ")} } from "${map.from}";`;
  const last = imports.at(-1);
  return last === undefined
    ? { startPos: 0, endPos: 0, insertedText: `${line}\n` }
    : { startPos: last.range().end.index, endPos: last.range().end.index, insertedText: `\n${line}` };
}

const codemod: Codemod<TS> = withCounts((root, options) => {
  const map = readMap(options.targetDir, options.params["map"] ?? DEFAULT_MAP_FILE);
  const filename = root.filename();
  if (map.skip.some((fragment) => filename.includes(fragment))) {
    return Promise.resolve(null);
  }
  const rootNode = root.root();
  const home = homeDeclarations(rootNode, filename, map.clusters);
  const planned: Planned[] = [];
  for (const node of options.matches ?? rootNode.findAll(STRINGS)) {
    if (isNotClassText(node)) {
      continue;
    }
    const runsOf = runsFor(node, map.clusters, home);
    const found =
      node.kind() === "template_string" ? planTemplate(node, runsOf) : [planString(node, runsOf)].flatMap((plan) => (plan === undefined ? [] : [plan]));
    planned.push(...found);
  }
  if (planned.length === 0) {
    return Promise.resolve(null);
  }
  const edits = planned.map((plan) => plan.edit);
  // A constant this file declares is in scope already.
  const importing = importEdit(
    rootNode,
    filename,
    planned.flatMap((plan) => plan.names).filter((name) => !home.has(name)),
    map,
  );
  for (const name of planned.flatMap((plan) => plan.names)) {
    count("moved", name);
  }
  if (importing === undefined) {
    return Promise.resolve(rootNode.commitEdits(edits));
  }
  return Promise.resolve(rootNode.commitEdits([...edits, importing]));
});

export default codemod;
