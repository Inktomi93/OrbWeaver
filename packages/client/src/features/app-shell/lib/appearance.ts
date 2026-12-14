// THE WALLPAPER SCRIM IS DERIVED, NOT CHOSEN. `theme-background-layer.tsx` calls the scrim "mandatory …
// non-negotiable for text legibility", so the dim is the smallest one that keeps the transcript's reading contrast,
// and no control moves it (measured on a bright landscape plate: its worst backdrop over the bright band read
// Y 0.0874 at dim 0 vs Y 0.0476 at 0.45 — the measurement is the evidence for the value).
//
// WHY A DIM AND NOT A HEAVIER PLATE. D144(d) and its rider rule the other arm OUT: "Inks are guaranteed vs their
// BASE, not worst-case art pixels — closing that would move the sacred dark rooms (owner-adjacent, refused)", and
// the dark plate's alpha is pinned at 0.65 because closing the same hole there needs 0.86. That ruling holds here:
// `readingPlateAlpha` solves the plate against the worst LEGAL art, and the worst legal art is scrimmed art, so the
// guarantee lands without a pixel of the plate moving.
//
// THE NUMBER. Composite (worst legal art → `--color-backdrop` at `0.6 × dim` → `--color-reading-plate` at its
// palette alpha) and solve for the smallest dim at which each shipped palette's prose inks clear AA 4.5:1. Binding
// constraint: mocha `narration` over WHITE art at 0.442 (hearth narration 0.384, mocha dialogue 0.107); the light
// palette passes at every dim on both extremes. `speaker` (the accent ink) is NOT in the guaranteed set: it needs
// dim 0.714, which is the same sacred-room move D144(d) refuses.
/** The wallpaper scrim's opacity: the contrast floor above, the one value every background layer paints. */
export const BACKGROUND_SCRIM_DIM = 0.45;
