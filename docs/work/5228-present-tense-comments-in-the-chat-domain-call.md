---
kind: work
status: open
updated: 2026-12-11
priority: P3
challenge: C
scores: 1,2,1,0,1
area: chat
---

# Present-tense comments in the chat domain call seated characters a cast where the word map's exclusions do not reach

## What

`vocabulary-map.md` §"Concepts still spelled `cast`" prints a 48-line census (`/usr/bin/grep -rn --exclude-dir=node_modules -iE 'cast[A-Z]|\bcast\b'` over the chat domain, contracts and client feature dirs). Its exclusions absorb roughly thirty lines; about six present-tense comment uses name seated characters "cast" (chat-character-bar.tsx:14 et al.) with no listed exclusion. The census mechanism works; its Empty verdict drifted.

## Why

The map rules the concept family is `character`; every unexcluded `cast` in chat is a re-derivation trap for the next cold agent.

## Done when

Either rename the surviving sites or extend the exclusion sentence with a stated ruling, in one change. Rerun the census and show the residual set empty under the stated exclusions.

## Evidence

Renamed every surviving present-tense `cast` use in the census scope to the character family, including the four mentions of the parked D58 scene prune's locally minted `scene-cast` name — a word that appears nowhere else in the tree. Repaired the census's own exclusion sentence: both rpg tokens it cited had been replaced by the npc rename wave, so it now cites the live spellings (`rpgNpcSlug`, `{kind:"npc"}`, the `castHasNoSheet` op-code) and names SQL `cast(...)` key ordering as a non-row. Reran the census command over the three scoped dirs: every printed hit classifies under a stated exclusion — type-cast prose, `castId` coercions, SQL casts, archaeology quotes — and the residual set is empty, so the section's Empty verdict holds.
