---
kind: law
status: active
updated: 2026-12-11
---

# The Base UI anatomy ledger (every part: exposed · sealed-away · n/a)

Split out of `ui-package-design.md` §14 by the owner's cap ruling: the design doc carries the rules and
this ledger is consulted against them, so each fits its cap with room to spare. An unqualified
§-number below belongs to `ui-package-design.md`.

**Standing law from the Base UI 1.7 alignment pass.** Base UI is the foundation of every
interactive surface, so `@orb/ui` carries ZERO accidental narrowness: every part Base UI ships is
either reachable through the seal or sealed away here WITH A REASON. Rows are keyed on the verbatim
`<Namespace>.<Part>` string from the component's own `index.parts.d.ts` export alias.
**A new part on a version bump is a ROW, not a shrug:** add it with a disposition. Review enforces
this; no gate reads the table.

Dispositions: **exposed** = reachable from a consumer (rendered by the seal, or exported as its own
part) · **sealed-away** = deliberately not reachable, reason stated · **n/a** = not anatomy (a type
alias, a hook, a handle factory covered elsewhere) or meaningless under a structural decision we made.

`Accordion` · `AlertDialog` · `Avatar` · `Checkbox` · `Collapsible` · `Dialog` · `Drawer` ·
`Fieldset` · `NumberField` · `ScrollArea` · `Select` · `Slider` · `Switch` · `Tabs` · `Menu` ·
`Popover` · `Tooltip` · `Toolbar` expose their FULL part list; only their exceptions are tabled below.
`Button` · `Input` · `Separator` · `Toggle` · `ToggleGroup` · `RadioGroup` are single-export
components with no part list.

| Part | Disposition | Why |
| - | - | - |
| `Autocomplete.Value` | sealed-away | The seal's value IS the input's text (`value`/`onValueChange` on the Root); a separate Value display element has nothing to show that the input isn't already showing. |
| `Autocomplete.Trigger` | sealed-away | This seal opens on focus/typing, not on a chevron press — a trigger button beside a text input reads as a Select and invites the wrong primitive (R4). Pick `Select` for a button-opened fixed list. |
| `Autocomplete.Icon` | sealed-away | Pairs with `Trigger` (the chevron inside it); meaningless without one. |
| `Autocomplete.Backdrop` | sealed-away | A suggestion popup is non-modal by design — it must not dim or `aria-hidden` the form it sits in. The `inline` mode exists for the case where even an overlay is too much; a backdrop is the opposite direction. |
| `Autocomplete.Row` | sealed-away | Grid/column item layout. This seal's items are plain display strings (one line each) — a row wrapper has nothing to lay out. |
| `Autocomplete.Separator` | sealed-away | Group boundaries here are the `GroupLabel` headers, and the Combobox seal renders groups IDENTICALLY on purpose (the two listbox popups must not drift into two looks). `Select` does add a rule because its grouped popup is a dense single-line row list with no header spacing. Re-implemented per-component in 1.7 — revisit as ONE decision across all three seals if a review rules the header boundary too weak. |
| `Autocomplete.useFilter` | n/a | A filter FACTORY, reachable as the `filter` passthrough prop on the seal. |
| `Combobox.Label` | sealed-away | Labeling is `<Field>`'s job repo-wide (the settings/forms migration) or `aria-label`; a second label mechanism inside the seal is a second home for the same concept. |
| `Combobox.Trigger` / `Combobox.Icon` | sealed-away | Same as Autocomplete's: this is a chips-and-typing surface, not a button-opened list. |
| `Combobox.Backdrop` | sealed-away | Same as Autocomplete's — non-modal by design. |
| `Combobox.ItemIndicator` | sealed-away | Selection is shown as CHIPS in the input, which is the stronger signal and always visible; a check mark in the list would state the same fact twice. |
| `Combobox.Clear` | sealed-away | The per-chip `ChipRemove` (exposed) is the removal affordance; a clear-all button that silently drops N committed chips has no undo at this seam. Add it WITH a confirmation story, not as a bare part. |
| `Combobox.Row` / `Combobox.Separator` | sealed-away | Same reasons as the Autocomplete rows above. |
| `Combobox.useFilter` | n/a | Reachable as the `filter` passthrough prop. |
| `Combobox.createItems` | n/a | Maps objects to primitive IDs; the seal uses string chips. Revisit when it accepts object-backed collections. |
| `Meter.Track` / `Meter.Indicator` | sealed-away | THE §10 hybrid: `MeterIndicator` hardcodes `width:%` (linear only), so the arc geometry is hand-drawn SVG riding as `Meter.Root`'s children. Using the native pair would forbid the arc kind. |
| `Progress.Status` | n/a | A TYPE alias (`'indeterminate' \| 'progressing' \| 'complete'`), not a part; it surfaces as Base UI's own `data-*` on the root. |
| `Menu.FilterProvider` / `Menu.Input` / `Menu.useFilter` / `Menu.List` / `Menu.Clear` / `Menu.Empty` | sealed-away | Base UI ships menu filtering as a preview API. A picker with a search box is `@orb/ui/command` (R4); revisit when the API leaves preview and a menu surface needs inline filtering. |
| `Toast.Positioner` / `Toast.Arrow` | sealed-away | Every toast shares ONE bottom-right stack (`Toaster` bundles Portal → Viewport); Positioner/Arrow are for per-toast ANCHORED placement, which that single-stack decision cuts. |
| `Field.Control` | exposed (indirectly) | Not rendered by the `Field` seal itself — the CONTROLS render through it (`Textarea`, `Select`, `ColorField`, `FileDropzone`), which is what makes native registration work. |
| `Field.Item` / `Field.ValidityData` | sealed-away / n/a | `Item` is the multi-control-per-field grouping we have no surface for; `ValidityData` is a type. |
| `ScrollArea.Scrollbar` keepMounted | sealed-away | Base UI's default is `keepMounted: false`, so a non-scrollable axis' scrollbar UNMOUNTS on its own — the seal mounting both orientations costs nothing. Reserving a permanent gutter is `scrollbar-gutter`'s job, not a mounted-but-hidden bar. |
| `ContextMenu.*` | sealed-away | There is no context-menu seal in `packages/ui/src/primitives/`; right-click is shimmed at the call site onto the canonical `Menu`. **This shim is LOSSY — see `ui-package-design.md` §16.** |
| `CheckboxGroup.*` | sealed-away | Multi-select bounded fields ride `<ToggleGroup multiple>` (one home for the shape). |
| `Menubar.*` · `NavigationMenu.*` · `PreviewCard.*` · `OTPField.*` | sealed-away | No product surface: the app has one command bar (not a menubar), routes through TanStack Router links (not a navigation menu), no link-hover previews, and no one-time-code entry. Each becomes a real seal the day its surface exists — none is a "we couldn't". |
| `@base-ui/react/floating-ui-react` | n/a | 1.7 removed `FloatingPortal`/`FloatingFocusManager`/`FloatingTree`/`FloatingNode`/`FloatingDelayGroup` + 4 hooks from the public surface. Verified zero imports in this tree; never re-add. |

**Multi-trigger `Viewport` (Menu · Popover · Tooltip — plus Dialog/AlertDialog/Drawer, already wired):**
exposed as an OPT-IN part (`MenuViewport`/`PopoverViewport`/`TooltipViewport`), not baked into the
bundled anatomy. It is only meaningful when ONE popup serves several triggers and its content changes
per trigger — the `createHandle` shape, which all six seals support — and forcing the wrapper on every
popup would add a DOM layer and a transition contract that the single-trigger 99% never asked for.

**Detached `createHandle` (one popup, N sources)** is exposed for all six popup seals — Dialog,
AlertDialog, Drawer, Popover, Tooltip and **Menu**. `Menu`/`MenuTrigger` are generic over `Payload` for the same reason Popover/Tooltip are: a
non-generic wrap types the active trigger's payload `unknown` at every call site, which makes the
render-function `children` variant unusable. Drawer's handle is `createDrawerHandle`, the Base UI `createHandle`
(`packages/ui/src/primitives/drawer/handle.ts`); the seal defines no handle class.
