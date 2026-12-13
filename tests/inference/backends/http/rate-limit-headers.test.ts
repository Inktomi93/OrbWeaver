// @subject packages/inference/src/backends/http/rate-limit-headers.ts
// The hosted wires' one rate-limit reader: the Anthropic family states an RFC 3339 reset, the OpenAI family a Go
// duration relative to now, and `retry-after` (seconds or a date) rides either. The snapshot names the tightest axis,
// reads `allowed_warning` from 0.8 utilization up, and is null when no known family is present.

import { MS_PER_MINUTE, MS_PER_SECOND } from "@orb/kit/time";
import { expect, test } from "@orb/testkit/node";
import { rateLimitCanaryEvent, rateLimitFromHeaders, retryAfterResetsAt } from "#inference/backends/http/rate-limit-headers.ts";

const NOW = Date.parse("2026-12-07T10:00:00Z");

test("the OpenAI family names its tightest axis, reads the Go duration relative to now, and warns from 0.8", () => {
  const snapshot = rateLimitFromHeaders(
    {
      "x-ratelimit-limit-requests": "100",
      "x-ratelimit-remaining-requests": "10",
      "x-ratelimit-reset-requests": "6m0s",
      "x-ratelimit-limit-tokens": "1000",
      "x-ratelimit-remaining-tokens": "900",
      "x-ratelimit-reset-tokens": "120ms",
    },
    NOW,
  );

  expect(snapshot).toMatchObject({
    status: "allowed_warning",
    rateLimitType: "requests",
    utilization: 0.9,
    surpassedThreshold: 0.8,
    resetsAt: NOW + 6 * MS_PER_MINUTE,
  });
});

test("a Go duration sums its parts across units, and one that is not a duration leaves the reset unstated", () => {
  const reset = (value: string): number | undefined =>
    rateLimitFromHeaders({ "x-ratelimit-limit-requests": "10", "x-ratelimit-remaining-requests": "5", "x-ratelimit-reset-requests": value }, NOW)?.resetsAt;

  expect(reset("1h2m3s500ms")).toBe(NOW + 3_723_500);
  expect(reset("1.5s")).toBe(NOW + 1500);
  expect(reset("soon")).toBeUndefined();
  expect(reset("10")).toBeUndefined();
  // A run of letters no unit spells, alone or after a real part, is not a duration.
  expect(reset("5us")).toBeUndefined();
  expect(reset("1s5d")).toBeUndefined();
});

test("the Anthropic family reads its RFC 3339 reset, and a header name in any letter case counts", () => {
  const snapshot = rateLimitFromHeaders(
    {
      "Anthropic-RateLimit-Tokens-Limit": "1000",
      "Anthropic-RateLimit-Tokens-Remaining": "750",
      "Anthropic-RateLimit-Tokens-Reset": "2026-12-07T10:05:00Z",
    },
    NOW,
  );

  expect(snapshot).toMatchObject({
    status: "allowed",
    rateLimitType: "tokens",
    utilization: 0.25,
    surpassedThreshold: undefined,
    resetsAt: NOW + 5 * MS_PER_MINUTE,
  });
});

test("the warning starts at exactly 0.8 and the canary event is raised only from there", () => {
  const at = (remaining: string): ReturnType<typeof rateLimitFromHeaders> =>
    rateLimitFromHeaders({ "x-ratelimit-limit-requests": "100", "x-ratelimit-remaining-requests": remaining, "x-ratelimit-reset-requests": "1s" }, NOW);

  expect(at("21")?.status).toBe("allowed");
  expect(rateLimitCanaryEvent(at("21"), NOW)).toBeNull();
  expect(at("20")?.status).toBe("allowed_warning");
  expect(rateLimitCanaryEvent(at("20"), NOW)).toStrictEqual({
    kind: "rate_limit",
    at: NOW,
    status: "allowed_warning",
    rateLimitType: "requests",
    resetsAt: NOW + MS_PER_SECOND,
    utilization: 0.8,
    isUsingOverage: undefined,
  });
  expect(rateLimitCanaryEvent(null, NOW)).toBeNull();
});

test("an axis with an unreadable or zero limit is skipped, the tightest of the rest wins, and a tie keeps the first seen", () => {
  const headers = {
    "x-ratelimit-limit-requests": "abc",
    "x-ratelimit-remaining-requests": "0",
    "x-ratelimit-limit-tokens": "0",
    "x-ratelimit-remaining-tokens": "0",
    "x-ratelimit-limit-first": "100",
    "x-ratelimit-remaining-first": "50",
    "x-ratelimit-limit-second": "10",
    "x-ratelimit-remaining-second": "5",
  };

  expect(rateLimitFromHeaders(headers, NOW)).toMatchObject({ rateLimitType: "first", utilization: 0.5 });
  expect(rateLimitFromHeaders({ ...headers, "x-ratelimit-remaining-second": "2" }, NOW)).toMatchObject({ rateLimitType: "second", utilization: 0.8 });
  // Nothing readable on any axis and no retry-after: no snapshot at all.
  expect(rateLimitFromHeaders({ "x-ratelimit-limit-requests": "abc", "x-ratelimit-remaining-requests": "0" }, NOW)).toBeNull();
});

test("retry-after alone is a reset with no axis to size it, in seconds or as an HTTP date, and it backs an axis that states no reset", () => {
  expect(rateLimitFromHeaders({ "Retry-After": "30" }, NOW)).toMatchObject({
    status: "allowed",
    rateLimitType: undefined,
    utilization: undefined,
    resetsAt: NOW + 30 * MS_PER_SECOND,
  });
  expect(rateLimitFromHeaders({ "retry-after": "Mon, 07 Dec 2026 10:01:00 GMT" }, NOW)?.resetsAt).toBe(NOW + MS_PER_MINUTE);
  expect(rateLimitFromHeaders({ "retry-after": "tomorrow" }, NOW)).toBeNull();

  const axisWithoutReset = rateLimitFromHeaders({ "x-ratelimit-limit-requests": "10", "x-ratelimit-remaining-requests": "9", "retry-after": "5" }, NOW);
  expect(axisWithoutReset).toMatchObject({ rateLimitType: "requests", resetsAt: NOW + 5 * MS_PER_SECOND });
});

test("the retry-after of a failed response is read in any letter case, and a family nobody observed gives no snapshot", () => {
  expect(retryAfterResetsAt({ "Retry-After": "7" }, NOW)).toBe(NOW + 7 * MS_PER_SECOND);
  expect(retryAfterResetsAt({ "x-other": "7" }, NOW)).toBeUndefined();
  expect(rateLimitFromHeaders({ "x-ratelimit-limit": "100", "x-ratelimit-remaining": "1" }, NOW)).toBeNull();
  expect(rateLimitFromHeaders(undefined, NOW)).toBeNull();
});
