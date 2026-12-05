---
kind: work
status: open
updated: 2026-12-05
priority: P2
challenge: B
scores: 2,1,2,1,1
area: tooling
plan: model-facts
---

# Move the AI SDK pins to the provider release that adds the interrupted finish reason

## What

`pnpm-workspace.yaml` pins `ai` and every `@ai-sdk/*` package exactly, and `.github/dependabot.yml` ignores `@ai-sdk/*`, so the stack moves only by hand. A later `@ai-sdk/provider` adds `interrupted` to the unified finish reason. `FINISH_REASON_MAP` in `packages/inference/src/contract/chat.ts` has no row for it, so an interrupted turn would fold to `other` with no warning. The three patches in `patches/` port on every bump (`docs/law/ai-sdk-surface.md`).

## Why

Until it is taken, every grouped runtime update stays blocked and security fixes in that group wait.

## Done when

The SDK packages move as one unit to a release carrying `interrupted`, with one copy of the provider interface in the lockfile; each patch is ported or dropped where upstream fixed it; `interrupted` has its own finish-reason row and a case; `docs/law/ai-sdk-surface.md` is re-mined at the new pins.

## Evidence

Filled at landing: what ran and where its output is.
