---
kind: law
status: active
updated: 2026-11-02
---

# Client Architecture Lockdown

> **Precedence:** D-ledger → the core `UI-*.md` set → this doc. It builds on standing law and never
> restates it: the Discord/region model and settings taxonomy are `UI-Architecture-and-Layout.md`
> §4.1–§4.3, the reuse primitives are `UI-Primitives-and-Reuse.md` §13, custom static enforcement is governed by D333.
>
> **Audience: a zero-context agent.** This document records client architecture law and examples. Checks live in native configs and tests (D333); it claims no blanket static certification.

**The one-sentence thesis:** composition drifted because a section/pane/tab was smeared across parallel static maps. Keep each definition with its owning feature and assemble it once at the composition root.

## 0. TL;DR — the non-negotiables (one screen)

1. **Five tiers, one direction:** `@orb/ui` → `components/` → `{data,forms,state}/` → `lib/` → `features/`; routes + `main.tsx` compose on top. A feature imports DOWN only; features never import each other at runtime (dep-cruiser).
2. **Ordinary features touch ZERO CSS.** Do not add `className`/`style` to a raw intrinsic element or add a feature stylesheet outside the shell-frame path (`orb/no-raw-intrinsic-paint` refuses `className`, `style` and spreads on a raw element in the client; the app shell's static shell.css class strings are its one exception). A `style` prop on an `@orb/ui` component carries only values computed at runtime from measurement or data; a static value is a primitive prop, a token utility or a variant (`orb/no-static-style-prop`). §4 holds the CSS homes and that exception.
3. **One registry primitive, no static maps.** Keep each section, settings pane, modal and contributor in one definition, assembled at the composition root. Do not add a parallel registry map. "Derive, don't re-declare."
4. **The `/` route is a thin mount.** Do not add a sections map or feature imports to a route body. Assemble feature definitions and contributors at the composition door: `main.tsx` (boot, assembles nothing) plus `packages/client/src/compose/` (the assemblies, behind the `/` route's lazy boundary). §7 has the split and why.
5. **Cross-feature needs have exactly one channel each** — the decision table is §12: ephemeral client state (and navigation) → the `state/` commons; another feature's server data → `trpc.*` (cache-first — NOT a network round-trip when cached); **EXTENDING another feature's surface → a CONTRIBUTOR registry assembled at the door** (§12 row 4 lists the families; this is the graft channel); shapes → contracts/type-only; composites → `components/`; a feature's own Content↔Context → its editor-bridge (INTRA-feature only). Anything else is a violation.
6. **Use shared client primitives.** Route mutations through `createEntityMutation`, paginated browsing through `createCollectionSurface`, multi-field forms through a form factory, and destructive confirms through `DestructiveAction` or a controlled `ConfirmDialog`. Call `createEntityMutation` in a hooks file (`hooks/`, `*-mutations.ts` or `data/`) and import the hook into the component (`orb/mutation-factory-in-hooks-file`).
7. **Every suspending read sits in `QueryBoundary`; every surface ships designed empty/loading/error states** (§11). A bare spinner or an unhandled throw is a defect.
8. **Events:** shared-room truth rides the durable seq-stamped chat bus; per-person freshness rides the user bus; the invalidation seam routes client events into the cache (§13).
9. **Features hold no hand-rolled DOM.** Hold a node with a ref or a part handle. `orb/no-dom-lookup-in-features` refuses id and selector lookups outside the named homes in `eslint.config.ts`. `orb/no-class-list-write` refuses a class toggled by hand. `orb/no-sealed-library-internals` refuses a string that names a sealed library's attribute or class. `orb/no-render-layout-read` refuses a layout read in render.

## 1. IF YOU ARE ABOUT TO… (the cold-agent's first stop)

| You are about to build… | Use | Avoid |
| - | - | - |
| a rail section | A `SectionDefinition` in `features/<owner>/lib/`, exported at the feature door and assembled in `packages/client/src/compose/authed-composition.tsx` (§6) | Parallel rail, panel, placeholder or context maps |
| a planned rail section | A complete `SectionDefinition` with `content: { planned: "<reason>" }` (§6a) | A rail entry without a definition |
| a settings group | A `ConfigGroupDefinition` and its `ConfigSectionContribution` values, owned by the feature and assembled at the root (§8) | A surface inside `features/settings` or an if-ladder branch |
| a tab on another feature's context panel | A `ContextTabDef` contributor registered in a `packages/client/src/compose/` module (§6c) | Importing or editing the other feature |
| a modal | A `ModalDefinition` owned by its feature and registered at the root (§6d) | A shell-owned modal-slot map or route override |
| an entity list row | `@orb/ui/list-row` or `#components` `LibraryRow` | A hand-rolled interactive row |
| a paginated collection | `createCollectionSurface` | Hand-wired `useInfiniteQuery` and list state |
| a small bounded list | `useSuspenseQuery` with `LibrarySurfaceShell` and `LibraryListRows` in a `ListPage` | A collection factory for a one-shot read |
| a create, update or delete | `createEntityMutation` | Raw `useMutation` with cache surgery |
| a destructive confirm | `#components` `DestructiveAction`, or a controlled `ConfirmDialog` when another surface opens it | Raw `@orb/ui/alert-dialog` in a feature |
| a multi-field or saved form | `createAutosaveEntityForm` or `createSavedEntityForm` as appropriate | Hand-wired controlled form state |
| a suspending read | `useSuspenseQuery` inside `QueryBoundary`, with `QueryErrorState` (§11) | A bare `useQuery` or `useGatedQuery` state ladder or spinner; `orb/no-query-state-ladder` refuses a component-body branch that draws an element for an unsettled read, and does not judge a `use*` hook |
| another feature's server entity | `trpc.*` query options (§12) | Importing the feature or copying its data into a store |
| active chat, section or selection | A `state/` commons hook | A query for client-side state |
| cross-section navigation | An action from `#state` (`client-architecture-state-and-gates.md` §12 row 1) | Prop-drilling or importing the target feature |
| feature content and its context inspector | The feature's `createFormHandleBridge` (§12 row 9) | A cross-feature bridge or global event emitter |
| a domain event | Add the event to its union, emit after durable commit and map it in `invalidation.ts` (§13) | An ad-hoc event emitter for shared state |
| readiness or dev state | `packages/client/src/lib/app-ready-signal.ts` or `packages/client/src/lib/agent-bridge.ts` (§12 row 11) | Importing dev instrumentation into production |
| styling | Follow §4: tokens, `tv()` skins and UI layout primitives | Raw values or new feature stylesheets |
| a shared domain-aware composite | `components/` (tier 2) | Copying it across features or placing it in `@orb/ui` |
| a client store | A store factory in `state/` | Bare Zustand stores or adding fields to an unrelated store |

## 3. The five-tier reuse ladder (the canonical client layering)

The client is FIVE tiers, not "ui + features". A builder reaches DOWN this ladder before hand-rolling anything. `packages/client/src/components/` is tier 2 — domain-aware composites with no single feature owner (`confirm-dialog` · `row-actions-menu` · `library-row` · `library-surface` · `entry-list-editor` · `character-picker`; barrel `packages/client/src/components/index.ts`).

| Tier | Home | What belongs | May import | Enforcer |
| - | - | - | - | - |
| 1 primitives | `@orb/ui` | domain-agnostic parts (Button, ListRow, Dialog, setting-row) | kit + sealed satellites | resolver physics + `ui-cake` + `ui-satellite-seals-*` |
| 2 composites | `client/src/components/` | domain-aware cross-feature composites and app-level components with no single feature owner (ConfirmDialog, LibraryRow, CharacterPicker, QueryBoundary) | ui · kit · contracts · `#data` · `#forms` · `#state` · `#lib` · siblings — never `features/`/`routes/` | dep-cruiser `client-components-tier` — three rules in `.dependency-cruiser.ts`: `client-components-tier` + `client-lib-below-components` + `client-state-below-components` |
| 3 factories/seams | `client/src/{data,forms,state}/` | the wiring machines: `createEntityMutation`, `createCollectionSurface`, form factories, the invalidation seam, the state commons + 3 store doors | per the existing direction rules | `client-data-direction` · `client-forms-direction` · `client-state-below-data` |
| 4 util floor | `client/src/lib/` | cross-cutting display/util seams (time, notify, test-ids, message-render, message-role-labels, theme-override-form, agent-bridge) + the registry primitive | ui/kit/contracts only — reaches up to nothing in-client | `client-lib-floor` |
| 5 features | `client/src/features/` | the slices (per-slice shape: `packages/client/src/features/README.md` — `surfaces/`, `anchors/`, `components/`, `hooks/`, `lib/`, `index.ts`); compose tiers 1–4, never each other | everything below + type-only cross-feature | `client-features-no-cross` · `client-feature-front-door` |

Above the tiers: `routes/` composes features, never the reverse (`client-features-below-routes`), and
`main.tsx` is the top nothing imports (`client-nothing-imports-main`). Their jobs are §7.

**The composition-tier directory module.** `client/src/dev/`, beside `main.tsx`, is a sixth, door-owned residency class, not a tier. It holds dev-only glue that composes feature front doors plus `#state` module actions and is injected into the agent bridge: `dev/agent-nav/`, `dev/agent-seed/`, `dev/agent-rpg/`, `dev/agent-plugin/` and `dev/agent-handles/` (§7). It cannot live at tier 4 (`client-lib-floor` forbids the floor from importing `#state`/`#features`/`#data`), owns no registered definition (so it is no feature), and is no route (§7 names the route seams that may import a feature front door). Wall: `client-composition-tier-door-only` — only `main.tsx` imports them, except that a sibling composition-tier module may compose another; that is how `dev/agent-handles/` assembles the other four behind `main.tsx`'s dev-only dynamic import.

**Bucket nesting is legal in every bucket, and it changes no rule.** A bucket may group its modules into
sub-dirs. Grouping is presentation for the reader and never alters a file's role. Do not re-declare the bucket axis with group directories such as `components/hooks/` or `surfaces/anchors/`.

**Tier-placement rule:** a domain-aware composite needed by ≥2 features belongs in `components/`, never
duplicated per-feature — `UI-Primitives-and-Reuse.md` §13.0's bar (3+ and changing together) decides
when to hoist. Review repeated composites before hoisting them; semantic near-duplicates need a design decision.

**Composites are typed to be used right.** This is type law 5 ([Spine-TypeScript-and-Patterns.md](Spine-TypeScript-and-Patterns.md#the-type-laws)). A composite or primitive takes what its safe use needs as a required prop, so a wrong composition fails `tsc`. A lint rule covers only what a type cannot express; `orb/destructive-needs-confirm` judges each destructive control on its own confirmation or undo. Every dialog has a way out: `orb/dialog-via-composite` refuses the raw `Dialog`, `DialogPopup`, `DialogFooter`, and a `DialogClose` outside an `EmptyState` action, in a feature and in `#components` outside the composites. A commit footer is `CommitFooter`; its exit is Cancel, a stage's Back or the corner close. Each composite types the way out: `FormDialog` and `FormDialogPopup` require `submit` and own Cancel and the submit, `DismissDialog` requires a `dismissLabel` or a corner `closeButton`, `ContentDialog` and `FlowDialog` require `dismiss`, `ViewerDialog` and `PickerDialog` default it. `RequiredFormDialog` is the one forced ask (D330); `orb/required-dialog-home` holds it to the first-run file. A phone bottom sheet is a `#components` `SheetDialog`, which draws the sticky header, Close and the keyboard wrap; `orb/sheet-via-composite` refuses the drawer primitive in a feature and in `#components` outside it. A status chip takes one member of a union and reads its tone and word from one total `#components` `StatusVocabulary`, so a wire word never paints. A member a schema author wrote, such as a custom refinery enum member, is authored content and not a wire word: it shows verbatim in the `reading` voice, never as a status word, a chip tone or system copy. A member the system pins, such as the analyze verdict, is a wire word and shows its display word.

**What is a feature:** a feature dir earns its existence by owning at least one registered definition — a rail section, a Corpus mode, a modal, a settings pane, a chrome widget, or a config collection. A feature whose whole product surface is a member library contributed to the Configuration workspace — the collection case — satisfies this with its `*-group.tsx` (the `ConfigGroupDefinition`) and additionally owns a `*-collection.tsx`, never a settings pane.

## 4. The paint law — who may write CSS, and WHY

### 4.1 The rule

**Every reusable portable visual VALUE is a conformant DTCG token; every component SKIN is a `tv()`
variant; LAYOUT is an `@orb/ui` primitive. A generated value that inherently depends on the CSS runtime is
explicit vendor-extension data, never a fake token type. CSS is legal only in the homes below, and a
feature is not a seventh home.** This is a path-closed set: a CSS file outside these paths is a defect even
when its declarations use tokens.

### 4.2 The CSS homes — closed by path

| Home | What it is | Hand-written? |
| - | - | - |
| `packages/ui/src/tokens/tokens.json` | THE reusable-value source: stable DTCG tokens/value-set composition plus schema-validated `orb.cssValues` metadata for generated values that cannot be portable. Edit → `pnpm --filter @orb/ui tokens:build` regenerates | yes (the source) |
| `packages/ui/src/styles/theme.css` | generated Tailwind `@theme` plus seed `[data-theme]` value sets — DO NOT EDIT. The value-set sources are `packages/ui/src/tokens/themes/*.json`; there is no authored `ui/src/styles/themes/**` tier | NO — generated by `tokens.build.ts`, freshness-enforced |
| `packages/ui/src/styles/globals.css` | ui's universal CSS mechanism tier: imports, UA/vendor normalization, reduced-motion and reset floors, shared keyframes, masks/formulas, and primitive-wide treatments — never product/shell styling | yes, only when CSS itself is the mechanism |
| `packages/ui/src/styles/layers.css` | the cascade layer order statement, imported first by every entry | yes (one statement) |
| `packages/ui/src/styles/fonts.css`, `motion-floor.css`, `primitives.css`, `waystone.css`, `weave.css` | ui region sheets that `globals.css` imports inside its layers: the vendored faces, the reduced-motion floor, document floors and primitive-wide `@utility` treatments, and the Waystone and WebWeave recipes | yes, under the same rule as `globals.css` |
| `packages/ui/src/markdown/katex.css` | the lazily loaded vendor math sheet, ranked in the `vendor` layer | yes (vendor wrapper only) |
| `packages/ui/src/styles/tiers.css` | density-tier slot map: semantic slot names repoint to DTCG token steps | yes (token references only) |
| `packages/client/src/styles/globals.css` | client-wide CSS mechanisms: document appearance/defers, capability-query treatments, reading rules, and bounded recipes shared above features — never a component skin or shell-frame rule | yes, only when token/`tv()` composition cannot express it honestly |
| `packages/client/src/styles/platform.css` | the platform media rules in the `preference` layer: the forced-colors palette and print | yes |
| `packages/client/src/styles/appearance-channel.gen.css` | the appearance channel rules — DO NOT EDIT | NO — generated by `appearance-channel.build.ts`, freshness-enforced |
| `packages/client/src/features/app-shell/surfaces/shell.css`, the index that imports its `shell/` region files in cascade order | the app frame: shell geometry, region paint from semantic tokens, responsive regime, and coordinated compositor motion — never component skins; `orb/shell-paint-law` holds it | yes — the ONE feature-tier stylesheet |

`packages/ui/src/**/variants.ts` is not a CSS home. It is the component-skin mechanism: `tv()` composes token utilities and may not mint values or stylesheets.

### 4.3 Placement and literals

Route by responsibility: reusable values and palettes originate in the token vault; nonportable
custom-property outputs live under its validated `orb.cssValues` extension; generated theme output only
reflects those sources; ui globals own universal browser/CSS mechanisms; tiers map density semantics;
client globals own client-wide appearance, reading, and capability treatments; shell owns the frame's
geometry, structural paint, and coordinated motion; `variants.ts` owns component skins. An authored
stylesheet expression is legal only when CSS itself is the mechanism and it belongs to that home's
responsibility, with a local reason.

When a builder needs paint: add a conformant token value in `tokens.json`; when its generated output
cannot exist outside the CSS runtime, add an explicitly owned `cssValues` entry instead of lying about
`$type`; otherwise add a semantic density slot in `tiers.css` or a component variant/primitive in
`@orb/ui`. Never raw colour, spacing, radius, shadow, motion, type size, or z-index values outside the shell literals
below. An unknown or unsupported utility/token name resolves to no declaration; add it to the governed
vocabulary first. The allowed path is not a dumping-ground license: the `cssValues` vendor extension is
not a second token vocabulary, and it is not a place for feature paint.

Owner-authored custom CSS is user data, not a seventh repository CSS home. It enters through
`CustomThemeStyle` after `validateThemeCss`, is deliberately unlayered so the owner wins, and targets the
theme contract the manifest `packages/client/owner-css-surface.ts` declares. The validator warns on `@import`, rejects `position:
fixed`/`sticky`, and the contracts schema caps the field at `THEME_CSS_MAX`. The full contract is
`UI-Theming-and-Content.md` §12; this exception never licenses raw literals or another authored stylesheet
in source.

### 4.4 Why `shell.css` is the exception

`shell.css` is an index: it imports its `shell/` region files (grid, motion, rail, panels, chrome, content, mobile) in cascade order, so a rule's winner across regions is decided by that import order and a rule moves between regions only with its source position. Together they own the shell's structural surfaces and layout algebra: rail/list/context track arithmetic and
the zero-width sentinel, co-motion variables, one viewport condition (`@variant shell-mobile`, generated from `breakpoint.shell`), and specificity-ordered elevation.
Density repointing lives in `tiers.css`; shell does not own density semantics. Its panel motion uses FLIP
because animating dynamic grid tracks causes layout shift; JS stamps `data-list-flip`, `shell.css` owns
distance and keyframes, and the reduced-motion case settles transforms immediately. The rule for when a
FLIP may compute its delta in JS instead lives in `motion-and-animation-guide.md` §1.5.

Its structural literals are limited to viewport units, grid ratios and zero sentinels, query conditions, and
per-site alpha composition — everything else wants a token. A media condition is spelled through a generated `@variant` (`stylelint` `orb/no-raw-media-condition`); the
query strings live in `tokens.json`. A query cannot read a variable, so `orb/query-threshold-from-token` binds each `@container`, bare `@media` and `@custom-variant` rem threshold to a `--container-cq-*` or `--breakpoint-*` value, in the generated sheet too and however the keyword is spaced. Stylelint (`stylelint.config.ts`: `stylelint-config-standard` with Tailwind's
directives declared, the house allow-lists and the `orb/` rules) owns every CSS check; Biome formats the sheets and
lints nothing in them, so no site carries two suppressions. `shell.css`'s colour declarations are all
token-sourced; that paint is legal because it belongs to the shell's own region fills, seams, scrim, and
elevation, never a component's skin.

### 4.5 The two cascade mechanisms

**The declared layer order is the mechanism.** `packages/ui/src/styles/layers.css` declares
`@layer properties, theme, base, components, utilities, vendor, ui, shell, client, appearance, preference, motion`,
`globals.css` imports it before Tailwind, and every authored rule sits in one of the house layers: `ui` holds
the faces, document floors, primitive treatments and `tiers.css`; `shell` the frame regions; `client` the
client-wide reading and document rules; `appearance` glass, grain, plates and elevation; `preference` the
contrast and transparency branches; `motion` the reduced-motion floor. `vendor` holds third-party sheets (the lazily
loaded KaTeX stylesheet, `packages/ui/src/markdown/katex.css`) above preflight and below every house layer, so no
vendor rule needs `!important` to lose. A sheet that can load before the ui entry imports `layers.css` itself. A later layer beats an earlier one
regardless of specificity, which is how `tiers.css` repoints a primitive's utility default and how an
appearance treatment overrides a shell paint, so no rule carries a type qualifier, a `:where()` or a
re-stated selector for rank. Within one layer specificity and source order apply as usual. Owner-authored
custom CSS stays unlayered, so the owner wins within the §4.3 boundary; the floor's `!important` beats
inline styles and every layer.

**The ui entry loads first.** Production and Playwright CT both import
`packages/client/src/styles/index.ts`, the one CSS front door: client globals (whose first import is the
ui entry with the layer statement) → shell.css → platform.css. A layer ranks by its first appearance in the document, so
a sheet that opened a house layer before the statement would rank it lowest; the build folds the statement
into block order, which keeps the rank only when the statement came first. `tests/ui/styles/layer-order.ct.tsx`
reads the served order through this door. CT adds only its `tests/` Tailwind source root through
`playwright/index.css`; it carries no product import or product source.

### 4.6 Polarity has one mechanism

`light-dark()` cases selected by `color-scheme` are the only sanctioned polarity mechanism. `ThemeScope`
derives `color-scheme` from the palette's measured black-vs-white contrast through `surfacePolarity`, so
custom themes and native controls resolve the same polarity without enumerating theme names. A `dark:`
variant keyed to named `[data-theme]` values cannot see a custom theme's derived polarity and is therefore a
defect, not a second supported path. Native ESLint (`orb/no-tailwind-dark-variant`) rejects any authored string in `@ui` or `@client` that spells
a top-level `dark:` variant, so a class list is caught where it is written.

### 4.7 Current checks

D333 retires custom static CSS and token certification. Keep the paint law in §4; native configs and tests cover only their declared scope.

**Auto-overlay is real, built behavior (never amend the law down):** below the 64rem shell breakpoint a
docked-default side panel becomes a **closed slide-over** (renders `collapsed` — content reclaims the
width), **openable on demand** (`overlay`, with a scrim), and restores to docked on re-widen. The
device-transient `openOverlayPanel` tracks which slide-over is open; one shared `resolvePanelMode` algebra
in `#state` is consumed by both `useShellLayout` and `useSectionListMode` so they cannot drift. Toggle actions
write `openOverlayPanel` in the overlay regime and the persisted `panelOverrides` only when wide — a
resize never mutates the stored preference. Escape closes the open slide-over, yielding to an open modal
(a modal owns Escape itself). An explicit `docked` override is also slide-over-closed while narrow — the
override's intent is honored by restoring it on re-widen, never by discarding it. The mobile regime
(below 48rem) is the separate, narrower regime that also can never resolve `docked`; it reads the same
`openOverlayPanel` tracker as the narrow-desktop overlay regime, so the two never drift on separate
state. The breakpoint is a second `matchMedia` signal (`narrowViewport`) in the `orb/no-raw-matchmedia` legal
home — overlay is mode-gated rendering, not viewport-gated, so the one app-shell viewport condition (the
`shell-mobile` column flip) stays the only one. User override wins inside each regime: an explicit
`overlay`/`collapsed` override passes through unchanged in both regimes; only a `docked` resolution
auto-closes while narrow.

## 5. The registry primitive — ONE mechanism, three applications

`createRegistry<Id, Def>` (home `packages/client/src/lib/registry.ts`) replaces every parallel static map: it takes
a name, the vocabulary tuple (`ids`, imported from its one home), and a `Record<Id, Def>` total by tsc — a
missing or extra member is a compile error — and returns a read-only `Registry` (`get(id)` · `list()` ·
`has(id)`), throwing on an unknown-id get. `createContributorRegistry<Def extends {id: string}>` is the
open-ended sibling for the cross-feature extension seam — no fixed vocabulary, and duplicate ids throw at
construction.

Binding rules:

1. **No side-effect registration.** A definition is an exported value on its feature's front door; the composition root imports and assembles. A mutating `register()` API is banned.
2. **Assemble each registry at the registration door (§7).**
3. **Completeness is typed.** The `Record<Id, Def>` assembly is total over its vocabulary tuple.
4. **Derive, do not re-declare.** Do not add a second hand-typed map for a subset of the vocabulary tuple.
5. **Vocabulary tuples keep their one home:** each shell vocabulary tuple has its own two-reader module in `state/` (`SECTION_IDS` in `packages/client/src/state/section-ids.ts`, `MODAL_SLOT_IDS` in `packages/client/src/state/modal-slot-ids.ts`, `PanelMode` in `packages/client/src/state/panel-resolve.ts`, `CONFIG_SHELVES` in `packages/client/src/state/config-shelves.ts`). State owns the shell vocabulary so features import from state, never the reverse; `client-state-below-data` makes the reverse impossible. An id union is shell vocabulary iff it keys a door-assembled total registry whose definitions span features, or appears in `ShellState`/a shell action. An open-ended id a single host interprets (`contextTab`) is not vocabulary — it stays an opaque `string` by design.
6. **A Def's higher-tier need inverts to a projection; the Def never moves up.** Every registry `*Definition` homes in `state/`, and `client-state-below-data` stays exemption-free — even `import type` from `data/` is RED. When a Def member needs a `data/`-tier value type (viewer gating), the Def declares a named state-owned projection consumed contravariantly (`when: (v: SettingsViewerView) => boolean`), and the host — a feature, which may import `#data` — computes and supplies it at filter/render time. The projection homes beside its Def; hoist to `packages/client/src/lib/registry-contracts.ts` only when a second party needs it without importing state.

Applications: sections (§6) · settings panes (§8) · contributors (§6c) · modals (§6d) — one primitive, all completeness-checked, zero god-maps.

## 6. The section model

### 6a. SectionDefinition (absorbs six structures)

A `SectionDefinition` carries its rail identity, panel defaults, placeholder, content, selection title, and context.
A list-bearing section declares its selection seam and `useListHeader` data hook. The shell renders `ListPaneHeader` from that data.
Pane availability derives from the list body and context kind. A section cannot declare a separate availability override.
The CONTENT inline inset is `--spacing-section` inside the body's own scroller, owned by `ContentPane` (`UI-Architecture-and-Layout.md` §4.1). Where the shell main is under 20rem wide, the pane's parts take `--spacing-block` instead, so a control row of its own width fits. A body that spans the pane names its reason in its `full` measure.
Every LIST pane is a `#components` `ListPage`, the one home for list search. A section declares no search policy. `ListPage` requires its `search` prop, `orb/page-template-shapes` refuses `ListSearch` in a feature, and `tests/client/features/app-shell/surfaces/section-roster-census.ct.tsx` asserts every rendered roster has a search box.
The `SectionWithList` type requires `selection` and `useListHeader` with `list`, so `tsc` rejects a list with no band.
The shape's law is the header of `packages/client/src/state/section-registry.ts` (§15).

- One definition per section, co-located `features/<owner>/lib/<id>-section.ts`, exported on the front door. Ownership follows where the definition lives, not the section name.
- Definitions are self-contained: they read `#state` (selection pointers), `#data` (trpc/Query, `useInvalidation`), `#components`/`@orb/ui` directly, calling `#state` module actions themselves rather than receiving them as props.
- `AppShell` stays domain-agnostic: it consumes the registry (`sections.get(active)`) instead of a `Partial<Record<…>>` prop; `panelDefaults` arrives from the registry.
- **`SectionDefinition` is non-generic.** `context` is a `ContextDefinition` that has already applied its section's context-state type `S` (§6b) — `S` never crosses the shell seam.

**The planned state.** A real, planned-but-unbuilt section registers fully with `content: { planned: "<the tracked reason>" }` — the shell renders the definition's own `placeholder` copy for its content. The `SectionDefinition` union in `packages/client/src/state/section-registry.ts` excludes list, header and tab context in this case. Keep the reason, declaration and rail membership together. The planned marker and the real body are the same field, so building the section removes the marker in the same edit. A section id is full, declared-planned with a reason, or absent from the tuple.

Register a section by exporting its `SectionDefinition` from the owning feature's `lib/`, then adding it to
the `sections` registry in `packages/client/src/compose/authed-composition.tsx`, total over `SECTION_IDS`. Never add an entry to a parallel rail, panel-default or placeholder-copy map, or a `sections={{…}}` branch in a
route — those structures do not exist.

**The `SECTION_IDS` coupled-site checklist.** A rail membership change (adding a section, removing one,
re-homing a surface between the rail and settings) touches a fixed set of sites; tsc only carries some of
them:

1. **`packages/client/src/state/section-ids.ts`'s `SECTION_IDS` tuple** — the one home (§5 rule 5). Tuple order is rail order.
2. **The persisted-state sanitizers** — `isSectionId` in `packages/client/src/state/section-ids.ts` and the `migrate()` guard and `panelOverrides` sanitize in `packages/client/src/state/shell-store.ts`; a removed id must fall back cleanly, an added one needs its `panelDefaults`.
3. **The definition, its factory, and the feature front-door export** — co-located `features/<owner>/lib/<id>-section.tsx`, and its row in the `sections` registry in `packages/client/src/compose/authed-composition.tsx`.
4. **Per-section selection stores** — the pointer is a `createDrillSelectionStore` mint in `state/`, centrally homed so a sibling can read it (§9).
5. **`dev/agent-nav/`'s vocabulary validation** — `__orb.nav` validates against `SECTION_IDS`.
6. **`tests/support/browser/ct-door.ts`** — forwards production composition; isolated variants derive from its registries without a second table.
7. **Mobile fate** — `RailEntry.mobile` is required by the `packages/client/src/state/section-registry.ts` contract. Rail chrome actions also require mobile curation; topbar actions may omit it and default to `"tab"`. The door preserves the rail-modal `"sheet"` default.
8. **Chrome derivation** — `assembleChrome` reads `sections.list()`; an entry you had to hand-add is a parallel map.
9. **Placeholder copy** — the real-registry test requires a distinct (title, description) per section.
10. **The rail prose** — `UI-Architecture-and-Layout.md` §4.1's section list.

A membership change that moves a surface between the rail and Settings does this surgery twice: once here, once on the `CONFIG_GROUP_IDS` twin.

### 6b. ContextDefinition — the `defineContextTabs<S>` mint (strictly typed)

`S` (a section's context-state projection) appears only in contravariant positions (`when`, `body`) — why `SectionDefinition<S>` erases cleanly to `<never>`. Consuming a tab means producing an `S` and calling `body(s)`, a covariant position that would break the never-erasure if it crossed the shell seam. So `S` never crosses it: pair `S` with its consumer inside the definition file via a mint that returns a non-generic `ContextDefinition` carrying an already-resolved `useResolved` hook.

`ContextTabDef<S>` carries `id`, `label`, `body: (state: S) => ReactNode`, and a set of optional
resolve-time fields, each read at the same point `when` is (§15 names the code header for the exact
list): `when: (state: S) => boolean` (absent = always visible), `icon`, `strip` (rail membership,
absent = the meta rail), `crown` (a host-only presentation marker), `badge`, and
`opaque` (the tab body sits on an opaque panel surface), and
`defaultTab: (state: S) => boolean` (a preferred-default marker — see below). `ContextDefinition` is
non-generic, with three cases, each carrying an optional `empty` no-selection slot (§11):
`{kind:"none"}`, `{kind:"single", body: () => ReactNode, header}`, and `{kind:"tabs", useResolved: () =>
ResolvedContextTabs | null}` where `useResolved` is minted only by `defineContextTabs`.
`ContextTabsSpec<S>` carries `useContextState: () => S | null`, `tabs`, required `header`, and optional fields: `actions`,
`railLabel`, `empty`, `contributors: ContributorRegistry<ContextTabDef<S>>` (§6c), and
`regions: ContributorRegistry<ContextRegionDef<S>>` (band claims, below). The mint,
`defineContextTabs<S>(spec): ContextDefinition`, throws at construction on a duplicate tab id. Shapes'
law is the header of `packages/client/src/lib/registry-contracts.ts` (§15).

- `S` is spelled once, at the mint call, checked against the published projection; the spec's `contributors` typechecks against the host's `S`, so a contributor reading a field the projection lacks is a compile error; the shell only ever sees the non-generic `ContextDefinition`. A consumer-side cast is a lie tsc can't check; a typed per-key `get` accessor reintroduces an id→S map and per-section recipes in app-shell.
- Tab id, label, `when` and body are one object.
- **The resolved tab order is fixed:** `when`-filtered own tabs then contributors, in declared order — contributors merge in after a host's own tabs, under the same `when` gating (§6c).
- **`ContextTabsPanel` resolves the active tab** as the store's `contextTab` if it names a visible tab, else the first tab whose `defaultTab` resolves true (first-true-wins), else the declared-order first tab. `defaultTab` lets a section override the plain first-tab default (a game chat lands on `rpg.status`, not the roster's Members) without a stored selection winning by continuity.

**Region claims (D119).** `ContextDefinition` itself gains no case. A `ContextRegionDef<S>` is `{ id, claims: (s: S) => boolean, band: () => ReactNode }` — a claim on the pane's head band only: `resolveContextTabs` folds the first claiming region's `band()` into `ResolvedContextTabs.header` in place of the section's own `header(state)`. `S` stays contravariant-only. A claim never suppresses resolution: `tabs`/`actions` resolve in full either way, and the one host (`ContextTabsPanel` → `ContextBracket`) renders them.

### 6c. The contributor seam (plugin, rpg and automation extending chat without importing it)

`features/rpg` exports its context tabs through `makeRpgContextTabs`; `packages/client/src/compose/chat-context.ts` assembles
`createContributorRegistry("chat-context", [...])` from `pluginContextTab`, `makeRpgContextTabs(channel)` and `automationActivityTab`, and the door passes it into the chat
section definition, which flows it into `defineContextTabs`'s `contributors`. rpg never imports chat; chat
never imports rpg; the door imports both. `chatsSection` is authored as a factory,
`makeChatsSection(chatContextContributors, ...)`, so the door→factory→mint→resolve→render path is
exercised even with zero contributions. `ContextTabsPanel` is the one renderer for every `kind:"tabs"`
section, chat included — there is no bespoke chat tabs renderer beside it.

**Surface-anchor contributors.** Same door→factory→content mechanism, consumed by the chat content surface
at named anchor points. The anchor vocabulary is the closed tuple `CHAT_SURFACE_ANCHORS` in
`packages/client/src/lib/contribution-contracts.ts`; that tuple is the list of anchors. `message-footer` is
the one per-row anchor. Every other anchor is a room anchor: the thread flank, the band above the composer,
the composer's action rail, and the Message tools groups that lead the menu or follow its Media group. The
anchors carry different state, so `ChatSurfaceContribution` is a discriminated union by anchor: the room
anchors carry `ChatRoomSurfaceState`; `message-footer` carries `ChatMessageSurfaceState`. Threaded into the content by
props. `message-footer` mounts per committed message row only. Flank layout is the seam's responsibility:
a `@container` query on the chat-content region's own inline size stacks the flank below the thread
beneath `lg` (512px) so no consumer can crush the reading column. The flank row is always mounted and
layout-neutral, so the room's height chain does not depend on whether any contributor is registered.

Contributor contract types home in `packages/client/src/lib/registry-contracts.ts` (tier 4 — importable by chat and
contributors without either importing the other).

**Region claims are a third contributor case.** One claimant may take a host's context pane's head band
for a state it declares; the rails, viewport and ground are the shell's context bracket in every room.
Minted only by `defineContextRegion`, at most one call site project-wide; one bracket project-wide.

The wrong way: `import { ChatContextPanel } from "#features/chat"` (dep-cruiser RED) or editing chat's panel per graft.

### 6d. The modal registry (same move)

A `ModalDefinition` `{ id, title, presentation?, size?, trigger, body }` registers feature-owned bodies at
the door. Two shape rules: (a) each modal self-declares its `trigger: { placement, label, icon }` over a
closed placement vocabulary (`ModalTriggerPlacement` in `packages/client/src/state/modal-registry.ts`: `rail.end`, `topbar.trail`, `mobile-tab`, `surface`),
and the rail, topbar and mobile bar derive their modal affordances from the registry — never a
parallel trigger map. `rail.end` and `topbar.trail` become chrome entries. `surface` is a trigger inside a feature surface that calls `openModal(id)`. `mobile-tab` is the You sheet's bar button. (b) `body` carries the
declared-planned case `(() => ReactElement) | { planned: string }`, mirroring `SectionDefinition`.
Delivered via `modalRegistryContext`; `ModalHost` looks bodies up by id and imports no feature.

`orb/modal-definition-home` keeps a `ModalDefinition` declaration in its feature's `lib/`. `orb/modal-definition-literal` requires the declaration to be one object literal.

## 7. The composition root — `compose/` (the registration door), `main.tsx` (boot) and thin routes

**The registration door is `packages/client/src/compose/`.** `main.tsx` is the boot half and assembles no registry: it binds the
singletons (QueryClient → tRPC client → toast manager, minted once in `packages/client/src/compose/app-singletons.ts`), binds
`notify`, installs the error-report hook, installs the production readiness signal from
`packages/client/src/lib/app-ready-signal.ts` — the readiness module owns the one Promise/DOM marker, and
`globalThis.__orb.ready` imports that same Promise rather than forking state — reaches the dev
`agent-bridge.ts` observer only through the literal
`import.meta.env.DEV` dynamic `packages/client/src/dev/agent-handles/index.ts` door, stacks providers (`AppDataProviders` →
`ToastProvider` → `AppErrorBoundary` → `RouterProvider`), and raises the `BootVeil`;
nothing imports `main.tsx` (`client-nothing-imports-main`). `packages/client/src/compose/authed-app.tsx` mounts the lazy authenticated route.
`packages/client/src/compose/authed-composition.tsx` owns its injected factory: feature definitions and contributors are imported and assembled
(`createRegistry`/`createContributorRegistry` call sites live only under `packages/client/src/compose/`).
`packages/client/src/compose/authed-providers.tsx` delivers the assembled registries to the `/` route's `AppRoot` and isolated component mounts. A contributor "registers" by being imported at the door, never by importing its host feature.

**Boot and authenticated composition stay separate because assembly imports the whole feature graph,**
which would parse before the login form paints for an unauthenticated client. `packages/client/src/routes/router.tsx` mounts the `/` component via `lazyRouteComponent`, so the
assemblies and the feature graph under them are a separate chunk fetched during the route's load phase,
after `requireAuthed()` passes. `client-compose-door-only` (dep-cruiser — only `main.tsx`,
`packages/client/src/routes/router.tsx`, and a `compose/` sibling may import `compose/`) and `orb/registry-assembly-at-door-only` (ESLint — registry factories only under `packages/client/src/compose/`) keep this
from becoming a backdoor. The singletons live in `packages/client/src/compose/app-singletons.ts` because both halves need the
same QueryClient/tRPC client.

**The door's third job: the composition-tier dir modules (§3).** `main.tsx` installs the agent-bridge
implementations from `dev/agent-nav/`, `dev/agent-seed/`, `dev/agent-rpg/` and `dev/agent-plugin/`, handed to
`installAgentDebugHandle`; `client-composition-tier-door-only` makes `main.tsx` their only importer. This
assembly is dev-only and must stay out of the production boot chunk: `main.tsx` reaches it through `if (import.meta.env.DEV) { void import("./dev/agent-handles/index.ts") … }`, so the bundler constant-folds the
case and the graph it pulls in leaves the production output. Adding a dev handle goes in `dev/agent-handles/`,
never onto `main.tsx`'s static import list.

**`@orb/client` declares no `sideEffects` field.** Keep its import graph explicit. `@orb/kit` and `@orb/contracts` declare `"sideEffects": false`; `@orb/ui` declares `"sideEffects": ["**/*.css"]`.

**Routes are thin mounts (D54).** `routes/` = `router.tsx` (a hand-written route tree: `/`, `/login` and the section alias route;
`beforeLoad` auth gates from `features/auth`), `__root.tsx` (root route plus NotFound), `route-pending.tsx`,
`login-page.tsx`, and the `/` route component. Routes compose features, never the reverse
(`client-features-below-routes`).

**`app-root.tsx` is the `/` route, and it is a thin mount, never a god-map.** `AppShell` (the region
frame) is the top structural component: shell on top, everything renders inside it. There is no "home
page" concept — the no-selection landing is the chats section's content-none-selected state, not a page; a `home` section also exists (a rail entry and the persisted store's default, tiles
assembled at the door, D121/D211), but a route that hand-assembles other features is still forbidden. `app-root.tsx` reads the section registry and
stays trivial. What legitimately stays on it: the `useUserBus` mount (mounted at the root so no feature
unmount can drop it), `AriaAnnouncer`, the `?join=` token capture plus `JoinInviteDialog`,
`FirstRunPersonaDialog`, and `CharacterGalleryAnchor` (the one gallery dialog every surface opens through `openCharacterGallery`). Door-assembled home tiles use `HomeTileContribution` in `packages/client/src/state/home-tile-contracts.ts`: dormant bodies have no action; live bodies may declare one. Keep route feature imports within the auth route and app-root composition seams.

## 8. The settings host + pane registry

The settings host is a config-GROUP registry: `packages/client/src/state/config-group-registry.ts`
(`ConfigGroupDefinition`, total over `CONFIG_GROUP_IDS` in `packages/contracts/src/settings-catalog/group-ids.ts`, the shelves
in `CONFIG_SHELVES`), host `features/config` (list + content, rail
foot). The body union is `sections | collection | placeholder`: every non-collection group is a `sections`
skimmer over the contribution seam in `packages/client/src/state/config-section-registry.ts`, assembled at the door in
`packages/client/src/compose/config-sections.ts` — the one section registry every group's LIST rows derive from (no `surface` case, no
group-owned `subcategories` — persona, plugins, connections, automation and backup surfaces decompose
into `ConfigSectionContribution`s, D120); the collection groups (`kind: "collection"`) have a body that is their
`CollectionContribution`. `openConfigTo(group, sub?, setting?)` (`packages/client/src/state/config-nav-store.ts`) is the one
navigation verb. `orb/config-group-definition-home` keeps a `ConfigGroupDefinition` declaration in its feature's `lib/`.

`CONFIG_GROUP_IDS` and `ConfigGroupId` live in `packages/contracts/src/settings-catalog/group-ids.ts`, beside the settings catalog (`packages/contracts/src/settings-catalog/index.ts`) that holds every section's id, label, keywords, settings key and teaching copy; a section's `ConfigSubcategory` is its catalog row plus the React halves, merged by `configSubcategory` in `packages/client/src/state/config-catalog.ts`. `CONFIG_SHELVES` lives in `packages/client/src/state/config-shelves.ts`, its own two-reader vocabulary
module (§5 rule 5); `ConfigGroupDefinition`, `SettingsViewerView` (the state-owned viewer projection `when`
consumes — plain derived values only, no `data/` import, §5 rule 6) and
`ConfigSubcategory` home in `packages/client/src/state/config-group-registry.ts`. The Context+hook/Provider pair mirrors
`modal-registry-context.ts`/`-provider.tsx`. The host computes `SettingsViewerView` from its non-suspense
`sessions.me` probe (§10's sanctioned non-suspense exception) and supplies it at nav/search/pane filter
time.

`packages/client/src/state/config-section-registry.ts` derives each `anchorId` from its contribution's `anchor` and `nav.id`;
keep the formatter unexported. `body(anchorId)` forwards this required value through component props to the
existing DOM root. The viewer-aware resolver returns unavailable for missing or hidden targets; the prefix
resolver does so for empty groups, and the scroll-spy reads that prefix. Jumps wait up to five seconds for
registered targets. Supersede or unmount cancels observer, timer, suppression, queued flash and focus work.

- The settings shell is a thin host: nav, fuzzy search and scroll-spy read `registry.get(active).body` —
  a category with no branch can no longer silently placeholder ( forces the explicit `{placeholder: true}`
  flag).
- **Features own their panes.** `features/user-admin` owns `admin`; `features/credentials` owns
  `connections`; `features/workloads` owns `workloads` and `backup` (backup/restore is the workloads +
  portability-serde export/import system, not a standalone feature); `features/persona` owns its pane.
  `features/config` owns `appearance` and `chat-behavior`, including the theme editor and picker.
  `features/regex` owns a `*-collection.tsx`, not a pane (§3's collection case).
  `features/tag` owns the Corpus Labels mode; `features/stats` owns Corpus Insights (D271).
- The host imports no pane bodies — they arrive via the door assembly, so `client-features-no-cross`
  enforces the de-god split for free.
- `openConfigTo`'s `group` argument is typed against `CONFIG_GROUP_IDS`; tsc validates every deep-link call
  site against the tuple. `contextTab` stays an opaque `string` by design — §5 rule 5's vocabulary test
  separates a closed door-assembled cross-feature vocabulary from an open id one host interprets.

Add a settings group by exporting a `ConfigGroupDefinition` (a skimmer, nothing else) from the owning
feature's `lib/`, exporting one `ConfigSectionContribution` per anchored section, and registering the group in
`packages/client/src/compose/config-groups.ts` (total over `CONFIG_GROUP_IDS`) and each section in `packages/client/src/compose/config-sections.ts`. Keep each
surface in its owning feature's `lib/`; forward the registry-supplied address instead of minting one at the
component.

Client state and data rules live in [client-architecture-state-and-gates.md](client-architecture-state-and-gates.md).
