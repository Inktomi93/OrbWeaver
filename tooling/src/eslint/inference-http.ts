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
// A body drain is judged where the expression drained is the reply's body, directly or through a `pipeThrough`, a `tee`
// or a constant. A body handed to a function as a plain stream (the SSE and NDJSON line readers) is that reader's to
// bound, by its own line limit; the rule cannot follow a parameter.

import type { RuleVisitor } from "@eslint/core";
import type { TSESTree } from "@typescript-eslint/utils";
import { AST_NODE_TYPES } from "@typescript-eslint/utils";
import ts from "typescript";
import { requireTypeServices } from "./checker.ts";
import { constantInitializer, STATIC_CONST_DEPTH, staticMemberName, unwrapTsValue } from "./static-values.ts";
import type { OrbRule, OrbRuleContext } from "./syntax.ts";
import { alternation } from "./syntax.ts";

/** Every `Response` method that reads the whole body with no bound. */
const WHOLE_BODY_READS: ReadonlySet<string> = new Set(["text", "json", "arrayBuffer", "blob", "bytes", "formData"]);

const UNBOUNDED_READ_MESSAGE =
  "Read a fetch reply through the capped reader in packages/inference/src/backends/http/capped-body.ts (readSuccessBody, readCapped), or drain its body through readBounded in packages/kit/src/bounded-read/index.ts: a read with no bound lets a hostile or broken server grow the process without limit.";
const RAW_SEND_MESSAGE =
  "Send through the shared door in packages/inference/src/backends/http/ (fetchJson, or a vendor SDK given wrapFetch's fetch): a direct call of an injected fetch skips the host pin, the capped and scrubbed error read, the classification and the error wrapping.";

// Types other than these reach every target, so they would read as a Response or a fetch by accident.
// biome-ignore lint/suspicious/noBitwiseOperators: TypeScript TypeFlags is a compiler-owned bitfield.
const UNTYPED = ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Never;

interface DoorTypes {
  readonly checker: ts.TypeChecker;
  readonly response: ts.Type;
  readonly fetch: ts.Type;
}

function doorTypes(checker: ts.TypeChecker): DoorTypes {
  const response = checker.resolveName("Response", undefined, ts.SymbolFlags.Type, false);
  const fetch = checker.resolveName("fetch", undefined, ts.SymbolFlags.Value, false);
  if (response === undefined || fetch === undefined) {
    throw new Error("the inference HTTP guards need the global Response and fetch declarations in the program");
  }
  return { checker, response: checker.getDeclaredTypeOfSymbol(response), fetch: checker.getTypeOfSymbol(fetch) };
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

// A sender: a fetch, or a fetch narrowed to fewer inputs (`(url: string, init: RequestInit) => Promise<Response>`), which
// `fetch` is assignable to and which takes a URL first. A zero-argument thunk takes no URL, so it is no sender; the fetch
// it calls is judged in its own body.
function isSender(types: DoorTypes, type: ts.Type): boolean {
  const { checker } = types;
  if (!(typed(type) && checker.isTypeAssignableTo(types.fetch, type))) {
    return false;
  }
  return type.getCallSignatures().some((signature) => {
    const [url] = signature.getParameters();
    return url !== undefined && checker.isTypeAssignableTo(checker.getStringType(), checker.getTypeOfSymbol(url)) && answersResponse(types, signature);
  });
}

// The calls that run their callee's first argument or receiver as the function: `send.call(...)`, `send.apply(...)` and
// `Reflect.apply(send, ...)`.
const INDIRECT_CALLS: ReadonlySet<string> = new Set(["call", "apply"]);
const REFLECT = "Reflect";

/** The stream calls that hand a body on as another stream; draining what they answer drains the reply. */
const STREAM_HAND_ONS: ReadonlySet<string> = new Set(["pipeThrough", "tee"]);
/** The stream method that opens a drain of the body. */
const STREAM_DRAIN = "getReader";
const ARRAY_FROM_ASYNC = { object: "Array", method: "fromAsync" } as const;

/** Refuses a whole-body read (`.text()`, `.json()`, `.arrayBuffer()`, `.blob()`, `.bytes()`, `.formData()`) of a fetch
 *  `Response`, and a drain of its body stream (`getReader()`, `for await`, `Array.fromAsync`), directly or through a
 *  `pipeThrough`, a `tee` or a constant that holds one. */
export const unboundedReplyReadRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    const { checker, esTreeNodeToTSNodeMap: toTs } = requireTypeServices(context);
    const types = doorTypes(checker);
    const isBodyOfReply = (value: TSESTree.Node): boolean =>
      value.type === AST_NODE_TYPES.MemberExpression &&
      staticMemberName(value) === "body" &&
      isResponse(types, checker.getTypeAtLocation(toTs.get(value.object)));
    // The stream a value was handed on from: a constant's initializer, a `pipeThrough` or `tee` receiver, or the tee
    // pair a computed element reads.
    const handedOnFrom = (value: TSESTree.Node): TSESTree.Node | undefined => {
      if (value.type === AST_NODE_TYPES.Identifier) {
        return constantInitializer(context, value);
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
      if (isBodyOfReply(value)) {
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
        } else if (name === STREAM_DRAIN && isReplyBody(member.object)) {
          report(member);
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

const SCRUB_CALLS = alternation(["scrubbedText", "sanitizeApiError", "redactSecretsFromText"]);
// A call that answers scrubbed text: a shared scrub, or a lease's safe message.
const SCRUBBED_TEXT = `:matches([callee.name=${SCRUB_CALLS}], [callee.property.name='safeErrorMessage'])`;
const BUILT_IN_ERRORS = alternation(["Error", "TypeError", "RangeError", "ReferenceError", "SyntaxError", "EvalError", "URIError"]);
const SCRUB_MESSAGE =
  "Scrub provider text with scrubbedText and keep a cause with scrubbedCause or scrubbedError (packages/inference/src/backends/http/sanitize.ts): a hand-built scrub can run in the leaking order, and a cause rebuilt from text drops the error class and the system code the probe health reader needs.";

/** The hand-built scrubs `orb/no-hand-built-scrub` refuses outside `sanitize.ts`, the shapes the shared helpers replace. */
export const HAND_BUILT_SCRUB_RESTRICTIONS = [
  {
    id: "no-hand-built-scrub",
    selectors: [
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
    ],
  },
];
