---
kind: adr
status: active
updated: 2026-12-11
---

# Sampling completeness rides the capability descriptor

## Context

A control that cannot apply to the connected provider confuses the user. The owner ruled that such a control is not displayed at all.

## Decision

Sampling completeness rides the capability descriptor, never model-name sniffing. `minP` is a first-class preset param end-to-end (`UserIntent` → resolve → the chat-completions wire); the ST importer maps `min_p` and never drops it. `verbosity` lives on the openai-responses wire (`text.verbosity`) with a `verbosity_dropped` warning where unsupported.

A preset, generation or sampling control renders only where the descriptor of the active connection's model states it. This holds on every surface: the params deck, the readouts and every other editor section.

- `PRESET_CONTROLS` in `packages/contracts/src/preset/controls.ts` is the one registry of preset controls. Each entry names its kind (sampler, model control with its capability question and whether a turn reports its drop, or app setting) and its scope (chat only, or also a background role). The capability knobs, the adjusted knobs and the role fields derive from it.
- `statesKnob` in the same file is the one answer to "can this control apply". Every editor gate reads it.
- A section with no control left is not rendered. No empty-state line replaces it, and no surface lists stored values the model ignores.
- A stored value for a hidden control stays stored and never affects a generation. A connection whose model takes it shows it again.
- `statedOnRoutes` in `packages/inference/src/contract/resolved.ts` removes every hidden value where a generation forms its params: the chat pipeline's fold, quiet generation, side generation and the familiar's turn, each through `statedOnConnection` in `packages/inference/src/contract/resolved.ts`. A hidden value is one no offered route's model takes. No reader after it sees the value, so no body field, clamp, warning or recorded param comes from it. The readout (`preset.resolveEffective`) previews the route the selector would send the preset's next turn on (`presetRouteOf` in `packages/inference/src/route/select.ts`), with the same stated params, and names that route.
- A value some offered route's model takes rides the turn. The route selector sends the turn to the first route that carries all it states (`carriesWhole` in `packages/inference/src/plan/compose.ts`). The route it is sent on drops the rest with that drop's warning. A pinned turn that drops a stated value names the route of another api that would carry it all.
- One control carries a note (D358): the Word lists attachment, where the model takes word bias or banned phrases and the connection is a metered service, renders with one line saying the lists are not used on that connection. A preset's attached lists are intent that outlives a connection switch, and hidden they would read as detached; the turn drops them with the same named warning. Where the model takes neither, the attachment is hidden like every other control.
- With no chat connection, no model-fed control renders. The no-model notice and its Connections door stand in their place.
- A fact the route decides rather than the model is stamped onto the descriptor after synthesis (`markRouteFacts` in `packages/inference/src/capability/floor.ts`): `reasoning.seedable`, `contextCompression` and the agent-sdk wire's missing parallel tool control.

The anth-direct clause shares D67's purge, noted with D121: `ANTH_DIRECT_SAMPLING` has zero declarations on the tree. Treat it as design-of-record, not built. Direct-transport per-model Claude sampling is fail-closed: the `ANTH_DIRECT_SAMPLING` table ships empty until a live probe validates each model's honored set. Absence means the knob does not render; never guess a default.

## Consequences

- A new `UserIntent` field gets a `PRESET_CONTROLS` entry, or `tsc` fails at `statedOnRoutes`. A sampler knob without a sampler entry fails at `PRESET_CONTROLS`. A control that reports its drop and has no name in `ADJUSTED_KNOB_NAMES` fails there.
- A preset shared across connections keeps every value, and each connection shows only what it can apply.

## Alternatives rejected

- Show an unsupported control with a marker or a "not honored" list: the owner ruled it confuses users. The Word lists note above is the one carve-out, ruled for D358.
- Disable an unsupported control in place: a disabled control still says the setting exists for this model.
- Gate each funnel reader on the descriptor, or filter its warnings: a reader that is missed acts on a value the user cannot see.
