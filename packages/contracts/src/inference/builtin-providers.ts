// The SHIPPED provider rows: data in the one schema (`providerDefSchema`), checked at `tsc` through `satisfies` and
// parsed once at module load in `providers.ts`. Most rows are `wire: openai-compat` plus a `features` block and need no
// code: adding a provider is a row here, never a `Record` entry.

import type { ChatDeltaKey } from "./features.ts";
import { CHAT_DELTA_KEY, DEFAULT_SLEEPING_KEY, EFFORT_SPELLING, OUTPUT_CAP_FIELD, RERANK_REQUEST, THINKING_OFF_SPELLING } from "./features.ts";
import {
  CUSTOM_OPENAI_PROVIDER_ID,
  LITEROUTER_PROVIDER_ID,
  NANOGPT_PROVIDER_ID,
  OPENAI_PROVIDER_ID,
  OPENROUTER_PROVIDER_ID,
  VLLM_PROVIDER_ID,
} from "./provider-id.ts";
import type { ProviderDefInput } from "./provider-schema.ts";
import { DIALECT } from "./provider-schema.ts";
import type { Task } from "./tasks.ts";
import type { ServerDiagnostics } from "./wires.ts";
import { WIRE } from "./wires.ts";

// A shipped row states the protocol its server is probed by, never leaving it to the wires its routes speak.
type StatedProtocolRow = ProviderDefInput & { readonly features: { readonly diagnostics: ServerDiagnostics } };

/** The service tier an OpenAI reply reports when the standard price applies. */
const OPENAI_STANDARD_TIER = "default";

/** The service tier an Anthropic or Gemini reply reports when the standard price applies. */
const STANDARD_TIER = "standard";

/** What a chat-completions server serves as text: the set most rows state, so a task added to it is one edit. */
const TEXT_TASKS = ["chat", "summarize", "structured", "buddy"] satisfies Task[];

/** The path the OpenAI-shaped rerank routes share. */
const RERANK_PATH = "/rerank";

/** OpenRouter's credits route: any key reads it, so it is the credit read and the key check both. */
const CREDITS_PATH = "/api/v1/credits";

/** vLLM's reasoning delta fields, read in order: a `reasoning_content`-only read drops every reasoning token. Typed by the
 *  delta-key vocabulary, where the feature itself takes any spelling a user declares. */
const VLLM_REASONING_KEYS: ChatDeltaKey[] = [CHAT_DELTA_KEY.reasoning, CHAT_DELTA_KEY.reasoningContent];

export const BUILTIN_PROVIDER_ROWS = [
  {
    id: "google",
    label: "Google Gemini",
    auth: "apiKey",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    // A 403 judges the key only when its body names the key: the wire's own rule, `classifyHttpAnswer` in
    // packages/inference/src/backends/http/error-classify.ts, so no `features` key states it.
    // The model list is the native `GET /v1beta/models`, which names every model both routes serve.
    features: { diagnostics: "google", catalogReader: "google" },
    // The native route leads, and Gemini states it as its native api, so auto keeps a turn both routes carry there; the
    // OpenAI-compatible layer serves a pinned connection and a turn native cannot carry whole. Per-model facts for each
    // route live in `curated/google.ts` (docs/law/model-matrix-google-gemini.md).
    routes: [
      {
        wire: WIRE.googleGenerativeAi,
        apis: ["google-generative-ai"],
        // The curated prices are the standard tier's (Flex bills at half of it, Priority above), so a turn another tier
        // served warns that its cost is recorded at the standard rate.
        features: { structuredMode: "gemini-schema", serviceTierStandard: STANDARD_TIER },
      },
      {
        // https://aistudio.google.com/docs/openai: `POST /v1beta/openai/chat/completions` with a bearer key.
        wire: WIRE.openaiCompat,
        dialect: DIALECT.openaiCompatible,
        apis: ["chat-completions"],
        path: "/v1beta/openai",
        serves: TEXT_TASKS,
        features: {
          structuredMode: "hosted-common",
          // The layer continues a trailing assistant row as native Gemini does, and answers 400 on a model that takes no
          // prefill (docs/law/model-matrix-google-gemini.md, Turns and roles), so the turn is refused before the send.
          prefill: "native",
          // The layer reads `reasoning_effort` and maps it onto the model's thinking level, and `none` is its off where
          // the model has one (docs/law/model-matrix-google-gemini.md, Thinking).
          effort: EFFORT_SPELLING.reasoningEffort,
          thinkingOff: THINKING_OFF_SPELLING.reasoningEffort,
          // No probe shows the layer honouring the chat-completions `verbosity` field, so a stated level drops by name
          // here as it does on the native route, and a verbosity setting never moves a Gemini turn off its native wire.
          verbosityField: false,
        },
      },
    ],
    catalog: "url",
    metered: true,
    docsUrl: "https://aistudio.google.com/docs",
  },
  {
    id: OPENROUTER_PROVIDER_ID,
    label: "OpenRouter",
    auth: "apiKey",
    baseUrl: "https://openrouter.ai/api/v1",
    // The server's own facts, the same on every route.
    features: {
      diagnostics: "openai",
      rerankPath: RERANK_PATH,
      rerankRequest: RERANK_REQUEST.textQueryImageDocuments,
      // The facts read OpenRouter's own shared catalog (https://openrouter.ai/docs/api-reference/list-available-models).
      catalogReader: "openrouter",
      // https://openrouter.ai/docs/guides/features/response-caching: replay is asked and reported in headers.
      responseReplay: "openrouter-headers",
      // https://openrouter.ai/docs/api-reference/get-credits. Any key reads it, so it is the key check too.
      creditsPath: CREDITS_PATH,
      creditsReply: "openrouter",
      keyCheckPath: CREDITS_PATH,
      // https://openrouter.ai/docs/api-reference/errors: 403 is a guardrail, budget, moderation or permission block, and
      // 401 is the bad key.
      forbiddenIsNotCredentialVerdict: true,
      // https://openrouter.ai/docs/api-reference/overview: `debug.echo_upstream_body` returns the upstream request.
      upstreamEcho: "openrouter-debug",
    },
    // Every text model serves all three protocols, and each takes the routing fields, the `models` fallback and reports
    // its billed cost (D288). Auto sends a turn every route carries whole on the model's native api (Claude on Messages,
    // GPT on Responses), and row order decides the rest.
    routes: [
      {
        wire: WIRE.openaiCompat,
        dialect: DIALECT.openrouter,
        apis: ["chat-completions"],
        // The whole wire set. `rerank` rides the wire's plain-POST arm: OpenRouter answers `POST /rerank` with
        // the same `{ results: [{ index, relevance_score }] }` shape vLLM does, but takes its own request body
        // (https://openrouter.ai/docs/api-reference/rerank: a string query, documents as strings or `{ text, image }`).
        features: {
          // The adapter drops strict tool flags; response-format strictness is independent.
          structuredMode: "strict-compatible",
          strictJson: "never",
          // https://openrouter.ai/docs/features/provider-routing: the body's `provider` object.
          upstreamRouting: "openrouter-provider",
          // https://openrouter.ai/docs/use-cases/reasoning-tokens: the nested `reasoning` block.
          reasoningChannel: "openrouter-block",
          // The route runs on the compatible package, whose body hook carries every sampler and the user's whole body (D311).
          samplerCarriage: "body",
          mergesExtras: true,
          // https://openrouter.ai/docs/features/message-transforms: the `middle-out` transform.
          contextCompression: true,
          // https://openrouter.ai/docs/guides/overview/multimodal/image-generation: images come from a chat completion.
          images: "chat-modalities",
          imageSpelling: "openrouter",
        },
      },
      {
        // https://openrouter.ai/docs/api-reference/responses-api/overview: `POST /api/v1/responses`.
        wire: WIRE.openaiCompat,
        dialect: DIALECT.openrouter,
        apis: ["responses"],
        serves: TEXT_TASKS,
        features: {
          effort: EFFORT_SPELLING.reasoningEffort,
          upstreamRouting: "openrouter-provider",
          // The OpenAPI `responses` request takes `top_k`, both penalties and `stop` beside `temperature` and `top_p`; a
          // live call echoed both penalties, and a Claude call stopped at its `stop` word (docs/law/openrouter-api-surface.md).
          samplerCarriage: "options-with-body-penalties",
          // Every OpenRouter inference route takes `plugins` (docs/law/openrouter-api-surface.md), the `middle-out`
          // transform among them.
          contextCompression: true,
          // A Claude upstream streams its thinking as raw `response.reasoning_text.delta/done` frames, never the summary
          // spelling (docs/law/openrouter-api-surface.md, Responses route); an OpenAI upstream's summary frames still pass.
          responsesReasoningStream: "text",
        },
      },
      {
        // https://openrouter.ai/docs/api-reference/messages: `POST /api/v1/messages`, so the wire's `/v1/messages` dials
        // under the origin's `/api`.
        wire: WIRE.anthropicMessages,
        apis: ["anthropic-messages"],
        path: "/api",
        serves: TEXT_TASKS,
        // Every OpenRouter inference route takes `plugins` (docs/law/openrouter-api-surface.md), the `middle-out`
        // transform among them. The route serves every text model, not Claude alone, and takes `temperature` beside
        // `top_p` for each, a Claude id that refuses the pair included: the router drops `top_p` upstream itself, as the
        // chat-completions echo shows (docs/law/openrouter-api-surface.md, Messages route). So it carries the protocol's
        // samplers without the Messages API's own one-or-the-other rule.
        features: { upstreamRouting: "openrouter-provider", contextCompression: true, samplerCarriage: "options-with-top-k-without-penalties" },
      },
    ],
    catalog: "url",
    metered: true,
    docsUrl: "https://openrouter.ai/docs",
  },
  {
    id: "anthropic",
    label: "Anthropic",
    wire: WIRE.anthropicMessages,
    auth: "apiKey",
    baseUrl: "https://api.anthropic.com",
    apis: ["anthropic-messages"],
    // https://platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools: a tool's `input_examples` slot.
    // The curated prices are the standard tier's, so a turn a priced tier served warns that its cost is recorded at it.
    features: {
      diagnostics: "anthropic",
      catalogReader: "anthropic",
      structuredMode: "anthropic-format",
      toolInputExamples: true,
      serviceTierStandard: STANDARD_TIER,
    },
    catalog: "url",
    metered: true,
    docsUrl: "https://platform.claude.com/docs/en/home",
  },
  {
    id: "claude-sub",
    label: "Claude subscription",
    wire: WIRE.agentSdk,
    auth: "oauthToken",
    apis: ["agent-sdk"],
    // Each utility call is its own Claude subprocess, so the fan-out stays below the wire default.
    features: { diagnostics: "agent-sdk", structuredMode: "anthropic-format", concurrency: { summarize: 4 } },
    catalog: "url",
    metered: false,
    docsUrl: "https://code.claude.com/docs/en/overview",
  },
  {
    // The same bundled runtime, authorized by an Anthropic API key instead of the subscription token, and billed per
    // request (D372).
    id: "claude-api",
    label: "Claude Agent SDK (API key)",
    wire: WIRE.agentSdk,
    auth: "apiKey",
    apis: ["agent-sdk"],
    features: { diagnostics: "agent-sdk", structuredMode: "anthropic-format", concurrency: { summarize: 4 } },
    catalog: "url",
    metered: true,
    docsUrl: "https://code.claude.com/docs/en/agent-sdk/overview",
  },
  {
    id: OPENAI_PROVIDER_ID,
    label: "OpenAI",
    auth: "apiKey",
    baseUrl: "https://api.openai.com/v1",
    // All inputs of one embeddings request together are at most 300,000 tokens; past that the whole request answers
    // 400 `max_tokens_per_request` (docs/law/openai-api-surface-replies.md, Embeddings).
    features: { diagnostics: "openai", modelInfoApi: "openai", embedBatch: { maxTokens: 300_000 } },
    catalog: "url",
    metered: true,
    docsUrl: "https://platform.openai.com/docs",
    // Each route states `serviceTierStandard`: the curated prices are the standard tier's, which a reply reports as
    // `default` (docs/law/openai-api-surface-replies.md, Service tiers), so a turn on flex or priority warns that its cost is
    // recorded at that rate.
    // Two routes on one server and one key. Chat is what most frontends use; `/responses` is where the 6.x models
    // put tool calling (the chat cells strike it for them), so a task that needs tools has a route to reach instead
    // of reading as "this model cannot call tools".
    routes: [
      {
        wire: WIRE.openaiCompat,
        dialect: DIALECT.openai,
        apis: ["chat-completions"],
        serves: [...TEXT_TASKS, "embed", "generateImage"],
        features: {
          effort: EFFORT_SPELLING.reasoningEffort,
          // gpt-5.x / o-series reject the SDK's `max_tokens` (docs/law/openai-api-surface.md, Chat Completions request).
          outputCapField: OUTPUT_CAP_FIELD.maxCompletionTokens,
          images: "images-api",
          strictJson: "declared-only",
          structuredMode: "strict-compatible",
          serviceTierStandard: OPENAI_STANDARD_TIER,
        },
      },
      {
        wire: WIRE.openaiCompat,
        dialect: DIALECT.openai,
        apis: ["responses"],
        serves: TEXT_TASKS,
        // Only the spelling this route's body builder reads. The output cap and the strict-JSON mode are the CHAT
        // route's: `/responses` builds its own body, so a chat field stated here would be a fact nothing reads. A
        // reasoning item comes back encrypted on request and rides a later stateless input
        // (https://developers.openai.com/api/docs/guides/reasoning: reasoning items "include an encrypted_content property
        // … that you can pass to future calls").
        // `reasoning.effort` takes `max` here on the models that list it; Chat lists `xhigh` as its top and refuses
        // `max` (docs/law/model-matrix-openai-2.md probes resp-effort-max-gpt-6-luna and chat-effort-max-gpt-6-luna).
        features: {
          effort: EFFORT_SPELLING.reasoningEffort,
          reasoningItemReplay: "encrypted-content",
          effortMaxLiteral: true,
          serviceTierStandard: OPENAI_STANDARD_TIER,
        },
      },
    ],
  },
  {
    id: NANOGPT_PROVIDER_ID,
    label: "NanoGPT",
    wire: WIRE.openaiCompat,
    dialect: DIALECT.openaiCompatible,
    auth: "apiKey",
    // The direct API host: the website host, nano-gpt.com, caps a request body near 4.5 MB and can list another
    // catalog during a rollout (NanoGPT's API Hosts page).
    baseUrl: "https://api.nano-gpt.com/api/v1",
    apis: ["chat-completions"],
    // Embedding and rerank models sit in their own lists beside the models list, which the reader reads as their kinds.
    serves: [...TEXT_TASKS, "embed", "imageEmbed", "rerank"],
    features: {
      diagnostics: "openai",
      effort: EFFORT_SPELLING.reasoningEffort,
      modelInfoApi: "nanogpt",
      // The Rerank page: `POST /api/v1/rerank` answers `{ results: [{ index, relevance_score }] }`. It takes a string query
      // and string documents and rejects any other field (`docs/law/nanogpt-api-surface-replies.md`), so no instruction rides.
      rerankPath: RERANK_PATH,
      rerankRequest: RERANK_REQUEST.textQueryImageDocuments,
      // The embeddings route takes image items in `input`, in a form that differs by model; the docs give none, so
      // only a model whose curated row states its `imageItem` embeds an image (`docs/law/nanogpt-api-surface.md`).
      imageEmbedApi: "embedding-items",
      // The chat-completion page spells the Mirostat switch `mirostat_mode`.
      samplerKeys: { mirostatMode: "mirostat_mode" },
      // The models list answers without a key, so the key check reads the personalized list, which answers 200 to
      // a good key and 401 to a wrong or missing one (NanoGPT's Personalized Models page; seen live).
      keyCheckPath: "/api/personalized/v1/models",
      // NanoGPT's Error Handling page: 401 is a missing or wrong key, while 403 is "authenticated but not
      // permitted", a model or feature the account may not use; its key codes sit on 401 (Feedback, OAuth PKCE pages).
      forbiddenIsNotCredentialVerdict: true,
    },
    catalog: "url",
    metered: true,
    docsUrl: "https://docs.nano-gpt.com",
  },
  {
    id: LITEROUTER_PROVIDER_ID,
    label: "LiteRouter",
    auth: "apiKey",
    baseUrl: "https://api.literouter.com/v1",
    features: {
      diagnostics: "openai",
      // The list is the OpenAI-shaped `GET /v1/models`, whichever route leads.
      catalogReader: "openai-models",
      modelInfoApi: "literouter",
      // A 403 is a refusal, not a key verdict: measured live, a misspelled model answered 403 "[LiteRouter] Model '…' is
      // not available or misspelled" and the plan cooldown 403 "[LiteRouter] Rate limit exceeded for your tier (7
      // seconds between messages)…". A bad key answers 401 (LiteRouter's Errors page).
      forbiddenIsNotCredentialVerdict: true,
      // A turn whose reasoning used up the output cap answers 502 (`docs/law/model-matrix-open-families-2.md`, Probe log).
      errorSpellings: ["literouter-memory-notice", "literouter-reasoning-cap"],
    },
    // Every route answers every model, but only a route the list marks `supported` serves it natively; the others
    // translate, and a Claude id translated off Messages loses its thinking blocks. So Messages, Responses and Gemini are
    // list-gated, and auto sends a turn every offered route carries on the model's native api, else in this order. Both
    // `x-api-key` and a bearer key answer on Messages and Gemini (`docs/law/literouter-api-surface.md`, Probe log).
    routes: [
      {
        wire: WIRE.anthropicMessages,
        apis: ["anthropic-messages"],
        serves: TEXT_TASKS,
        features: { listGated: true },
      },
      {
        wire: WIRE.openaiCompat,
        dialect: DIALECT.openaiCompatible,
        apis: ["chat-completions"],
        // Image models answer on a separate host ({@link BUILTIN_IMAGE_BASE_URLS}), and the docs name no embedding route.
        serves: [...TEXT_TASKS, "generateImage"],
        features: {
          effort: EFFORT_SPELLING.reasoningEffort,
          // The image host's OpenAI-format `POST /v1/images/generations` (Image Generation page): one `b64_json` image back.
          images: "images-api",
        },
      },
      {
        wire: WIRE.openaiCompat,
        dialect: DIALECT.openaiCompatible,
        apis: ["responses"],
        serves: TEXT_TASKS,
        features: { listGated: true },
      },
      {
        // `POST /v1beta/models/{model}:generateContent`, under the origin.
        wire: WIRE.googleGenerativeAi,
        apis: ["google-generative-ai"],
        path: "/v1beta",
        serves: TEXT_TASKS,
        features: { listGated: true },
      },
    ],
    catalog: "url",
    metered: true,
    docsUrl: "https://docs.literouter.com",
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    auth: "apiKey",
    // The documented base (api-docs.deepseek.com, no `/v1`). The OpenAI-shaped routes dial `/v1/...` under it by the
    // transports' version convention; those forms answer though the docs print the bare paths.
    baseUrl: "https://api.deepseek.com",
    // A document reaches the model only as the `file_id` of a parsed upload, on every route (guides/document_parsing).
    // Parsing bills per page at upload, $0.225 per 1,000 pages (quick_start/pricing); text-only recognition, because
    // the figures `rich_layout_recognition` adds bill as image input on every later turn.
    features: {
      diagnostics: "openai",
      modelInfoApi: "deepseek",
      documentUpload: { path: "/files", purpose: "text_recognition", usdPerPage: 0.000_225 },
    },
    // Four endpoints on one server, each with its own facts (docs/law/deepseek-api-surface.md). The two chat routes
    // differ by path alone: only `/beta` serves the `prefix` continue and strict tools, so a continue turn the plain
    // route refuses composes on the `/beta` route by these rows, never by code. Per-model facts live in
    // `curated/deepseek.ts`, scoped by the same route members.
    routes: [
      {
        wire: WIRE.openaiCompat,
        dialect: DIALECT.openaiCompatible,
        apis: ["chat-completions"],
        serves: TEXT_TASKS,
        features: {
          effort: EFFORT_SPELLING.reasoningEffort,
          // The wire spells our `max` itself: `/models` `effort.supported_levels` names `max` and the field accepts it
          // (`xhigh` would sit silently under it).
          effortMaxLiteral: true,
          // `reasoning_effort: "none"` IS the thinking off (Thinking Mode guide; no
          // `reasoning_content` comes back), so the effort field is the whole switch.
          thinkingOff: THINKING_OFF_SPELLING.reasoningEffort,
          // `response_format: json_schema` with `strict` is enforced here in both thinking modes (seen on
          // deepseek-flash and deepseek-v4-pro), though the chat docs list only `json_object`. Strict tools are a
          // `/beta` feature, so this route sends none.
          strictJson: "never",
          structuredMode: "strict-compatible",
          // The plain base answers 400 `prefix is only available when using beta api`.
          prefill: "uncarried",
          // `parallel_tool_calls: false` answers 200 and is ignored.
          parallelToolControl: "none",
          // A forced tool choice holds with thinking off only: under thinking chat answers 200 and ignores it, and
          // `/responses` and `/anthropic` refuse it (/api/create-message).
          forcedToolNeedsReasoningOff: true,
        },
      },
      {
        wire: WIRE.openaiCompat,
        dialect: DIALECT.openaiCompatible,
        apis: ["chat-completions"],
        path: "/beta",
        serves: TEXT_TASKS,
        features: {
          effort: EFFORT_SPELLING.reasoningEffort,
          effortMaxLiteral: true,
          thinkingOff: THINKING_OFF_SPELLING.reasoningEffort,
          // Strict tool mode is documented on `/beta` only (guides/tool_calls); its grammar is the OpenAI-shaped
          // all-required/closed/anyOf-with-null set.
          strictJson: "default-on",
          structuredMode: "strict-compatible",
          // A trailing-assistant continue is a `prefix: true` flag on the row (guides/chat_prefix_completion).
          prefill: "prefix-flag",
          parallelToolControl: "none",
          forcedToolNeedsReasoningOff: true,
        },
      },
      {
        wire: WIRE.openaiCompat,
        dialect: DIALECT.openaiCompatible,
        apis: ["responses"],
        serves: TEXT_TASKS,
        features: {
          effort: EFFORT_SPELLING.reasoningEffort,
          effortMaxLiteral: true,
          thinkingOff: THINKING_OFF_SPELLING.reasoningEffort,
          strictJson: "default-on",
          structuredMode: "strict-compatible",
          // `parallel_tool_calls` is ignored (/api/create-response).
          parallelToolControl: "none",
          forcedToolNeedsReasoningOff: true,
          // The `/responses` route streams reasoning as raw `response.reasoning_text.*` frames, which the
          // SDK's chunk union drops silently; the dialect rewrites them onto the summary spelling
          // (`responses-dialect.ts`, against deepseek-v4-pro).
          responsesReasoningStream: "text",
        },
      },
      {
        // `/anthropic/v1/messages` takes DeepSeek's own ids and a `claude-*` name alike, with `x-api-key` or a bearer;
        // `/beta/anthropic` is a 404, so this route is the plain base's alone.
        wire: WIRE.anthropicMessages,
        apis: ["anthropic-messages"],
        path: "/anthropic",
        serves: TEXT_TASKS,
        features: {
          // `disable_parallel_tool_use` is ignored (/guides/anthropic_api).
          parallelToolControl: "none",
          forcedToolNeedsReasoningOff: true,
          // DeepSeek's own ids take `top_p` beside `temperature`; only a Claude id under the SDK withholds it.
          samplerCarriage: "options-with-top-k-without-penalties",
        },
      },
    ],
    catalog: "url",
    metered: true,
    docsUrl: "https://api-docs.deepseek.com",
  },
  {
    id: VLLM_PROVIDER_ID,
    label: "vLLM",
    auth: "endpoint",
    features: {
      diagnostics: "openai",
      // A vLLM server is often put behind llama-swap, which lists its models under `owned_by: "llama-swap"` and leaves
      // the window out. Probing names the proxy, and the resolver then reads the model's own server at its upstream for
      // the window it really runs, instead of falling back to the guessed one.
      detectServer: true,
      sleep: {
        isSleepingPath: "/is_sleeping",
        wakePath: "/wake_up",
        sleepingKey: DEFAULT_SLEEPING_KEY,
      },
      rerankPath: RERANK_PATH,
      rerankRequest: RERANK_REQUEST.scoreParams,
      imageEmbedApi: "vllm-messages",
      // vLLM renders the chat template server-side and hands its exception back.
      errorSpellings: ["chat-template-roles"],
    },
    // Every chat protocol the server speaks for one model: `/v1/chat/completions`, `/v1/responses` and `/v1/messages`
    // (vllm `entrypoints/openai/chat_completion/api_router.py` and `entrypoints/openai/responses/api_router.py` at
    // 19d5513c311412275c2e054e2ed4221a8f93c1a1).
    routes: [
      {
        wire: WIRE.openaiCompat,
        dialect: DIALECT.openaiCompatible,
        apis: ["chat-completions"],
        features: {
          prefill: "continue-final-message",
          strictJson: "default-on",
          structuredMode: "guided-decoding",
          effort: EFFORT_SPELLING.reasoningEffort,
          reasoningKeys: VLLM_REASONING_KEYS,
          prefillSuppressesThinking: true,
          // chat_completion/protocol.py: the phrase ban is `bad_words`; `/tokenize` and `thinking_token_budget`.
          // The tokenize endpoint is per ROUTE: this body carries the word-keyed bias, the responses arms do not.
          tokenizeApi: "vllm",
          samplerKeys: { bannedStrings: "bad_words" },
          bannedStringsSpelling: "vllm-bad-words",
          reasoningBudgetField: "thinking_token_budget",
          thinkingOff: THINKING_OFF_SPELLING.chatTemplateKwargs,
        },
      },
      {
        wire: WIRE.openaiCompat,
        dialect: DIALECT.openaiCompatible,
        apis: ["responses"],
        // `/v1/responses` generates only; embeddings, rerank and images stay on the chat route's server endpoints.
        serves: TEXT_TASKS,
        features: {
          // As on the DeepSeek row: the `/responses` arm reads the effort spelling and its `none` switch, the
          // strict tool mode, the structured vehicle and the budget field, so a `responses` pin keeps them.
          strictJson: "default-on",
          structuredMode: "guided-decoding",
          effort: EFFORT_SPELLING.reasoningEffort,
          thinkingOff: THINKING_OFF_SPELLING.chatTemplateKwargs,
          reasoningBudgetField: "thinking_token_budget",
          // `/responses` streams reasoning as raw `response.reasoning_text.delta/done` frames on both its simple and
          // Harmony paths (`entrypoints/openai/responses/streaming_events.py`), never a `reasoning_summary_*` event;
          // the dialect rewrites that spelling onto the summary one the SDK folds (`responses-dialect.ts`).
          responsesReasoningStream: "text",
        },
      },
      {
        // `POST /v1/messages` (vllm `entrypoints/anthropic/api_router.py` at 19d5513c311412275c2e054e2ed4221a8f93c1a1). Its
        // request reads `output_config.format`, `thinking`, `tool_choice` and `top_k` (`entrypoints/anthropic/protocol.py`):
        // `serving.py` `_convert_tool_choice` maps every form and `disable_parallel_tool_use`, and `_handle_thinking` maps an
        // enabled block's budget and a disabled block's off, so the protocol's own defaults hold but two. The chat request
        // it builds has no `continue_final_message`, so a trailing assistant row is answered, not continued; and nothing
        // refuses a forced choice beside manual thinking, as the vendor does.
        wire: WIRE.anthropicMessages,
        apis: ["anthropic-messages"],
        serves: TEXT_TASKS,
        features: { prefill: "uncarried", forcedToolRefusedByManualThinking: false, samplerCarriage: "options-with-top-k-without-penalties" },
      },
    ],
    catalog: "url",
    metered: false,
    docsUrl: "https://docs.vllm.ai",
  },
  {
    id: "lm-studio",
    label: "LM Studio",
    auth: "endpoint",
    features: {
      diagnostics: "openai",
      // A connection's LM Studio row is often the server behind llama-swap, whose list leaves the window out: the
      // proxy's `/v1/models` is OpenAI-shaped. Probing names the proxy, and the resolver reads the model's own
      // `/api/v0/models` at its upstream for the window and kind it states.
      detectServer: true,
      modelInfoApi: "lm-studio",
      errorSpellings: ["chat-template-roles"],
    },
    // LM Studio is closed source, so its API changelog is the source: `POST /v1/responses` since 0.3.29 and
    // `POST /v1/messages` since 0.4.1 (https://lmstudio.ai/docs/developer/api-changelog).
    routes: [
      {
        wire: WIRE.openaiCompat,
        dialect: DIALECT.openaiCompatible,
        apis: ["chat-completions"],
        features: {
          prefill: "none",
          samplerKeys: { repetitionPenalty: "repeat_penalty" },
          structuredMode: "hosted-common",
        },
      },
      {
        // https://lmstudio.ai/docs/developer/openai-compat/responses (LM Studio 0.3.29). The page names `reasoning.effort`
        // and no schema field, so a structured turn rides the tool carrier here.
        wire: WIRE.openaiCompat,
        dialect: DIALECT.openaiCompatible,
        apis: ["responses"],
        serves: TEXT_TASKS,
        features: { structuredCarrier: "none" },
      },
      {
        // https://lmstudio.ai/docs/developer/anthropic-compat/messages (LM Studio 0.4.1). The page names no
        // `output_config.format`, so a structured turn rides the tool carrier here, and no prefill, so a trailing assistant
        // row is not stated as continued. Its tools example sends `tool_choice: {"type": "any"}`, the one form it names; it
        // names no parallel switch and no `thinking` or effort field, so none is stated as reaching the model.
        wire: WIRE.anthropicMessages,
        apis: ["anthropic-messages"],
        serves: TEXT_TASKS,
        features: {
          structuredCarrier: "none",
          prefill: "uncarried",
          toolChoiceForms: ["required"],
          parallelToolControl: "none",
          thinkingReads: [],
          samplerCarriage: "options-with-top-k-without-penalties",
        },
      },
    ],
    catalog: "url",
    metered: false,
    docsUrl: "https://lmstudio.ai/docs",
  },
  {
    id: "ollama",
    label: "Ollama",
    auth: "endpoint",
    features: {
      diagnostics: "openai",
      // A connection's ollama row is often the server behind llama-swap, whose list leaves the window out. Probing
      // names the proxy, and the resolver reads the model's own `/api/show` at its upstream for the `num_ctx` it
      // really runs instead of the row's guess.
      detectServer: true,
      modelInfoApi: "ollama",
      errorSpellings: ["chat-template-roles"],
    },
    // `server/routes.go` registers `POST /v1/chat/completions`, `/v1/responses` and `/v1/messages`, each through its own
    // middleware into the one chat handler (ollama 5823000cfc7ce4f4d30b291503eeedd0441a9510).
    routes: [
      {
        wire: WIRE.openaiCompat,
        dialect: DIALECT.openaiCompatible,
        apis: ["chat-completions"],
        features: {
          prefill: "none",
          // Ollama reads `reasoning_effort` as `think` on both chat routes (off for `none`); with no `think` a
          // thinking model thinks, so the effort field is also the template switch.
          effort: EFFORT_SPELLING.reasoningEffort,
          thinkingOff: THINKING_OFF_SPELLING.reasoningEffort,
          nativeChat: "ollama",
          structuredMode: "gbnf",
          // `openai.go` ChatCompletionRequest has no `tool_choice` or `parallel_tool_calls` field and `/api/chat` has
          // neither, so no forced form and no switch reaches the model (`OLLAMA_TOOL_CHOICE` in
          // packages/inference/src/catalog/readers/ollama.ts); stated here so it holds before the server's model-info read
          // has answered.
          toolChoiceForms: [],
          parallelToolControl: "none",
          // The `/api/chat` `options` spelling (api/types.go `Options`).
          samplerKeys: { repetitionPenalty: "repeat_penalty" },
        },
      },
      {
        // `openai/responses.go` turns `reasoning.effort` into `think` and a `text.format` json_schema into the chat
        // request's grammar `format`, at the same revision.
        wire: WIRE.openaiCompat,
        dialect: DIALECT.openaiCompatible,
        apis: ["responses"],
        serves: TEXT_TASKS,
        // `openai/responses.go` ResponsesRequest carries no `tool_choice` or `parallel_tool_calls` either.
        features: { thinkingOff: THINKING_OFF_SPELLING.reasoningEffort, structuredMode: "gbnf", toolChoiceForms: [], parallelToolControl: "none" },
      },
      {
        // `anthropic/anthropic.go` `FromMessagesRequest` reads `thinking` and `top_k`; its `output_config` holds only
        // `effort`, so a structured turn rides the tool carrier here. It parses `tool_choice` and never reads it, so no
        // forced form and no parallel switch reaches the model. An enabled block turns `think` on without its budget, a
        // disabled one turns it off, and with no block the effort becomes `think`.
        wire: WIRE.anthropicMessages,
        apis: ["anthropic-messages"],
        serves: TEXT_TASKS,
        features: {
          structuredCarrier: "none",
          toolChoiceForms: [],
          parallelToolControl: "none",
          thinkingReads: ["off", "effort"],
          forcedToolRefusedByManualThinking: false,
          samplerCarriage: "options-with-top-k-without-penalties",
        },
      },
    ],
    catalog: "url",
    metered: false,
    docsUrl: "https://docs.ollama.com",
  },
  {
    id: "llama-cpp",
    label: "llama.cpp server",
    auth: "endpoint",
    // The reader states tools from `/props` `chat_template_caps`, which the server reports even under
    // `--no-jinja` while refusing `tools[]` with "tools param requires --jinja flag"; the row states that spelling, so
    // the backend maps the refusal to a readable error, and the user overrides tool calls to no under Advanced.
    features: {
      diagnostics: "openai",
      // A llama.cpp server is often put behind llama-swap, whose list stamps the models as its own and leaves the
      // window out. Probing names the proxy, and the resolver reads the model's own `/props` at its upstream for the
      // window, the template's tool support and the structured-output floor it really runs.
      detectServer: true,
      modelInfoApi: "llama-cpp",
      errorSpellings: ["llama-cpp-jinja", "chat-template-roles"],
      // server.cpp registers `/rerank` and `/v1/rerank` alike, so the path joins under a root or a `/v1` base URL;
      // the server refuses it unless launched with `--reranking`, and the resolver only routes a rerank-kind model. Its
      // Jina form takes a string or `{ text, image }` per side and names no instruction field (llama.cpp server README,
      // POST `/reranking`); OpenRouter's body is that form with a text query.
      rerankPath: RERANK_PATH,
      rerankRequest: RERANK_REQUEST.textQueryImageDocuments,
    },
    // `tools/server/server.cpp` registers `POST /v1/chat/completions`, `/v1/responses` and `/v1/messages`
    // (llama.cpp 2ed8d0971bdc7b488dd58d21fd6ce1a0dc2b5737). Both other protocols convert to the chat body
    // (`server-chat.cpp`), so they reach the same template.
    routes: [
      {
        wire: WIRE.openaiCompat,
        dialect: DIALECT.openaiCompatible,
        apis: ["chat-completions"],
        features: {
          prefill: "none",
          samplerKeys: { repetitionPenalty: "repeat_penalty" },
          samplerOrderSpelling: "llama-cpp",
          bannedStringsSpelling: "logit-bias-ban",
          tokenizeApi: "llama-cpp",
          // server-common.cpp reads `reasoning_budget_tokens` or this alias on the chat route.
          reasoningBudgetField: "thinking_budget_tokens",
          thinkingOff: THINKING_OFF_SPELLING.chatTemplateKwargs,
          structuredMode: "gbnf",
        },
      },
      {
        // `server-chat.cpp` maps `text.format` onto the chat body's `response_format`, so the grammar is the chat route's.
        wire: WIRE.openaiCompat,
        dialect: DIALECT.openaiCompatible,
        apis: ["responses"],
        serves: TEXT_TASKS,
        features: { structuredMode: "gbnf" },
      },
      {
        // `server_chat_convert_anthropic_to_oai` carries `thinking.budget_tokens`, `top_k` and `chat_template_kwargs`
        // onto the chat body, and of `output_config` only `effort`, so a structured turn rides the tool carrier here. It
        // maps `tool_choice` `auto` as itself and `any` and a named tool both to `required`, drops `none` and
        // `disable_parallel_tool_use`, and reads no disabled `thinking` block.
        wire: WIRE.anthropicMessages,
        apis: ["anthropic-messages"],
        serves: TEXT_TASKS,
        features: {
          structuredCarrier: "none",
          toolChoiceForms: ["required"],
          parallelToolControl: "none",
          thinkingReads: ["budget", "effort"],
          forcedToolRefusedByManualThinking: false,
          samplerCarriage: "options-with-top-k-without-penalties",
        },
      },
    ],
    catalog: "url",
    metered: false,
    docsUrl: "https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md",
  },
  {
    id: "koboldcpp",
    label: "KoboldCpp",
    auth: "endpoint",
    features: {
      diagnostics: "openai",
      // A KoboldCpp server is often put behind llama-swap, whose list leaves the window out. Probing names the proxy
      // (KoboldCpp's `/api/extra/version` answers first), and the resolver reads the model's own `n_ctx` at its
      // upstream instead of the row's guess.
      detectServer: true,
      modelInfoApi: "koboldcpp",
      errorSpellings: ["chat-template-roles"],
    },
    // koboldcpp.py's POST dispatch answers `/v1/chat/completions`, `/v1/responses` (api format 8, oai-responses) and
    // `/v1/messages` (format 9, anthropic-messages) (koboldcpp 070417166e8aaf61eb3b9a73c84b3e7d0269e486, after v1.126.1).
    routes: [
      {
        wire: WIRE.openaiCompat,
        dialect: DIALECT.openaiCompatible,
        apis: ["chat-completions"],
        features: {
          prefill: "none",
          // The OpenAI route overwrites `mirostat` with `mirostat_mode` (koboldcpp.py).
          samplerKeys: {
            typicalP: "typical",
            topNSigma: "nsigma",
            repetitionPenaltyRange: "rep_pen_range",
            mirostatMode: "mirostat_mode",
            banEos: "ban_eos_token",
          },
          // transform_genparams keeps the largest of the three penalty spellings, a missing one counting as 1.
          samplerAliases: { repetitionPenalty: ["rep_pen", "repeat_penalty"] },
          samplerOrderSpelling: "koboldcpp",
          tokenizeApi: "koboldcpp",
          reasoningBudgetField: "thinking_budget_tokens",
          // koboldcpp.py transform_genparams merges `chat_template_kwargs` into the template's under `--jinja`.
          thinkingOff: THINKING_OFF_SPELLING.chatTemplateKwargs,
          structuredMode: "gbnf",
        },
      },
      {
        // `transform_genparams` rebuilds a Responses request as a chat one from `input`, `instructions`,
        // `max_output_tokens` and `tools` alone: `reasoning.effort` and `text.format` are not read.
        wire: WIRE.openaiCompat,
        dialect: DIALECT.openaiCompatible,
        apis: ["responses"],
        serves: TEXT_TASKS,
        features: { effort: EFFORT_SPELLING.none, structuredCarrier: "none" },
      },
      {
        // The Messages request is rebuilt as a chat one from its messages, system, stop sequences and tools; no
        // `output_config` is read, so a structured turn rides the tool carrier here. Its `tool_choice` reaches the chat
        // path, where `filter_tools_for_tool_choice` honours `none` on every launch, while `required` and a named tool are
        // forced only without `--jinja`; `disable_parallel_tool_use` and `thinking` are not read.
        wire: WIRE.anthropicMessages,
        apis: ["anthropic-messages"],
        serves: TEXT_TASKS,
        features: {
          structuredCarrier: "none",
          toolChoiceForms: ["none"],
          parallelToolControl: "none",
          thinkingReads: [],
          forcedToolRefusedByManualThinking: false,
          samplerCarriage: "options-with-top-k-without-penalties",
        },
      },
    ],
    catalog: "url",
    metered: false,
    docsUrl: "https://github.com/LostRuins/koboldcpp/wiki",
  },
  {
    id: CUSTOM_OPENAI_PROVIDER_ID,
    label: "Custom OpenAI-compatible",
    wire: WIRE.openaiCompat,
    dialect: DIALECT.openaiCompatible,
    auth: "endpoint",
    apis: ["chat-completions"],
    // An endpoint row bakes nothing beyond the OpenAI chat-completions standard: the protocol defaults hold until the
    // connection declares what its server reads, or detection names the server and its own row's features apply.
    features: { diagnostics: "openai", detectServer: true, declaredTurns: true },
    catalog: "url",
    metered: false,
  },
  {
    id: "local-light",
    label: "Built-in (this device)",
    wire: WIRE.localLight,
    auth: "none",
    apis: [],
    features: { diagnostics: "none" },
    catalog: "builtin",
    metered: false,
  },
] as const satisfies readonly StatedProtocolRow[];

export type BuiltinRowId = (typeof BUILTIN_PROVIDER_ROWS)[number]["id"];

/**
 * The base URL a built-in row's image generation answers on, where its service puts images on another host than chat.
 *
 * @remarks SECURITY: the row's key is sent to this host. It lives beside the shipped rows and outside the persisted
 * provider row, so a plugin, admin or user row can never name a host that receives a key.
 */
export const BUILTIN_IMAGE_BASE_URLS = {
  google: null,
  [OPENROUTER_PROVIDER_ID]: null,
  anthropic: null,
  "claude-sub": null,
  "claude-api": null,
  [OPENAI_PROVIDER_ID]: null,
  [NANOGPT_PROVIDER_ID]: null,
  [LITEROUTER_PROVIDER_ID]: "https://image.literouter.com/v1",
  deepseek: null,
  [VLLM_PROVIDER_ID]: null,
  "lm-studio": null,
  ollama: null,
  "llama-cpp": null,
  koboldcpp: null,
  [CUSTOM_OPENAI_PROVIDER_ID]: null,
  "local-light": null,
} as const satisfies Readonly<Record<BuiltinRowId, string | null>>;

/** A typical Server URL per built-in endpoint row, shown as the field placeholder. Static pane metadata kept out of
 *  the persisted provider row, so plugin and admin rows carry none. */
export const BUILTIN_EXAMPLE_BASE_URLS = {
  google: null,
  [OPENROUTER_PROVIDER_ID]: null,
  anthropic: null,
  "claude-sub": null,
  "claude-api": null,
  [OPENAI_PROVIDER_ID]: null,
  [NANOGPT_PROVIDER_ID]: null,
  [LITEROUTER_PROVIDER_ID]: null,
  deepseek: null,
  [VLLM_PROVIDER_ID]: "http://localhost:8000",
  "lm-studio": "http://localhost:1234",
  ollama: "http://localhost:11434",
  "llama-cpp": "http://localhost:8080",
  koboldcpp: "http://localhost:5001",
  [CUSTOM_OPENAI_PROVIDER_ID]: null,
  "local-light": null,
} as const satisfies Readonly<Record<BuiltinRowId, string | null>>;
