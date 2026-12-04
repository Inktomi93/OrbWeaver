---
kind: bug
status: open
updated: 2026-12-04
priority: P2
challenge: C
scores: 1,1,1,1,1
area: tooling
plan: model-facts
---

# Knip and Biome rows for the rebuilt package do not apply as written

## What

The `includeEntryExports` row for `packages/inference-next` in `knip.ts` does not report a planted unused door export, while the same plant in a kit door is reported; knip is red on unused exports in the new package. The Biome naming glob `agent-sdk/**` in `biome.json` is wider than the old package's single-file entry. Review: `reports/code-reviewer/2026-12-04-model-facts-scaffold-parity.md` F4 and F5.

## Why

The scaffold promised every gate applies at the strictest setting with no inherited exemption; a row that does not fire, and a widened glob, are exemptions.

## Done when

A planted unused export below the rebuilt package's door is reported by knip; a planted extra door export fails the derived door contract test, which holds the door to the names the application imports; `pnpm knip` and `pnpm knip:prod` exit clean; the Biome naming entry is as narrow as the old package's and the package passes it.

## Evidence

Filled at landing: what ran and where its output is.
