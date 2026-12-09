// @subject packages/inference/src/backends/http/capped-body.ts
// A failed reply's body is over-read, decoded, scrubbed whole and only then cut, by the one reader both callers share
// (`fetchJson` here, `wrapFetch` in `language-model/reply-body-guard.test.ts`). A credential a JSON body spells as `\u`
// escapes and that straddles the cut leaves neither half in the message.
import { ProviderError } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { fetchJson } from "#inference/backends/http/fetch-json.ts";
import { resolvedScrubSet } from "#inference/backends/http/sanitize.ts";
import { ERROR_BODY_LIMIT } from "#inference/backends/http/wire-literals.ts";

const SECRET = "straddle-secret-7f3a91c2d4e5";

function escaped(value: string): string {
  return Array.from(value, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`).join("");
}

test("a credential a JSON error body spells as escapes and that straddles the cut is redacted in the thrown message", async () => {
  const body = `{"error":{"message":"${"x".repeat(ERROR_BODY_LIMIT - SECRET.length / 2)}${escaped(SECRET)}${"y".repeat(64)}"}}`;
  const failure = await fetchJson({
    fetch: () => Promise.resolve(new Response(body, { status: 500, headers: { "content-type": "application/json" } })),
    url: "http://models.example.test/v1/models",
    signal: new AbortController().signal,
    secrets: resolvedScrubSet({ credential: { secret: SECRET }, transport: null }),
    label: "credit read",
    wire: "openai-compat",
  }).catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(ProviderError);
  const message = failure instanceof Error ? failure.message : "";
  expect(message).not.toContain(SECRET.slice(0, 8));
  expect(message).not.toContain(SECRET.slice(-8));
  expect(message).not.toContain(escaped(SECRET.slice(0, 8)));
});
