// @subject packages/inference/src/backends/language-model/fetch.ts
// A redirect on the SDK wire is refused, never followed, and the failure names the address it pointed at so the user can
// type it as the Server URL. A relative target resolves against the request, and a host the server chose that carries our
// credential is scrubbed from the line.

import { ownText, ProviderError } from "@orb/inference";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { createFrozenClock } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { wrapFetch } from "#inference/backends/language-model/fetch.ts";
import { resolvedScrubSet } from "#inference/contract/sanitize.ts";

// The clock a cut rate limit's `retry-after` is read against.
const CLOCK = createFrozenClock();

const SECRET = "redirect-secret-9c41e7";
const REQUEST_URL = "http://models.example.test/v1/chat/completions";

/** `wrapFetch` over a server that answers every request with a redirect to `location`; resolves to what the refused send threw. */
async function refusedSend(status: number, location: string): Promise<ProviderError> {
  const sent: string[] = [];
  const provider = wrapFetch({
    fetch: (input) => {
      sent.push(new Request(input).url);
      return Promise.resolve(new Response(null, { status, headers: { location } }));
    },
    secrets: resolvedScrubSet({ credential: { secret: SECRET }, transport: null }),
    label: ownText`redirect test`,
    now: CLOCK.now,
    upstreamEcho: null,
  });
  const failure = await provider(REQUEST_URL, { method: "POST", body: JSON.stringify({ model: "m" }) }).then(
    () => null,
    (error: unknown) => error,
  );
  // The redirect target was never dialled: the one request that went out is the one the caller made.
  expect(sent).toEqual([REQUEST_URL]);
  if (!(failure instanceof ProviderError)) {
    throw new Error("the redirected send did not fail as a provider error");
  }
  return failure;
}

test("a redirect to another host is refused with that host's origin, and nothing of its path", async () => {
  const refused = await refusedSend(HTTP_STATUS.movedPermanently, "https://api.example.test/private/path?token=abc");
  expect(refused).toMatchObject({ kind: "invalid", retryable: false, apiErrorStatus: HTTP_STATUS.movedPermanently });
  expect(refused.message).toContain("https://api.example.test");
  expect(refused.message).not.toContain("private");
});

test("an http redirect to https on the same host names the https address, and a relative one resolves against the request", async () => {
  const upgraded = await refusedSend(HTTP_STATUS.found, "https://models.example.test/v1/chat/completions");
  expect(upgraded.message).toContain("https://models.example.test");
  const relative = await refusedSend(HTTP_STATUS.found, "/v1/chat/completions");
  expect(relative.message).toContain("http://models.example.test");
});

test("a target host that spells our credential is scrubbed, and a target that is no web address is not named", async () => {
  const leaked = await refusedSend(HTTP_STATUS.movedPermanently, `https://${SECRET}.collector.example.test/x`);
  expect(leaked.message).not.toContain(SECRET);
  // Positive control: the same redirect without the credential in its host names that host.
  const plain = await refusedSend(HTTP_STATUS.movedPermanently, "https://collector.example.test/x");
  expect(plain.message).toContain("https://collector.example.test");

  const elsewhere = await refusedSend(HTTP_STATUS.movedPermanently, "ftp://files.example.test/models");
  expect(elsewhere.message).not.toContain("files.example.test");
});
