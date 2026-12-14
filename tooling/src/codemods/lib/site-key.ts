// The keys a site plan names sites by, the codemod side of the contract `tooling/src/unwired/questions/site-plan.ts` builds
// from the checker. Both sides compute each part from syntax alone, so a plan written there names the sites a codemod
// reaches here. A key never carries a line: an edit above a site leaves its key alone.
//
// - A use site is `<path>#<enclosing names>#<reference kind>#<ordinal>`. A function, generator, method or class
//   declaration names the scope it opens, and so does a variable declarator or object member whose value is an arrow or
//   a plain function expression; `module` stands for no name. The ordinal is 0-based and counts the target's sites of
//   the same reference kind in that scope, in source order, so the kind is part of the key: without it an import and a
//   call in one scope share `#0`.
// - A declaration is the review ledger's row key `<path>:Home.member` (docs/law/unwired-fields-scan.md, "Row keys and
//   the review ledger").
// - `<path>` is relative to the target: a run whose target is the repository root writes the plan's paths.

import type { Syntax } from "./syntax.ts";

/**
 * What a site does, first match wins; the members and their order are `REFERENCE_KINDS` in site-plan.ts. The grammar
 * does not parse a comment's text, so this side never meets a `doc` site.
 */
export const REFERENCE_KINDS = ["literal", "doc", "import", "export", "declaration", "jsx", "type", "call", "new", "value"] as const;
export type ReferenceKind = (typeof REFERENCE_KINDS)[number];

const MODULE_SCOPE = "module";
const KEY_JOIN = "#";
const NAME_JOIN = ".";
const ROW_JOIN = ":";

const FUNCTION_VALUES: ReadonlySet<string> = new Set(["function_expression", "arrow_function"]);
// The kinds whose own name names the scope they open. An abstract class, a signature and a generator expression have
// other kinds and name nothing, as on the checker side.
const SCOPE_NAMERS: ReadonlySet<string> = new Set(["class_declaration", "function_declaration", "generator_function_declaration", "method_definition"]);
// A declarator or an object member names the function it holds in this field.
const HOLDER_FIELDS: ReadonlyMap<string, string> = new Map([
  ["variable_declarator", "name"],
  ["pair", "key"],
]);

// The name a node gives the scope it opens, or undefined.
function scopeName<N extends Syntax<N>>(node: N): string | undefined {
  if (SCOPE_NAMERS.has(node.kind())) {
    return node.field("name")?.text();
  }
  const holder = HOLDER_FIELDS.get(node.kind());
  const value = holder === undefined ? null : node.field("value");
  return holder !== undefined && value !== null && FUNCTION_VALUES.has(value.kind()) ? node.field(holder)?.text() : undefined;
}

/** The names of the scopes around `node`, outermost first, joined by dots; `module` at the top level. */
export function enclosingNames<N extends Syntax<N>>(node: N): string {
  const names = node
    .ancestors()
    .map(scopeName)
    .filter((name) => name !== undefined)
    .toReversed();
  return names.length === 0 ? MODULE_SCOPE : names.join(NAME_JOIN);
}

// Each declaring kind and the field that holds its name, as the checker side's DECLARING set.
const NAME_FIELDS: ReadonlyMap<string, string> = new Map([
  ["variable_declarator", "name"],
  ["function_declaration", "name"],
  ["generator_function_declaration", "name"],
  ["function_expression", "name"],
  ["generator_function", "name"],
  ["class_declaration", "name"],
  ["abstract_class_declaration", "name"],
  ["class", "name"],
  ["interface_declaration", "name"],
  ["type_alias_declaration", "name"],
  ["enum_declaration", "name"],
  ["enum_assignment", "name"],
  ["internal_module", "name"],
  ["method_definition", "name"],
  ["method_signature", "name"],
  ["abstract_method_signature", "name"],
  ["public_field_definition", "name"],
  ["property_signature", "name"],
  ["pair", "key"],
  ["required_parameter", "pattern"],
  ["optional_parameter", "pattern"],
  ["type_parameter", "name"],
]);
// A pattern slot declares the name it holds: a shorthand, a renamed value, a default's target, a rest, an array slot.
const PATTERN_PARENTS: ReadonlyMap<string, string | undefined> = new Map([
  ["pair_pattern", "value"],
  ["assignment_pattern", "left"],
  ["object_assignment_pattern", "left"],
  ["rest_pattern", undefined],
  ["array_pattern", undefined],
]);

const sameNode = <N extends Syntax<N>>(a: N | null | undefined, b: N): boolean => a !== null && a !== undefined && a.id() === b.id();

/**
 * The name node of a declaration: its name field, or the member itself in an enum body. A rest parameter names its
 * identifier, as the checker's parameter name does, not its `...`.
 */
function nameOf<N extends Syntax<N>>(declaration: N): N | null {
  const field = NAME_FIELDS.get(declaration.kind());
  const name = field === undefined ? null : declaration.field(field);
  return name?.kind() === "rest_pattern" ? (name.children().find((child) => child.isNamed()) ?? name) : name;
}

function isDeclaredName<N extends Syntax<N>>(node: N, parent: N): boolean {
  if (node.kind() === "shorthand_property_identifier_pattern" || (parent.kind() === "enum_body" && node.isNamed())) {
    return true;
  }
  if (PATTERN_PARENTS.has(parent.kind())) {
    const field = PATTERN_PARENTS.get(parent.kind());
    return field === undefined || sameNode(parent.field(field), node);
  }
  return sameNode(nameOf(parent), node);
}

// Type positions: a node inside one of these, before its statement, is a type site. A class or interface heritage
// entry counts, as `typeof x` does.
const TYPE_KINDS: ReadonlySet<string> = new Set([
  "type_annotation",
  "type_arguments",
  "type_parameters",
  "type_identifier",
  "nested_type_identifier",
  "generic_type",
  "type_query",
  "union_type",
  "intersection_type",
  "object_type",
  "array_type",
  "tuple_type",
  "function_type",
  "constructor_type",
  "conditional_type",
  "lookup_type",
  "index_type_query",
  "literal_type",
  "parenthesized_type",
  "readonly_type",
  "template_literal_type",
  "infer_type",
  "predefined_type",
  "type_predicate",
  "asserts",
  "extends_clause",
  "extends_type_clause",
  "implements_clause",
]);
const isStatement = (kind: string): boolean => kind === "program" || kind === "statement_block" || kind.endsWith("_statement") || kind.endsWith("_declaration");

function inType<N extends Syntax<N>>(node: N): boolean {
  for (const at of [node, ...node.ancestors()]) {
    if (TYPE_KINDS.has(at.kind())) {
      return true;
    }
    if (isStatement(at.kind())) {
      return false;
    }
  }
  return false;
}

// A property access's name stands for the whole access: `ns.f` is the callee, the class built.
const accessOf = <N extends Syntax<N>>(node: N, parent: N): N =>
  parent.kind() === "member_expression" && sameNode(parent.field("property"), node) ? parent : node;

const IMPORTING: ReadonlySet<string> = new Set(["import_specifier", "import_clause", "namespace_import", "import_require_clause"]);
const JSX_TAGS: ReadonlySet<string> = new Set(["jsx_opening_element", "jsx_self_closing_element", "jsx_closing_element"]);

const isLiteral = <N extends Syntax<N>>(node: N): boolean =>
  node.kind() === "string" || (node.kind() === "template_string" && !node.children().some((child) => child.kind() === "template_substitution"));

// A callee of a call, or the class a `new` builds, through one property access.
function invocationKind<N extends Syntax<N>>(node: N, parent: N): ReferenceKind {
  const access = accessOf(node, parent);
  const holder = access.parent();
  if (holder?.kind() === "call_expression" && sameNode(holder.field("function"), access)) {
    return "call";
  }
  return holder?.kind() === "new_expression" && sameNode(holder.field("constructor"), access) ? "new" : "value";
}

/** What a site does, by {@link REFERENCE_KINDS}, as site-plan.ts `referenceKind` reads the same site. */
export function referenceKind<N extends Syntax<N>>(node: N): ReferenceKind {
  if (isLiteral(node)) {
    return "literal";
  }
  const parent = node.parent();
  if (parent === null) {
    return "value";
  }
  if (IMPORTING.has(parent.kind())) {
    return "import";
  }
  if (parent.kind() === "export_specifier" || (parent.kind() === "export_statement" && !sameNode(parent.field("declaration"), node))) {
    return "export";
  }
  if (isDeclaredName(node, parent)) {
    return "declaration";
  }
  if (JSX_TAGS.has(parent.kind()) && sameNode(parent.field("name"), node)) {
    return "jsx";
  }
  return inType(node) ? "type" : invocationKind(node, parent);
}

const CALLEE_FIELDS: ReadonlyMap<string, string> = new Map([
  ["call_expression", "function"],
  ["new_expression", "constructor"],
]);

const SPECIFIERS: ReadonlySet<string> = new Set(["import_specifier", "export_specifier"]);

// The name a checker keys a matched node by: a call's or `new`'s callee, through one property access, an element's
// tag name, and a specifier's name. Any other node is its own name.
function siteNameOf<N extends Syntax<N>>(node: N): N {
  const field = CALLEE_FIELDS.get(node.kind()) ?? (JSX_TAGS.has(node.kind()) || SPECIFIERS.has(node.kind()) ? "name" : undefined);
  const named = (field === undefined ? null : node.field(field)) ?? node;
  return named.kind() === "member_expression" ? (named.field("property") ?? named) : named;
}

// A whole statement stands for each name it imports, exports or declares, which the checker keys by that role.
function statementKind<N extends Syntax<N>>(match: N): ReferenceKind | undefined {
  if (match.kind() === "import_statement") {
    return "import";
  }
  if (match.kind() !== "export_statement") {
    return undefined;
  }
  return match.field("declaration") === null ? "export" : "declaration";
}

/**
 * The reference kind of a node a codemod matched whole, as site-plan.ts `referenceKind` reads the name the checker keys
 * for it: `castId(x)` is a call, `<Row>` a jsx site, `"text"` a literal, an import statement or specifier an import. A
 * codemod's key then meets the checker's key for the same site.
 */
export const matchKind = <N extends Syntax<N>>(match: N): ReferenceKind => statementKind(match) ?? referenceKind(siteNameOf(match));

/**
 * The use-site keys of one target in one file. Hand it the target's sites in source order: each key's ordinal counts the
 * sites keyed before it in the same scope and of the same kind.
 */
export class SiteKeys {
  readonly #path: string;
  readonly #ordinals = new Map<string, number>();

  constructor(path: string) {
    this.#path = path;
  }

  keyOf<N extends Syntax<N>>(node: N, kind: ReferenceKind = referenceKind(node)): string {
    const scope = `${this.#path}${KEY_JOIN}${enclosingNames(node)}`;
    const counted = `${scope}${KEY_JOIN}${kind}`;
    const ordinal = this.#ordinals.get(counted) ?? 0;
    this.#ordinals.set(counted, ordinal + 1);
    return `${counted}${KEY_JOIN}${String(ordinal)}`;
  }
}

/** The names of a declaration's declaring ancestors and its own, outermost first, joined by dots: the `Home.member` part. */
export function declarationPath<N extends Syntax<N>>(declaration: N): string {
  return [declaration, ...declaration.ancestors()]
    .flatMap((at) => {
      const name = nameOf(at);
      return name === null ? [] : [name.text()];
    })
    .toReversed()
    .join(NAME_JOIN);
}

/** The row key of a declaration: `<path>:Home.member`. */
export const rowKey = <N extends Syntax<N>>(path: string, declaration: N): string => `${path}${ROW_JOIN}${declarationPath(declaration)}`;

/** Splits a row key into its file and its declaration path; undefined when it holds no `:`. */
export function splitRowKey(key: string): { readonly path: string; readonly declaration: string } | undefined {
  const at = key.lastIndexOf(ROW_JOIN);
  return at <= 0 ? undefined : { path: key.slice(0, at), declaration: key.slice(at + 1) };
}

/** The first declaration in source order, below `root`, whose declaration path is `path`; null when none is. */
export function declarationAt<N extends Syntax<N>>(root: Pick<Syntax<N>, "children">, path: string): N | null {
  const own = path.split(NAME_JOIN).at(-1);
  const stack = [...root.children()].toReversed();
  for (let at = stack.pop(); at !== undefined; at = stack.pop()) {
    const name = nameOf(at);
    if (name !== null && name.text() === own && declarationPath(at) === path) {
      return at;
    }
    stack.push(...at.children().toReversed());
  }
  return null;
}
