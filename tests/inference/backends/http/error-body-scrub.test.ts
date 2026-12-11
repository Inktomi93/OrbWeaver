// @subject packages/inference/src/backends/http/capped-body.ts
// A failed reply's body is over-read, decoded, scrubbed whole and only then cut, by the one reader both callers share
// (`fetchJson` here, `wrapFetch` in `language-model/reply-body-guard.test.ts`). A credential a JSON body spells as `\u`
// escapes and that straddles the cut leaves neither half in the message.
import { ProviderError } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { fetchJson } from "#inference/backends/http/fetch-json.ts";
import { DEFAULT_SANITIZE_MAX_LEN, resolvedScrubSet } from "#inference/backends/http/sanitize.ts";
import { PROBE_BODY_LIMIT } from "#inference/backends/http/wire-literals.ts";

const SECRET = "straddle-secret-7f3a91c2d4e5";

function escaped(value: string): string {
  return Array.from(value, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`).join("");
}

test("a credential a JSON error body spells as escapes and that straddles the cut is redacted in the thrown message", async () => {
  const opening = '{"error":{"message":"';
  // The decoded secret starts half its length before the cut; its escaped spelling is six times as wide on the wire.
  // The thrown message is cut at the sanitizer's 500 units, well inside the read bound, so that is the cut that shows.
  const body = `${opening}${"x".repeat(DEFAULT_SANITIZE_MAX_LEN - SECRET.length / 2 - opening.length)}${escaped(SECRET)}${"y".repeat(64)}"}}`;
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

test("a probe that answers on any status reads a huge body to its cap and cancels the rest", async () => {
  const chunk = new Uint8Array(PROBE_BODY_LIMIT / 4).fill(0x78);
  const Chunks = 40;
  let pulled = 0;
  let cancelled = false;
  const endless = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulled += 1;
      controller.enqueue(chunk);
      if (pulled === Chunks) {
        controller.close();
      }
    },
    cancel() {
      cancelled = true;
    },
  });
  const answer = await fetchJson({
    fetch: () => Promise.resolve(new Response(endless, { status: 501 })),
    url: "http://models.example.test/v1/models",
    signal: new AbortController().signal,
    secrets: resolvedScrubSet({ credential: { secret: SECRET }, transport: null }),
    label: "probe",
    wire: "openai-compat",
    answerAnyStatus: true,
  });
  expect(answer).toMatchObject({ status: 501, json: null });
  expect(cancelled).toBe(true);
  // The cap plus the chunks the stream had queued ahead of the reader, never the whole stream.
  expect(pulled).toBeLessThan(8);
});

test("a probe body that arrives in several chunks and ends under the cap is read whole", async () => {
  const encoder = new TextEncoder();
  const chunks = ['{"first":', '"one","second":', '"two"}'].map((text) => encoder.encode(text));
  const answer = await fetchJson({
    fetch: () =>
      Promise.resolve(
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              for (const chunk of chunks) {
                controller.enqueue(chunk);
              }
              controller.close();
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      ),
    url: "http://models.example.test/v1/models",
    signal: new AbortController().signal,
    secrets: resolvedScrubSet({ credential: { secret: SECRET }, transport: null }),
    label: "probe",
    wire: "openai-compat",
    answerAnyStatus: true,
  });
  expect(answer).toMatchObject({ status: 200, json: { first: "one", second: "two" } });
});
