// @subject packages/inference/src/backends/http/error-classify.ts
// @subject packages/inference/src/backends/language-model/turn.ts
// A vLLM server that cannot build the grammar for a turn's strict tools answers a 400 before it generates, and the
// turn fails with that refusal named: the typed `schema_rejected` violation and one `provider.schema_rejected` warn
// naming its rule, never an unmapped body. vLLM spells the refusal by the backend that gave up, so each spelling is a case.

import type { WireSchemaViolation } from "@orb/contracts/inference";
import { VLLM_PROVIDER_ID, WIRE } from "@orb/contracts/inference";
import type { ChatTool } from "@orb/inference";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { toolInputOf } from "@orb/kit/json-schema";
import { nonEmpty, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { PROVIDER_SCHEMA_REJECTED_EVENT, PROVIDER_SCHEMA_REJECTION_UNMAPPED_EVENT } from "#inference/backends/http/provider-log.ts";
import { SCHEMA_REJECTED_DETAIL } from "#inference/contract/errors.ts";
import { driveRefusedChat } from "../../conformance/runtime.fixtures.ts";

const TOOL: ChatTool = {
  type: "function",
  name: "record_slug",
  description: "Record the slug.",
  strict: true,
  inputSchema: present(toolInputOf({ type: "object", properties: { slug: { type: "string" } }, required: ["slug"], additionalProperties: false })),
};

const CASES = [
  // Recorded: qwen4-35b-a3b on vLLM 0.1.dev26393+gf247de72b under the `auto` backend, a strict tool whose pattern held a
  // lookahead. xgrammar refused the structural tag, and the guidance fallback refused it in turn with these words.
  { backend: "guidance (recorded)", message: "Invalid grammar specification: 'triggers'", rule: "guidance-grammar" },
  // vllm `v1/structured_output/backend_xgrammar.py`: a server pinned to xgrammar refuses the structural tag itself.
  { backend: "xgrammar", message: "Invalid structural tag specification.", rule: "xgrammar-structural-tag" },
  // vllm `sampling_params.py`: xgrammar refused and the tokenizer rules guidance out.
  {
    backend: "no fallback",
    message:
      "No compatible structured output backend was found for this request. XGrammar rejected the constraint, and Guidance does not support this tokenizer. Configure a fast tokenizer or select a compatible backend explicitly.",
    rule: "no-grammar-backend",
  },
] as const;

test.for(CASES)("a vLLM turn whose strict tool grammar the $backend backend refuses fails with the refusal named as $rule", async ({ message, rule }) => {
  const refusal = (): Response =>
    Response.json({ error: { message, type: "BadRequestError", param: null, code: HTTP_STATUS.badRequest } }, { status: HTTP_STATUS.badRequest });
  const { error, receipts } = await driveRefusedChat(
    { wire: WIRE.openaiCompat, api: "chat-completions" },
    { providerId: VLLM_PROVIDER_ID, refusal, asksSleep: true, tools: [TOOL] },
  );
  const violation: WireSchemaViolation = { kind: "vendor-refused", mode: "guided-decoding", rule };
  expect(error).toMatchObject({ kind: "invalid", retryable: false, detail: SCHEMA_REJECTED_DETAIL, violations: [violation] });
  const named = receipts.filter((line) => line.includes(`"event":"${PROVIDER_SCHEMA_REJECTED_EVENT}"`));
  expect(named).toHaveLength(1);
  expect(named[0]).toContain(`"rule":"${rule}"`);
  expect(nonEmpty(receipts).some((line) => line.includes(`"event":"${PROVIDER_SCHEMA_REJECTION_UNMAPPED_EVENT}"`))).toBe(false);
});
