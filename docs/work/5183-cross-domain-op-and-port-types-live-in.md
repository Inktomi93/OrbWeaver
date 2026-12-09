---
kind: work
status: open
updated: 2026-12-09
priority: P2
challenge: B
scores: 2,1,1,1,2
area: contracts
blocked: on 5182
plan: package-and-domain-layering
---

# Cross-domain op and port types live in the lower domain's contracts ops file

## What

Move every injected op and port type between server domains into `packages/contracts/src/<lower-domain>/ops.ts` by codemod (for example `ResolveRegexSources` stays in chat as a port chat declares; rpg-only shapes such as `RpgTurnTranscriptMessage` and `RpgCardCorpus` leave `contracts/chat`), and amend D367 to the new home.

## Why

Today op types sit with the provider in one case and the consumer in another, so no checker can read the domain graph from contracts imports.

## Done when

Every cross-domain op type sits in its lower domain's `ops.ts`, D367 states that home, and the suites that read the moved types pass.

## Evidence

Filled at landing: what ran and where its output is.
