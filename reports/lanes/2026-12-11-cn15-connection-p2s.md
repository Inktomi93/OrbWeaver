# cn15: connection P2s (5315, 5316)

Outcome: both P2s fixed red-first through the composed root; the hostname judgement has one helper and a lint rule.

## Survey

### 5315 (local endpoint)

- `codegraph_explore` "isLocalEndpoint diagnostics.ts recordProbeOutcome localEndpoint"; `codegraph_callers unbracket` (8, all in `egress.ts`); `codegraph_impact isLocalEndpoint` (3: `createProbe`, `createDiagnostics`); `codegraph_impact RecordProbeOutcomeParams` (12 symbols, contracts plus both domain contracts); `codegraph_callers isLoopbackHost` (two definitions: kit, three callers; `bind.ts`, four callers).
- ast-grep over `packages tests tooling` (8928 `.ts`, 2491 `.tsx` tracked files), both languages:
  - `parseIp($X.hostname)`: ts 0, tsx 0 after the change.
  - `isPrivateOrLoopback($$$)`: ts 3 (all socket peer addresses: `infra/auth/transport.ts:56`, `infra/network/ingress.ts:52,138`), tsx 0.
  - `$X.hostname.replace($$$)`: ts 1 (`scrape-youtube.ts:44`, a `www.` strip on a name, not an address judgement); `$X.hostname.slice($$$)`: ts 2 (`quick-tunnel.ts:34-35`, a tunnel label); tsx 0 each.
  - `unbracket($X)`: 0 after the change.
- `rg localEndpoint` census: 8 test call sites across 6 files plus the two production sites; all moved to the new op type.

### 5316 (space patch fields)

- `codegraph_explore` "SPACE_PATCH_FIELDS EMBED_SPACE_FIELDS ConnectionFields createUpdate embed-space.ts"; `codegraph_impact SPACE_PATCH_FIELDS` (8: `createUpdate`, `proposedRow`, `proposedTargets` and their files); `codegraph_callers vectorResolutionOf` (`vectorSpaceOf`, `proposedTargets`); `codegraph_explore` "syncEmbedTargets syncTargetGenerations".
- ast-grep `SPACE_PATCH_FIELDS`: ts 6, tsx 0. `rg EMBED_SPACE_FIELDS`: contracts, `embed-space.ts`, client `connection-editor.tsx:343`.

## What changed

### 5315

- `packages/kit/src/ip/index.ts`: `unbracketHost`, `ipLiteralAddress` (moved from allowed-hosts) and `isLoopbackAddress` are the one home. `packages/kit/src/allowed-hosts/index.ts` `isLoopbackHost` now composes them; its behaviour is the moved code, unchanged.
- `packages/server/src/infra/network/egress.ts`: the private `unbracket` and `isIpLiteralHost`'s inline strip use `unbracketHost`. New `localEndpointFor` behind `ScopedEgress.localEndpoint`: kit loopback host (localhost, `*.localhost`, 127/8, `::1`), else a literal inside the egress's own `privateRanges` (built-ins plus `TRUSTED_PRIVATE_RANGES`), else every address `lookupAllFor` answers (the same resolver and the same "a missing name is no verdict" rule as write-time admission).
- `packages/contracts/src/credentials/index.ts`: `RecordProbeOutcomeParams.localEndpoint` is now `() => Promise<boolean>`. `record-probe-outcome.ts` asks it only after `answeredUp` is false on an `unreachable` verdict, so a key check resolves a name only when the answer can change a strike. No new DNS path: the egress resolver the dial and admission already use.
- `verbs/diagnostics.ts`: `isLocalEndpoint` deleted; the probe hands `ctx.localEndpoint(baseUrl)` (wired at `entry/compose/services.ts`).
- Hand copies moved: `substrate/admission.ts:63` (regex replace), `infra/network/tls-terminator.ts:76` (regex replace), `domain/share/certificate/certificate-refusal.ts:35` (`slice(1, -1)` on a URL it bracketed itself). Each is identical on every input a WHATWG URL hostname can hold: the helper and the old spellings differ only on a host that holds a line terminator, which URL parsing removes.
- `foundation/env/bind.ts`: kept deliberately, header comment rewritten with the reason. The old header's reason ("foundation below infra") no longer holds. The real one is that a bind spelling picks the socket family a same-host hop dials: folding `::ffff:127.0.0.1` or a long-form `::1` through the URL-host predicate sends `loopbackOrigin`'s hop to the wrong family. Proven by case analysis of `loopbackOrigin`/`loopbackCompanion`, not by a test.
- New rule `orb/unbracketed-host-judgement` (`tooling/src/eslint/unbracketed-host.ts`, on `packages/**/*.{ts,tsx}`): refuses `parseIp`, `parseCidr`, `isInRanges`, `isPrivateOrLoopback` or `isPublicUnicast` on an argument that traces to a `.hostname` read through string methods, conditionals, `??`/`||`, casts or a `const`. A call to any other function ends the trace.

### 5316

- The report's mechanism was wrong. Resolve does not refuse an unfunded background task; it only warns (`resolve-task.ts:400`). So a paused encoder still read a space, the paused model edit synced, and no rebuild was queued. Turning background work back on then compared equal and did nothing. Measured with a temporary before/after print, since removed.
- `substrate/embed-space.ts`:
  - `vectorResolutionOf` folds `!canFund(resolved, task)` to `null`. Its own doc already said an unfundable task "folds to null", and the code did not do it.
  - `SPACE_PATCH_FIELDS` is derived from `RESOLUTION_EFFECT`, a total `satisfies Record<Exclude<keyof ConnectionFields, identity fields>, "resolves" | "inert">`. `allowBackground` and `credentialId` resolve; `label`, `modelCheck` and `promptCache` are inert. `modelCheck` and `promptCache` were checked: `@orb/inference` resolve never reads `modelCheck`, and `promptCache` is not in `connectionFingerprintOver`.
- `verbs/connections.ts`: the `createUpdate` comment no longer calls a switch inert.

## Red proofs

| Clause | Test | Red against |
| - | - | - |
| 5315: `[::1]` never revokes | `tests/server/domain/connection/verbs/offline-own-server-key.int.test.ts` | HEAD: `expected { status: 'revoked' … } to match { status: 'unreachable' }` |
| 5315: `gpu-box.lan` never revokes | same file | HEAD: same failure |
| 5315: `127.0.0.1` control | same file | passes on HEAD, as a control should; the public-name loop in the same file proves the strike path is live (revokes, `revokedReason=unreachable`) |
| 5315: the judgement itself | `tests/server/infra/network/local-endpoint.test.ts` | `pnpm test:mutation packages/server/src/infra/network/egress.ts:570-585`: 12 killed, 0 survived |
| 5315: no hostname judged before unbracketing | `tests/tooling/eslint-unbracketed-host.test.ts` | hand plant `&& false` on the rule's `Identifier` arm: "refuses a read bound to a const first" red; restored. HEAD copies of `diagnostics.ts` and `admission.ts` linted in the worktree: both refused (`diagnostics.ts:41`, `admission.ts:63`), probe files deleted |
| 5316: the sequence queues the rebuild | `tests/server/domain/connection/verbs/background-resume-rebuild.int.test.ts` | HEAD: `expected [] to deeply equal ['databank-reindex','index']`; also red with the fold but `allowBackground: "inert"` (plant restored) |
| 5316: an unclassified field fails `tsc` | none (a type cannot be planted from a test) | planted `cn15Planted?: boolean` in `ConnectionFields`: `pnpm typecheck packages/server/tsconfig.json` fails `embed-space.ts(38,12) TS2741`; plant removed |
| 5315 leg 2: an admitted `gpu-box.local` that stops resolving (ENOTFOUND, EAI_AGAIN) never revokes | `offline-own-server-key.int.test.ts`, two new cases | the leg 1 source: both `expected { status: 'revoked' … } to match { status: 'unreachable' }` |
| 5315 leg 2: each admission arm | `tests/server/infra/network/local-endpoint.test.ts`, six cases on an unresolved name | allowlist arm planted out: 2 unit cases plus both composed mDNS cases red. Env-belt arm planted out: the belt case red. Restored. The CIDR-only, wrong-port and belt wrong-port cases pin the not-local reading and that the resolver was asked |

## Commands

- `pnpm test` on the new A1 and A2 files against HEAD source: exit 1, failures above.
- `pnpm test tests/server/domain/connection tests/server/domain/credentials tests/server/domain/embeddings tests/server/infra/network tests/server/domain/chat/verbs/member-revoked-key-cause.int.test.ts tests/server/foundation/env tests/server/domain/share tests/server/entry/compose/share-acme.int.test.ts tests/server/entry/boot/disclaimer.test.ts`: 681 passed, 4 failed. All 4 failures were timeouts in `foundation/env/env-file-load.int.test.ts` with box load near 70. A quiet rerun with `--maxWorkers=1` passed 16/16. That run's exit 1 came from the working-tree guard catching my own `tsc` plant, which landed mid-run; the plant is gone.
- `pnpm test:tools tests/tooling/eslint-rule-scope.test.ts tests/tooling/law-rule-citations.test.ts tests/tooling/eslint-unbracketed-host.test.ts tests/tooling/eslint-config-file-lists.test.ts`: 161 passed.
- `pnpm typecheck packages/kit/tsconfig.json packages/contracts/tsconfig.json packages/server/tsconfig.json tooling/tsconfig.json tsconfig.node.json tsconfig.tests-dom.json`: exit 0; server, node and tooling rerun after the last edits: exit 0.
- `pnpm lint:eslint:changed`: 29 files, exit 0. The first run caught `orb/derived-port-member` on `Outcome.localEndpoint`, now derived from the contract.
- `pnpm exec biome check <changed> --diagnostic-level=error`: exit 0 after `--write`.
- `pnpm depcruise`: no violations (11460 modules).
- Leg 2: `pnpm test tests/server/infra/network tests/server/domain/connection tests/server/domain/credentials`: 366 passed, 1 skipped. `pnpm typecheck packages/contracts/tsconfig.json packages/server/tsconfig.json tsconfig.node.json`: exit 0. `pnpm lint:eslint` and Biome on the 6 changed files: exit 0.

## Security assumptions

- `localEndpoint` is not an authorization or admission control. It only spares the owner's own key from the unreachable auto-revoke. Every input is the caller's own row, gated by `fetchOwnedConnection`, so there is no cross-tenant effect.
- The lookup goes through the egress's injected resolver, the same one write-time admission uses. It opens no socket. It runs only on an `unreachable` verdict with no HTTP status, after the throttle window is claimed.
- Correction (leg 2): leg 1 said a DNS failure makes the check error with no strike. That was wrong for the common failures. `ENOTFOUND`, `EAI_AGAIN` and `EAI_FAIL` fold to no addresses, so leg 1 read the name as not local and it struck. An admitted mDNS `.local` box that was off lost its key on the third check (security review P2-1). Only a resolver fault outside those three codes rejects the check. Then no strike lands, and the 60 s window stays claimed.
- Leg 2 ruling, in `localEndpointFor`'s header: a name admitted by name reads local before any lookup. "Admitted by name" means the private-endpoint allowlist (`admittedByAllowlistFor`, port-scoped entries respected) or the env belt (`envBeltAdmits`). The operator writes both, never a member. A name admitted only through a CIDR entry that does not resolve still reads not local and strikes, so a dead public vendor name still strikes out. The env belt also carries the OIDC issuer and JWKS hosts. Reading those as local only spares a caller's own key.
- Unchanged by this lane: `NEVER_ADMISSIBLE_RANGES`, the allowlist and the connect gates. The egress `unbracket` swap is behaviour-identical on URL hosts.

## Deferred

- CTs `connections-revoked-key.ct.tsx` and `platform-credential-fact-action-groups.suite.ct.tsx` changed only a node-side argument (`localEndpoint`). They are typechecked (`tsconfig.tests-dom.json`) but not run.
- Whole-tree typecheck, ESLint parts and the full suite are the orchestrator's.

## Draft board items

1. Title: Turning background work back on for a bound embedder shows the rebuild preview.
   - What: `connection-editor.tsx:343` asks `previewEmbedSpaceChange` only when an `EMBED_SPACE_FIELDS` field changes. Switching `allowBackground` back on now moves the owner's space and queues a rebuild (5316), but the pane shows no confirm.
   - Why: the user starts a full re-index with no cost preview.
   - Done: the pane previews and confirms that flip; a CT shows the preview.
2. Title: `orb/unbracketed-host-judgement` follows a host into a helper's parameter.
   - What: the rule traces `const` bindings, not function parameters. `f(url.hostname)` where `f` calls `parseIp(param)` passes it.
   - Why: that shape reopens the defect class. The direct forms hold no site today. The rule traces within a file, and only 4 package files hold both a judge call and a `.hostname` read: `egress.ts`, `kit/src/ip/index.ts`, `admission.ts` and `certificate-refusal.ts` (found by `rg -l`). All four were in the clean `lint:eslint:changed` run. The parameter shape was not censused.
   - Done: the rule or a type closes it, with a planted case.

## Lessons

- A brief's mechanism (here "the space reads null") can be wrong while its symptom holds. A temporary before/after print of the two snapshots settled it in one run.

# Leg 3 (5332, 5333)

Fast-forwarded to main 5beccd10a3 first.

## Survey

- 5332: `codegraph_impact SPACE_PATCH_FIELDS` (8 symbols: `proposedRow`, `proposedTargets`, `createUpdate`, `createConnections`). `codegraph_callers EMBED_SPACE_FIELDS` (`connection-editor.tsx` `patch`, `embed-space.ts`). `codegraph_explore` on `useReindexConfirm guard previewTargetMove previewEmbedSpaceChange`, then on `pendingTargetMove previewConnection resolveEmbeddingConnection`, then on `createResolveEmbeddingConnection`. ast-grep `EMBED_SPACE_FIELDS`: ts 4 hits in 2 files, tsx 2 hits in 1 file. `SPACE_PATCH_FIELDS`: ts 6 hits in 3 files, tsx 0. Corpus: 8936 ts and 2403 tsx tracked files.
- 5333: ast-grep over `packages/` for each judge. `parseIp` ts 19 hits in 7 files; `isInRanges` 19 in 6; `isPrivateOrLoopback` 3 in 2; `isPublicUnicast` 1 in 1; `parseCidr` 2 in 2; tsx 0 for every judge.

## 5332: what changed and why

- The brief's mechanism was incomplete, so the editor gate alone was not enough. The editor's switch now asks the preview. But the preview still answered `reindex: false`: its width probe runs on the STORED row, and the executor re-reads that row before it spends (`packages/inference/src/roles/executor.ts:167-170`). It refuses `background-refused`, which `prove` folds to `unresolved`, which counts no scope for the bound row. A temporary composed-root probe showed the refusal; it was deleted.
- Fix, with the paused-key control untouched. `PreviewTargetMoveArgs.widthProbe: "now" | "at-write"` (`packages/contracts/src/embeddings/owner-ops.ts`). The preview picks `at-write` only when the stored row cannot fund the probe and the edited row can (`widthProbeOf` in `preview-embed-space-change.ts`). `prove` skips the probe for `at-write`; the landing sync always passes `now`. The write that switches background back on probes inside the owner's write queue and undoes itself on a refusal.
- One classification home: `CONNECTION_RESOLUTION_EFFECT`, `spacePatchFieldsOf` and `SPACE_PATCH_FIELDS` now live in `packages/contracts/src/inference/connection-draft.ts`, beside the writable-fields schema. The table is total over the door's fields. The server derives its list through `spacePatchFieldsOf<Exclude<keyof ConnectionFields, SpaceIdentityField>>`, so a field that only the verb writes also fails `tsc`. The server's private copy is deleted.
- Editor: it guards on `SPACE_PATCH_FIELDS` instead of `EMBED_SPACE_FIELDS`.
- Race this change opened, now fixed. The model field's catalog check correction committed `{ model, modelCheck }` with the model unchanged. That now goes through the same latest-wins guard, so a switch pressed while the correction's preview was in flight was dropped (seen in a CT run: the switch never checked). A same-model commit now writes `{ modelCheck }` alone, which is inert and skips the guard.

## UX note: what the confirm looks like

- Flipping "Allow background work" on for the bound embedder, after its model changed while it was off, opens the existing rebuild confirm (`useReindexConfirm` and `ConfirmDialog`). No new UI.
- The alertdialog's title is "Rebuild your search index?". The body names the moved fact ("model changed from corpus-embed-v2 to corpus-embed-v2-alternate: another model answers the same input with another vector"), what pauses (search, memory recall), the re-summarize line, and the counts. The confirm button is "Rebuild index".
- The switch stays off while the confirm asks; it turns on only after Rebuild index. Cancel leaves it off.
- A flip that moves nothing (no model change while paused) writes at once with no dialog. Flipping off never confirms, because losing a space never counts.
- Every background flip now waits one preview round trip before it writes. A non-embedder row's preview answers "no move" immediately.
- Not run: a rendered `pnpm snap`. The CT drives the real editor and dialog in Chromium.

## 5333: what changed and why

- No brand. A brand that only `unbracketHost` mints cannot close the class by type. The judges take about 40 inputs that are never URL hosts (socket peers, X-Forwarded-For hops, resolver answers, CIDR entries; ast-grep counts above), and each would need a second mint or a cast. So the rule was extended, which was the brief's fallback.
- `orb/unbracketed-host-judgement` (`tooling/src/eslint/unbracketed-host.ts`) now follows an identifier through:
  - every definition and every write of its variable (`let`, `var` and later assignments; `const` initializers as before);
  - a destructured `hostname`: shorthand, renamed or defaulted, at any depth of a declaration or parameter pattern;
  - a parameter, to each argument that the file's own calls of its function pass at that position. Both a function declaration and a function bound to a `const` are followed.
- Still not followed, and stated in the header: a function called only from another file (an export) or never called by name (an inline callback); a class method; an array element.

## Red proofs (leg 3)

| Clause | Test | Red against |
| - | - | - |
| 5332: the flip previews and confirms when it moves the space | `tests/client/features/credentials/components/connection-editor-background-rebuild.ct.tsx` case 1 | Unfixed editor: no alertdialog. Plant A (`connection-editor.tsx` guard skips `allowBackground`): case 1 red at `toBeVisible`. |
| 5332: a flip that moves nothing shows no confirm | same file, case 2 | Plant B (`reindex-confirm.tsx` confirms a `reindex: false` preview): case 2 red at `toBeChecked`. |
| 5332: the preview names the move | `tests/server/domain/connection/verbs/background-resume-rebuild.int.test.ts` "the preview of background work switched back on…" | Plant `widthProbeOf` returns `now` always (`preview-embed-space-change.ts:78`): red. |
| 5332: an unproven move is still checked by the write | same file, "a width set while background work was off…" | Same plant: red at the preview step. Plant the landing sync's probe to `at-write` (`sync-target-generations.ts:103`): red; the bad width landed. |
| 5332: an unclassified field fails `tsc` | none (a type plant) | Leg-1 proof stands; the table moved but stays `satisfies Record<ResolutionField, SpaceEffect>`, and the server's derivation checks the verb's own fields. |
| 5333: helper parameter, destructured and `let` shapes are refused | `tests/tooling/eslint-unbracketed-host.test.ts`, 7 new refuse cases | The leg-1 rule from HEAD: all 7 red. Per-arm plants: destructure arm off, 3 red; parameter arm off, 2 red; writes limited to the initializer, 1 red ("assigned after"). All restored (`cmp` clean). |
| 5333: the real tree stays at zero | `pnpm lint:eslint` on all 11 files holding a judge call | exit 0. The rule reports only at a judge call, so these files are the whole population. |

## Commands (leg 3)

- `pnpm test:ct` on the new CT: 2 passed after the fix; the red runs and plants are as above.
- `pnpm test:ct` on the editor family (the new CT plus 21 existing: every `connection-editor-*`, `connection-fact-*`, `connection-prompt-cache`, `embed-width-preview`, `model-recent-focus`): 90 passed. That run's exit 1 came only from the working-tree guard, which caught my own 5333 edits landing mid-run.
- `pnpm test tests/server/domain/connection tests/server/domain/embeddings tests/server/domain/credentials tests/server/infra/network tests/contracts/inference tests/contracts/embeddings`: 689 passed, 1 skipped.
- `pnpm test:tools tests/tooling/eslint-unbracketed-host.test.ts tests/tooling/eslint-rule-scope.test.ts tests/tooling/law-rule-citations.test.ts`: 170 passed.
- `pnpm typecheck packages/kit/tsconfig.json packages/contracts/tsconfig.json packages/server/tsconfig.json packages/client/tsconfig.json tooling/tsconfig.json tsconfig.node.json tsconfig.tests-dom.json`: one TS2345 in the rule (a def name can be a string literal). Fixed; tooling and node reran at exit 0.

- `pnpm lint:eslint:changed`: 11 files. One finding (`@typescript-eslint/no-unnecessary-condition`, an optional chain in the rule) was fixed; the rule file relinted at exit 0, and its suite reran 21/21.
- Biome on every changed file: exit 0. `pnpm depcruise`: no violations (11464 modules).

## Security assumptions (leg 3)

- `at-write` spends nothing and admits nothing. It only skips a probe that the executor would refuse anyway. The landing sync always probes (`now`), and the executor still re-reads the stored row before any spend. A paused key is never spent by a preview.
- The confirm can now promise a rebuild whose width later fails. That write is refused and undone in the owner's queue, and the editor shows the width refusal; the "unresolved" preview arm already accepted the same unproven-cost risk.
- The lint rule is a syntactic in-file trace, not a type proof; the gaps are listed above.

## Draft board items (leg 3)

1. Title: The rebuild guard drops a second guarded edit made while the first asks.
   - What: `useReindexConfirm.guard` keeps only the latest request (`reindex-confirm.tsx` `latest`). In the connection editor, two different guarded fields edited within one preview round trip lose the first write silently. The model-check correction case is fixed here; a user editing two identity fields fast is not.
   - Why: a pressed control that silently does nothing.
   - Done: a guarded write is queued or refused visibly, never dropped; a CT edits two guarded fields back to back.

## Lessons (leg 3)

- Read where a probe spends before trusting a preview that reuses it: the executor's re-read of the stored row made every preview of a "switch it back on" edit read as nothing.

# Leg 4 (merge-floor CT, review P3s)

## The failing suite

- `tests/client/features/credentials/components/connections-background-control.ct.tsx`, case "the Utility repair shows the state and opens the editor, whose switch is the one control". Leg 3 makes the switch ask `connection.embedSpaceChangePreview`, which this suite's route plan did not serve. The suite now serves the real procedure through `serveCorpusProcedures`, as the other editor CTs do. No stubbed payload.
- The expectation still holds, unchanged. The target is the corpus's Utility-capable text row, not the bound embedder, so it sits in no vector space. The preview answers "no move", and the switch writes straight through with no confirm. The case's `aria-checked="true"` after the press now also proves that a flip which moves nothing is not held for a confirm.
- I missed this suite in leg 3 because I ran the 22-file editor family rather than the whole directory. The brief's directory-wide run is the right floor for an editor-wide guard change.

## Review P3s (`reports/code-reviewer/2026-12-11-cn15-leg3-review.md`)

- F1 fixed. The rule now reads a destructuring assignment's write (`({ hostname: host } = url)`): a write reference whose identifier is a `hostname` pattern property carries the host. A destructuring write's `writeExpr` is the whole source object, so the old trace stopped at `url`. New cases: one refuse and one pass (`({ port: host } = url)`).
- F2 fixed. A third case in `connection-editor-background-rebuild.ct.tsx` stages the race deterministically with `holdServed`, and every answer still comes from the server:
  1. The model is left unchecked, so the editor corrects the check when the list answers.
  2. The editor's catalog request is held, and the switch's own preview is held.
  3. The switch is pressed, then the catalog is released.
  4. The test waits for the correction to arrive: either a second preview (the old shape) or an update of the check alone (the fixed shape). Then it releases the switch's preview.
  5. The switch must end checked, with no dialog.
  With the fix reverted (`connection-editor.tsx` back to `patch({ model: next, modelCheck: check })`), the case goes red at `toBeChecked`.

## Red proofs (leg 4)

| Clause | Test | Red against |
| - | - | - |
| The suite answers the switch's preview | `connections-background-control.ct.tsx` | main at 29b3a335d8: `routeTrpc: unhandled procedures: connection.embedSpaceChangePreview` (the coordinator's merge floor, 293 passed and 1 failed) |
| The destructuring assignment is refused | `tests/tooling/eslint-unbracketed-host.test.ts` "a let host destructured after its declaration" | The new arm planted out: that case red, 22 passed. Restored (`cmp` clean). |
| A switch pressed while the list answers is written | `connection-editor-background-rebuild.ct.tsx` case 3 | The race fix reverted: red at `toBeChecked`, 2 passed. Restored (`cmp` clean). |

## Commands (leg 4)

- `CT_PORT=3915 pnpm test:ct tests/client/features/credentials/components/`: 295 passed, exit 0.
- `pnpm test:tools tests/tooling/eslint-unbracketed-host.test.ts`: 23 passed.
- `pnpm typecheck tsconfig.tests-dom.json tooling/tsconfig.json tsconfig.node.json`: exit 0.
- `pnpm lint:eslint` on the 4 changed files: exit 0. On the 11 judge files with the widened rule: exit 0, so the real tree stays at zero.
- Biome on the changed files: exit 0 after `--write`. A Biome strip of `return undefined` broke `noImplicitReturns` once; the intercept is now typed `: undefined`, with no return.

# Leg 5 (5340)

Fast-forwarded to main 413803e90f first.

## Survey

- `codegraph_callers useReindexConfirm`: `ReadConnectionEditorBody` (`connection-editor.tsx`), `ConnectionRow` (`connections-list-section.tsx`), `ConnectionRoleSlot` (`connection-role-slot.tsx`). Read in full: `reindex-confirm.tsx`, and `confirm-dialog.tsx` for the order of confirm and close. Read the three callers' guarded writes.
- `rg` over `tests` for the guard and its users, outside the credentials CT directory: `tests/client/lib/embedder-rebuild.test.ts` only.

## Choice: a queue, not a combined preview

Guarded edits now run one at a time, first in, first out (`useReindexConfirm`). The next edit asks its preview only after the one before it has settled: written and landed, cancelled at its confirm, or refused. Nothing is debounced or dropped.

Why not one combined preview and one confirm:

- The preview takes one `change` of one kind (`update`, `bind`, `everywhere`); merging edits of different kinds has no shape.
- More important, an edit's cost depends on the edit before it. Background switched back on, then the model changed: judged together or concurrently against the stored row, the model change reads "paused, no move" and lands a space move with no confirm. The queue judges the model change after the switch has landed, so the model change gets its own confirm. The plant below proves that ordering is load-bearing.

## What changed

- `packages/client/src/components/reindex-confirm.tsx`: the latest-wins counter is replaced by a queue.
  - `judging` marks an edit that is between its preview and its settling.
  - `held` carries the edit the confirm is asking about. Confirm takes it, writes, and waits for the landing; a close the confirm did not answer is a cancel and moves to the next edit. `ConfirmDialog` calls `onConfirm` before it closes, so each is taken once.
  - `GuardedWrite` may return the write's landing (`PromiseLike<unknown> | undefined`); the queue waits for it to settle and leaves its failure to the caller.
  - The unmount bump became an `alive` flag, which also clears the queue.
- `connection-editor.tsx`: the guarded write returns its settled chain, which never rejects because the editor already handles failures inline.
- `connection-role-slot.tsx` and `connections-list-section.tsx`: their writes are typed `: undefined` and return nothing, so the queue moves on at once. That is unchanged behavior: the role picker is disabled while `asking`, and a list row has one guarded action, so neither can form a queue.

## UX (for the ux review)

- Two guarded edits made in one round trip now both land, in the order they were made, and each that moves the space gets its own confirm. Example: switch on, then pick a new model. The switch lands at once (it moves nothing by itself), then the "Rebuild your search index?" confirm names the model change.
- Cancel on one confirm drops only that edit; the next edit then asks its own preview.
- `asking` is true only while a preview is in flight; it is false while a confirm waits for the user.

## Red proofs (leg 5)

| Clause | Test | Red against |
| - | - | - |
| Two guarded edits in one round trip both land | `connection-editor-background-rebuild.ct.tsx` case 4 (switch held through `holdServed`, a model picked inside the round trip) | HEAD's latest-wins `reindex-confirm.tsx`: red at `toBeChecked`, because the switch's write was lost and the model landed alone. 3 passed. |
| Each edit is judged after the one before it lands | same case | Plant: advance the queue without waiting for the landing (`reindex-confirm.tsx` `land`): red. The model change was judged against the paused row and landed with no confirm. Restored (`cmp` clean). |
| The race case still holds | case 3 | green on the queue (4 passed) |
- The editor's unguarded write now ends `write(false).catch(surfaceDeferredFailure)`. The repo's `no-floating-promises` refuses a bare `void` on a returned promise, and the chain already reports its failure inline.

## Commands (leg 5)

- `CT_PORT=3915 pnpm test:ct tests/client/features/credentials/components/`: 296 passed, exit 0. That is the final code. An earlier run also passed 296 but exited 1, because the working-tree guard caught my one-line lint fix landing during it.
- `pnpm test tests/server/domain/connection tests/server/domain/embeddings tests/client/lib/embedder-rebuild.test.ts`: 329 passed and 3 failed. All 3 were timeouts (10–20 s) in `chat-compaction-ledgers.suite.int.test.ts` and `chat-recall-audits.suite.int.test.ts`, which ran beside the 12-minute CT run. A quiet rerun of both files with `--maxWorkers=1` passed 6/6. The client change touches no server code.
- `pnpm typecheck packages/client/tsconfig.json tsconfig.tests-dom.json`: exit 0.
- `pnpm lint:eslint` on the 5 changed files: exit 0, after the floating-promise fix above. Biome on the changed files: exit 0.

# Leg 6: 5340 reopened (review `reports/code-reviewer/2026-12-11-cn15-leg5-review.md`)

## Survey (leg 6)

- `useReindexConfirm`: `codegraph_callers` returns three callers: `ReadConnectionEditorBody` (`connection-editor.tsx:273`), `ConnectionRow` (`connections-list-section.tsx:279`) and `ConnectionRoleSlot` (`connection-role-slot.tsx:163`). The ast-grep pattern `useReindexConfirm($$$)` scanned 7752 `.ts` and 2404 `.tsx` files under `packages` and `tests`: 0 hits in ts, 3 in tsx, the same three files.
- `$R.asking` (ast-grep, both languages): the only readers of the hook's `asking` are `connection-role-slot.tsx` (it disables the picker) and `connection-editor.tsx` (`aria-busy`). The other hits are the buddy feature's own `asking` fields.
- `ModelField`: `codegraph_impact` shows the editor bodies and `connections-list-section.tsx` as the dependents. Its only commit sites are the list pick, the blur save and the check correction (`connection-editor-essential.tsx`).
- I read `section-content.tsx` in full: every kept rail section is wrapped in `<Activity>`. A hidden section runs its effect cleanups and keeps its refs and state.

## Decisions

- One `finally` owns the release. Every judged or confirmed edit runs through `run()` in `reindex-confirm.tsx`; its `finally` is the only place the queue moves to the next edit. That covers an answered, refused, rejected or BAD_REQUEST preview, a non-tRPC fault (it still rejects to `surfaceDeferredFailure`), a cancel and a confirm. An edit the confirm holds gives the turn back through the cancel or the confirm, never through the `finally`.
- Leaving drops the queue with a notice; it does not keep the edits. React gives a hidden `<Activity>` and an unmount the same effect cleanup, and nothing tells them apart. A kept queue would leak past an unmount or fire writes for a surface the user left. So the cleanup does four things:
  - it bumps a generation, so an answer that arrives later is ignored;
  - it empties the queue and frees the head;
  - it closes the confirm;
  - it raises `notify.warn(reindexDroppedNotice(n))`, where `n` counts the edits that were not written: the one asking or held at the confirm, plus every one waiting.
  A write already sent still lands, and its own failure reporting is unchanged. On show the queue is empty and free, so the next edit asks at once.
- The refusal line and the confirm now render side by side, so a refused edit never hides the next edit's confirm. A new edit clears the line when it is queued. An edit queued before the refusal arrived does not clear it, so the user still reads why the first edit did not save.
- Pending state covers the whole queue. The hook exposes `waiting`: the edit asking its preview plus every edit waiting behind the head. The editor renders `GuardedEditsWaiting` (`connection-editor-refusal.tsx`, `role="status"`) with `reindexWaitingText(n)`, and `aria-busy` now includes `reindex.asking`. A held confirm does not count, because the confirm itself is on screen.
- An extra defect, found while building the cancel case: the model field's blur save sent the picked id a second time when the confirm took focus, because the saved model was still the old one. Under latest-wins that duplicate replaced the first edit. Under the queue it became a second edit: it cleared the refusal line, showed as a waiting edit, and asked its confirm again after the user cancelled. The fix is a `sent` ref in `ModelField` (`connection-editor-essential.tsx`): the blur save skips a draft the field already sent. Typing clears the ref, so a retyped id still saves. A list pick always commits.
- I corrected the stale "latest-wins guard" comment on the editor's model `onCommit`.

## UX (for the ux review)

- While edits wait, a quiet status line under the editor header says "Checking your change before it's saved…", or "Checking N changes before they're saved, one at a time…".
- If the user leaves the settings section or the editor while an edit is still being checked, a warning toast appears: "A change wasn't saved" / "N changes weren't saved", with "You left while it was still being checked. Make it again to save it." When the user comes back, the control shows the stored value.
- A refused pick's line stays visible above the confirm that the next pick opens.

## Red proofs (leg 6)

| Clause | Test (`connection-editor-background-rebuild.ct.tsx`) | Red against |
| - | - | - |
| F1: a refusal never hides a queued confirm | "a model refused while another pick waits…" | HEAD `reindex-confirm.tsx`: red at line 283 (`confirm` `toBeVisible`); the refusal line rendered and the confirm did not |
| F2: hiding while a preview asks does not stall the queue | "in the production shell › leaving the settings section…" (the production `AppShell` through `ShellAmbientStory`; the rail hides the config section's `<Activity>`) | HEAD, with the notice assertion removed for one diagnostic run: red at line 353 (the second flip never reaches a confirm). Plant: delete `head.current = "none"` from the cleanup: red at line 355 |
| F3: leaving says what was dropped | same case | HEAD: red at the `reindexDroppedNotice(1).title` assertion |
| F3: pending covers the whole queue | "a model picked while the switch's preview asks…" (`reindexWaitingText(1)`, then `(2)` once the pick is queued) | HEAD: red at line 250 (no status) |
| A cancel hands the turn to the edit queued behind it | "cancelling one pick's confirm…" | Plant: `onOpenChange` takes the edit without `run()`: red at line 307 (the second confirm never opens). HEAD advanced on cancel, so HEAD passes this clause |
| A cancelled pick never asks again | same case | Plant: drop `draft !== sent.current` in `ModelField`'s blur: red at line 311 (the confirm re-opens) |
| Two guarded edits both land (the 5340 done line) | "a model picked while the switch's preview asks…" (leg 5) and the refusal case (the second pick lands) | leg-5 proof stands |

All planted files were restored byte-identical (`cmp`).

## Commands (leg 6)

- Red run on HEAD production files (`git show HEAD:<path>` into each of three files; the lib additions kept so the test compiles): `CT_PORT=3915 pnpm test:ct tests/client/features/credentials/components/connection-editor-background-rebuild.ct.tsx`: 3 failed (cases 4, refusal and shell, at the lines above), 4 passed.
- The same file on the final code: 7 passed.
- Plant runs, as in the table.
- `pnpm typecheck packages/client/tsconfig.json tsconfig.tests-dom.json`: exit 0.
- `pnpm lint:eslint:changed`: 10 files, exit 0.
- `pnpm exec biome check <changed paths> --diagnostic-level=error`: exit 0.
- `CT_PORT=3915 pnpm test:ct tests/client/features/credentials/components/`: 299 passed, exit 0.
- Not run: `pnpm depcruise`. The tests use only doors other credentials CTs already import (`@orb/testkit/browser`, `#client/lib/dialog-verbs.ts`, `#client/features/credentials/lib/credentials-names.ts`). The orchestrator owes it on main.

# Leg 7: G1, a cancelled pick stayed shown in the model field

## Cause

The field's draft resets only when the saved model changes or a refusal bumps `resetKey`. A guarded edit that is never written changes neither. That covers a cancelled confirm, a refused preview and an edit dropped on leave. So after a cancel the field kept "Picked: <pick>" and its Selected badge, while the saved row and the header held the old model. Before leg 6 the blur save hid this by resending the pick, which re-asked the confirm.

## Fix

- `reindex-confirm.tsx`: `guard(change, write, discarded?)`.
  - `discarded` runs when the hook decides an edit is not written: a cancelled confirm, a refused preview, or an edit dropped when the surface is left. The drop calls it for the head edit and for every waiting edit.
  - The head is now one discriminated ref (`none | asking | held | settling`), so the cleanup can reach the asking or held edit. The separate `held` ref is folded into it.
- `connection-editor.tsx`: the guarded `patch` passes a `discarded` that bumps `discardedEdits`.
  - The three saved fields (server URL, model, name) take `resetKey={failure.refusedWrites + discardedEdits}`. Both counts only grow, so the key changes whenever either does.
  - A cancelled server URL change goes back too, because `SavedTextField` remounts on its key.

## Red proof (leg 7)

| Clause | Test | Red against |
| - | - | - |
| After a cancel the field shows the saved model | `connection-editor-background-rebuild.ct.tsx` "cancelling one pick's confirm…": the picked line shows the last pick while its edits wait (positive control), then shows `CORPUS_EMBED_MODEL` and neither pick after both cancels | leg-6 `reindex-confirm.tsx` and `connection-editor.tsx` (4099ef418e): red at line 317, `Received string: "Picked: corpus-embed-v2-third"` |

## Commands (leg 7)

- Red run as above: 1 failed.
- `pnpm typecheck packages/client/tsconfig.json tsconfig.tests-dom.json`: exit 0.
- `pnpm lint:eslint` on the 3 changed source and test files: exit 0. Biome `--write` on them: no fixes.
- `pnpm depcruise`: no violations (11469 modules), exit 0.
- `CT_PORT=3915 pnpm test:ct tests/client/features/credentials/components/`: 299 passed, exit 0.

# Leg 8: UX review fixes (`reports/ux-reviewer/2026-12-12-cn15-connection-editor.md`)

## Survey (leg 8)

- `useReindexConfirm` callers are unchanged from the leg-6 survey: the editor, the role slot and the list row. The role slot moved to the options object (`finalFocus`). The list row keeps the defaults.
- I read `section-content.tsx`, `detail-header.tsx` (not sticky), `placed.ts` (`pinned`), the `aria-announcer` header, `config-nav-store.ts`, `connection-editor-request-store.ts`, the Switch primitive and Base UI's `SwitchRoot` props. The Switch has `readOnly` and no focus-while-disabled option.
- The client test front-door rule (`tests-client-front-doors-only`, `.dependency-cruiser.ts`) admits `credentials-names.ts` and `connections-copy.ts` as constant homes. So the edit-name helper lives in `credentials-names.ts`, not in the editor model.

## Decisions

- F1, placement. The waiting band is pinned to the top of the editor's scrollport (`placed="pinned"`, `ground="card"`, `layer="raised"`). It is on screen whichever control made the edit, including fact rows, samplers and transport, with one home. The review offered "at the control or the visible head"; the detail header is not sticky, so the band is the visible head.
- F1, lifetime. The hook counts the landing head in `waiting`, so the band, the editor's `aria-busy` and the announcer last from the preview until the write settles.
- F1, busy control. The editor tracks its guarded edits by the patch fields they write, from the guard call until the write settles or the edit is discarded.
  - A control that writes one of those fields is busy until then. This also closes a second defect: two `declared` edits in one round trip would have the second computed from a row without the first, and undo it on landing.
  - The background switch is `readOnly` and `aria-busy` during its own edit, not disabled. It keeps focus, so the confirm can hand focus back to it. Another write in flight still disables it.
- F2. The waiting words go through a second `AriaAnnouncer`. The editor's two announcers now sit outside the `aria-busy` Stack and stay mounted. The band is visual only.
- F3. The hook records the focused element when an edit is made, and the confirm's `finalFocus` returns there when it is still connected. Otherwise it calls the edit's own `returnFocus`, which the editor sets for fact-row edits to focus that row, and then the surface's `finalFocus`. The editor no longer has a surface-wide width-row return.
- F4.
  - The refusal line names the refused edit: `refusedEditText(name, refusal)`, for example "Model corpus-embed-v2-alternate wasn't saved: …".
  - It clears when a later edit with the same `site` (the fact row, else the patch's guarded fields) lands, and no longer when any edit is queued.
  - Callers that give no name (the role slot, the list row) keep `embedRefusalText`.
- F5. The hook takes `droppedNotice` from the caller, through `useEffectEvent`, so a notice rebuilt on each render never re-runs the cleanup. The editor's notice:
  - names each dropped edit and the connection (`droppedEditsNotice`, `connections-copy.ts`);
  - carries the action `openConnectionName(connection)`, which runs `openConfigTo(CONNECTIONS_LIST_ADDRESS…)` and `requestConnectionEditor(id)`, the door the role slot already uses.
- F6. Discards are counted per guarded field. The Server URL and Model fields key on their own count, and Name keys only on write refusals.
- Copy and names:
  - `connections-copy.ts`: `BACKGROUND_WORK_NAME`, `TRANSPORT_SHAPING_NAME` (now the Diagnostics label too) and `droppedEditsNotice`.
  - `credentials-names.ts`: `GUARDED_FIELD_NAMES` (`satisfies Record<SpacePatchField, string>`) and `guardedEditName`.
  - `embedder-rebuild.ts`: `refusedEditText`, which the shared hook renders.
- Contracts: `SpacePatchField`, the precise union of `SPACE_PATCH_FIELDS` members. `spacePatchFieldsOf`'s return type is wider than the members it returns.
- Side fix: the confirm keeps the last held edit (`shown`) through its close. Its description no longer flips to the generic copy during the fade (review F8, fourth bullet), and its focus return reads the right edit.
- Test consequence: one control can no longer queue a second edit behind its own. The leg-6 two-picks cases were rewritten:
  - the refusal case is now sequential on one field;
  - the cancel-with-a-queued-edit case queues a model pick behind the switch.

## Red proofs (leg 8)

All cases are in `connection-editor-background-rebuild.ct.tsx`. "Red on leg 7" means `reindex-confirm.tsx`, `connection-role-slot.tsx`, `connection-editor.tsx` and `connection-editor-refusal.tsx` at d85105c9c2, with the new copy and lib exports kept so the file compiles.

| Clause | Case | Red against |
| - | - | - |
| F1: band on screen and on top while the switch is a screen below the head, until the write lands | shell › "the waiting band is on screen…" (1280x800, header row asserted off screen) | leg 7: red at line 339, band viewport ratio 0 |
| F1: control busy from preview until landing | shell › "the switch is marked busy…" | leg 7: red at line 357, no `aria-busy` |
| F2: standing announcer outside the busy subtree | shell › "the waiting words are said by a standing announcer…" | leg 7: red at line 372, the status sat inside `aria-busy="true"` |
| F3: focus returns to the switch, with Advanced open | "the confirm hands focus back to the switch…" | leg 7: red at line 336, the switch not focused |
| F4: the line names the edit | "a refused pick's line names the pick…" | leg 7: red at line 358 |
| F4: the line goes once a later edit of the field lands | same case | Plant: drop the clear in `landing`: red at line 429 |
| F5: the notice names the edit and the connection, and its action reopens the editor | shell › "leaving the settings section…" | leg 7: red at line 477 |
| F6: typing in Name survives a refused pick | "a refused pick puts only the model field back…" | leg 7: red at line 391, the Name value was reset |

The planted file was restored byte-identical (`cmp`).

## Commands (leg 8)

- Red runs as in the table: 5 failed / 6 passed, then the three split shell cases 3 failed.
- `CT_PORT=3915 pnpm test:ct tests/client/features/credentials/components/connection-editor-background-rebuild.ct.tsx`, final code: every case passed inside the directory run below.
- `pnpm typecheck packages/contracts/tsconfig.json packages/client/tsconfig.json tsconfig.tests-dom.json`: exit 0.
- `pnpm lint:eslint:changed`: 14 files, exit 0.
- Biome on the changed paths: exit 0.
- `pnpm depcruise`: no violations, exit 0. The first run caught the test importing `connection-editor-model.ts`; `guardedEditName` moved to `credentials-names.ts`.
- `pnpm test tests/client/features/credentials/lib/connections-copy.test.ts`: 1 passed.
- `CT_PORT=3915 pnpm test:ct tests/client/features/credentials/components/`: 305 passed, exit 0.

## Left for the board (review P3s not taken)

- F7: the preview refusal and the write refusal render with two components and two tones. The shared hook cannot import the credentials `EmbedRefusalAlert`; one home needs a shared refusal line in `#components`.
- F8, bullets 1–3: the confirm's lowercase sentence start, the seven-sentence paragraph, and "settings weren't recorded" on a width edit. Copy in `embedder-rebuild.ts`.
- F9: the background switch jumps 48 px when the resolver line above it mounts.
- F1's suggested 400 ms show delay: not taken. The band lives from the preview to the landing; a delay would hide a short wait the coordinator asked to show.

# Leg 9: 5351, the rebuild-checked fields save through the D78 autosave boundary

## Survey (leg 9)

- Read in full: `docs/adr/0078-autosave-forms-mount-through-factory-session.md`, `packages/client/src/forms/editor/create-autosave-entity-form.tsx`, `connection-prompt-cache.tsx` and its mint `use-prompt-cache-form.ts`, `connection-editor.tsx`, `connection-editor-essential.tsx`, `use-editor-write-failure.ts`, `create-entity-mutation.ts` (the `echo` option), the CT file.
- `codegraph_callers useReindexConfirm`: the editor, `ConnectionRow`, `ConnectionRoleSlot`. `codegraph_impact createAutosaveEntityForm` (depth 1): 34 mints across the client; the factory change is additive (an optional second argument to the seam). `codegraph_callers useUpdateConnection`: six components; the new `echo` seeds `connection.get` for all of them.
- ast-grep, `-l ts` and `-l tsx` over `packages` and `tests` (10190 tracked ts/tsx files): `reindex.guard($$$)` 0 and 0 (the old API is gone); `reindexDroppedNotice($$$)` 0 and 0 (now passed by reference only). Positive controls: `useReindexConfirm($$$)` tsx 3; `reindex.judge($$$)` tsx 2, ts 1.

## Design

- The editor's rebuild-checked fields (model with its check, server URL, protocol, declared facts, transport, background switch) are one autosave form, `GuardedConnectionForm` in `packages/client/src/features/credentials/hooks/use-guarded-connection-save.ts`. Every control's `patch` puts guarded fields into the draft; other fields (name, a check-only correction, prompt-cache reset) still write straight.
- The form's one seam, `useGuardedConnectionSave`, asks the gate inside the save, one save at a time, each judged against the row the last one left (the update's response now seeds `connection.get` through `echo`, so the next save reads it).
- The gate (`useReindexConfirm`) no longer writes. `judge(change, options)` answers write, refused, cancelled or dropped; the seam writes. Leaving drops only a change held at, or reaching, its confirm; every other judgement still answers write, so the D78 teardown flush saves an edit that moves nothing.
- D78 extension: `AutosaveSave` gives the seam a `stored(values)` report. A seam that stores part of a snapshot reports the row; the session baselines on it and puts each declined field back unless the user changed it since. Without it a cancelled edit stayed the baseline and a re-made edit never saved. Recorded in D78 in the same change.
- A declined value is remembered against every save asked before the decline, so a queued save (or the teardown flush) carrying the declined value does not send it again.
- `declared` and `transport` are held as whole values in the form: TanStack's `DeepKeys` cannot walk the open JSON inside `declared` (TS2589/TS5114). The form compares them by content through `canonicalValues`.
- The switch now shows the draft while its preview or confirm asks, like every autosave control. The two leg-5/8 assertions that read the switch unchecked meanwhile now assert the stored row instead.
- Deleted: the queue's save path (`guard`), `discards`/`fieldReset` (the put-back moves the field), `writtenAway` (the draft holds every removal), the multi-count dropped notice.

## Red proofs (leg 9)

| Clause | Case | Red against |
| - | - | - |
| A flip that moves nothing, left before its preview answers, is saved with no notice | shell › "leaving the settings section while a chat connection's switch is checked still saves the switch, with no notice" | leg 8 production files (HEAD 990a2d8269): red at line 531, the row never flipped; 13 others passed |
| A confirm-needing edit unconfirmed at teardown drops with its notice | shell › "leaving the settings section while a switch's preview asks drops that edit…" | P4: gate holds after leave (`reindex-confirm.tsx` `hold`): red at line 558, no notice |
| The flush resending the dropped snapshot says the drop once | same case | P5: decline filter off (`use-guarded-connection-save.ts` `settle`): red at line 558, strict-mode violation, two notices |
| A cancelled edit goes back | "cancelling a pick's confirm…", "cancelling the switch's confirm…" | P1: no put-back (`create-autosave-entity-form.tsx` `landed`): red at 482 and 510 |
| A queued save does not resend a cancelled value | "cancelling the switch's confirm hands the turn to the pick…" | P3: decline filter off: red at line 510 |

P2 (an in-flight snapshot dedupe) survived: the decline memory already covers the flush. The dedupe was deleted. Every plant was restored by the plant script from the original text.

## Commands (leg 9)

- `CT_PORT=3915 pnpm test:ct …/connection-editor-background-rebuild.ct.tsx`: leg-8 code 1 failed / 13 passed; new code 14 passed.
- Plants P1–P5 with `-g`: as in the table.
- `CT_PORT=3915 pnpm test:ct tests/client/features/credentials/`: 301 passed, 5 failed. The 5 (one server-params case, four regimes of the platform fact-action case) read the row right after the UI showed the draft; the autosave window means the write trails the UI. They now `expect.poll` the row.
- Rerun of those two files plus the other `useUpdateConnection` callers' CTs (`reply-failure-notice`, `params-deck-sent-as`, `params-deck-add-sampler`, `first-model-setup`): 46 passed.
- `pnpm typecheck packages/contracts/tsconfig.json packages/client/tsconfig.json tsconfig.tests-dom.json`: exit 0.
- `pnpm lint:eslint:changed`: 18 files, exit 0 (the three files touched after it relinted alone, exit 0).
- `pnpm exec biome check packages/client/src tests/client/features/credentials --diagnostic-level=error`: exit 0 after sorting one test import.
- `pnpm depcruise`: no violations (11515 modules), exit 0.
- `pnpm knip` and `pnpm knip:prod`: first run flagged `GuardOptions`, `GuardedEditNote`, `GuardedTurn` as unused exports; unexported; both exit 0.

## Notes (leg 9)

- The role slot and the list row's "use everywhere" now use `judge` too. Their writes never waited on landing before, so their order is unchanged. Leaving now lets a judgement that needs no confirm write, as the editor's does.
- The gate's own multi-count dropped notice went: a drop now names one change, and `reindexDroppedNotice` takes no count.
- Whole-tree checks owed to main: the full CT run (the echo on `useUpdateConnection` changes what `connection.get` holds right after any connection write), `pnpm lint:eslint:parts`.

Closes: 5351. Done-line map: boundary with no second driver (the deleted `guard` path, `GuardedConnectionForm`); shell flip saved on hide (the chat-row shell case); confirm-needing edit is the only drop, with its notice (the embedder shell case, P4 and P5); credentials CT directory (301 + the 5 rerun in the 46-case run).

# Leg 10: review H1 and H2 on leg 9 (`reports/code-reviewer/2026-12-11-cn15-leg5-review.md`, leg 9 section)

## H1: a waiting save sent back a field another writer moved

- Cause, confirmed: `patchOf` sent every form field that differed from the cached row. The form holds every rebuild-checked field, so a field another writer moved differed from the form's older value and was sent back.
- Fix: the D78 session now hands the seam the values last stored (`AutosaveSeam.saved`, beside `stored`). The seam sends only the fields that differ from those values (the user's edits), then drops any the row already holds and any declined value, and judges that patch against the cached row. D78's ADR paragraph names both members.
- Red: new case "a save waiting its turn sends only the fields the user changed, so a protocol another writer set stays". It is the reviewer's probe E on the corpus text row: the switch preview is held, the second text model is picked, the band shows two saves, a second writer sets `api`, and the preview is released. On c6904f7072 it was red at the `api` assert (received `auto`); the model and the switch landed. Green after the fix.

## H2: guarded edits sat in the 500 ms debounce with no crash draft

- Not mirrored, because the evidence refutes "every other D78 form" and there are reasons against it here. Only one of the 34 mints configures a draft store (`presetDraftStore`; `rg "createEntityDraftStore("` finds one). The form holds the transport headers and declared extras, free-form fields that can hold a credential, and a mirror writes them to localStorage. The editor has no status line, so a restored draft (held for an explicit retry under D78) would show unsaved values as the connection's own.
- Fixed by removing the window instead: `GuardedConnectionForm` sets `debounceMs: 0`. Every control in the form commits a finished value (a switch click, a list pick, a blur, a Save press; checked in the extras, transport, sampler and params editors), so there are no keystrokes to gather, and each commit reaches its preview at once, as it did before leg 9. Commits made in one tick still form one save. The reasoning is in the hook's header.

## Commands (leg 10)

- Red: `CT_PORT=3915 pnpm test:ct …/connection-editor-background-rebuild.ct.tsx -g "sends only the fields"` on c6904f7072: 1 failed at the `api` assert.
- `CT_PORT=3915 pnpm test:ct tests/client/features/credentials/`: 307 passed.
- `CT_PORT=3915 pnpm test:ct` on reply-failure-notice, params-deck-sent-as and params-deck-add-sampler: 29 passed. Together with first-model-setup, the server-params case and the fact-action suite, which run in the directory, this is the 46-case caller set.
- `pnpm typecheck packages/contracts/tsconfig.json packages/client/tsconfig.json tsconfig.tests-dom.json`: exit 0.
- `pnpm lint:eslint:changed`: 19 files, exit 0.
- Biome on `packages/client/src` and `tests/client/features/credentials`: exit 0.
- `pnpm depcruise`: no violations (11515 modules), exit 0.
- `pnpm knip`: first run flagged `AutosaveSeam` as an unused export; unexported (the exported `AutosaveSave` names it); exit 0. `pnpm knip:prod`: exit 0.
- `pnpm test:tools tests/tooling/doc/comment-path-citations.repo.int.test.ts` (the ADR cites `AutosaveSeam`): 26 passed.
- The reviewer's report file in this worktree (`reports/code-reviewer/2026-12-11-cn15-leg5-review.md`) shows as modified; it is the reviewer's and is not in this commit.
- After a formatting-only tightening of `patchOf`: typecheck client and ESLint on the file exit 0; the rebuild CT 15 passed.

# Leg 11: 5354, the rebuild confirm's copy and the switch layout

Outcome: one refusal component, a confirm of at most four capitalized sentences that leads with the change and names it in every edit kind, and a background switch that stays put when its write lands. Source: ux-reviewer F7, F8, F9 (`reports/ux-reviewer/2026-12-12-cn15-connection-editor.md`).

## Survey (leg 11)

- codegraph: `codegraph_callers reindexConfirmDescription` (one production caller, `useReindexConfirm`, plus the barrel and the unit test); `codegraph_impact useGuardedConnectionSave` (the editor bodies and the list section).
- ast-grep, 7797 `.ts` and 2406 `.tsx` files under `packages` and `tests`: `reindexConfirmDescription($$$)` 4 ts (the unit test) and 1 tsx (the confirm); `$R.judge($$$)` 1 ts in packages (the guarded save) and 2 tsx (role slot, list section); `patch($A, $B, $C)` and the four-argument form 0 after the change; `<EmbedRefusalAlert>` used in 4 files (the confirm, the role slot, the editor's top line and its fact note).
- rg: every test that couples to the confirm copy or the refusal (`reindexConfirmDescription`, `REINDEX_CONFIRM_COPY`, `refusedEditText`, `EmbedRefusalAlert`, `notRecorded`, `unnamedCause`): three credentials CTs and the unit test; none outside `tests/client/features/credentials` and `tests/client/lib`.

## What changed

- F7, one refusal component: `EmbedRefusalAlert` (`packages/client/src/components/embed-refusal-alert.tsx`) is the one skin for an embedder refusal (warning tone, prose cap, `role="alert"`, `data-refusal` per kind); the caller passes the sentence. The confirm's preview refusal (was a bare destructive `Text` with no slot), the role slot's line and the editor's two lines all render it. The feature's own `EmbedRefusalAlert` is deleted.
- F8, copy: `reindexConfirmDescription(preview, names)` now reads at most four sentences, each opening with a capital: (1) the change and what it deletes, (2) why the old vectors go (the one moved fact's reason, or why no fact could be named), (3) what pauses while N items rebuild under Settings → Jobs, (4) the chat-memory line when memory is stored. The change is named by the moved facts when the server names them ("Model changing from a to b …"), else by the caller's names ("This change (Background work on) …"). Names now reach the confirm from every edit kind: editor fields (`guardedEditName`, or the fact row's name for a fact-row edit, carried on the edit note), a role pick (`roleMoveName`, "Text embedding on X") and Use for everything.
- F8, stable through the close: already held on main (the confirm reads `shown`, kept through the close, since 58d21074ad). Covered by a CT case and a plant (below).
- F9, layout: the resolver's background-work warning now renders under the switch instead of in the Purpose notes above it, so its coming and going moves only what is below the switch.
- The editor's `patch` takes an `EditOrigin` object (`factPath`, `name`, `returnsFocus`, `notStored`) instead of three positional arguments; `factEditOf(row)` builds it for a fact row.
- Coupled change: the role slot's preview refusal now names the pick (`refusedEditText`) because the bind passes names; `embed-width-preview.ct.tsx`'s first case asserted the old "nothing changed" wording and now asserts the refusal's slot, the pick's label and the fact name.

## Red first

- Unit, `tests/client/lib/embedder-rebuild.test.ts` on HEAD source: 6 failed, 2 passed. Reasons: the unread-preview confirm named no edit; the confirms ran 6 and 7 sentences; a moved fact's sentence opened lowercase.
- CT, `connection-editor-background-rebuild.ct.tsx` on HEAD source (`--grep "unrecorded generation|stays where it was pressed|refused pick's line"`): 4 failed. The unrecorded confirm's lead lacked "Background work on"; the preview refusal had no `data-refusal` (received null); the switch moved 360 → 312 on desktop and 466 → 398 on phone relative to its tier.
- Close stability: the case passed on HEAD with the naming line disabled (the defect was already fixed). Plant: the description read from `pending` instead of `shown` in `useReindexConfirm`; the case failed with two descriptions seen through the close (the full one, then the generic one). Plant removed.
- HEAD source was put back with `git show HEAD:<path>` per production file after parking mine in a scratch archive; the new component file was untouched.

## Commands (leg 11)

- `pnpm test tests/client/lib/embedder-rebuild.test.ts`: 8 passed.
- `CT_PORT=3215 pnpm test:ct tests/client/features/credentials/`: 311 passed, 1 failed (the coupled `embed-width-preview` wording case above). After its fix: `CT_PORT=3215 pnpm test:ct` on `connection-editor-background-rebuild.ct.tsx` and `embed-width-preview.ct.tsx`: 22 passed.
- `pnpm typecheck packages/client/tsconfig.json tsconfig.tests-dom.json tsconfig.tests-iso.json`: exit 0; final `pnpm typecheck packages/client/tsconfig.json tsconfig.tests-dom.json tsconfig.node.json`: exit 0.
- `pnpm lint:eslint:changed`: exit 0.
- `pnpm depcruise`: no violations (11529 modules), exit 0. `pnpm knip`: exit 0. `pnpm knip:prod`: exit 0.

## Left for the board or review

- F1–F6 of the ux review are not in 5354 and are untouched here.
- The background warning under the switch is still the resolver's own sentence; F9 also called it raw resolver prose. Not in the done-line; a client sentence for `backgroundTaskDegraded` would be a copy item.
- A width edit on a fact row names the row ("Vector width") but not the value it sets.

Closes: 5354. Done-line map: one refusal component (refused-pick case, `data-refusal` assert; `embed-width-preview` first case); sentence case and four sentences or fewer (unit case table over every preview shape); naming the change in every edit kind (unit table: unread, unrecorded, unnamed, one and several moved facts; CT unrecorded case for the editor; the role pick passes names, proven by `embed-width-preview`'s refusal naming the pick; Use for everything passes names with no rendered case of its own, the unit table covering its unrecorded and unnamed shapes); stable through the close (CT unrecorded case, with its plant); no layout shift on the switch's write, desktop and phone (the two `stays where it was pressed` cases).

# Leg 12: the UX review of 666eb69c69 (`reports/ux-reviewer/2026-12-12-5354-review.md`), F1–F8

Outcome: all eight findings are fixed. Each fix has a case that failed on 666eb69c69 or on a plant.

## Survey (leg 12)

- codegraph: `codegraph_callers useReindexConfirm` (the barrel; the hook is used in the role slot, the list section and the editor), `codegraph_callers mergedMove` (`checkTargets` only), `codegraph_callers refusedEditText` (none in the index; ast-grep below).
- ast-grep over 7797 `.ts` and 2406 `.tsx` files: `useReindexConfirm($$$)` 3 tsx; `reindex.dialog` 3 tsx; `refusedEditText($$$)` 1 ts and 2 tsx; `droppedEditsNotice($$$)` 2 ts and 3 tsx; `$X.spaceMove.moved` 3 ts (tests only).
- rg: the tests that couple to the leaf reasons or the move shape are the client unit test, `space-facts-preview`, `background-resume-rebuild` and `embed-space-facts.contract`. All of them ran.

## What changed

- F1 and F4: placement. The refusal line is no longer inside `dialog`. `useReindexConfirm` returns `refused: { line, row }`, and each caller places the line. The role slot puts it in the notes stack under its row, beside `EmbedderNote`, and out of the picker row. The list section puts it under the row's badges. The editor puts an edit from a fact row under that row (`factNoteOf`, from the new `GuardOptions.row`, which the guarded save sets to the fact path); an edit from any other control stays at the editor head.
- F2: the server side was wrong. `mergedMove` sent `recorded: false` beside a fact that a recorded target named. A target with no recorded facts names nothing, so the move now reads as not recorded only when no target names a fact. The contract makes the bad shape unrepresentable: `spaceMoveSchema` is a union on `recorded`, and its `false` arm has `moved: []`. So the client unit case the brief asked for (recorded false with a non-empty moved) cannot be written. The contract test asserts that the wire refuses that shape instead.
- F3: `refusedEditText` and `droppedEditsNotice` capitalize the name that opens their sentence. `droppedEditsNotice` moved from the zero-import `connections-copy.ts` into `embedder-rebuild.ts` beside its siblings so it can use `sentenceCase`. A fact-row edit is now named with its value (`factEditName`, for example "vector width 512"), and the image switch's edit is named with its state (`imageSwitchEditName`, for example "Takes images on"; it was "takes"). Both new helpers live in `credentials-names.ts`. `switchStateLabel` in `connections-copy.ts` is the one home of the "name on/off" form, and `backgroundStateLabel` now calls it.
- F5: the role slot's `judge` passes `returnFocus` to its picker. `useReindexConfirm` also stopped treating a connected origin as focused: a closed list's option is still on the page but takes no focus. The origin now counts only when focus actually lands on it.
- F6: no danger-alert primitive exists in `@orb/ui`. The primitives list has `alert-dialog` and no inline alert. `EmbedRefusalAlert` now takes the editor failure line's skin instead (`tone="destructive" voice="label"`, prose cap), which sets it above the gloss text around it. A new `@orb/ui` inline-alert primitive would need a ruling first; I did not mint one.
- F7: the confirm now reads "Changing the model from a to b deletes …" for moved facts. For the caller's names it reads "Background work on: saving it deletes …". Whole-number fact values are grouped (`1,024`). The pause line reads "Both search and memory recall pause …" when there are two subjects. The leaf reasons in `EMBED_LEAF_DEFINES_SPACE` are rewritten as full clauses in US spelling, so each one reads as a sentence.
- F8: the warning under the switch sits in a standing `role="status"` region (`placed="outWhileEmpty"`), and the switch's `aria-describedby` points to it while it holds a warning. The warning split moved out of the tiers render; inside it the split pushed Biome's complexity limit past 15.

## Red first (leg 12)

- 666eb69c69 source, with the copy module at the fix so the test files compile: 6 failed. The four are:
  - The role-pick refusal at both widths: the line's top was above the picker's bottom (desktop 456 < 491.5, phone 820 < 916).
  - The switch description at both widths: it received `""`.
  - The fact-row refusal: no alert was in the width row.
  - The role-pick cancel: the picker was not focused.
- F6 plant: the old gloss and warning skin on the fixed placement. The fact-row case failed at its size check (10.5 against 10.5).
- F3 plant: `refusedEditText` and the notice without `sentenceCase`. The unit case for "vector width 512" failed.
- F7 plant: grouping removed from `spelledFact`. Two unit cases failed.
- F2: `space-facts-preview` new case on 666eb69c69: received `recorded: false` beside the model fact. Contract case on the old schema: it accepted that shape.
- F5's first fix (`returnFocus` alone) stayed red. That run led to the origin-focus fix in `useReindexConfirm`.

## Commands (leg 12)

- Node suites: `pnpm test` on the client unit test, `embed-space-facts.contract`, `space-facts-preview` and `background-resume-rebuild`: 26 passed.
- `CT_PORT=3215 pnpm test:ct tests/client/features/credentials/`: 315 passed. The working-tree guard then flagged my own mid-run edits: comment text, and a lint fix in one test. Rerun of the two edited CT files on a still tree: 25 passed.
- `pnpm typecheck packages/contracts/tsconfig.json packages/server/tsconfig.json packages/client/tsconfig.json tsconfig.tests-dom.json tsconfig.node.json`: exit 0.
- `pnpm lint:eslint:changed` (23 files): 1 error, an unneeded optional chain in the CT. I fixed it, and `pnpm lint:eslint` on that file exits 0.
- Biome over the changed packages and tests: exit 0.
- `pnpm depcruise`: no violations (11529 modules). `pnpm knip` and `pnpm knip:prod`: exit 0.

## Notes for review

- The confirm dialog itself still mounts in the role slot's picker row. It is a portal and renders nothing in the row.
- A reset of a fact row names the row alone ("Vector width wasn't saved"), because a reset sets no value.
