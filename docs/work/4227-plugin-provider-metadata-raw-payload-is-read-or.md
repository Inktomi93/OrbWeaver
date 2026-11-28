---
kind: work
status: open
updated: 2026-11-28
priority: P3
challenge: C
area: plugins
plan: unwired-code
---

# Plugin provider metadata raw payload is read or not stored

## What

pluginProviderMetadataSchema.raw (packages/contracts/src/chat/messages.ts) is written by the plugin case in packages/inference/src/backends/wire/provider-metadata.ts into the variant's providerMetadata; the SDK publishes no providerMetadata, so D266 does not cover it.

## Why

A stored payload nothing reads grows every variant row for nothing.

## Done when

A surface reads raw, or the member and its write go.

## Evidence

Filled at landing: what ran and where its output is.
