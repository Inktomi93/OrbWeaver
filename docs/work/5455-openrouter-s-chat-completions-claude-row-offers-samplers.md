---
kind: bug
status: doing
updated: 2026-12-14
priority: P2
challenge: C
scores: 1,1,1,1,1
area: inference
lane: wt/agent-a7d058fb772a52417
plan: inference-flow
---

# OpenRouter's chat-completions Claude row offers samplers to an unknown Claude id

## What

The OpenRouter chat-completions Claude row in the curated Anthropic sources still states temperature and top_p for any Claude id, so an unknown future id is planned with samplers Claude 4.7 and later refuse. The Messages rows now match only table models that take the full set.

## Why

Same class as the Messages-row fix: an unverified id must not get a sampler fact nobody measured.

## Done when

An unknown Claude id on OpenRouter chat completions plans no sampler the table does not state, with a case red before the fix.

## Evidence

Filled at landing: what ran and where its output is.
