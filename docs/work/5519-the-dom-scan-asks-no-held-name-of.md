---
kind: bug
status: open
updated: 2026-12-15
priority: P2
challenge: B
scores: 2,2,1,1,1
area: tooling
plan: unwired-tool
---

# The dom scan asks no held name of server message and warning text

## What

The whole-tree runs on 2ae09ca04e and c5a7fec7d1 ask held names of untagged server message and warning templates that no selector or page script ever takes (deja:97933d8c-900f-4f62-977c-25fff656bf66). Examples: the unlisted line in `listingOf` in `packages/inference/src/backends/wire/model-listing.ts`, `savedCredentialOnlyReason` in `packages/inference/src/backends/wire/list-copy.ts`, `fixedRetentionWarning` in `packages/inference/src/plan/cache.ts`, and `droppedWarning` in `packages/inference/src/plan/sampling.ts`. Each walks thousands of frames deep through the model and provider strings of the inference code. Find the sink and the value-reach path that collects each of these templates into `#selectorTemplates` or `#scriptNames` in `tooling/src/unwired/scans/dom/dom.ts`, with path:line for every hop. Fix the reach rule that lets server text flow into a selector or script sink, rather than listing the files.

## Why

These asks are most of the dom scan's held time, now its longest stage, and they judge nothing: a provider warning is never a selector.

## Done when

A planted tree whose server warning template reaches a value the dom scan follows shows no held ask for it, red before the fix, with a real selector template at the same sink still asked; a whole-tree run lists none of the four examples among its held asks past the step mark.

## Evidence

The dom scan now runs only when `--lenses` names it (bc7ddd3c39), so this no longer slows a default run. A probe on 68a996a672 cut the value reach in `ValueReach` (`tooling/src/unwired/scans/dom/dom.ts`) at any value declared under a server-only package (server, inference, db, default-content, plugin-toolchain, workbench, from `PACKAGE_CAKE` in `tooling/src/floor/shared-facts/packages.ts`). Rule to build: the browser cannot receive a selector from server code, because server output reaches the client as data, so the reach stops at a server-only package. Read the package list from `PACKAGE_CAKE`, never a copied regex.

Whole-tree dom runs without and with the cut (`dom-base` and `dom-cut` in the claude-b job folder): every bucket is identical, the same 153 unread attributes and the same unwritten attribute selector, so the cut loses no finding. The scan took 1310 s without the cut and 966 s with it. Held asks fell from 9,860 to 5,272 and reach values from 2.14M to 1.18M, and no inference or server text is held past the step mark. One informational line changed: the cut run lists `data-palette`, held by `BASE_PALETTE_ATTRIBUTE` in `packages/ui/tokens.build.ts`, as unresolved; explain it before landing. What is left of the cost is selector sources in tooling and tests, mostly one ask in `tests/e2e/support/chat-room.ts` (an open set of 7,579 and the most steps of any ask), then `tooling/src/snap/lib/eval-text.ts` and `tooling/src/ui-facts/migration.ts`.

Proof test, red on main: commit 8c25d9a018 on branch `wt/cb-proofs` adds "a server warning template a selector sink reaches through a shared helper asks no held name" to `tests/tooling/unwired/graph-dom.int.test.ts`. A kit helper called by a client selector and a server warning follows three templates, against two without the server caller. It passes with the probe cut (`reports/cb-dom-cut.patch` in main's checkout). Merge the branch with the fix, never alone.
