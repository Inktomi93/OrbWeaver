// The divergence register: every defect this plan already suspects, together with the value the route SHOULD state.
// This is the stage's deliverable, not a footnote — a fixture that only compares old against new certifies a bug twice,
// and the register is how a faithful copy of a mistake is caught.
//
// `old` says what the old package does TODAY. A `corrected-in-place` entry was fixed in the old package before the port
// (decision 13: the fixes land before the port so it carries one definition), so for it the register's case is "both
// packages state this" and a rebuild that re-inherits the old behaviour fails. A `still-differs` entry keeps the
// original half — old differs, and the port must not inherit it.
export interface RegisterEntry {
  /** The work item that owns the defect. Landing the fix does not retire the entry: it changes what `old` says. */
  readonly item: number;
  /** The fixture's own name: what the case drives. */
  readonly fixture: string;
  /** The value the route should state. */
  readonly expected: string;
  /** The primary source that states it. An entry with no source does not belong in this register. */
  readonly source: string;
  readonly old: { readonly kind: "corrected-in-place"; readonly why: string } | { readonly kind: "still-differs"; readonly why: string };
  /** Whether a fixture observes the difference TODAY — this harness for 4688, the stage-0 suite that landed the fix for
   *  the five corrected ones. A difference the factory owns rather than the body cannot be driven by a request at all,
   *  and saying so is the difference between a register and a wish: the item stays open until a surface states the
   *  field. */
  readonly observable: { readonly kind: "fixture" } | { readonly kind: "no-surface"; readonly why: string };
}

export const DIVERGENCE_REGISTER: readonly RegisterEntry[] = [
  {
    item: 4660,
    fixture: "a json_object-only route asked for a schema",
    expected: "the route states the structured carriers it honours, and a json-object-only route is refused a schema patch list by name",
    source: "4660's carrier rule: `schema` and `tool-forced` can write a patch list, `json-object` and `prompted` cannot",
    old: { kind: "corrected-in-place", why: "stage 0: `output.structured` is the carriers, not one boolean" },
    observable: { kind: "fixture" },
  },
  {
    item: 4663,
    fixture: "an image request carrying an aspect ratio and a seed",
    expected:
      "the imagery service states both; a route with a channel for each carries it in its body, and a route without one drops it with a warning naming the field and the value",
    source:
      "the vendors' own fields: Google's `imageConfig.aspectRatio` and `generationConfig.seed`, OpenRouter's `/images` `aspect_ratio` and `seed`, and the OpenAI images API, which the SDK reports unsupported for both",
    old: {
      kind: "corrected-in-place",
      why: "stage 0 and 4717: the image leaves reach the wire instead of arriving as undefined, the imagery service sets them, and the drop has its own code",
    },
    observable: { kind: "fixture" },
  },
  {
    item: 4675,
    fixture: "a route that states 8 of the 33 sampler knobs",
    expected: "the other 25 are absent from the capability, never a wire name with no statement behind it",
    source: "the route's own advertised parameter list",
    old: { kind: "corrected-in-place", why: "stage 0: a stated set replaces the floor whole, so an unstated knob is not a name" },
    observable: { kind: "fixture" },
  },
  {
    item: 4691,
    fixture: "an unmodelled SSE frame on any route but the DeepSeek dialect",
    expected: "the frame is mapped, or witnessed by name while the turn goes on (4727), never dropped in silence",
    source: "decision 18: no frame may be swallowed",
    old: { kind: "corrected-in-place", why: "stage 0: the stream fold maps or names a frame; it no longer drops silently" },
    observable: { kind: "fixture" },
  },
  {
    item: 4719,
    fixture: "an unknown Anthropic stream event type, content block type or delta type beside an answer",
    expected:
      "the turn completes and carries a warning naming the type and the route; it is refused only when it ended with no content, never failed as a parse error; a stream cut after unread content (an open unmodelled block or delta, or an unmodelled event that carried more than its type) is refused `invalid` naming it, never retried; a cut after a bare unmodelled event keeps its retry",
    source:
      "decision 18 as amended: an unknown frame or item type is passed over with a warning, and the turn is refused only when the unread thing was the answer",
    old: {
      kind: "corrected-in-place",
      why: "the reply screen withholds a frame the SDK's closed chunk union cannot model and records its name; the SDK used to turn it into an `error` part that failed the turn",
    },
    observable: { kind: "fixture" },
  },
  {
    item: 4727,
    fixture: "an unknown Responses frame type or Google part kind beside an answer",
    expected:
      "the turn completes and carries a warning naming the frame type or the part's keys and the route; it is refused only when it ended with no content",
    source:
      "decision 18 as amended: an unknown frame or item type is passed over with a warning, and the turn is refused only when the unread thing was the answer",
    old: {
      kind: "corrected-in-place",
      why: "the seam passes an unlisted frame type on for the raw-chunk tap to witness, and the Google parts are read into the same witness book",
    },
    observable: { kind: "fixture" },
  },
  {
    item: 4728,
    fixture: "a vendor that names many distinct unmodelled keys in one turn",
    expected: "the turn names at most a fixed number of them, and the backend's log-once memory is bounded",
    source: "the names are vendor bytes: an unbounded set or list grows for the life of the process or the turn record",
    old: { kind: "corrected-in-place", why: "the witness book and the logged set are bounded in `backends/wire/unmodelled-witness.ts`" },
    observable: { kind: "fixture" },
  },
  {
    item: 4692,
    fixture: "a Google generation the vendor blocked",
    expected: "the vendor's own refusal is reported, not an empty answer",
    source: "the vendor's blocking metadata on the response",
    old: { kind: "corrected-in-place", why: "stage 0: refusal metadata is read and named" },
    observable: { kind: "fixture" },
  },
  {
    item: 4714,
    fixture: "a Responses output item type the SDK does not model",
    expected:
      "the turn completes and carries a warning naming the item type and the route; it is refused only when it ended with no content, never resolved empty with the item dropped",
    source: "decision 18: no frame may be swallowed; the SDK's own `openaiResponsesModeledOutputItemTypes` is the modelled set",
    old: {
      kind: "corrected-in-place",
      why: "the raw-chunk tap witnesses an unlisted type by name and the empty-answer backstop refuses; the SDK's filter used to turn it into an ignored chunk",
    },
    observable: { kind: "fixture" },
  },
  {
    item: 4715,
    fixture: "a chat-completions delta.refusal, a Responses refusal frame or item part, and an unknown delta key",
    expected:
      "the turn carries a refusal event with the vendor's words and a filter finish, and an unknown delta key is witnessed by name while the turn completes (refused only with no content)",
    source: "OpenAI's streaming references: `delta.refusal` on chat completions and `response.refusal.delta` / `response.refusal.done` on Responses",
    old: { kind: "corrected-in-place", why: "a raw-chunk tap reads the refusal the SDKs strip, and a delta-key table witnesses what they would drop" },
    observable: { kind: "fixture" },
  },
  {
    item: 4716,
    fixture: "a Google turn blocked with IMAGE_PROHIBITED_CONTENT",
    expected: "chat carries a refusal event naming the reason, and image generation is refused rather than reported as returning no images",
    source:
      'Google\'s generate-content reference: FinishReason IMAGE_PROHIBITED_CONTENT, "Image generation stopped because generated images has other prohibited content"',
    old: { kind: "corrected-in-place", why: "the gate reads Google's own finish reason through a total verdict table, not the SDK's normalisation" },
    observable: { kind: "fixture" },
  },
  {
    item: 4688,
    fixture: "a tool carrying input examples on a compatible wire",
    expected: "the examples ride the tool (serialised into its description) or the turn refuses them by name",
    source: "the SDK's `addToolInputExamplesMiddleware`, which exists because the wire has no channel for them",
    old: { kind: "still-differs", why: "the tool goes out without examples and without a warning" },
    observable: { kind: "fixture" },
  },
  {
    item: 4722,
    fixture: "a tool carrying input examples on the agent-sdk wire, offered or terminal",
    expected: "the examples ride the tool's description, the one channel an in-process MCP tool has",
    source: "the SDK's `addToolInputExamplesMiddleware`, which exists because a tool channel with no examples slot has nowhere else to put them",
    old: { kind: "still-differs", why: "both mounts hand the SDK the bare description; the examples are dropped with no warning" },
    observable: { kind: "fixture" },
  },
  {
    item: 4736,
    fixture: "an OpenRouter chat-completions turn",
    expected: "the body carries neither `usage` nor `stream_options`, and the streamed turn still reports its usage",
    source:
      "OpenRouter's usage-accounting page: on Chat Completions, `usage: { include: true }` and `stream_options: { include_usage: true }` are deprecated and have no effect",
    old: { kind: "still-differs", why: "the old package sends both switches; it is frozen, and the two fields change nothing the vendor does" },
    observable: { kind: "fixture" },
  },
  {
    item: 4759,
    fixture: "a Messages or Google turn whose capability states a sampler the wire has no field for",
    expected: "the sampler is not sent and the turn names it in a `sampling_knob_dropped` warning, as `/responses` and the agent-sdk already do",
    source:
      "the Messages API and Gemini `generationConfig` request references, neither of which has a min-p field; the carriage table in `packages/inference-next/src/plan/sampling.ts` states each api's fields",
    old: {
      kind: "still-differs",
      why: "the old package hands the whole resolved sampling to the V4 options builder, which reads only the fields the V4 options model, so the sampler is lost with no warning; it is frozen",
    },
    observable: { kind: "fixture" },
  },
  {
    item: 4759,
    fixture: "a forced tool round on a connection with an empty tool list",
    expected:
      "the turn is refused naming the choice that has no tool to call; a choice that forces nothing (`auto`, `none`) with no tools rides no `tool_choice` either",
    source:
      "the Messages API's own refusal, `tool_choice may only be specified while providing tools`, and the OpenAI chat completions reference, whose `tool_choice` is read only beside `tools`",
    old: { kind: "still-differs", why: "the old body states `tool_choice` with no `tools`, and the vendor refuses it; it is frozen" },
    observable: {
      kind: "no-surface",
      why: "a chat turn never states a tool choice (`roles/chat-request.ts`), so only a forced round carries one beside an empty tool list, and the harness drives chat turns",
    },
  },
  {
    item: 4759,
    fixture: "a `/responses` turn that states a sampler order",
    expected:
      "the sampler order is named in a `sampling_knob_dropped` warning carrying the knob, in the one wording `/responses` uses for every sampler it has no field for",
    source:
      "the warning vocabulary: a warning states the deviation with its payload (`packages/contracts/src/inference/warnings.ts`, `WARNING_CODE.samplingKnobDropped`)",
    old: { kind: "still-differs", why: "the old package words the `samplerOrder` warning in its own `/responses`-specific text; it is frozen" },
    observable: {
      kind: "no-surface",
      why: "the harness compares captured bodies and resolved values, and a warning's wording is the package's own vocabulary, not a field a vendor states",
    },
  },
  {
    item: 4759,
    fixture: "a turn whose forced tool choice the model rejects, beside another warning",
    expected: "the downgrade warning is the planner's own and sits where the tools axis was planned among the turn's warnings",
    source:
      "decision 9 of the model-facts plan: the planner states every deviation it decides, and a backend only sends the plan (`docs/plans/model-facts/design.md`)",
    old: {
      kind: "still-differs",
      why: "the old package raises the downgrade from inside its structured planner, so it sits where that planner ran; it is frozen",
    },
    observable: {
      kind: "no-surface",
      why: "the harness compares captured bodies and resolved values, and the order of a turn's warnings is not a field either package states",
    },
  },
  {
    item: 4769,
    fixture: "a turn that offers tools, forces a tool, or states terminal tool declarations, on a route whose model carries no tools",
    expected:
      "one rule on every wire: an offered set is sent without its tools and the turn names the withdrawal in an `sdk_unsupported_tool` warning; a forced choice, or a turn that states its result through terminal declarations, is refused with the `tools-unsupported` cause; and on an auto row a later route that carries the tools beats an earlier route that withdraws them",
    source:
      "the tool-choice references: a forced choice (OpenAI `tool_choice: required`, Anthropic `tool_choice` `any` or `tool`, Gemini `mode: ANY`) guarantees a call and so cannot be honoured with no tools, while `auto` only permits one; https://platform.openai.com/docs/guides/function-calling, https://platform.claude.com/docs/en/agents-and-tools/tool-use/implement-tool-use, https://ai.google.dev/gemini-api/docs/function-calling",
    old: {
      kind: "still-differs",
      why: "the old package answers by wire: Google withdraws any tool set, a forced choice included, and every other wire refuses an offered set; it is frozen",
    },
    observable: { kind: "fixture" },
  },
  {
    item: 4771,
    fixture: "a turn that ends on an assistant row, on a route that cannot continue it (the Responses API, or a model that takes no prefill)",
    expected:
      "the row rides as a plain message and the turn names the lost continuation in a `prefill_continuation_lost` warning; a local server whose row names no continue stamp but whose model takes a prefill (llama.cpp, KoboldCpp, Ollama, LM Studio) continues the row as it is and names nothing; on an auto row a later route that does continue the row beats an earlier route that cannot, and among routes that all give something up the row's order decides",
    source:
      "the Responses API reference, whose input items carry an assistant message as a prior turn and name no continue-final-message or prefix flag (https://developers.openai.com/api/reference/resources/responses/methods/create); docs/law/deepseek-api-surface.md for the one server whose beta route continues a row",
    old: { kind: "still-differs", why: "the old package sends the row plain on a route that cannot continue it, with no warning; it is frozen" },
    observable: { kind: "fixture" },
  },
  {
    item: 4770,
    fixture: "a Google turn whose preset asks for one tool call at a time",
    expected:
      "a turn whose tools ride names the knob in a `sampling_knob_dropped` warning carrying `knob: parallelToolCalls`, because Gemini cannot serialize function calls; a turn with no tools says nothing, because it has no call to serialize",
    source:
      "the Gemini function-calling guide, which states no switch that disables parallel function calls (https://ai.google.dev/gemini-api/docs/function-calling); the warning vocabulary names a dropped knob `WARNING_CODE.samplingKnobDropped` and keeps `sdk_unsupported_tool` for a tool the provider refused",
    old: {
      kind: "still-differs",
      why: "the old package raises `sdk_unsupported_tool` on every Google turn whose preset says one call at a time, tools or not; it is frozen",
    },
    observable: { kind: "fixture" },
  },
  {
    item: 4770,
    fixture: "a `/responses` turn with tools whose preset asks for one tool call at a time",
    expected: "the body carries `parallel_tool_calls: false`; a server that does not read the field is not sent it, and the turn names the knob as ignored",
    source:
      "the Responses API reference, whose `parallel_tool_calls` says whether the model may run tool calls in parallel (https://developers.openai.com/api/reference/resources/responses/methods/create)",
    old: {
      kind: "still-differs",
      why: "the old package sends the switch only on chat completions, so a Responses turn loses it with no warning; it is frozen",
    },
    observable: { kind: "fixture" },
  },
  {
    item: 4741,
    fixture: "a Claude connection that declares text-only input",
    expected: "the declaration stands: a declared text-only Claude resolves text-only, because declared outranks every lower tier",
    source:
      "the evidence ladder in `packages/contracts/src/inference/evidence.ts`: the declared tier is the connection's own block and wins; the family floor was the one stage that added over it",
    old: { kind: "still-differs", why: "the shipped family floor ORs `image` onto any recognised Claude id's input, over a declared or listed text-only set" },
    observable: { kind: "fixture" },
  },
  {
    item: 4668,
    fixture: "a direct route whose list states no window for a model the router's stored catalog does",
    expected:
      "the direct route reads the window, and the input onto a hosted row, from the persisted router snapshot below the curated rows: stated for the model's own name, a guess for a key-only match, never the upstream's output cap",
    source:
      "https://openrouter.ai/docs/api/api-reference/models/list-all-models-and-their-properties: a model's `context_length` is its 'Maximum context length in tokens', while `top_provider.max_completion_tokens` is the 'Maximum completion tokens from the top provider'",
    old: {
      kind: "still-differs",
      why: "the shipped fold reads only the route's own tiers, so a direct route the router describes keeps the floor's guessed window",
    },
    observable: { kind: "fixture" },
  },
  {
    item: 4730,
    fixture: "a chat request that states every field, on each route",
    expected:
      "each field reaches the route's channel for it, and a field the route has no channel for comes back as a warning naming it: Responses carries the image detail, history cache breakpoints and, on an OpenRouter-dialect row, the response replay header, Google carries the image detail as `mediaResolution`, the agent-sdk projection keeps the fields it drops so the runner names them, and the array projection carries the posture",
    source: "`packages/inference-next/src/backends/wire/chat-request-witness.ts`, each verdict with the vendor doc or SDK type it rests on",
    old: {
      kind: "still-differs",
      why: "the old package sends no Responses image detail or breakpoints and no Google `mediaResolution`, drops the agent-sdk fields at its projection, and names no dropped field; it is frozen",
    },
    observable: { kind: "fixture" },
  },
  {
    item: 4666,
    fixture: "a dated snapshot and a dashed version spelling of a model with curated cells",
    expected:
      "each reads its generation's cells through the model key: a dated `gpt-6.2-sol` states the explicit prompt cache and `gpt-5-5` states the 24h retention of `gpt-5.5`, while the request sends the connection's own spelling",
    source:
      "https://developers.openai.com/api/docs/models: a dated snapshot is its model at a fixed version, listed under the same model page and price; the model-facts plan's model key folds dotted, dashed and dated spellings",
    old: {
      kind: "still-differs",
      why: "the old package matches each row's regex against the raw id: only rows that spell an optional date suffix see a dated snapshot, so the explicit-cache rows miss it, and a dashed `gpt-5-5` misses every dotted-only row; it is frozen",
    },
    observable: { kind: "fixture" },
  },
  {
    item: 4641,
    fixture:
      "an auto OpenAI connection's turn that its chat route refuses: caller tools on gpt-6.1-sol, gpt-6.2-astra or gpt-6.2-sol, and caller tools with thinking on gpt-6-sol or gpt-6-luna",
    expected:
      "the turn is sent on the row's Responses route, the first route in row order that composes it; a turn the chat route carries stays there, a pinned connection is never moved, and a turn no route carries is refused naming every route",
    source:
      "the curated cells in `packages/inference-next/src/capability/sources/curated/openai.ts`: developers.openai.com/api/docs/models/gpt-6.1-sol and the GPT-6.2 prompt guidance ('tool calling requires Responses'), and the gpt-6-sol and gpt-6-luna pages ('Chat Completions supports function calling only with reasoning_effort set to none')",
    old: {
      kind: "still-differs",
      why: "the old package picks one route per resolve from the task's requirement alone, so a chat-task turn that carries tools stays on the chat route and is refused before it is sent; it is frozen",
    },
    observable: { kind: "fixture" },
  },
  {
    item: 4669,
    fixture: "a turn whose axes collide on one route: a trailing assistant row, caller tools, a structured payload and thinking",
    expected:
      "every fallback the composed turn takes is told with a payload naming the axis, what it ran instead and the row that required it: a stamped prefill beside caller tools rides unstamped with `prefill_suppressed_by_tools`, a structured payload moved off its carrier says `sdk_compatibility` or `tool_choice_downgraded`; a route whose tools need reasoning off reads off from what the wire is told, so a turn whose template is told not to think may carry tools; an empty caller tool list is no tools; and a user-owned `messages` array on a `prefix-flag` row keeps the beta route beside caller tools; a prefill turn whose thinking gave way to the continuation asks the sampler envelope for no `close_thinking`; and a Messages prefill on a model that takes one sends thinking off with `reasoning_dropped_for_prefill`, or refuses naming turns and reasoning where thinking cannot be turned off",
    source:
      "`packages/inference-next/src/plan/compose.ts` CONFLICT_TABLE, each row with the vendor rule it rests on: vLLM's measured continue-and-think interlock, the Messages API tool-use docs on manual thinking and a forced choice, its JSON-outputs docs on prefill, DeepSeek's `/beta` route taking both prefill spellings, and the thinking docs' \"Response prefill and forced tool use\" (https://platform.claude.com/docs/en/build-with-claude/thinking): on models before 4.6 a prefill is refused while thinking is on",
    old: {
      kind: "still-differs",
      why: "the old package decides each collision inside its backend: it drops the prefill stamp, moves the structured carrier and downgrades the forced choice without a fallback warning, reads reasoning off from the resolved knobs alone, treats an empty tool list as tools, keeps a user-owned array on the prod route when tools ride, asks for `close_thinking` from the knob the user set, and sends a Messages prefill beside thinking, which the API answers with a 400; it is frozen",
    },
    observable: { kind: "fixture" },
  },
  {
    item: 4689,
    fixture: "the OpenAI row's chat route reaching its own model's typed options",
    expected:
      "the route's factory is a property of its dialect, so the OpenAI row's chat route is built by `@ai-sdk/openai`'s chat model and states the prompt-cache controls through its typed options, while every other OpenAI-shaped row keeps the compatible package's permissive body; the body names the same cache key, breakpoint, retention and a row-stated service tier on both",
    source:
      "`@ai-sdk/openai`'s chat model, which types `promptCacheKey`, `serviceTier`, `logitBias`, `user` and `prediction`; and the live service on 2026-12-04, which accepted that model's chat body on `gpt-4o-mini` and carried `prompt_cache_key` and `service_tier` on the wire (`tests/inference-next/live/openai.int.test.ts`)",
    old: { kind: "still-differs", why: "the old package builds this route with the compatible factory, which models none of those fields; it is frozen" },
    // The cache trio reaches the chat body on both factories, so a body cannot tell old from new; the difference is which
    // factory writes it, and the new package's own case pins that (`openai-native-chat.int.test.ts`).
    observable: {
      kind: "no-surface",
      why: "the difference is which factory builds the route, not what the body says: the cache trio, a row-stated service tier and a preset's logit bias reach the chat body on both, and nothing states a user or prediction yet",
    },
  },
  {
    item: 4756,
    fixture:
      "an OpenAI-row chat turn that states temperature, top-p and both penalties on a reasoning model, a tool carrying a schema OpenAI's grammar refuses, and a row-stated service tier",
    expected:
      "the samplers the model's id says it refuses never leave and each is named in an `sdk_unsupported_setting` warning; the tool's schema is rewritten for OpenAI's grammar and a compatibility warning names what was removed; a row-stated service tier reaches the body as the row states it, because the SDK's tier gate reads an option this package never sets",
    source:
      "`@ai-sdk/openai@4.0.99`'s chat model: `getOpenAILanguageModelCapabilities` and `getArgs` (sampler removal and the tier gate) and `normalizeOpenAIJsonSchema` (`propertyNames`, lookaround `pattern`, singleton `allOf` references)",
    old: {
      kind: "still-differs",
      why: "the old package builds this route with the compatible factory, which applies none of these gates: every sampler and the schema go out as stated and no warning names a thing; it is frozen",
    },
    observable: { kind: "fixture" },
  },
];
