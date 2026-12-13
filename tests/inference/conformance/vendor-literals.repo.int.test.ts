// @subject packages/inference/src/backends/openai-compat/responses-dialect.ts
// @subject packages/inference/src/backends/openai-compat/raw-tap.ts
// @subject packages/inference/src/backends/language-model/result.ts
// @subject packages/inference/src/backends/anthropic-messages/events.ts
// @subject packages/inference/src/backends/agent-sdk/translate.ts
// @subject packages/inference/src/plan/structured.ts
// @subject packages/inference/src/backends/local-light/local-light-copy.ts
// @subject packages/inference/src/backends/google/refusal.ts
// @subject packages/inference/src/backends/google/frames.ts
// @subject packages/contracts/src/preset/index.ts
// Every vendor or SDK literal inference copies agrees with the package inference resolves, so a dependency bump that
// renames, adds or drops one fails here instead of drifting. Each SDK is found from `packages/inference`, the importer
// production runs, and its published dist is read with the TypeScript parser: a `Set` literal, a zod union's `type`
// literals (through the same-file helpers that build them), a default parameter, a declared function, a warning's
// `feature`. Prose that names an SDK version is read from the tracked source and held to the installed version.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { findPackageJSON } from "node:module";
import { dirname, join } from "node:path";
import { arch, platform } from "node:process";
import { pathToFileURL } from "node:url";
import { CLAUDE_CHILD_PINNED_ENV_KEYS } from "@orb/contracts/preset";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import ts from "typescript";
import { COWORK_DENYLIST } from "#inference/backends/agent-sdk/translate.ts";
import { CONTENT_BLOCK_TYPES, DELTA_TYPES, EVENT_TYPES } from "#inference/backends/anthropic-messages/events.ts";
import { SDK_SETTING_KNOB, TOOL_FEATURE_PREFIXES } from "#inference/backends/language-model/result.ts";
import { TRANSFORMERS_LOADER_FRAMES } from "#inference/backends/local-light/local-light-copy.ts";
import { RESPONSES_ITEM_KINDS } from "#inference/backends/openai-compat/raw-tap.ts";
import { RESPONSES_FRAME_HANDLING } from "#inference/backends/openai-compat/responses-dialect.ts";
import { READ_PREFIX } from "#inference/contract/wire-vocabulary.ts";
import { TOOL_EXAMPLES_PREFIX } from "#inference/plan/structured.ts";

const REPO_ROOT = join(import.meta.dirname, "../../..");
const INFERENCE = "packages/inference";
// Production resolves each SDK from its own package, which may hold a different copy than the repository root.
const IMPORTER = pathToFileURL(join(REPO_ROOT, INFERENCE, "package.json"));
const ROOT_IMPORTER = pathToFileURL(join(REPO_ROOT, "package.json"));

const OPENAI = "@ai-sdk/openai";
const ANTHROPIC = "@ai-sdk/anthropic";
const AI_SDK_DISTS = [OPENAI, ANTHROPIC, "@ai-sdk/google", "@ai-sdk/openai-compatible"] as const;
const AI = "ai";
const AGENT_SDK = "@anthropic-ai/claude-agent-sdk";
const TRANSFORMERS = "@huggingface/transformers";
// The published entry each package's dist holds its code in.
const DIST_FILE: Readonly<Record<(typeof AI_SDK_DISTS)[number] | typeof AI | typeof TRANSFORMERS, string>> = {
  [OPENAI]: "dist/index.js",
  [ANTHROPIC]: "dist/index.js",
  "@ai-sdk/google": "dist/index.js",
  "@ai-sdk/openai-compatible": "dist/index.js",
  [AI]: "dist/index.js",
  [TRANSFORMERS]: "dist/transformers.node.mjs",
};
// A version a comment or a reason string states: `@scope/name@x.y.z`.
const VERSION_CITE = /(@[a-z0-9-]+\/[a-z0-9.-]+)@(\d+\.\d+\.\d+)/gu;
const SOURCE_FILE = /\.tsx?$/u;

const FORWARDED = "forwarded" satisfies (typeof RESPONSES_FRAME_HANDLING)[keyof typeof RESPONSES_FRAME_HANDLING];

/** The directory of the package `name` resolves to from `importer`, or undefined when it does not resolve there. */
function packageDir(name: string, importer: URL = IMPORTER): string | undefined {
  try {
    const manifest = findPackageJSON(name, importer);
    return manifest === undefined ? undefined : dirname(manifest);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ERR_MODULE_NOT_FOUND") {
      return undefined;
    }
    throw error;
  }
}

function installedVersion(name: string): string | undefined {
  const dir = packageDir(name) ?? packageDir(name, ROOT_IMPORTER);
  if (dir === undefined) {
    return undefined;
  }
  const manifest: unknown = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  return typeof manifest === "object" && manifest !== null && "version" in manifest && typeof manifest.version === "string" ? manifest.version : undefined;
}

function distOf(name: keyof typeof DIST_FILE): ts.SourceFile {
  const dir = packageDir(name);
  if (dir === undefined) {
    throw new Error(`${name} does not resolve from ${INFERENCE}`);
  }
  const path = join(dir, DIST_FILE[name]);
  return ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
}

/** Each top-level declaration of a dist by name: a variable's initializer or a function. */
function declarations(file: ts.SourceFile): ReadonlyMap<string, ts.Node> {
  const found = new Map<string, ts.Node>();
  for (const statement of file.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name !== undefined) {
      found.set(statement.name.text, statement);
    }
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && declaration.initializer !== undefined) {
          found.set(declaration.name.text, declaration.initializer);
        }
      }
    }
  }
  return found;
}

function required(map: ReadonlyMap<string, ts.Node>, name: string): ts.Node {
  const node = map.get(name);
  if (node === undefined) {
    throw new Error(`the dist declares no ${name}`);
  }
  return node;
}

/** The strings of the first `new Set([...])` literal under a node. */
function setMembers(node: ts.Node): string[] {
  const found = ts.isNewExpression(node) && node.arguments?.[0] !== undefined && ts.isArrayLiteralExpression(node.arguments[0]) ? node.arguments[0] : undefined;
  if (found !== undefined) {
    return found.elements.flatMap((element) => (ts.isStringLiteral(element) ? [element.text] : []));
  }
  return (
    ts.forEachChild(node, (child) => {
      const members = setMembers(child);
      return members.length > 0 ? members : undefined;
    }) ?? []
  );
}

function isMemberCall(node: ts.Node, method: string): node is ts.CallExpression {
  return ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === method;
}

/** The first `z.discriminatedUnion(...)` call under a node. */
function firstUnion(node: ts.Node): ts.CallExpression | undefined {
  return isMemberCall(node, "discriminatedUnion") ? node : ts.forEachChild(node, firstUnion);
}

/** The value a same-file helper returns: an arrow's expression body or a function's `return`. */
function returned(helper: ts.Node): ts.Expression | undefined {
  if (ts.isArrowFunction(helper)) {
    return ts.isBlock(helper.body) ? undefined : helper.body;
  }
  const body = ts.isFunctionDeclaration(helper) ? helper.body : undefined;
  const statement = body?.statements.find(ts.isReturnStatement);
  return statement?.expression;
}

/** The object schemas a union lists, each helper call and spread followed into the helper it names. */
function unionObjects(elements: readonly ts.Expression[], scope: ReadonlyMap<string, ts.Node>): ts.ObjectLiteralExpression[] {
  return elements.flatMap((element) => {
    const call = ts.isSpreadElement(element) ? element.expression : element;
    if (isMemberCall(call, "object") && call.arguments[0] !== undefined && ts.isObjectLiteralExpression(call.arguments[0])) {
      return [call.arguments[0]];
    }
    const helper = ts.isCallExpression(call) && ts.isIdentifier(call.expression) ? scope.get(call.expression.text) : undefined;
    const value = helper === undefined ? undefined : returned(helper);
    if (value === undefined) {
      throw new Error(`a union member this reader cannot follow: ${element.getText()}`);
    }
    return unionObjects(ts.isArrayLiteralExpression(value) ? value.elements : [value], scope);
  });
}

function property(object: ts.ObjectLiteralExpression, name: string): ts.Expression | undefined {
  const found = object.properties.find((member) => ts.isPropertyAssignment(member) && ts.isIdentifier(member.name) && member.name.text === name);
  return found !== undefined && ts.isPropertyAssignment(found) ? found.initializer : undefined;
}

/** The `type` literal of each object a discriminated union lists, with the object. */
function discriminants(union: ts.CallExpression, scope: ReadonlyMap<string, ts.Node>): Map<string, ts.ObjectLiteralExpression> {
  const [, members] = union.arguments;
  if (members === undefined || !ts.isArrayLiteralExpression(members)) {
    throw new Error("a discriminated union without its member list");
  }
  return new Map(
    unionObjects(members.elements, scope).flatMap((object) => {
      const tag = property(object, "type");
      const [literal] = tag !== undefined && isMemberCall(tag, "literal") ? tag.arguments : [];
      return literal !== undefined && ts.isStringLiteral(literal) ? [[literal.text, object] as const] : [];
    }),
  );
}

/** The union one member's field holds (`content_block` of `content_block_start`). */
function nestedUnion(members: ReadonlyMap<string, ts.ObjectLiteralExpression>, type: string, field: string): ts.CallExpression {
  const value = members.get(type);
  const nested = value === undefined ? undefined : property(value, field);
  const union = nested === undefined ? undefined : firstUnion(nested);
  if (union === undefined) {
    throw new Error(`no union under ${type}.${field}`);
  }
  return union;
}

/** Every warning `feature` a dist spells: a literal whole, a template by the text before its first value. */
function featureSpellings(file: ts.SourceFile): { readonly literals: Set<string>; readonly heads: Set<string> } {
  const literals = new Set<string>();
  const heads = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name) && node.name.text === "feature") {
      if (ts.isStringLiteral(node.initializer) || ts.isNoSubstitutionTemplateLiteral(node.initializer)) {
        literals.add(node.initializer.text);
      } else if (ts.isTemplateExpression(node.initializer)) {
        heads.add(node.initializer.head.text);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return { literals, heads };
}

/** Each `@scope/name@x.y.z` a text states whose version is not the installed one, as `path: cite (installed v)`. */
function staleVersionCites(sources: readonly { readonly path: string; readonly text: string }[]): string[] {
  return sources.flatMap(({ path, text }) =>
    [...text.matchAll(VERSION_CITE)].flatMap(([cite, name = "", version]) => {
      const installed = installedVersion(name);
      return installed === version ? [] : [`${path}: ${cite} (installed ${installed ?? "none"})`];
    }),
  );
}

test("the Responses frames the dialect forwards or reads are the frames the installed SDK models", () => {
  const modelled = setMembers(required(declarations(distOf(OPENAI)), "openaiResponsesModeledChunkTypes"));
  const passed = Object.entries(RESPONSES_FRAME_HANDLING).flatMap(([type, verdict]) =>
    verdict === FORWARDED || verdict.startsWith(READ_PREFIX) ? [type] : [],
  );
  expect(modelled.length).toBeGreaterThan(0);
  expect(passed.toSorted()).toStrictEqual(modelled.toSorted());
});

test("the Responses output item types the tap knows are the item types the installed SDK models", () => {
  const modelled = setMembers(required(declarations(distOf(OPENAI)), "openaiResponsesModeledOutputItemTypes"));
  expect(modelled.length).toBeGreaterThan(0);
  expect([...RESPONSES_ITEM_KINDS].toSorted()).toStrictEqual(modelled.toSorted());
});

test("the Messages event, block and delta types the seam lets through are the installed SDK chunk union's", () => {
  const scope = declarations(distOf(ANTHROPIC));
  const chunk = firstUnion(required(scope, "anthropicChunkSchema"));
  if (chunk === undefined) {
    throw new Error("the chunk schema holds no discriminated union");
  }
  const events = discriminants(chunk, scope);
  const blocks = discriminants(nestedUnion(events, "content_block_start", "content_block"), scope);
  const deltas = discriminants(nestedUnion(events, "content_block_delta", "delta"), scope);
  expect({
    events: [...EVENT_TYPES].toSorted(),
    blocks: [...CONTENT_BLOCK_TYPES].toSorted(),
    deltas: [...DELTA_TYPES].toSorted(),
  }).toStrictEqual({
    events: [...events.keys()].toSorted(),
    blocks: [...blocks.keys()].toSorted(),
    deltas: [...deltas.keys()].toSorted(),
  });
});

test("every SDK option the warning fold maps to a knob is a feature an installed SDK warns by that spelling", () => {
  const literals = new Set(AI_SDK_DISTS.flatMap((name) => [...featureSpellings(distOf(name)).literals]));
  expect(nonEmpty(Object.keys(SDK_SETTING_KNOB)).filter((option) => !literals.has(option))).toStrictEqual([]);
});

// A warning whose feature is a template ending in "tool " names one tool the turn offered by its name or id.
const TOOL_HEAD_END = "tool ";

test("every tool feature prefix the warning fold reads is one an installed SDK spells, and every SDK spelling that names a tool is read", () => {
  const spellings = AI_SDK_DISTS.map((name) => featureSpellings(distOf(name)));
  const literals = new Set(spellings.flatMap((spelling) => [...spelling.literals]));
  const heads = new Set(spellings.flatMap((spelling) => [...spelling.heads]));
  expect(nonEmpty(TOOL_FEATURE_PREFIXES).filter((prefix) => !(literals.has(prefix) || heads.has(prefix)))).toStrictEqual([]);
  const toolHeads = [...heads].filter((head) => head.endsWith(TOOL_HEAD_END));
  // The control: the dists were read and name tools this way.
  expect(toolHeads.length).toBeGreaterThan(0);
  expect(nonEmpty(toolHeads).filter((head) => !TOOL_FEATURE_PREFIXES.some((prefix) => head.startsWith(prefix)))).toStrictEqual([]);
});

test("the examples prefix is the installed AI SDK middleware's default", () => {
  const middleware = required(declarations(distOf(AI)), "addToolInputExamplesMiddleware");
  const [options] = ts.isFunctionDeclaration(middleware) ? middleware.parameters : [];
  const prefix =
    options !== undefined && ts.isObjectBindingPattern(options.name)
      ? options.name.elements.find((element) => ts.isIdentifier(element.name) && element.name.text === "prefix")?.initializer
      : undefined;
  expect(prefix !== undefined && ts.isStringLiteral(prefix) ? prefix.text : undefined).toBe(TOOL_EXAMPLES_PREFIX);
});

test("every loader frame the escape guard reads is a function the installed transformers dist declares", () => {
  const declared = declarations(distOf(TRANSFORMERS));
  expect(
    nonEmpty(TRANSFORMERS_LOADER_FRAMES).filter((frame) => !ts.isFunctionDeclaration(declared.get(frame) ?? ts.factory.createEmptyStatement())),
  ).toStrictEqual([]);
});

/** The bundled agent runtime's executable, read whole. */
function bundledRuntime(): Buffer {
  const linked = packageDir(AGENT_SDK);
  // The platform packages sit beside the real package directory, not beside the link the importer sees.
  const sdk = linked === undefined ? undefined : realpathSync(linked);
  if (sdk === undefined) {
    throw new Error(`${AGENT_SDK} does not resolve from ${INFERENCE}`);
  }
  // The runtime binary sits in a platform package beside the SDK; glibc and musl builds carry the same tools.
  const binary = [`${platform}-${arch}`, `${platform}-${arch}-musl`]
    .flatMap((target) => [join(dirname(sdk), `claude-agent-sdk-${target}`, "claude"), join(dirname(sdk), `claude-agent-sdk-${target}`, "claude.exe")])
    .find((path) => existsSync(path));
  if (binary === undefined) {
    throw new Error(`no bundled runtime for ${platform}-${arch} beside ${sdk}`);
  }
  return readFileSync(binary);
}

test("every denied cowork tool is a tool the bundled agent runtime ships", () => {
  const runtime = bundledRuntime();
  expect(nonEmpty(COWORK_DENYLIST).filter((tool) => !runtime.includes(JSON.stringify(tool)))).toStrictEqual([]);
});

// The pin list is the second control beside the child env's allowlists (a name the runtime adds later still never
// arrives), so what it must hold true is that each name it pins is one the runtime reads: a misspelled or dropped name
// pins nothing.
test("every credential, identity and routing variable the child env pins is a name the bundled agent runtime reads", () => {
  const runtime = bundledRuntime();
  expect(CLAUDE_CHILD_PINNED_ENV_KEYS.length).toBeGreaterThan(0);
  expect(nonEmpty(CLAUDE_CHILD_PINNED_ENV_KEYS).filter((name) => !runtime.includes(name))).toStrictEqual([]);
  // The control: a name the runtime cannot read is reported.
  expect(["ANTHROPIC_API_KEY_NOT_A_VARIABLE"].filter((name) => !runtime.includes(name))).toStrictEqual(["ANTHROPIC_API_KEY_NOT_A_VARIABLE"]);
});

test("every SDK version inference source states is the installed one, and a planted stale cite is caught", () => {
  const paths = execFileSync("git", ["ls-files", "-z", `${INFERENCE}/src`], { cwd: REPO_ROOT, encoding: "utf8" })
    .split("\0")
    .filter((path) => SOURCE_FILE.test(path));
  const sources = paths.map((path) => ({ path, text: readFileSync(join(REPO_ROOT, path), "utf8") }));
  // A scan that read nothing, or found no cite, would pass every version.
  expect(sources.filter(({ text }) => text.match(VERSION_CITE) !== null).length).toBeGreaterThan(0);
  expect(staleVersionCites(sources)).toStrictEqual([]);
  expect(staleVersionCites([{ path: "planted.ts", text: `// ${OPENAI}@0.0.1 and ${AGENT_SDK}@0.0.1` }])).toStrictEqual([
    `planted.ts: ${OPENAI}@0.0.1 (installed ${installedVersion(OPENAI) ?? "none"})`,
    `planted.ts: ${AGENT_SDK}@0.0.1 (installed ${installedVersion(AGENT_SDK) ?? "none"})`,
  ]);
});

const COMPATIBLE = "@ai-sdk/openai-compatible";
const OLLAMA_NATIVE = `${INFERENCE}/src/backends/openai-compat/ollama-native.ts`;
const OLLAMA_KEY_TUPLE = "COMPATIBLE_SDK_BODY_KEYS";

/** The named property keys of every object literal under a node that spreads `args`, is the value of an `args` property,
 *  or is a fragment spread into one of those. */
function requestBodyKeys(node: ts.Node): string[] {
  const keys: string[] = [];
  const visit = (each: ts.Node): void => {
    if (ts.isObjectLiteralExpression(each) && isRequestBody(each)) {
      for (const member of each.properties) {
        if ((ts.isPropertyAssignment(member) || ts.isShorthandPropertyAssignment(member)) && ts.isIdentifier(member.name)) {
          keys.push(member.name.text);
        }
      }
    }
    ts.forEachChild(each, visit);
  };
  visit(node);
  return keys;
}

// A request body, or a conditional fragment spread into one (`...(cond ? { key } : {})`).
function isRequestBody(literal: ts.ObjectLiteralExpression): boolean {
  let host: ts.Node = literal.parent;
  while (ts.isParenthesizedExpression(host) || ts.isConditionalExpression(host) || ts.isBinaryExpression(host)) {
    host = host.parent;
  }
  if (ts.isSpreadAssignment(host) && ts.isObjectLiteralExpression(host.parent)) {
    return isRequestBody(host.parent);
  }
  const parent = literal.parent;
  const isArgsValue = ts.isPropertyAssignment(parent) && ts.isIdentifier(parent.name) && parent.name.text === "args";
  const spreadsArgs = literal.properties.some(
    (member) => ts.isSpreadAssignment(member) && ts.isIdentifier(member.expression) && member.expression.text === "args",
  );
  return isArgsValue || spreadsArgs;
}

/** The body keys the compatible SDK's chat model writes in `getArgs` and `doStream`. */
function compatibleChatBodyKeys(): ReadonlySet<string> {
  const model = required(declarations(distOf(COMPATIBLE)), "OpenAICompatibleChatLanguageModel");
  const methods: ts.Node[] = [];
  const visit = (each: ts.Node): void => {
    if (ts.isMethodDeclaration(each) && ts.isIdentifier(each.name) && (each.name.text === "getArgs" || each.name.text === "doStream")) {
      methods.push(each);
    }
    ts.forEachChild(each, visit);
  };
  visit(model);
  return new Set(methods.flatMap(requestBodyKeys));
}

/** The string members of a top-level `as const` tuple a source file declares. */
function sourceTuple(path: string, name: string): ReadonlySet<string> {
  const file = ts.createSourceFile(path, readFileSync(join(REPO_ROOT, path), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const initializer = required(declarations(file), name);
  const tuple = ts.isAsExpression(initializer) ? initializer.expression : initializer;
  return new Set(ts.isArrayLiteralExpression(tuple) ? tuple.elements.flatMap((element) => (ts.isStringLiteral(element) ? [element.text] : [])) : []);
}

test("every chat body key the installed compatible SDK writes has a fate on Ollama's native route", () => {
  const written = compatibleChatBodyKeys();
  // A reader that found no body, or a tuple it could not read, would pass every bump.
  expect(written).toContain("messages");
  expect(written).toContain("stream_options");
  const known = sourceTuple(OLLAMA_NATIVE, OLLAMA_KEY_TUPLE);
  expect(nonEmpty([...written]).filter((key) => !known.has(key))).toStrictEqual([]);
  expect(nonEmpty([...known]).filter((key) => !written.has(key))).toStrictEqual([]);
});

const GOOGLE = "@ai-sdk/google";
const GOOGLE_REFUSAL = `${INFERENCE}/src/backends/google/refusal.ts`;
const GOOGLE_FRAMES = `${INFERENCE}/src/backends/google/frames.ts`;

function firstSwitch(node: ts.Node): ts.SwitchStatement | undefined {
  return ts.isSwitchStatement(node) ? node : ts.forEachChild(node, firstSwitch);
}

/** Every `case` label of the first `switch` under a node, with the string the case returns (the reached `return` after any
 *  fall-through). */
function switchResults(node: ts.Node): ReadonlyMap<string, string> {
  const found = new Map<string, string>();
  let pending: string[] = [];
  for (const clause of firstSwitch(node)?.caseBlock.clauses ?? []) {
    if (ts.isCaseClause(clause) && ts.isStringLiteral(clause.expression)) {
      pending.push(clause.expression.text);
    }
    const result = clause.statements.find(ts.isReturnStatement)?.expression;
    if (result !== undefined) {
      for (const label of pending) {
        found.set(label, ts.isStringLiteral(result) ? result.text : result.getText());
      }
      pending = [];
    }
  }
  return found;
}

/** The `block` flag of each entry in a top-level object literal a source file declares, `as const satisfies` wrappers peeled. */
function sourceBlockFlags(path: string, name: string): ReadonlyMap<string, boolean> {
  const file = ts.createSourceFile(path, readFileSync(join(REPO_ROOT, path), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  let value: ts.Node = required(declarations(file), name);
  while (ts.isAsExpression(value) || ts.isSatisfiesExpression(value)) {
    value = value.expression;
  }
  if (!ts.isObjectLiteralExpression(value)) {
    throw new Error(`${name} is not an object literal`);
  }
  return new Map(
    value.properties.flatMap((member) => {
      const key = ts.isPropertyAssignment(member) ? member.name : undefined;
      const text = key !== undefined && ts.isComputedPropertyName(key) && ts.isStringLiteral(key.expression) ? key.expression.text : undefined;
      const entry = ts.isPropertyAssignment(member) && ts.isObjectLiteralExpression(member.initializer) ? member.initializer : undefined;
      const block = entry === undefined ? undefined : property(entry, "block");
      return text !== undefined && block !== undefined ? [[text, block.kind === ts.SyntaxKind.TrueKeyword] as const] : [];
    }),
  );
}

test("every finish reason the installed Google SDK maps is one the refusal fold names, and each it files as a content filter is a block there", () => {
  const mapped = switchResults(required(declarations(distOf(GOOGLE)), "mapGoogleFinishReason"));
  // A reader that found no switch would pass every bump.
  expect(mapped.size).toBeGreaterThan(0);
  const named = sourceTuple(GOOGLE_REFUSAL, "GOOGLE_FINISH_REASONS");
  const blocks = sourceBlockFlags(GOOGLE_REFUSAL, "GOOGLE_FINISH_VERDICTS");
  expect(nonEmpty([...mapped.keys()]).filter((reason) => !named.has(reason))).toStrictEqual([]);
  expect(nonEmpty([...named]).filter((reason) => !blocks.has(reason))).toStrictEqual([]);
  const filtered = [...mapped].flatMap(([reason, unified]) => (unified === "content-filter" ? [reason] : []));
  expect(filtered.length).toBeGreaterThan(0);
  expect(nonEmpty(filtered).filter((reason) => blocks.get(reason) !== true)).toStrictEqual([]);
});

function firstUnionCall(node: ts.Node): ts.CallExpression | undefined {
  return isMemberCall(node, "union") ? node : ts.forEachChild(node, firstUnionCall);
}

function objectFieldNames(shape: ts.Expression | undefined): string[] {
  const fields = shape !== undefined && ts.isObjectLiteralExpression(shape) ? shape.properties : [];
  return fields.flatMap((field) => (ts.isPropertyAssignment(field) && ts.isIdentifier(field.name) ? [field.name.text] : []));
}

/** The property names of each object the first `z.union([...])` call under a node lists. */
function unionMemberKeys(node: ts.Node): ReadonlySet<string> {
  const [members] = firstUnionCall(node)?.arguments ?? [];
  const objects = members !== undefined && ts.isArrayLiteralExpression(members) ? members.elements : [];
  return new Set(objects.flatMap((member) => (isMemberCall(member, "object") ? objectFieldNames(member.arguments[0]) : [])));
}

// The keys of a part that qualify another key rather than name a content kind.
const GOOGLE_PART_MODIFIERS = new Set(["thought", "thoughtSignature"]);

test("every content part kind the installed Google SDK models is a kind the part witness names, and the witness names no other", () => {
  const modelled = [...unionMemberKeys(required(declarations(distOf(GOOGLE)), "getContentSchema"))].filter((key) => !GOOGLE_PART_MODIFIERS.has(key));
  expect(modelled.length).toBeGreaterThan(0);
  expect([...sourceTuple(GOOGLE_FRAMES, "GOOGLE_PART_KINDS")].toSorted()).toStrictEqual(modelled.toSorted());
});
