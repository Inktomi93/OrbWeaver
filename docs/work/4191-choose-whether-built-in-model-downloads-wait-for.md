---
kind: decision
status: open
updated: 2026-11-28
priority: P3
challenge: SSS
area: inference
---

# Choose whether built-in model downloads wait for the first search by default

## What

LOCAL_LIGHT_PREFETCH defaults to on (packages/server/src/foundation/env/record/index.ts:324, docker/orbweaver.env:54), so the first boot downloads the built-in search and rerank models; the wiki Install page documents off only for metered connections. The plan's doc comment at packages/server/src/entry/boot/local-light-prefetch.ts:30 says false where the value is off.

## Why

The prefetch adds a large download to the first run of every install, while off moves the wait to the first search; which one a new user meets is a product call.

## Done when

The owner rules on the default; the env record, docker/orbweaver.env and the wiki Install and Troubleshooting pages state the ruled default; the doc comment names the off value.

## Evidence

Filled at landing: what ran and where its output is.
