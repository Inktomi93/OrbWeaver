---
kind: work
status: open
updated: 2026-12-04
priority: P3
challenge: A
scores: 1,2,2,2,2
area: inference
plan: model-facts
---

# Which capability facts define a vector space is decided in server primitives, away from the leaf set

## What

`packages/server/src/primitives/embedding-generation/index.ts` holds `spaceFactsOf`, `connectionFingerprint`, `vectorSpaceFingerprint` and `generationIdOf`: the code that chooses which capability leaves move a vector space and hashes them. The field names it chooses from are `EMBED_SPACE_FIELDS` in `packages/contracts/src/inference/capability/embedding.ts`, and the record that will carry those leaves is built in `packages/inference`. Ten server-domain files import the primitive and nothing in `packages/inference` can see it, so a new embedding leaf can be added without the fingerprint being reconsidered. The concept therefore has three homes: field names in contracts, selection in server primitives, lifecycle in server persistence.

## Why

The plan's decision 7 is exactly this rule — only a user's model change may move a space — and it is enforced in a package that owns neither identity nor the leaf set. That is how estimation marks ended up inside a hash in the first place, which 4655 then had to undo.

## Done when

The selection of space-defining facts lives beside the leaf set in `packages/inference` and reads the record, so adding a leaf forces the question in the same package; the server keeps the row, the boot re-derive and the generation lifecycle; the canonical model key is provably absent from the hashed input; each of the three homes says in its header which part it owns; and the existing identity cases still pass.

## Evidence

Filled at landing: what ran and where its output is.
