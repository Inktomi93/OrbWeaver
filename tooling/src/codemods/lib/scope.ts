// What a name means at a site, read from syntax: the names each enclosing scope binds, nearest scope first. A scope is a
// function's parameters, a block's declarations, a loop's binding or a catch clause's parameter.
//
// Recognition limits: a `var` binds in the nearest block, not its function; a type-only import binds nothing; a name
// bound by a class field or an object key is not a binding.

import type { Syntax } from "./syntax.ts";
import { keyText } from "./syntax.ts";

/** How a name is bound: a parameter, a block declaration, a hoisted function, an import, a loop binding, a catch binding. */
export const BINDING_KINDS = ["parameter", "declaration", "function", "import", "loop", "catch"] as const;
export type BindingKind = (typeof BINDING_KINDS)[number];

/** One name a scope binds, with the identifier that binds it. */
export interface Binding<N> {
  readonly name: string;
  readonly node: N;
  readonly kind: BindingKind;
}

/** One name a binding pattern binds. */
export interface PatternName<N> {
  /** The local name and the identifier that declares it. */
  readonly local: string;
  readonly node: N;
  /** The key the name reads at its own level: a property key or an array index; absent for the pattern's root name and a rest. */
  readonly key?: string;
  /** Whether a rest element collects it. */
  readonly rest: boolean;
  /** The keys from the pattern's root down to the name, its own key last. */
  readonly path: readonly string[];
}

const FUNCTION_KINDS: ReadonlySet<string> = new Set([
  "function_declaration",
  "function_expression",
  "arrow_function",
  "method_definition",
  "generator_function_declaration",
  "generator_function",
]);
const EXPRESSION_FUNCTION_KINDS: ReadonlySet<string> = new Set(["function_expression", "generator_function"]);
const BLOCK_KINDS: ReadonlySet<string> = new Set(["statement_block", "program", "switch_body"]);
const PARAMETER_KINDS: ReadonlySet<string> = new Set(["required_parameter", "optional_parameter"]);
const VARIABLE_STATEMENTS: ReadonlySet<string> = new Set(["lexical_declaration", "variable_declaration"]);
const HOISTED_FUNCTIONS: ReadonlySet<string> = new Set(["function_declaration", "generator_function_declaration"]);
const ORDERED_DECLARATIONS: ReadonlySet<string> = new Set(["class_declaration", "abstract_class_declaration", "enum_declaration"]);
const LOOP_KEYWORDS: ReadonlySet<string> = new Set(["const", "let", "var"]);
const TYPE_KEYWORD = "type";

const named = <N extends Syntax<N>>(node: N): N[] => node.children().filter((child) => child.isNamed() && child.kind() !== "comment");

/**
 * Every name a binding pattern binds: an identifier, an object or array pattern to any depth, a renamed key, a default and
 * a rest. `{ a: { b: c = 1 }, ...r }` binds `c` (key `b`, path `a.b`) and `r` (a rest).
 */
export function bindingNames<N extends Syntax<N>>(pattern: N, path: readonly string[] = []): readonly PatternName<N>[] {
  const own = (node: N, at: readonly string[], rest: boolean): PatternName<N> => {
    const key = rest ? undefined : at.at(-1);
    return { local: node.text(), node, ...(key === undefined ? {} : { key }), rest, path: at };
  };
  switch (pattern.kind()) {
    case "identifier":
      return [own(pattern, path, false)];
    case "shorthand_property_identifier_pattern":
      return [own(pattern, [...path, pattern.text()], false)];
    case "assignment_pattern":
    case "object_assignment_pattern": {
      const left = pattern.field("left");
      return left === null ? [] : bindingNames(left, path);
    }
    case "rest_pattern": {
      const target = named(pattern)[0];
      if (target === undefined) {
        return [];
      }
      return target.kind() === "identifier" ? [own(target, path, true)] : bindingNames(target, path);
    }
    case "pair_pattern": {
      const key = keyText(pattern.field("key"));
      const value = pattern.field("value");
      return key === undefined || value === null ? [] : bindingNames(value, [...path, key]);
    }
    case "object_pattern":
      return named(pattern).flatMap((member) => bindingNames(member, path));
    case "array_pattern":
      return arrayNames(pattern, path);
    default:
      return [];
  }
}

// An array pattern's slots by index, holes counted: `[a, , b]` binds `a` at 0 and `b` at 2.
function arrayNames<N extends Syntax<N>>(pattern: N, path: readonly string[]): readonly PatternName<N>[] {
  const names: PatternName<N>[] = [];
  let index = 0;
  for (const child of pattern.children()) {
    if (child.kind() === ",") {
      index += 1;
    } else if (child.isNamed() && child.kind() !== "comment") {
      names.push(...bindingNames(child, child.kind() === "rest_pattern" ? path : [...path, String(index)]));
    }
  }
  return names;
}

function parameterBindings<N extends Syntax<N>>(fn: N): readonly Binding<N>[] {
  const bare = fn.field("parameter");
  const patterns = bare === null ? named(fn.field("parameters") ?? fn).filter((child) => PARAMETER_KINDS.has(child.kind())) : [bare];
  const bindings = patterns.flatMap((each) => {
    const pattern = PARAMETER_KINDS.has(each.kind()) ? each.field("pattern") : each;
    return pattern === null ? [] : bindingNames(pattern).map(({ local, node }) => ({ name: local, node, kind: "parameter" as const }));
  });
  // A function expression's own name is bound inside its body.
  const name = EXPRESSION_FUNCTION_KINDS.has(fn.kind()) ? fn.field("name") : null;
  return name === null ? bindings : [...bindings, { name: name.text(), node: name, kind: "function" }];
}

// The names one import statement binds as values: its default, namespace and named imports, less any type-only one.
function importBindings<N extends Syntax<N>>(statement: N): readonly Binding<N>[] {
  if (statement.children().some((child) => child.kind() === TYPE_KEYWORD)) {
    return [];
  }
  const clause = statement.children().find((child) => child.kind() === "import_clause");
  return (clause === undefined ? [] : named(clause)).flatMap((part): Binding<N>[] => {
    if (part.kind() === "identifier") {
      return [{ name: part.text(), node: part, kind: "import" }];
    }
    if (part.kind() === "namespace_import") {
      const local = named(part)[0];
      return local === undefined ? [] : [{ name: local.text(), node: local, kind: "import" }];
    }
    return named(part).flatMap((specifier): Binding<N>[] => {
      const local = specifier.field("alias") ?? specifier.field("name");
      const typeOnly = specifier.children().some((child) => child.kind() === TYPE_KEYWORD);
      return local === null || typeOnly ? [] : [{ name: local.text(), node: local, kind: "import" }];
    });
  });
}

// The names one statement of a block binds for `site`: a variable or class above it, a hoisted function anywhere, an import.
function statementBindings<N extends Syntax<N>>(statement: N, site: N): readonly Binding<N>[] {
  const declaration = statement.kind() === "export_statement" ? statement.field("declaration") : statement;
  if (declaration === null) {
    return [];
  }
  const kind = declaration.kind();
  const above = declaration.range().end.index <= site.range().start.index;
  if (VARIABLE_STATEMENTS.has(kind)) {
    return above
      ? named(declaration).flatMap((declarator) => {
          const pattern = declarator.field("name");
          return pattern === null ? [] : bindingNames(pattern).map(({ local, node }) => ({ name: local, node, kind: "declaration" as const }));
        })
      : [];
  }
  const name = declaration.field("name");
  if (name !== null && (HOISTED_FUNCTIONS.has(kind) || (above && ORDERED_DECLARATIONS.has(kind)))) {
    return [{ name: name.text(), node: name, kind: HOISTED_FUNCTIONS.has(kind) ? "function" : "declaration" }];
  }
  return kind === "import_statement" ? importBindings(declaration) : [];
}

function loopBindings<N extends Syntax<N>>(loop: N): readonly Binding<N>[] {
  if (loop.kind() === "for_statement") {
    const initializer = loop.field("initializer");
    return initializer !== null && VARIABLE_STATEMENTS.has(initializer.kind())
      ? named(initializer).flatMap((declarator) => {
          const pattern = declarator.field("name");
          return pattern === null ? [] : bindingNames(pattern).map(({ local, node }) => ({ name: local, node, kind: "loop" as const }));
        })
      : [];
  }
  // `for (x of xs)` assigns an existing `x`; only a declaring keyword binds a new one.
  const declares = loop.children().some((child) => LOOP_KEYWORDS.has(child.kind()));
  const left = loop.field("left");
  return declares && left !== null ? bindingNames(left).map(({ local, node }) => ({ name: local, node, kind: "loop" as const })) : [];
}

/** The names each scope around `site` binds there, nearest scope first. */
export function scopesOf<N extends Syntax<N>>(site: N): readonly (readonly Binding<N>[])[] {
  return site.ancestors().flatMap((scope) => {
    const kind = scope.kind();
    if (FUNCTION_KINDS.has(kind)) {
      return [parameterBindings(scope)];
    }
    if (BLOCK_KINDS.has(kind)) {
      const statements = kind === "switch_body" ? scope.children().flatMap((each) => named(each)) : named(scope);
      return [statements.flatMap((statement) => statementBindings(statement, site))];
    }
    if (kind === "for_statement" || kind === "for_in_statement") {
      return [loopBindings(scope)];
    }
    if (kind === "catch_clause") {
      const parameter = scope.field("parameter");
      return [parameter === null ? [] : bindingNames(parameter).map(({ local, node }) => ({ name: local, node, kind: "catch" as const }))];
    }
    return [];
  });
}

/** Every name in scope at `site`. */
export function namesInScope<N extends Syntax<N>>(site: N): ReadonlySet<string> {
  return new Set(scopesOf(site).flatMap((bindings) => bindings.map(({ name }) => name)));
}

/**
 * The binding of one of `names` that the text would read at `site` and that `accepts` takes: scopes are searched nearest
 * first, and `names` in order within a scope. A nearer binding `accepts` refuses shadows the name, so an outer binding of
 * it is never returned.
 */
export function nearestBinder<N extends Syntax<N>>(
  site: N,
  names: readonly string[],
  accepts: (binding: Binding<N>) => boolean = () => true,
): Binding<N> | undefined {
  const shadowed = new Set<string>();
  for (const bindings of scopesOf(site)) {
    for (const name of names) {
      const binding = shadowed.has(name) ? undefined : bindings.find((each) => each.name === name);
      if (binding !== undefined && accepts(binding)) {
        return binding;
      }
      if (binding !== undefined) {
        shadowed.add(name);
      }
    }
  }
  return undefined;
}
