// Curated capability rows — open-weight families a user serves on vLLM or another OpenAI-compatible server. DATA in ONE
// schema (`capabilityOverrideSchema`), checked at `tsc` through `satisfies` and re-parsed at load through the same zod the
// plugin/admin rows go through. File order is composition order. Adding a model is a row here + the table test.
//
// vLLM calls tools only when started with `--enable-auto-tool-choice` and the family's `--tool-call-parser`, and no
// production route states either: `/v1/models` carries no tool field, and `/server_info` answers only under
// `VLLM_SERVER_DEV_MODE`, which vLLM's security page says never to run in production. So each row states tools from
// the family and names the parser a server must run. `parallel` is claimed only where the vendor or vLLM documents it.

import type { CapabilityOverrideInput } from "@orb/contracts/inference";
import { OPENROUTER_PROVIDER_ID } from "@orb/contracts/inference";

export const openWeightRows = [
  {
    match: {
      model: "(^|/)kimi-k[2-9]",
    },
    generation: {
      tools: {
        parallel: false,
      },
    },
    evidence: {
      tier: "curated",
      dated: "2026-12-06",
      cite: "huggingface.co/moonshotai/Kimi-K2-Instruct docs/tool_call_guidance.md (tool calling on vLLM and the vendor API); platform.moonshot.ai/docs/guide/kimi-k3-tool-calling-best-practice; docs.vllm.ai/en/latest/features/tool_calling `kimi_k2` parser, moonshotai/Kimi-K2-Instruct",
    },
  },
  // A named tool under thinking is a 400. K2.6 thinks by default and turns it off with `thinking.type: disabled`, a
  // field no OpenAI-compatible route here spells, so a Custom endpoint or vLLM turn that asks for no thinking still
  // thinks: the named form is refused there. K3 and K2.7 Code always think, so theirs never holds.
  {
    match: {
      model: "(^|/)kimi-k2\\.6",
    },
    generation: {
      tools: {
        parallel: false,
        requiredChoice: false,
        namedChoice: false,
      },
    },
    evidence: {
      tier: "curated",
      dated: "2026-12-06",
      cite: "platform.moonshot.ai/docs/api/models-overview: kimi-k2.6 tool_choice 'Passing \"required\" returns an error', thinking on by default and turned off with thinking.type disabled; platform.moonshot.ai/docs/guide/use-tool-choice: 'Forcing a specific tool is currently incompatible with thinking: with thinking enabled, the request returns a 400 error'",
    },
  },
  // OpenRouter's reasoning block spells thinking off for the upstream, so there the named form holds on a turn that does
  // not reason and gives way as `auto` on one that does.
  {
    match: {
      provider: OPENROUTER_PROVIDER_ID,
      model: "(^|/)kimi-k2\\.6",
    },
    generation: {
      tools: {
        parallel: false,
        requiredChoice: false,
        namedChoice: true,
        forcedNeedsReasoningOff: true,
      },
    },
    evidence: {
      tier: "curated",
      dated: "2026-12-06",
      cite: "platform.moonshot.ai/docs/guide/use-tool-choice: a specified tool with thinking enabled returns 400; openrouter.ai/docs/guides/best-practices/reasoning-tokens: 'effort none - Disables reasoning entirely', the block an effort-none turn sends",
    },
  },
  {
    match: {
      model: "(^|/)kimi-k2\\.7",
    },
    generation: {
      tools: {
        parallel: false,
        requiredChoice: false,
        namedChoice: false,
      },
    },
    evidence: {
      tier: "curated",
      dated: "2026-12-06",
      cite: "platform.moonshot.ai/docs/api/models-overview: kimi-k2.7-code tool_choice 'Passing \"required\" returns an error', thinking always on; platform.moonshot.ai/docs/guide/use-tool-choice: a specified tool with thinking enabled returns 400",
    },
  },
  {
    match: {
      model: "(^|/)kimi-k3",
    },
    generation: {
      tools: {
        parallel: false,
        namedChoice: false,
      },
    },
    evidence: {
      tier: "curated",
      dated: "2026-12-06",
      cite: "platform.moonshot.ai/docs/api/models-overview: K3 series tool_choice auto, none, required, thinking always on; platform.moonshot.ai/docs/guide/use-tool-choice: a specified tool with thinking enabled returns 400",
    },
  },
  // A router list that states its own output cap outranks this row.
  {
    match: {
      model: "(^|/)kimi-k3",
    },
    generation: {
      output: {
        maxTokens: { min: 1, max: 1_048_576 },
      },
    },
    evidence: {
      tier: "curated",
      dated: "2026-12-06",
      cite: "platform.kimi.ai/docs/api/chat: max_completion_tokens for the K3 series 'defaults to 131072 and can be set up to 1048576'",
    },
  },
  {
    // GLM 4.5 and later, without the vision checkpoints (`glm-4.5v`), which no tool parser lists.
    match: {
      model: "(^|/)glm-(4\\.[5-9]|[5-9])(?![0-9.]*v)",
    },
    generation: {
      tools: {
        parallel: false,
      },
      maxToolDefinitions: 128,
    },
    evidence: {
      tier: "curated",
      dated: "2026-12-06",
      cite: "docs.z.ai/api-reference/llm/chat-completion: tools 'A max of 128 functions are supported'; docs.z.ai/guides/capabilities/function-calling (function calling on GLM models); docs.vllm.ai/en/latest/features/tool_calling `glm45` parser (zai-org/GLM-4.5, GLM-4.5-Air, GLM-4.6) and `glm47` parser (zai-org/GLM-4.7, GLM-4.7-Flash)",
    },
  },
  {
    match: {
      model: "(^|/)glm-[5-9](?![0-9.]*v)",
    },
    generation: {
      tools: {
        parallel: false,
        requiredChoice: false,
        namedChoice: false,
        noneChoice: false,
      },
    },
    evidence: {
      tier: "curated",
      dated: "2026-12-06",
      cite: "docs.z.ai/guides/capabilities/function-calling: 'tool_choice: Controls function calling strategy, default is auto (only supports auto)'",
    },
  },
  // Z.ai's own API takes `auto` alone for GLM 4.x too. Its ids are bare; a vLLM server's `zai-org/GLM-4.x` checkpoint
  // honours every form, so the row names only the bare spelling.
  {
    match: {
      model: "^glm-4\\.[5-9](?![0-9.]*v)",
    },
    generation: {
      tools: {
        parallel: false,
        requiredChoice: false,
        namedChoice: false,
        noneChoice: false,
      },
    },
    evidence: {
      tier: "curated",
      dated: "2026-12-06",
      cite: "docs.z.ai/api-reference/llm/chat-completion: model enum names glm-4.7, glm-4.6 and glm-4.5; tool_choice enum [auto], 'only auto is supported'",
    },
  },
  {
    match: {
      model: "(^|/)minimax-m([2-9]|[1-9][0-9])",
    },
    generation: {
      tools: {
        parallel: false,
      },
    },
    evidence: {
      tier: "curated",
      dated: "2026-12-06",
      cite: "platform.minimax.io/docs/guides text-m2-function-call (tool use with interleaved thinking); huggingface.co/MiniMaxAI/MiniMax-M2 docs/vllm_deploy_guide.md and recipes.vllm.ai MiniMax-M2: --enable-auto-tool-choice --tool-call-parser minimax_m2",
    },
  },
  {
    // Hermes 2 Pro and every later Hermes; Hermes 2 Theta takes the same format with weaker calls.
    match: {
      model: "(^|/)hermes-(2-pro|2-theta|[3-9])",
    },
    generation: {
      tools: {
        parallel: true,
      },
    },
    evidence: {
      tier: "curated",
      dated: "2026-12-06",
      cite: "huggingface.co/NousResearch/Hermes-3-Llama-3.1-8B 'Prompt Format for Function Calling': 'You may call one or more functions'; docs.vllm.ai/en/latest/features/tool_calling `hermes` parser: 'All Nous Research Hermes-series models newer than Hermes 2 Pro should be supported'",
    },
  },
] as const satisfies readonly CapabilityOverrideInput[];
