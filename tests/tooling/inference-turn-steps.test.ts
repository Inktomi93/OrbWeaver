// Each chat runner's answer to a shared turn step, and each task path's answer to a shared send step, is borne out by its
// own file: a step it says it runs is called there, a step it says it skips is not called, and every skip states a
// reason. A task path cites the function that holds the call, reached from the path's entries, because several paths
// share one file. A whole-path step also holds every await each entry makes, so a site that wraps one call cannot
// answer for the rest of the path.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/tooling";
import ts from "typescript";
import type { TaskPath, TaskStep, TurnRunner, TurnStep } from "../../tooling/src/eslint/inference-turn-steps.ts";
import {
  TASK_PATHS,
  TASK_STEP_TABLE,
  TASK_STEPS,
  TASK_WHOLE_PATH_STEPS,
  TASK_WIRING_FILES,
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
    nonEmpty(entries).filter((entry) => !declared.has(entry)),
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

// Whether every way out of a catch body throws one of the helpers' answers: it ends in a throw, returns nothing, and each
// throw it makes (outside a nested function) throws a helper's call. A catch that rethrows the raw error on one branch
// holds nothing on that branch.
function exitsThrough(body: ts.Block, helpers: readonly string[]): boolean {
  const throws: ts.ThrowStatement[] = [];
  const returns: ts.ReturnStatement[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isFunctionLike(node)) {
      return;
    }
    if (ts.isThrowStatement(node)) {
      throws.push(node);
    } else if (ts.isReturnStatement(node)) {
      returns.push(node);
    }
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(body, visit);
  const thrownByHelper = (thrown: ts.ThrowStatement): boolean => {
    const value = ts.isAwaitExpression(thrown.expression) ? thrown.expression.expression : thrown.expression;
    return ts.isCallExpression(value) && helpers.some((helper) => calleeName(value) === helper);
  };
  const last = body.statements.at(-1);
  return returns.length === 0 && last !== undefined && ts.isThrowStatement(last) && throws.every(thrownByHelper);
}

const calleeName = (call: ts.CallExpression): string | undefined => {
  const callee = call.expression;
  if (ts.isIdentifier(callee)) {
    return callee.text;
  }
  return ts.isPropertyAccessExpression(callee) ? callee.name.text : undefined;
};

// A `try` whose `catch` exits through one of the helpers, or a `.catch` whose handler does.
function catchesWith(node: ts.Node, helpers: readonly string[]): boolean {
  if (ts.isTryStatement(node)) {
    return node.catchClause !== undefined && exitsThrough(node.catchClause.block, helpers);
  }
  if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "catch") {
    const [handler] = node.arguments;
    return (
      handler !== undefined &&
      (ts.isArrowFunction(handler) || ts.isFunctionExpression(handler)) &&
      ts.isBlock(handler.body) &&
      exitsThrough(handler.body, helpers)
    );
  }
  return false;
}

// The calls a `return` hands on: a call returned in place, each branch of a returned ternary, through parentheses and
// type assertions, or the calls a name of the function is declared with or assigned, so a promise started earlier and
// returned later (`const sent = send(); … return sent;`, `let sent; sent = send(); return sent;`) is judged as the call
// it is.
const isWrapped = (node: ts.Expression): node is ts.ParenthesizedExpression | ts.AsExpression | ts.SatisfiesExpression | ts.NonNullExpression =>
  ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isNonNullExpression(node);

function returnedCalls(fn: ts.Node, returned: ts.Expression): readonly ts.CallExpression[] {
  let value = returned;
  while (isWrapped(value)) {
    value = value.expression;
  }
  if (ts.isCallExpression(value)) {
    return [value];
  }
  if (ts.isConditionalExpression(value)) {
    return [...returnedCalls(fn, value.whenTrue), ...returnedCalls(fn, value.whenFalse)];
  }
  if (!ts.isIdentifier(value)) {
    return [];
  }
  const held: ts.CallExpression[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === value.text && node.initializer !== undefined) {
      held.push(...returnedCalls(fn, node.initializer));
    } else if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isIdentifier(node.left) &&
      node.left.text === value.text
    ) {
      held.push(...returnedCalls(fn, node.right));
    }
    ts.forEachChild(node, visit);
  };
  visit(fn);
  return held;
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
  // The guarded block of a holding try is held; its catch and finally are not.
  const unguardedOf = (child: ts.TryStatement): readonly ts.Node[] => [child.catchClause, child.finallyBlock].filter((part) => part !== undefined);
  const visit = (child: ts.Node): void => {
    if (ts.isTryStatement(child) && catchesWith(child, helpers)) {
      for (const unguarded of unguardedOf(child)) {
        ts.forEachChild(unguarded, visit);
      }
      return;
    }
    const returned = ts.isReturnStatement(child) && child.expression !== undefined ? returnedCalls(node, child.expression) : [];
    returned.forEach(judge);
    if (returned.length > 0) {
      return;
    }
    if (ts.isAwaitExpression(child)) {
      judge(child.expression);
    }
    ts.forEachChild(child, visit);
  };
  visit(node);
  return findings;
}

// The whole-path check over a probe source of one entry, `run`, with the provider error wrap as the step.
const WRAP_HELPERS: readonly string[] = TASK_STEPS.providerErrorWrap;
const wholePathFindings = (source: string): readonly string[] =>
  unheldAwaits(topLevelDeclarations(ts.createSourceFile("probe.ts", source, ts.ScriptTarget.Latest, true)), "run", WRAP_HELPERS, new Set());

// The send is no function of the probe file, so the check judges it as a call it cannot follow.

test.for([
  [
    "a catch that rethrows the raw error on one branch",
    "async function run(): Promise<number> {\n  try {\n    return await send();\n  } catch (err) {\n    if (err instanceof ProviderError) {\n      throw providerErrorOf(err);\n    }\n    throw err;\n  }\n}",
  ],
  [
    "a catch that swallows the error",
    "async function run(): Promise<number> {\n  try {\n    return await send();\n  } catch (err) {\n    providerErrorOf(err);\n    return 0;\n  }\n}",
  ],
  ["a promise started in a constant and returned later", "function run(): Promise<number> {\n  const sent = send();\n  return sent;\n}"],
  ["a promise assigned to a let and returned later", "function run(): Promise<number> {\n  let sent: Promise<number>;\n  sent = send();\n  return sent;\n}"],
  ["a returned ternary of sends", "function run(flag: boolean): Promise<number> {\n  return flag ? send() : sendOther();\n}"],
  [
    "a returned ternary whose second send is unheld",
    "function run(flag: boolean): Promise<number> {\n  return flag ? held() : sendOther();\n}\nfunction held(): Promise<number> {\n  return send().catch((err: unknown) => {\n    throw providerErrorOf(err);\n  });\n}",
  ],
  [
    "a .catch whose handler rethrows the raw error",
    "function run(): Promise<number> {\n  return send().catch((err: unknown) => {\n    providerErrorOf(err);\n    throw err;\n  });\n}",
  ],
] as const)("the whole-path check refuses %s", ([, source]) => {
  expect(wholePathFindings(source)).not.toStrictEqual([]);
});

test.for([
  [
    "a catch that throws only the wrapped error",
    "async function run(): Promise<number> {\n  try {\n    return await send();\n  } catch (err) {\n    throw providerErrorOf(err);\n  }\n}",
  ],
  [
    "a .catch whose handler throws the wrapped error",
    "function run(): Promise<number> {\n  return send().catch((err: unknown) => {\n    throw providerErrorOf(err);\n  });\n}",
  ],
  [
    "a returned ternary whose every send is held",
    "function run(flag: boolean): Promise<number> {\n  return flag ? held() : held();\n}\nfunction held(): Promise<number> {\n  return send().catch((err: unknown) => {\n    throw providerErrorOf(err);\n  });\n}",
  ],
] as const)("the whole-path check admits %s", ([, source]) => {
  expect(wholePathFindings(source)).toStrictEqual([]);
});

// Each task path's entries are what its wire's backend wiring runs: called there, or handed on through its exports.
test.for(Object.keys(TASK_PATHS) as TaskPath[])("%s is run by its wire's backend wiring", (path) => {
  const wiring = Object.entries(TASK_WIRING_FILES).find(([wire]) => path.startsWith(`${wire}/`));
  expect(wiring, `${path} names a sending wire`).toBeDefined();
  const file = parsed(wiring?.[1] ?? "");
  const exported = new Set(
    file.statements
      .filter(ts.isExportDeclaration)
      .flatMap((statement) =>
        statement.exportClause !== undefined && ts.isNamedExports(statement.exportClause)
          ? statement.exportClause.elements.map((element) => element.name.text)
          : [],
      ),
  );
  const wired = new Set([...calledNames(file), ...exported]);
  expect(nonEmpty(TASK_PATHS[path].entries).filter((entry) => !wired.has(entry))).toStrictEqual([]);
});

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
