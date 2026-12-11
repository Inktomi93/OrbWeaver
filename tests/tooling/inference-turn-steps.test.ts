// Each chat runner's answer to a shared turn step, and each task path's answer to a shared send step, is borne out by its
// own file: a step it says it runs is called there, a step it says it skips is not called, and every skip states a
// reason. A task path cites the function that holds the call, reached from the path's entries, because several paths
// share one file. A whole-path step also holds every await each entry makes, so a site that wraps one call cannot
// answer for the rest of the path.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import ts from "typescript";
import type { TaskPath, TaskStep, TurnRunner, TurnStep } from "../../tooling/src/eslint/inference-turn-steps.ts";
import {
  TASK_PATHS,
  TASK_STEP_TABLE,
  TASK_STEPS,
  TASK_WHOLE_PATH_STEPS,
  TURN_RUNNER_FILES,
  TURN_STEP_TABLE,
  TURN_STEPS,
} from "../../tooling/src/eslint/inference-turn-steps.ts";

const ROOT = join(import.meta.dirname, "..", "..");
const MIN_REASON_LENGTH = 30;

function parsed(path: string): ts.SourceFile {
  return ts.createSourceFile(path, readFileSync(join(ROOT, path), "utf8"), ts.ScriptTarget.Latest, true);
}

/** The names a node calls: a declaration or a comment that spells a helper is not a call. */
function calledNames(root: ts.Node): ReadonlySet<string> {
  const names = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if (ts.isIdentifier(callee)) {
        names.add(callee.text);
      } else if (ts.isPropertyAccessExpression(callee)) {
        names.add(callee.name.text);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(root);
  return names;
}

/** Each function or constant the file declares at its top level, by name. */
function topLevelDeclarations(file: ts.SourceFile): ReadonlyMap<string, ts.Node> {
  const declared = new Map<string, ts.Node>();
  for (const statement of file.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name !== undefined) {
      declared.set(statement.name.text, statement);
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) {
          declared.set(declaration.name.text, declaration);
        }
      }
    }
  }
  return declared;
}

/** The top-level declarations the entries reach by name, the entries included: a call, a callback or a dispatch table. */
function reachedFrom(declared: ReadonlyMap<string, ts.Node>, entries: readonly string[]): ReadonlySet<string> {
  const reached = new Set<string>();
  const pending = [...entries];
  for (let name = pending.pop(); name !== undefined; name = pending.pop()) {
    const node = declared.get(name);
    if (node === undefined || reached.has(name)) {
      continue;
    }
    reached.add(name);
    const visit = (child: ts.Node): void => {
      if (ts.isIdentifier(child) && declared.has(child.text)) {
        pending.push(child.text);
      }
      ts.forEachChild(child, visit);
    };
    visit(node);
  }
  return reached;
}

const CELLS = (Object.keys(TURN_RUNNER_FILES) as TurnRunner[]).flatMap((runner) =>
  (Object.keys(TURN_STEPS) as TurnStep[]).map((step) => ({ runner, step, answer: TURN_STEP_TABLE[runner][step] })),
);

test.for(CELLS)("$runner answers $step as the file bears out", ({ runner, step, answer }) => {
  const names = calledNames(parsed(TURN_RUNNER_FILES[runner]));
  const called = TURN_STEPS[step].some((helper) => names.has(helper));
  expect(
    called,
    `${runner} answers ${step} with ${JSON.stringify(answer)}, and its file calls ${called ? "one of" : "none of"} ${TURN_STEPS[step].join(", ")}`,
  ).toBe("runs" in answer);
  expect("runs" in answer ? MIN_REASON_LENGTH : answer.skips.length).toBeGreaterThanOrEqual(MIN_REASON_LENGTH);
});

const TASK_CELLS = (Object.keys(TASK_PATHS) as TaskPath[]).flatMap((path) =>
  (Object.keys(TASK_STEPS) as TaskStep[]).map((step) => ({ path, step, answer: TASK_STEP_TABLE[path][step] })),
);

test.for(TASK_CELLS)("$path answers $step as its file bears out", ({ path, step, answer }) => {
  const { file, entries } = TASK_PATHS[path];
  const declared = topLevelDeclarations(parsed(file));
  expect(
    entries.filter((entry) => !declared.has(entry)),
    `${path}'s entries are declared in ${file}`,
  ).toStrictEqual([]);
  const reached = reachedFrom(declared, entries);
  const helpers: readonly string[] = TASK_STEPS[step];
  const wholePath: readonly TaskStep[] = TASK_WHOLE_PATH_STEPS;
  expect([
    ...("at" in answer ? citedSiteFindings(declared, reached, answer.at, helpers) : skipFindings(declared, reached, answer.skips, helpers)),
    ...("at" in answer && wholePath.includes(step) ? entries.flatMap((entry) => unheldAwaits(declared, entry, helpers, new Set())) : []),
  ]).toStrictEqual([]);
});

// A `try` whose `catch` calls one of the helpers, or a `.catch` whose handler does.
function catchesWith(node: ts.Node, helpers: readonly string[]): boolean {
  if (ts.isTryStatement(node)) {
    const caught = node.catchClause === undefined ? new Set<string>() : calledNames(node.catchClause);
    return helpers.some((helper) => caught.has(helper));
  }
  if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "catch") {
    const caught = new Set(node.arguments.flatMap((argument) => [...calledNames(argument)]));
    return helpers.some((helper) => caught.has(helper));
  }
  return false;
}

// Each await, and each returned call, a function makes outside a catch that calls one of the helpers, unless it runs a
// same-file function that holds the step the same way. `seen` stops a cycle; a function already in it is being judged.
function unheldAwaits(declared: ReadonlyMap<string, ts.Node>, name: string, helpers: readonly string[], seen: Set<string>): string[] {
  const node = declared.get(name);
  if (node === undefined || seen.has(name)) {
    return [];
  }
  seen.add(name);
  const findings: string[] = [];
  const judge = (operand: ts.Expression): void => {
    const target = ts.isCallExpression(operand) && ts.isIdentifier(operand.expression) ? operand.expression.text : undefined;
    if (catchesWith(operand, helpers)) {
      return;
    }
    if (target !== undefined && declared.has(target)) {
      findings.push(...unheldAwaits(declared, target, helpers, seen));
      return;
    }
    findings.push(`${name} awaits ${operand.getText().slice(0, 80)} outside a catch that calls ${helpers.join(", ")}`);
  };
  const visit = (child: ts.Node): void => {
    if (ts.isTryStatement(child) && catchesWith(child, helpers)) {
      // The guarded block is held; its catch and finally are not.
      for (const unguarded of [child.catchClause, child.finallyBlock]) {
        if (unguarded !== undefined) {
          ts.forEachChild(unguarded, visit);
        }
      }
      return;
    }
    if (ts.isAwaitExpression(child)) {
      judge(child.expression);
    } else if (ts.isReturnStatement(child) && child.expression !== undefined && ts.isCallExpression(child.expression)) {
      judge(child.expression);
      return;
    }
    ts.forEachChild(child, visit);
  };
  visit(node);
  return findings;
}

// What is wrong with a cited site: it is not reached from the entries, or it calls none of the step's helpers.
function citedSiteFindings(declared: ReadonlyMap<string, ts.Node>, reached: ReadonlySet<string>, at: string, helpers: readonly string[]): string[] {
  const site = declared.get(at);
  const called = site === undefined ? new Set<string>() : calledNames(site);
  return [
    ...(reached.has(at) ? [] : [`the entries never reach ${at}`]),
    ...(helpers.some((helper) => called.has(helper)) ? [] : [`${at} calls none of ${helpers.join(", ")}`]),
  ];
}

// What is wrong with a skip: a function the entries reach calls one of the step's helpers, or the reason is a stub.
function skipFindings(declared: ReadonlyMap<string, ts.Node>, reached: ReadonlySet<string>, reason: string, helpers: readonly string[]): string[] {
  const calls = [...reached].flatMap((name) => {
    const node = declared.get(name);
    return node === undefined ? [] : [...calledNames(node)].filter((helper) => helpers.includes(helper)).map((helper) => `${name} calls ${helper}`);
  });
  return [...calls, ...(reason.length >= MIN_REASON_LENGTH ? [] : [`the reason "${reason}" is under ${String(MIN_REASON_LENGTH)} characters`])];
}
