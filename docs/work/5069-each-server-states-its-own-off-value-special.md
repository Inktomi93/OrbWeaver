---
kind: work
status: doing
updated: 2026-12-07
priority: P2
challenge: A
scores: 2,2,2,2,2
area: inference
lane: wt/agent-a244a28f9aa981d65
plan: custom-endpoints
---

# Each server states its own off value, special values and value format per sampler

## What

Give each knob in `SAMPLER_KNOBS` a per-server record:

- accepted;
- range;
- off value;
- special values with their meaning;
- wire name;
- value format;
- scale factor;
- count limit for list values.

Built-in rows fill the record from each server's source, cited as the curated rows already cite. The planner translates the preset's one meaning into the server's spelling. A Custom connection shows the records as a grid generated from `SAMPLER_KNOBS`.

SillyTavern's text completion settings hold this same per-backend knowledge as if-chains (checkout `~/inktomi-stack/SillyTavern` at c96a1d0c6, `public/scripts/textgen-settings.js`). Use it as the starting inventory, and confirm each value against the server's own source:

- Top-k off is `-1` on vLLM, Aphrodite and InfermaticAI, and `0` elsewhere (`:921-937`, `:963`).
- `dry_sequence_breakers` is stored as a JSON string. Only KoboldCpp and Mancer get it parsed to a list (`:1758-1781`); the rest get the string (`:1634`).
- Mancer scales `epsilon_cutoff` and `eta_cutoff` by 1/1000 and renames the dynatemp keys (`:1771-1779`).
- Aphrodite disallows mirostat mode 1 (`:922`).
- HuggingFace clamps `top_p` below 1 and keeps at most four stop strings (`:1765-1768`).

Owner (deja:61275a0a-0c69-4e70-a7df-96caa953232b): "what about situations where samplers need specific things like look at dry and the dry circuit breakers and how rep pen defaults mean different things", and "does the ideas from the sillytavern sampler stuff extensions help?"

## Why

Ranges alone cannot say that top-k off is `0` on one server and `-1` on another, or that a penalty window of `-1` means the whole context, so a preset value can mean something else, or be refused, on another server.

## Done when

**Off values.** The planner omits the field when the server's default is already off. It sends that server's off spelling only when the server's default is on.

**Translation.** These cases go red when the translation is removed:

- a preset's top-k off reaches each of two servers in that server's own spelling;
- a whole-context penalty window reaches each of two servers in that server's own spelling.

**Clamping.**

- A preset value outside the server's hard range is clamped.
- The turn carries a warning that names the knob and the clamped value.

**Range.** Each record keeps the server's hard range apart from a suggested slider range.

**Editing from the preset slider.** The slider shows "sent as `<name>`" for the Chat connection. Editing that name or the range from the slider saves it on the connection, labelled with the connection's name, and leaves the preset unchanged.

**New knobs.** Adding a knob to `SAMPLER_KNOBS` adds its grid row with no UI change.

## Evidence

Filled at landing: what ran and where its output is.
