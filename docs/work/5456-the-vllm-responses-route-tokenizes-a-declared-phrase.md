---
kind: bug
status: doing
updated: 2026-12-14
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
lane: wt/agent-a7d058fb772a52417
plan: inference-flow
---

# The vLLM Responses route tokenizes a declared phrase ban

## What

The vLLM Responses route names no tokenize endpoint, so a declared phrase ban is dropped whole there while chat on the same server tokenizes it.

## Why

The same server and connection behave differently by route for one owner setting.

## Done when

The Responses route tokenizes through the server's endpoint or names the drop, with a case.

## Evidence

Filled at landing: what ran and where its output is.
