---
kind: bug
status: open
updated: 2026-12-06
priority: P1
challenge: C
scores: 1,1,1,1,1
area: inference
plan: model-facts
---

# Claude facts from the model matrix: OpenRouter forced choice, thinking samplers, PDF input and Mythos Preview

## What

Add a measured OpenRouter row stating that Haiku 5.5 takes a forced and a named tool choice through the Anthropic upstream, over the list's refusal. State `offOnlySamplers` for temperature and top_k on Claude 4.6, 4.5 and Haiku 4.5, so a thinking turn drops them with a warning instead of a 400. Add `file` (PDF) input on the direct Claude rows and carry it on the Messages wire. Give Mythos Preview its own row. Item numbers 4905, 4907, 4909 and 4910 already own the window, Fable forced-choice, speed and schema-subset gaps; skip them.

## Why

`docs/law/model-matrix-anthropic.md` measured each: a forced tool choice we refuse on OpenRouter that the vendor serves, samplers that 400 on a thinking turn, and PDF input the vendor takes that we never offer.

## Done when

Resolve cases pin each fact, and the matrix doc's cell for each reads MATCH.

## Evidence

Filled at landing: what ran and where its output is.
