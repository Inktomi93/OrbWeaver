// @subject packages/inference/src/contract/sanitize.ts
// An upstream error string is cleaned before anything shows it: controls (C0, DEL, C1) and bidi overrides drop, markup
// becomes a space, whitespace collapses and a long text is cut with a marker. A resolved connection's scrub set holds
// the secret, each declared header's credential value and the string leaves under credential-named keys of its custom
// body, at any depth and inside arrays, and nothing under an ordinary key. A typed failure leaving a task is scrubbed of
// that set down its cause chain. A log line's untyped fields lose a credential at any depth and keep the rest as it was.

import { ownText, ProviderError } from "@orb/inference";
import { errorMessage } from "@orb/kit/error-message";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { z } from "zod";
import type { FailureCause } from "#inference/contract/errors.ts";
import { decodedJsonText, NO_PROVIDER_SECRETS, quotedFields, resolvedScrubSet, sanitizeApiError, scrubbedProviderError } from "#inference/contract/sanitize.ts";

// Built from code points: a literal bidi or C1 character in this file would be rewritten by tooling that unescapes it.
const RIGHT_TO_LEFT_OVERRIDE = String.fromCodePoint(0x20_2e);
const NEXT_LINE = String.fromCodePoint(0x85);
const BELL = String.fromCodePoint(7);
const DELETE = String.fromCodePoint(0x7f);
const BACKSLASH = String.fromCodePoint(0x5c);

test("controls, C1 introducers and bidi overrides drop out of the text a reader sees, and tab and newline collapse to one space", () => {
  const raw = `bad${RIGHT_TO_LEFT_OVERRIDE}${NEXT_LINE}${BELL}${DELETE} gateway\t\n  upstream`;

  expect(sanitizeApiError(raw)).toBe("bad gateway upstream");
});

test("each markup tag becomes a space so tag-wrapped words do not fuse", () => {
  expect(sanitizeApiError("<h1>Foo</h1><p>Bar</p>")).toBe("Foo Bar");
});

test("a text past the cap is cut at the cap with a truncation marker, and one at the cap is kept whole", () => {
  expect(sanitizeApiError("a".repeat(501))).toBe(`${"a".repeat(500)}… [truncated]`);
  expect(sanitizeApiError("a".repeat(500))).toBe("a".repeat(500));
  expect(sanitizeApiError("abcdefgh", 3)).toBe("abc… [truncated]");
});

test("a JSON body is re-spelled with its escapes decoded, so a tag an escape hid is seen, and text that is not JSON is returned as given", () => {
  const open = `${BACKSLASH}u003c`;
  const close = `${BACKSLASH}u003e`;
  const hidden = `{"message":"${open}script${close}alert(1)${open}/script${close}"}`;
  expect(decodedJsonText(hidden)).toBe('{"message":"<script>alert(1)</script>"}');
  expect(sanitizeApiError(decodedJsonText(hidden))).toBe('{"message":" alert(1) "}');

  expect(decodedJsonText("<html>502</html>")).toBe("<html>502</html>");
});

test("the scrub set holds the secret, secret-valued headers and the string leaves under credential-named body keys at any depth", () => {
  const set = resolvedScrubSet({
    credential: { secret: "sk-live-secret" },
    transport: {
      headers: { ["x-api-key"]: "header-secret", ["x-trace"]: "trace-1" },
      includeBody: {
        ["api_key"]: "body-key",
        nested: { ["Authorization"]: "nested-auth", list: [{ token: "deep-token" }] },
        password: ["pw-one", "pw-two"],
        // A key under a credential-named key is credential material whatever its own name.
        auth: { user: "inherited-user" },
        stop: "keep-me",
        ["max_tokens"]: 5,
        model: "served-model",
      },
    },
  });

  expect(set.toSorted()).toStrictEqual(["body-key", "deep-token", "header-secret", "inherited-user", "nested-auth", "pw-one", "pw-two", "sk-live-secret"]);
});

test("a declared header's value is credential material when its name hints at a credential and it is as long as a password, or when it is long enough to be a key under any name", () => {
  const set = resolvedScrubSet({
    credential: { secret: null },
    transport: {
      headers: {
        ["X-Auth-Key"]: "short",
        ["Ocp-Apim-Subscription-Key"]: "apim-1",
        ["X-Session-Cookie"]: "c00k",
        ["X-Upstream-Route"]: "route-secret-value",
        // A name that matches by accident, with a value too short to be a password, stays out.
        ["X-Cache-Key"]: "on",
        ["X-Debug"]: "1",
        ["X-Box"]: "lab",
      },
    },
  });

  expect(set.toSorted()).toStrictEqual(["apim-1", "c00k", "route-secret-value", "short"]);
});

test("a header name and a body key read one credential vocabulary: a key that ends with a credential word counts, and a sampling key that holds one inside does not", () => {
  const set = resolvedScrubSet({
    credential: { secret: null },
    transport: {
      headers: { ["X-Passphrase"]: "phrase-1" },
      includeBody: {
        ["secret_access_key"]: "aws-secret-1",
        ["api_token"]: "body-token-1",
        ["client_passphrase"]: "body-phrase",
        ["max_tokens"]: "not-a-credential",
        ["stop_token_ids"]: "not-one-either",
        // A credential-named key with a value too short to be a password stays out, as a header's does.
        ["cache_key"]: "on",
      },
    },
  });

  expect(set.toSorted()).toStrictEqual(["aws-secret-1", "body-phrase", "body-token-1", "phrase-1"]);
});

// A cause typed code cannot build: the brand admits only scrubbed causes, so these cases hand the scrubber a raw one as an
// untyped caller would.
function untypedCause(raw: unknown): FailureCause {
  return z.custom<FailureCause>().parse(raw);
}

test("a cause that is not an Error is rebuilt wherever it sits in the chain, because a logger reads any object with a string message", () => {
  const secrets = resolvedScrubSet({ credential: { secret: "sk-live-secret" }, transport: null });
  // The brand keeps a raw cause out of typed code; the scrubber still rebuilds one that reaches it untyped.
  const frame = { message: "upstream rejected sk-live-secret", status: 503 };
  const direct = new ProviderError({ kind: "server", retryable: true, message: ownText`the stream failed`, cause: untypedCause(frame) });
  const nested = new ProviderError({
    kind: "server",
    retryable: true,
    message: ownText`the stream failed`,
    cause: untypedCause(new Error("socket hang up", { cause: frame })),
  });

  for (const failure of [direct, nested]) {
    const links: unknown[] = [];
    for (let at: unknown = scrubbedProviderError(failure, secrets).cause; at !== undefined; at = Error.isError(at) ? at.cause : undefined) {
      links.push(at);
    }
    expect(nonEmpty(links).every((link) => Error.isError(link))).toBe(true);
    expect(links.map((link) => errorMessage(link)).join(" ")).not.toContain("sk-live-secret");
  }
});

test("a typed failure is scrubbed down its cause chain with its fields kept, and one that spells no secret passes as the same object", () => {
  const secrets = resolvedScrubSet({ credential: { secret: "sk-live-secret" }, transport: null });
  const echoed = new ProviderError({
    kind: "invalid",
    retryable: false,
    message: ownText`the frame echoed sk-live-secret`,
    cause: untypedCause(new Error("raw: sk-live-secret")),
  });
  const wrapped = new ProviderError({ kind: "invalid", retryable: false, message: ownText`item 2 failed`, requestId: ownText`req-1`, cause: echoed });

  const scrubbed = scrubbedProviderError(wrapped, secrets);

  expect(scrubbed.requestId).toBe("req-1");
  expect(scrubbed.message).toBe("item 2 failed");
  const inner = scrubbed.cause;
  if (!(inner instanceof ProviderError)) {
    throw new Error("the scrubbed failure lost its typed cause");
  }
  expect(inner.message).toMatch(/^the frame echoed \S+$/u);
  expect(`${inner.message} ${inner.stack ?? ""} ${errorMessage(inner.cause)}`).not.toContain("sk-live-secret");

  const clean = new ProviderError({ kind: "server", retryable: true, message: ownText`overloaded`, cause: untypedCause(new Error("socket hang up")) });
  expect(scrubbedProviderError(clean, secrets)).toBe(clean);
});

// A thrown value's `cause` is any value, so a chain can loop back on itself; the scrub must still end and still scrub.
test("a typed failure whose cause chain loops back on itself is scrubbed once around the loop and ends", () => {
  const secrets = resolvedScrubSet({ credential: { secret: "sk-live-secret" }, transport: null });
  // The untyped loop spells no secret, so the scrub walks all of it to decide it may stay as it is.
  const socket = new Error("socket hang up");
  const reset = new Error("reset", { cause: socket });
  Object.assign(socket, { cause: reset });
  const untyped = new ProviderError({ kind: "server", retryable: true, message: ownText`the stream failed`, cause: untypedCause(reset) });

  const inner = new ProviderError({ kind: "invalid", retryable: false, message: ownText`the frame echoed sk-live-secret` });
  const outer = new ProviderError({ kind: "invalid", retryable: false, message: ownText`item 2 failed`, cause: inner });
  Object.assign(inner, { cause: outer });

  for (const failure of [untyped, outer]) {
    const scrubbed = scrubbedProviderError(failure, secrets);
    const messages: string[] = [];
    for (let at: unknown = scrubbed; at !== undefined && messages.length <= 4; at = Error.isError(at) ? at.cause : undefined) {
      messages.push(errorMessage(at));
    }
    // The rebuilt chain is finite: each link of the loop once, then no cause.
    expect(messages.length).toBeLessThanOrEqual(3);
    expect(messages.join(" ")).not.toContain("sk-live-secret");
  }
});

// A secret no credential shape matches, so only the by-value scrub of the connection's set can remove it.
const SHAPELESS_SECRET = "orchard-lantern-quill";

test("a log line's untyped fields keep the app's own values byte for byte and lose a credential at any depth", () => {
  const secrets = resolvedScrubSet({ credential: { secret: SHAPELESS_SECRET }, transport: null });
  const own = { temperature: 0.7, seed: 42, banEos: false, gone: null, stop: ["\n\nUser:", "</s>"], logitBias: { ["50256"]: -100 }, samplerOrder: [[1, 2]] };
  expect(JSON.stringify(quotedFields(own, secrets))).toBe(JSON.stringify(own));

  const echoed = quotedFields({ stop: ["keep-me", `then ${SHAPELESS_SECRET}`], nested: { note: { deep: SHAPELESS_SECRET } }, drop: () => undefined }, secrets);
  const printed = JSON.stringify(echoed);
  expect(printed).toContain("keep-me");
  expect(printed).not.toContain(SHAPELESS_SECRET);
  expect(Object.keys(echoed)).toStrictEqual(["stop", "nested", "drop"]);
  expect(echoed["drop"]).toBeUndefined();
});

test("a log line's untyped fields lose a credential spelled in a key, at the top and at depth, and keep an own key", () => {
  const secrets = resolvedScrubSet({ credential: { secret: SHAPELESS_SECRET }, transport: null });
  const keyed = quotedFields({ [`billed ${SHAPELESS_SECRET}`]: 1, usage: { [SHAPELESS_SECRET]: { tokensIn: 3 } }, keep: "own" }, secrets);
  const printed = JSON.stringify(keyed);
  expect(printed).not.toContain(SHAPELESS_SECRET);
  expect(printed).toContain('"keep":"own"');
  expect(printed).toContain('"tokensIn":3');
});

test("a thrown value in a log line's untyped fields is rebuilt with its class kept and its message scrubbed", () => {
  const secrets = resolvedScrubSet({ credential: { secret: SHAPELESS_SECRET }, transport: null });
  const { err } = quotedFields({ err: new TypeError(`the cache rejected ${SHAPELESS_SECRET}`) }, secrets);
  if (!(err instanceof TypeError)) {
    throw new Error("the rebuilt failure lost its class");
  }
  expect(err.message).toMatch(/^the cache rejected \S+$/u);
  expect(err.message).not.toContain(SHAPELESS_SECRET);
});

test("a keyless connection and one with an empty key and no body yield an empty set, and the no-credential constant is empty too", () => {
  expect([...resolvedScrubSet({ credential: { secret: null }, transport: null })]).toStrictEqual([]);
  expect([...resolvedScrubSet({ credential: { secret: "" }, transport: { includeBody: { key: "" } } })]).toStrictEqual([]);
  expect([...NO_PROVIDER_SECRETS]).toStrictEqual([]);
});
