// An if/else-if chain that dispatches on a closed literal union ends in a never sink, so a new member fails `tsc` at the
// chain instead of falling into whichever branch came last (Spine-TypeScript-and-Patterns §3). The switch form is held by
// `@typescript-eslint/switch-exhaustiveness-check`; this rule holds the chain forms: an if/else-if chain, a ternary chain
// and a run of else-less `if` statements that each return or throw.
//
// A chain is judged when it has two or more tests and every test is an equality of one subject with a single literal
// value, or a disjunction of such equalities (`mode === "effort" || mode === "none"`). The literal side is read by its
// type, so an imported member (`WIRE.agentSdk`) counts as a literal. The subject's type at the head of the chain must be
// a union of three or more literal members: a two-member union's `else` is the other member, which `tsc` already names.
//
// The sink is the chain's final `else`, holding a statement whose expression is a call to a function whose first
// parameter is typed `never` (`assertNever`) or an expression that `satisfies never`. A chain with no final `else` has no
// sink: a new member silently runs no branch. A ternary chain's sink is its final alternate. A run of early returns is
// the longest run of consecutive statements over one subject; its sink is the statement right after the run, and a run
// that ends its block has none.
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

interface Dispatch {
  readonly shape: string;
  readonly head: TSESTree.Node;
  readonly subject: TSESTree.Expression;
  readonly sunk: boolean;
  readonly fix: string;
}

/** Refuses an if/else-if chain, ternary chain or run of early returns over a closed literal union of three or more members that does not end in a never sink. */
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

    // The one subject every test compares with a literal, or undefined when the tests are too few, test anything else
    // or compare different subjects.
    const sharedSubject = (tests: readonly TSESTree.Expression[]): TSESTree.Expression | undefined => {
      if (tests.length < CHAIN_MIN_TESTS) {
        return undefined;
      }
      const subjects = tests.map(subjectsOf);
      const [first] = subjects[0] ?? [];
      if (first === undefined || subjects.some((list) => list === undefined || list.some((subject) => textOf(subject) !== textOf(first)))) {
        return undefined;
      }
      return first;
    };

    const judge = ({ shape, head, subject, sunk, fix }: Dispatch): void => {
      const members = closedMembers(typeOf(subject));
      if (members === undefined || members.length < CLOSED_UNION_MIN_MEMBERS || sunk) {
        return;
      }
      context.report({
        node: head,
        message: `This ${shape} dispatches on \`${textOf(subject)}\`, a closed union of ${String(members.length)} members (${members.map((member) => checker.typeToString(member)).join(" | ")}). Dispatch with a switch that gives every member its case and ends in a default holding assertNever(...) or \`satisfies never\` (or ${fix}), so a new member fails tsc here instead of running a default branch.`,
      });
    };

    // An else-less `if` whose consequent always leaves the function: a return or a throw, alone or last in its block.
    const earlyExitTest = (statement: TSESTree.Statement | undefined): TSESTree.Expression | undefined => {
      if (statement?.type !== AST_NODE_TYPES.IfStatement || statement.alternate !== null) {
        return undefined;
      }
      const { consequent } = statement;
      const last = consequent.type === AST_NODE_TYPES.BlockStatement ? consequent.body.at(-1) : consequent;
      return last?.type === AST_NODE_TYPES.ReturnStatement || last?.type === AST_NODE_TYPES.ThrowStatement ? statement.test : undefined;
    };

    // The text of the one subject a test compares with literals, or undefined when it tests anything else.
    const subjectKey = (test: TSESTree.Expression | undefined): string | undefined => {
      const keys = new Set((test === undefined ? undefined : subjectsOf(test))?.map(textOf));
      const [only] = keys;
      return keys.size === 1 ? only : undefined;
    };

    // Each maximal run of early exits over one subject; the statement after the run is its sink, and a run that ends the
    // list has none.
    const judgeEarlyExits = (statements: readonly TSESTree.Statement[]): void => {
      let start = 0;
      while (start < statements.length) {
        const key = subjectKey(earlyExitTest(statements[start]));
        let end = start + 1;
        while (key !== undefined && end < statements.length && subjectKey(earlyExitTest(statements[end])) === key) {
          end += 1;
        }
        const run = statements.slice(start, end).flatMap((statement) => earlyExitTest(statement) ?? []);
        const subject = sharedSubject(run);
        const [head] = run;
        if (head !== undefined && subject !== undefined) {
          const after = statements[end];
          judge({
            shape: "run of early returns",
            head,
            subject,
            sunk: after !== undefined && isSinkStatement(after),
            fix: "put such a statement right after the run",
          });
        }
        start = end;
      }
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
        const subject = sharedSubject(tests);
        if (subject !== undefined) {
          judge({ shape: "chain", head, subject, sunk: endsInSink(last.alternate), fix: "end this chain in such an else" });
        }
      },
      "ConditionalExpression[alternate.type='ConditionalExpression']"(head: TSESTree.ConditionalExpression): void {
        if (head.parent.type === AST_NODE_TYPES.ConditionalExpression && head.parent.alternate === head) {
          return;
        }
        const tests: TSESTree.Expression[] = [head.test];
        let last: TSESTree.ConditionalExpression = head;
        while (last.alternate.type === AST_NODE_TYPES.ConditionalExpression) {
          last = last.alternate;
          tests.push(last.test);
        }
        const subject = sharedSubject(tests);
        if (subject !== undefined) {
          judge({ shape: "ternary chain", head, subject, sunk: isSinkExpression(last.alternate), fix: "end this chain in such an alternate" });
        }
      },
      // Only a function body can return, so a block or a switch clause holds every run of early returns.
      BlockStatement: (block: TSESTree.BlockStatement): void => {
        judgeEarlyExits(block.body);
      },
      SwitchCase: (clause: TSESTree.SwitchCase): void => {
        judgeEarlyExits(clause.consequent);
      },
    };
  },
};
