// @subject packages/inference-next/src/backends/google/images.ts
// A Google image turn the vendor blocked is a named refusal, never "returned no images". The SDK normalises
// IMAGE_PROHIBITED_CONTENT to `other`, so only the vendor's own finish reason says the picture was blocked; a finish
// the vendor gives no policy reason for (NO_IMAGE) stays the ordinary "no images" fault.
import { expect, test } from "@orb/testkit/node";
import { googleImageRejection } from "./chat-stream.fixtures.ts";

test("IMAGE_PROHIBITED_CONTENT is a refused result naming the vendor's reason", async () => {
  const refused = await googleImageRejection("IMAGE_PROHIBITED_CONTENT");
  expect(refused.kind).toBe("refused");
  expect(refused.retryable).toBe(false);
  expect(refused.message).toContain("IMAGE_PROHIBITED_CONTENT");
});

test("a finish with no policy reason is still the ordinary no-images fault", async () => {
  const fault = await googleImageRejection("NO_IMAGE");
  expect(fault.kind).toBe("server");
  expect(fault.message).toMatch(/returned no images/u);
});
