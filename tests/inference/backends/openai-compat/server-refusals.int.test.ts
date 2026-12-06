// @subject packages/inference/src/backends/openai-compat/server-refusals.ts
// A server's error prose is re-voiced as its fix only where the server's row states that spelling
// (`features.errorSpellings`), on chat-completions and responses alike. Two servers on the openai-compat wire answer
// the same words: the one that states the spelling names the fix and is not retried; the one that does not keeps the
// shared classifier's reading. The jinja refusal answers only a turn that carries tools. Both apis also warn when a
// metered service, or a route that cannot carry it, ignores an own-server feature.
import type { ChatApi, ErrorSpelling } from "@orb/contracts/inference";
import { WARNING_CODE } from "@orb/contracts/inference";
import type { ChatTool } from "@orb/inference";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { expect, test } from "@orb/testkit/node";
import { driveChat, settledProviderError, warningCodesOf } from "../../conformance/runtime.fixtures.ts";

const TEMPLATE_WORDS = "System message must be at the beginning.";
const JINJA_WORDS = "tools param requires --jinja flag";
const TOOL: ChatTool = { type: "function", name: "lookup", description: "Look one thing up.", inputSchema: { type: "object", properties: {} } };

interface Case {
  readonly providerId: string;
  readonly api: ChatApi;
  readonly words: string;
  readonly status: number;
  readonly tools: boolean;
  /** A vLLM row asks its sleep probe before the turn, so the probe is answered awake first. */
  readonly asksSleep?: true;
  /** The spelling whose fix the failure names, or `null` when the server states no spelling for these words. */
  readonly fix: ErrorSpelling | null;
}

const CASES: readonly Case[] = [
  {
    providerId: "llama-cpp",
    api: "chat-completions",
    words: TEMPLATE_WORDS,
    status: HTTP_STATUS.internalServerError,
    tools: false,
    fix: "chat-template-roles",
  },
  { providerId: "vllm", api: "responses", words: TEMPLATE_WORDS, status: HTTP_STATUS.badRequest, tools: false, asksSleep: true, fix: "chat-template-roles" },
  { providerId: "openrouter", api: "chat-completions", words: TEMPLATE_WORDS, status: HTTP_STATUS.badRequest, tools: false, fix: null },
  { providerId: "llama-cpp", api: "chat-completions", words: JINJA_WORDS, status: HTTP_STATUS.badRequest, tools: true, fix: "llama-cpp-jinja" },
  { providerId: "vllm", api: "chat-completions", words: JINJA_WORDS, status: HTTP_STATUS.badRequest, tools: true, asksSleep: true, fix: null },
  { providerId: "llama-cpp", api: "chat-completions", words: JINJA_WORDS, status: HTTP_STATUS.badRequest, tools: false, fix: null },
];

test.for(CASES)(
  "a $providerId $api turn (tools $tools) refused with server words names its fix: $fix",
  async ({ providerId, api, words, status, tools, asksSleep, fix }) => {
    const refusal = (): Response => Response.json({ error: { message: words, type: "invalid_request_error" } }, { status });
    const { error } = await settledProviderError(() =>
      driveChat(
        { wire: "openai-compat", api },
        {
          script: { deltas: ["Hi"], stop: "stop", tokensIn: 3, tokensOut: 1 },
          providerId,
          refusals: asksSleep === true ? [(): Response => Response.json({ ["is_sleeping"]: false }), refusal] : [refusal],
          ...(tools ? { tools: [TOOL] } : {}),
        },
      ).catch((thrown: unknown) => {
        // The reply plan holds a success after the refusal; a refusal that is not retried leaves it unused, and the plan's
        // disposal reports that over the turn's own error.
        throw thrown instanceof SuppressedError ? thrown.suppressed : thrown;
      }),
    );
    if (error === null) {
      throw new Error("the refused turn settled with a reply");
    }
    expect({ kind: error.kind, retryable: error.retryable, spelling: error.detail ?? null }).toEqual({ kind: "invalid", retryable: false, spelling: fix });
  },
);

test.for([
  { providerId: "deepseek", api: "chat-completions", warned: true },
  { providerId: "deepseek", api: "responses", warned: true },
  // An own server keeps the antislop proxy only on a route whose plan builds the whole body (D359).
  { providerId: "vllm", api: "chat-completions", warned: false },
  { providerId: "vllm", api: "responses", warned: true },
] as const)("a $providerId $api turn that states an own-server feature warns that it was ignored: $warned", async ({ providerId, api, warned }) => {
  const { events } = await driveChat(
    { wire: "openai-compat", api },
    {
      script: { deltas: ["Hi"], stop: "stop", tokensIn: 3, tokensOut: 1 },
      providerId,
      declared: { kind: "generation", routes: [{ route: { wire: "openai-compat", api, path: null }, features: { antislop: true } }] },
      ...(providerId === "vllm" ? { refusals: [(): Response => Response.json({ ["is_sleeping"]: false })] } : {}),
    },
  );
  expect(warningCodesOf(events).includes(WARNING_CODE.ownServerFeaturesIgnored)).toBe(warned);
});
