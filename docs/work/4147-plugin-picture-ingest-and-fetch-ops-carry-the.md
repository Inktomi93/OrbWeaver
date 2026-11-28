---
kind: bug
status: doing
updated: 2026-11-28
priority: P2
challenge: S
area: plugins
lane: wt/agent-a91583c908be328c9
plan: unwired-code
---

# Plugin picture, ingest and fetch ops carry the invoking cascade depth across the plugin host

## What

Plugin tool ops imagery.generatePicture, character.ingest, ingestAsset and net.fetchAsset raise asset.created and character.updated at depth 0, because the plugin-host RPC (membrane, bridge-rpc authority, domain bridge) carries no verified child depth for them the way requestTurn and worldInfo.upsertEntry do through authorizeChildDepth; ingest and fetchAsset are chat-less ops.

## Why

A domain-bus rule that runs a plugin tool making pictures or cards re-triggers itself past the cascade cap, held back only by rate limits.

## Done when

Each of those ops carries the invoking depth plus one, the host refuses a forged child depth for each, chat-less ops take the invocation's depth, and an int test through a real plugin child shows a domain-bus rule driving a plugin picture or ingest stops at the cap.

## Evidence

Filled at landing: what ran and where its output is.
