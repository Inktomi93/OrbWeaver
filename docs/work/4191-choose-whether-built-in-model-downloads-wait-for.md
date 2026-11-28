---
kind: work
status: doing
updated: 2026-11-28
priority: P3
challenge: SSS
area: inference
lane: claude-b
---

# Choose whether built-in model downloads wait for the first search by default

## What

LOCAL_LIGHT_PREFETCH defaults to on (packages/server/src/foundation/env/record/index.ts:324, docker/orbweaver.env:54), so the first boot downloads the built-in search and rerank models; the wiki Install page documents off only for metered connections. The plan's doc comment at packages/server/src/entry/boot/local-light-prefetch.ts:30 says false where the value is off.

## Why

The prefetch adds a large download to the first run of every install, while off moves the wait to the first search; which one a new user meets is a product call.

## Done when

Owner ruling: the built-in search, embedding and rerank models download on first need, not at first start. Need is any consumer of them: the first search, turning memory on for a chat or by default, an embedding sync or indexing job, discovery, or rerank. The download starts once, shows a downloading status where the user waits, and each consumer waits for or retries the ready model; a test per trigger.

## Evidence

Filled at landing: what ran and where its output is.
