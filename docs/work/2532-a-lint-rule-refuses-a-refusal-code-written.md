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
