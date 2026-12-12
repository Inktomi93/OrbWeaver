---
kind: bug
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,0,1,1
area: inference
plan: inference-flow
---

# The OpenAI and Google SDK function-tool warnings classify as an unsupported tool

## What

`@ai-sdk/openai` and `@ai-sdk/google` warn `function tool ${name}`, which `TOOL_FEATURE_PREFIXES` misses, so the warning lands as `sdk_unsupported_setting` instead of `sdk_unsupported_tool`. Derive the prefix from the installed SDK the way the vendor-literal suite does. Source: `reports/lanes/2026-12-11-rb18-rules-vendor-cites.md` draft 2.

## Why

The notice names the wrong kind of unsupported request.

## Done when

A case in `unmodelled-sdk-members.test.ts` drives the real SDK warning and reads `sdk_unsupported_tool`, red first.

## Evidence

Filled at landing: what ran and where its output is.
