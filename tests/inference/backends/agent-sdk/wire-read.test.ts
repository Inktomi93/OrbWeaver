// @subject packages/inference/src/backends/agent-sdk/wire-read.ts
// A frame whose session id is not a session id is refused as the malformed-message refusal, non-retryable, like every other
// malformed field, so a runtime that changes the id's shape is not retried as a transient server fault.
import { ProviderError } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { assertSdkMessageRead } from "#inference/backends/agent-sdk/wire-read.ts";
import { MALFORMED_EXTERNAL_MESSAGE } from "#inference/backends/agent-sdk/wire-read-copy.ts";

const SESSION_ID = "7c1a0a8e-0f3b-4f55-9d0e-1c2b3a4d5e6f";

function refusalOf(frame: unknown): ProviderError {
  try {
    assertSdkMessageRead(frame);
  } catch (error) {
    if (error instanceof ProviderError) {
      return error;
    }
    throw error;
  }
  throw new Error("the frame was read without a refusal");
}

test("a frame with a session id that is not a uuid is refused as malformed and not retried", () => {
  const error = refusalOf({ type: "user", ["session_id"]: "not-a-session-id" });
  expect({ kind: error.kind, retryable: error.retryable, message: error.message }).toEqual({
    kind: "invalid",
    retryable: false,
    message: MALFORMED_EXTERNAL_MESSAGE,
  });
});

test("a frame with no session id, an empty one or a uuid is not refused for it", () => {
  const frame = { type: "user" };
  expect(() => assertSdkMessageRead({ ...frame, ["session_id"]: SESSION_ID })).not.toThrow();
  expect(() => assertSdkMessageRead({ ...frame, ["session_id"]: "" })).not.toThrow();
  expect(() => assertSdkMessageRead(frame)).not.toThrow();
});
