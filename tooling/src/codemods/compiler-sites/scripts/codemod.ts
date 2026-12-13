// Rewrites exactly the sites a compiler diagnostic log names after a type change, by a rule chosen per diagnostic code.
// The log is the census and the plan: a site the log does not name is never touched, and a named site no rule handles
// is reported with its code and message, never guessed. A rerun against a fresh log after the apply reports what is left.
// The log is `tsc --pretty false` output written from the target directory, so its paths are relative to the target.

import { ensureImport } from "codemod/ast-edit";
// Untyped nodes: a rule names its node kinds in JSON, and `ensureImport` takes an untyped node.
import type { Codemod, Edit, GetSelector, SgNode, TypesMap } from "codemod/ast-grep";
import { files } from "codemod/files";
import { warn } from "codemod/runtime";
import { deleteMembers } from "../../lib/members.ts";
import type { PlanReader } from "../../lib/plan.ts";
import { optionalField, PlanError, planField, planList, planNumber, planObject, planString, planStrings, readPlan } from "../../lib/plan.ts";
import { namesInScope } from "../../lib/scope.ts";
import { count, withCounts } from "../../tally.ts";

const DEFAULT_LOG = "codemod-compiler-sites.txt";
const DEFAULT_RULES = "codemod-compiler-sites.json";

const DIAGNOSTIC_LINE = /^(?<file>[^(]+)\((?<line>\d+),(?<column>\d+)\): error TS(?<code>\d+): (?<message>.*)$/u;

/** One compiler diagnostic: the file relative to the target, its 1-based line and column, the code and the message. */
export interface Diagnostic {
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly code: number;
  readonly message: string;
}

/** Every error line of a `tsc --pretty false` log; continuation lines and summaries are not diagnostics. */
export function readDiagnostics(log: string): readonly Diagnostic[] {
  return log.split(/\r?\n/u).flatMap((raw) => {
    const groups = DIAGNOSTIC_LINE.exec(raw)?.groups;
    if (groups === undefined) {
      return [];
    }
    return [
      {
        file: groups["file"] ?? "",
        line: Number(groups["line"]),
        column: Number(groups["column"]),
        code: Number(groups["code"]),
        message: groups["message"] ?? "",
      },
    ];
  });
}

const ACTIONS = ["replace", "delete", "add-property"] as const;
type Action = (typeof ACTIONS)[number];

interface NamedImport {
  readonly name: string;
  readonly from: string;
}

/** How one kind of diagnostic is fixed. */
interface Rule {
  readonly id: string;
  readonly code: number;
  /** A regular expression the message must match; its named groups fill `$<name>` in the template. */
  readonly message?: string;
  /** The innermost node of one of these kinds around the diagnostic's position is the site. */
  readonly kinds: readonly string[];
  /** A regular expression the site's text must match. */
  readonly text?: string;
  readonly action: Action;
  /**
   * `replace`: the new text, with `$NODE` for the site's text. `add-property`: the `name: value` to add. Either may hold
   * `$<group>` from the message, `$IN_SCOPE(a|b)`, the first of those names declared in a scope around the site, and
   * `$PROP(a|b)`, the value of the first of those properties the site object spells, a shorthand's value being its name.
   */
  readonly template?: string;
  /** The names the new text needs, each imported once per file. */
  readonly imports?: readonly NamedImport[];
}

const IN_SCOPE = /\$IN_SCOPE\((?<names>[\w$|]+)\)/gu;
const PROP = /\$PROP\((?<names>[\w$|]+)\)/gu;

// The value text of the site object's own `name` property: a `name: value` pair or a `name` shorthand. A computed or
// quoted key and a spread are not read, so a value they may carry is never guessed.
function propertyValue(site: SgNode, name: string): string | undefined {
  for (const member of site.children()) {
    if (member.kind() === "shorthand_property_identifier" && member.text() === name) {
      return name;
    }
    const key = member.kind() === "pair" ? member.field("key") : null;
    if (key?.kind() === "property_identifier" && key.text() === name) {
      return member.field("value")?.text();
    }
  }
  return undefined;
}
const readImport: PlanReader<NamedImport> = (value, at) => {
  const record = planObject(value, at);
  return { name: planField(record, at, "name", planString), from: planField(record, at, "from", planString) };
};

const readAction: PlanReader<Action> = (value, at) => {
  const action = ACTIONS.find((each) => each === value);
  if (action === undefined) {
    throw new PlanError(at, `one of ${ACTIONS.join(", ")}`);
  }
  return action;
};

const readRule: PlanReader<Rule> = (value, at) => {
  const record = planObject(value, at);
  const action = planField(record, at, "action", readAction);
  const template = optionalField(record, at, "template", planString);
  if (action !== "delete" && template === undefined) {
    throw new PlanError(`${at}.template`, `a string for the ${action} action`);
  }
  const message = optionalField(record, at, "message", planString);
  const text = optionalField(record, at, "text", planString);
  return {
    id: optionalField(record, at, "id", planString) ?? at,
    code: planField(record, at, "code", planNumber),
    kinds: planField(record, at, "kinds", planStrings),
    action,
    ...(message === undefined ? {} : { message }),
    ...(text === undefined ? {} : { text }),
    ...(template === undefined ? {} : { template }),
    imports: optionalField(record, at, "imports", planList(readImport)) ?? [],
  };
};

/** Every file with a diagnostic, relative to the target: the workflow visits only these. */
export function filesNamed(log: string): readonly string[] {
  return [...new Set(readDiagnostics(log).map((diagnostic) => diagnostic.file))].toSorted();
}

/** The file selector: the transform reads its own file's diagnostics, so every file reaches it. */
export const getSelector: GetSelector<TypesMap> = () => ({ rule: { kind: "program" } });

const before = (line: number, column: number, other: { readonly line: number; readonly column: number }): boolean =>
  other.line < line || (other.line === line && other.column <= column);

/** The innermost node of one of `kinds` whose range holds the diagnostic's 1-based position. */
function siteAt(rootNode: SgNode, diagnostic: Diagnostic, kinds: readonly string[]): SgNode | null {
  const line = diagnostic.line - 1;
  const column = diagnostic.column - 1;
  const holding = rootNode
    .findAll({ rule: { any: kinds.map((kind) => ({ kind })) } })
    .filter((node) => before(line, column, node.range().start) && !before(line, column, node.range().end));
  return holding.toSorted((a, b) => a.range().end.index - a.range().start.index - (b.range().end.index - b.range().start.index))[0] ?? null;
}

/** The template with its placeholders filled, or the reason it cannot be filled. */
function expand(template: string, site: SgNode, groups: Readonly<Record<string, string | undefined>>): { readonly text: string } | { readonly skip: string } {
  const scope = template.includes("$IN_SCOPE(") ? namesInScope(site) : new Set<string>();
  const pick = (names: string): string | undefined => names.split("|").find((name) => scope.has(name));
  const lists = [...template.matchAll(IN_SCOPE)].map((match) => match.groups?.["names"] ?? "");
  const unfilled = lists.find((names) => pick(names) === undefined);
  if (unfilled !== undefined) {
    return { skip: `none of ${unfilled} is in scope` };
  }
  const prop = (names: string): string | undefined =>
    site.kind() === "object"
      ? names
          .split("|")
          .map((name) => propertyValue(site, name))
          .find((value) => value !== undefined)
      : undefined;
  const absent = [...template.matchAll(PROP)].map((match) => match.groups?.["names"] ?? "").find((names) => prop(names) === undefined);
  if (absent !== undefined) {
    return { skip: `the site spells none of the properties ${absent}` };
  }
  const text = template
    .replaceAll(IN_SCOPE, (_whole, names: string) => pick(names) ?? "")
    .replaceAll(PROP, (_whole, names: string) => prop(names) ?? "")
    .replaceAll(/\$<(?<name>\w+)>/gu, (_whole, name: string) => groups[name] ?? "")
    .replaceAll("$NODE", site.text());
  return { text };
}

/** Add `name: value` to an object literal, after its last member. */
function addition(site: SgNode, property: string): Edit {
  const members = site.children().filter((child) => child.isNamed() && child.kind() !== "comment");
  const last = members.at(-1);
  if (last === undefined) {
    return site.replace(`{ ${property} }`);
  }
  const at = last.range().end.index;
  return { startPos: at, endPos: at, insertedText: `, ${property}` };
}

// A `delete` names its node: the deletions in one list are made together, so neighbours share their commas.
type Fix = { readonly edit: Edit; readonly imports: readonly NamedImport[] } | { readonly remove: SgNode };

function fixFor(rule: Rule, site: SgNode, groups: Readonly<Record<string, string | undefined>>): Fix | { readonly skip: string } {
  if (rule.action === "delete") {
    return { remove: site };
  }
  const expanded = expand(rule.template ?? "", site, groups);
  if ("skip" in expanded) {
    return expanded;
  }
  if (rule.action === "add-property") {
    return site.kind() === "object"
      ? { edit: addition(site, expanded.text), imports: rule.imports ?? [] }
      : { skip: `the site is ${site.kind()}, not an object` };
  }
  return { edit: site.replace(expanded.text), imports: rule.imports ?? [] };
}

/** The first rule whose code, message, site kind and site text fit the diagnostic, with its site. */
function ruleFor(rules: readonly Rule[], rootNode: SgNode, diagnostic: Diagnostic): { readonly rule: Rule; readonly site: SgNode } | undefined {
  const fits = (rule: Rule): boolean => rule.code === diagnostic.code && (rule.message === undefined || new RegExp(rule.message, "u").test(diagnostic.message));
  return rules.filter(fits).flatMap((rule) => {
    const site = siteAt(rootNode, diagnostic, rule.kinds);
    return site !== null && (rule.text === undefined || new RegExp(rule.text, "u").test(site.text())) ? [{ rule, site }] : [];
  })[0];
}

interface FileFixes {
  readonly file: string;
  readonly rules: readonly Rule[];
  readonly rootNode: SgNode;
  /** The fixes to apply, in log order, before nested ones are dropped. */
  readonly planned: Planned[];
  /** Each import the file needs, keyed by module and name: the local name it got, and its edit when it is new. */
  readonly imports: Map<string, { readonly local: string; readonly edit: Edit | null }>;
  readonly done: Set<string>;
}

const asImported = ({ name, edit }: { readonly name: string; readonly edit: Edit | null }): { readonly local: string; readonly edit: Edit | null } => ({
  local: name,
  edit,
});

/** One site's fix, held until every diagnostic is read so a site inside another can give way. */
interface Planned {
  readonly at: string;
  readonly line: number;
  readonly ruleId: string;
  readonly site: SgNode;
  readonly fix: Exclude<Fix, { readonly skip: string }>;
}

/** Plan one diagnostic's fix into `fixes`, or report why it stays. */
function handle(diagnostic: Diagnostic, fixes: FileFixes): void {
  const { file, rules, rootNode } = fixes;
  const at = `${file}:${diagnostic.line}:${diagnostic.column} TS${diagnostic.code}`;
  const matched = ruleFor(rules, rootNode, diagnostic);
  if (matched === undefined) {
    count("unhandled", `TS${diagnostic.code}`);
    warn(`no rule handles ${at}: ${diagnostic.message}`, { file, line: diagnostic.line, code: diagnostic.code });
    return;
  }
  // Two diagnostics on one site under one rule fix it once.
  const key = `${matched.rule.id}@${matched.site.range().start.index}`;
  if (fixes.done.has(key)) {
    count("duplicate", matched.rule.id);
    return;
  }
  fixes.done.add(key);
  const groups = (matched.rule.message === undefined ? undefined : new RegExp(matched.rule.message, "u").exec(diagnostic.message)?.groups) ?? {};
  const fix = fixFor(matched.rule, matched.site, groups);
  if ("skip" in fix) {
    count("skipped", matched.rule.id);
    warn(`skipped ${at} under ${matched.rule.id}: ${fix.skip}`, { file, line: diagnostic.line, rule: matched.rule.id });
    return;
  }
  fixes.planned.push({ at, line: diagnostic.line, ruleId: matched.rule.id, site: matched.site, fix });
}

const within = (inner: SgNode, outer: SgNode): boolean =>
  outer.range().start.index <= inner.range().start.index && inner.range().end.index <= outer.range().end.index;

// Where a fix's edit stops: its edit's end, or for a deletion the end of the member it removes.
const reach = ({ fix, site }: Planned): number => ("edit" in fix ? fix.edit.endPos : site.range().end.index);

// An add-property outer only inserts after its last member, so an inner fix that ends before that point applies beside
// it; one that reaches the point would overlap the insertion.
function blocks(outer: Planned, inner: Planned): boolean {
  const insertion = "edit" in outer.fix && outer.fix.edit.startPos === outer.fix.edit.endPos ? outer.fix.edit.startPos : undefined;
  return insertion === undefined || reach(inner) >= insertion;
}

// A site inside another planned site is dropped when the outer edit rewrites or removes its text, so the two cannot
// both apply, and a rerun against a fresh log reaches the inner site if it still errs. The earlier of two equal sites
// stays.
function outermost(fixes: FileFixes): readonly Planned[] {
  return fixes.planned.filter((each, index) => {
    const outer = fixes.planned.find(
      (other, otherIndex) =>
        otherIndex !== index && within(each.site, other.site) && (!within(other.site, each.site) || otherIndex < index) && blocks(other, each),
    );
    if (outer === undefined) {
      return true;
    }
    count("nested", each.ruleId);
    warn(`skipped ${each.at} under ${each.ruleId}: it sits inside the site ${outer.at} rewrites; rerun on a fresh log`, {
      file: fixes.file,
      line: each.line,
      rule: each.ruleId,
    });
    return false;
  });
}

/** The edits of the kept fixes, with the imports their text needs. */
function applied(fixes: FileFixes, kept: readonly Planned[]): readonly Edit[] {
  const edits: Edit[] = [];
  const removed: SgNode[] = [];
  for (const { ruleId, fix } of kept) {
    count("rewritten", ruleId);
    if ("remove" in fix) {
      removed.push(fix.remove);
    } else {
      edits.push(withImports(fixes, fix));
    }
  }
  const imports = [...fixes.imports.values()].flatMap(({ edit }) => (edit === null ? [] : [edit]));
  return [...edits, ...deleteMembers(removed), ...imports];
}

// The fix's edit, its text using the local name each import it needs got in this file.
function withImports(fixes: FileFixes, fix: { readonly edit: Edit; readonly imports: readonly NamedImport[] }): Edit {
  const { rootNode } = fixes;
  let insertedText = fix.edit.insertedText;
  for (const each of fix.imports) {
    const imported = fixes.imports.getOrInsertComputed(`${each.from} ${each.name}`, () =>
      asImported(ensureImport(rootNode, { from: each.from, name: each.name })),
    );
    // A name the file already uses for something else gets a fresh local name, and the new text must use it.
    const { local } = imported;
    if (local !== each.name) {
      insertedText = insertedText.replaceAll(new RegExp(`\\b${each.name}\\b`, "gu"), local);
    }
  }
  return { ...fix.edit, insertedText };
}

const codemod: Codemod<TypesMap> = withCounts((root, options) => {
  const file = root.relativeFilename();
  const diagnostics = readDiagnostics(files.read(options.params["log"] ?? DEFAULT_LOG)).filter((diagnostic) => diagnostic.file === file);
  if (diagnostics.length === 0) {
    return Promise.resolve(null);
  }
  const rules = readPlan(options.params["rules"] ?? DEFAULT_RULES, planList(readRule));
  const rootNode = root.root();
  const fixes: FileFixes = { file, rules, rootNode, planned: [], imports: new Map(), done: new Set() };
  for (const diagnostic of diagnostics) {
    handle(diagnostic, fixes);
  }
  const edits = applied(fixes, outermost(fixes));
  return Promise.resolve(edits.length === 0 ? null : rootNode.commitEdits([...edits]));
});

export default codemod;
