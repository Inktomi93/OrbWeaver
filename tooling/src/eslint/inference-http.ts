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
// early exit, and a stream built from a generator that iterates so (`readableFrom` in
// `packages/inference/src/backends/http/stream-read.ts`) cancels it on a consumer's cancel and on a throwing pull. The
// methods are recognised by the lib declarations the checker resolves the call to, never by the receiver's name.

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
  "Read a fetch reply through the capped reader in packages/inference/src/backends/http/capped-body.ts (readSuccessBody, readCapped), or drain its body through readBounded in packages/kit/src/bounded-read/index.ts: a read with no bound lets a hostile or broken server grow the process without limit.";
const RAW_READER_MESSAGE =
  "Read a stream with for await, or build one with readableFrom in packages/inference/src/backends/http/stream-read.ts: a raw reader released on a failing exit leaves the body uncancelled, so its request stays open where Stop cannot reach it.";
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

/** A file where raw readers are the design, and why. */
interface ReaderHome {
  readonly path: string;
  readonly reason: string;
}

const READ_RULE_OPTIONS_SCHEMA = {
  type: "object",
  properties: {
    replyBodies: { type: "boolean" },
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
  readonly readerHomes: readonly ReaderHome[];
}

const isReaderHome = (value: unknown): value is ReaderHome =>
  typeof value === "object" && value !== null && typeof Reflect.get(value, "path") === "string" && typeof Reflect.get(value, "reason") === "string";

function readRuleOptions(options: readonly unknown[]): ReadRuleOptions {
  const [option] = options;
  const field = (key: string): unknown => (typeof option === "object" && option !== null ? Reflect.get(option, key) : undefined);
  const replyBodies = field("replyBodies");
  const homes = field("readerHomes");
  return { replyBodies: replyBodies !== false, readerHomes: Array.isArray(homes) ? homes.filter(isReaderHome) : [] };
}

// The declaration nodes of the raw reader methods. An instantiated stream (`ReadableStream<Uint8Array>`) resolves its
// method to the same declaration the global's declared type holds, so a node comparison needs no type arguments.
function rawReaderDeclarations(checker: ts.TypeChecker): ReadonlySet<ts.Declaration> {
  const found = new Set<ts.Declaration>();
  for (const { type, method } of RAW_READER_METHODS) {
    const symbol = checker.resolveName(type, undefined, ts.SymbolFlags.Type, false);
    if (symbol === undefined) {
      throw new Error(`the raw stream reader check needs the global ${type} declaration in the program`);
    }
    for (const declaration of checker.getDeclaredTypeOfSymbol(symbol).getProperty(method)?.declarations ?? []) {
      found.add(declaration);
    }
  }
  return found;
}

/** Refuses a whole-body read (`.text()`, `.json()`, `.arrayBuffer()`, `.blob()`, `.bytes()`, `.formData()`) of a fetch
 *  `Response`, and a drain of its body stream (`getReader()`, `pipeTo()`, `for await`, `Array.fromAsync`), directly or
 *  through a `pipeThrough`, a `tee`, a constant that holds one or a binding destructured from one. With
 *  `replyBodies: false` only the raw reader check runs. Outside a declared `readerHomes` file, refuses every raw stream reader: a
 *  `getReader()` on a `ReadableStream` and a `releaseLock()` on its reader. */
export const unboundedReplyReadRule: OrbRule = {
  meta: { type: "problem", schema: [READ_RULE_OPTIONS_SCHEMA] },
  create(context: OrbRuleContext): RuleVisitor {
    const { checker, esTreeNodeToTSNodeMap: toTs } = requireTypeServices(context);
    const options = readRuleOptions(context.options);
    const filename = context.filename.replaceAll("\\", "/");
    const readerHome = options.readerHomes.some(({ path }) => filename.endsWith(path));
    const readerDeclarations = readerHome ? new Set<ts.Declaration>() : rawReaderDeclarations(checker);
    const isRawReaderCall = (member: TSESTree.MemberExpression): boolean =>
      checker.getSymbolAtLocation(toTs.get(member.property))?.declarations?.some((declaration) => readerDeclarations.has(declaration)) === true;
    const rawReaders: RuleVisitor = {
      "CallExpression > MemberExpression.callee"(member: TSESTree.MemberExpression): void {
        if (isRawReaderCall(member)) {
          context.report({ node: member, message: RAW_READER_MESSAGE });
        }
      },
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
