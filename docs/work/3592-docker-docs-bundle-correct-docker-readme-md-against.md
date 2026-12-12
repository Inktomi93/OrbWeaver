---
kind: work
status: open
updated: 2026-12-01
priority: P2
challenge: C
scores: 1,1,0,1,2
area: docs
---

# Docker docs bundle: correct docker/README.md against the code

## What

Edit `docker/README.md`. `:103-105` says the app refuses to boot without a key and omits the `AUTH_BREAK_GLASS=true` exception (`envObjectSchema` in `packages/server/src/foundation/env/record/index.ts`). `docker/README.md:193-194` understates the Share egress allowlist; `CLOUDFLARED_PIN` in `packages/server/src/infra/relay/pin.ts` also needs `release-assets.githubusercontent.com`. `docker/README.md:321-322` says no stable release is published; tags exist through v0.6.0. `docker/README.md:360-361` blames the GitHub Actions cache; `release.yml:107,157` use the registry cache, and `:97` says it exists because of the Actions quota. `docker/README.md:60-67` teaches a Claude subscription connection without the risk disclosure the app shows (`CLAUDE_SUBSCRIPTION_NOTICE` in `add-connection-form-model.ts`).

## Why

An operator reads these lines as the setup contract. Each one sends them to a wrong or missing step.

## Done when

Each line above reads true against the cited code, and the subscription section carries the same disclosure as the app.

## Evidence

Filled at landing: what ran and where its output is.
