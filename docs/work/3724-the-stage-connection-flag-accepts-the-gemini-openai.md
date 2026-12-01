---
kind: tooling
status: doing
updated: 2026-12-01
priority: P3
challenge: B
scores: 1,1,2,3,0
area: tooling
lane: board-followups
---

# The stage connection flag accepts the Gemini, OpenAI and DeepSeek keys

## What

pnpm snap --stage-connection accepts only the OpenRouter and Anthropic key names and the local engine.

## Why

The owner allows every repo provider key for live checks.

## Done when

The flag accepts `GEMINI_PROBE_KEY` as a fixed choice at the model `gemini-3-pro-image`. The `<providerId>:<model>` grammar supersedes the named-default note for `openai` and `deepseek`: the operator names the model on the flag. The leak test covers the fixed choices and the `<providerId>:<model>` form.

## Evidence

Filled at landing: what ran and where its output is.
