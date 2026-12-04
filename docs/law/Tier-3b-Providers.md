---
kind: law
status: active
updated: 2026-10-14
---

# Orbweaver — `@orb/inference`: the provider runtime (wires · providers · resolution · execution)

> The infra/providers directory under `packages/server/src/` does not exist. The execution tier lives in the `@orb/inference` workspace package. The layer order is `kit ← contracts ← db ← inference ← server` (`.dependency-cruiser.ts` rule `inference-cake`). The sibling legacy source is reference-only; its tests are not part of this repository's runtime or typecheck population.

The closed backend-key tuple, the deriveRunner (api, source) matrix, the provider-roles tuple, the roles firewall and its role-source policy, the credential-source dispatch axis, the in-server vLLM engine plane, the OpenRouter agent-sdk skin, and the custom-byo backend do not exist in the tree. They are spelled here without code formatting on purpose: they have no referent, and a backticked cite would claim one. Do not carry a sentence forward from a doc that names them.

## 1. The axes (code vs data vs a user's row)

| Axis | What it decides | Kind | Home |
| - | - | - | - |
| **wire** | how bytes are spelled and parsed | **CODE** — one sealed backend per member; a plugin can never add one | `packages/contracts/src/inference/wires.ts` (`WIRES`, `WIRE_DEFS`) |
| **provider** | who serves the bytes | **DATA** — registry rows through ONE zod schema (built-in · plugin manifest · admin) | `packages/contracts/src/inference/provider-schema.ts` + `builtin-providers.ts` |
| **api** | the chat PROTOCOL a turn is addressed by | closed tuple | `packages/contracts/src/inference/apis.ts` (`CHAT_APIS`) |
| **connection** | the user's row: provider + model + credential + overrides | **A USER TABLE** (`user_connections`) | `packages/contracts/src/inference/connection.ts` |
| **binding** | which connection an actor's task resolves to | **A USER TABLE** (`connection_bindings`) | same file (`connectionBindingSchema`) |
| **task** | what a caller asks for, NAMED AT THE CALL SITE | closed tuple + `TASK_DEFS` | `packages/contracts/src/inference/tasks.ts` (`TASKS`) |
| **kind** | what the model IS (`generation` · `embedding` · `rerank`) | closed tuple | `packages/contracts/src/inference/kinds.ts` |
| **modality** | `text` · `image` · `video` · `audio` · `file` · `vector` | closed tuple | `packages/contracts/src/inference/modalities.ts` |

**The tuples are the truth, not this prose.** Read `WIRES` for the sealed backends. Tasks today: `chat` · `summarize` · `structured` · `generateImage` · `embed` · `imageEmbed` · `rerank`. Read the tuple, never a list in a doc.

**`vllm` is a PROVIDER ROW, not a module** (D7): an `auth: endpoint` row on the `openai-compat` wire whose `features` carry the prefill/sleep/rerank knobs. The only surviving runtime slice is `packages/inference/src/backends/openai-compat/reachability.ts`, keyed on the folded `features.sleep` and never on a provider id. LM Studio, Ollama and the BYO row are the same shape — a server's quirks are `features`, never a code path (`packages/contracts/src/inference/features.ts`). D310 narrows this for one route: a row's `features.nativeChat` sends its chat calls to the server's own chat API through one translator, and the row stays on the `openai-compat` wire.

## 2. Dispatch

`backend = registry.get(connection.wire)` — one map lookup, no matrix (`packages/inference/src/registry/dispatch.ts`). The supporting rules:

- **One backend per wire.** `BACKEND_DEFS: Record<Wire, BackendDef>` (`packages/inference/src/registry/backends.ts`); `buildBackends(deps)` constructs only the wires whose `needs` are present (the `agent-sdk` wire needs the bundled `claude` executable). A wire that is not built is ABSENT from the registry, availability reads `unavailable`/`runtime-missing`, and the picker never offers it.
- **`apis ⊆ WIRE_DEFS[wire].apis`** and **`serves ⊆ WIRE_DEFS[wire].serves`**, refused at the provider-row parse (`provider-schema.ts::wireIssues`) and re-checked at resolve (`packages/inference/src/resolve/coherence.ts`). A row NARROWS a wire; it never widens it.
- **`serves` is pinned against the implemented methods** by a table test in the sibling legacy source; it is reference material only and is not run by this repository.
- Missing agent-sdk availability refreshes on registry access. When the runtime appears, register that backend without replacing other backend instances.
- **Fail-closed by absence.** An unwired wire and an unimplemented method both throw a typed `ProviderError`, never a silent default (`requireBackend` / `requireMethod`).
- **Adding a provider is a ROW + the table test** — a `satisfies`-checked entry in `packages/contracts/src/inference/builtin-providers.ts`, or a plugin-manifest / admin row through the same schema at runtime. Zero code. Adding a WIRE is a new sealed backend + a `BACKEND_DEFS` entry + a `WIRE_DEFS` entry; every consumer is unchanged because `Record<Wire, …>` makes a missed case a `tsc` error.

## 3. The boundary (re-derived — the old "it executes; it never selects" no longer describes the package)

The package now owns RESOLUTION as well as execution, deliberately: selection is a fold over the user's OWN DATA, not policy, and "the connection IS the pick" (`packages/inference/src/contract/resolved.ts`). The three lines that are actually true:

1. **`@orb/inference` resolves and executes; `domain/connection` owns its rows and the door.** The domain owns write-time admission, servable bindings, embedding-space move checks and credential-free projection. It delegates API coherence, funding, diagnostic tasks and backend operation capabilities to contracts or the runtime. Trusted server resolution retains the credential-bearing `Resolved`; client and bus projections use `ResolvedConnectionView`.
2. **The executor never selects.** `createProviderExecutor` dispatches the resolved connection and rechecks current funding and credential authority before execution (`packages/inference/src/roles/executor.ts`).
3. **The package knows no domain or persistence.** The server injects connection, binding, provider and snapshot ports. Settings owns the snapshot KV mechanism; connection adapts its registered tenant port. Observability and provider transport remain injected (`packages/inference/src/deps.ts`).

**Resolution, in one line:** `(task, principal, actor?) → Resolved` = the binding fold over the funder's own rows → the connection row (must be the funder's) → the provider row → the model's kind → `connectionTasks` → api coherence → the credential by id → the catalog warm → the evidence synthesis → the feature fold → the `requirement`/`canFund` VERDICTS (`packages/inference/src/resolve/resolve-task.ts`). There is **no born default**: the fold ends at the funder's own rows and answers `no-connection` (`packages/inference/src/resolve/precedence.ts`).

## 4. The tell that it is right (run these)

```bash
# 1. The package has ONE public entry: `exports` is `{".": "./src/index.ts"}`.
#    So no server file can reach a backend, the registry, or the wire→backend map — a deep
#    import fails to RESOLVE (tsc TS2307) before dependency-cruiser ever sees it.
jq '.exports' packages/inference/package.json          # => { ".": "./src/index.ts" }
rg -n '"@orb/inference/' packages tooling tests scripts   # => 0 hits (control: the same
rg -c '"@orb/contracts/' packages                          #     pattern on contracts hits many)

# 2. The browser never imports it (node-only: subprocess, ONNX runtime, guarded fetch).
rg -n '@orb/inference' packages/client packages/ui      # => 0 hits

# 3. The cake direction and the browser fence are the tier-3 backstop.
pnpm depcruise                                          # rules: inference-cake, client-cake, ui-cake

# 4. `serves` is data, and the table test is what keeps it honest.
The corresponding table case remains in the sibling legacy source as reference material; this repository does not execute it.
```

A bare zero from step 1 or 2 is only a measurement because step 1 carries its own positive control on the same pattern; report the control count, never a lone zero.

## 5. Layout

```
packages/inference/src/
├── index.ts          createInferenceRuntime(deps) — THE ONE surface: resolve · availability · executor ·
│                     capabilities · funnel · roleClientsFor · catalogs · diagnostics · providers · localLight
├── deps.ts           exact D15 composition seam — re-exports InferenceDeps from packages/inference/src/contract/runtime.ts
├── contract/         the typed internal surface (backend · chat · agent · roles · events · errors ·
│                     resolve · resolved · diagnostics), re-exported through index.ts
├── registry/         backends.ts (BACKEND_DEFS + buildBackends) · providers.ts (built-ins ∪ runtime rows) ·
│                     dispatch.ts (the lookup, the provider span, the abort flatten)
├── resolve/          resolve-task.ts · precedence.ts (the binding fold) · availability.ts · coherence.ts · heal.ts
├── capability/       synthesize.ts (the evidence fold) · families.ts · floor.ts · sources/{advertised,
│                     curated, measured} — the `declared` tier comes off the connection row, not a source dir
├── catalog/          listing.ts (the one model-list read, saved row or draft) · openrouter.ts · endpoint.ts ·
│                     mirror.ts (the snapshot + TTL mirror)
├── funnel/           resolve-chat.ts · resolve-embed.ts — (intent × capability) → wire knobs
├── roles/            executor.ts · role-clients.ts · diagnostics.ts
└── backends/         openai-compat/ · anthropic-messages/ · google/ · agent-sdk/ (+ session/) · local-light/ ·
                      v4/ (the Vercel-AI-SDK v4 seam) · http/ and wire/ (the shared transport and pure wire helpers)
```

## 6. Contract homes (one home, one direction)

| Shape | Home |
| - | - |
| every axis tuple (§1) + the capability schemas + the evidence ladder + derived policy | `@orb/contracts/inference` — ISOMORPHIC; the client renders the picker from it |
| `EmbedResult` / `RerankResult` / `ImageEmbedResult` / `SummarizeResult` / `AccountCredits` / `EndpointInspection` | `@orb/contracts/providers` |
| `ResolvedSecret` / `CredentialHealth` | `@orb/contracts/credentials` |
| `RoleClients` (the pre-bound derive bundle, no credential in any signature) | `@orb/contracts/role-clients` |
| `Resolved<Task>` (carries the SECRET), `ChatRequest`, `ChatEvent`, `ProviderError`, composition/runtime port shapes | `packages/inference/src/contract/` — the package's sanctioned type home, behind the single entry |
| `ResolvedConnectionView` (the credential-FREE projection a client or a bus may see) | `packages/contracts/src/inference/resolved.ts` |

This split matters: `ResolvedConnectionView` must stay importable by a bus contract, and the secret-bearing half must not (D16 confines secret-bearing shapes to `#credentials`).

`packages/inference/src/deps.ts` is the exact D15 package-root composition seam. It re-exports the port shapes owned by `packages/inference/src/contract/runtime.ts`; it is not permission for another root module or another type home. D333 retires custom static type-home enforcement; the ownership rule remains.

## 7. The composition seam

`packages/server/src/entry/compose/services.ts` constructs the runtime once and exposes `roleClientsFor(funderUserId)` — a PER-CALL bundle, not a boot-time binding. Each callable folds its task at call time, so a re-pointed binding governs the very next call with no restart and no invalidation hook to forget (`packages/inference/src/roles/role-clients.ts`). There is no `createDefaultRoleClients` and no floor default; a missing wire is a `tsc` error.

Callers supply the admitted funder. Chat turns freeze the room host as funder and `runAsUserId` at the turn boundary (D18/D19). Workloads persist nullable funding separately from enumeration scope and the synthetic execution actor. Authenticated admission derives funding from its Principal; trusted admission states funding explicitly. Retry and estimation preserve the stored funder. Unfunded workload-wide generation refuses instead of selecting another user. Vector calls and avatar analysis retain each producer owner's bindings and accounting identity. Current connection consent and credential authority remain execution checks.

## 8. Capability synthesis

Attachment quality lives in `UserSettings.chat.attachmentQuality`. The frozen room host's settings pass through `ForeignInputs` into turn preparation. Stored originals remain unchanged. The authorized media resolver reads GIF frame counts through the sharp adapter. Static GIFs remain images; animated GIFs use video preparation. The injected FFmpeg adapter resizes motion before data-URI encoding. `generation.imageDetail` admits image detail on the OpenAI-compatible request. Curated model rows and declared overrides own that capability; other connections receive no application-authored detail field.

Motion preparation uses the packaged CLI from `node-av/ffmpeg`, not an executable found on `PATH`. `packages/server/src/entry/check-media.ts` rejects missing or unrunnable binaries after install, before build, and after production assembly. The pinned installer selects Linux, macOS and Windows binaries for x64 and arm64. Linux requires glibc; the installer provides no 32-bit or musl-specific asset. Runtime execution is verified on Linux amd64. The other targets have installer source coverage, not physical runtime verification.

ONE fold in `EVIDENCE_TIERS` order — `declared → measured → advertised → curated → family-floor → kind-floor` (`packages/contracts/src/inference/evidence.ts`, folded by `packages/inference/src/capability/synthesize.ts`). Each tier is a PARTIAL that overrides only the fields it states; `family-floor` ORs in and never subtracts; `sampling` REPLACES because it is the stated SET a tier vouches for and a patch grammar cannot express a measured absence. `declared` wins over a dated measurement with a `declared_overrides_measured` warning naming the field — the user's box is the truth about the user's box.

### Local servers: advertised evidence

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

### Caching controls

`packages/inference/src/funnel/resolve-cache.ts` resolves cache intent against model and route facts. `packages/contracts/src/inference/cache-policy.ts` owns its secret-free context and effective plan. Connection capability reads and preset effective reads project that same plan. Backend adapters translate controls without synthesizing capability facts. `packages/inference/src/backends/wire/cache-control.ts` remains the shared depth and breakpoint placement home.

App-authored prefix markers, request-wide automatic placement and provider-managed implicit caching are distinct. Disabling app markers does not promise upstream implicit caching is disabled. Curated rows admit supported model and route controls. Unknown Custom endpoints retain user-owned body, header and declared settings; a model name does not establish the serving vendor.

OpenRouter complete-response replay is separate from prefix caching. Explicit request controls precede typed preset settings, then configured connection headers, then default false. Fresh operations bypass replay without clearing a shared entry. A remote preset can prevent a hit even when the local request enables replay. The plan describes locally applied controls, not observed cache hits.

`packages/contracts/src/inference/usage.ts` owns normalized response-cache facts. Reported cost takes precedence; an observed OpenRouter response-cache hit establishes free billing when cost is absent. Missing token counters remain unknown. Prefix-read counts, replayed context size and response-cache facts remain separate.

The cache controls a turn sends are the vendors' own members. Anthropic's `cache_control` block is a `type` with an optional `ttl` of `5m` or `1h` ([Messages API](https://platform.claude.com/docs/en/api/messages)).
OpenAI's `prompt_cache_options` carries `mode`, `implicit` or `explicit`, and a `ttl` that defaults to `30m` ([Chat Completions API](https://developers.openai.com/api/reference/resources/chat/subresources/completions/index.md)).

### Native Google

The `google` provider uses `google-generative-ai` through the low-level V4 models from `@ai-sdk/google` (D279). Shared callers, prompt planning, stream reduction and task dispatch remain the runtime boundary. Native model discovery contributes method-derived kinds and advertised limits through the endpoint catalog mirror. `packages/inference/src/capability/sources/curated/google.ts` owns shared Gemini model facts; route-specific rows describe transport differences.

OpenRouter Gemini leaves explicit markers off by default. Automatic caching depends on the serving endpoint. A saved opt-in enables explicit markers through the shared planner and existing connection settings. Curated route facts declare prefix thresholds and fixed retention. The cache editor shows fixed retention without Anthropic price multipliers. A dynamic system half suppresses the static-only marker without moving content. History entries include preceding system content and may miss when it changes. Native Google uses implicit caching or a supplied cached-content reference; the runtime does not manage cache resources.

Native tool signatures remain separate from optional reasoning carry. Signed reasoning uses the existing host-only reasoning parts. Signed text and generated-image provenance use `contentSignatures` in variant metadata. History reads only selected variants and matches exact text or content-addressed asset ids before attaching signatures. Member-to-host forks remove this metadata. Public message views carry no signatures.

The native converter sends leading system instructions separately and preserves model-turn order. Shared model rows declare role floors and reasoning modes. Assistant prefill is enabled only where the curated route row records support. Native catalog thinking and sampler facts refine curated evidence; declared capability remains authoritative.

Google embeddings request the space width with `outputDimensionality`, preserve empty slots and normalize returned vectors. Embedding 1 uses native retrieval task types. Embedding 2 uses the shared retrieval text scaffold, with unprefixed multimodal pairs. The model and width remain the embedding-space identity.

## 9. The embedding-space invariant (lives ABOVE the package; constrains the embed surfaces)

The resolved encoder configuration defines vector compatibility. Embeddings retain model/precision tags, immutable generation identity and effective output width. Vector comparison fingerprints exclude connection-row identity; generation identity retains the concrete connection fingerprint. Width transformations and normalization must agree within a compatible space. The space width is the bound embedder's stated `dims`, so any width is admitted. A vector is never padded. An MRL model is asked for exactly `dims` and only its longer vector is cut to that width; every other width mismatch is refused. A width or model change is a generation change: moving the target deletes the owner's old vectors in the same batch, and the sweeps rebuild the index with progress. A vector write lands only while its generation is the owner's target. Search refuses until the rebuild is promoted. Discovery reads the target generation during a rebuild, so it shows the partial index. Generation identity omits a 1024 width, so ids minted without a width term stay valid. Every search scan filters to its query's width, and every discovery read keeps only the owner's current generation.

Connection writes compare the same concrete fingerprint used by generation identity, plus the stated width. Changes trigger reindexing even when a native MRL setting changes but the width does not. A matching model name on another backend does not bypass this comparison. Preserve fingerprint serialization and unchanged stored generation identities.

The embed and imageEmbed surfaces carry model and dimensions through to storage. Caption requests may explicitly permit same-encoder text fallback through `allowTextFallback`; generic multimodal requests remain strict. This package does not compare vectors. Cluster ownership lives in [`Knowledge-Cluster.md`](Knowledge-Cluster.md).

A multimodal pooling request spells vLLM's chat content parts. An image embed posts `messages` of `role` and `content`, each part a `type` with its `text` or `image_url.url` ([Embedding Usages](https://docs.vllm.ai/en/stable/models/pooling_models/embed/)).
A multimodal rerank query or document passes its parts as `content`, our `ScoreParam.content` ([Scoring Usages](https://docs.vllm.ai/en/stable/models/pooling_models/scoring/)).

## 10. Esoteric / detailed rules (preserve exactly — the numbering is cited from code and from the inference program doc; do not renumber)

1. **The agent-sdk credential firewall is rebuilt every turn and ordered for safety** (`packages/inference/src/backends/agent-sdk/env.ts`). The child carries exactly its connection's credential, chosen by the row's `auth` and never by the secret's shape (D372). A `claude-sub` row's pasted `claude setup-token` rides `CLAUDE_CODE_OAUTH_TOKEN`, and writable state lives in the user's own runtime dir (`CLAUDE_CONFIG_DIR = <USER_RUNTIME_DIR>/<owner>/claude`, never `~/.claude`). A `claude-api` row's Anthropic API key rides `ANTHROPIC_API_KEY`, and its state lives in the key's own dir (`<USER_RUNTIME_DIR>/<owner>/claude-api/<credentialId>`), which goes with the key on a replace or a remove. The other sign-in's variable and every other auth/identity knob are pinned `undefined`; a row on the wire with any other `auth` is refused before the spawn. Layering is the security: host baseline (an allowlist of host conveniences, so no Claude/Anthropic variable and no app secret enters) → runtime knobs → the user escape hatch (allowlisted to the Claude runtime knob namespace, then reserved-filtered) → **the auth pins last**, so nothing above can override them. Reorder these and a preset can repoint auth. There is no host-file path and no OpenRouter skin, and no host variable ever authorizes the subprocess — only the connection's own saved credential does.

2. **There is no born default and no floor: every resolution is a fold over the funder's own rows.** `binding(actor, task) → binding(actor, ridesOn) → binding(funder, task) → binding(funder, ridesOn) → none`, one indexed lookup per hop (`packages/inference/src/resolve/precedence.ts`). `scope: "owner"` tasks (the vector space) ignore the actor ref — an owner has one space. A binding whose connection was deleted reads `no-connection` (SET NULL), never a dangling id.

3. **The agent-sdk seed-frame shape matters — the canon feed is wired.** A fresh `SessionStore` seeded from canon must use full frames (`type`/`uuid`/`parentUuid`/message + timestamp) — bare frames get "No conversation found"; an ASSISTANT-FIRST seed does not resume. The `init` frame carries a SHAPE GUARD that throws loudly at boot (`packages/inference/src/backends/agent-sdk/verify.ts`). The request carries `seed` (the model-visible pre-turn transcript, split from the neutral turn's history by `packages/inference/src/backends/agent-sdk/turn-input.ts` behind `toChatRequest` (D177), and the split is total: a history with no trailing user row seeds whole, and the prompt is the host-authored `AGENT_CONTINUATION_PROMPT_STUB`). `ensureSeededSession` RESUMES a recorded session only while its stored transcript still matches the seed (assistant runs concatenate — the SDK splits one reply per block; user runs join with `AGENT_PROMPT_TAIL_JOINER`) and otherwise reseeds a fresh DETERMINISTIC session (`seedSessionId(chatId, seed, salt)`), so a swipe or edit can never resume a transcript holding the rejected text, and byte-identical rebuilds keep the API-side prefix cache warm across reseeds AND process restarts (a durable store is an optimization, not a correctness need). The store is keyed by `sessionId` ONLY — the SDK derives `SessionKey.projectKey` from its sanitized spawn cwd, so honoring it would orphan our pre-spawn seeds. Backend-internal (`packages/inference/src/backends/agent-sdk/session/`); the domain never sees a session concept.

4. **Absence fails CLOSED, in both directions, and says which absence.** A wire whose `needs` were unmet is not in the registry → `requireBackend` throws typed and availability reads the ACTIONABLE cause (`runtime-missing` for the agent-sdk wire with no `claude` executable, `unavailable` otherwise — `packages/inference/src/resolve/availability.ts`). A wire that IS built but lacks a method → `requireMethod` throws typed rather than a `TypeError` on an undefined call. Neither path has a default.

5. **`cache_control` placement is split: the runner PLACES, the chat domain COMPUTES.** `computeCacheBreakpointPlacements` (`packages/inference/src/backends/wire/cache-control.ts`) turns a CONVERSATIONAL depth-from-end — counted in role groups over the delivered history by `computeHistoryBreakpoint` in `packages/server/src/domain/chat/assembly/shape.ts` with the placer's own counter (`cacheDepthCovering`), never in wire-array offsets — into the structured-block form, gated on `cacheMinTokens`, and places a PAIR (`depth`, `depth+2`) so a hit survives Anthropic's 20-block lookback on a long conversation. A requested depth the conversation cannot reach places nothing and says so loudly (`provider.cache_depth_unreachable`) — D41, no silent degrade. Two wire facts matter: an unknown ttl makes OpenRouter answer 200 and silently drop the whole block (~10x the cost of a cached turn), so the ttl allowlist is a guard; and `order` alone does not pin a provider (`allow_fallbacks` defaults TRUE, and a probe caught a turn walking Anthropic → Bedrock → Azure → Google, re-billing the prefix at every non-caching hop), so `effectiveProviderRouting` pins `order` + `allow_fallbacks: false`. **The agent-sdk path caches DIFFERENTLY** — the SDK owns the wire body, so the runner cannot place breakpoints on it. The system-region halves (static and dynamic) join ONE `systemPrompt`, where the prompt order put them. System rows below the history, which the chat engine keeps only on a `midConversationSystem` model at a level that keeps system rows, are lifted off the transcript into `tailSystem` and ride a `UserPromptSubmit` hook's `additionalContext` (`tailSystemOptions` in `packages/inference/src/backends/agent-sdk/translate.ts`) beside the prompt, their own position. SDK caching is CONTENT-keyed, not session-keyed — which is what makes deterministic reseeds and cross-restart resume affordable with no durable store. The measured per-channel matrix is in git history; **the hand-run probe that produced it was deleted with the package extraction and has no successor on the tree** — re-running it after an SDK bump means rebuilding it first.

**The agent-sdk path never uses the array `systemPrompt` form** (`[static, dynamic]`) to fix cache busting. The array form keeps the static half cached, but the bundled CLI gates it off, and it leaks the dynamic-boundary sentinel (`[Scene note …]`) into context the model can see and quote back. Volatile context goes through the `message-tail` channel instead. `buildSystemPrompt` in `packages/inference/src/backends/agent-sdk/translate.ts` joins the halves into one string and strips `SYSTEM_PROMPT_DYNAMIC_BOUNDARY` from both. Re-measure the array form with a live probe before adopting it after an SDK upgrade.

6. **A foreign connection id and a missing one are ONE indistinguishable refusal — kind AND text.** `connectionNotFoundMessage` is a single literal shared by the resolver's owner check and the runtime root's id-taking reads (`packages/inference/src/resolve/resolve-task.ts`), because `invalid` is the one error case the transport lets carry its own message to the caller, so two distinguishable refusals would be an existence oracle for any id a caller can type. The distinction survives inward: the owner-mismatch case records a `securityEvent` (a binding naming a stranger's row is a domain bug no caller can provoke); the caller-supplied-id guard records nothing, or an authenticated stranger could fill the security log by typing ids. The domain door pre-gates with the same refusal (`ConnectionNotFoundError` in `packages/server/src/domain/connection/contract/errors.ts`); this guard must never answer more precisely than the door it backs. The runtime's connection port (`ConnectionStore.get`, implemented by `fetchConnectionById` in `packages/server/src/domain/connection/persistence/connections.ts`) reads by id and carries no owner predicate; the runtime compares `ownerId` itself, so a foreign row reaches the mismatch event. `tests/server/domain/connection/persistence/connections.int.test.ts` pins it.

7. **`detectModelFamily` owns model-family matching.** Its anchored Claude pattern rejects third-party forks. `isAnthropicModel` in `packages/inference/src/backends/wire/cache-control.ts` delegates to that detector. The result governs Anthropic routing. The shared cache policy admits model-specific controls; shape and placement preserve block ends only where the effective policy and required turn floor permit them. `cache_control` is not exclusive to Anthropic. Model facts remain in the capability fold; transport guards read the resolved facts.

8. **The reasoning guard is API-level and lives ONLY in the funnel.** `packages/inference/src/funnel/resolve-chat.ts` owns reasoning gating, the effort clamp, the adaptive/budget guard, sampling capability-gating, the output clamp, the dynamic-context channel and the reply-images decision — never re-derived per backend, and its second consumer is `preset.resolveEffective` so the editor projects exactly what the next turn sends. A side-generation item's reasoning posture and output room are an argument of that same resolution, not a second resolver. Every drop is LOUD (D41): a budget handed to an `adaptive` or `effort` model 400s live, so the funnel drops it and emits `adaptive_budget_dropped` / the effort-mode warning. Downstream, an endpoint that rejects `reasoning.effort:"none"` gets a strip-and-replay ONCE, pre-commit-safe (`packages/inference/src/backends/openai-compat/chat.ts`), and the APPLIED effort is read back off the options the LAST attempt built, never recomputed from the knobs (`packages/inference/src/backends/wire/applied-effort.ts`). ADR 0112's fold keeps the extraction tools attached with `tool_choice:"auto"` on every hosted wire, unchanged by reasoning. With reasoning ON, a hosted model regularly treats emitting those tool calls as discharging the beat and writes no prose; the recovery pass (`packages/server/src/domain/chat/engine/recover-narrative.ts`) reruns a tool-less prompt instead of discarding the turn.

9. **`summarize` and `structured` are side generation over the chat turn, never separate engines.** Both are ordinary tasks on `WIRE_DEFS[wire].serves`. Each item is one non-delivered chat turn on the connection's own api, with the `side-gen` posture and the role preset's params and window, run through the wire's chat path by one loop (`packages/inference/src/roles/side-gen.ts`). A fix to a wire's chat request therefore reaches side generation by construction. `structured` returns the SAME `SummarizeResult` with schema-conforming JSON in each item's `text`. `structured` is a METHOD on the bundle, never sniffed off an option, and how its payload rides is the structured plan's (`packages/inference/src/structured/plan.ts`).

10. **An `auth: endpoint` row is FULLY user-declared — nothing is baked.** The user supplies the base URL and auth, the `features` overrides (prefill switch, strict-JSON posture, effort field, sleep/wake paths, rerank path, reasoning keys), the model profile via `declared` capability, the extra body fields (`extras`), and the request/response transforms (`ConnectionTransport`: headers, an include/exclude body pair applied as the endpoint's final word, and a dot-path `responseMap` that reshapes a non-OpenAI reply into one the shared reducer can read). Folded once at resolve — `wire default ← provider row ← connection.declared.features`. `extras` is open by definition; a denylist guards it on write and read, and on the openai-compatible transport the user's body wins every other collision: a modelled param, a preset knob, and every key the body shaper computes. The endpoint's whole behavior is the user's config, so it ripples into nothing.

11. **The embedding-space invariant constrains the embed surfaces, and the local-light dtype is EXECUTION truth.** §9 states the invariant. Its sharp edge in this package: a `local-light` embedding connection inherits the deployment's served dtype, and an explicit `declared.embedding.dtype` that disagrees is REFUSED at resolve before any writer, reader or purge can act on a space tag the encoder does not produce (`withLocalLightEmbedDtype`, `packages/inference/src/resolve/resolve-task.ts`). The dtype is part of the space tag (`localLightEmbedSpaceTag`).

Local-light executes model calls in its worker thread. Its host scheduler prioritizes `inputType: "query"` text embeddings between bounded indexing batches. An active native call finishes before the next call starts. Model loading and active inference still contribute to query latency. The scheduler preserves the shared request vocabulary and embedding space.

12. **A plugin provider's metadata is stored whole and stays unread by key.** The plugin member of the `variantProviderMetadataSchema` union (`packages/contracts/src/chat/messages.ts`) keeps the provider's own bag under `raw` (`packages/inference/src/backends/wire/provider-metadata.ts` `pluginArm`). No host code reads a key of it, and it stays on the variant so a later reader can parse what the turn recorded.

## 11. Invariants (each names its enforcer)

1. **A domain calls the runtime front door, never a backend.** No per-wire dispatch case in any domain. *(resolve-time: `packages/inference/package.json` exports exactly `"."`, so a deep import fails `tsc` TS2307 — plus the `inference-cake` dep-cruiser rule.)*
2. **Backends are sealed — no backend imports another.** Cross-backend work goes through `contract/` or the shared pure seams `backends/http/`, `backends/wire/` and `backends/v4/`. *(Dep-cruiser rule `infra-strategy-isolation` governs `@orb/inference`, not server infra. Its name is historical; the exempt dirs derive from `WIRES`, so a fifth wire inherits the seal.)*
3. **The backend-dispatch vocabulary never leaves the package.** `BACKEND_DEFS`, `ProviderBackend`, `requireBackend` are unreachable from `server`. `wire` itself is public (it is on `ResolvedConnectionView` and the client renders the picker from it) — the seal is on the map, not the word. *(resolve-time, same mechanism as invariant 1.)*
4. **The package's public surface is the single `.` entry.** Everything a consumer may use is re-exported by `packages/inference/src/index.ts`. *(resolve-time.)*
5. **The agent-sdk firewall is unleakable and unconstructable-around.** Reserved keys filtered before the auth overlay; the auth pins last; the connection's own token or key, under its `auth`'s one variable, is the only credential the spawn can see. *(test-time: `tests/inference/backends/agent-sdk/child-credential.int.test.ts`.)*
6. **No born default — every task resolves through the funder's own bindings or answers `no-connection`.** *(test-time: `legacy-source/inference/resolve/resolve-task.suite.test.ts`, `legacy-source/inference/roles/role-clients.suite.test.ts`.)*
7. **One backend per wire, and `serves` is DATA pinned against the implemented methods.** *(test-time: `legacy-source/inference/registry/backends.test.ts` — it also pins that a skipped wire is absent and named.)*
8. **The task contract is thin and stable — adding a wire changes no consumer.** *(compile-time: `Record<Wire, …>` and `assertNever` make a missed case a `tsc` error.)*
9. **The funnel READS the capability and never authors it.** No capability synthesis inside any runner or the funnel; synthesis has one home. *(compile-time: `resolveChat(intent, capability)` takes the descriptor as an argument.)*
10. **`vector-math` is `kit`, not this package.** *(resolve-time + the `kit-purity` dep-cruiser rule.)*
11. **The isomorphic vocabulary is `@orb/contracts/inference`; `@orb/inference` is NODE-ONLY.** The browser renders the picker from contracts. *(The package dependency boundary is enforced by resolver and dependency-cruiser rules.)*
12. **A plugin provider id resolves per owner (D147, D265).** Each owner who enables a plugin that declares the id holds their own claim, bound to that owner's definition, and the id answers that owner only while the claim's install is enabled. The row pins its author's `baseUrl`, so every registry read names its viewer (`ProviderRegistry.get`/`list`), the store serves each claim to its owner only (`packages/server/src/domain/connection/persistence/provider-rows.ts`), and the domain door refuses any other caller with `ProviderUnknownError` (`packages/server/src/domain/connection/substrate/admission.ts`). A claim is permanent for its owner, so another user can neither block nor shadow it, and the owner's retained connections never follow the id to a different definition. Resolve reads as the connection's owner, so a saved row stops resolving when its owner holds no enabled contributing install. An admin distribution works through each recipient enabling their own copy. The picker names the plugin, and names an admin row by its base URL host (`providerDisplayLabel`). *(test-time: `legacy-source/server/domain/plugin/activation/provider-contributions.suite.int.test.ts`, `legacy-source/server/domain/connection/persistence/provider-rows.int.test.ts`, `legacy-source/inference/registry/providers.test.ts`, the cross-tenant sweep.)*
13. **An admin edit carries `features`, and the endpoint fields stay locked.** `AdminProviderPatch` names `features` and never the id, wire, dialect, auth or base URL (`packages/contracts/src/inference/admin-provider.ts`). A declared path in `features` is a plain path on the row's own base URL, so no feature names a host or moves a key (`tests/contracts/inference/declared-path.contract.test.ts` pins the path shape).

## 12. Known gaps (stated, not invented)

- **The agent-sdk behavioral probe fleet is GONE.** `scripts/probes/sdk-*.ts` (cache, session, hook-wire, tool-seed, …) and their `pnpm sdk:*-probe` aliases were deleted in the extraction commit `9a6061b487`; the measured matrices they produced are in git history. Any claim in §10 item 3 or 5 that says "re-run after an SDK bump" currently has no runnable instrument.
- **Four dep-cruiser rules once scoped to the deleted server infra/providers tree now govern the package instead.** They are spelled here without code formatting, per the note above, because that tree does not exist. What each governs now:
  - `providers-public-surface-only` — everything outside `@orb/inference` may import only the package front door (`packages/inference/src/index.ts`); a deep reach into a family, the funnel, the registry or `contract/` is RED. `tooling/` is exempt to its own narrower half; the test kit reaches only the front door.
  - `infra-strategy-isolation` — a module in `packages/inference/src/backends/<wire>/` may not import a sibling backend's internals; `backends/http/`, `backends/wire/` and `backends/v4/` are the derived shared seams. Enforces invariant 2 above; the `infra` in its name is historical only (see that row).
  - `credential-firewall-openrouter-not-agent-sdk` — WIDENED, not merely re-pointed: `reachable: true` from EVERY backend except `agent-sdk` itself (plus the surviving openrouter-named catalog/capability modules) to `backends/agent-sdk/`, so no sibling reaches the subscription plane through any chain. The old rule fenced one directory; OpenRouter no longer HAS one — it is a provider row's `dialect` on the shared `openai-compat` transport — so fencing the name would have left the real leak surface open. The name is historical for the same citation reason.
  - `tooling-no-provider-families` — the tooling half: a tool may import the front door but not `packages/inference/src/(backends|contract)/`, except `packages/inference/src/contract/index.ts`. Its vLLM shared-builder carve-out died with its subject (nothing in the package builds an engine argv).
  - `vllm-surface-isolation` was **DELETED**, not re-pointed: there is no vllm module left to isolate — vLLM is a provider ROW on the `openai-compat` wire and the fleet lives outside this repo in the owner's infra.
- No custom static pattern checker owns the Anthropic model-family anchor; preserve the code's shared detector when changing that behavior.
