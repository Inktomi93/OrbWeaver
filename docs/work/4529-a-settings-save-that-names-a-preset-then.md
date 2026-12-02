---
kind: bug
status: doing
updated: 2026-12-02
priority: P2
challenge: A
scores: 2,2,2,2,2
area: server
lane: preset-tier
plan: buddy
---

# A settings save that names a preset then picks Same as chat silently stores defaults

## What

When a settings save carries a named preset and then `Same as chat` in the same document, the server's merge (`packages/server/src/domain/settings/substrate/merge.ts:25-34`) and the strict union's `.catch(null)` store the default instead of refusing, so the row ends on a value the user never chose. Found by the Den polish lane while proving the shared role-preset picker, which is the surface that can produce both values in one save window.

## Why

A silent default is indistinguishable from a user's choice: the picker reads back the shipped value, the user believes they picked Same as chat, and nothing anywhere says the write was dropped. The repo's own rule for a stored config is to refuse a value rather than heal it.

## Done when

A save carrying both a preset id and `Same as chat` is refused by name (or the later value wins explicitly), the stored row is never silently replaced with defaults, and a case drives the shared picker through both selections in one window and asserts the stored value or the refusal.

## Evidence

Filled at landing: what ran and where its output is.
