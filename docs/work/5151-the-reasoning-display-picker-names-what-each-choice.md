---
kind: bug
status: open
updated: 2026-12-08
priority: P2
challenge: C
scores: 1,1,1,1,1
area: preset
---

# The reasoning-display picker names what each choice does, and shows a stored mode the model lacks

## What

Label the display choices by effect (show or hide reasoning) instead of the vendor words in `packages/client/src/features/preset/lib/preset-nav.ts`, and render a stored mode the model does not offer, such as "summarized" on Grok, as an unavailable item with plain copy instead of the raw word and the internal message. Evidence: `reports/ux-reviewer/2026-12-08-effort-clamp-and-display.md`, F3 and F4.

## Why

"Model default" beside "Omitted" does not say whether reasoning shows, and an imported preset's "summarized" shows as a raw lowercase value with no matching option.

## Done when

A CT shows the display choices by effect, and a preset storing a mode the model lacks shows it as unavailable with the deck's own copy.

## Evidence

Filled at landing: what ran and where its output is.
