// What a privilege role means is decided once, in `@orb/contracts/identity` (Spine-Identity-and-Auth.md invariant 6). The
// rule refuses, by the checker's type and never by the operand's name, a comparison, switch, membership test or keyed
// lookup whose operand is a role: a `UserRole` or a `ParticipantRole`, an alias, a branded, optional or nullable form, the
// same closed union inferred from the role schema, or a narrowed role such as `Exclude<UserRole, "owner">`. A membership
// test over a collection of roles is refused whatever it probes with (`roles.includes("host")`,
// `Object.values(seats).includes("host")`), because the collection's member is the role.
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
//
// A SQL predicate restates a role the same way: a comparison drizzle declares (`eq`, `ne`, `inArray`, `notInArray` and
// the rest of its conditions module, by declaration through any import alias) on a column whose data type is a whole
// role, under any table alias, takes its roles from a list the identity contracts derive (`HOST_ROLES`, `OWNER_ROLES`)
// or one the kernel hands in. Refused there: a value typed by role words (a literal, a role-typed or narrowed scalar),
// an array literal with any element of its own, and a `const` binding whose initializer is either, followed through the
// binding rather than judged by its name. A spread, a conditional and a wrapper are judged by what they hold.
//
// A raw drizzle `sql` template (the tag by declaration, through any import alias) that interpolates a role column beside
// `=`, `<>`, `!=` or `[NOT] IN` is refused when the other side is a quoted role word in the template text, or an
// interpolation the checker types by role words (a literal, a `const` bound to one, a role a loader read) or an array
// literal that spells roles, as the same value beside a drizzle comparison is. Embed `inArray(column, HOST_ROLES)` or a
// list the identity contracts derive in the template instead.

import type { RuleVisitor } from "@eslint/core";
import { roleGrantAction, USER_ROLES, userRoleChanged } from "@orb/contracts/identity";
import { PARTICIPANT_ROLES } from "@orb/kit/message-author";
import type { TSESTree } from "@typescript-eslint/utils";
import { AST_NODE_TYPES } from "@typescript-eslint/utils";
import ts from "typescript";
import { requireTypeServices } from "./checker.ts";
import { DRIZZLE_PACKAGE, librarySources } from "./library-source.ts";
import { probedMemberType, targetOf } from "./literal-types.ts";
import { staticMemberName } from "./static-values.ts";
import type { OrbRule, OrbRuleContext } from "./syntax.ts";
import { posixPath } from "./syntax.ts";

const MESSAGE =
  "Ask @orb/contracts/identity what a role means (isHostRole, userRoleSatisfies or a named predicate there); a role compared, switched on or used as a key here restates it (Spine-Identity-and-Auth.md invariant 6).";
const FIXED_CHANGE_MESSAGE =
  "`userRoleChanged` handed a fixed role is a role equality: compare two roles a loader read, or ask a named predicate in @orb/contracts/identity (Spine-Identity-and-Auth.md invariant 6).";
const GRANT_COMPARISON_MESSAGE =
  "A comparison on what `roleGrantAction` answers decides by role outside the action table: hand the action to `can` (Spine-Identity-and-Auth.md invariant 6).";
const ROLE_COLUMN_MESSAGE =
  "A SQL predicate on a role column takes its roles from a list @orb/contracts/identity derives (HOST_ROLES, OWNER_ROLES) or the kernel hands in; a role spelled or held here restates what the role means (Spine-Identity-and-Auth.md invariant 6).";
/** The file, inside drizzle's package, that declares its comparison operators. */
const DRIZZLE_CONDITIONS = "sql/expressions/conditions.";
/** The file, inside drizzle's package, that declares the `sql` template tag. */
const DRIZZLE_SQL_TAG = { path: "sql/sql.", name: "sql" } as const;
// A SQL comparison operator right after a column, up to where its other side starts.
const SQL_OPERATOR_AFTER = /^\s*(?:==?|<>|!=|(?:not\s+)?in\b)\s*\(?\s*/iu;
// A SQL comparison operator right before a column, and what precedes it.
const SQL_OPERATOR_BEFORE = /(?:==?|<>|!=)\s*$/u;
// A single-quoted SQL string at the start or the end of a run of template text.
const QUOTED_AT_START = /^'([^']*)'/u;
const QUOTED_AT_END = /'([^']*)'\s*$/u;
/** The literal set of each role type, read from the tuple its home exports. */
const ROLE_SETS: readonly ReadonlySet<string>[] = [new Set(USER_ROLES), new Set(PARTICIPANT_ROLES)];
/** The file that declares the identity helpers this rule recognises. */
const IDENTITY_HOME = "/packages/contracts/src/identity/index.ts";
const EQUALITY = new Set(["===", "!==", "==", "!="]);
// The collection reads whose argument is the probed value: an array or set membership, a position, a map key.
// The array methods whose callback takes each element as its first parameter.
const LIST_WALKS = new Set(["map", "flatMap", "filter", "some", "every", "forEach", "find"]);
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

// Whether a type is a drizzle column whose data type is a whole role: the column's `_` config carries its `data` type.
function isRoleColumn(checker: ts.TypeChecker, type: ts.Type): boolean {
  const config = type.getProperty("_");
  const data = config === undefined ? undefined : checker.getTypeOfSymbol(config).getProperty("data");
  return data !== undefined && isWholeRole(stringLiterals(checker.getTypeOfSymbol(data)));
}

// Whether a value handed to a role-column comparison spells or holds its roles at the site: a value typed by role
// words, an array literal with an element of its own, or a `const` whose initializer is one. A spread, a conditional
// and a wrapper are judged by what they hold; any other value (a derived list, a field or parameter the kernel hands
// in, a call) is a list read from elsewhere.
function spellsRoles(checker: ts.TypeChecker, node: ts.Node, depth = 0): boolean {
  const value = skipWrappers(node);
  if (depth > DERIVATION_DEPTH_MAX) {
    return false;
  }
  const list = walkedList(checker, value);
  if (list !== undefined) {
    return spellsRoles(checker, list, depth + 1);
  }
  if (ts.isArrayLiteralExpression(value)) {
    return value.elements.some((element) => !ts.isSpreadElement(element) || spellsRoles(checker, element.expression, depth + 1));
  }
  if (ts.isConditionalExpression(value)) {
    return spellsRoles(checker, value.whenTrue, depth + 1) || spellsRoles(checker, value.whenFalse, depth + 1);
  }
  const type = checker.getTypeAtLocation(value);
  const literals = stringLiterals(type.isTypeParameter() ? (checker.getBaseConstraintOfType(type) ?? type) : type);
  if (literals !== undefined && ROLE_SETS.some((role) => [...literals].every((literal) => role.has(literal)))) {
    return true;
  }
  const symbol = ts.isIdentifier(value) ? checker.getSymbolAtLocation(value) : undefined;
  const declaration = symbol === undefined ? undefined : targetOf(checker, symbol).valueDeclaration;
  return (
    declaration !== undefined &&
    ts.isVariableDeclaration(declaration) &&
    // biome-ignore lint/suspicious/noBitwiseOperators: TypeScript NodeFlags is a compiler-owned bitfield.
    (ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const) !== 0 &&
    declaration.initializer !== undefined &&
    spellsRoles(checker, declaration.initializer, depth + 1)
  );
}

// The list a value is an element of: the receiver of the walk (`HOST_ROLES.map((role) => …)`) whose callback takes the
// value as its first parameter. An element holds its roles exactly as its list does.
function walkedList(checker: ts.TypeChecker, value: ts.Node): ts.Expression | undefined {
  const declaration = ts.isIdentifier(value) ? checker.getSymbolAtLocation(value)?.valueDeclaration : undefined;
  const callback = declaration !== undefined && ts.isParameter(declaration) ? declaration.parent : undefined;
  const walk = callback === undefined ? undefined : callback.parent;
  if (
    callback === undefined ||
    walk === undefined ||
    !(ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)) ||
    callback.parameters[0] !== declaration ||
    !ts.isCallExpression(walk) ||
    walk.arguments[0] !== callback ||
    !ts.isPropertyAccessExpression(walk.expression) ||
    !LIST_WALKS.has(walk.expression.name.text)
  ) {
    return undefined;
  }
  return walk.expression.expression;
}

const isRoleWord = (word: string): boolean => ROLE_SETS.some((role) => role.has(word));

// Whether the template compares the role column at `index` against a fixed role: the operator after the column, then
// a quoted role word or an interpolation that holds roles; or either of those, then the operator.
function templateFixesRole(checker: ts.TypeChecker, texts: readonly string[], values: readonly ts.Expression[], index: number): boolean {
  const after = texts[index + 1] ?? "";
  const operatorAfter = SQL_OPERATOR_AFTER.exec(after);
  if (operatorAfter !== null) {
    const rest = after.slice(operatorAfter[0].length);
    const quoted = QUOTED_AT_START.exec(rest);
    const next = values[index + 1];
    if ((quoted !== null && isRoleWord(quoted[1] ?? "")) || (rest === "" && next !== undefined && spellsRoles(checker, next))) {
      return true;
    }
  }
  const before = texts[index] ?? "";
  const operatorBefore = SQL_OPERATOR_BEFORE.exec(before);
  if (operatorBefore === null) {
    return false;
  }
  const lead = before.slice(0, operatorBefore.index);
  const quoted = QUOTED_AT_END.exec(lead);
  const previous = values[index - 1];
  return (quoted !== null && isRoleWord(quoted[1] ?? "")) || (lead.trim() === "" && previous !== undefined && spellsRoles(checker, previous));
}

/** Refuses a comparison, switch, membership test or keyed lookup on a role-typed operand outside the identity contracts,
 *  a fixed role handed to `userRoleChanged`, a comparison on what `roleGrantAction` answers, and a drizzle comparison on
 *  a role column handed a role it spells or holds instead of a derived list. */
export const roleComparisonRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    const { program, checker, esTreeNodeToTSNodeMap: toTs, tsNodeToESTreeNodeMap: toEs } = requireTypeServices(context);
    const sources = librarySources(program, context.cwd);
    // A call to one of drizzle's comparison operators, by the declaration its callee resolves to.
    const drizzleComparison = (call: ts.CallExpression): boolean => {
      const callee = ts.isPropertyAccessExpression(call.expression) ? call.expression.name : call.expression;
      const symbol = checker.getSymbolAtLocation(callee);
      const declarations = symbol === undefined ? [] : (targetOf(checker, symbol).declarations ?? []);
      return declarations.some((declaration) => {
        const home = sources.packageOf(declaration.getSourceFile());
        return home?.name === DRIZZLE_PACKAGE && home.path.startsWith(DRIZZLE_CONDITIONS);
      });
    };
    // A tagged template whose tag is drizzle's `sql`, by declaration.
    const drizzleSqlTag = (tag: ts.Expression): boolean => {
      const symbol = checker.getSymbolAtLocation(tag);
      const target = symbol === undefined ? undefined : targetOf(checker, symbol);
      return (
        target?.getName() === DRIZZLE_SQL_TAG.name &&
        (target.declarations ?? []).some((declaration) => {
          const home = sources.packageOf(declaration.getSourceFile());
          return home?.name === DRIZZLE_PACKAGE && home.path.startsWith(DRIZZLE_SQL_TAG.path);
        })
      );
    };
    // Each role column a raw `sql` template compares against a fixed role.
    const reportRoleColumnTemplate = (tagged: ts.TaggedTemplateExpression): void => {
      const { template } = tagged;
      if (!(ts.isTemplateExpression(template) && drizzleSqlTag(tagged.tag))) {
        return;
      }
      const texts = [template.head.text, ...template.templateSpans.map((span) => span.literal.text)];
      const values = template.templateSpans.map((span) => span.expression);
      values.forEach((value, index) => {
        if (isRoleColumn(checker, checker.getTypeAtLocation(value)) && templateFixesRole(checker, texts, values, index)) {
          context.report({ node: toEs.get(value), message: ROLE_COLUMN_MESSAGE });
        }
      });
    };
    // Each value a comparison hands beside a role column that spells or holds its roles.
    const reportRoleColumnValues = (call: ts.CallExpression): void => {
      const roleColumns = call.arguments.filter((argument) => isRoleColumn(checker, checker.getTypeAtLocation(argument)));
      if (roleColumns.length === 0) {
        return;
      }
      for (const argument of call.arguments) {
        if (!roleColumns.includes(argument) && spellsRoles(checker, argument)) {
          context.report({ node: toEs.get(argument), message: ROLE_COLUMN_MESSAGE });
        }
      }
    };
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
    // A membership read over a role collection probes a role whatever its argument is. The collection's member type
    // decides, not the method's parameter, which `reset.d.ts` widens past the member (ts-reset).
    const probedAsRole = (call: TSESTree.CallExpression): boolean => {
      const member =
        call.callee.type === AST_NODE_TYPES.MemberExpression ? probedMemberType(checker, checker.getTypeAtLocation(toTs.get(call.callee.object))) : undefined;
      return member !== undefined && roleType(member);
    };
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
        if (drizzleComparison(toTs.get(node))) {
          reportRoleColumnValues(toTs.get(node));
          return;
        }
        const [probe] = node.arguments;
        const name = staticMemberName(node.callee);
        if (probe === undefined || probe.type === AST_NODE_TYPES.SpreadElement || typeof name !== "string" || !MEMBERSHIP_READS.has(name)) {
          return;
        }
        if (grantAction(probe)) {
          report(node, GRANT_COMPARISON_MESSAGE);
        } else if (isRole(probe) || probedAsRole(node)) {
          report(node);
        }
      },
      TaggedTemplateExpression: (node: TSESTree.TaggedTemplateExpression): void => reportRoleColumnTemplate(toTs.get(node)),
      MemberExpression: (node: TSESTree.MemberExpression): void => {
        if (node.computed && isRole(node.property)) {
          report(node);
        }
      },
    };
  },
};
