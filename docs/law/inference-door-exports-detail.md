---
kind: law
status: active
updated: 2026-12-11
---

# The inference door's runtime exports

The detail behind `docs/law/Tier-3b-Providers.md` §5, "Layout". That doc names `createInferenceRuntime` as the one surface. This doc states why each runtime value the door forwards beside it is a door export.

`packages/inference/src/index.ts` holds the door's re-exports and the composition root only. The mirrors, the warms and the id-taking reads the root wires live in `packages/inference/src/roles/`. A type export needs no reason here: the door forwards every type a consumer names (`docs/law/Tier-3b-Providers.md` §6).

## Rule for a new runtime export

A runtime value goes on the door only when a server caller needs it before, beside or without a resolved runtime call, and the value is pure over shapes the caller already holds. A value that needs the registry, a mirror, a backend or a credential goes behind `createInferenceRuntime`. A value that needs nothing from this package goes to `@orb/contracts` or `@orb/kit`. Add its row below in the same change.

## Reasons

| Export | Source | Reader | Why it is a door export |
| - | - | - | - |
| `claudeRuntimeScopeOf`, `availableClaudeExecutable` | `packages/inference/src/backends/agent-sdk/` | `packages/server/src/entry/compose/services.ts` | The composition root hands the credentials domain a runtime-scope read for a key, which can name a plugin row the registry does not yet hold, and hands the runtime its executable before the runtime exists. Both read the host and a provider row, never a backend instance. |
| `AGENT_SDK_PLUGIN_FILES` | `packages/inference/src/backends/agent-sdk/runtime-plugin.ts` | `packages/server/src/infra/storage/user-runtime-dir.ts` | The server writes the runtime plugin's files into the user runtime directory before any agent-sdk spawn, and every spawn loads the plugin from there. The file set is the backend's own, so the writer reads it rather than restating it. |
| `ownText` | `packages/inference/src/contract/scrubbed.ts` | `packages/server/src/domain/search/verbs/digests.ts` | A caller that rewraps a `ProviderError` with its own words writes them as scrubbed text, so its message keeps the brand a provider string needs to reach a user. |
| `cachePolicyContextOf`, `responseReplaySupportedFor` | `packages/inference/src/backends/http/response-cache.ts` | `packages/server/src/domain/connection/verbs/resolve.ts` | The connection door projects the cache context of a resolve it already ran. Both are pure over `Resolved`. |
| `cacheDepthCovering`, `rowIndexAtCacheDepth` | `packages/inference/src/backends/wire/cache-control.ts` | chat assembly, chat history and the buddy context | The history builder places cache breakpoints on rows it builds before the turn. The wire's own placer reads the same functions, so the two cannot drift. |
| `ProviderError`, `StructuredOutputError`, `GenerationObservationPersistenceError` | `packages/inference/src/contract/` | the transport error map and every structured caller | A caller narrows a thrown failure with `instanceof`, so the class itself crosses the door. |
| `generationOf`, `generationReadOf`, `routesOf`, `postureOfTask`, `withPresetWindow`, `statedOnConnection`, `LOCAL_LIGHT_MODEL_SLOTS`, `LOCAL_LIGHT_LOAD_PRIORITY` | `packages/inference/src/contract/` | bindings, presets, chat, buddy, rpg and boot prefetch | Pure folds over the package's own contract shapes, which `@orb/contracts` cannot hold because the shapes carry the secret-bearing `Resolved` (`docs/law/Tier-3b-Providers.md` §6). |
| `textPart`, `mediaPart`, `reasoningPart`, `providerItemPart`, `toolCallPart`, `toolResultRow`, `toolResultText`, `reasoningPartsFor`, `replayableReasoningParts` | `packages/inference/src/contract/` | chat history, the chat pipeline and the buddy context | The history row constructors and the reasoning parts a row may replay. The history is built outside the package and handed in whole (D177). |
| `resolveCachePolicy`, `structuredFitFor`, `resolveCarryReasoning`, `resolveChat`, `planStructuredFor`, `presetCarriageOf` | `packages/inference/src/plan/` | presets, connections, chat, buddy, refinery and rpg | The planner's answers a caller shows or acts on before the wire call: the preset deck and its carriage, the history-build thinking carry and the schema fit. One policy home, two readers. |
| `presetRouteOf` | `packages/inference/src/route/select.ts` | the connection door (`packages/server/src/domain/connection/verbs/resolve.ts`) | The preset screen shows the route a send would take for the preset's params. The answer is the selector's own, over a resolve the door already ran. |
| `turnRouteOf`, `turnAttachmentVerdict` | `packages/inference/src/roles/turn-route.ts` | the chat pipeline, the chat read, rpg delivery and state rounds, the buddy loop, the Smart arbiter, the summarize window, the refinery preview and avatar analysis | A caller asks before the turn whether its tools ride, whether a forced round or a structured payload rides, whether a continued row keeps its stamp, which attachments convert and whether images are read. The answer is the selector's own choice of route for the turn's needs, among the routes the turn may reach (a side generation stays on its own wire), so a pre-turn verdict never reads the connection's first offered route. Only this door mints the branded `TurnRoute`, and a forced tool round is built only on one. |
| `localLightTargetOf` | `packages/inference/src/resolve/operation-capabilities.ts` | boot prefetch (`packages/server/src/entry/boot/local-light-prefetch.ts`) | The warm-up loads exactly the model a resolved slot's first request loads, read off a resolve the boot step already holds. |
| `effectiveKnobReadings`, `isResolveRefusal`, `NoConnectionError`, `requiresHubModelId`, `resolveSideGenSampling`, `supportsManagedCompaction` | `packages/inference/src/resolve/` | presets, connections, chat, buddy, rpg and boot prefetch | The label half of a resolve and its refusal shapes. A caller reads them off an outcome it already holds, so no second resolve runs. |
| `toChatRequest`, `wireToolsOf`, `runStructuredChat`, `toForcedToolRoundRequest`, `unavailableRefusal`, `isStructuredTurnFailure`, `runStructuredTurn` | `packages/inference/src/roles/` | chat, buddy, rpg, refinery, discovery and automation | The neutral projections a caller hands its history and tools through, and the structured and forced-tool rounds over the executor the caller already holds. No caller branches on a wire. |
| `soleReplyOf`, `soleItemText` | `packages/inference/src/roles/sole-item.ts` | chat, refinery, discovery, embeddings, imagery, character, automation and plugin side calls | A one-input batch answers one item, and an empty reply is that item with blank text and the usage it spent. One read tells an empty reply from text, so no caller indexes the batch and each caller decides what an empty reply means. |
