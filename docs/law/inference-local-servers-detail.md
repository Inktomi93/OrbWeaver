---
kind: law
status: active
updated: 2026-12-05
---

# Local servers: advertised evidence

The detail behind `docs/law/Tier-3b-Providers.md` §8, "Capability synthesis". That doc states the evidence fold. This doc holds the local-server readers, the detection order and what each server states.

A local server's own answer enters the fold as the `advertised` tier. There is no separate tier. The reader is keyed on the folded `features.modelInfoApi` (`MODEL_INFO_APIS` in `packages/contracts/src/inference/features.ts`) and never on a provider id. No backend holds server-named code. `packages/inference/src/catalog/endpoint.ts` dispatches on `modelInfoApi` to one reader per server. Each reader parses its response through a zod schema at the boundary. A failed native read warns and leaves its facts not stated, and the manual override keeps working.

The built-in rows `ollama`, `llama-cpp`, `koboldcpp` and `lm-studio` set `modelInfoApi` (`packages/contracts/src/inference/builtin-providers.ts`). The `custom-openai` row sets `detectServer`. For such a connection, `detectServer` in `packages/inference/src/catalog/detect.ts` probes the URL in the order llama-swap, KoboldCpp, llama.cpp, Ollama, LM Studio, vLLM. Each probe matches a field only its own server sends, so a server or proxy that imitates one route is not taken for it. A model proxy is named as itself and never as the server it fronts. Behind llama-swap, the model's own server is probed at `/upstream/<model>/`, and only while `/running` reports that model `ready`, checked before every request, because the pass-through loads a stopped model. Until then the connection reads its registered row. A model whose server is identified there reads its model list, and so its window, from the same upstream path, under the same `ready` check. A stored model list is read with no dial. A turn tokenizes at the upstream path with no check, because its own request starts the model. Every other tokenize call, such as a preview's passage count or the logit-bias editor, waits on the same `ready` check. `behaveAs` in `packages/inference/src/resolve/behave-as.ts` then reads the matching built-in row's features and model-info API. A Custom connection to one of these servers needs no setting. A connection that declares its own `modelInfoApi` skips the probe, and the declaration wins. The connection's identity, `providerId` and credential stay the registered row's. Detection runs only on the `openai-compat` wire.

A generation row states `input`, `tools` and structured output, and an embedding row states its kind and width. `advertisedFromOpenAiCompat` (`packages/inference/src/capability/sources/advertised/openai-compat.ts`) turns the row into the advertised partial. A stated `input` list is taken at its word, and a server that states none keeps the permissive posture (ADR 0292). Ollama's chat route is ADR 0296. Sampler order is ADR 0295.

What each server says:

| Capability | Ollama | llama.cpp server | KoboldCpp | LM Studio |
| - | - | - | - | - |
| tools | `POST /api/show` `capabilities` has `tools`. `parallel` is false. | `GET /props` `chat_template_caps` has `supports_tools` and `supports_tool_calls`. `supports_parallel_tool_calls` sets `parallel`. Router mode states nothing. | Not stated. A call comes back as `tool_calls` only when the model matches the server's parser. The user declares tools. | Not stated. The v0 list carries no tool field. The user declares tools. |
| vision | `capabilities` has `vision`. A model with `completion` and no `vision` states text only. | `/props` `modalities`. In router mode, the row's `architecture.input_modalities`. | `GET /api/extra/version` `vision` and `audio`. | `type` is `vlm`. A row typed `llm` states text only. |
| embeddings | `capabilities` has `embedding` states the kind. `model_info` `*.embedding_length` states the width when the model does not generate. | The kind comes from the empty-body answer of `/rerank` and `/v1/embeddings`. A router states no kind. The width is the length of a measured vector, not `n_embd`. | `version.llm` and `version.embeddings` state the kind. The width is a measured vector length. | `type` is `embeddings` states the kind. The width is a measured vector length. |
| structured output | `/api/version` at or past `0.5.0`. | `/props` `build_info` at or past build `2480`. | `/api/extra/version` `version` at or past `1.90`. | Not stated. The v0 list carries no version or schema field. |
| context window | The Modelfile `num_ctx`, capped at the trained maximum. Unpinned, the version's default floor lowered by a smaller loaded runner (`/api/ps`). | The row's `meta.n_ctx`, else `/props` `default_generation_settings.n_ctx`. | `/props` `n_ctx`, else `default_generation_settings.n_ctx`. | `max_context_length`, the window the model supports. The generic row read takes the same field off `/v1/models` where the server puts it there. |

A version the reader cannot parse states no structured output. Parallel tool calls on Ollama, reasoning mode, sampling ranges and turn cells are not advertised by any of the four. They stay curated, measured or declared. The server floors live in `packages/inference/src/catalog/endpoint.ts`. The curated Ollama sampling set describes what the native options decoder accepts.

At Ollama revision `42e911bc`, the llama-server chat adapter forwards the sampling options, including `repeat_penalty`, `frequency_penalty`, `presence_penalty` and `stop`. The MLX completion runner binds its own sampler settings, and its sampler applies the frequency and presence penalties to token scores. Neither the provider row nor server detection identifies the runner serving a connection. Its sampling effects remain unmeasured. [Options decoder](https://github.com/ollama/ollama/blob/42e911bc3d05798cad729cb474bf62f378cb2e26/api/types.go#L1022-L1040) · [llama-server request](https://github.com/ollama/ollama/blob/42e911bc3d05798cad729cb474bf62f378cb2e26/llm/llama_server.go#L2259-L2275) · [MLX sampler settings](https://github.com/ollama/ollama/blob/42e911bc3d05798cad729cb474bf62f378cb2e26/mlxrunner/server.go#L129-L142) · [MLX penalties](https://github.com/ollama/ollama/blob/42e911bc3d05798cad729cb474bf62f378cb2e26/mlxrunner/sample/sample.go#L903-L921)

A native `/api/chat` capture records prior assistant reasoning in `messages[].thinking`. At the same revision, Ollama selects a native-runner or a rendered-chat path. The llama-server chat adapter omits the separate thinking field when it builds a message for the runner. On the rendered path, the Qwen3.5 renderer can include prior thinking according to its variant, thinking mode and position in the history. Orbweaver does not observe the selected renderer or resulting prompt. [Ollama routing](https://github.com/ollama/ollama/blob/42e911bc3d05798cad729cb474bf62f378cb2e26/server/routes.go#L2532-L2542) · [llama-server message conversion](https://github.com/ollama/ollama/blob/42e911bc3d05798cad729cb474bf62f378cb2e26/llm/llama_server.go#L2312-L2356) · [Qwen3.5 renderer](https://github.com/ollama/ollama/blob/42e911bc3d05798cad729cb474bf62f378cb2e26/model/renderers/qwen35.go#L295-L311)

Rejected:

- A new evidence tier. `advertised` already means the server's own answer.
- A server-named code path in a backend. The reader keys on the folded feature.
- A curated provider-keyed row for structured output. Each server reports a version, so the reader gates on its floor.
- Advertised tools on KoboldCpp. The server accepts `tools[]`, but a capability a probe cannot prove is a claim, not a statement.
- A synthetic catalog row for KoboldCpp's embedder. The server's list has no row for it, and an invented row would claim an id the server never listed.
- A per-row `/props?model=` read in llama.cpp router mode. The read loads the model. The row's `architecture.input_modalities` covers vision, and tools stay not stated.
- Reading llama.cpp's `architecture` and `meta` in the generic `/v1/models` row read. A generic list carries no kind or modalities, and the `llama-cpp` reader alone reads those fields.
- Reading LM Studio's v0 REST list in place of `/v1/models`. The v0 route is LM Studio's own, not the OpenAI-compatible surface every `openai-compat` server answers, so a server without it would list nothing; the native reader only adds the window, kind and modalities the OpenAI-shaped list leaves out.
