---
kind: tooling
status: doing
updated: 2026-12-14
priority: P3
challenge: B
scores: 2,1,1,1,1
area: tooling
lane: wt/agent-a402e6d79b433b8d6
---

# UI and cast lint rules cover ui as well as client and stop keying on spellings

## What

From the ESLint audit (deja:97933d8c-900f-4f62-977c-25fff656bf66; `reports/scout/2026-12-14-eslint-c-d.md`, `eslint-a.md`). Close, each red first:

- `orb/no-unsafe-cast` exemptions key on the operand's text within a file, so an exemption for `value` covers every cast of `value` there; key each to its site.
- `orb/no-class-list-write`, `orb/no-sealed-library-internals` and `orb/no-static-style-prop` mount on client only; mount them on `packages/ui/src` too. `orb/feature-classname-layout-only` covers `.tsx` only.
- `orb/no-off-token-inline-style` misses `el.style.cssText` and `Object.assign(el.style, …)`; `orb/custom-property-declared` misses computed `style["setProperty"]`.
- `orb/unbracketed-host-judgement` stops at any call outside `HOST_PRESERVING_METHODS` and never traces template literals or `+`.
- `orb/vocabulary-literal` passes a slot with no reachable annotation.
- `orb/wire-json-parsed-at-consumer` sees only `as` and `satisfies`; `const x: T = await res.json()` and `<T>await res.json()` pass.
- `orb/detached-work-traced` counts any opener call in the statement as traced and sees only inline discard handlers.
- `orb/destructive-needs-confirm` takes candidates only from JSX text verbs or a literal `tone` on fixed component names.
- `orb/disable-directive-reason` judges only `eslint-disable`, not `biome-ignore` or `@ts-expect-error`.
- one `ASSUMES(single-replica)` comment exempts a whole file from `orb/assumes-single-replica`.
- Class-joiner callee names, the ui and client source roots, the `@orb/ui/<door>` pattern, `TABLE_HOME`, `@base-ui/react`, `AMBIENT_ROOTS`, `CONFIRMED_HOME` and `KIT_JSON` are spelled more than once; read each from one shared fact (folds into 5489's home).

## Why

Each gap lets a shape the law refuses through with no check that goes red, and each repeated spelling is a copy that drifts on the next move.

## Done when

Each listed spelling has a refused case in its rule's suite that was red before the fix, each listed rule mounts on every population its law names, and each repeated fact has one home that the rules import.

## Evidence

Filled at landing: what ran and where its output is.
