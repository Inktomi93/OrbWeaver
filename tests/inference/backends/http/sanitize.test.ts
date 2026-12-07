// @subject packages/inference/src/backends/http/sanitize.ts
// An upstream error string is cleaned before anything shows it: controls (C0, DEL, C1) and bidi overrides drop, markup
// becomes a space, whitespace collapses and a long text is cut with a marker. A resolved connection's scrub set holds
// the secret, each secret-valued header and the string leaves under credential-named keys of its custom body, at any
// depth and inside arrays, and nothing under an ordinary key.

import { expect, test } from "@orb/testkit/node";
import { decodedJsonText, NO_PROVIDER_SECRETS, resolvedScrubSet, sanitizeApiError } from "#inference/backends/http/sanitize.ts";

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

  expect([...set].sort()).toStrictEqual(["body-key", "deep-token", "header-secret", "inherited-user", "nested-auth", "pw-one", "pw-two", "sk-live-secret"]);
});

test("a keyless connection and one with an empty key and no body yield an empty set, and the no-credential constant is empty too", () => {
  expect([...resolvedScrubSet({ credential: { secret: null }, transport: null })]).toStrictEqual([]);
  expect([...resolvedScrubSet({ credential: { secret: "" }, transport: { includeBody: { key: "" } } })]).toStrictEqual([]);
  expect([...NO_PROVIDER_SECRETS]).toStrictEqual([]);
});
