---
kind: law
status: active
updated: 2026-11-09
---

# Integer line boxes — the crispness doctrine (Law 1: the crisp type scale; Laws 2-4: §9-§12)

Every line box the app produces must be a whole CSS pixel at every font scale, on every device and
orientation. This document defines the type and leading scale for integer line boxes (Law 1) and three related visual rules for transforms and promoted layers (Laws 2-4, §9-§12). D333 ends custom static enforcement and proof-marker requirements.

## 1. Integer line boxes

A line box must resolve to a whole CSS pixel at every font scale. A fractional line box shifts every
following baseline off the device-pixel grid.

Crispness requires integer LINE BOXES, not integer font sizes: a fractional glyph size rasterizes
fine, and a size may stay fractional as long as its paired leading resolves to an integer box. No
font size in the approved type hierarchy (24/20/16/15/13/10.5px) moves for this law.

## 2. Multipliers that touch line boxes

Every multiplier that touches a line box, re-derived from the tree:

1. **`--appearance-font-scale`** — `packages/ui/src/styles/primitives.css` `:root { font-size: calc(100% *
   var(--appearance-font-scale)) }`, a registered number from the client appearance channel; a continuous slider, min 0.8 / max 1.5 (`FONT_SCALE`, `packages/kit/src/font-scale/index.ts`) / step 0.05
   (`packages/client/src/features/app-shell/lib/appearance-bounds.ts`, contract clamp
   `appearanceSettingsSchema` in `packages/contracts/src/settings/appearance.ts`), tested: the projection at scale 1.25
   (test "the pre-navigation hint projects only the manifest's first-frame Appearance axes" in `tests/tooling/floor/appearance/appearance.test.ts`); the default scale rides the schema
   (`appearanceSettingsSchema`). 12 of its 15 stops produce a non-integer root
   (16×0.85 = 13.6px), so it stays continuous and needs the `round()` guard (§3b).
2. **Density** — spacing only (`tiers.css` density blocks map the four `--spacing-*` vars); density
   never touches type. No constraint.
3. **The tier map** — remaps slot type between existing pairings (label↔body, promoted title); it is
   a pairing selector, not a multiplier. Covered by making every pairing integer.
4. **Reading knobs** (`readingLineHeight` 1.2–2.2 continuous, `readingBodyScale`/`NameScale`
   0.8–1.6) — chat reading surface only (`packages/client/src/styles/globals.css`
   `line-height: var(--appearance-reading-line-height)` on message prose). A user-authored continuous
   multiplier on a user-editable surface is a declared residual (Law 4's honest limit), carried as
   a declared product exception (§11). Guarding the reading surface is a separate client-globals
   change.
5. The 16px rem root. Browser zoom and DPR are Law 4's territory (§11).

**Every `--spacing-*` and `--size-*` token carries `orb.output: snapped`**, so each emits `round(up, <rem>, 1px)`
and resolves to a whole CSS pixel at every stop of the slider. Every one aliases a `primitive.space` or
`primitive.size` step, and every step is named by its integer px at the 16px root
(`packages/ui/src/tokens/tokens.json`; `token-contract.ts` refuses a non-integer step), so `up` is the
identity at scale 1 and the guard moves no shipped pixel. **The fine
override is guarded too** — a `@media (pointer: fine)` override replaces the `@theme` value, so
guarding only the base value would leave the guard off on the pointer most sessions use.

**The guard makes each LENGTH whole, never the DIFFERENCE between two of them EVEN.** Any centred
child — `items-center`, `justify-center`, an equal inset — halves `(container − content)`, so when
that difference is ODD the offset lands on a half pixel: crisp at DPR 2 (a whole device pixel),
resampled at DPR 1 and DPR 3.

**The repair, where the content's size is ours to derive:** for a centred child whose size is a
design quantity the token system owns, make it a FUNCTION of the container's guarded lengths instead
of a fourth guarded length. The switch knob is `track-height − 2×border − 2×inset` at the site
(`packages/ui/src/primitives/switch/variants.ts`), so the halved difference is `2×inset` — even by
construction — and the rest landing is exactly `border + inset`, whole at every scale. There is no
knob-size token. `--border-width-control` aliases `--border-width-default` and is not snapped, so `b` below is that width and the table holds only while the default is a whole CSS px (`tests/ui/border-width-family.test.ts` pins it). A fractional default puts the rest offset `b + i` and every `--size-combobox-chip-*` size on a fractional px. Measured at a fine pointer with `--border-width-control` 1px:

| `--appearance-font-scale` | root | inset | knob = track−2b−2i | track | content box | rest offset = b + i | lands |
| - | - | - | - | - | - | - | - |
| 1 | 16px | 6 | 18 | 32 | 30 | 7 | whole px at every DPR |
| 0.875 | 14px | ceil(5.25) = 6 | 14 | 28 | 26 | 7 | whole px at every DPR |
| 1.15 | 18.4px | ceil(6.9) = 7 | 21 | ceil(36.8) = 37 | 35 | 8 | whole px at every DPR |
| 1.25 | 20px | ceil(7.5) = 8 | 22 | 40 | 38 | 9 | whole px at every DPR |

So Law 1's guarantee is: every line BOX and every `--spacing-*` LENGTH is a whole CSS pixel at every
font-scale; at scale 1 both are integers by authorship; and a centred child whose size the token
system derives from its container lands whole at every scale too. **The residual class survives**,
narrowed to where the repair does not reach: a centred child whose size is NOT ours to derive
(intrinsic content, a third-party box, a user-owned continuous multiplier) still halves whatever
difference it happens to produce, and that stays Law 2/3/4 territory — the runtime
`off-grid-transform` / `promoted-layer-offset` rules, not a token this system can retune. An
element's absolute landing depends on its ancestors' offsets too, and that is also Law 2/3/4
runtime territory; only the offset a primitive itself owns is its to fix. Two pins are
not built yet: the tokens index case (every snapped spacing token guarded on both the base value and the
fine override, and integer at the 16px root) and
the switch CT (the four rows above, measured from the rendered boxes,
plus the rest landing in whole DEVICE px at both pointer classes and both rest positions).
Both are unreviewed [restoration register](../plans/restoration-register/design.md) entries
(`legacy-source/ui/tokens/index.test.ts`, `legacy-source/ui/primitives/switch/switch.ct.tsx`).

## 3. The chosen architecture

### 3a. Leadings become px-resolving DIMENSION tokens (fixed line boxes per step)

`leading.*` (except `none`) change from unitless numbers to **rem dimensions authored to integer px
at the 16px root**, emitted through a snapping serialization (§3b). Chosen values — smallest deltas
from the shipped resolved boxes, hierarchy untouched:

| token | authored | box @16 | was | Δ | effective ratio on its voice |
| - | - | - | - | - | - |
| leading.display | 1.875rem | 30px | 30 | 0 | 1.25 on 24px |
| leading.headline | 1.625rem | 26px | 26 | 0 | 1.3 on 20px |
| leading.title | 1.375rem | 22px | 21.6 | +0.4 | 1.375 on 16px |
| leading.body | 1.4375rem | 23px | 23.25 | −0.25 | 1.533 on 15px |
| leading.label | 1rem | 16px | 16.25 | −0.25 | 1.231 on 13px |
| leading.micro (NEW) | 0.8125rem | 13px | 13.125 (tw `leading-tight`) | −0.125 | 1.238 on 10.5px |
| leading.label-relaxed (NEW) | 1.25rem | 20px | 20.15 (label×body) | −0.15 | 1.538 on 13px |
| leading.none | 1 (number, unchanged) | = font | — | 0 | glyph-caption |

WHY fixed boxes and not re-tuned unitless ratios: the live cross-pairings (`text-code
leading-body`, `text-micro leading-body`, `text-micro leading-label`, `text-label leading-body`)
COUPLE the constraints — one unitless body ratio must make 15, 13, AND 10.5px all integer, which
has no solution below 2.0. Fixed rem boxes decouple every pairing (any size under the box is
integer by construction), scale proportionally with `--appearance-font-scale` (rem-denominated, so ratios are
scale-invariant), and match the field precedent (GOV.UK/Material author line-heights as fixed
lengths). The GOV.UK multiple-of-5 rhythm was weighed and rejected: {30, 25, 20, 15} boxes would
move the approved voices by whole pixels; smallest-delta wins (owner hierarchy approvals).

### 3b. The round() guard: `round(up, <rem>, 1px)` in the emitted value

The generated `theme.css` emits every snapped leading as `round(up, 1.4375rem, 1px)` — identity at
scale 1 (authored integer), integer at EVERY `--appearance-font-scale` (the continuous multiplier from §2).
`round()` is the one usable platform primitive (Chromium 117+/FF 118+/Safari 15.4+;
`line-height-step` has zero support). The guard lives in the TOKEN VALUE so every consumer — the
Tailwind `leading-*` utilities, tiers.css's `--orb-tier-*-leading` indirection, `lh`-unit
arithmetic (`.orb-lines-N`) — inherits it from one home.

**The rounding strategy is `up`, not `nearest`.** `round()`'s default `nearest` keeps the box
integer but can shrink it by up to half a pixel while the paired font size scales continuously, so
the resolved ratio can fall below the ratified leading floor (§6's `LEADING_FLOOR` =
`leading.label / text.label` = 16/13 ≈ 1.2308) at scales the authored value cannot see. On the
`reading` appearance preset (`--appearance-font-scale` 1.25, root 20px), `text.micro` resolves to 13.125px
while `round(0.8125rem, 1px)` under `nearest` resolves to 16px — ratio 1.219, below the floor.
`nearest` also breaks `leading.label` on `text.label`, whose authored ratio IS the floor exactly, so
half a pixel of slack in either direction drops below it. `up` never shrinks the box, so the
resolved ratio stays ≥ the authored ratio at every stop of the slider; because the token-arithmetic
check already proves every snapped token is authored integer at the 16px root, `up` is the identity
at the default scale. The only resolved box that moves at scale 1.25 is `leading.micro`, 16px →
17px.

Mechanism: a new `orb.output` role **`snapped`** in the vault contract
(`packages/ui/token-contract.ts` `outputSchema` + a `snapped ⇒ dimension` diagnostic), rendered by
`tokens.build.ts` (`renderPortableToken`) as `round(up, ${amount}${unit}, 1px)`. This is the house
pattern for serialization directives (the `percentage`/`light-dark` precedent) — the design value
stays a portable DTCG dimension; only the CSS serialization is vendor-shaped.

Because `TOKENS[path].value` becomes the CSS string, `packages/ui/src/tokens/index.ts` generation adds a numeric
companion surface for build-time consumers (the `TOKEN_POLARITY_ARMS` precedent — "consumers never
parse the serialization"): `LENGTH_BASE_PX` maps served dimension tokens, including snapped dimensions, to resolved px
at the 16px root (e.g. `"leading.label": 16`).

### 3c. The re-pairing sweep (fix-at-landing; sub-pixel deltas)

Fixed boxes make three classes of site wrong-by-vocabulary; each is re-paired to the box nearest
its CURRENT resolved value:

1. **Tailwind default-scale leadings** (banned by the gate): `leading-tight` on micro voices →
   `leading-micro` (`packages/ui/src/primitives/text/variants.ts` micro/kicker/gloss, `charts/scatter` count).
2. **Cross-pairs whose intent was a ratio:** `text-code leading-body` → `leading-label-relaxed`
   (Text `code` voice, `datumMono`, number-field `inline`); `text-label leading-body` →
   `leading-label-relaxed` (Text `prose` modifier, list-row `subtitleWrap`); `text-micro
   leading-label` → `leading-micro` (series-row detail); `text-micro leading-body` →
   `leading-label` 16px box (highlighted-text `code`, multi-line micro mono, ratio 1.52 ≈ its
   current 1.55).
3. **Bare `text-*` with no leading class** (boxes currently decided by preflight's inherited 1.5 →
   19.5/22.5px, fractional TODAY): each gains its voice's leading
   (`leading-body`/`leading-label`/`leading-label-relaxed`). SVG text classes (`charts/meter`) do not use line-height; the markdown nested-selector inline-code site keeps parent-box semantics.

`tailwind-merge` must learn the two new leading members (`packages/ui/src/lib/class-merge.ts`
`CUSTOM_CLASS_GROUPS.leading`) or a voice override keeps BOTH classes and the winner is stylesheet
order (that file's own warning).

## 4. Rejected alternatives

- **Re-tune unitless ratios only** — no solution exists under the live cross-pairings (§3a); every
  future pairing re-couples the constraints. Rejected on arithmetic.
- **Move font sizes to make ratios integer** — violates the approved 24/20/16/15/13/10.5 hierarchy
  (owner-approved voices, reviewed); still leaves micro coupled. Rejected.
- **Quantize the font-scale slider to quarter steps** ({0.75,1,1.25,1.5}) — guts a 15-stop control
  to 4 stops to avoid a one-line guard, and still leaves spacing fractional at 1.25 (0.375rem×20 =
  7.5px), so it buys less than it costs. Rejected; the guard covers the whole range.
- **`round()` at each consuming declaration** instead of in the token value — N spellings of the
  guard, every new consumer a chance to forget it; the token value is the one home. Rejected.
- **Author leadings in `orb.cssValues`** (the vendor extension) — the value would be spelled twice
  (the dimension for arithmetic, the `round()` string for CSS) with no contract check binding
  them; `orb.output: snapped` keeps one authored value. Rejected.
- **Px-denominated leadings** — would not track `--appearance-font-scale` (root-rem scaling), so text scales
  and boxes don't: overlap at 1.5×. Rejected.
- **A declared pairing table in tokens.json** (`orb.leadingPairs`) reconciled against the tree —
  considered for two-sidedness, but the consuming sites ARE the contract (derive from consuming
  sites, never a hand-list); the pairing census and the blindness check already achieve
  two-sidedness, and the ramp floor derives from the tokens directly (§6). Rejected as decoration.

## 5. Current enforcement

D333 ends custom static line-box certification, whole-corpus checks and exemption markers. The visual rules remain product law; this document does not claim a custom checker enforces them.

## 6. Instrument coherence — ramp.ts stays derived

`tooling/src/ui-audit/lib/ramp.ts` derives `LEADING_FLOOR` from the numeric companion surface, and
the re-derivation §6 demanded has LANDED. The previous spelling `Number(TOKENS["leading.label"].value)`
reads a CSS string (`round(1rem, 1px)`) once `leading.*` values are `snapped` dimensions and returns
NaN; measured, NaN does not silence the rule, it FLOODS it — `checkTightLeading` bails when
`ratio >= LEADING_FLOOR - EPSILON`, every comparison against NaN is false, so the bail never fires and
every qualifying paragraph is filed as `tight-leading` against a floor printed as "NaN".
`tests/tooling/ui-audit/lib/ramp.test.ts` is the tripwire that caught it and keeps it caught.
`ramp.ts` stays ramp-bound exactly as the file's own comment demands ("ours is ramp-bound so
ratified label-voice text stays legal"):

```ts
export const LEADING_FLOOR = LENGTH_BASE_PX["leading.label"] / (Number.parseFloat(TOKENS["text.label"].value) * REM_PX);
```

\= 16/13 ≈ 1.2308 (the smallest ratified pairing ratio; `leading.micro` on micro is 1.2381, above
it). `TEXT_MICRO_PX` and `RAMP_FONT_FACES` are unaffected (their tokens keep numeric/list values).
`LEADING_FLOOR_EPSILON`'s truncation allowance still holds for non-token line-heights the walker
meets (reading surface, inherited ratios) — it must NOT shrink on the strength of integer tokens
alone. `ramp.ts` sits outside this gate's own scope: this edit routed through the orchestrator, not
made by this lane, and it landed in the same era as the `snapped` leading tokens — the tripwire test
above pins the re-derived form.

## 7. Current test source

Legacy rendered cases are in the external source at `/home/inktomi/inktomi-stack/development/orbweaver-legacy-tests-2026-10-21/ui`. They are reference-only and do not run in this repository.

## 8. Scope

D333 does not require rebuilding custom static enforcement or its certification framework.

## 9. Law 2 — rest-state transform identity

At rest, an element must not carry a transform whose raster cannot land on the device-pixel grid. A
resting SCALE resamples every glyph and edge under it for the element's whole life; a resting
TRANSLATION that lands the box between device pixels offsets the same raster. A transform belongs to
MOTION — a state variant or a `@keyframes` stop — never to rest. Law 2 judges translate and scale
only; a rotation is out of scope.

A unity-scale transform whose own translation is a whole number of device pixels lands where its box already was, so the fraction belongs to the layout that placed the box. Law 2 EXCLUDES it as `inheritedLanding`. A translation the walker cannot read as lengths, such as a percentage, stays judged on its landing.

D333 ends custom static transform checks and their certification. The visual rule remains product law; runtime pixels depend on the element box, root font size and device pixel ratio.

## 10. Law 3 — promoted-layer grid alignment

**The law.** `will-change`, 3D-promoted and `backdrop-filter` layers rasterize their subtree ONCE and
composite it, which disables the browser's per-paint baseline snapping. A promoted layer's own offset
is therefore inherited by every glyph and edge inside it, so that offset must be an integer number of
device pixels. Chromium is the one measured exception, below.

**Decision: RUNTIME, with no authorship half at all.** A layer's offset is decided by layout — its
ancestors' box model, the resolved spacing steps, the live root font-size. There is no authored value
to judge, so a gate here would be a wish with a scanRoot. The rule is `promoted-layer-offset` in
ui-audit, whose subject is the promotion ROOT, not the text inside it: that is where the repair
lands, and filing it once against the layer instead of N times against its descendants is what keeps
a single fix from being buried under its own blast radius.

**The three promotion shapes and only those.** `will-change` other than `auto`, a 3D context
(`transform-style: preserve-3d`, or a computed transform that resolves to `matrix3d`), and
`backdrop-filter` (incl. the `-webkit-` alias). A layer that carries `will-change` or a 3D context is
judged under it, whatever else it carries. `filter` was considered and left out: widening the
promotion vocabulary is a separate measurement.

**In Chromium, no promoted layer on the element or an absolute pseudo is judged.** Chromium never resamples such a layer's glyphs. It paints a `backdrop-filter` layer's fractional offset into the layer's content, so an integer landing changes no pixel. It snaps a `will-change` or 3D layer to the device-pixel grid: the glyphs stay crisp and the layer sits less than one device pixel from layout, which no reader can see. Law 3 protects crisp text, so neither is a defect.

A pixel probe measures both, with GPU raster and with software raster, at DPR 1, 1.25 and 2. It compares the promoted render at the integer landing against the fractional landing row by row and column by column, with the unpromoted twin as the reference. It covers a fractional x, a fractional y and a fractional line box inside the layer.

- `backdrop-filter` on the element, an absolute `::before` and an absolute `::after`, on boxes of an integer and of a fractional device-pixel size: no carrier changes a row or column that its twin leaves unchanged.
- `will-change` (`transform`, `opacity`), `translateZ(0)` and `preserve-3d` on the element, and `will-change: transform` and `translateZ(0)` on an absolute `::before`: no carrier changes a row that its twin leaves unchanged. The fractional render is the integer render moved by whole device pixels, or the twin's own pixels. A pseudo layer that snaps where its twin moves a fraction changes at most a few edge columns.
- A render moved by a fractional transform is the positive control. It changes rows and columns its twin leaves unchanged at every DPR, in both rasters.

In Chromium such a layer is EXCLUDED `compositedWithoutResample`, and text inside it is excluded the same way (§11). An absolute pseudo whose host is not its containing block has no box the walker can derive, so it is WITHHELD `pseudoBoxUnmeasurable`. Node passes the engine of the browser it launched into the walker; the walker never infers it from the page or a project name.

**An in-flow pseudo carrying `backdrop-filter` is withheld, not excluded.** Its backdrop edge row changes with the landing when its box has a fractional device-pixel size, in both rasters. The walker cannot derive an in-flow pseudo's box, so it is WITHHELD `pseudoBoxUnmeasurable`, as every in-flow pseudo is.

**Every other engine judges every promoted layer.** WebKit is unmeasured for this ruling: headless Playwright WebKit on Linux paints no backdrop blur at all, so the probe's filter control reads zero there, and it is not the Safari the floor ships to. WebKit walks keep judging `backdrop-filter`, `will-change` and 3D layers until a real Safari raster is measured.

## 11. Law 4 — the runtime off-grid-text backstop

**The law.** Text painted inside a promotion context lands wherever its layer landed. Law 1 fixes
the arithmetic that produces most fractional line boxes; this backstop catches what arithmetic
cannot reach: a horizontal offset a promoted layer introduces at layout time, not a line-box height.

**Decision: RUNTIME.** Same reason as Law 3, plus one more: this backstop must fire on ANY surface
at ANY scale, including scales no authored value can be checked against (most of the `--appearance-font-scale`
slider's stops produce a non-integer root).

**Population semantics** (is the contract):

| reason | disposition | why |
| - | - | - |
| no promoting ancestor | EXCLUDED `snapped` | the browser re-snaps that baseline every paint — a measurement proving INAPPLICABILITY, so the verdict survives |
| in Chromium, inside any promoting ancestor | EXCLUDED `compositedWithoutResample` | Chromium never resamples the layer's glyphs (§10) — inapplicability, so the verdict survives; other engines judge it |
| inside the reading surface | EXCLUDED `readingSurface` | the typed mirror of the product exception in §2 |
| non-finite rect / unusable DPR | WITHHELD `unmeasurable` | the instrument could not judge — fails loud, never a clean pass |
| off the grid only where its judged layer put it | COLLAPSED `promotedLayer` | the layer's own `promoted-layer-offset` row files that fraction (§10); text with an offset of its own inside the layer still fires |

D333 ends custom static waiver markers. The reading surface remains a product exception because its user-owned continuous multiplier intentionally permits fractional line boxes.

**The DPR matrix.** Every fraction is normalized to DEVICE pixels IN THE PAGE
(`value * devicePixelRatio - round(value * devicePixelRatio)`), which is what makes one Node-side
epsilon correct at every DPR value: a CSS half-pixel is a real off-grid landing at DPR 1 and a
perfectly crisp one at DPR 2. `design-audit` has no `--dpr` flag and does not add one; the
1 / 1.25 / 2 DPR values are taken by a scratch playwright probe that sets `deviceScaleFactor` per
DPR value, and pinned permanently in `tests/tooling/ui-audit/lib/checks-grid.test.ts`.

## 12. Laws 2–4

D333 retires custom gate authoring and checker certification. The laws above state the product behavior; they do not claim blanket custom static enforcement.
