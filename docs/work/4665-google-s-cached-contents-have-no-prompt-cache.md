---
kind: work
status: open
updated: 2026-12-04
priority: P3
challenge: B
scores: 1,1,1,2,1
area: inference
plan: model-facts
---

# Google's cached contents have no prompt-cache path

## What

Gemini's explicit `cachedContents` resource has no path in the cache policy: the policy can say `markers` or `automatic-request`, and neither creates or references a cached-content resource. The shapes catalogue records the absence.

## Why

Explicit caching on Google is a different mechanism from a content marker, and the policy's vocabulary has no way to express it. A user on Gemini gets no explicit cache, silently.

## Done when

The cache policy states whether a route caches by marker, by request key or by a named resource, Google's resource path is an implementation behind that vocabulary, and a case pins the policy a Gemini connection resolves.

## Evidence

Filled at landing: what ran and where its output is.
