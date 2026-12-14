---
kind: bug
status: doing
updated: 2026-12-14
priority: P3
challenge: C
scores: 1,1,1,1,1
area: testing
lane: wt/agent-a7d058fb772a52417
plan: inference-flow
---

# The testkit's Responses server answers vLLM's sleep probe

## What

The testkit's `openAiResponsesServer` does not answer vLLM's `/is_sleeping` probe, so a suite that drives a vLLM row through it cannot exercise the sleep check.

## Why

A probe the product sends must have an answer in the test server, or the suite tests a different path than production.

## Done when

The server answers `/is_sleeping` and a suite drives a vLLM row through it.

## Evidence

Filled at landing: what ran and where its output is.
