---
kind: law
status: active
updated: 2026-11-28
---

# Challenge rating: the scored rubric behind an item's challenge rank

An item's `challenge` field says how hard the item is to build and prove. Priority says how much it matters. The two are independent: a P1 item can rank D, and a P3 item can rank SS.

The scale is `CHALLENGE_RANKS` in `tooling/src/doc/contract/vocab.ts`, easiest first. That tuple is the truth for the members and their order. This doc is the one home for what earns each rank.

## How to rate an item

1. Read the item's What, Why and Done when, and open the files it names.
2. Score each axis below from 0 to 3. Take the lowest anchor the item fully meets.
3. Add the scores and read the rank from the band table.
4. Apply the overrides. An override only raises a rank, never lowers it.
5. Write the rank with `pnpm doc set <id> --challenge <rank>`, or mint the item with `--challenge <rank>`.
   `pnpm doc set <id> --scores r,u,ri,p,c` records the five axes in that order and derives the rank their band earns;
   name `--challenge` beside it only for an override above that band. A rank below the band is refused.

Rate the work the Done when line asks for, not the item's state. A blocked item keeps the rank of the work that waits.

## The axes

| Axis | 0 | 1 | 2 | 3 |
| - | - | - | - | - |
| Reach: what the change touches | one file | a few files in one module or domain folder | several modules in one package, or two packages or server tiers | three or more packages, or a shared contract, schema or token that many consumers read |
| Unknowns: how settled the change is | the item names the exact change: the path, the value, the rule | the approach is clear and the details need a search | the lane must choose between viable shapes inside the item's own scope | the cause is unknown or the premise is unproven, so the work starts as an investigation |
| Risk: what a wrong change damages | dev tooling, docs or tests only | user-visible behavior that a revert fully undoes | stored data, a migration, a wire contract, what the model receives, or secret handling in dev tooling | the shipped auth, session, secret, CSRF, permission or plugin sandbox path |
| Proof: the cheapest layer that proves it | a typecheck or a unit test | an integration test through the real composition root or the real CLI | a CT or a rendered check with `pnpm snap` | a live model run, an e2e run, a run on more than one browser engine, a measurement under load, or a check on a real device |
| Coupling: who else is in the way | no file another open item or lane edits | a shared file that churns, such as a law doc, a skill or a hotspot from `pnpm hotspots` | a merge order with another open item, or a sibling lane in the same files | a tree-wide codemod, a rename across packages, or a schema migration other lanes must rebase over |

Score Risk for a test-only change at 1 at most, even in an auth path: the test changes no shipped behavior.

## Bands

| Total | Rank | What it means |
| - | - | - |
| 0 to 2 | D | mechanical: the item names the change and a unit test or less proves it |
| 3 to 5 | C | contained: one module, a clear approach and an ordinary test |
| 6 to 8 | B | standard build: several files or modules, one real design choice, an integration test or a CT |
| 9 to 11 | A | hard build: wide reach, an open cause or approach, and an expensive proof |
| 12 to 15 | S | high risk: most axes at their top, or a security boundary |

## Overrides

Apply every override that matches and keep the highest rank.

| Condition | Rank at least |
| - | - |
| The change alters shipped behavior in an auth, session, secret, CSRF, permission or plugin sandbox path | S |
| The item needs a design fork settled first: two viable shapes with effects past the item, and no ADR rules between them | SS |
| The item needs the owner's product ruling: what the product does or shows, not how the code is built | SSS |

SS and SSS come only from an override. When the ADR or the owner's ruling lands, rate the build work again from its score.

An owner check in the Done when line is Proof 3, not the SSS override. SSS is for a decision, not a verification.

## Worked examples

Each example names a board item by its title and shows its scores in axis order: Reach, Unknowns, Risk, Proof, Coupling.

| Item | Scores | Total | Override | Rank |
| - | - | - | - | - |
| "Cover the OIDC redirect allowlist parsing in the auth config" | 1, 0, 1, 0, 0 | 2 | none: a test-only change in an auth path | D |
| "Mask session-status page URLs by pair name as well as by value" | 1, 0, 2, 0, 0 | 3 | none: secret handling in dev tooling, not a shipped path | C |
| "The refused-key copy names the provider once and allows for a typo" | 1, 0, 1, 2, 0 | 4 | none | C |
| "Work items carry a challenge rank from a scored rubric, and the doc CLI sets, checks and filters it" | 2, 2, 0, 1, 1 | 6 | none | B |
| "With the phone keyboard open the chat screen can still be dragged and scrolled" | 2, 3, 1, 3, 2 | 11 | none: the owner check is Proof 3 | A |
| "The plugin UI guest Worker keeps network and cross-context storage after its boot strip" | 1, 1, 3, 3, 0 | 8 | the plugin sandbox path | S |
| "Decide one home for the chat book host predicate" | 2, 2, 2, 1, 1 | 8 | a design fork, an injected op or a shared predicate, with no ADR | SS |
| "Decide whether the chat composer shares the transcript's text column or spans the whole track" | 2, 1, 1, 2, 1 | 7 | an owner product ruling on the layout | SSS |
