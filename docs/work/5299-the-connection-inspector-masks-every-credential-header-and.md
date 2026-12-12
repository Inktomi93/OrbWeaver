---
kind: bug
status: doing
updated: 2026-12-12
priority: P2
challenge: B
scores: 2,1,2,1,1
area: inference
lane: wt/agent-a6164f7b4aaab9418
plan: inference-flow
---

# The connection inspector masks every credential header and the user's own key by value

## What

`packages/inference/src/backends/http/secret-scrub.ts` masks only header names matching authorization, api key, token or secret, so `X-Auth-Key`, `Ocp-Apim-Subscription-Key` and `X-Custom-Auth` show in clear in the inspector's headers and body preview (`diagnostics.ts`). Source: read-2 report F2.

## Why

`.claude/rules/inference.md` requires diagnostics to scrub secrets against an echoing endpoint; the user's own key must never show whatever the header is called.

## Done when

An echoing-endpoint test shows every credential header and the connection's key masked in headers, body preview and response text, red first.

## Evidence

Filled at landing: what ran and where its output is.
