import type { TSESTree } from "@typescript-eslint/utils";
import { AST_NODE_TYPES, TSESLint } from "@typescript-eslint/utils";
import type { OrbRuleContext, Source } from "./syntax.ts";

export function isValueWrapper(
  node: TSESTree.Node | undefined,
): node is TSESTree.TSAsExpression | TSESTree.TSSatisfiesExpression | TSESTree.TSNonNullExpression | TSESTree.TSTypeAssertion {
  return (
    node?.type === AST_NODE_TYPES.TSAsExpression ||
    node?.type === AST_NODE_TYPES.TSSatisfiesExpression ||
    node?.type === AST_NODE_TYPES.TSNonNullExpression ||
    node?.type === AST_NODE_TYPES.TSTypeAssertion
  );
}

export const unwrapTsValue = (node: TSESTree.Node): TSESTree.Node => {
  let current = node;
  while (isValueWrapper(current)) {
    current = current.expression;
  }
  return current;
};

export const STATIC_CONST_DEPTH = 8;

const variableNamed = (scope: TSESLint.Scope.Scope | null, name: string): TSESLint.Scope.Variable | undefined =>
  scope === null ? undefined : (scope.set.get(name) ?? variableNamed(scope.upper, name));

const STABLE_DECLARATION_KINDS = new Set(["const", "let"]);

/** A name bound once and never written again: the declarator's binding (the name itself, or the array or object
 *  pattern that holds it) and the initializer the binding reads from. */
export interface StableBinding {
  readonly id: TSESTree.BindingName;
  readonly init: TSESTree.Expression;
}

export function stableBinding(context: OrbRuleContext, identifier: TSESTree.Identifier): StableBinding | undefined {
  const variable = variableNamed(context.sourceCode.getScope(identifier), identifier.name);
  const definition = variable?.defs.at(0);
  const declared =
    variable?.defs.length === 1 && definition?.type === TSESLint.Scope.DefinitionType.Variable && STABLE_DECLARATION_KINDS.has(definition.parent.kind);
  const unwritten = declared && variable.references.every((reference) => !reference.isWrite() || reference.init === true);
  return unwritten && definition.node.init ? { id: definition.node.id, init: definition.node.init } : undefined;
}

export function constantInitializer(context: OrbRuleContext, identifier: TSESTree.Identifier): TSESTree.Expression | undefined {
  const binding = stableBinding(context, identifier);
  return binding?.id.type === AST_NODE_TYPES.Identifier ? binding.init : undefined;
}

const SIGNED = new Map([
  ["-", (value: number): number => -value],
  ["+", (value: number): number => value],
]);

const joinStatic = (left: string | number | undefined, right: string | number): string | number =>
  typeof left === "number" && typeof right === "number" ? left + right : `${left}${right}`;

export function staticTextValue(context: OrbRuleContext, node: TSESTree.Node, depth = 0): string | number | undefined {
  const expression = unwrapTsValue(node);
  const next = (child: TSESTree.Node): string | number | undefined => staticTextValue(context, child, depth + 1);
  switch (expression.type) {
    case AST_NODE_TYPES.Literal:
      return typeof expression.value === "string" || typeof expression.value === "number" ? expression.value : undefined;
    case AST_NODE_TYPES.TemplateLiteral:
      return staticTemplateValue(expression, next);
    case AST_NODE_TYPES.UnaryExpression: {
      const operand = next(expression.argument);
      const sign = SIGNED.get(expression.operator);
      return typeof operand === "number" && sign !== undefined ? sign(operand) : undefined;
    }
    case AST_NODE_TYPES.BinaryExpression:
      return staticBinaryValue(expression, next);
    case AST_NODE_TYPES.Identifier: {
      const initializer = depth >= STATIC_CONST_DEPTH ? undefined : constantInitializer(context, expression);
      return initializer === undefined ? undefined : next(initializer);
    }
    default:
      return undefined;
  }
}

const spelledName = (value: TSESTree.Literal["value"] | undefined): string | undefined => (value === undefined ? undefined : String(value));

export function accessedName(context: OrbRuleContext, member: TSESTree.MemberExpression): string | undefined {
  const { property } = member;
  if (!member.computed) {
    return property.type === AST_NODE_TYPES.Identifier ? property.name : undefined;
  }
  return spelledName(staticTextValue(context, property));
}

/** The `Object` global, bare or read off `globalThis`. */
export const isObjectGlobal = (context: OrbRuleContext, node: TSESTree.Node): boolean =>
  node.type === AST_NODE_TYPES.MemberExpression
    ? node.object.type === AST_NODE_TYPES.Identifier && node.object.name === "globalThis" && accessedName(context, node) === "Object"
    : node.type === AST_NODE_TYPES.Identifier && node.name === "Object";

export function isStyleMember(context: OrbRuleContext, node: TSESTree.Node): boolean {
  const member = unwrapTsValue(node);
  return member.type === AST_NODE_TYPES.MemberExpression && accessedName(context, member) === "style";
}

export function staticKeyName(context: OrbRuleContext, property: TSESTree.Property): string | undefined {
  const { key } = property;
  if (property.computed) {
    return spelledName(staticTextValue(context, key));
  }
  return key.type === AST_NODE_TYPES.Identifier ? key.name : spelledName((key as TSESTree.Literal).value);
}

function destructuredValues(context: OrbRuleContext, node: TSESTree.Identifier, seen: Set<TSESTree.Node>): readonly TSESTree.Node[] {
  const variable = variableNamed(context.sourceCode.getScope(node), node.name);
  const definition = variable?.defs[0];
  if (
    definition?.type !== TSESLint.Scope.DefinitionType.Variable ||
    definition.node.id.type !== AST_NODE_TYPES.ObjectPattern ||
    definition.node.init === null ||
    !STABLE_DECLARATION_KINDS.has(definition.parent.kind) ||
    variable?.references.some((reference) => reference.isWrite() && reference.init !== true) === true
  ) {
    return [];
  }
  const binding = definition.node.id.properties.find((property) => {
    if (property.type !== AST_NODE_TYPES.Property) {
      return false;
    }
    const target = property.value.type === AST_NODE_TYPES.AssignmentPattern ? property.value.left : property.value;
    return target.type === AST_NODE_TYPES.Identifier && target.name === node.name;
  });
  const key = binding?.type === AST_NODE_TYPES.Property ? staticKeyName(context, binding) : undefined;
  if (key === undefined || binding?.type !== AST_NODE_TYPES.Property) {
    return [];
  }
  const selected = objectProperties(context, definition.node.init, seen)
    .filter((property) => staticKeyName(context, property) === key)
    .flatMap((property) => valueBranches(context, property.value, seen));
  if (binding.value.type !== AST_NODE_TYPES.AssignmentPattern) {
    return selected;
  }
  const fallback = binding.value.right;
  if (selected.length === 0) {
    return valueBranches(context, fallback, seen);
  }
  return selected.flatMap((value) => {
    const absent =
      (value.type === AST_NODE_TYPES.Identifier && value.name === "undefined") || (value.type === AST_NODE_TYPES.UnaryExpression && value.operator === "void");
    return absent ? valueBranches(context, fallback, new Set(seen)) : [value];
  });
}

function valueBranches(context: OrbRuleContext, node: TSESTree.Node, seen: Set<TSESTree.Node>): readonly TSESTree.Node[] {
  const value = unwrapTsValue(node);
  if (seen.has(value)) {
    return [];
  }
  seen.add(value);
  const next = (child: TSESTree.Node): readonly TSESTree.Node[] => valueBranches(context, child, seen);
  switch (value.type) {
    case AST_NODE_TYPES.Identifier: {
      const initializer = constantInitializer(context, value);
      if (initializer !== undefined) {
        return next(initializer);
      }
      const values = destructuredValues(context, value, seen);
      return values.length === 0 ? [value] : values;
    }
    case AST_NODE_TYPES.ChainExpression:
      return next(value.expression);
    case AST_NODE_TYPES.ConditionalExpression:
      return [...next(value.consequent), ...next(value.alternate)];
    case AST_NODE_TYPES.LogicalExpression:
      return [...next(value.left), ...next(value.right)];
    case AST_NODE_TYPES.MemberExpression: {
      const key = accessedName(context, value);
      return objectProperties(context, value.object, seen)
        .filter((property) => key === undefined || staticKeyName(context, property) === key)
        .flatMap((property) => next(property.value));
    }
    default:
      return [value];
  }
}

function objectProperties(context: OrbRuleContext, node: TSESTree.Node, seen: Set<TSESTree.Node>): readonly TSESTree.Property[] {
  return valueBranches(context, node, seen).flatMap((value) =>
    value.type === AST_NODE_TYPES.ObjectExpression
      ? value.properties.flatMap((property) => {
          if (property.type === AST_NODE_TYPES.SpreadElement) {
            return objectProperties(context, property.argument, seen);
          }
          return property.kind === "init" && !property.method ? [property] : [];
        })
      : [],
  );
}

/** Local static objects and selected table members only; unresolved imports/calls are not invented values. */
export function staticObjectProperties(context: OrbRuleContext, node: TSESTree.Node): readonly TSESTree.Property[] {
  return objectProperties(context, node, new Set());
}

/** Possible values of a local static table selection, without following imports or executing calls. */
export function staticValueOptions(context: OrbRuleContext, node: TSESTree.Node): readonly TSESTree.Node[] {
  return valueBranches(context, node, new Set());
}

interface JsxProperty {
  readonly name: string;
  readonly node: TSESTree.Node;
  readonly value: TSESTree.Node | null;
}

/** Explicit JSX properties and the known properties of local static spreads share the same checks. */
export function jsxProperties(context: OrbRuleContext, element: TSESTree.JSXOpeningElement): readonly JsxProperty[] {
  return element.attributes.flatMap((attribute): JsxProperty[] => {
    if (attribute.type === AST_NODE_TYPES.JSXSpreadAttribute) {
      return staticObjectProperties(context, attribute.argument).flatMap((property) => {
        const name = staticKeyName(context, property);
        return name === undefined ? [] : [{ name, node: property, value: property.value }];
      });
    }
    if (attribute.name.type !== AST_NODE_TYPES.JSXIdentifier) {
      return [];
    }
    const expression = attribute.value?.type === AST_NODE_TYPES.JSXExpressionContainer ? attribute.value.expression : attribute.value;
    return [{ name: attribute.name.name, node: attribute, value: expression?.type === AST_NODE_TYPES.JSXEmptyExpression ? null : expression }];
  });
}

interface ImportedSymbol {
  readonly source: string;
  readonly name: string;
}

function importedSpecifierName(specifier: TSESTree.Node): string | undefined {
  if (specifier.type === AST_NODE_TYPES.ImportSpecifier) {
    return specifier.imported.type === AST_NODE_TYPES.Identifier ? specifier.imported.name : specifier.imported.value;
  }
  if (specifier.type === AST_NODE_TYPES.ImportNamespaceSpecifier) {
    return "*";
  }
  return specifier.type === AST_NODE_TYPES.ImportDefaultSpecifier ? "default" : undefined;
}

function destructuredImport(
  context: OrbRuleContext,
  declaration: TSESTree.VariableDeclarator,
  local: string,
  seen: Set<TSESTree.Node>,
): ImportedSymbol | undefined {
  if (declaration.id.type !== AST_NODE_TYPES.ObjectPattern || declaration.init === null) {
    return;
  }
  const namespace = importedSymbol(context, declaration.init, seen);
  const property = declaration.id.properties.find(
    (candidate) => candidate.type === AST_NODE_TYPES.Property && candidate.value.type === AST_NODE_TYPES.Identifier && candidate.value.name === local,
  );
  const name = property?.type === AST_NODE_TYPES.Property ? staticKeyName(context, property) : undefined;
  return namespace?.name === "*" && name !== undefined ? { source: namespace.source, name } : undefined;
}

function importedIdentifier(context: OrbRuleContext, node: TSESTree.Identifier | TSESTree.JSXIdentifier, seen: Set<TSESTree.Node>): ImportedSymbol | undefined {
  const definition = variableNamed(context.sourceCode.getScope(node), node.name)?.defs[0];
  if (definition?.type === TSESLint.Scope.DefinitionType.ImportBinding && definition.parent.type === AST_NODE_TYPES.ImportDeclaration) {
    const name = importedSpecifierName(definition.node);
    return name === undefined ? undefined : { source: definition.parent.source.value, name };
  }
  if (definition?.node.type === AST_NODE_TYPES.TSTypeAliasDeclaration && definition.node.typeAnnotation.type === AST_NODE_TYPES.TSTypeReference) {
    return importedSymbol(context, definition.node.typeAnnotation.typeName, seen);
  }
  if (definition?.type !== TSESLint.Scope.DefinitionType.Variable) {
    return;
  }
  if (definition.node.id.type === AST_NODE_TYPES.Identifier) {
    const initializer = constantInitializer(context, definition.node.id);
    return initializer === undefined ? undefined : importedSymbol(context, initializer, seen);
  }
  return destructuredImport(context, definition.node, node.name, seen);
}

/** Resolve a named import through local aliases and namespace selections, without loading another module. */
export function importedSymbol(context: OrbRuleContext, node: TSESTree.Node, seen = new Set<TSESTree.Node>()): ImportedSymbol | undefined {
  const value = unwrapTsValue(node);
  if (seen.has(value)) {
    return;
  }
  seen.add(value);
  if (value.type === AST_NODE_TYPES.Identifier || value.type === AST_NODE_TYPES.JSXIdentifier) {
    return importedIdentifier(context, value, seen);
  }
  if (value.type === AST_NODE_TYPES.MemberExpression || value.type === AST_NODE_TYPES.JSXMemberExpression) {
    const namespace = importedSymbol(context, value.object, seen);
    const name = value.type === AST_NODE_TYPES.JSXMemberExpression ? value.property.name : accessedName(context, value);
    return namespace?.name === "*" && name !== undefined ? { source: namespace.source, name } : undefined;
  }
  if (value.type === AST_NODE_TYPES.TSQualifiedName) {
    const namespace = importedSymbol(context, value.left, seen);
    return namespace?.name === "*" ? { source: namespace.source, name: value.right.name } : undefined;
  }
  return undefined;
}

export function contextLiteral(node: TSESTree.Node | null | undefined): string | null | undefined {
  let value = node;
  while (
    value?.type === AST_NODE_TYPES.TSAsExpression ||
    value?.type === AST_NODE_TYPES.TSSatisfiesExpression ||
    value?.type === AST_NODE_TYPES.TSNonNullExpression
  ) {
    value = value.expression;
  }
  if (value?.type === AST_NODE_TYPES.Literal && typeof value.value === "string") {
    return value.value;
  }
  return value?.type === AST_NODE_TYPES.TemplateLiteral && value.expressions.length === 0
    ? (value.quasis[0] as TSESTree.TemplateElement).value.cooked
    : undefined;
}

export function contextDirectArgument(call: TSESTree.CallExpression, argument: TSESTree.CallExpressionArgument, sourceCode: Source): boolean {
  const index = call.arguments.indexOf(argument);
  const before = sourceCode.getTokenBefore(argument);
  return index === 0
    ? before === sourceCode.getTokenAfter(call.typeArguments ?? call.callee, { filter: (token) => token.value !== "?." })
    : index > 0 && (before as TSESTree.Token).value === ",";
}

export function staticMemberName(member: TSESTree.Node): string | null | undefined {
  if (member.type !== AST_NODE_TYPES.MemberExpression) {
    return;
  }
  if (!member.computed) {
    return member.property.type === AST_NODE_TYPES.Identifier ? member.property.name : undefined;
  }
  if (member.property.type === AST_NODE_TYPES.Literal && typeof member.property.value === "string") {
    return member.property.value;
  }
  return member.property.type === AST_NODE_TYPES.TemplateLiteral && member.property.expressions.length === 0
    ? (member.property.quasis[0] as TSESTree.TemplateElement).value.cooked
    : undefined;
}

function staticTemplateValue(expression: TSESTree.TemplateLiteral, next: (node: TSESTree.Node) => string | number | undefined): string | undefined {
  const parts = expression.expressions.map(next);
  return parts.includes(undefined) ? undefined : expression.quasis.map((quasi, index) => quasi.value.cooked + String(parts[index] ?? "")).join("");
}
function staticBinaryValue(expression: TSESTree.BinaryExpression, next: (node: TSESTree.Node) => string | number | undefined): string | number | undefined {
  const left = expression.operator === "+" ? next(expression.left) : undefined;
  const right = left === undefined ? undefined : next(expression.right);
  return right === undefined ? undefined : joinStatic(left, right);
}
