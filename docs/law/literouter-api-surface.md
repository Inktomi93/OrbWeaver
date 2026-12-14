---
kind: law
status: active
updated: 2026-12-11
---

# LiteRouter API surface — vendor facts for every route

The mined vendor surface of the LiteRouter API: routes, request fields, model ids and variants, billing, limits and error codes.
This doc is the citation home so capability work stops re-guessing it. The provider row lives in
`packages/contracts/src/inference/builtin-providers.ts`, the list reader in `packages/inference/src/catalog/readers/literouter.ts`,
and the curated sampler row in `packages/inference/src/capability/sources/curated/hosted-routers.ts`. This doc states vendor facts, not our rulings.

## Sources and authority

| Tag | Source | Use |
| - | - | - |
| Docs | <https://docs.literouter.com> (per-page path below) | What the vendor promises |
| Probe | Requests against `https://api.literouter.com`, with no key and with an operator key, recorded under "Probe log" | What the vendor does |
| Package | Published sources of `@ai-sdk/openai-compatible`, the package the chat route runs on | Cross-check only |

Probe outranks Docs. Every `Docs` path below hangs off `https://docs.literouter.com`.
The docs publish no OpenAPI document, no `llms.txt` and no changelog; the page list is the site's `sitemap.xml`.
The docs are short: a field, shape or code they do not name is unconfirmed, not absent.

## Routes and base paths

| Route | Path | Works with | Source |
| - | - | - | - |
| Chat completions | `POST https://api.literouter.com/v1/chat/completions` | Chat models; the default | Docs \[/endpoints, /making-requests] |
| Responses | `POST https://api.literouter.com/v1/responses` | Models with a compatible Responses route | Docs \[/endpoints] |
| Messages | `POST https://api.literouter.com/v1/messages` | Claude models only; any other model answers `400` | Docs \[/endpoints] |
| Gemini generateContent | `POST https://api.literouter.com/v1beta/models/{model}:generateContent` | Gemini models only | Docs \[/endpoints] |
| Model list | `GET https://api.literouter.com/v1/models` | Read-only catalog | Docs \[/endpoints] |
| Images, OpenAI shape | `POST https://image.literouter.com/v1/images/generations` | Image models | Docs \[/image-generation] |
| Images, file | `POST https://image.literouter.com/generate` | Image models | Docs \[/image-generation] |

- A model that cannot take `/v1/responses` answers `400` saying it is not available there. Docs \[/endpoints]
- Probe outranks both `400` rows above: every route answered every model probed with `200`. A model the list marks `converted` or leaves out answers through a translation. A Claude id translated onto Messages returns no thinking block and a house message id.
- Each model's detail page states endpoint compatibility. An unknown result means it has not been confirmed. Docs \[/endpoints]
- Probe: each list row's `endpoints` object states `chat_completions`, `messages`, `responses` and `generate_content` as `supported`, `converted` or `unknown`. Only `supported` serves the model natively, so the product sends a model on Messages, Responses or Gemini only where the list says `supported`.
- Probe: the list marks Messages `supported` for Claude ids only (`lr-list-messages-claude-only`), so the Messages route keeps the protocol's one-or-the-other rule for `temperature` and `top_p`.
- Probe: Messages and Gemini take `x-api-key` or `x-goog-api-key` as well as a bearer key. All three routes stream: Messages as Anthropic events, Responses as `response.*` events, Gemini as `streamGenerateContent?alt=sse`.
- The Messages route serves Claude Code with `ANTHROPIC_BASE_URL=https://api.literouter.com`. Docs \[/claude-code], model pages
- `image.literouter.com` also answers as a Stable Diffusion WebUI for SillyTavern. Docs \[/image-generation]

## Authentication and keys

- Send `Authorization: Bearer <key>` on every request. One account can hold many keys, and each can be revoked. Docs \[/authentication]
- A key may carry a daily limit in premium credits, reset at 00:00 GMT+7. `:free` models do not count toward it. Docs \[/authentication]
- A key with Use permanent credit off never spends permanent credits; its requests are refused once the day's credits run out. Docs \[/authentication]
- A limit is checked before each request, so the last admitted request can pass the limit. Docs \[/authentication]
- The image file route's SillyTavern form authenticates as `<model>:<key>`; the key alone uses `sdxl-turbo`. Docs \[/image-generation]
- Probe: `GET /v1/models` without a key answers `401` with the body `{"error":"[LiteRouter] Invalid or missing API key"}`. The docs call the list public, yet it needs a key.

## Chat completions request

The Making Requests page lists these fields. Docs \[/making-requests]

| Field | Values | Notes |
| - | - | - |
| `model` | Model id | Required |
| `messages` | Objects with `role` and `content` | Required |
| `temperature` | 0 to 2, default 1 | Optional |
| `max_tokens` | integer | Optional |
| `stream` | boolean | Optional |

- The response follows the OpenAI Chat Completions shape: `id`, `model`, `choices[].message`, `choices[].finish_reason`, and `usage.{prompt_tokens, completion_tokens, total_tokens}`. Docs \[/making-requests]
- The docs name no tool, structured-output, reasoning or cache field on any route. Model pages tag models with Tool calling and Vision. Docs \[/models]
- On thinking models the thinking counts toward `max_tokens`. A small value can end the reply inside the thinking with no answer text. Docs \[/errors]
- Probe: replies carry only the OpenAI `usage` token counts. No reply field or header states credits spent.
- Probe: Claude ids pass Anthropic's `finish_reason: "end_turn"` through on a non-streaming reply; a tool call reads `tool_calls` and a stream ends with `stop`.
- Probe: a `reasoning_content` on an assistant tool-call row does not reach the model for any family probed, while the same text in a tool result does. See the `lr-*-replay` and `lr-control-*` lines in "Probe log".
- Probe: `parallel_tool_calls: false` reaches Grok 4.7 but not Grok 4.3, which still calls two tools in one turn.
- Probe: a Claude `-cheap` id ignored `max_tokens: 3` and wrote 43 tokens. A Claude id reports about 300 prompt tokens for a two-word user message, so text the caller did not send reaches the model.

## Model ids and variants

An id is `<model><extras><variant>`, for example `claude-sonnet-5-cheap:metered`. Ids carry no vendor prefix. Docs \[/model-naming, /models]

| Variant | Context | Billing |
| - | - | - |
| `:free` | Capped at 5,000 tokens | One daily free credit per request |
| No suffix | The account's chat-memory settings | The model's cost for the first 15,000 tokens, plus one more per 5,000 |
| `:metered` | The account's chat-memory settings | The model's cost per 5,000 tokens, from the first token |
| `:full-context` | The model's native window | One flat price per request |
| `:metered:full-context` | The model's native window | The model's cost per 5,000 tokens |
| `:32k-context`, `:64k-context`, `:128k-context`, `:256k-context` | An approximate input budget of that size | Flat per request; per 5,000 tokens with `:metered` |
| `:payg` | The model's native window | Per token: input, output and cached input per 1M |
| `:free` with a context suffix | That budget, within the native limit | One daily free credit per request |

Docs \[/model-naming]

| Extra | Meaning |
| - | - |
| `-cheap` | Cheaper price |
| `-code` | Tuned for coding |
| `-thinking` | Forces thinking |
| `-non-reasoning` | Turns thinking off |
| `-flatcost` | One flat price |
| `-official` | Runs on the provider's own API |

Docs \[/model-naming]

- Copy a complete id from the Models pages. Adding a suffix does not create a variant. Docs \[/model-naming]
- Model pages also show `-stable`, `-code` and `-thinking` combinations, a cost multiplier, a minimum plan, the native window, the output cap and the tags Chat, Image, Vision, Tool calling, Claude Code, Codex, Gemini and Derestricted. Docs \[/models]

## Context trimming and chat memory

- For a base id or a plain `:metered` id, the dashboard sliders decide how much of the chat LiteRouter sends. Docs \[/chat-optimization]
- One unit of System Context is 1,250 tokens. One unit of Conversation Context is the 5 latest messages at 750 tokens each, 3,750 tokens. Docs \[/chat-optimization]
- Both sliders start at 1×, a budget of 5,000 tokens. The weighted score `(system + 3 × conversation) / 4` may reach 25, about 125,000 tokens. Docs \[/chat-optimization]
- Individual messages are never cut. A message past 750 tokens means fewer messages are kept. Docs \[/chat-optimization]
- Context variants and `:payg` ignore the sliders. Docs \[/chat-optimization, /credits]
- Probe outranks Docs: with the sliders at their default, a plain id and a `:metered` id do not trim. They answer `200`, `finish_reason: "stop"`, zero usage, and an assistant `content` that is LiteRouter's setup notice (`**Chat memory setup required for this model**`, then a `[LiteRouter]` line naming the dashboard page and the `:full-context`, `:metered:full-context` and `:payg` ids). The notice arrives as the model's reply, not as an error.
- Probe: the notice fires before the plan check; an ultimate-tier `:metered` id gave the same notice.
- Probe: the notice's text is fixed apart from the model id. Its first line is `**Chat memory setup required for this model**`. The probe log holds the full text for `gpt-4o-mini`.
- Probe: a streamed notice is one content chunk, then a `stop` chunk and `[DONE]`, with no usage frame even when `stream_options.include_usage` is sent. Its headers, `id`, `model` and `finish_reason` match a real reply's. Whether a real stream sends a usage frame depends on the upstream (see Streaming), so on a stream only the text marks the notice.
- Probe: the notice is a chat-completions answer only. The same `:metered` Claude and Gemini ids that drew it on `/v1/chat/completions` answered with a real model reply and real usage on `/v1/messages` and on Gemini's `streamGenerateContent` (the Messages and Gemini lines in "Probe log"). The Claude notice names the "Claude models tab" of the dashboard, the others the "General models tab".
- Probe: a `:free` id trims. A chat of about 5,400 prompt tokens arrived as 940 prompt tokens, and the model no longer saw the first message. `:full-context` and `:32k-context` sent the whole chat (5,366 prompt tokens) and answered from the first message.

## Server-side prompt changes

These dashboard settings change the request after it leaves the client. Docs \[/chat-optimization]

- AI Response Settings push replies longer: values `0` (none, default) to `6`, from medium to full replies, some in roleplay style with inner thoughts.
- User Role Injection, off by default, appends a neutral `user` placeholder. On Claude and Gemini it fires whenever the chat does not end with a user message. On every model it fires when the chat has no user message.
- The placeholder is not added after a tool result.

## Credits and pricing

| Credit | Pays for | Source |
| - | - | - |
| Daily free credits | `:free` models, one per request; Standard plans and up have no per-model cap | Docs \[/credits] |
| Daily premium credits | Base, `:metered`, `:full-context` and named context variants; the plan sets the allowance; reset at 00:00 GMT+7 | Docs \[/credits] |
| Permanent premium credits | Any premium request after the day's allowance; never resets | Docs \[/credits] |

- $1 buys 5,000 permanent credits. Top-ups are whole dollars from $3 to $500; crypto payment takes 5% off. Docs \[/credits]
- `:payg` prices input, output and cached input per 1M tokens in credits; $1 of that price is 5,000 credits. On the Basic plan a `:payg` request needs at least 0.1 credits to start. Docs \[/credits]
- Base model cost: the first 15,000 tokens count as 1, each further 5,000 adds 1, and the total multiplies the model's cost. Output tokens are not counted. Docs \[/chat-optimization]
- Plans, lowest first as the Models pages name them: Basic, Standard, Plus, Pro, Elite, Ultimate. Each model states a minimum plan. Docs \[/models]
- A stopped stream bills once the reply has started. A reply the provider breaks off costs nothing. A request the client abandons before any reply costs nothing. Docs \[/errors]

## Model list

- `GET /v1/models` returns the public catalog in the OpenAI `/models` shape. It does not filter by the caller's plan. Docs \[/endpoints]
- Each row includes `minimum_tier`, `model_cost` and `modality`; image models carry `"modality": ["image"]`. Docs \[/endpoints, /image-generation]
- Being listed does not promise access on the caller's plan or support on every route. Docs \[/endpoints]
- Probe: the keyed list returns one row per id and variant. Every row carries these fields:

| Field | Probe value |
| - | - |
| `id`, `name`, `display_name`, `object`, `created` | The id carries no vendor prefix; no id contains `/` |
| `owned_by`, `base_model` | The vendor slug (for example `z-ai`, `anthropic`) and the id without variant |
| `type`, `modality` | `chat` with `["text"]`, or `image` with `["image"]` |
| `variant` | `base`, `metered`, `metered:full-context`, `full-context`, `32k-context`, `64k-context`, `128k-context`, `256k-context`, `payg`, `free` |
| `minimum_tier`, `plan` | `basic`, `standard`, `plus`, `pro`, `elite`, `ultimate` |
| `model_cost`, `credits` | Credits per request step; null on `:payg` rows |
| `free`, `metered`, `payg`, `limit` | Variant flags; `limit` is the daily request cap on `:free` rows |
| `context_window`, `max_output_tokens` | The native window and output cap |
| `input_modalities`, `output_modalities` | Modality names |
| `capabilities`, `capability_details` | Flags and per-capability `status` (`supported`, `unsupported`, `unknown`, `reasoning_hidden`) |
| `supported_parameters`, `default_parameters` | Request fields the model takes; its defaults |
| `price_usd_per_1m` | The upstream list price (`input`, `output`, `cache_read`, `cache_write`); it matches `enterprise.official_usd_per_1m` |
| `enterprise` | Discounted per-token prices in USD and credits |
| `endpoints` | Per route (`chat_completions`, `responses`, `messages`, `generate_content`): `status` `supported`, `converted` or `unknown`, and `path` |
| `payg_usd_per_1m`, `payg_credits_per_1m`, `payg_credits_per_usd`, `payg_discount_pct` | On `:payg` rows only |
| `uncensored`, `tokenizer`, `release_date`, `knowledge_cutoff` | Descriptive |

- Probe: no row carries `reasoning_hint`.
- Probe: on a `supported` Claude id and a `supported` DeepSeek id, `reasoning_effort` `none` turned thinking off, and every word from `minimal` to `max` answered with visible thinking. No reply showed deeper thinking for a higher word. With no `reasoning_effort` the Claude id did not think and the DeepSeek id did.

## Streaming

- `"stream": true` returns server-sent events of OpenAI chunks, `data: {"choices":[{"delta":{"content":...}}]}`, ending with `data: [DONE]`. Docs \[/streaming]
- Probe: whether a stream carries usage depends on the upstream, not on the variant suffix. With `stream_options.include_usage: true`, `gpt-4o-mini` (`:full-context`, `:metered:full-context`) and Claude streams sent no usage chunk. `deepseek-v4-flash:free`, `gpt-6-luna:full-context` and `kimi-k3.1-pro:full-context` did: a closing chunk with `usage.{prompt_tokens, completion_tokens, total_tokens}` (`gpt-6-luna` on its own chunk with empty `choices`, `kimi` on the `finish_reason` chunk beside `reasoning_tokens`).
- Probe: `kimi-k3.1-pro:full-context` streams its thinking as `delta.reasoning` and `delta.reasoning_content` (the same text under both keys), or as `reasoning_content` alone. Some of its upstreams repeat the choice's `index` on every delta (`{"index":0,"content":"","reasoning_content":"..."}`), and the closing chunk carries a `choices[].response_error` object. A reply the output cap ends inside its thinking closes with `finish_reason: "length"` and no `content`. A request is sometimes answered `502`.
- Probe: a reply whose reasoning spends the whole output cap answers `502` with `[LiteRouter] All providers failed`, after the provider attempts, and the provider's words `The output token limit was exhausted by model reasoning` (probe log `lr-kimi27-reasoning-cap`).
- LiteRouter can switch provider only before a reply starts. A provider that breaks off mid-reply leaves the text where it stopped. Docs \[/errors]

## Images

- `POST /v1/images/generations` on the image host takes `model` (default `sdxl-turbo`), `prompt` (required), `size` (default `1024x1024`) and `n`. Each request returns one image in `data[0].b64_json`. Docs \[/image-generation]
- `POST /generate` takes `prompt`, `model`, `width`, `height` and `seed`, and returns the image file. Headers `X-Model`, `X-Seed` and `X-Request-ID` describe it. Docs \[/image-generation]
- Image errors use `{"error": {"message", "type"}}`. Docs \[/image-generation]

## Errors and in-band signals

| HTTP | Meaning | Vendor's word |
| - | - | - |
| 400 | Invalid request | Check fields and route compatibility |
| 401 | Missing or invalid key | Fix the key |
| 403 | Access or usage denied | Check the key, the model's plan and the credit balances |
| 404 | Unknown endpoint | Check the URL |
| 429 | Rate limit | Slow down; back off exponentially |
| 500 | Internal error | Retry shortly |
| 502 | Upstream request failed | Check route support; retry; turn on User Role Injection for a model that refuses a trailing assistant turn |

Docs \[/errors]

- The error body varies by route: `error` is a string or an object with `message`. Not every error has a `code`. Docs \[/errors]
- Messages LiteRouter writes itself start with `[LiteRouter]`. Others come from the provider or the app unchanged. Docs \[/errors]
- `[LiteRouter]` messages the docs name: `All providers failed. Attempts: Nx. Main provider response: ...`, a request-caused `Provider response: ...`, an upstream safety block, a refused trailing assistant turn, `Processing failed: ...`, `Internal server error...`, and rate limits per plan, per key, per hour on free models, and per concurrent request. Docs \[/errors]
- Every request has a 16-character id, shown in the dashboard Request History. Docs \[/errors]
- A higher plan has a shorter wait between messages. Docs \[/errors]
- Probe: the row records a live `403` for `[LiteRouter] Rate limit exceeded for your tier (...)`, where the docs say `429` (`packages/contracts/src/inference/builtin-providers.ts`). Probe outranks Docs.

## Probe log

Each line is one live call with an operator key on an ultimate-tier account; values are the recorded answer, with ids left out unless a line records the reply's own id. The long chat is 12 notes of about 400 tokens each, the code word in the first, then a question about it.

```jsonl
{"dated":"2026-12-06","base":"https://api.literouter.com/v1"}
{"request":"GET /models","key":false,"status":401,"body":{"error":"[LiteRouter] Invalid or missing API key"}}
{"request":"GET /models","key":true,"status":200,"rows":1846,"ids_with_slash":0}
{"request":"POST /chat/completions","model":"gpt-4o-mini","chat":"long","status":200,"finish_reason":"stop","usage":{"prompt_tokens":0,"completion_tokens":0},"content":"**Chat memory setup required for this model** ..."}
{"request":"POST /chat/completions","model":"gpt-4o-mini:metered","chat":"long","status":200,"finish_reason":"stop","usage":{"prompt_tokens":0,"completion_tokens":0},"content":"**Chat memory setup required for this model** ..."}
{"request":"POST /chat/completions","model":"gpt-4o-mini:full-context","chat":"long","status":200,"answer":"AZURE","usage":{"prompt_tokens":5366,"completion_tokens":2}}
{"request":"POST /chat/completions","model":"gpt-4o-mini:32k-context","chat":"long","status":200,"answer":"AZURE","usage":{"prompt_tokens":5366,"cached_tokens":5248}}
{"request":"POST /chat/completions","model":"deepseek-v4-flash:free","chat":"long","status":200,"answer":"NONE","usage":{"prompt_tokens":940,"completion_tokens":95,"reasoning_tokens":91}}
{"request":"POST /chat/completions","model":"aion-3.0:metered","minimum_tier":"ultimate","status":200,"content":"**Chat memory setup required for this model** ..."}
{"request":"POST /chat/completions","model":"claude-sonnet-5-thinking-stable:metered:full-context","minimum_tier":"ultimate","status":200,"finish_reason":"end_turn","usage":{"prompt_tokens":519,"completion_tokens":6}}
{"request":"POST /chat/completions","model":"gpt-4o-mini:payg","status":200,"usage":{"prompt_tokens":10,"completion_tokens":10}}
{"request":"POST /chat/completions","model":"claude-opus-5.5-cheap:metered:full-context","max_tokens":3,"status":200,"finish_reason":"end_turn","usage":{"prompt_tokens":313,"completion_tokens":43}}
{"request":"POST /chat/completions","model":"claude-opus-5.5-cheap:metered:full-context","tools":1,"status":200,"finish_reason":"tool_calls"}
{"request":"POST /chat/completions","model":"claude-opus-5.5-cheap:metered:full-context","stream":true,"include_usage":true,"status":200,"usage_chunk":false,"last_finish_reason":"stop"}
{"request":"POST /chat/completions","model":"gpt-4o-mini:metered","stream":false,"status":200,"finish_reason":"stop","usage":{"prompt_tokens":0,"completion_tokens":0,"total_tokens":0},"content":"**Chat memory setup required for this model**\n\n[LiteRouter] Please log in to your LiteRouter dashboard, open Model settings > Context trimming (General models tab), set System prompt and Chat history above 1, save, then try again.\nDirect link: https://literouter.com/api_dashboard_optimization.php#memory\n\nThis only applies to model names like `gpt-4o-mini` and `gpt-4o-mini:metered`. If you prefer the full context window without this setup, use `gpt-4o-mini:full-context` (charged a flat amount of credits), `gpt-4o-mini:metered:full-context` (charged per 5,000 input tokens), or `gpt-4o-mini:payg` (charged per token)."}
{"request":"POST /chat/completions","model":"gpt-4o-mini:metered","stream":true,"include_usage":true,"status":200,"chunks":["role and the whole notice","stop"],"usage_chunk":false}
{"request":"POST /chat/completions","model":"gpt-4o-mini:metered:full-context","stream":true,"include_usage":true,"status":200,"usage_chunk":false,"every_chunk_usage":null,"last_finish_reason":"stop"}
{"request":"POST /chat/completions","model":"claude-opus-5.5-cheap:metered","stream":true,"include_usage":true,"status":200,"chunks":["role and the whole notice","stop"],"usage_chunk":false}
{"dated":"2026-12-11","note":"chat-memory notice by route: the same metered ids on Messages, Gemini and chat completions, one short user turn each, dashboard sliders at their default; ids are the reply's own"}
{"request":"POST /messages","model":"claude-haiku-4.5:metered","stream":true,"status":200,"id":"msg_011ChukhSW3ij4MaRwHsWCEC","stop_reason":"end_turn","usage":{"input_tokens":10,"output_tokens":12},"text":"Hello! How can I help you today?","notice":false}
{"request":"POST /v1beta/models/gemini-3.5-flash-lite:metered:streamGenerateContent?alt=sse","status":200,"responseId":"kssba5X0EKupytMP2ry-wA4","finishReason":"STOP","usage":{"promptTokenCount":4,"candidatesTokenCount":9},"text":"Hello! How can I help you today?","notice":false}
{"request":"POST /chat/completions","model":"claude-haiku-4.5:metered","stream":false,"status":200,"id":"chatcmpl-6wnlu2kueds","finish_reason":"stop","usage":{"prompt_tokens":0,"completion_tokens":0},"content":"**Chat memory setup required for this model** ... (Claude models tab) ...","notice":true}
{"request":"POST /chat/completions","model":"gemini-3.5-flash-lite:metered","stream":false,"status":200,"id":"chatcmpl-twk27gucx7q","finish_reason":"stop","usage":{"prompt_tokens":0,"completion_tokens":0},"content":"**Chat memory setup required for this model** ... (General models tab) ...","notice":true}
{"request":"POST /chat/completions","model":"deepseek-v4-flash:free","stream":true,"include_usage":true,"status":200,"usage_chunk":true,"usage":{"prompt_tokens":36,"completion_tokens":24}}
{"dated":"2026-12-07","request":"POST /chat/completions","model":"gpt-6-luna:full-context","stream":true,"include_usage":true,"max_tokens":16,"status":200,"usage_chunk":true,"usage":{"prompt_tokens":29,"completion_tokens":12,"total_tokens":41},"usage_chunk_choices":[]}
{"dated":"2026-12-07","request":"POST /chat/completions","model":"kimi-k3.1-pro:full-context","stream":true,"include_usage":true,"max_tokens":32,"stop":["PELICAN"],"streams":30,"status_502":2,"finish_length_no_content":8,"delta_index_streams":3,"delta_keys":["role","content","index","reasoning","reasoning_content"]}
{"dated":"2026-12-07","request":"POST /chat/completions","model":"kimi-k3.1-pro:full-context","stream":true,"include_usage":true,"max_tokens":32,"finish_reason":"length","usage_on_finish_chunk":true,"usage":{"prompt_tokens":2049,"completion_tokens":25,"reasoning_tokens":24},"choice_response_error":{"extra_tags":["only_thinking"]}}
{"request":"POST /chat/completions","model":"ministral-3b-2512:full-context","status":403,"body":{"error":"[LiteRouter] Model 'ministral-3b-2512:full-context' is not available or misspelled"}}
{"request":"POST /chat/completions","model":"claude-haiku-5.5-cheap:payg","reasoning_effort":["omit","none","minimal","low","high","xhigh","max"],"status":200,"reasoning_text":{"omit":false,"none":false,"minimal":true,"low":true,"high":true,"xhigh":true,"max":true}}
{"request":"POST /chat/completions","model":"deepseek-v4-flash:payg","reasoning_effort":["omit","none","low","medium","high"],"status":200,"reasoning_tokens":{"omit":22,"none":0,"low":164,"medium":44,"high":50}}
{"dated":"2026-12-06","note":"tool-loop reasoning replay: prompt_tokens with and without padded thinking on the assistant tool-call row, about 1,500 tokens, field reasoning_content"}
{"id":"lr-kimi-replay","request":"POST /chat/completions","model":"kimi-k3:full-context","status":200,"prompt_tokens":{"with":2353,"without":2353}}
{"id":"lr-glm-replay","request":"POST /chat/completions","model":"glm-5.4:full-context","status":200,"prompt_tokens":{"with":183,"without":183}}
{"id":"lr-minimax-replay","request":"POST /chat/completions","model":"minimax-m3.1-flash:full-context","status":200,"prompt_tokens":{"with":462,"without":462}}
{"id":"lr-mimo-replay","request":"POST /chat/completions","model":"mimo-v2.6-flash:full-context","status":200,"prompt_tokens":{"with":414,"without":123}}
{"id":"lr-hy4-replay","request":"POST /chat/completions","model":"hy4-flash:full-context","status":200,"prompt_tokens":{"with":241,"without":241}}
{"id":"lr-deepseek-replay","request":"POST /chat/completions","model":"deepseek-v4.1-flash:full-context","status":200,"prompt_tokens":{"with":354,"without":353}}
{"id":"lr-control-padded-tool-result","request":"POST /chat/completions","note":"the same pad in the tool result instead","prompt_tokens":{"kimi-k3:full-context":3854,"glm-5.4:full-context":1676,"mimo-v2.6-flash:full-context":1929}}
{"id":"lr-grok47-parallel","request":"POST /chat/completions","model":"grok-4.7:full-context","status":200,"tool_calls":2}
{"id":"lr-grok47-parallel-off","request":"POST /chat/completions","model":"grok-4.7:full-context","parallel_tool_calls":false,"status":200,"tool_calls":1,"runs":3}
{"id":"lr-grok43-parallel","request":"POST /chat/completions","model":"grok-4.3:full-context","status":200,"tool_calls":2}
{"id":"lr-grok43-parallel-off","request":"POST /chat/completions","model":"grok-4.3:full-context","parallel_tool_calls":false,"status":200,"tool_calls":2,"runs":3}
{"id":"lr-list-endpoints","request":"GET /models","note":"endpoints status per route over the chat rows","chat_completions":{"supported":1829},"messages":{"supported":312,"converted":33,"unknown":22},"responses":{"supported":136,"converted":135},"generate_content":{"supported":66,"converted":131,"unknown":15}}
{"id":"lr-msg-haiku-xapikey","request":"POST /v1/messages","header":"x-api-key","model":"claude-haiku-4.5:payg","status":200,"native":true,"note":"thinking block with signature, Anthropic message id"}
{"id":"lr-msg-haiku-bearer","request":"POST /v1/messages","header":"Authorization: Bearer","model":"claude-haiku-4.5:payg","status":200,"native":true}
{"id":"lr-msg-haiku55-converted","request":"POST /v1/messages","model":"claude-haiku-5.5:payg","list_status":"converted","status":200,"native":false,"note":"no thinking block, short house message id"}
{"id":"lr-msg-gpt4omini","request":"POST /v1/messages","model":"gpt-4o-mini:payg","list_status":"absent","status":200,"native":false}
{"id":"lr-resp-gpt4omini","request":"POST /v1/responses","model":"gpt-4o-mini:payg","list_status":"supported","status":200,"native":true}
{"id":"lr-resp-deepseek","request":"POST /v1/responses","model":"deepseek-v4-flash:payg","list_status":"converted","status":200,"native":false}
{"id":"lr-gem-flashlite-googkey","request":"POST /v1beta/models/gemini-3.1-flash-lite:payg:generateContent","header":"x-goog-api-key","status":200,"native":true,"note":"thoughtSignature part"}
{"id":"lr-gem-flashlite-bearer","request":"POST /v1beta/models/gemini-3.1-flash-lite:payg:generateContent","header":"Authorization: Bearer","status":200,"native":true}
{"id":"lr-gem-gpt4omini","request":"POST /v1beta/models/gpt-4o-mini:payg:generateContent","list_status":"absent","status":200,"native":false}
{"id":"lr-msg-haiku-stream","request":"POST /v1/messages","model":"claude-haiku-4.5:payg","stream":true,"status":200,"events":["message_start","content_block_start","ping","content_block_delta","content_block_stop","message_delta","message_stop"]}
{"id":"lr-resp-gpt4omini-stream","request":"POST /v1/responses","model":"gpt-4o-mini:payg","stream":true,"status":200,"events":["response.created","response.output_text.delta","response.completed"]}
{"id":"lr-gem-flashlite-stream","request":"POST /v1beta/models/gemini-3.1-flash-lite:payg:streamGenerateContent?alt=sse","header":"x-goog-api-key","status":200,"frames":"candidates"}
{"id":"lr-kimi27-reasoning-cap","request":"POST /chat/completions","model":"kimi-k2.7-code:full-context","max_tokens":16,"status":502,"error":"[LiteRouter] All providers failed. Attempts: 5x. Provider response: The output token limit was exhausted by model reasoning before an answer was produced. Increase max_t"}
{"id":"lr-list-messages-claude-only","dated":"2026-12-13","request":"GET /v1/models","note":"rows whose endpoints.messages.status is supported","supported":329,"supported_without_claude_in_id":0}
```
