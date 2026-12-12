---
kind: work
status: open
updated: 2026-12-12
priority: P2
challenge: S
scores: 3,2,3,1,2
override: S
area: identity
plan: typed-enforcers
---

# One funder brand for every account that model work spends

## What

Add one funder brand and require it at every door that spends model work. Define `AdmittedFunder` in `packages/kit/src/ids/index.ts`: a `UserId` with its own phantom key (a sub-brand needs a key of its own, per `.claude/rules/contracts-and-kit.md`). Redefine `ConsentingHostId` as `AdmittedFunder` plus its own key, so a consenting host is assignable to `AdmittedFunder` and never the reverse, the `VerifiedUserId` subtype pattern. Retype from `UserId` to `AdmittedFunder`: `RoleClientsFor` in `packages/contracts/src/role-clients/index.ts`; the `roleClientsFor` closure in `packages/server/src/entry/compose/services.ts` and the `roleClientsFor` members of the domain deps that wrap it (admin, automation, character, plugin, imagery, search, refinery, discovery, embeddings, buddy); `ChatContext.summarize`, `summarizerContextTokens`, `summarizeAvailability` and `embedContextTokens` in `packages/server/src/domain/chat/contract/context.ts`; `ResolveMemoryEmbedSpaceOp` and the other owner ops in `packages/contracts/src/embeddings/owner-ops.ts`; `ExtractQuietParams.funderUserId`; and the workload funder, which `runAccount` in `packages/server/src/domain/workloads/substrate/params.ts` resolves, with the workload start doors. Split spend from read: the wrapper in `services.ts` takes an `AdmittedFunder` and hands it to `createHostPrincipalResolver` in `packages/server/src/entry/auth/seam.ts`, which stays un-gated for the read ops that use `ResolveHostPrincipalOp`. The memory settings read stays a plain `UserId`, by ruling. Mint the brand at four homes, each an expression-scoped `UNSAFE_CAST_HOMES` entry in `tooling/src/eslint/unsafe-cast.ts` with its reason, or a subtype and so no entry at all. (1) The consenting host: `hostConsentOf` in `packages/server/src/domain/chat/substrate/participants-humans.ts`, unchanged, now yields a subtype. (2) A user spending on their own account: one `ownFunderOf(principal)` beside `Principal` in `packages/contracts/src/identity/index.ts`. (3) A plugin installer with consent and an automation author: the standing reads in `packages/server/src/domain/chat/verbs/plugin-authority.ts` and in `holdsChatHostAuthority` and `holdsOwnerAuthority` in `packages/server/src/domain/automation/persistence/authority.ts` return the brand beside their verdict, so an id is branded only where the read proved a present seat on an enabled account. (4) A stored workload funder: a claim-time re-proof reads the funder's current enabled state and returns the brand; the stored `funderUserId` stays a plain `UserId` in the row and is never branded without that read. The deferred drain keeps `hostConsentOf` over the frozen host. Rewrite the bullets in Spine-Identity-and-Auth §2c that keep a workload funder, an automation author and a plugin installer on a plain `UserId`; the section states one rule.

Open point: One fork. The own-account mint `ownFunderOf(principal)` is only as sound as the Principal it reads: `createHostPrincipalResolver` builds a `Principal` for a disabled user too (it stamps `via: 'fallback'`, the same value the real owner branch stamps), so a resolver-built Principal passed to `ownFunderOf` would mint for a disabled account. Default: the spend wrapper takes `AdmittedFunder`, so a resolver Principal is built only for an admitted id, and `ownFunderOf` is called only on the request Principal at transport-fed verbs; a lint-visible home entry states that. Stricter alternative: a `RequestPrincipal` subtype minted only in the seam's request branches (`mintPrincipal` callers in `packages/server/src/entry/auth/seam.ts`), required by `ownFunderOf`; it changes the transport context type and the own-account verbs' params, a wider blast radius. Decide before building. Also confirm what counts as a plugin installer's consent: default is the present seat on an enabled account that `createPluginChatAuthority` already proves.

Codemod: partial, as a mass migration with assert mode. Retype the spend doors' funder parameters to `AdmittedFunder` with a codemod copied from `tooling/src/codemods/retype-id-declarations`. A retype changes a type, so assert mode proves each site first (`tooling/src/codemods/vars-to-infer-input` shows the shape). The callers that then fail `tsc` are the mint sites, which are hand-edited, because each mint is a consent decision.

## Why

The spend chokepoint mints a `Principal` for any id, enabled or not, so every door the host brand does not reach still depends on each caller remembering the consent read. One brand with named mints makes the compiler refuse a spend that skipped the proof.

## Done when

`tsc` refuses a plain `UserId` at each spend door named above, shown by a `.test-d.ts` in the style of `tests/server/domain/chat/substrate/participants-humans.test-d.ts` that asserts `UserId` is not assignable to `AdmittedFunder`, `ConsentingHostId` is, and each door's parameter type. `UNSAFE_CAST_HOMES` lists the mint expressions and nothing else mints the brand, with plant rows in `tests/tooling/eslint-no-unsafe-cast.test.ts`. A test shows a stored workload whose funder was disabled is refused at claim (`tests/server/domain/workloads/persistence/funded-tenant-rows.int.test.ts` or a sibling). Spine-Identity-and-Auth §2c states the rule.

## Evidence

Filled at landing: what ran and where its output is.
