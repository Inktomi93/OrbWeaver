---
kind: work
status: doing
updated: 2026-11-29
priority: P3
challenge: C
area: server
lane: wt/agent-acaa96cd71f7f73a0
plan: unwired-code
---

# Round nine leftovers: a deferred marker, two test-only facts, a matched-key show and corpus block keys

## What

From the 3798 cleanup: DeferredResult.deferred stays as the marker bus-payload-safety.test-d.ts needs (an empty record is refused as an open key space); PortableEntity.ext and AuthedComposition.configGroups have only test readers and no production source for the same fact; MatchedKey.matchedLatestUserMessage is collected and never shown; CorpusHit.blockKeys is cited by Knowledge-Cluster.md and nothing reads it.

## Why

Test-only readers mean a production gap or dead data, and collected data the app never shows is a product item.

## Done when

DeferredResult.deferred carries a comment naming the type test that needs it; ext and configGroups gain their production reader or leave with their tests repointed at production; the world info activation view names a key matched on the latest user message; corpus search reads blockKeys where Knowledge-Cluster.md says it does, or the law line and the field go together; each change has its test.

## Evidence

Filled at landing: what ran and where its output is.
