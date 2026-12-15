---
kind: tooling
status: doing
updated: 2026-12-15
priority: P2
challenge: B
scores: 2,1,1,1,1
area: tooling
lane: wt/agent-a7d058fb772a52417
plan: package-and-domain-layering
---

# Dependency-cruiser checks domain edges against the tier table

## What

Build rules from `DOMAIN_TIERS` in `tooling/src/floor/shared-facts/domain-tiers.ts`: a domain imports another domain's file in the server ports tier only when it sits above that domain (use) or implements a port that file declares, at any rank; nothing else in another domain is reachable. The census over `packages/server/src/entry/compose` (`tooling/src/unwired/scans/shapes/compose-edges.ts`, run by `pnpm unwired all --lenses=shapes`) lists every op passed between domains with its tier pair. The tier table orders the entities tier internally, with regex and world-info below character and preset, so codec edges inside that tier can be judged. A tier's `enforced` flag turns true only when both the census and `pnpm depcruise` read zero refused edges for it. The server layer rows for `ports/` and the backfill of each landed move's holding rule are 5486, not this item.

## Why

The tier table means nothing until an edge outside it fails the build.

## Done when

`pnpm depcruise` passes on main and refuses a planted upward use edge, the census reports zero edges the table does not allow, and every tier reads `enforced: true`.

## Evidence

Compose census from a whole-tree run on 68a996a672 (`main-all9/out/shapes.json`, `composeEdges`, in the claude-b job folder): 36 compose files, 420 edges: 262 implement, 151 use, one event and six refused. Whole-tree `pnpm depcruise` reads zero `domain-tier-*` warnings. 767a8048b3 enforces base, turns, host and aggregators. What holds the other three tiers:

- Entities, refused upward from rooms: chat hands `requireChatMember` to regex and world-info, and `requireChatHost` and `resolveChatHost` to world-info. The house shape for a lower domain needing a higher one's answer is a port the lower domain declares in `packages/server/src/ports/<folder>.needs.ts` and chat implements, which the census counts as implement.
- Rooms, refused until split: chat's `resolveCharacterDistillates` handed to discovery.
- Features, same rank: buddy's `generatePicture` handed to imagery.
  Once those three read zero in the census, flip each tier's `enforced` in `tooling/src/floor/shared-facts/domain-tiers.ts` and rerun `pnpm depcruise`.
