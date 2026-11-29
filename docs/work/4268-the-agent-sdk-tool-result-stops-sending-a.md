---
kind: work
status: doing
updated: 2026-11-29
priority: P3
challenge: C
area: inference
lane: wt/agent-a99deab098b100b12
plan: unwired-code
---

# The agent SDK tool result stops sending a content type the seam never reads

## What

Resolve `AgentToolResult.content.type` in `packages/inference/src/contract/agent-sdk-backend.ts`: the SDK seam never reads it; drop it, or cite the SDK's own reference where it reads the part type.

## Why

The unwired graph reports it as written and never read.

## Done when

The member is dropped with the agent-sdk backend tests green, or a line cites the SDK reference, and the graph reports no row.

## Evidence

Filled at landing: what ran and where its output is.
