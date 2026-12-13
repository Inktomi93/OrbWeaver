// Hands each planned call a value read from its nearest enclosing parameter: `getLog()` becomes `getLog(ctx.logger)`
// when the nearest function binding one of the plan's binder names binds `ctx`. The callee must be the plan's import,
// proved through the semantic lookup, so a local function of the same name stays. A call with no binder in scope, a
// value already in the planned position, or a skipped position with no filler is refused with its reason.

import type { Codemod, Edit, GetSelector, RuleConfig, SgNode } from "codemod/ast-grep";
// The TSX grammar is a superset; the TypeScript step's nodes carry the same kinds.
import type TSX from "codemod/ast-grep/langs/tsx";
import { files } from "codemod/files";
import { warn } from "codemod/runtime";
import { symbols } from "codemod/semantic";
import { count, withCounts } from "../../tally.ts";

const DEFAULT_PLAN = "codemod-thread-parameter.json";

/** One value to thread: which calls take it, where, and from which parameter. */
interface Thread {
  /** The callee's exported name. */
  readonly callee: string;
  /** The path, or a path suffix, of the file that declares it: an import that resolves must reach this declaration. */
  readonly declaredIn: string;
  /** The specifier an import must spell when its module does not resolve in the workspace. */
  readonly from: string;
  /** The 0-based argument position the value takes. */
  readonly argument: number;
  /** The parameter names that carry the value, nearest enclosing function first. */
  readonly binders: readonly string[];
  /** The member read off the binder: `logger` gives `ctx.logger`. */
  readonly field: string;
  /** The text for each position before `argument` a call leaves out, by position. */
  readonly fill: readonly string[];
  /** `<path>#<enclosing names>#<ordinal>` keys of the calls to change; absent, every call of the callee. */
  readonly sites?: readonly string[];
}

const CALL: RuleConfig<TSX> = { rule: { kind: "call_expression", has: { field: "function", kind: "identifier" } } };
const FUNCTION_KINDS: ReadonlySet<string> = new Set([
  "function_declaration",
  "function_expression",
  "arrow_function",
  "method_definition",
  "generator_function_declaration",
]);
const NAMED_FUNCTION_KINDS: ReadonlySet<string> = new Set(["function_declaration", "generator_function_declaration", "method_definition", "class_declaration"]);
// A declarator or an object member names the function it holds in this field: `const send = () => ...`, `{ send: () => ... }`.
const HOLDER_FIELDS: ReadonlyMap<string, "name" | "key"> = new Map([
  ["variable_declarator", "name"],
  ["pair", "key"],
]);
const PARAMETER_KINDS: ReadonlySet<string> = new Set(["required_parameter", "optional_parameter"]);

/** Every call of a plain name; the plan decides which ones change. */
export const getSelector: GetSelector<TSX> = () => CALL;

function strings(value: unknown, field: string, index: number): readonly string[] {
  if (!(Array.isArray(value) && value.every((entry) => typeof entry === "string"))) {
    throw new Error(`thread ${index}: ${field} must be a list of strings`);
  }
  return value;
}

function parseThread(entry: unknown, index: number): Thread {
  if (entry === null || typeof entry !== "object") {
    throw new Error(`thread ${index} is not an object`);
  }
  const raw = entry as Record<string, unknown>;
  const { callee, declaredIn, from, argument, field } = raw;
  if (typeof callee !== "string" || typeof declaredIn !== "string" || typeof from !== "string" || typeof field !== "string" || typeof argument !== "number") {
    throw new Error(`thread ${index}: callee, declaredIn, from and field must be strings and argument a number`);
  }
  return {
    callee,
    declaredIn,
    from,
    argument,
    field,
    binders: strings(raw["binders"], "binders", index),
    fill: raw["fill"] === undefined ? [] : strings(raw["fill"], "fill", index),
    ...(raw["sites"] === undefined ? {} : { sites: strings(raw["sites"], "sites", index) }),
  };
}

function readPlan(path: string): readonly Thread[] {
  const parsed: unknown = JSON.parse(files.read(path));
  if (!Array.isArray(parsed)) {
    throw new Error(`${path}: expected a list of threads`);
  }
  return parsed.map(parseThread);
}

// A parameter binds its own identifier, or the top-level shorthand names of a destructured object (`{ ctx, input }`, the
// tRPC procedure shape). A renamed or nested destructure binds no binder under its name.
function patternNames(pattern: SgNode<TSX>): readonly string[] {
  if (pattern.is("identifier")) {
    return [pattern.text()];
  }
  if (pattern.is("object_pattern")) {
    return pattern
      .children()
      .filter((child) => child.is("shorthand_property_identifier_pattern"))
      .map((child) => child.text());
  }
  return [];
}

function parameterNames(fn: SgNode<TSX>): readonly string[] {
  const bare = fn.field("parameter");
  if (bare !== null) {
    return patternNames(bare);
  }
  return (fn.field("parameters")?.children() ?? [])
    .filter((child) => PARAMETER_KINDS.has(child.kind()))
    .flatMap((child) => {
      const pattern = child.field("pattern");
      return pattern === null ? [] : patternNames(pattern);
    });
}

/** The binder the nearest enclosing function binds, or undefined when no enclosing function binds one. */
function nearestBinder(call: SgNode<TSX>, binders: readonly string[]): string | undefined {
  for (const fn of call.ancestors().filter((ancestor) => FUNCTION_KINDS.has(ancestor.kind()))) {
    const bound = binders.find((binder) => parameterNames(fn).includes(binder));
    if (bound !== undefined) {
      return bound;
    }
  }
  return undefined;
}

/** The name a declaration gives the function it holds, or undefined for an anonymous one. */
function declaredName(node: SgNode<TSX>): string | undefined {
  if (NAMED_FUNCTION_KINDS.has(node.kind())) {
    return node.field("name")?.text();
  }
  const holder = HOLDER_FIELDS.get(node.kind());
  const value = holder === undefined ? null : node.field("value");
  return holder !== undefined && value !== null && FUNCTION_KINDS.has(value.kind()) ? node.field(holder)?.text() : undefined;
}

/** The names of the declarations around `call`, outermost first, joined by dots; `module` at the top level. */
function scopeNames(call: SgNode<TSX>): string {
  const names = call
    .ancestors()
    .map(declaredName)
    .filter((name) => name !== undefined)
    .toReversed();
  return names.length === 0 ? "module" : names.join(".");
}

/** The module and exported name the import binding `localName` reads, from the file's own import statements. */
function importedAs(root: SgNode<TSX>, localName: string): { readonly from: string; readonly name: string } | null {
  for (const statement of root.findAll({ rule: { kind: "import_statement" } })) {
    const from = statement
      .field("source")
      ?.find({ rule: { kind: "string_fragment" } })
      ?.text();
    for (const specifier of statement.findAll({ rule: { kind: "import_specifier" } })) {
      const name = specifier.field("name");
      if (from !== undefined && name !== null && (specifier.field("alias") ?? name).text() === localName) {
        return { from, name: name.text() };
      }
    }
  }
  return null;
}

/** Whether the callee resolves to the thread's import: an import, never a local of the same text, from that module. */
function isPlannedCallee(callee: SgNode<TSX>, thread: Thread, language: string): boolean {
  const [definition] = symbols(language === "tsx" ? "tsx" : "typescript").definition.get(callee.key()) ?? [];
  if (definition === undefined) {
    return false;
  }
  // `external` is an import whose module resolves in the workspace: the node is the declaration itself, reached through
  // any specifier or barrel. The run's target sets the workspace, so it must hold the declaring file.
  if (definition.kind === "external") {
    return definition.node.getRoot().relativeFilename().endsWith(thread.declaredIn) && definition.node.text() === thread.callee;
  }
  // A module that does not resolve leaves the import itself as the definition; its specifier is all there is to check.
  const imported = definition.node.ancestors().some((ancestor) => ancestor.kind() === "import_statement");
  const binding = imported ? importedAs(callee.getRoot().root(), callee.text()) : null;
  return binding?.from === thread.from && binding.name === thread.callee;
}

// A call whose position already holds a value is threaded already, or takes its own; a rerun counts it and moves on.
const PRESENT = { present: true } as const;

/** The edit that puts `value` at the thread's position, the mark of a call that has one, or the reason the call stays. */
function threadEdit(call: SgNode<TSX>, thread: Thread): Edit | typeof PRESENT | { readonly skip: string } {
  const args = call.field("arguments");
  const given = (args?.children() ?? []).filter((child) => child.isNamed() && child.kind() !== "comment");
  if (args === null || given.length > thread.argument) {
    return PRESENT;
  }
  const binder = nearestBinder(call, thread.binders);
  if (binder === undefined) {
    return { skip: `no enclosing parameter is one of ${thread.binders.join(", ")}` };
  }
  const value = `${binder}.${thread.field}`;
  const filler = Array.from({ length: thread.argument - given.length }, (_unused, offset) => thread.fill[given.length + offset]);
  if (filler.some((text) => text === undefined)) {
    return { skip: "a skipped position has no filler" };
  }
  const added = [...filler, value];
  const last = given.at(-1);
  if (last === undefined) {
    return args.replace(`(${added.join(", ")})`);
  }
  const end = last.range().end.index;
  return { startPos: end, endPos: end, insertedText: added.map((text) => `, ${text}`).join("") };
}

const codemod: Codemod<TSX> = withCounts((root, options) => {
  const file = root.relativeFilename();
  const threads = readPlan(options.params["plan"] ?? DEFAULT_PLAN);
  const rootNode = root.root();
  const edits: Edit[] = [];
  const ordinals = new Map<string, number>();
  for (const call of options.matches ?? rootNode.findAll(CALL)) {
    const callee = call.field("function");
    const thread = threads.find((each) => callee?.text() === each.callee || (callee !== null && importedAs(rootNode, callee.text())?.name === each.callee));
    if (callee === null || thread === undefined || !isPlannedCallee(callee, thread, options.language)) {
      continue;
    }
    // A site is keyed by where it sits, never by its line: `<path>#<enclosing names>#<ordinal>`, the ordinal counting
    // this callee's calls in that scope in source order, so an edit above the site leaves its key alone.
    const scope = `${file}#${scopeNames(call)}`;
    const ordinal = ordinals.get(scope) ?? 0;
    ordinals.set(scope, ordinal + 1);
    const key = `${scope}#${ordinal}`;
    if (!(thread.sites?.includes(key) ?? true)) {
      continue;
    }
    const edit = threadEdit(call, thread);
    if ("present" in edit) {
      count("present", thread.callee);
      continue;
    }
    if ("skip" in edit) {
      count("refused", thread.callee);
      warn(`refused ${key} ${thread.callee}: ${edit.skip}`, { site: key });
      continue;
    }
    count("threaded", thread.callee);
    edits.push(edit);
  }
  return Promise.resolve(edits.length === 0 ? null : rootNode.commitEdits(edits));
});

export default codemod;
