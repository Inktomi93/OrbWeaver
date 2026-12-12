// What a privilege role means is decided once, in `@orb/contracts/identity` (Spine-Identity-and-Auth.md invariant 6). The
// rule refuses, by the checker's type and never by the operand's name, a comparison, switch, membership test or keyed
// lookup whose operand is a role: a `UserRole` or a `ParticipantRole`, an alias, a branded, optional or nullable form, the
// same closed union inferred from the role schema, or a narrowed role such as `Exclude<UserRole, "owner">`.
//
// A role is recognised by its literal set, read from the role tuples this module imports from their homes, so the rule
// holds in every program, one that never loads the identity contracts included, and a moved tuple fails `tsc` here. The
// union equals one role tuple exactly, or it is a strict subset whose declared type is written from a whole role type
// (through `Exclude`, `Extract`, an alias or a constrained type parameter). A subset spelled on its own, such as
// `GlobalAction` (`admin | owner`), is a different vocabulary and is not a role. A narrowed reference (`"user"` after a
// refused comparison) is still a role through the declared type of the variable or field it reads.
//
// The identity helpers restate a role check when spelled around one: `userRoleChanged` handed a fixed role is an
// equality, and a comparison on what `roleGrantAction` answers decides by role outside the action table. Both helpers are
// recognised by their declaration in the identity home, through any import alias.

import type { RuleVisitor } from "@eslint/core";
import { roleGrantAction, USER_ROLES, userRoleChanged } from "@orb/contracts/identity";
import { PARTICIPANT_ROLES } from "@orb/kit/message-author";
import type { TSESTree } from "@typescript-eslint/utils";
import { AST_NODE_TYPES } from "@typescript-eslint/utils";
import ts from "typescript";
import { requireTypeServices } from "./checker.ts";
import { targetOf } from "./literal-types.ts";
import { staticMemberName } from "./static-values.ts";
import type { OrbRule, OrbRuleContext } from "./syntax.ts";
import { posixPath } from "./syntax.ts";

const MESSAGE =
  "Ask @orb/contracts/identity what a role means (isHostRole, userRoleSatisfies or a named predicate there); a role compared, switched on or used as a key here restates it (Spine-Identity-and-Auth.md invariant 6).";
const FIXED_CHANGE_MESSAGE =
  "`userRoleChanged` handed a fixed role is a role equality: compare two roles a loader read, or ask a named predicate in @orb/contracts/identity (Spine-Identity-and-Auth.md invariant 6).";
const GRANT_COMPARISON_MESSAGE =
  "A comparison on what `roleGrantAction` answers decides by role outside the action table: hand the action to `can` (Spine-Identity-and-Auth.md invariant 6).";
/** The literal set of each role type, read from the tuple its home exports. */
const ROLE_SETS: readonly ReadonlySet<string>[] = [new Set(USER_ROLES), new Set(PARTICIPANT_ROLES)];
/** The file that declares the identity helpers this rule recognises. */
const IDENTITY_HOME = "/packages/contracts/src/identity/index.ts";
const EQUALITY = new Set(["===", "!==", "==", "!="]);
// The collection reads whose argument is the probed value: an array or set membership, a position, a map key.
const MEMBERSHIP_READS = new Set(["includes", "indexOf", "lastIndexOf", "has", "get"]);
// Past this many alias, constraint or `const` hops a walk stops: a narrowed role names its role within a hop or two.
const DERIVATION_DEPTH_MAX = 4;

function isNullish(type: ts.Type): boolean {
  // biome-ignore lint/suspicious/noBitwiseOperators: TypeScript TypeFlags is a compiler-owned bitfield.
  return (type.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined | ts.TypeFlags.Void)) !== 0;
}

// The string literals a type admits once null, undefined and brand intersections are set aside; undefined when any
// member is not a string literal.
function stringLiterals(type: ts.Type): ReadonlySet<string> | undefined {
  const literals = new Set<string>();
  for (const member of type.isUnion() ? type.types : [type]) {
    if (isNullish(member)) {
      continue;
    }
    const literal = member.isIntersection() ? member.types.find((part) => part.isStringLiteral()) : member;
    if (literal === undefined || !literal.isStringLiteral()) {
      return undefined;
    }
    literals.add(literal.value);
  }
  return literals.size === 0 ? undefined : literals;
}

const sameSet = (literals: ReadonlySet<string>, role: ReadonlySet<string>): boolean =>
  literals.size === role.size && [...literals].every((literal) => role.has(literal));

const isWholeRole = (literals: ReadonlySet<string> | undefined): boolean => literals !== undefined && ROLE_SETS.some((role) => sameSet(literals, role));

const isRoleSubset = (literals: ReadonlySet<string>): boolean =>
  ROLE_SETS.some((role) => literals.size < role.size && [...literals].every((literal) => role.has(literal)));

// The type annotations a value's declaration writes: a parameter's, a variable's or a member's annotation, or the
// declared return of the signature a call resolves to.
function declaredTypeNodes(checker: ts.TypeChecker, node: ts.Node): readonly ts.TypeNode[] {
  if (ts.isCallExpression(node)) {
    const declaration = checker.getResolvedSignature(node)?.getDeclaration();
    return declaration?.type === undefined ? [] : [declaration.type];
  }
  const name = ts.isPropertyAccessExpression(node) ? node.name : node;
  const symbol = checker.getSymbolAtLocation(name);
  return (symbol?.declarations ?? []).flatMap((declaration) =>
    (ts.isParameter(declaration) || ts.isVariableDeclaration(declaration) || ts.isPropertySignature(declaration) || ts.isPropertyDeclaration(declaration)) &&
    declaration.type !== undefined
      ? [declaration.type]
      : [],
  );
}

// Whether a type annotation is written from a whole role type: some part of it names a type equal to a role tuple, or
// reaches one through a type alias or a type parameter's constraint.
function writtenFromRole(checker: ts.TypeChecker, node: ts.TypeNode, depth: number): boolean {
  if (isWholeRole(stringLiterals(checker.getTypeFromTypeNode(node)))) {
    return true;
  }
  if (depth >= DERIVATION_DEPTH_MAX) {
    return false;
  }
  if (ts.isTypeReferenceNode(node)) {
    const symbol = checker.getSymbolAtLocation(node.typeName);
    const declarations = symbol === undefined ? [] : (targetOf(checker, symbol).declarations ?? []);
    const reached = declarations.flatMap((declaration) => {
      if (ts.isTypeAliasDeclaration(declaration)) {
        return [declaration.type];
      }
      return ts.isTypeParameterDeclaration(declaration) && declaration.constraint !== undefined ? [declaration.constraint] : [];
    });
    if (reached.some((reachedNode) => writtenFromRole(checker, reachedNode, depth + 1))) {
      return true;
    }
  }
  let found = false;
  node.forEachChild((child) => {
    found ||= ts.isTypeNode(child) && writtenFromRole(checker, child, depth + 1);
  });
  return found;
}

// The value inside parentheses, `as`, `satisfies`, `!` and `<T>` wrappers, which change no value.
function skipWrappers(node: ts.Node): ts.Node {
  let current = node;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isNonNullExpression(current) ||
    ts.isTypeAssertionExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

// The name a variable or field read resolves through, so its declared type can be asked after flow narrowing.
function readName(node: ts.Node): ts.Node | undefined {
  if (ts.isPropertyAccessExpression(node)) {
    return node.name;
  }
  return ts.isIdentifier(node) ? node : undefined;
}

// The helper a call names, when its callee resolves to the identity home's declaration of it.
function identityHelper(checker: ts.TypeChecker, call: ts.Node): string | undefined {
  if (!ts.isCallExpression(call)) {
    return undefined;
  }
  const callee = ts.isPropertyAccessExpression(call.expression) ? call.expression.name : call.expression;
  const symbol = checker.getSymbolAtLocation(callee);
  const target = symbol === undefined ? undefined : targetOf(checker, symbol);
  const declared = (target?.declarations ?? []).some((declaration) => posixPath(declaration.getSourceFile().fileName).endsWith(IDENTITY_HOME));
  return declared ? target?.getName() : undefined;
}

// A value that holds what `roleGrantAction` answered: the call itself, or a `const` it initializes.
function holdsGrantAction(checker: ts.TypeChecker, node: ts.Node, depth = 0): boolean {
  const value = skipWrappers(node);
  if (identityHelper(checker, value) === roleGrantAction.name) {
    return true;
  }
  const symbol = ts.isIdentifier(value) && depth < DERIVATION_DEPTH_MAX ? checker.getSymbolAtLocation(value) : undefined;
  const declaration = symbol?.valueDeclaration;
  return (
    declaration !== undefined &&
    ts.isVariableDeclaration(declaration) &&
    // biome-ignore lint/suspicious/noBitwiseOperators: TypeScript NodeFlags is a compiler-owned bitfield.
    (ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const) !== 0 &&
    declaration.initializer !== undefined &&
    holdsGrantAction(checker, declaration.initializer, depth + 1)
  );
}

/** Refuses a comparison, switch, membership test or keyed lookup on a role-typed operand outside the identity contracts,
 *  a fixed role handed to `userRoleChanged`, and a comparison on what `roleGrantAction` answers. */
export const roleComparisonRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    const { checker, esTreeNodeToTSNodeMap: toTs } = requireTypeServices(context);
    const roleType = (type: ts.Type): boolean => isWholeRole(stringLiterals(type.isTypeParameter() ? (checker.getBaseConstraintOfType(type) ?? type) : type));
    const narrowedRole = (tsNode: ts.Node, type: ts.Type): boolean => {
      const literals = stringLiterals(type.isTypeParameter() ? (checker.getBaseConstraintOfType(type) ?? type) : type);
      return (
        literals !== undefined &&
        isRoleSubset(literals) &&
        declaredTypeNodes(checker, skipWrappers(tsNode)).some((annotation) => writtenFromRole(checker, annotation, 0))
      );
    };
    const isRole = (node: TSESTree.Node): boolean => {
      const tsNode = toTs.get(node);
      const type = checker.getTypeAtLocation(tsNode);
      if (roleType(type) || narrowedRole(tsNode, type)) {
        return true;
      }
      const name = readName(tsNode);
      const symbol = name === undefined ? undefined : checker.getSymbolAtLocation(name);
      return symbol !== undefined && roleType(checker.getTypeOfSymbol(symbol));
    };
    const grantAction = (node: TSESTree.Node): boolean => holdsGrantAction(checker, toTs.get(node));
    // A role a read holds is a value; one fixed in the source is a literal type the read's own declaration also states.
    const fixedRole = (node: TSESTree.Node): boolean => {
      const tsNode = skipWrappers(toTs.get(node));
      if (stringLiterals(checker.getTypeAtLocation(tsNode))?.size !== 1) {
        return false;
      }
      const name = readName(tsNode);
      const symbol = name === undefined ? undefined : checker.getSymbolAtLocation(name);
      return symbol === undefined || stringLiterals(checker.getTypeOfSymbol(symbol))?.size === 1;
    };
    const nullish = (node: TSESTree.Node): boolean => isNullish(checker.getTypeAtLocation(toTs.get(node)));
    const report = (node: TSESTree.Node, message = MESSAGE): void => context.report({ node, message });
    return {
      BinaryExpression: (node: TSESTree.BinaryExpression): void => {
        if (node.operator === "in") {
          if (isRole(node.left)) {
            report(node);
          }
          return;
        }
        if (!EQUALITY.has(node.operator) || nullish(node.left) || nullish(node.right)) {
          return;
        }
        if (grantAction(node.left) || grantAction(node.right)) {
          report(node, GRANT_COMPARISON_MESSAGE);
        } else if (isRole(node.left) || isRole(node.right)) {
          report(node);
        }
      },
      SwitchStatement: (node: TSESTree.SwitchStatement): void => {
        if (grantAction(node.discriminant)) {
          report(node.discriminant, GRANT_COMPARISON_MESSAGE);
          return;
        }
        if (isRole(node.discriminant)) {
          report(node.discriminant);
          return;
        }
        for (const { test } of node.cases) {
          if (test !== null && isRole(test)) {
            report(test);
          }
        }
      },
      CallExpression: (node: TSESTree.CallExpression): void => {
        if (identityHelper(checker, toTs.get(node)) === userRoleChanged.name) {
          if (node.arguments.some((argument) => argument.type !== AST_NODE_TYPES.SpreadElement && fixedRole(argument))) {
            report(node, FIXED_CHANGE_MESSAGE);
          }
          return;
        }
        const [probe] = node.arguments;
        const name = staticMemberName(node.callee);
        if (probe === undefined || probe.type === AST_NODE_TYPES.SpreadElement || typeof name !== "string" || !MEMBERSHIP_READS.has(name)) {
          return;
        }
        if (grantAction(probe)) {
          report(node, GRANT_COMPARISON_MESSAGE);
        } else if (isRole(probe)) {
          report(node);
        }
      },
      MemberExpression: (node: TSESTree.MemberExpression): void => {
        if (node.computed && isRole(node.property)) {
          report(node);
        }
      },
    };
  },
};
