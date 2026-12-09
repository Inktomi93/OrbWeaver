---
kind: plan
status: active
updated: 2026-12-09
rank: 23
---

# Each package and each server domain has one job, and every dependency between them points one way

## Goal

Owner: "i try my best to prevent incestuous spaghetti or uber dependent on others" (deja:61275a0a-0c69-4e70-a7df-96caa953232b). Every package and every server domain states its job, every dependency between domains is a declared, checked edge, and no dependency loop hides in the composition wiring or in `@orb/contracts`.

## Shape

- `domain-no-cross-feature` keeps domains from importing each other, but the coupling moves to `packages/server/src/entry/compose` wiring and to `@orb/contracts`, where no checker sees it. A survey of injected op types shows chat as the hub and two-way pairs between chat and rpg, regex, persona, databank, automation, character and embeddings, and between assets and plugin and character; `packages/server/src/entry/compose/services.ts` names late-bind threads that each break a construction cycle.
- One tier table (`DOMAIN_TIERS` beside `INFERENCE_TIERS` in `tooling/src/eslint/`) places every server domain: base, core (chat and what it stands on), features, aggregators. The owner marks up the draft before anything enforces it.
- Two lawful edges between domains. Use: a domain calls ops a lower domain provides. Implement: a domain fills a port a lower domain declares (chat declares `ResolveRegexSources`, regex fills it). Every other edge is refused.
- An event, never an op, tells a higher domain that something happened in a lower one.
- An op or port type lives in the lower domain's `packages/contracts/src/<domain>/ops.ts`, whichever side provides it; D367's `chat/seat-ops.ts` and `chat/owner-ops.ts` are the start. Contracts vocabulary stays importable by anyone; only `ops.ts` imports count as domain edges, so the 5170 contracts order and the domain tiers are one rule.
- A consumer receives named ops, never another domain's service or row types. The op count per domain pair is reported as a review signal.
- Each late-bind thread in `services.ts` becomes a port or an event, or is fixed as a real cycle.

## Rejected

- A strict downward-only table: the plug-in pattern (chat declares a port, a feature fills it) is legitimate and would be refused.
- One workspace package per domain: the strongest enforcement, but a large move, and the plug-in pattern still needs ports.
- Events for every cross-domain call: loses the typed request and reply that gates such as `requireParticipant` need.
- Folding chat's satellites into chat: hides the coupling in the largest domain instead of shaping it.
- Counting every contracts import as a domain dependency: contracts modules carry shared vocabulary, so every domain would depend on every other.

## Coupled sites

- `docs/law/Core-0-Architecture-and-Structure.md` §2 and §4.
- D367 (`docs/adr/0367-an-injected-op-two-domains-read-keeps-its-params-in-contracts.md`): op homes move from "beside the op in contracts" to the lower domain's `ops.ts`; amend it in the step that moves them.
- `.dependency-cruiser.ts` rules `domain-no-cross-feature` and `domain-contract-types-only`.
- Items 5170 (contracts order), 5174 (composition in `service.ts`), 5176 (what contracts holds), 5179 (where shared server logic lives), 5164 (entry folder loops).

## Test plan

- Order: 5182 (owner rules the tier table) comes first; 5183, 5184 and 5185 are blocked on it.
- Each dependency-cruiser rule refuses a planted edge: a use edge upward, an implement edge downward, an op type outside the lower domain's `ops.ts`.
- A census over `packages/server/src/entry/compose` lists every op passed between domains with its tier pair; it reads zero edges that the table does not allow.
- The domain graph built from `ops.ts` imports holds no cycle (folder-scope rule, 5165).
- Measuring traps found while drafting this plan: file-level cycles are already refused (`no-circular` arrives through `extends: recommended-strict` in `.dependency-cruiser.ts`, so a text search for the rule name misses it), and the tangles are folder-level, which only a `scope: "folder"` rule sees; a dependency-cruiser JSON export collapsed to two directory levels hides deeper edges, so measure at every depth; confirm every zero with a planted control.
