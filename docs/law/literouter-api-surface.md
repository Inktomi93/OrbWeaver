---
kind: law
status: active
updated: 2026-12-06
---

# LiteRouter API surface — vendor facts for every route

The mined vendor surface of the LiteRouter API: routes, request fields, model ids and variants, billing, limits and error codes.
This doc is the citation home so capability work stops re-guessing it. The provider row lives in
`packages/contracts/src/inference/builtin-providers.ts`, the list reader in `packages/inference/src/catalog/endpoint.ts`,
and the curated sampler row in `packages/inference/src/capability/sources/curated/hosted-routers.ts`. This doc states vendor facts, not our rulings.

## Sources and authority

| Tag | Source | Use |
| - | - | - |
| Docs | <https://docs.literouter.com> (per-page path below) | What the vendor promises |
| Probe | An unauthenticated public request against `https://api.literouter.com` | What the vendor does without a key |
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
- Each model's detail page states endpoint compatibility. An unknown result means it has not been confirmed. Docs \[/endpoints]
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
- The docs name no other row field. Any other field is unconfirmed by the docs.

## Streaming

- `"stream": true` returns server-sent events of OpenAI chunks, `data: {"choices":[{"delta":{"content":...}}]}`, ending with `data: [DONE]`. Docs \[/streaming]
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
