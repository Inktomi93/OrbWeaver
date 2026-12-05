---
kind: work
status: open
updated: 2026-12-05
priority: P2
challenge: B
scores: 2,1,1,2,2
area: client
plan: model-facts
---

# The client renders resolved route facts instead of deciding them from the wire or provider id

## What

Owner asked to check every place for wrong shapes (deja:46c4a72e-b143-4127-90fd-269d7193fc55); the client shape audit found: the sampler-envelope feature is offered only when the row is served as vLLM by provider id (`offeredWhen` in `packages/client/src/lib/endpoint-feature-leaves.ts`), so a custom server with the same logits processors cannot opt in; the params deck decides thinking coverage from `chatWire` through `maxOutputCoversThinking` (`packages/client/src/features/preset/components/params-limits.tsx`); the admin provider form decides base URL and dialect from the wire and edits only `primaryRoute`, dropping a multi-route row's other routes (`packages/client/src/features/user-admin/lib/admin-provider-model.ts`); the explain model re-applies the turns floor and compares source and outcome literals (`packages/client/src/features/credentials/lib/connection-explain-model.ts`); `unmetRequirementClause` in `packages/client/src/lib/connection-roles.ts` re-derives the unmet requirement and a second model-name spelling sits beside `modelDisplayName`; `KNOB_LABELS` and the provenance glosses in `packages/client/src/features/preset/lib/effective-knobs.ts` are keyed by `string` with if ladders; the prompt-cache retention copy in `packages/client/src/features/credentials/components/connection-prompt-cache.tsx` branches on a format string; `ROLE_RENDER_ORDER` and `SWITCHER_ROLES` are hand lists. The server resolves each fact and names it; the client renders it through total records over contracts tuples, and the admin form edits every route of a row.

## Why

A client that re-decides a route fact disagrees with what the turn sends, a provider-id check refuses custom servers the feature serves, and a string-keyed copy table never fails `tsc` when a member is added.

## Done when

No client file compares a wire, dialect or provider id to decide a capability; the envelope option is offered from a resolved route feature, with a CT case for a custom row; the admin form round-trips a multi-route row unchanged, with a case; knob, provenance, retention and role copy are total records over contracts tuples, so a new member fails `tsc`.

## Evidence

Filled at landing: what ran and where its output is.
