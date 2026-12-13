// The node surface the shared codemod helpers read, and the helpers that see through an expression's wrappers and read a
// key's text. Syntax only: every helper here runs in the transform sandbox and reads no other file.
//
// `SgNode` is invariant in its grammar map, so a helper typed `SgNode<TSX>` would refuse the `SgNode<TS>` and untyped
// nodes other codemods hold. A helper takes any node `N` that satisfies `Syntax<N>` and hands the same type back.

import type { Range } from "codemod/ast-grep";

/** The node methods the shared helpers call; every `SgNode` satisfies it. */
export interface Syntax<N> {
  kind: () => string;
  text: () => string;
  range: () => Range;
  key: () => string;
  id: () => number;
  isNamed: () => boolean;
  parent: () => N | null;
  prev: () => N | null;
  next: () => N | null;
  children: () => N[];
  ancestors: () => N[];
  field: (name: string) => N | null;
  getRoot: () => { root: () => N; relativeFilename: () => string };
}

// The expressions that hand their operand through unchanged at run time.
const WRAPPER_KINDS: ReadonlySet<string> = new Set(["parenthesized_expression", "as_expression", "satisfies_expression", "non_null_expression"]);

const COMMENT = "comment";

/** The operand a wrapper holds: the first named child that is not a comment. */
function operandOf<N extends Syntax<N>>(wrapper: N): N | undefined {
  return wrapper.children().find((child) => child.isNamed() && child.kind() !== COMMENT);
}

const wrapped = <N extends Syntax<N>>(node: N): N | undefined => (WRAPPER_KINDS.has(node.kind()) ? operandOf(node) : undefined);

/** The expression under any parentheses, `as`, `satisfies` and `!` around it: `(x as T)!` is `x`. */
export function unwrap<N extends Syntax<N>>(node: N): N {
  let at = node;
  let operand = wrapped(at);
  while (operand !== undefined) {
    at = operand;
    operand = wrapped(at);
  }
  return at;
}

/** The outermost wrapper whose operand chain holds `node`: the expression whose position decides what `node` is. */
export function outerOf<N extends Syntax<N>>(node: N): N {
  let at = node;
  let up = at.parent();
  while (up !== null && wrapped(up)?.id() === at.id()) {
    at = up;
    up = at.parent();
  }
  return at;
}

/**
 * The value a string literal or a substitution-free template spells, or undefined when it holds an escape or a
 * substitution, whose value the text does not show.
 */
export function stringText<N extends Syntax<N>>(node: N): string | undefined {
  const kind = node.kind();
  if (kind !== "string" && kind !== "template_string") {
    return undefined;
  }
  const plain = node.children().every((child) => !child.isNamed() || child.kind() === "string_fragment");
  return plain ? node.text().slice(1, -1) : undefined;
}

// The key kinds whose text is the name itself.
const NAME_KEY_KINDS: ReadonlySet<string> = new Set([
  "property_identifier",
  "private_property_identifier",
  "identifier",
  "shorthand_property_identifier",
  "shorthand_property_identifier_pattern",
  "number",
]);

/** A literal key's text: a name, a string or a number, or a computed key holding a plain string; undefined otherwise. */
export function keyText<N extends Syntax<N>>(key: N | null | undefined): string | undefined {
  if (key === null || key === undefined) {
    return undefined;
  }
  if (NAME_KEY_KINDS.has(key.kind())) {
    return key.text();
  }
  if (key.kind() === "computed_property_name") {
    const inner = operandOf(key);
    return inner === undefined ? undefined : stringText(unwrap(inner));
  }
  return stringText(key);
}

/** The member an access names: `x.m` and `x["m"]` give `m`; a computed key that is not a plain string gives undefined. */
export function memberName<N extends Syntax<N>>(access: N): string | undefined {
  if (access.kind() === "member_expression") {
    return keyText(access.field("property"));
  }
  if (access.kind() === "subscript_expression") {
    const index = access.field("index");
    return index === null ? undefined : stringText(unwrap(index));
  }
  return undefined;
}
