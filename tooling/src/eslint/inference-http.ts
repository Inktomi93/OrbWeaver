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

import type { RuleVisitor } from "@eslint/core";
import type { TSESTree } from "@typescript-eslint/utils";
import { AST_NODE_TYPES } from "@typescript-eslint/utils";
import ts from "typescript";
import { requireTypeServices } from "./checker.ts";
import { staticMemberName } from "./static-values.ts";
import type { OrbRule, OrbRuleContext } from "./syntax.ts";
import { alternation } from "./syntax.ts";

/** Every `Response` method that reads the whole body with no bound. */
const WHOLE_BODY_READS: ReadonlySet<string> = new Set(["text", "json", "arrayBuffer", "blob", "bytes", "formData"]);

const UNBOUNDED_READ_MESSAGE =
  "Read a fetch reply through the capped reader in packages/inference/src/backends/http/capped-body.ts (readSuccessBody, readCapped): a whole-body read has no bound, so a hostile or broken server can grow the process without limit.";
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

// A fetch: assignable to and from `fetch`, answering a Response. One direction alone is too loose: a zero-argument thunk
// that answers a Response is callable where `fetch` is, so it would pass as a decorator while it sends a request of its own.
function isFetch(types: DoorTypes, type: ts.Type): boolean {
  if (!(typed(type) && types.checker.isTypeAssignableTo(type, types.fetch) && types.checker.isTypeAssignableTo(types.fetch, type))) {
    return false;
  }
  return type.getCallSignatures().some((signature) => {
    const answer = types.checker.getReturnTypeOfSignature(signature);
    return isResponse(types, types.checker.getAwaitedType(answer) ?? answer);
  });
}

/** Refuses a whole-body read (`.text()`, `.json()`, `.arrayBuffer()`, `.blob()`, `.bytes()`, `.formData()`) of a fetch
 *  `Response`. */
export const unboundedReplyReadRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    const { checker, esTreeNodeToTSNodeMap: toTs } = requireTypeServices(context);
    const types = doorTypes(checker);
    return {
      "CallExpression > MemberExpression.callee"(member: TSESTree.MemberExpression): void {
        const name = staticMemberName(member);
        if (typeof name === "string" && WHOLE_BODY_READS.has(name) && isResponse(types, checker.getTypeAtLocation(toTs.get(member.object)))) {
          context.report({ node: member, message: UNBOUNDED_READ_MESSAGE });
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

/** Refuses a call of an injected fetch outside the HTTP door, unless the calling function is itself a fetch. */
export const rawInjectedFetchRule: OrbRule = {
  meta: { type: "problem", schema: [] },
  create(context: OrbRuleContext): RuleVisitor {
    const { checker, esTreeNodeToTSNodeMap: toTs } = requireTypeServices(context);
    const types = doorTypes(checker);
    const functionType = (node: TSESTree.Node): ts.Type => {
      const fn = toTs.get(node);
      return ts.isFunctionDeclaration(fn) && fn.name !== undefined ? checker.getTypeAtLocation(fn.name) : checker.getTypeAtLocation(fn);
    };
    const judge = (call: TSESTree.CallExpression): void => {
      if (!isFetch(types, checker.getTypeAtLocation(toTs.get(call.callee)))) {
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
      // A cause built fresh, which keeps no class and no system code of the thrown value.
      { selector: `Property[key.name='cause'] > NewExpression.value[callee.name=${BUILT_IN_ERRORS}]`, message: SCRUB_MESSAGE },
      // A cause that is scrubbed text, not an error.
      { selector: `Property[key.name='cause'] > CallExpression.value[callee.name=${SCRUB_CALLS}]`, message: SCRUB_MESSAGE },
      // An error rebuilt from scrubbed text, wherever it then goes (a cause, a recorded failure, a log field).
      {
        selector: `NewExpression[callee.name=${BUILT_IN_ERRORS}] > CallExpression.arguments:first-child:matches([callee.name=${SCRUB_CALLS}], [callee.property.name='safeErrorMessage'])`,
        message: SCRUB_MESSAGE,
      },
    ],
  },
];
