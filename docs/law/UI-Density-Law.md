---
kind: law
status: active
updated: 2026-12-02
---

# UI density law — the assignment law for the token scales

> Scope: visual density and the token ramps in `packages/ui/src` + `packages/client/src`. Not IA, not color (D71 owns palettes), not motion. Section numbers are stable because code comments and design decisions cite them.

D333 retires the custom static density gate and its reviewed-grant framework. The visual rules remain product law, but no custom static checker enforces them.

## 1. Why this law exists

The token scales exist, but nothing states which surface class uses which step. Without an assignment, a feature picks by taste and converges on the loosest, boxiest option. Three habits recur:

| habit | what it looks like |
| - | - |
| box-in-box chrome stacking | a bordered/rounded card inside a bordered/rounded card inside a panel |
| form primitives building instrument surfaces | an instrument pane composed from settings-row / `Card` airiness |
| uniform visual weight | nothing recedes, so everything competes |

This law follows the 8pt grid with a 4pt sub-grid (4pt inside a component, 8pt between components, a non-linear widening scale) and a named shape scale with a per-component-class assignment.

## 2. The scales

### 2.1 Radius — every step is assigned

`--radius-card` is NOT the default; it is the ELEVATED-only step (D6).

| step | value | the only legal consumers |
| - | - | - |
| `--radius-inset` | 0.25rem / 4px | sub-control marks INSIDE a component: keycap, qty badge, segment tick, ghost socket, swatch |
| `--radius-control` | 0.375rem / 6px | anything you operate: button, input, tab cell, item cell, icon button, menu item |
| `--radius-base` | 0.5rem / 8px | grouped content INSIDE a surface: instrument card, portrait, selected list row |
| `--radius-card` | 0.625rem / 10px | ELEVATED / floating islands ONLY: modal, popover, drawer, toast, composer, chat bubble, top-level form group |
| `--radius-full` | pill | chips, badges, avatars, pills, orbs |

### 2.2 Spacing — six steps, assigned per nesting level

| step | value | intent |
| - | - | - |
| `--spacing-tight` | 0.25rem / 4px | atom gaps INSIDE an island: label↔bar, glyph↔text, value↔caption |
| `--spacing-field` | 0.375rem / 6px | related controls within one field group |
| `--spacing-row` | 0.5rem / 8px | between rows / island inner padding at instrument tier |
| `--spacing-block` | 0.75rem / 12px | between blocks / surface inset |
| `--spacing-section` | 1.5rem / 24px | between sections |
| `--spacing-gutter` | 2rem / 32px | page/region gutters |

**Do NOT re-tune `--spacing-field` to 4px "to fix the grid"** (D3): with `tight` present, 6px is the deliberate 2pt sub-step between 4 and 8.

Every prop that pads an inline side at `block` and `section` holds against the viewport at enlarged text, so a phone keeps its width for the text: `padding`, `paddingInline`, `paddingInlineStart` and `paddingInlineEnd`. They write `--spacing-inset-block` and `--spacing-inset-section`: the step, capped at a share of the screen and never below its value at the default size. The block axis keeps the step. A `section` reach and scroll inset cross the same held inset, and the shell's narrow content pane steps down to the held block inset. The narrow-pane props do not hold. The nested indent holds through `--spacing-indent`, whose rule lives in its description in [tokens.json](../../packages/ui/src/tokens/tokens.json).

### 2.3 Type — the closed `voice` axis

The type sizes are correct and are NOT re-derived (D4 — no measured defect, and a re-derivation churns every surface).

Every authored font size is a `--text-*` step. The root font size is `calc(100% * var(--appearance-font-scale))`, so each rem step follows the user's font-scale setting; a raw length, a keyword, a percentage or a viewport unit does not. Two exceptions: the Avatar fallback's initials (`text.art-initial`), which their container sizes, and reading prose, which multiplies a `--text-*` step by its `--appearance-reading-*-scale`. The Stylelint `font-size` allow-list, the ESLint arbitrary-text pattern and `RAW_FONT_SIZE_SYNTAX` in `eslint.config.ts`, and `tests/client/features/app-shell/type-ramp-census.suite.ct.tsx` check this rule; `orb/font-scale-on-root` keeps the root scaler on `:root` alone, and `orb/no-arbitrary-apply` refuses an arbitrary value through `@apply`.

The defect was the KNOB SPACE: `size` (7) × `weight` (4) × `tone` (6) × `transform` (2) = 336 legal combinations, chosen per call site by taste — the mechanism by which nothing recedes. The seven size steps are the semantic `--text-*` steps the voice grammar draws from (`display`, `headline`, `title`, `body`, `label`, `micro`, `code`); the group's three further entries (`field`, `field-dense`, `code-field`) postdate the knob and ride the iOS focus-zoom rulings. **The law is one CLOSED `voice` axis.** `size`/`weight`/`transform` are `@orb/ui`-INTERNAL; a feature passes `voice`, plus the meaning axes listed below.

The founding grammar — a surface's copy is one of four things:

| voice | means |
| - | - |
| `kicker` | a section's NAME; never a datum. Paired with `<Section kicker>`'s hairline rule, it is the CD1 replacement for a box |
| `label` | the name of ONE datum |
| `datum` | the value — a count, a timer, a numeric readout (tabular figures, so they do not jitter as they tick) |
| `gloss` | the quiet explanatory second line |

**The tuple in `packages/ui/src/primitives/text/variants.ts` is the truth, not a list here** — the axis has grown past four (the content voice, the display voices, the receded twins, the decorative monogram), and a doc table of entries rots the day a voice lands. Each entry's meaning and its discriminator live beside its class string in that file.

**Adding a voice is a RULING, not a convenience.** A new entry enters only with a stated discriminator against its NEAREST existing neighbour — which axis differs (step · face · tabularity · ink · weight · tracking) and why the neighbour's entry is wrong for the case. A voice that resolves to an existing entry's class set is a rename, not a voice. The failure this prevents is real and recurring: a feature one axis short of an existing voice spells `size`/`weight` through `className` instead, which bypasses the semantic voice contract.

`datum` is the body face with tabular figures at the gloss step, in the foreground ink (D5). Machine text you read or copy (an id, a payload, a tool name) takes `code`, never `datum`. A report's one-sentence outcome over the details it summarises takes `lead`, the body step at semibold.

Beside the voice, a feature passes these Text axes, by owner ruling:

- `tone` is colour by meaning, one of the D336 tones in the `TONES` tuple of `packages/ui/src/tokens/index.ts`. It paints the tone's `text` role. `text-info` is a tone, never a voice.
- `ink` names an ink that is not a tone: `muted`, `foreground` (full ink on a quiet voice), `accolade`, the transcript inks `speaker`, `dialogue` and `narration`, `prose` (the reading ink), `toneForeground` (a mark on the enclosing tone's fill) and `inherit` (text inside a filled control). The prop types make `ink` and a non-neutral `tone` exclusive.
- The maps are `TONE_TEXT` and `INKS` in `packages/ui/src/lib/tone-ink.ts`, shared with `Icon`, `WeaveGlyph`, `WebSpinner` and the fill-less Button styles.
- `strike` draws a line-through (a cancelled quest, a disabled section).
- `truncate` clips one line with an ellipsis. A flex child that must give way beside a sibling still adds its own `min-inline-0`.
- `hiddenAt` (the `HIDDEN_AT` table in `packages/ui/src/lib/pointer-visibility.ts`: a pointer class, `always`, `empty`, `print`, a stacked dialog, a container step) and `srOnlyAt` (`coarse`) say when the text leaves layout (§4.3).
- `italic` sets words that are not spoken (a character's thought); `selectAll` makes copyable machine text select whole; `pulse` breathes a working mark, motion-safe only; `hoverCue` (`lift`, `nudge`) is the cue a quiet part gives while its `group` control is hovered.
- `halo` keeps a wordmark readable over live art through the theme-derived shadow recipe. The Avatar fallback sizes its initials to the box it stands in (`text.art-initial`).

`receded` dims the whole element to the `opacity.receded` token (`opacity-receded`), on Text, Icon, Row, Stack and ListRow. It replaces hand-spelled `opacity-50`, `opacity-60` and a `/60` muted ink with one step, so an archived row and a secondary glyph recede alike.

The other opacity steps name what the element is and are spelled only by `@orb/ui` recipes and stylesheets, never by a feature: `opacity-disabled` (a control, label or item that cannot be used), `opacity-dragging` (an item held by a drag), `opacity-loading` (a surface waiting on its own work), `opacity-hover` (the dim a quiet tap target gives under the pointer), `opacity-faint` (chrome that only hints at itself), `opacity-quiet` (a resting caption a step quieter that still reads as body text), `opacity-resting` (the mark of a control that is off), `opacity-muted-seat` (a character-bar seat behind its siblings, its initials kept at the 4.5:1 text floor), `opacity-held` (an animating mark held in its drawn pose under reduced motion) and `opacity-grain` (the surface grain film). A neutral colour never takes an opacity modifier (`bg-foreground/45`, `text-muted-foreground/60`): a recipe paints an opaque role or colour token, or an element opacity step. The `opacity` group in `packages/ui/src/tokens/tokens.json` is the truth. No step is a number, and an animation keyframe waypoint stays a literal.

The `code` voice is Geist Mono at the code step in the foreground ink, for machine text you read or copy: ids, hashes, keys, addresses. `numeric` (tabular figures) is a modifier for a composite that sets its own step, such as `TrackerValue`; a feature readout takes a voice.

### 2.4 Ramps

- Derive ramp values from this law: touch floors, density, reading measure, integer line boxes and the type hierarchy. Change a law-pinned value only with its reason, a stronger standard, its visible effect and the matching law edit.
- Semantic dimension tokens alias a step of their own primitive ramp; structural geometry keeps its documented exceptions. A sum across ramps is one such exception, as is the difference of two steps of one ramp, and each lives in `orb.cssValues` with its provenance: `--size-control-clearance` is the room kept clear of a floating control (the `control-sm` box and one `row` step), `--dimension-room-flank` is the inline room the plugin column and its gap take (the transcript and the composer both keep it clear), `--dimension-room-flank-fit` is the room width that seats the column beside the reading floor, and `--size-room-island-inset-narrow` is the side padding a room island keeps at a narrow width (the `field` step less the `tight` step). The room steps the composer in by the avatar reach to meet the transcript's rows, and the island gives up the `tight` step from its own padding so what it holds keeps its place. None is a spacing step. A value that reads a density step resolves at the element that declares it, so `packages/ui/tokens.build.ts` declares each such entry again under `[data-density]`, read off its value, and the formula keeps its one home in `orb.cssValues`. Primitive variables stay private. Semantic variables are served whether or not a utility uses them.
- Name space, size and leading steps by their integer px at the 16px root. Radius and type steps are ordinal. A value never changes under a stable px name.
- Border and ring weight is one ordinal ramp, `--border-width-*`: `default`, `hairline`, `control`, `rule`, `heavy`. `default` backs every plain `border`, `border-s`, `divide-*` and `ring` through `--default-border-width` and `--default-ring-width`, and `control` aliases it. A heavier edge is a named step (`border-s-rule`, `ring-(length:--border-width-rule)`); a numeric width (`border-2`, `ring-2`) is never written. The two `--default-*` variables are Tailwind's compile-time defaults, private to the build; an owner retunes `--border-width-default`. A focus ring takes its weight from `--border-width-rule` (`ring-` and `outline-`) and its offset from `--focus-ring-offset`; a numeric `ring-offset-*` or `outline-*` width is never written, and a ring that must stay inside its own box is inset. The step is not named `accent`, because `border-accent` reads the accent colour.
- Reset the governed Tailwind namespaces. Retained lint owns class vocabulary, arbitrary values, inline dimensions and built class strings.
- Rename a token, utility or primitive choice and migrate its consumers in one change. Add no compatibility alias and no unused condition.
- Tokens hold one condition vocabulary. A condition names a layout fact, a capability or a preference, never a device class. Tokens own the queries and the generated `MEDIA_QUERIES`.
- Fix generator output at the generator. Never widen a lint exception for invalid generated bytes.

## 3. The tier map

**Top axis: `instrument` vs `form`.**

- **instrument** — read-mostly, glanceable, many data per cm². You SCAN it. Density is the feature; chrome is subtracted until only the data is left.
- **form** — write-mostly, one decision per row, airy. You OPERATE it. Chrome carries grouping and affordance.

A surface has exactly ONE tier. A `form` island inside an `instrument` surface is legal and common (an inline-edit popover), and the reverse is too (a readout inside a settings pane) — it is a nested `<Surface tier="form">`. **Nesting a Surface inside a Surface of the SAME tier is RED** (it means someone wrapped for no reason).

### 3.1 Surface class → tier → steps

| surface class | tier | surface inset | between blocks | island pad | atom gap | island radius | islands carry border+bg? |
| - | - | - | - | - | - | - | - |
| CONTEXT panel viewport (rpg tabs, meta tabs) | instrument | `p-block` | `gap-row` | `p-row` | `gap-tight` | `rounded-base` | only interactive cells |
| LIST panes (collection rows) | instrument | `p-field` | `gap-tight` | `p-row` | `gap-field` | `rounded-control` | no — selection is a bg tint, not a box |
| chat transcript | instrument | `p-block` | `gap-row` | `p-block` (bubble) | `gap-field` | `rounded-card` (the bubble IS the elevated island) | yes — one box, never nested |
| composer | instrument | `p-row` | `gap-field` | `p-row` | `gap-field` | `rounded-card` | yes — it floats |
| settings panes | form | `p-section` | `gap-section` | `p-block` | `gap-row` | `rounded-card` (group card only) | group card yes; a setting row never |
| entity editors (character / preset / world-info) | form | `p-section` | `gap-section` | `p-block` | `gap-row` | `rounded-card` | group card only |
| modals / dialogs / popovers / drawers | form | `p-block` | `gap-block` | `p-block` | `gap-row` | `rounded-card` | yes — they float by definition |
| library grid cards | form | `p-block` | `gap-block` | `p-block` | `gap-field` | `rounded-card` | yes — a grid cell IS an interactive island |
| toolbars / chrome rows / strips | instrument | `px-block` | `gap-row` | — | `gap-field` | `rounded-control` (cells) | no |

Every body a CONTEXT tab registers draws `ContextTabBody` (`packages/client/src/components/context-tab-body.tsx`) at its root on every branch it returns, so its loading, failure and gone states take the inset its settled state does. Its `kind` names the body's rhythm. The `context-tab` cohort of `pnpm ui-facts` lists each registered body with the kinds its branches draw, and a branch with any other root is hand-built, its defect.

### 3.2 The chrome diet — three rules

- **CD1 — border + radius + background is reserved for INTERACTIVE ISLANDS and ELEVATED surfaces.** A read-only grouping gets a `kicker` (caps label + hairline rule) and nothing else. If you cannot click it, drag it or select it, and it does not float above the page, it is not a box.
- **CD2 — one box deep, maximum.** A bordered/rounded/filled element whose ancestor is also bordered/rounded/filled is RED. Alignment and separation INSIDE a box are done with hairlines (`border-t` on siblings) and gaps, never a nested card.
- **CD3 — one focal element per surface.** Exactly one element per surface may carry accent fill, glow, or elevated shadow at rest. The visual twin of the one-focal-Button-per-region rule: everything around the focal is deliberately quiet so it stays the one bold thing.

### 3.3 Empty states by region

A pane and a Home hearth tile draw `EmptyState` with its action (`client-architecture-state-and-gates.md` §11, the three-states law). A Home shelf tile states its empty state at shelf weight: a label line, its doors and a gloss, flush to the shelf's edge. The shelf is a companion column of one-line blocks, and a centred island there is the only centred block on the page and spends the largest title step on the emptiest sentence. `HOME_TILE_REGIONS` in `packages/client/src/state/home-tile-contracts.ts` lists the regions.

## 4. Mechanism — impossible by construction

Features cannot express the wrong thing because they never express spacing or radius at all (the D294 pattern). Three moving parts.

### 4.1 The tier attribute — ONE writer

`<Surface tier="instrument" | "form">` (`packages/ui/src/layout/surface.tsx`) is the ONLY code in the repo that writes `data-surface-tier`. It renders a containment-neutral wrapper — it does not duplicate `<Container>`'s `container-type`, it composes with it.

**An attribute, not a prop or a context**: `orb/no-layout-context-props` bans the layout-context PROPS listed in `tooling/src/eslint/ui-feature-policy.ts` (`compact`, `inDrawer` among them), and `UI-Architecture-and-Layout.md` §4 states density is the `data-*` attribute axis. This tier is the SURFACE-CLASS axis; the `data-density="comfortable|compact"` USER-PREF axis is orthogonal and untouched (D9).

### 4.2 The tier stylesheet — the map made executable

`packages/ui/src/styles/tiers.css` maps slots to token steps in the `ui` layer, after `utilities`. Each surface supplies inherited tier properties.

```css
[data-surface-tier] [data-slot="card-root"] {
  padding: var(--orb-tier-island-pad);
  border-radius: var(--orb-tier-island-radius);
}
```

Two properties make it a SEAL rather than a suggestion:

1. **Layer order decides the override.** The declared `ui` layer follows `utilities`, so tier rules override primitive utility defaults. Nested surfaces supply their nearest inherited tier values.
2. **`data-slot` already exists** on every primitive, so the map needs no new plumbing.

Check the rendered value with `getComputedStyle(...)` against the document-resolved custom property, never a hardcoded px (§5.3).

### 4.3 Primitive API deltas the law forced

The per-primitive delta detail lives in [UI-Density-Law-primitive-deltas.md](UI-Density-Law-primitive-deltas.md), split out by the owner's cap ruling: this doc carries the assignment law, and the deltas load on demand against it. An unqualified §-number in that file belongs here.

## 5. Enforcement

### 5.1 Static enforcement status

The surface census (`tests/client/features/app-shell/surface-census.suite.ct.tsx`) mounts every registered section, modal and settings group. It refuses a `Surface` inside a `Surface` of the same tier (§3), a boxed `Card` inside a boxed `Card` (CD2), and a second visible primary control in one region (the rendered form of CD3). It does not judge whether a grouping is read-only (CD1) or count accent fills on elements other than the primary button; those stay review work.

### 5.2 Grant policy

D333 ends custom density allowlists and waiver markers. No custom static checker enforces these visual rules.

### 5.3 Computed-value CT assertions

The five assertions and the one-mount rule are in [ui-platform-rulings.md](ui-platform-rulings.md) §8.6.

## 6. Extending the map

Adding a surface class, a step, or a voice touches a fixed set. Land them together or the addition is half-registered.

| you are adding | coupled sites |
| - | - |
| a surface class row (§3.1) | the §3.1 row · the `tiers.css` rules for its slots · the surface's `<Surface tier>` call site · a §5.3 CT case if the class introduces a new slot |
| a token step (§2.1/§2.2) | `packages/ui/src/tokens/tokens.json` (with its `$description` stating the assignment) · `pnpm --filter @orb/ui tokens:build` (`packages/ui/src/styles/theme.css` and `packages/ui/src/tokens/index.ts` are GENERATED) · the §2 table · the primitive variant union that exposes it. **A dead/unused token is a build error** |
| a `voice` entry (§2.3) | `packages/ui/src/primitives/text/variants.ts` (the tuple IS the truth) with the discriminator stated beside the class string · the §2.3 discriminator rule, NOT a new doc row · state the product discriminator beside the voice entry |
| a `data-slot` the map keys on | the primitive that EMITS it · the `tiers.css` rule |

A sweep stage that converts call sites ends with a `ux-reviewer` pass against the surface, and its P0-P2 findings are fixed before the stage closes. P3 findings are filed, not fixed in the stage. ux-reviewer is the polish authority here, not an advisory.

## 7. Ruled decisions (owner, standing)

| # | decision | ruling |
| - | - | - |
| D1 | instrument island padding: `row` (8px) or `field` (6px) | `row` — the approved mocks measure 8px vertical |
| D2 | add `--spacing-tight` (4px), or round the 3–5px cases up to `field` | ADD it — 4px is the 4pt-grid floor and the instrument internals live in that band |
| D3 | `--spacing-field` = 6px is off the 4pt grid; retune to 4px? | LEAVE it — with `tight` present it is the deliberate 2pt sub-step |
| D4 | re-derive the type scale on a 1.2 minor-third ratio | NO — no measured defect; a re-derivation churns every surface for aesthetics |
| D5 | the `datum` voice's face, figures and step | the body face with tabular figures at the gloss step, in the foreground ink; machine text takes the `code` voice |
| D6 | demote `rounded-card` to ELEVATED-only | YES — the single highest-leverage line in this law, and the biggest visible change |
| D7 | retire `Card.padding` (a breaking primitive API change) | RETIRE — a surviving prop is a surviving escape hatch |
| D8 | two tiers, or a third `gallery` tier for library grids | TWO — library grids map cleanly onto `form` |
| D9 | keep the user-pref `data-density="comfortable\|compact"` axis alongside tiers | KEEP, orthogonal |
| D10 | the exact instrument paddings in §3.1 are taste-level | ship the table; tune from a `ux-reviewer` pass, never in the abstract |
| D11 | preset editor's compressed type ramp (10.5/13/15/16px, ratio 1.524:1) — accept and record, or widen a step | ACCEPT AND RECORD — a dense `form` may run a compressed size ramp (≥1.5:1 across its body sizes) when grouping is carried by the `kicker` voice + `Section` rules, not by size. The ramp's four steps are the ratified type-token values in `packages/ui/src/tokens/tokens.json`, and each voice's step-and-weight recipe is its entry in `packages/ui/src/primitives/text/variants.ts` — the tuple is the truth, never a doc copy; the census that originally measured this surface pinned a commit no ref carries, so re-measure the rendered preset page before quoting counts. Judge hierarchy through semantic roles, governed voices and rendered review. |

## 8. Platform and system rulings

The platform and system rulings (§8.1 styling, §8.2 fonts and text scale, §8.3 appearance preferences, §8.4 browser floor and platform CSS, §8.5 evidence) live in [ui-platform-rulings.md](ui-platform-rulings.md).
