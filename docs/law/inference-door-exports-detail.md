---
kind: law
status: active
updated: 2026-12-06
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
| `supportsToolInputExamples` | `packages/inference/src/backends/anthropic-messages/model.ts` | `packages/server/src/domain/rpg/tools/rounds/prompts.ts` | A tool round writes its prompt before the call. The answer is a pure read of the resolved route the round already holds. |
| `cachePolicyContextOf`, `responseReplaySupportedFor` | `packages/inference/src/backends/http/response-cache.ts` | `packages/server/src/domain/connection/verbs/resolve.ts` | The connection door projects the cache context of a resolve it already ran. Both are pure over `Resolved`. |
| `cacheDepthCovering`, `preservesCacheBlockEnds`, `rowIndexAtCacheDepth` | `packages/inference/src/backends/wire/cache-control.ts` | chat assembly, chat history and the buddy context | The history builder places cache breakpoints on rows it builds before the turn. The wire's own placer reads the same functions, so the two cannot drift. |
| `ProviderError`, `StructuredOutputError`, `GenerationObservationPersistenceError` | `packages/inference/src/contract/` | the transport error map and every structured caller | A caller narrows a thrown failure with `instanceof`, so the class itself crosses the door. |
| `generationOf`, `generationReadOf`, `postureOfTask`, `withPresetWindow`, `LOCAL_LIGHT_MODEL_SLOTS` | `packages/inference/src/contract/` | bindings, presets, chat, rpg and boot prefetch | Pure folds over the package's own contract shapes, which `@orb/contracts` cannot hold because the shapes carry the secret-bearing `Resolved` (`docs/law/Tier-3b-Providers.md` §6). |
| `textPart`, `mediaPart`, `reasoningPart`, `toolCallPart`, `toolResultRow`, `toolResultText`, `thoughtSignatureOf` | `packages/inference/src/contract/` | chat history and the buddy context | The history row constructors for `LanguageModelV4Message` rows (D45). The history is built outside the package and handed in whole. |
| `resolveCachePolicy`, `structuredFitFor`, `resolveCarryReasoning`, `resolveChat`, `planStructuredFor` | `packages/inference/src/plan/` | presets, chat, buddy, refinery and rpg | The planner's answers a caller shows or acts on before the wire call: the preset deck, the history-build thinking carry and the schema fit. One policy home, two readers. |
| `prefillFitFor` | `packages/inference/src/plan/compose.ts` | the chat turn pipeline, wired by [4836](../work/4836-server-domains-ask-inference-instead-of-re-deciding.md) | The pipeline decides whether an authored prefill survives the turn's tools before it builds the request. The answer is the compose row's own fact over the route the pipeline already holds, so the pipeline and the turn cannot disagree. |
| `presetAxesOf` | `packages/inference/src/plan/compose.ts` | the preset screen, wired by [4837](../work/4837-the-preset-screen-renders-each-control-from-the.md) | The screen shows each axis a preset carries, gives up or is refused on a route with no turn to send. The same planners and conflict rows a sent turn runs answer it, over a resolve the caller already ran. |
| `carriesOfferedTools` | `packages/inference/src/roles/chat-rounds.ts` | the chat turn pipeline, wired by [4836](../work/4836-server-domains-ask-inference-instead-of-re-deciding.md) | A caller asks before it attaches tools it only offers. The answer is pure over the route's features and capability, which the caller holds. |
| `effectiveKnobReadings`, `isResolveRefusal`, `NoConnectionError`, `requiresHubModelId`, `resolveSideGenSampling`, `supportsManagedCompaction` | `packages/inference/src/resolve/` | presets, connections, chat, buddy, rpg and boot prefetch | The label half of a resolve and its refusal shapes. A caller reads them off an outcome it already holds, so no second resolve runs. |
| `toChatRequest`, `wireToolsOf`, `carriesForcedToolRound`, `carriesStructured`, `forcesToolRound`, `runStructuredChat`, `toForcedToolRoundRequest`, `unavailableRefusal`, `isStructuredTurnFailure`, `runStructuredTurn` | `packages/inference/src/roles/` | chat, buddy, rpg, refinery, discovery and automation | The neutral projections a caller hands its history and tools through, and the structured and forced-tool rounds over the executor the caller already holds. No caller branches on a wire. |
