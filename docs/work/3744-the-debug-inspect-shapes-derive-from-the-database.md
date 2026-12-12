---
kind: work
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 2,1,1,0,1
area: server
plan: typed-enforcers
---

# The debug inspect shapes derive from the database rows

## What

inspectedChatSchema, inspectedMessageSchema and the character detail row in packages/contracts/src/debug/index.ts restate chats and messages columns by hand, because contracts cannot import db. Only the debug route and tooling read them.

Design correction: a zod schema cannot be derived from a row type, and the debug shapes are cross-boundary wire shapes read by tests and the server, so they stay in `packages/contracts/src/debug/index.ts`. Link each to its row projection with a `.test-d.ts` equality test in a package that sees both (`Pick` of `chats.$inferSelect` and the messages row), the package-wall link 3748 states. This item follows 3748's rule.

## Why

A new column needs a hand copy in the debug shape and nothing forces it.

## Done when

The shapes move to packages/server/src/foundation/observability and derive from the db rows' inferred select types, the contracts copies are deleted, and the tooling readers still type-check.

## Evidence

Filled at landing: what ran and where its output is.
