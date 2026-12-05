---
kind: tooling
status: open
updated: 2026-12-05
priority: P3
challenge: B
scores: 2,1,1,1,2
area: tooling
---

# Take the minor and patch dependency updates in family batches

## What

`pnpm outdated -r` lists minor and patch updates the exact catalog pins hold back. Move them in families, each with its own test run: tRPC (`@trpc/client`, `@trpc/server`, `@trpc/tanstack-react-query` to 11.36), the test runtime (`vitest`, `@vitest/coverage-v8`, `@playwright/test`, `vite`, `@vitejs/plugin-react`), lint and gates (`eslint`, `typescript-eslint`, `@typescript-eslint/utils`, the eslint plugins, `knip`, and `dependency-cruiser` from its beta to the 18.9 release), runtime libraries (`@tanstack/react-query`, `zustand`, `undici`, `openid-client`, `isomorphic-git`, `pdfjs-dist`, `streamdown`, the `@shikijs` packages, `lucide-react`, `style-dictionary`, the `@opentelemetry` packages, `cloudflared`, `chrome-devtools-mcp`, `lighthouse`, `echarts-for-react`, `@anthropic-ai/sdk`) and the drizzle-kit peers (`@electric-sql/pglite`, `mysql2`). The AI SDK stack is item 3489 and stays there.

## Why

Owner asked for the update list and ruled it lands after the model-facts plan closes, so lanes do not build on a moving tree.

## Done when

Each family is on its latest minor or patch in one commit per family; every patched pin's patch is ported or dropped; the affected tests, `pnpm typecheck`, `pnpm lint:eslint:parts`, `pnpm depcruise`, `pnpm knip` and `pnpm knip:prod` pass after each family.

## Evidence

Filled at landing: what ran and where its output is.
