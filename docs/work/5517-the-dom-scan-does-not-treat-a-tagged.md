---
kind: bug
status: open
updated: 2026-12-14
priority: P2
challenge: C
scores: 1,1,1,1,1
area: tooling
plan: unwired-tool
---

# The dom scan does not treat a tagged text-builder template as a selector or script template

## What

`ValueReach` in `tooling/src/unwired/scans/dom/dom.ts` collects every template expression it reaches from a sink argument, tagged templates included, and `#selectorTemplate` turns each into a held-name ask. So the error label `chatLabelOf` builds in `packages/inference/src/contract/resolved.ts` with the `ownText` tag is asked as a possible CSS selector, reached through the CSS-reader sink for `validateThemeCss`. A tagged template's text is what its tag function returns, not the template's literal spelling, so only an untagged template (or a tag the scan knows returns its spelling) can spell a selector. Stop collecting other tagged templates as selector or script templates (deja:97933d8c-900f-4f62-977c-25fff656bf66).

## Why

The real-tree run spent its whole held phase on this one ask: an error label is never a selector, and asking it walked every route of a model name through the inference code.

## Done when

A planted tree where an `ownText`-style tagged label reaches a CSS-reader sink produces no held ask for it, red before the fix; an untagged template at the same sink is still asked; the dom suites pass.

## Evidence

Filled at landing: what ran and where its output is.
