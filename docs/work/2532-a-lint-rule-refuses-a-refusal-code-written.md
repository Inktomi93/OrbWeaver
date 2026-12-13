---
kind: tooling
status: open
updated: 2026-12-12
priority: P3
challenge: A
scores: 3,2,2,1,3
area: tooling
plan: typed-enforcers
---

# A lint rule refuses a refusal code written as a string literal at the throw

## What

The background-unavailable refusal code was spelled as a literal in three domains, and the plugin host-call verb threw bare Error objects that the transport answered as unknown faults. Both were found by reading. A native ESLint no-restricted-syntax entry can refuse, under packages/server/src/domain, a construction of a domain error class whose code argument is a string literal, and a throw of a bare Error in a file under a verbs or persistence directory.

## Why

A refusal code is wire vocabulary with one home in contracts, and a bare Error in a verb reaches the client as a server fault. Both rules are checkable at the declaration.

## Done when

A census counts both shapes by domain with a structural search. The literal codes move to their contracts constants by codemod where the shape is mechanical. Bare throws in verbs are each judged: a refusal becomes a coded domain error, an invariant becomes the internal-fault base. Both entries then mount at zero with planted tests.

## Evidence

Census and design from lane te32: the lane report (`reports/lanes/` te32 report on main after merge). Platform `throw new Error` sites under server domain `verbs/` and `persistence/` span many domains (embeddings, plugin and automation most), each needing a refusal-or-invariant judgment. String-literal first arguments to error constructions under `packages/server/src/domain` include code-slot classes (`DomainOperationError`, `RuleValidationError`, `SuggestionRefusedError`, `PluginUiHostCallRefusedError` and others) and message-slot classes (`WorldInfoNotFoundError`), so the rule must be typed. Design: extend `orb/vocabulary-literal` with a code-slot kind found by walking the constructed class's `super` chain to the kit `DomainOperationError` or `DomainForbiddenError` parameter the base stores in `code`, plus a typed throw check for the platform `Error` (default-lib declaration) under `verbs/` and `persistence/`.

Landed as two typed rules in `tooling/src/eslint/refusal-code.ts`, a sibling of `orb/vocabulary-literal` rather than a kind inside it, because a code slot is found by the class chain and not by a registered member map. `orb/refusal-code-literal` mounts on `packages/server/src/domain`, and `orb/no-platform-throw` on its `verbs/` and `persistence/` directories. `tests/tooling/eslint-refusal-code.test.ts` holds the planted cases.

Census by `pnpm lint:eslint packages/server/src/domain` with both rules on, over every file the domain lints: `orb/refusal-code-literal` found the code-slot literals, and `orb/no-platform-throw` found the platform throws, by domain embeddings, plugin, automation, chat, sessions, buddy, connection, databank, assets and the rest.

Code moves: the `literal-to-binding` codemod rewrote every literal at a code slot to a member of its home, keyed from the rule's own ESLint positions (`AUTOMATION_RULE_REFUSAL_CODE`, `AUTOMATION_SUGGESTION_REFUSAL_CODE`, `AUTOMATION_REORDER_REFUSAL_CODE`, `AUTOMATION_REFUSAL_CODE`, `CARD_REFUSAL_CODE`, `IMPORT_REFUSAL_CODE`, `IMAGERY_REFUSAL_CODE`, `PLUGIN_REFUSAL_CODE`, `TAG_REFUSAL_CODE`, `WORD_LIST_REFUSAL_CODE`, `WORKLOAD_REFUSAL_CODE` and the single `*_OP_CODE` constants, all in `@orb/contracts`, plus `PROFILE_IMPORT_LIMIT_ERROR_CODE` beside its tuple in the import domain contract). Hand edits: `RuleReorderError` and `SuggestionRefusedError` composed their code from a suffix in a template, so each now takes its full code from its map.

Throw judgments:

- Refusals, now a coded `DomainOperationError`: the plugin UI action and command verbs (plugin not enabled, surface or command missing, arguments invalid, invocation mode, draft unavailable), the plugin quick-reply caps in `packages/server/src/domain/automation/verbs/plugin-feedback.ts`, and the browse cursor sort mismatch in `packages/server/src/domain/discovery/verbs/browse.ts`.
- Invariants, now `DomainInternalFaultError`: every exhaustive default, every read-back of a row the same write just produced, the concurrent-change tripwires in the embeddings sweeps, the empty imagery answers that imagery itself refuses upstream, stored rows a build cannot read, and the boot refusals in `packages/server/src/domain/sessions/verbs/settle-session-secret.ts` and `packages/server/src/domain/sessions/verbs/seed-owner.ts`, which no client reads and which the boot logs at error level. `DomainInternalFaultError` now takes `ErrorOptions`, so `packages/server/src/domain/sessions/verbs/link-external-id.ts` keeps its non-Error rejection as `cause`.
