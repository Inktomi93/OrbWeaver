// @subject packages/inference/src/roles/side-gen.ts
// @subject packages/inference/src/backends/agent-sdk/runner.ts

import type { Wire } from "@orb/contracts/inference";
import { WIRE } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { PROVIDER_ERROR_KINDS } from "#inference/contract/errors.ts";
import { CONFORMANCE_WIRES, cellTest, driveStructuredMalformed, settledProviderError } from "./runtime.fixtures.ts";

for (const wire of CONFORMANCE_WIRES) {
  cellTest(wire, "structured", "a malformed structured payload is a typed ProviderError, never an empty success (#1400)", async () => {
    const { error, value } = await settledProviderError(() => driveStructuredMalformed(wire));

    // The RESOLUTION assertion is the load-bearing one. A `.rejects.toThrow()` would accept any rejection and
    // say nothing about the arm that actually ships a blank answer as canon.
    expect(value, "resolved a malformed structured payload instead of failing closed").toBeUndefined();
    expect(error, "a malformed structured payload must reach the caller as ProviderError").not.toBeNull();
    expect(PROVIDER_ERROR_KINDS, "the failure kind is inside the closed vocabulary").toContain(error?.kind);
    // A shape disagreement is deterministic: a retry re-buys the identical refusal, so it is never retryable.
    expect(error?.retryable, "a malformed structured payload is not retryable").toBe(false);
    expect(error?.message.length, "the failure names itself for an operator").toBeGreaterThan(0);
  });
}

cellTest("agent-sdk", "structured", "the missing structured_output frame is named, not collapsed to a blank item", async () => {
  const { error } = await settledProviderError(() => driveStructuredMalformed(WIRE.agentSdk));
  // The agent-sdk wire is the one that can tell "the turn succeeded but produced no structured frame" apart
  // from "the transport broke", and it must say so rather than serialise `undefined` into the item's text.
  expect(error?.kind, "a turn with no structured_output frame is a structurally-invalid RESPONSE").toBe("invalid");
  expect(error?.message, "the operator-facing message names the missing frame").toContain("structured_output");
});

test("the structured-failure kinds each wire reaches — a drifting classification reds here", async () => {
  const observed: Partial<Record<Wire, string>> = {};
  for (const wire of CONFORMANCE_WIRES) {
    const { error } = await settledProviderError(() => driveStructuredMalformed(wire));
    observed[wire] = error?.kind ?? "RESOLVED";
  }
  expect(observed).toEqual({
    // The hosted wires: the SDK's own parse of a truncated event fails before any content exists. A parse or validation
    // error is `invalid` by its class, before any word of the quoted body is read, so a reply that says "timeout"
    // is never retried as a transient fault. The Anthropic SDK reads its first chunk itself and replaces that
    // error with a plain `Error` carrying its own sentence, so the class is lost and the catch-all reads `unknown`.
    "openai-compat": "invalid",
    "anthropic-messages": "unknown",
    "google-generative-ai": "invalid",
    // The subscription wire reduced a complete, successful turn that simply carried no schema frame.
    "agent-sdk": "invalid",
    // The production resolver refuses the unserved task before any executable request exists.
    "local-light": "forbidden",
  });
});

// An unparsable event quotes the provider's bytes in the SDK's message, so a body that says "timeout" must never read as
// a transient fault and re-bill the turn. The Anthropic SDK collapses a parse failure on its FIRST event to its own plain
// sentence (a class-less `unknown`, still not retryable); any later event keeps the SDK's error class and reads `invalid`.
const TRANSIENT_WORDS = "upstream timeout connection reset";
const ANTHROPIC_MESSAGE_START =
  'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_1","type":"message","role":"assistant","model":"claude-opus-4-5-20251101","content":[],"stop_reason":null,"usage":{"input_tokens":1,"output_tokens":1}}}\n\n';
const ANTHROPIC_UNPARSABLE = [
  { event: "an unparsable first event", events: `data: {"${TRANSIENT_WORDS} \n\n`, kind: "unknown" },
  { event: "an unparsable later event", events: `${ANTHROPIC_MESSAGE_START}data: {"${TRANSIENT_WORDS} \n\n`, kind: "invalid" },
  {
    event: "a later event of a known type with the wrong shape",
    events: `${ANTHROPIC_MESSAGE_START}data: {"type":"message_delta","delta":"${TRANSIENT_WORDS}"}\n\n`,
    kind: "invalid",
  },
] as const;

for (const { event, events, kind } of ANTHROPIC_UNPARSABLE) {
  cellTest("anthropic-messages", "structured", `${event} that quotes a transient word is not retried`, async () => {
    const { error } = await settledProviderError(() => driveStructuredMalformed(WIRE.anthropicMessages, events));
    expect(error?.kind).toBe(kind);
    expect(error?.retryable).toBe(false);
  });
}
