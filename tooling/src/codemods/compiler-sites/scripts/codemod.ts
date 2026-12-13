// Rewrites exactly the sites a compiler diagnostic log names after a type change, by a rule chosen per diagnostic code.
// The log is the census and the plan: a site the log does not name is never touched, and a named site no rule handles
// is reported with its code and message, never guessed. A rerun against a fresh log after the apply reports what is left.
// The log is `tsc --pretty false` output written from the target directory, so its paths are relative to the target.

import { ensureImport } from "codemod/ast-edit";
// Untyped nodes: a rule names its node kinds in JSON, and `ensureImport` takes an untyped node.
import type { Codemod, Edit, GetSelector, RuleConfig, SgNode, TypesMap } from "codemod/ast-grep";
import { files } from "codemod/files";
import { warn } from "codemod/runtime";
import { count, withCounts } from "../../tally.ts";

const DEFAULT_LOG = "codemod-compiler-sites.log";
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
   * `$<group>` from the message and `$IN_SCOPE(a|b)`, the first of those names declared in a scope around the site.
   */
  readonly template?: string;
  /** The names the new text needs, each imported once per file. */
  readonly imports?: readonly NamedImport[];
}

const IN_SCOPE = /\$IN_SCOPE\((?<names>[\w$|]+)\)/gu;
const FUNCTION_KINDS: ReadonlySet<string> = new Set([
  "function_declaration",
  "function_expression",
  "arrow_function",
  "method_definition",
  "generator_function_declaration",
]);
const BLOCK_KINDS: ReadonlySet<string> = new Set(["statement_block", "program"]);

function stringList(value: unknown, field: string, id: string): readonly string[] {
  if (!(Array.isArray(value) && value.every((entry) => typeof entry === "string"))) {
    throw new Error(`rule ${id}: ${field} must be a list of strings`);
  }
  return value;
}

function parseRule(entry: unknown, index: number): Rule {
  if (entry === null || typeof entry !== "object") {
    throw new Error(`rule ${index} is not an object`);
  }
  const raw = entry as Record<string, unknown>;
  const id = typeof raw["id"] === "string" ? raw["id"] : `#${index}`;
  const action = ACTIONS.find((each) => each === raw["action"]);
  if (typeof raw["code"] !== "number" || action === undefined) {
    throw new Error(`rule ${id}: code must be a number and action one of ${ACTIONS.join(", ")}`);
  }
  if (!(action === "delete" || typeof raw["template"] === "string")) {
    throw new Error(`rule ${id}: ${action} needs a template`);
  }
  const imports = raw["imports"] === undefined ? [] : (raw["imports"] as unknown[]);
  if (
    !imports.every(
      (each) => each !== null && typeof each === "object" && typeof (each as NamedImport).name === "string" && typeof (each as NamedImport).from === "string",
    )
  ) {
    throw new Error(`rule ${id}: each import needs a name and a from`);
  }
  return {
    id,
    code: raw["code"],
    kinds: stringList(raw["kinds"], "kinds", id),
    action,
    ...(typeof raw["message"] === "string" ? { message: raw["message"] } : {}),
    ...(typeof raw["text"] === "string" ? { text: raw["text"] } : {}),
    ...(typeof raw["template"] === "string" ? { template: raw["template"] } : {}),
    imports: imports as readonly NamedImport[],
  };
}

function readRules(path: string): readonly Rule[] {
  const parsed: unknown = JSON.parse(files.read(path));
  if (!Array.isArray(parsed)) {
    throw new Error(`${path}: expected a list of rules`);
  }
  return parsed.map(parseRule);
}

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

const PARAMETER_NAME: RuleConfig = { rule: { any: [{ kind: "identifier" }, { kind: "shorthand_property_identifier_pattern" }] } };

/** The parameter names a function-like node binds. */
function parameterNames(fn: SgNode): readonly string[] {
  const parameters = fn.field("parameters") ?? fn.field("parameter");
  return (parameters?.findAll(PARAMETER_NAME) ?? []).map((name) => name.text());
}

/** The names `block` itself declares before `node` starts; a declaration in a nested block is that block's own. */
function declaredBefore(block: SgNode, node: SgNode): readonly string[] {
  return block.findAll({ rule: { kind: "variable_declarator" } }).flatMap((declarator) => {
    const name = declarator.field("name");
    const home = declarator.ancestors().find((each) => BLOCK_KINDS.has(each.kind()));
    return name?.kind() === "identifier" && name.range().end.index <= node.range().start.index && home?.id() === block.id() ? [name.text()] : [];
  });
}

/** The names a scope around `node` declares before it: enclosing function parameters, and block declarations above. */
function namesInScope(node: SgNode): ReadonlySet<string> {
  return new Set(
    node.ancestors().flatMap((ancestor) => [
      ...(FUNCTION_KINDS.has(ancestor.kind()) ? parameterNames(ancestor) : []),
      ...(BLOCK_KINDS.has(ancestor.kind()) ? declaredBefore(ancestor, node) : []),
      // `for (const x of xs)` binds `x` for its body; the grammar spells in and of loops alike.
      ...(ancestor.kind() === "for_in_statement" ? (ancestor.field("left")?.findAll(PARAMETER_NAME) ?? []).map((name) => name.text()) : []),
    ]),
  );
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
  const text = template
    .replaceAll(IN_SCOPE, (_whole, names: string) => pick(names) ?? "")
    .replaceAll(/\$<(?<name>\w+)>/gu, (_whole, name: string) => groups[name] ?? "")
    .replaceAll("$NODE", site.text());
  return { text };
}

/**
 * Cut a node out of its parent's list with one of its commas. With a comma after it, the cut runs from the token before
 * it (a comment above stays) through that comma; the last member, with no comma after, takes the comma before it.
 */
function deletion(site: SgNode): Edit {
  const tokens = site.parent()?.children() ?? [];
  const index = tokens.findIndex((token) => token.id() === site.id());
  const after = tokens[index + 1];
  const prior = tokens[index - 1];
  if (after?.kind() === ",") {
    return { startPos: prior?.range().end.index ?? site.range().start.index, endPos: after.range().end.index, insertedText: "" };
  }
  const previous = tokens.slice(0, index).findLast((token) => token.isNamed() && token.kind() !== "comment");
  return { startPos: previous?.range().end.index ?? site.range().start.index, endPos: site.range().end.index, insertedText: "" };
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

interface Fix {
  readonly edit: Edit;
  readonly imports: readonly NamedImport[];
}

function fixFor(rule: Rule, site: SgNode, groups: Readonly<Record<string, string | undefined>>): Fix | { readonly skip: string } {
  if (rule.action === "delete") {
    return { edit: deletion(site), imports: [] };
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
  readonly edits: Edit[];
  /** Each import the file needs, keyed by module and name: the local name it got, and its edit when it is new. */
  readonly imports: Map<string, { readonly local: string; readonly edit: Edit | null }>;
  readonly done: Set<string>;
}

const asImported = ({ name, edit }: { readonly name: string; readonly edit: Edit | null }): { readonly local: string; readonly edit: Edit | null } => ({
  local: name,
  edit,
});

/** Fix one diagnostic into `fixes`, or report why it stays. */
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
  count("rewritten", matched.rule.id);
  let insertedText = fix.edit.insertedText;
  for (const each of fix.imports) {
    const importKey = `${each.from} ${each.name}`;
    const imported = fixes.imports.get(importKey) ?? asImported(ensureImport(rootNode, { from: each.from, name: each.name }));
    fixes.imports.set(importKey, imported);
    // A name the file already uses for something else gets a fresh local name, and the new text must use it.
    const { local } = imported;
    if (local !== each.name) {
      insertedText = insertedText.replaceAll(new RegExp(`\\b${each.name}\\b`, "gu"), local);
    }
  }
  fixes.edits.push({ ...fix.edit, insertedText });
}

const codemod: Codemod<TypesMap> = withCounts((root, options) => {
  const file = root.relativeFilename();
  const diagnostics = readDiagnostics(files.read(options.params["log"] ?? DEFAULT_LOG)).filter((diagnostic) => diagnostic.file === file);
  if (diagnostics.length === 0) {
    return Promise.resolve(null);
  }
  const rules = readRules(options.params["rules"] ?? DEFAULT_RULES);
  const rootNode = root.root();
  const fixes: FileFixes = { file, rules, rootNode, edits: [], imports: new Map(), done: new Set() };
  for (const diagnostic of diagnostics) {
    handle(diagnostic, fixes);
  }
  const edits = [...fixes.edits, ...[...fixes.imports.values()].flatMap(({ edit }) => (edit === null ? [] : [edit]))];
  return Promise.resolve(edits.length === 0 ? null : rootNode.commitEdits(edits));
});

export default codemod;
