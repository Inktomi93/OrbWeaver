---
kind: work
status: doing
updated: 2026-12-08
priority: P3
challenge: C
scores: 1,1,1,1,1
area: client
lane: wt/agent-ac6053beec218070f
plan: custom-endpoints
---

# The add dialog pre-selects What is it? from the detected server

## What

The saved connection's editor pre-selects the server-type picker from detection (5080), but the add dialog does not. Its draft listing returns no detected server. Have the draft listing report the detected server type, and pre-select the picker from it. The user's pick wins. See the 5072 lane report, `reports/lanes/2026-12-07-cb-w3t-5072.md`.

## Why

This was deferred from 5072. A user adding a vLLM or Ollama box should see it recognized before saving.

## Done when

A component case adds a Custom draft whose server detects as vLLM and sees the picker pre-selected. A user pick overrides it. Both are proved red first.

## Evidence

Filled at landing: what ran and where its output is.
