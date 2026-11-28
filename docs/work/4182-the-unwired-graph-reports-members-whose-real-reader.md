---
kind: tooling
status: doing
updated: 2026-11-28
priority: P3
challenge: C
area: tooling
lane: claude-b
plan: unwired-code
---

# The unwired graph reports members whose real reader it cannot follow, by class

## What

The judge pass found these graph rows wrong: each member has a reader or a receiver the graph does not credit. Each class names the read shape; each row names its evidence.

### host-standin: 83 rows

- `LiveResolverProbeElement.style.*` (packages/ui/src/lib/live-token-resolver.ts): a DOM-lib-free structural stand-in for an HTMLElement's style; the writes at ui lib/live-token-resolver.ts:129,130,194,195 land on a real element the browser reads
- `LiveResolverPaintCanvas.*` (packages/ui/src/lib/live-token-resolver.ts): owner review b3 "scanner: DOM or host object write": a canvas stand-in whose width and height the browser reads
- `LiveResolverPaintCanvas.getContext.willReadFrequently` (packages/ui/src/lib/live-token-resolver.ts): the settings object at ui lib/live-token-resolver.ts:150 goes to a real canvas getContext, which the browser reads
- `LiveResolverObserverOptions.*` (packages/ui/src/lib/live-token-resolver.ts): MutationObserver options passed at ui lib/live-token-resolver.ts:288,293; the browser reads them
- `declaresOverlay.[OVERLAY_RELATION_ATTRIBUTE]` (packages/ui/src/lib/overlay-relation.ts): the returned data attribute is spread onto a DOM element by its callers; the overlay check reads the attribute from the DOM
- `ReducedMotionObserver.observe.*` (packages/ui/src/lib/use-prefers-reduced-motion.ts): MutationObserver options at ui lib/use-prefers-reduced-motion.ts:34; the browser reads them
- `Anchorish.*` (packages/client/src/lib/download-json.ts): owner review b3 "scanner: DOM or host object write"
- `Observer.observe.*` (packages/client/src/lib/flip-phase.ts): MutationObserver options at client lib/flip-phase.ts:107; the browser reads them
- `LockManagerLike.request.ifAvailable` (packages/client/src/lib/session-channel.ts): options to the browser's navigator.locks.request (client lib/session-channel.ts:167)
- `MinimalDocument.addEventListener.capture` (packages/client/src/lib/use-focus-on-mount.ts): listener options to the real document (client lib/use-focus-on-mount.ts:112,123)
- `VtMutationObserver.observe.*` (packages/client/src/lib/view-transition.ts): MutationObserver options at client lib/view-transition.ts:168
- `packEntries.entries.mtime` (packages/server/src/infra/plugin-source/pack-plugin-dir.ts): zip entry options to fflate's zipSync, which reads mtime
- `ProfiledOrderRequest.profile` (packages/server/src/infra/acme/issuer.ts): the ACME client's createOrder sends it to the CA (server infra/acme/issuer.ts:85)
- `*` (packages/ui/src/markdown/dice-inline.tsx): local stand-ins for the mdast, hast and micromark types the markdown pipeline (remark-rehype, micromark compile) reads; ui markdown/dice-inline.tsx:43-138
- `validateInviteForm.fields` (packages/client/src/features/chat/lib/invite-form-model.ts): the TanStack Form validator result shape; the form library reads fields to place each error
- `useInviteForm.fields` (packages/client/src/features/chat/hooks/use-invite-form.ts): TanStack Form onDynamic result; the library reads fields
- `validateProseLengths.fields` (packages/client/src/features/chat/lib/prose-settings-model.ts): TanStack Form validator result; the library reads fields
- `ProseAutosaveForm.fields` (packages/client/src/features/chat/components/prose-settings-section.tsx): TanStack Form onDynamic result
- `PersonaForm.fields` (packages/client/src/features/persona/hooks/use-persona-form.ts): TanStack Form onDynamic result
- `IdleGlobals.requestIdleCallback.timeout` (packages/ui/src/fuzzy-search/fuzzy-search.ts): the options object goes to the browser's requestIdleCallback at ui fuzzy-search/fuzzy-search.ts:132
- `validateAddModelOnKey.fields` (packages/client/src/features/credentials/lib/add-model-on-key-form-model.ts): TanStack Form validator result
- `validateAddConnection.fields` (packages/client/src/features/credentials/lib/add-connection-form-model.ts): TanStack Form validator result
- `useAddConnectionForm.fields` (packages/client/src/features/credentials/hooks/use-add-connection-form.ts): TanStack Form onDynamic result
- `useAddModelOnKeyForm.fields` (packages/client/src/features/credentials/hooks/use-add-model-on-key-form.ts): TanStack Form onDynamic result
- `packPluginFolder.entries.mtime` (packages/client/src/features/plugin/lib/plugin-bundle.ts): zip entry options to fflate's zipSync, which reads mtime (client plugin/lib/plugin-bundle.ts:137)
- `validatePresetConfig.fields` (packages/client/src/features/preset/lib/preset-editor-model.ts): TanStack Form validator result
- `validatePresetProse.fields` (packages/client/src/features/preset/lib/preset-editor-model.ts): TanStack Form validator result
- `PresetForm.fields` (packages/client/src/features/preset/surfaces/preset-editor-surface.tsx): TanStack Form onDynamic result
- `useAdminProviderForm.fields` (packages/client/src/features/user-admin/hooks/use-admin-provider-form.ts): TanStack Form onDynamic result
- `useCreateUserForm.fields` (packages/client/src/features/user-admin/hooks/use-create-user-form.ts): TanStack Form onDynamic result
- `useIpCertificateForm.fields` (packages/client/src/features/user-admin/hooks/use-ip-certificate-form.ts): TanStack Form onDynamic result
- `useRunWorkloadForm.fields` (packages/client/src/features/workloads/hooks/use-run-workload-form.ts): TanStack Form onDynamic result
- `useCreateScheduleForm.fields` (packages/client/src/features/workloads/hooks/use-create-schedule-form.ts): TanStack Form onDynamic result
- `packPluginDirectory.entries.mtime` (packages/plugin-toolchain/src/index.ts): the entry options go to fflate's zipSync at plugin-toolchain/src/index.ts:586, which reads mtime for the DOS date
- `buildToolRoundWireTools.constrained.properties.items` (packages/contracts/src/rpg/extraction-prompt.ts): a JSON Schema keyword in the tool definition sent to the provider (contracts rpg/extraction-prompt.ts:398); the provider reads it
- `createRegexTest.sandbox.*` (packages/server/src/primitives/regex/index.ts): globals of a node:vm context; the script run inside it reads regex and haystack (server primitives/regex/index.ts:215-227)
- `ContentDialogProps.popupProps.*` (packages/client/src/components/content-dialog.tsx): data attributes spread onto the popup element (client components/content-dialog.tsx); the DOM and the tests' selectors read them
- `passthrough.data-testid` (packages/client/src/components/library-row\.tsx): a data attribute spread onto the row element
- `ListPageProps.*` (packages/client/src/components/list-page.tsx): data attributes spread onto the page element
- `ModalTriggerAttributes.data-modal-open` (packages/client/src/features/app-shell/hooks/use-modal-trigger.ts): a data attribute spread onto the trigger (client app-shell/components/rail-button.tsx:81, command-chip.tsx:41); the stylesheet keys off it
- `SanitizeSchema.*` (packages/ui/src/markdown/policy.ts): the schema object goes to hast-util-sanitize at ui markdown/policy.ts:241, which reads clobber and clobberPrefix
- `NativeStartArgument.*` (packages/client/src/routes/router-view-transition.ts): the argument to the browser's document.startViewTransition (client routes/router-view-transition.ts:36)
- `PrincipalEnv.Variables.*` (packages/server/src/entry/http/contract/request-env.ts): Hono context variables read by key through c.get (server entry/http/auth-meta.ts:65,81)
- `TreeContext.json.error` (packages/server/src/entry/http/import-tree.ts): a stand-in for Hono's c.json; the body goes to the client's import upload
- `VtStartArgument.*` (packages/client/src/lib/view-transition.ts): the argument to document.startViewTransition
- `HastNode.type` (packages/ui/src/markdown/policy.ts): a stand-in for the hast node the rehype pipeline hands in; read through the library's own type
- `HastNode.type` (packages/ui/src/markdown/frame/raw-text-lift.ts): a stand-in for the hast node the rehype pipeline hands in
- `FlipAnimation.animationName` (packages/client/src/lib/flip-phase.ts): a stand-in for the browser's CSSAnimation, which sets animationName (client lib/flip-phase.ts:42,96)

### restated-param-type: 54 rows

- `AssetInspector.fsck.signal` (packages/server/src/foundation/observability/contract/debug.ts): the fsck implementation takes the signal through its own parameter type (server domain/assets/workload-contributions.ts:115 passes it too)
- `WorkloadClaim.admissionSystem` (packages/server/src/domain/workloads/contract/workload-row\.ts): the claim variant is read through the stored row's own admissionSystem column (server workloads/substrate/authorize.ts:108, persistence/queries.ts:428,517)
- `*` (packages/server/src/domain/chat/assembly/injections.ts): the spliced rows' speakerless, anchored and newChatMarker flags are read through the history row type at server chat/assembly/names.ts:139, context.ts:1069 and substrate/wire-history.ts:1045
- `*` (packages/server/src/domain/chat/assembly/shape.ts): role and content of the injected and squashed stage rows are read through the CanonRow union the stages carry
- `*` (packages/server/src/domain/chat/assembly/trace.ts): the trace stages' role members are read through the stage row types
- `preTurnCompactionPlan.currentCoverage` (packages/server/src/domain/chat/engine/engine.ts): read as args.currentCoverage at server chat/engine/engine.ts:1082,1113 after the plan is spread into the args
- `rpgTool.name` (packages/server/src/domain/rpg/tools/index.ts): read as def.name through ToolHandlerDefinition by the tool registry
- `deriveExtra.swipes` (packages/server/src/domain/stats/substrate/rates.ts): read as row\.swipes in the rates fold (server stats/persistence/rollups.ts:53,63)
- `bubbleFromForm.*` (packages/client/src/features/character/lib/character-theme-form-model.ts): the returned bubble lands in the theme override, read at client character-theme-form-model.ts:76-80 and :104 through the override's own bubble type
- `bubbleFromBg.bg` (packages/client/src/features/config/lib/theme-editor-model.ts): the returned bubble lands in the theme draft whose bubble type the theme scope reads
- `momentumBarItems.characterId` (packages/client/src/features/stats/lib/analytics-view-model.ts): a structural parameter restating MomentumRow; the bar items are keyed by it
- `dailyTokenBuckets.*` (packages/client/src/features/stats/lib/analytics-view-model.ts): a structural parameter restating the day bucket; approx is read at client analytics-view-model.ts:246 and local-calendar-folds.ts:68-127
- `personaBarItems.personaId` (packages/client/src/features/stats/lib/analytics-view-model.ts): a structural parameter restating the persona row
- `MomentumRow.characterId` (packages/client/src/features/stats/lib/local-calendar-folds.ts): read through momentumBarItems' structural parameter
- `createLocalPluginHost.readLog` (packages/server/src/infra/plugin-host/port.ts): read as ctx.host.readLog through the PluginHost port (server plugin/verbs/get-plugin-log.ts:21)
- `UnliftableTool.*` (packages/inference/src/backends/agent-sdk/terminal-tools.ts): copied into the backend contract's unliftable shape (inference contract/agent-sdk-backend.ts:105)
- `AutomationRuntimeDeps.toolUse.executeToolCalls.*` (packages/server/src/domain/automation/contract/runtime-ops.ts): the exec frame is read through ChatToolExecFrame by tool-use (server tool-use/substrate/capability.ts:19-22)
- `stableRows.*` (packages/server/src/domain/chat/assembly/shape.ts): the injected rows are read through the CanonRow union
- `ChatToolAdapter.executeToolCalls.principal` (packages/server/src/domain/chat/contract/tool-adapter.ts): read through the tool exec frame (server tool-use/substrate/capability.ts:22)
- `BoundInvokeArgs.wireArgs.builderId` (packages/server/src/infra/plugin-host/process-runtime.ts): read as argsSource.builderId (server infra/plugin-host/worker-runtime.ts:301)
- `ResolvedCardFace.*` (packages/contracts/src/card-face/index.ts): a structural twin of the card face the persona and character views carry (contracts character/index.ts:746, persona/schemas.ts:16)
- `cacheDepthCovering.toolExchange` (packages/inference/src/backends/wire/cache-control.ts): read at inference wire/cache-control.ts:132,191,249 through a structural parameter type that restates the history row's member
- `applyNamesBehavior.speakerless` (packages/server/src/domain/chat/assembly/names.ts): written by the spliced injection rows (server chat/assembly/injections.ts:315) through the history row union

### constraint-twin: 40 rows

- `relayStatusSchemas.state` (packages/contracts/src/identity/index.ts): the member of the `satisfies { [S]: z.ZodObject<{ state: z.ZodLiteral<S> }> }` bound (contracts identity/index.ts:268); each variant's own state literal is the one read, the bound is a check only tsc reads
- `ipCertificateStatusSchemas.state` (packages/contracts/src/identity/index.ts): the member of the satisfies bound at contracts identity/index.ts:331; a check only tsc reads
- `AppearanceManifestRowShape.channel` (packages/kit/src/appearance-manifest/index.ts): read at packages/kit/src/appearance-manifest/index.ts:343 as APPEARANCE_CARRIER_MANIFEST\[key].channel, whose declared type is the client's AppearanceCarrierRow (packages/client/src/lib/appearance-carrier-manifest.ts:68); the row shape is the loose bound that narrower row type satisfies, and the graph does not carry the read back to the bound
- `FormatCarrierToken.*` (packages/contracts/src/preset/index.ts): rows of FORMAT_STRING_CARRIER_TOKENS, declared `as const satisfies readonly FormatCarrierToken[]` (contracts preset/index.ts:1251); reads resolve to the literal tuple, not the bound
- `ProseCarrierToken.name` (packages/contracts/src/preset/index.ts): rows of the prose carrier table checked by `satisfies` (contracts preset/index.ts:2759-2760); reads resolve to the literal rows
- `ToolRoundArrayArmByKey.*` (packages/contracts/src/rpg/extraction.ts): the bound of TOOL_ROUND_ARRAY_ARM_DEFS (`as const satisfies`, contracts rpg/extraction.ts:509); the variants are read through the literal at extraction.ts:516-517
- `WorkloadModePolicy.*` (packages/contracts/src/workloads/axes.ts): the bound of WORKLOAD_KIND_MODES; read by name at client features/workloads/lib/workloads-model.ts:33,40,273, workloads-schedule-model.ts:17 and server domain/workloads/substrate/authorize.ts:31,56 through the literal map
- `diagnosticRegistries.name` (packages/client/src/lib/prompt-macros.ts): the key type of a WeakMap (client lib/prompt-macros.ts:405); only tsc reads it
- `DetectionProbe.*` (packages/inference/src/contract/runtime.ts): the bound of PROBES (`as const satisfies readonly DetectionProbe[]`, inference catalog/detect.ts:23-28); the probe loop reads server, path and schema through the literal tuple
- `BridgeOperationFacts.*` (packages/server/src/infra/plugin-host/bridge-rpc.ts): the per-operation facts table is read by operation name through its literal map (server infra/plugin-host/bridge-rpc.ts:158-159)
- `ScopeInstructions.*` (packages/server/src/domain/search/substrate/instructions.ts): the per-target table (server search/substrate/instructions.ts:47) is read by target through its literal map
- `ReadinessPass.*` (packages/client/src/features/discovery/lib/corpus-readiness-passes.ts): READINESS_PASSES rows are read by name through the literal map: runLabel (client discovery/hooks/use-readiness-passes.ts:80, corpus-readiness-rail.tsx:253), confirmTitle (use-readiness-passes.ts:79), runs (corpus-readiness-passes.ts:118,131,142); needs is the rail's gloss
- `FacetView.key` (packages/client/src/features/discovery/components/corpus-visuals-tab.tsx): the facet rows are mapped with key as the React key and the facet selector (client discovery/components/corpus-visuals-tab.tsx:47-48)
- `CapabilityCopy.id` (packages/client/src/features/plugin/lib/plugin-copy.ts): the capability copy rows are looked up by id (client plugin/lib/plugin-copy.ts:62-67)
- `STATE_BADGE.*` (packages/client/src/features/user-admin/components/share-ip-certificate.tsx): the badge map is indexed by state and its label and tone read through the literal (client share-ip-certificate.tsx:27-30)
- `VERDICT_BADGE.tone` (packages/client/src/features/user-admin/components/share-preconditions.tsx): the badge map is indexed by verdict and its tone read through the literal (client share-preconditions.tsx:48-49)
- `CsrfExemptRoute.*` (packages/server/src/entry/auth/csrf-exemptions.ts): the satisfies constraint of CSRF_EXEMPT_ROUTES; the route reads route.method and route.path (server entry/http/auth-routes.ts:1451)
- `connectionBindingSchemas.actorKind` (packages/contracts/src/inference/connection.ts): the member of the satisfies bound at contracts inference/connection.ts:129
- `backgroundRepairs.id` (packages/client/src/lib/connection-roles.ts): a generic constraint member (client lib/connection-roles.ts:409); only tsc reads it
- `ContributorRegistry.id` (packages/client/src/lib/registry.ts): the generic constraint `Def extends { readonly id: string }` (client lib/registry.ts:13), read as def.id at registry.ts:48-51
- `DiagnosticFn.connection` (packages/inference/src/roles/diagnostics.ts): a generic's constraint member (inference roles/diagnostics.ts:11); only tsc reads it
- `CharacterCategorizedListProps.id` (packages/client/src/features/character/components/character-categorized-list.tsx): a generic constraint member; only tsc reads it

### returning-projection: 38 rows

- `*` (packages/server/src/domain/admin/contract/session-statements.ts): the `{ id }[]` row type of a statement's RETURNING clause; the batch reads the returned row count to see the write landed, and a RETURNING needs a column
- `SessionAdminPort.*` (packages/server/src/domain/admin/contract/service.ts): RETURNING row types of the session admin statements
- `*` (packages/server/src/domain/automation/persistence/rules.ts): RETURNING row types of the rule stamp statements
- `*` (packages/server/src/domain/automation/persistence/fires.ts): RETURNING row types of the fire statements
- `*` (packages/server/src/domain/chat/contract/signup.ts): RETURNING row types of the signup statements
- `redeemSignupAtomic.*` (packages/server/src/domain/chat/persistence/invites.ts): RETURNING row types of the signup redeem statements
- `standaloneVariableCasStatement.id` (packages/server/src/domain/chat/persistence/runtime-variables.ts): RETURNING row type of the compare-and-set; the row count is the CAS verdict
- `*` (packages/server/src/domain/chat/persistence/chat-metadata-write.ts): RETURNING row types of the metadata statements
- `*` (packages/server/src/domain/chat/verbs/signup-invite.ts): RETURNING row types of the signup chain
- `setRevokedById.id` (packages/server/src/domain/credentials/persistence/queries.ts): RETURNING row type; the revoke verb reads the row count
- `destinationInsert.documentId` (packages/server/src/domain/databank/persistence/scope.ts): RETURNING row type of the destination insert
- `insertJoinerPersonaStatement.id` (packages/server/src/domain/persona/persistence/joiner.ts): RETURNING row type
- `createJoinerPersonaStatement.statement.id` (packages/server/src/domain/persona/verbs/joiner-persona-statement.ts): RETURNING row type
- `*` (packages/server/src/domain/settings/persistence/joiner.ts): RETURNING row type
- `*` (packages/server/src/domain/settings/verbs/joiner-settings-statement.ts): RETURNING row type
- `hubScoreStatement.id` (packages/server/src/domain/embeddings/persistence/queries.ts): RETURNING row type
- `*` (packages/server/src/domain/sessions/contract/results.ts): RETURNING row type
- `*` (packages/server/src/domain/sessions/contract/service.ts): RETURNING row types
- `*` (packages/server/src/domain/sessions/persistence/users.ts): RETURNING row types
- `revokeAllForExternalId.id` (packages/server/src/domain/sessions/persistence/sessions.ts): RETURNING row type; the revoke reads userId
- `*` (packages/server/src/domain/sessions/verbs/link-external-id.ts): RETURNING row type
- `createLinkSsoIdentity.bound.id` (packages/server/src/domain/admin/verbs/link-sso-identity.ts): RETURNING row type; the link reads the row count
- `createPrepareCanonAdmission.{…}.id` (packages/server/src/domain/stats/persistence/retire-canon.ts): a select's row type; the admission reads whether a row came back

### provider-wire: 22 rows

- `EmbeddingInvocationContext.wire` (packages/contracts/src/embeddings/accounting.ts): owner review b3 "scanner: written into a sink"
- `AgentToolResult.content.type` (packages/inference/src/contract/agent-sdk-backend.ts): the tool result content goes back to the agent SDK, which reads each part's type
- `GlobalVarWrite.*` (packages/kit/src/macro/types.ts): owner review b3 "scanner: written into a sink"
- `OpenRouterRouting.*` (packages/inference/src/contract/wire.ts): OpenRouter's provider routing object (order, allow_fallbacks) sent in the request body at inference openai-compat/chat.ts:439; the provider reads it
- `AnthropicCacheDirective.ttl` (packages/inference/src/contract/wire.ts): owner review b3 "scanner: written into a sink"
- `ImplicitPromptCacheFields.breakpoint.*` (packages/inference/src/backends/http/response-cache.ts): the breakpoint object goes into the request body at inference openai-compat/chat.ts:564; the provider reads it
- `ContentPart.*` (packages/inference/src/backends/openai-compat/image-embed.ts): OpenAI content parts sent in the embed request (inference openai-compat/image-embed.ts:98,101); the provider reads them, and ollama-native.ts:55 re-reads image_url by key
- `WireMessage.*` (packages/inference/src/backends/openai-compat/image-embed.ts): owner review b3 "scanner: written into a sink"
- `ContentPart.*` (packages/inference/src/backends/openai-compat/rerank.ts): content parts sent in the rerank request (inference openai-compat/rerank.ts:158); the provider reads them
- `ScoreParam.content` (packages/inference/src/backends/openai-compat/rerank.ts): sent whole to the rerank provider (inference backends/openai-compat/rerank.ts:53)

### exclusive-branch: 15 rows

- `portableImportOutcomeSchema.*` (packages/contracts/src/portability/index.ts): `z.never().exactOptional()` closes the refused variant against the ok variant (contracts portability/index.ts:278-279); the writers named are the other variant's
- `ArmRender.text` (packages/server/src/domain/automation/substrate/macro-render.ts): `text?: undefined` closes the error variant (server automation/substrate/macro-render.ts:57); the ok variant's text is the read one
- `MessageWindowResolution.end` (packages/server/src/domain/chat/contract/views.ts): `end: null` on the deleted variant; the resolved variant's end is the read one
- `DrainDeferredTurnsScope.all` (packages/server/src/domain/chat/contract/results.ts): `{ all: true }` picks the drain-everything variant against `{ hostUserId }`; the drain tells them apart with an `in` check
- `StringRead.overAllowance` (packages/server/src/infra/plugin-host/marshal.ts): the variant marker of a three-way union the reader tells apart with `in` (server infra/plugin-host/marshal.ts:230-243)
- `FreshnessSource.busDriven` (packages/client/src/data/create-entity-mutation.ts): `busDriven: true` against `invalidates?: never` (client data/create-entity-mutation.ts:111-113) picks the variant for tsc; the factory branches on invalidates
- `FullMeasure.full` (packages/client/src/components/content-pane.tsx): the `{ full }` object variant of ContentPaneMeasure, told apart from the string variants by type (client components/content-pane.tsx:22-30)
- `ParsedSupportArgs.checkPath` (packages/plugin-toolchain/src/cli.ts): `checkPath: undefined` closes the write variant against the check variant; plugin-toolchain/src/cli.ts:169 reads the other variant's member
- `authConfigShareSchema.url` (packages/contracts/src/identity/index.ts): `url: z.null()` on the not-up variant (contracts identity/index.ts:369); the up variant's url is the read one
- `IdentityRefused.refused` (packages/server/src/infra/auth/contract.ts): the variant marker the identity callers tell apart with `in`
- `ButtonBox.minHeight` (packages/ui/src/primitives/button/button.tsx): `minHeight?: undefined` closes the variant against the stacked/wrap variants (fix 9309085e87); an exclusion marker carries no value to read
- `CardReservation.artDecoration` (packages/ui/src/primitives/card/card.tsx): `artDecoration?: undefined` closes the cap variant against the art variant; an exclusion marker

### client-reads-twin: 15 rows

- `refusedScriptSchema.*` (packages/contracts/src/preset/portability.ts): the client import dialog reads refusedScripts (client features/preset/components/preset-import-dialog.tsx:174) and the server maps name and reason by destructure (server domain/preset/verbs/import-file.ts:184,210)
- `ChatSummaryData.viewerRole` (packages/server/src/domain/chat/contract/views.ts): the client reads chat.viewerRole (client chat/lib/home-hearth.ts:22, chat-list-row\.tsx:105,118) through the summary's wire type
- `PluginUpdateCheck.*` (packages/server/src/domain/plugin/contract/results.ts): the client reads the check through the router output type (client plugin/components/plugin-row-leaves.tsx:55,131,171)
- `BundleImportFileOutcome.*` (packages/server/src/domain/import/contract/bundle.ts): kind and path reach the client report through the portable import outcome (client workloads/lib/st-export-model.ts:26)
- `importSourceSchema.path` (packages/contracts/src/import/preview\.ts): the import preview summary groups refusals by source.path (client features/workloads/components/import-preview-summary.tsx:38), through the workload result view's parsed payload
- `PersonaPlacement.inject` (packages/server/src/primitives/serde/persona/index.ts): the placement lands in persona metadata.inject, which the client persona editor reads (client persona/lib/persona-editor-model.ts:2)
- `StreamDataFrame.event` (packages/contracts/src/stream/index.ts): the socket hands each frame's event to its channel's reducer (client data/bus/use-orb-socket.ts:43); the notifications variant's event is read by the inbox reducer through the channel union the graph does not split
- `StreamControlFrame.*` (packages/contracts/src/stream/index.ts): the room registry reads control frames by type and ref (client data/bus/room-registry-contract.ts:16-73, chat-event-seq-guard.ts:19-48 adopt the cursor); read through the control-frame union the graph does not split

### destructured-read: 13 rows

- `SessionMessage.storeName` (packages/client/src/lib/session-channel.ts): read by destructure at client lib/session-channel.ts:94
- `defaultModeRow.assistant` (packages/server/src/domain/chat/assembly/names.ts): read as speakers.assistant at server chat/assembly/names.ts:149
- `FailureFeedback.failureShownInline` (packages/client/src/data/create-entity-mutation.ts): read by destructure at client data/create-entity-mutation.ts:262 and checked at :265,275 to hold the toast while the inline line shows
- `WeaveDewDrop.*` (packages/ui/src/art/web-weave/web-weave-geometry.ts): owner review b3 "scanner: destructured read"
- `ServicesResult.*` (packages/server/src/entry/compose/services.ts): owner review b3 "scanner: destructured read"
- `PersonaPlacement.descriptionPosition` (packages/server/src/primitives/serde/persona/index.ts): owner review b3 "scanner: destructured read"
- `PersonaPlacement.swapMacros` (packages/server/src/primitives/serde/persona/index.ts): owner review b3 "scanner: destructured read"

### form-path: 13 rows

- `endpointFeaturesSchema.*` (packages/contracts/src/inference/features.ts): the connection editor writes endpoint features by form field path (client credentials/lib/connection-fact-model.ts:76,347); the owner's fields review filed keepAlive and numBatch under the same class
- `capabilityOverrideSchema.features` (packages/contracts/src/inference/capability/override.ts): written through the connection patch (server domain/connection/substrate/connection-patch.ts:69) from the editor's form paths; read at inference resolve/behave-as.ts:18,37
- `templatedMarkerSection.forbidRoomOverride` (packages/contracts/src/preset/index.ts): written by form path `sections[${index}].forbidRoomOverride` (client preset/components/prompt-assembly/section-drill-in.tsx:388); read at server chat/assembly/assemble.ts:449
- `generateImageActionArgsFields.*` (packages/contracts/src/imagery/index.ts): the rule editor writes the image action's args by form path (client automation/components/rule-image-fields.tsx:58,80); the dry run reads them (server automation/substrate/dry-run.ts:101-102)
- `automationActionSchema.*` (packages/contracts/src/automation/index.ts): the rule editor writes speakerCharacterId, argsTemplate and resultVar by form path (client automation/components/rule-action-fields.tsx:130, rule-tool-fields.tsx:58,68)

### sql-subquery: 11 rows

- `RoomRecency.*` (packages/server/src/domain/character/persistence/queries.ts): columns of a drizzle CTE that the outer select reads in SQL (server domain/character/persistence/queries.ts:218-238)
- `RoomSeats.*` (packages/server/src/domain/character/persistence/queries.ts): columns of a drizzle CTE the outer select reads in SQL
- `RankedRooms.*` (packages/server/src/domain/character/persistence/queries.ts): columns of a drizzle CTE the outer select reads in SQL
- `loadWorldInfoSources.personaRows.personaId` (packages/server/src/domain/chat/assembly/world-info/pool.ts): a selected column of the persona rows query, keyed by in the pool
- `OwnerRetirement.rooms.id` (packages/server/src/domain/stats/persistence/retire-canon.ts): a selected column the retire statement keys on

### schema-input: 7 rows

- `legacyNativeAxes.*` (packages/contracts/src/regex/schemas.ts): the axes are spread into the preprocess output (contracts regex/schemas.ts:444) that the regex behavior schema then parses and reads
- `AnalysisWireRouteShape.*` (packages/server/src/domain/automation/contract/analysis.ts): the shape object handed to z.strictObject (server automation/contract/analysis.ts:271)

### phantom-key: 6 rows

- `*` (packages/db/src/client/wiring-capabilities.ts): unique-symbol brand keys that make each wiring handle nominal (db client/wiring-capabilities.ts:4-31); a brand carries no value and only tsc reads it

### patch-merge: 6 rows (owned by 4138)

- `refineryStageConfigPatchSchema.*` (packages/contracts/src/refinery/index.ts): the client writes the patch (client refinery-context-tabs.tsx:87,165-166); the server merges the parsed patch whole into the session's stage config (server domain/refinery/verbs/update-session.ts:70), whose members the run reads
- `createPersonaSeedSettings.patch.*` (packages/server/src/domain/settings/verbs/seed-policy.ts): a settings patch merged into the row by the settings write (server settings/verbs/seed-policy.ts:22-23)
- `stampAndSeat.seat.position` (packages/server/src/domain/world-info/verbs/entries/upsert-entries.ts): spread into the entry row (server world-info/verbs/entries/upsert-entries.ts:99,111)

### registry-factory: 6 rows

- `RewriteToggle.*` (packages/contracts/src/preset/index.ts): rows built through everyRow\<RewriteToggle,"id">() (contracts preset/index.ts:919); the rewrite dialog maps REWRITE_TOGGLES (client chat/components/rewrite-dialog.tsx:130) and resolveSteerFragments reads slot (contracts prose/index.ts:148); the factory's generic return hides both the writes and the reads
- `GreetingTransform.*` (packages/contracts/src/preset/index.ts): rows built through everyRow\<GreetingTransform,"id">() (contracts preset/index.ts:984) and read by resolveSteerFragments (server character/substrate/greeting-studio.ts:68, contracts prose/index.ts:148)
- `ExtractionPlanePrompt.fragment` (packages/contracts/src/rpg/extraction-prompt.ts): called as row\.fragment(ctx) at contracts rpg/extraction-prompt.ts:216,254 on rows the graph does not type as the interface

### in-narrowed-unknown: 5 rows

- `RegexScriptBoundError.code` (packages/kit/src/regex/index.ts): read at packages/server/src/primitives/regex/index.ts:75 through `"code" in err ? err.code` on an unknown error, which maps it to the not-applied cause; the graph does not tie an `in`-narrowed read of an unknown back to the thrown class
- `ContextFitUnbound.unbound` (packages/contracts/src/chat/assemble.ts): read as a key by `"unbound" in room` (server domain/chat/verbs/read.ts:1711) and `"unbound" in previewFit.data` (client message-list-surface.tsx:389)
- `NoSuchStagedFileError.code` (packages/server/src/infra/storage/profile-fs.ts): the errno-style code an `isMissingEntryError` check reads off an unknown error by key
- `StepResult.done` (packages/server/src/domain/chat/engine/auto-mode.ts): the auto-mode loop tells the variants apart by `done`; read through the union's narrowing
- `subscriptionErrorFrameSchema.__subscriptionError` (packages/contracts/src/rpc/index.ts): read through `"__subscriptionError" in frame && frame.__subscriptionError === true` at contracts rpc/index.ts:24

### string-key: 5 rows

- `CacheMarkerPlacement.patches.cacheControl` (packages/inference/src/contract/wire.ts): read as `?.["cacheControl"]` at inference openai-compat/body.ts:315
- `placeExplicitCacheMarkers.patches.cacheControl` (packages/inference/src/backends/wire/cache-control.ts): read as `?.["cacheControl"]` at inference openai-compat/body.ts:315
- `WorkloadContribution.resume` (packages/server/src/domain/workloads/contract/contribution.ts): boot reclaim reads it off the contribution looked up by kind (server workloads/engine/boot-reclaim.ts:112-113)
- `RegexPassBudgetSpentError.code` (packages/server/src/primitives/regex/index.ts): mapped by code to the pass_budget outcome (server primitives/regex/index.ts:67)
- `BrokerParentMessage.label` (packages/server/src/infra/plugin-host/contract/process-protocol.ts): the broker protocol parses it by key (server infra/plugin-host/process-protocol.ts:320) into the runtime's binding label (process-runtime.ts:390)

### real-reader: 4 rows

- `WireSchemaCheck.violations` (packages/contracts/src/inference/wire-limits.ts): owner review b3 "scanner: real reader the scan misses"
- `StImportResult.sectionCount` (packages/contracts/src/preset/index.ts): owner review b3 "scanner: real reader the scan misses"
- `RpgExtractionDrop.*` (packages/contracts/src/rpg/extraction.ts): owner review b3 "scanner: real reader the scan misses"

### library-key: 4 rows

- `MarkdownNode.value` (packages/ui/src/markdown/reference-budget.ts): owner review b3 "scanner: mapped, library or type-level key"
- `ReactivatePluginsReport.*` (packages/server/src/entry/boot/reactivate-plugins.ts): owner review b3 "scanner: mapped, library or type-level key"

### local-push: 3 rows

- `objectNodesOf.path` (packages/contracts/src/refinery/schema-forge.ts): the out array's elements are read back by the caller after the push (contracts refinery/schema-forge.ts:451); the graph's pushed-pair tie misses an out-parameter array
- `propagateRequired.nodes.path` (packages/contracts/src/refinery/schema-forge.ts): the same local array the out parameter fills (contracts refinery/schema-forge.ts:451)
- `ARMS_START.i` (packages/server/src/domain/automation/engine/dispatch.ts): the reduce seed's cursor (server automation/engine/dispatch.ts:276), read as acc.i by the reducer

### file-key: 3 rows

- `PortableEnvelope.schemaVersion` (packages/contracts/src/portability/index.ts): the serde door reads the file's schemaVersion key when it decodes (server primitives/serde/lib/index.ts:145), from parsed JSON the type does not reach
- `PresetFile.*` (packages/contracts/src/preset/index.ts): the preset file our export writes (server domain/preset/verbs/export.ts:31) is decoded by our own import (domain/preset/verbs/import-file.ts:119) from parsed JSON

### zod-discriminant: 3 rows

- `rpgStatResolutionSchema.kind` (packages/contracts/src/rpg/profile.ts): the discriminatedUnion parse reads kind when the stored game profile decodes (server domain/rpg/persistence/games.ts:38); a zod dependency read the graph files as sent
- `characterMemberSpecSchema.kind` (packages/contracts/src/chat/roster.ts): the member-spec union's discriminant, read by the zod parse at the roster-preset router (server transport/trpc/routers/roster-preset.ts:23,30)
- `refineryRewriteFieldSchema.cleared` (packages/contracts/src/refinery/index.ts): the client writes it (client manual-rewrite-dialog.tsx:79); the field union parse reads it and the stored rewrite keeps it (server domain/refinery/persistence/queries.ts:313)

### string-key-generic: 3 rows

- `revealPropsOf.*` (packages/ui/src/markdown/dialogue-paragraph.tsx): read by string key at ui markdown/dialogue-paragraph.tsx:26,41 through an isValidElement generic that restates the shape; the style member is written by the child's own JSX

### build-script-reader: 2 rows

- `AppearanceChannelRow.preference` (packages/kit/src/appearance-manifest/index.ts): read by packages/client/appearance-channel.build.ts:127,137,173,179, the build script that generates the appearance CSS; the graph does not walk package build scripts outside src
- `BoundChannel.preference` (packages/client/src/lib/appearance-carrier-manifest.ts): read by the appearance CSS build script (packages/client/appearance-channel.build.ts:127-179) through the kit channel rows

### css-var: 2 rows

- `Stack.imageStyle.*` (packages/ui/src/layout/stack.tsx): custom properties read by the stylesheets: --art-image at ui styles/primitives.css:162, --stack-reserve at client styles/globals.css:95

### generic-constraint-read: 2 rows

- `ContextRegionDef.id` (packages/client/src/lib/registry-contracts.ts): read as def.id by createContributorRegistry through its `Def extends { readonly id: string }` constraint (client lib/registry.ts:45-51), which refuses duplicate ids
- `Carrier.className` (packages/client/src/features/chat/lib/chat-track.tsx): read as a type constraint (client chat/lib/chat-track.tsx:11; scout ac30fc)

### overload-signature: 2 rows

- `RequestRefusedError.limit` (packages/client/src/lib/request-refused.ts): members of the constructor's overload and implementation parameters (client lib/request-refused.ts:83-84); the implementation reads init.limit at :85,89

### tv-slot: 2 rows

- `onRoot.root` (packages/ui/src/primitives/spinner/variants.ts): the map builds tv variant values keyed by slot (ui primitives/spinner/variants.ts:23-24); tv reads the slot key

### runtime-port: 2 rows

- `PluginCardDataHit.*` (packages/contracts/src/character/index.ts): owner review b3 "scanner: composition root or runtime port"

### json-record-key: 2 rows

- `ChatMetadata.databankVisibility` (packages/contracts/src/chat/metadata.ts): read from the stored metadata blob by the databank scope (server databank/persistence/scope.ts:14,194), D85
- `BundleImportWorkloadResult.memoryScope` (packages/contracts/src/workloads/result.ts): the client reads the stored result's memoryScope by key (client features/workloads/lib/portability-model.ts:125) and chat-import-dialog.tsx:139

### model-bound: 2 rows

- `ReactToolValue.reacted` (packages/contracts/src/chat/reactions.ts): the react tool's result value is serialized into the tool result the model reads (server entry/compose/chat-tools.ts:16)
- `applyInventoryRemoval.quantity` (packages/server/src/domain/rpg/tools/apply.ts): the update_inventory tool argument the model writes, parsed by the tool's schema

### compound-assign: 1 rows

- `PinnedBox.scrollTop` (packages/ui/src/lib/use-pinned-bar-cap.ts): `box.scrollTop += covered` at ui lib/use-pinned-bar-cap.ts:73 reads the member before it writes it; the graph counts a compound assignment as a write only

### literal-ack: 1 rows

- `adminRouter.restart.confirm` (packages/server/src/transport/trpc/routers/admin.ts): owner review b3 "scanner: literal acknowledgement output"

### restated-client-type: 1 rows

- `ChatInjection.seatedAt` (packages/contracts/src/chat/assemble.ts): read at client lib/injections-label.ts:32 through a structural parameter type that restates the member (injections-label.ts:30)

### cast-widening: 1 rows

- `wireStartWorkloadEnvelope.params` (packages/contracts/src/workloads/params.ts): asStartWorkloadInput (contracts workloads/params.ts:189) casts the envelope and the domain door re-parses params per kind; the cast hides the read

Owner ruling: a log call that spreads a scope object built only for that line counts as reading each of its fields (groupsLogFields, TornEntryRef, probeRefusal, skipCause, reapReleasedAssets), so the graph credits those reads rather than listing them. OwnerCssHook is read through the destructured-map spread into OWNER_CSS_SURFACE (owner-css-surface.ts).

## Why

A false row costs every later judge pass the same reader search, and the dead-member bucket stays untrustworthy while it holds them.

## Done when

Each class is credited by the graph with a planted-tree test per class in tests/tooling/unwired/, or the class is recorded as a deliberate entry with its ruling; a whole-tree graph run reports none of the listed keys.

## Evidence

Filled at landing: what ran and where its output is.
