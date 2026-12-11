// An if/else-if chain that dispatches on a closed literal union ends in a never sink, so a new member fails `tsc` at the
// chain instead of falling into whichever branch came last (Spine-TypeScript-and-Patterns §3). The switch form is held by
// `@typescript-eslint/switch-exhaustiveness-check`; this rule holds the chain form.
//
// A chain is judged when it has two or more tests and every test is an equality of one subject with a single literal
// value, or a disjunction of such equalities (`mode === "effort" || mode === "none"`). The literal side is read by its
// type, so an imported member (`WIRE.agentSdk`) counts as a literal. The subject's type at the head of the chain must be
// a union of three or more literal members: a two-member union's `else` is the other member, which `tsc` already names.
//
// The sink is the chain's final `else`, holding a statement whose expression is a call to a function whose first
// parameter is typed `never` (`assertNever`) or an expression that `satisfies never`. A chain with no final `else` has no
// sink: a new member silently runs no branch.
//
// A chain that mixes in a test of anything else is not judged: its final `else` is reached by values the subject's
// narrowing never sees, so no sink could compile there.
//
// Trap: a chain that tests every member before its sink has an always-true last test, which
// `@typescript-eslint/no-unnecessary-condition` refuses, so the fix this rule asks for is in practice a switch.

import type { RuleVisitor } from "@eslint/core";
import type { TSESTree } from "@typescript-eslint/utils";
import { AST_NODE_TYPES } from "@typescript-eslint/utils";
import ts from "typescript";
import { requireTypeServices } from "./checker.ts";
import type { OrbRule, OrbRuleContext } from "./syntax.ts";

const EQUALITY = new Set(["===", "=="]);
// Fewer members than this leave one `else` that is exactly the remaining member.
const CLOSED_UNION_MIN_MEMBERS = 3;
const CHAIN_MIN_TESTS = 2;

// biome-ignore lint/suspicious/noBitwiseOperators: TypeScript TypeFlags is a compiler-owned bitfield.
const UNIT = ts.TypeFlags.StringLiteral | ts.TypeFlags.NumberLiteral | ts.TypeFlags.BooleanLiteral | ts.TypeFlags.Undefined | ts.TypeFlags.Null;

// biome-ignore lint/suspicious/noBitwiseOperators: TypeScript TypeFlags is a compiler-owned bitfield.
const isUnit = (type: ts.Type): boolean => (type.flags & UNIT) !== 0 && !type.isUnion();

// The members of a closed literal union, or undefined when any member is open (a `string`, an object, a brand).
function closedMembers(type: ts.Type): readonly ts.Type[] | undefined {
  const members = type.isUnion() ? type.types : [type];
  return members.every(isUnit) ? members : undefined;
}

/** Refuses an if/else-if chain over a closed literal union of three or more members that does not end in a never sink. */
export const closedUnionDispatchRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    const { checker, esTreeNodeToTSNodeMap: toTs } = requireTypeServices(context);
    const typeOf = (node: TSESTree.Node): ts.Type => checker.getTypeAtLocation(toTs.get(node));
    const textOf = (node: TSESTree.Node): string => context.sourceCode.getText(node);

    // A name's declared type, never its narrowed one: a later branch has narrowed the subject to the member it tests, which
    // would read as a literal value like the side it is compared with.
    const declaredTypeOf = (node: TSESTree.Expression): ts.Type => {
      const tsNode = toTs.get(node);
      const symbol = checker.getSymbolAtLocation(ts.isPropertyAccessExpression(tsNode) ? tsNode.name : tsNode);
      return symbol === undefined ? checker.getTypeAtLocation(tsNode) : checker.getTypeOfSymbol(symbol);
    };

    // The side of an equality that is not a single literal value, when the other side is one.
    const comparedWithUnit = (left: TSESTree.Expression, right: TSESTree.Expression): TSESTree.Expression | undefined => {
      const leftUnit = isUnit(declaredTypeOf(left));
      const rightUnit = isUnit(declaredTypeOf(right));
      if (leftUnit === rightUnit) {
        return undefined;
      }
      return leftUnit ? right : left;
    };

    // The subjects one test compares with a single literal value, or undefined when the test is anything else.
    const subjectsOf = (test: TSESTree.Expression): readonly TSESTree.Expression[] | undefined => {
      if (test.type === AST_NODE_TYPES.LogicalExpression && test.operator === "||") {
        const left = subjectsOf(test.left);
        const right = subjectsOf(test.right);
        return left === undefined || right === undefined ? undefined : [...left, ...right];
      }
      if (test.type !== AST_NODE_TYPES.BinaryExpression || !EQUALITY.has(test.operator) || test.left.type === AST_NODE_TYPES.PrivateIdentifier) {
        return undefined;
      }
      const subject = comparedWithUnit(test.left, test.right);
      return subject === undefined ? undefined : [subject];
    };

    const isSinkExpression = (expression: TSESTree.Expression): boolean => {
      if (expression.type === AST_NODE_TYPES.TSSatisfiesExpression) {
        return expression.typeAnnotation.type === AST_NODE_TYPES.TSNeverKeyword;
      }
      if (expression.type !== AST_NODE_TYPES.CallExpression) {
        return false;
      }
      const call = toTs.get(expression);
      const [first] = checker.getResolvedSignature(call)?.getParameters() ?? [];
      // biome-ignore lint/suspicious/noBitwiseOperators: TypeScript TypeFlags is a compiler-owned bitfield.
      return first !== undefined && (checker.getTypeOfSymbolAtLocation(first, call).flags & ts.TypeFlags.Never) !== 0;
    };

    const isSinkStatement = (statement: TSESTree.Statement): boolean => {
      if (statement.type === AST_NODE_TYPES.ExpressionStatement) {
        return isSinkExpression(statement.expression);
      }
      if (statement.type === AST_NODE_TYPES.ReturnStatement || statement.type === AST_NODE_TYPES.ThrowStatement) {
        return statement.argument !== null && isSinkExpression(statement.argument);
      }
      return false;
    };

    const endsInSink = (last: TSESTree.Statement | null): boolean => {
      if (last === null) {
        return false;
      }
      return (last.type === AST_NODE_TYPES.BlockStatement ? last.body : [last]).some(isSinkStatement);
    };

    return {
      "IfStatement[alternate.type='IfStatement']"(head: TSESTree.IfStatement): void {
        if (head.parent.type === AST_NODE_TYPES.IfStatement && head.parent.alternate === head) {
          return;
        }
        const tests: TSESTree.Expression[] = [head.test];
        let last: TSESTree.IfStatement = head;
        while (last.alternate?.type === AST_NODE_TYPES.IfStatement) {
          last = last.alternate;
          tests.push(last.test);
        }
        if (tests.length < CHAIN_MIN_TESTS) {
          return;
        }
        const subjects = tests.map(subjectsOf);
        const [first] = subjects[0] ?? [];
        if (first === undefined || subjects.some((list) => list === undefined || list.some((subject) => textOf(subject) !== textOf(first)))) {
          return;
        }
        const members = closedMembers(typeOf(first));
        if (members === undefined || members.length < CLOSED_UNION_MIN_MEMBERS || endsInSink(last.alternate)) {
          return;
        }
        context.report({
          node: head,
          message: `This chain dispatches on \`${textOf(first)}\`, a closed union of ${String(members.length)} members (${members.map((member) => checker.typeToString(member)).join(" | ")}). Dispatch with a switch that gives every member its case and ends in a default holding assertNever(...) or \`satisfies never\` (or end this chain in such an else), so a new member fails tsc here instead of running a default branch.`,
        });
      },
    };
  },
};
