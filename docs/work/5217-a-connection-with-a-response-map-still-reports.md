---
kind: bug
status: open
updated: 2026-12-10
priority: P3
challenge: C
scores: 0,1,2,0,0
area: inference
plan: model-facts
---

# A connection with a response map still reports its cached tokens, served model id and system fingerprint

## What

When a connection sets a response map, every reply is rebuilt onto the OpenAI shape from the mapped paths alone. The rebuilt body keeps prompt and completion tokens but drops the cached-token detail, the reply's model id and its system fingerprint, even when the map overrides only one path on an otherwise OpenAI-shaped reply. Carry those fields through the rebuild from their OpenAI paths, as the refusal channel already is, or from a mapped path where the map names one.

## Why

A route that only renames its reasoning field loses its cache-read count, so its spend and stats price every cached token as fresh input, and the served-model and fingerprint readouts go blank.

## Done when

A wrap-fetch test with a one-path response map over a reply carrying cached tokens, a model id and a fingerprint sees all three in the reshaped body for both the JSON and the streamed reply, red against the current tree. A map whose reply has none of them still reshapes as before.

## Evidence

Filled at landing: what ran and where its output is.
