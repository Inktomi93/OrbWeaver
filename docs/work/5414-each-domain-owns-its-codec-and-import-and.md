---
kind: work
status: doing
updated: 2026-12-14
priority: P2
challenge: A
scores: 3,1,2,2,2
lane: wt/agent-a0f8798cfe95573db
plan: package-and-domain-layering
---

# Each domain owns its codec, and import and export only aggregate

## What

Owner-approved (deja:53a51efa-f1a9-4ba1-b5f4-e18167c87fd4): the serde spine in `packages/server/src/primitives/serde/` holds every entity's vocabulary in a tier ruled zero domain. Move each entity's parse, serialize and content identity into its owning domain's `codec/`, keep only the domain-free spine in `primitives/serde/lib`, and make import and export call each codec through its domain door. Fix the edges the spine hid: the lore entry mapper moves from card to world-info, the SillyTavern attachment grammar moves from databank to chat, and the character and preset codecs use regex's. Use `move-module-files` for the folder moves. The ruling is D376, which supersedes D290; when the move lands, repoint the code comments that cite D290 to D376.

## Why

Domain vocabulary in the floor tier hides edges between entities from the tier rules, puts chat above databank backwards, and forces cross-domain helpers such as the character handle to stay in contracts.

## Done when

No entity folder remains under `primitives/serde` apart from `lib`, each codec lives in its domain, the import and export aggregators call codecs through domain doors, and the portability, import and export suites pass. A dependency-cruiser rule is on at zero: `primitives/serde/` holds only `lib/`, and an entity codec lives only in `domain/<d>/codec/`; it refuses a planted entity folder under `primitives/serde/`.

## Evidence

Filled at landing: what ran and where its output is.
