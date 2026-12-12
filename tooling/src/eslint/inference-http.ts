// The inference HTTP door's three guards (`packages/inference/src/backends/http/`): a reply body is read capped, a
// request is sent through the door, and provider error text and causes are scrubbed through the shared helpers.
//
// The first two read the checker's types, never a name. A selector cannot tell a fetch `Response` from a vendor SDK
// object or a `Blob` that also has `.json()` or `.text()`, and an injected fetch travels under any name (`deps.fetch`,
// `inner`, `post`). The global `fetch` is already refused across inference by `orb/no-raw-egress`, so the send rule
// judges only an injected one.
//
// A function that is itself a fetch (a decorator under the door or under a vendor SDK, such as `wrapFetch`) may call
// the fetch it wraps: it sends nothing of its own, and whoever calls it is judged in turn. A fetch handed to a vendor SDK
// is not a call, so it passes. That SDK is the door on its path, and the fetch it receives is `wrapFetch`'s, which pins
// the host, caps the error body and captures the wire. A library transport typed looser than `typeof fetch`, such as
// transformers.js's `env.fetch`, is not seen as a fetch; its body reads are still judged.
//
// A body drain (`getReader`, `pipeTo`, `for await`, `Array.fromAsync`) is judged where the expression drained is the
// reply's body, directly or through a `pipeThrough`, a `tee`, a constant, or a destructured binding (`const { body } =
// res`, `const [ours, theirs] = res.body.tee()`). A body handed to a function as a plain stream (the SSE and NDJSON line
// readers) is that reader's to bound, by its own line limit; the rule cannot follow a parameter.
//
// A raw stream reader is refused everywhere outside its declared homes: a `getReader()` on a platform `ReadableStream`,
// or a `releaseLock()` on one of its readers, whatever the stream is. A reader released on a failing exit leaves the body
// uncancelled, so the request it reads stays open where Stop cannot reach it. `for await` cancels the source on every
// early exit, and kit's shared reader (`packages/kit/src/stream-read/index.ts`) cancels it on every exit it leaves unread.
// The methods are recognised by the declarations the checker resolves the call to, never by the receiver's name: the lib
// declarations, or, in a program with no stream lib (kit), the declarations of the shapes `readerShapes` names in their
// one home. There a shape declared anywhere else would escape the call check, so the rule also refuses an interface or
// type literal outside the reader homes that declares a `getReader` member, or a `releaseLock` beside a `read`.

import type { RuleVisitor } from "@eslint/core";
import type { TSESTree } from "@typescript-eslint/utils";
import { AST_NODE_TYPES } from "@typescript-eslint/utils";
import ts from "typescript";
import { requireTypeServices } from "./checker.ts";
import { STATIC_CONST_DEPTH, stableBinding, staticKeyName, staticMemberName, unwrapTsValue } from "./static-values.ts";
import type { OrbRule, OrbRuleContext } from "./syntax.ts";
import { alternation, restrictionRule } from "./syntax.ts";

/** Every `Response` method that reads the whole body with no bound. */
const WHOLE_BODY_READS: ReadonlySet<string> = new Set(["text", "json", "arrayBuffer", "blob", "bytes", "formData"]);

const UNBOUNDED_READ_MESSAGE =
  "Read a fetch reply through the capped reader in packages/inference/src/backends/http/capped-body.ts (readSuccessBody, readCapped), or drain its body through readBounded in packages/kit/src/stream-read/index.ts: a read with no bound lets a hostile or broken server grow the process without limit.";
const RAW_READER_MESSAGE =
  "Read a stream with for await, or through itemsOf, readingSource or readBounded in packages/kit/src/stream-read/index.ts: a raw reader released on a failing exit leaves the body uncancelled, so its request stays open where Stop cannot reach it.";
const READER_SHAPE_MESSAGE =
  "Take the stream shapes from packages/kit/src/stream-read/index.ts and read through it: a reader shape declared here escapes the raw reader check, so its reads and releases go unjudged.";
const RAW_SEND_MESSAGE =
  "Send through the shared door in packages/inference/src/backends/http/ (fetchJson, or a vendor SDK given wrapFetch's fetch): a direct call of an injected fetch skips the host pin, the capped and scrubbed error read, the classification and the error wrapping.";

// Types other than these reach every target, so they would read as a Response or a fetch by accident.
// biome-ignore lint/suspicious/noBitwiseOperators: TypeScript TypeFlags is a compiler-owned bitfield.
const UNTYPED = ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Never;

interface DoorTypes {
  readonly checker: ts.TypeChecker;
  readonly response: ts.Type;
  readonly fetch: ts.Type;
  /** The request inputs `fetch` takes first: a string, a `URL` or a `Request`. */
  readonly inputs: readonly ts.Type[];
}

function doorTypes(checker: ts.TypeChecker): DoorTypes {
  const global = (name: string, meaning: ts.SymbolFlags): ts.Symbol => {
    const symbol = checker.resolveName(name, undefined, meaning, false);
    if (symbol === undefined) {
      throw new Error(`the inference HTTP guards need the global ${name} declaration in the program`);
    }
    return symbol;
  };
  const declared = (name: string): ts.Type => checker.getDeclaredTypeOfSymbol(global(name, ts.SymbolFlags.Type));
  return {
    checker,
    response: declared("Response"),
    fetch: checker.getTypeOfSymbol(global("fetch", ts.SymbolFlags.Value)),
    inputs: [checker.getStringType(), declared("URL"), declared("Request")],
  };
}

// biome-ignore lint/suspicious/noBitwiseOperators: TypeScript TypeFlags is a compiler-owned bitfield.
const typed = (type: ts.Type): boolean => (type.flags & UNTYPED) === 0;

function isResponse(types: DoorTypes, type: ts.Type): boolean {
  const parts = types.checker.getNonNullableType(type);
  return (parts.isUnion() ? parts.types : [parts]).some((part) => typed(part) && types.checker.isTypeAssignableTo(part, types.response));
}

const answersResponse = (types: DoorTypes, signature: ts.Signature): boolean => {
  const answer = types.checker.getReturnTypeOfSignature(signature);
  return isResponse(types, types.checker.getAwaitedType(answer) ?? answer);
};

// A fetch: assignable to and from `fetch`, answering a Response. One direction alone is too loose: a zero-argument thunk
// that answers a Response is callable where `fetch` is, so it would pass as a decorator while it sends a request of its own.
function isFetch(types: DoorTypes, type: ts.Type): boolean {
  if (!(typed(type) && types.checker.isTypeAssignableTo(type, types.fetch) && types.checker.isTypeAssignableTo(types.fetch, type))) {
    return false;
  }
  return type.getCallSignatures().some((signature) => answersResponse(types, signature));
}

// A sender: a fetch, or a fetch narrowed to fewer inputs (`(url: string, init: RequestInit) => Promise<Response>`, or a
// `URL` or a `Request` first), which `fetch` is assignable to and which takes one of fetch's request inputs first. A
// zero-argument thunk takes no input, so it is no sender; the fetch it calls is judged in its own body.
function isSender(types: DoorTypes, type: ts.Type): boolean {
  const { checker } = types;
  if (!(typed(type) && checker.isTypeAssignableTo(types.fetch, type))) {
    return false;
  }
  return type.getCallSignatures().some((signature) => {
    const [input] = signature.getParameters();
    const accepted = input === undefined ? undefined : checker.getTypeOfSymbol(input);
    return accepted !== undefined && types.inputs.some((each) => checker.isTypeAssignableTo(each, accepted)) && answersResponse(types, signature);
  });
}

// The calls that run their callee's first argument or receiver as the function: `send.call(...)`, `send.apply(...)` and
// `Reflect.apply(send, ...)`.
const INDIRECT_CALLS: ReadonlySet<string> = new Set(["call", "apply"]);
const REFLECT = "Reflect";

/** The stream calls that hand a body on as another stream; draining what they answer drains the reply. */
const STREAM_HAND_ONS: ReadonlySet<string> = new Set(["pipeThrough", "tee"]);
/** The stream methods that drain the body: a reader, or a pipe into a sink. */
const STREAM_DRAINS: ReadonlySet<string> = new Set(["getReader", "pipeTo"]);
const BODY = "body";
const ARRAY_FROM_ASYNC = { object: "Array", method: "fromAsync" } as const;

/** The lib methods a raw stream reader is made of, by the global type that declares each. */
const RAW_READER_METHODS = [
  { type: "ReadableStream", method: "getReader" },
  { type: "ReadableStreamDefaultReader", method: "releaseLock" },
  { type: "ReadableStreamBYOBReader", method: "releaseLock" },
] as const;

/** The members a declared reader shape is made of: a source has `getReader`, a reader `read` and `releaseLock`. */
const READER_SHAPE_MEMBERS = { source: "getReader", read: "read", release: "releaseLock" } as const;

/** A file where raw readers are the design, and why. */
interface ReaderHome {
  readonly path: string;
  readonly reason: string;
}

/** A method a raw reader is made of, by the type that declares it. */
interface ReaderMethod {
  readonly type: string;
  readonly method: string;
}

/** The one home of a program's stream shapes when it has no stream lib, and the exported types whose methods read raw. */
interface ReaderShapes {
  readonly path: string;
  readonly methods: readonly ReaderMethod[];
}

const READ_RULE_OPTIONS_SCHEMA = {
  type: "object",
  properties: {
    replyBodies: { type: "boolean" },
    readerShapes: {
      type: "object",
      properties: {
        path: { type: "string", minLength: 1 },
        methods: {
          type: "array",
          minItems: 1,
          items: {
            type: "object",
            properties: { type: { type: "string", minLength: 1 }, method: { type: "string", minLength: 1 } },
            required: ["type", "method"],
            additionalProperties: false,
          },
        },
      },
      required: ["path", "methods"],
      additionalProperties: false,
    },
    readerHomes: {
      type: "array",
      items: {
        type: "object",
        properties: { path: { type: "string", minLength: 1 }, reason: { type: "string", minLength: 1 } },
        required: ["path", "reason"],
        additionalProperties: false,
      },
    },
  },
  additionalProperties: false,
} as const;

interface ReadRuleOptions {
  readonly replyBodies: boolean;
  readonly readerShapes: ReaderShapes | undefined;
  readonly readerHomes: readonly ReaderHome[];
}

const fieldOf = (value: unknown, key: string): unknown => (typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined);

const isReaderHome = (value: unknown): value is ReaderHome => typeof fieldOf(value, "path") === "string" && typeof fieldOf(value, "reason") === "string";

const isReaderMethod = (value: unknown): value is ReaderMethod => typeof fieldOf(value, "type") === "string" && typeof fieldOf(value, "method") === "string";

// The schema has validated the options, so each read below only narrows what it already holds.
function readRuleOptions(options: readonly unknown[]): ReadRuleOptions {
  const [option] = options;
  const homes = fieldOf(option, "readerHomes");
  const shapes = fieldOf(option, "readerShapes");
  const shapePath = fieldOf(shapes, "path");
  const shapeMethods = fieldOf(shapes, "methods");
  return {
    replyBodies: fieldOf(option, "replyBodies") !== false,
    readerShapes: typeof shapePath === "string" && Array.isArray(shapeMethods) ? { path: shapePath, methods: shapeMethods.filter(isReaderMethod) } : undefined,
    readerHomes: Array.isArray(homes) ? homes.filter(isReaderHome) : [],
  };
}

// The type each raw reader method is declared on: a lib global, or an export of the shape home.
function readerMethodTypes(
  program: ts.Program,
  cwd: string,
  shapes: ReaderShapes | undefined,
): readonly { readonly symbol: ts.Symbol; readonly method: string }[] {
  const checker = program.getTypeChecker();
  if (shapes === undefined) {
    return RAW_READER_METHODS.map(({ type, method }) => {
      const symbol = checker.resolveName(type, undefined, ts.SymbolFlags.Type, false);
      if (symbol === undefined) {
        throw new Error(`the raw stream reader check needs the global ${type} declaration in the program`);
      }
      return { symbol, method };
    });
  }
  const home = program.getSourceFile(`${cwd}/${shapes.path}`.replaceAll("\\", "/"));
  const module = home === undefined ? undefined : checker.getSymbolAtLocation(home);
  if (module === undefined) {
    throw new Error(`the raw stream reader check needs the stream shape home ${shapes.path} in the program`);
  }
  const exported = checker.getExportsOfModule(module);
  return shapes.methods.map(({ type, method }) => {
    const symbol = exported.find((candidate) => candidate.name === type);
    if (symbol === undefined) {
      throw new Error(`the stream shape home ${shapes.path} exports no ${type}`);
    }
    return { symbol, method };
  });
}

// The declaration nodes of the raw reader methods. An instantiated stream (`ReadableStream<Uint8Array>`) resolves its
// method to the same declaration the declared type holds, so a node comparison needs no type arguments.
function rawReaderDeclarations(program: ts.Program, cwd: string, shapes: ReaderShapes | undefined): ReadonlySet<ts.Declaration> {
  const checker = program.getTypeChecker();
  const found = new Set<ts.Declaration>();
  for (const { symbol, method } of readerMethodTypes(program, cwd, shapes)) {
    for (const declaration of checker.getDeclaredTypeOfSymbol(symbol).getProperty(method)?.declarations ?? []) {
      found.add(declaration);
    }
  }
  return found;
}

// The reader members an interface or type literal declares itself: inherited members belong to their own declaration.
function declaredReaderMember(checker: ts.TypeChecker, node: ts.Node): string | undefined {
  const type = checker.getTypeAtLocation(node);
  const own = (name: string): boolean => type.getProperty(name)?.declarations?.some((declaration) => declaration.parent === node) === true;
  if (own(READER_SHAPE_MEMBERS.source)) {
    return READER_SHAPE_MEMBERS.source;
  }
  return own(READER_SHAPE_MEMBERS.release) && type.getProperty(READER_SHAPE_MEMBERS.read) !== undefined ? READER_SHAPE_MEMBERS.release : undefined;
}

/** Refuses a whole-body read (`.text()`, `.json()`, `.arrayBuffer()`, `.blob()`, `.bytes()`, `.formData()`) of a fetch
 *  `Response`, and a drain of its body stream (`getReader()`, `pipeTo()`, `for await`, `Array.fromAsync`), directly or
 *  through a `pipeThrough`, a `tee`, a constant that holds one or a binding destructured from one. With
 *  `replyBodies: false` only the raw reader check runs. Outside a declared `readerHomes` file, refuses every raw stream
 *  reader: a `getReader()` on a `ReadableStream` and a `releaseLock()` on its reader, or, with `readerShapes`, on the
 *  shapes that home exports, and then also a reader shape declared outside the homes. */
export const unboundedReplyReadRule: OrbRule = {
  meta: { type: "problem", schema: [READ_RULE_OPTIONS_SCHEMA] },
  create(context: OrbRuleContext): RuleVisitor {
    const { program, checker, esTreeNodeToTSNodeMap: toTs } = requireTypeServices(context);
    const options = readRuleOptions(context.options);
    const filename = context.filename.replaceAll("\\", "/");
    const readerHome = options.readerHomes.some(({ path }) => filename.endsWith(path));
    const readerDeclarations = readerHome ? new Set<ts.Declaration>() : rawReaderDeclarations(program, context.cwd, options.readerShapes);
    const isRawReaderCall = (member: TSESTree.MemberExpression): boolean =>
      checker.getSymbolAtLocation(toTs.get(member.property))?.declarations?.some((declaration) => readerDeclarations.has(declaration)) === true;
    const judgeShape = (node: TSESTree.TSInterfaceDeclaration | TSESTree.TSTypeLiteral): void => {
      if (declaredReaderMember(checker, toTs.get(node)) !== undefined) {
        context.report({ node, message: READER_SHAPE_MESSAGE });
      }
    };
    const rawReaders: RuleVisitor = {
      "CallExpression > MemberExpression.callee"(member: TSESTree.MemberExpression): void {
        if (isRawReaderCall(member)) {
          context.report({ node: member, message: RAW_READER_MESSAGE });
        }
      },
      ...(options.readerShapes === undefined || readerHome ? {} : { TSInterfaceDeclaration: judgeShape, TSTypeLiteral: judgeShape }),
    };
    if (!options.replyBodies) {
      return rawReaders;
    }
    const types = doorTypes(checker);
    const isReply = (value: TSESTree.Node): boolean => isResponse(types, checker.getTypeAtLocation(toTs.get(value)));
    const isBodyOfReply = (value: TSESTree.Node): boolean =>
      value.type === AST_NODE_TYPES.MemberExpression && staticMemberName(value) === BODY && isReply(value.object);
    // A name destructured as `body` from a reply (`const { body } = res`, `const { body = null } = res`).
    const isBodyBoundFromReply = (value: TSESTree.Node): boolean => {
      if (value.type !== AST_NODE_TYPES.Identifier) {
        return false;
      }
      const binding = stableBinding(context, value);
      return (
        binding?.id.type === AST_NODE_TYPES.ObjectPattern &&
        binding.id.properties.some((property) => {
          if (property.type !== AST_NODE_TYPES.Property) {
            return false;
          }
          const bound = property.value.type === AST_NODE_TYPES.AssignmentPattern ? property.value.left : property.value;
          return bound.type === AST_NODE_TYPES.Identifier && bound.name === value.name && staticKeyName(context, property) === BODY;
        }) &&
        isReply(binding.init)
      );
    };
    // A constant's initializer, or the tee pair an array pattern takes a side of.
    const heldOrTeeSide = (value: TSESTree.Identifier): TSESTree.Node | undefined => {
      const binding = stableBinding(context, value);
      return binding?.id.type === AST_NODE_TYPES.Identifier || binding?.id.type === AST_NODE_TYPES.ArrayPattern ? binding.init : undefined;
    };
    // The stream a value was handed on from: a constant's initializer, the tee pair an array pattern takes a side of, a
    // `pipeThrough` or `tee` receiver, or the tee pair a computed element reads.
    const handedOnFrom = (value: TSESTree.Node): TSESTree.Node | undefined => {
      if (value.type === AST_NODE_TYPES.Identifier) {
        return heldOrTeeSide(value);
      }
      if (value.type === AST_NODE_TYPES.CallExpression && value.callee.type === AST_NODE_TYPES.MemberExpression) {
        const name = staticMemberName(value.callee);
        return typeof name === "string" && STREAM_HAND_ONS.has(name) ? value.callee.object : undefined;
      }
      return value.type === AST_NODE_TYPES.MemberExpression && value.computed ? value.object : undefined;
    };
    // Whether a stream expression is a fetch reply's body: `res.body`, or a stream handed on from one.
    const isReplyBody = (node: TSESTree.Node, depth = 0): boolean => {
      const value = unwrapTsValue(node.type === AST_NODE_TYPES.ChainExpression ? node.expression : node);
      if (isBodyOfReply(value) || isBodyBoundFromReply(value)) {
        return true;
      }
      const from = depth < STATIC_CONST_DEPTH ? handedOnFrom(value) : undefined;
      return from !== undefined && isReplyBody(from, depth + 1);
    };
    const report = (node: TSESTree.Node): void => {
      context.report({ node, message: UNBOUNDED_READ_MESSAGE });
    };
    return {
      "CallExpression > MemberExpression.callee"(member: TSESTree.MemberExpression): void {
        const name = staticMemberName(member);
        if (typeof name === "string" && WHOLE_BODY_READS.has(name) && isResponse(types, checker.getTypeAtLocation(toTs.get(member.object)))) {
          report(member);
        } else if (typeof name === "string" && STREAM_DRAINS.has(name) && isReplyBody(member.object)) {
          report(member);
        } else if (isRawReaderCall(member)) {
          context.report({ node: member, message: RAW_READER_MESSAGE });
        }
      },
      "ForOfStatement[await=true]"(loop: TSESTree.ForOfStatement): void {
        if (isReplyBody(loop.right)) {
          report(loop.right);
        }
      },
      "CallExpression[callee.type='MemberExpression']"(call: TSESTree.CallExpression): void {
        const { callee } = call;
        const [drained] = call.arguments;
        const fromAsync =
          callee.type === AST_NODE_TYPES.MemberExpression &&
          callee.object.type === AST_NODE_TYPES.Identifier &&
          callee.object.name === ARRAY_FROM_ASYNC.object &&
          staticMemberName(callee) === ARRAY_FROM_ASYNC.method;
        if (fromAsync && drained !== undefined && isReplyBody(drained)) {
          report(drained);
        }
      },
    };
  },
};

const FUNCTION_TYPES: ReadonlySet<string> = new Set([
  AST_NODE_TYPES.ArrowFunctionExpression,
  AST_NODE_TYPES.FunctionExpression,
  AST_NODE_TYPES.FunctionDeclaration,
]);

/** Refuses a call of an injected fetch, or of a fetch narrowed to fewer inputs, outside the HTTP door, directly or through
 *  `.call`, `.apply` or `Reflect.apply`, unless the calling function is itself a fetch. */
export const rawInjectedFetchRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    const { checker, esTreeNodeToTSNodeMap: toTs } = requireTypeServices(context);
    const types = doorTypes(checker);
    const functionType = (node: TSESTree.Node): ts.Type => {
      const fn = toTs.get(node);
      return ts.isFunctionDeclaration(fn) && fn.name !== undefined ? checker.getTypeAtLocation(fn.name) : checker.getTypeAtLocation(fn);
    };
    // The function a call runs: its callee, or the function an indirect call hands on.
    const ranFunction = (call: TSESTree.CallExpression): TSESTree.Node => {
      const { callee } = call;
      if (callee.type !== AST_NODE_TYPES.MemberExpression) {
        return callee;
      }
      const name = staticMemberName(callee);
      if (typeof name === "string" && INDIRECT_CALLS.has(name)) {
        const reflected = callee.object.type === AST_NODE_TYPES.Identifier && callee.object.name === REFLECT && name === "apply";
        return reflected ? (call.arguments[0] ?? callee) : callee.object;
      }
      return callee;
    };
    const judge = (call: TSESTree.CallExpression): void => {
      if (!isSender(types, checker.getTypeAtLocation(toTs.get(ranFunction(call))))) {
        return;
      }
      const decorated = context.sourceCode.getAncestors(call).some((ancestor) => FUNCTION_TYPES.has(ancestor.type) && isFetch(types, functionType(ancestor)));
      if (!decorated) {
        context.report({ node: call, message: RAW_SEND_MESSAGE });
      }
    };
    return { CallExpression: judge };
  },
};

const SCRUB_NAMES: readonly string[] = ["scrubbedText", "sanitizeApiError", "redactSecretsFromText"];
const SAFE_MESSAGE = "safeErrorMessage";
const SCRUB_CALLS = alternation(SCRUB_NAMES);
// A call that answers scrubbed text: a shared scrub, or a lease's safe message.
const SCRUBBED_TEXT = `:matches([callee.name=${SCRUB_CALLS}], [callee.property.name='${SAFE_MESSAGE}'])`;
const BUILT_IN_ERRORS = alternation(["Error", "TypeError", "RangeError", "ReferenceError", "SyntaxError", "EvalError", "URIError"]);
const SCRUB_MESSAGE =
  "Scrub provider text with scrubbedText and keep a cause with scrubbedCause or scrubbedError (packages/inference/src/backends/http/sanitize.ts): a hand-built scrub can run in the leaking order, and a cause rebuilt from text drops the error class and the system code the probe health reader needs.";

// The hand-built scrubs the selectors see in place, the shapes the shared helpers replace.
const HAND_BUILT_SCRUB_SELECTORS = [
  // The pair `scrubbedText` composes, written out by hand.
  { selector: "CallExpression[callee.name='sanitizeApiError'] > CallExpression.arguments[callee.name='redactSecretsFromText']", message: SCRUB_MESSAGE },
  // A cause built fresh from text, which keeps no class and no system code of the thrown value. A cause of fixed text
  // (a literal, or a template with no substitution) stands where nothing was thrown, so it loses nothing.
  {
    selector: `Property[key.name='cause'] > NewExpression.value[callee.name=${BUILT_IN_ERRORS}]:not([arguments.0.type='Literal'], [arguments.0.type='TemplateLiteral'][arguments.0.expressions.length=0])`,
    message: SCRUB_MESSAGE,
  },
  // A cause that is scrubbed text, not an error.
  { selector: `Property[key.name='cause'] > CallExpression.value[callee.name=${SCRUB_CALLS}]`, message: SCRUB_MESSAGE },
  // An error rebuilt from scrubbed text, wherever it then goes (a cause, a recorded failure, a log field): the text as
  // the message, or composed into it (a template, a concatenation).
  {
    selector: `NewExpression[callee.name=${BUILT_IN_ERRORS}] > CallExpression.arguments:first-child${SCRUBBED_TEXT}`,
    message: SCRUB_MESSAGE,
  },
  {
    selector: `NewExpression[callee.name=${BUILT_IN_ERRORS}] > *.arguments:first-child CallExpression${SCRUBBED_TEXT}`,
    message: SCRUB_MESSAGE,
  },
];

// The names that may hold scrubbed text held in a constant: a cause, an error's message, or a name composed into one.
// A member's property name and an object key name no binding, so the scope never resolves them.
const HELD_TEXT_SELECTORS = [
  "Property[key.name='cause'] > Identifier.value",
  `NewExpression[callee.name=${BUILT_IN_ERRORS}] > Identifier.arguments:first-child`,
  `NewExpression[callee.name=${BUILT_IN_ERRORS}] > *.arguments:first-child Identifier:not(MemberExpression[computed=false] > Identifier.property, Property > Identifier.key)`,
];

/** Refuses outside `sanitize.ts` the hand-built scrubs the shared helpers replace: the scrub pair written out, a cause
 *  rebuilt from text or that is scrubbed text, and an error rebuilt from scrubbed text, in place or held in a constant. */
export const handBuiltScrubRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    const inPlace = restrictionRule({ selectors: HAND_BUILT_SCRUB_SELECTORS }).create(context);
    // Whether a value carries scrubbed text: a call that answers it, or text composed from one (a template, a
    // concatenation) or picked by a condition, directly or through the constants that hold it.
    const carriesScrubbedText = (node: TSESTree.Node, depth: number): boolean => {
      const value = unwrapTsValue(node.type === AST_NODE_TYPES.AwaitExpression ? node.argument : node);
      switch (value.type) {
        case AST_NODE_TYPES.Identifier:
          return holdsScrubbedText(value, depth + 1);
        case AST_NODE_TYPES.CallExpression:
          return value.callee.type === AST_NODE_TYPES.Identifier
            ? SCRUB_NAMES.includes(value.callee.name)
            : value.callee.type === AST_NODE_TYPES.MemberExpression && staticMemberName(value.callee) === SAFE_MESSAGE;
        case AST_NODE_TYPES.TemplateLiteral:
          return value.expressions.some((part) => carriesScrubbedText(part, depth));
        case AST_NODE_TYPES.BinaryExpression:
        case AST_NODE_TYPES.LogicalExpression:
          return carriesScrubbedText(value.left, depth) || carriesScrubbedText(value.right, depth);
        case AST_NODE_TYPES.ConditionalExpression:
          return carriesScrubbedText(value.consequent, depth) || carriesScrubbedText(value.alternate, depth);
        default:
          return false;
      }
    };
    // A constant that holds scrubbed text.
    const holdsScrubbedText = (identifier: TSESTree.Identifier, depth = 0): boolean => {
      const held = stableBinding(context, identifier);
      return held?.id.type === AST_NODE_TYPES.Identifier && depth < STATIC_CONST_DEPTH && carriesScrubbedText(held.init, depth);
    };
    const judgeHeld = (identifier: TSESTree.Identifier): void => {
      if (holdsScrubbedText(identifier)) {
        context.report({ node: identifier, message: SCRUB_MESSAGE });
      }
    };
    return { ...inPlace, ...Object.fromEntries(HELD_TEXT_SELECTORS.map((selector) => [selector, judgeHeld])) };
  },
};
