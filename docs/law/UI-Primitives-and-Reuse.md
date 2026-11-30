---
kind: law
status: active
updated: 2026-10-16
---

# UI-Primitives-and-Reuse

> **The client reuse-model law (§13).** Decision records: D42, D43, D294, D52, D54 (+ the D66 amendments). §-map + reading order: `UI-Architecture-and-Layout.md` header; the `@orb/ui` package build law is `ui-package-design.md`.

## 13. The reuse model — the central primitives every feature builds on (D54)

> The §11.0 thesis — *every footgun carried by STRUCTURE, never convention* — **extended from footguns to boilerplate**: a feature converges to **config + a field/row renderer**; all wiring (fetch · cache · invalidate · optimistic · error · virtualize · select · seed · dirty · lifecycle) lives in a primitive the call site **cannot bypass or get wrong**. BUILT — the `@orb/ui` primitives and the client `{data,forms,state}` factories.

### 13.0 The litmus (what gets centralized, what stays in the feature)

- **Central (the call site cannot opt out):** wiring, lifecycle, and the footguns — fetch/cache/invalidate, optimistic+rollback, the dirty/reset/seed dance, virtualization, selection, error channels.
- **Feature-owned:** the fields, the row/card visuals, the copy, the per-field control choice.
- **The bar to centralize:** repeated **3+ times AND changing together**. A genuine one-off stays hand-composed from `@orb/ui` — premature DRY is still a cost even here.

### 13.1 The primitive catalog (BUILT — packages/client/src/{data,forms})

- **`createEntityMutation`** — bakes the canonical 4-phase optimistic flow: `onMutate` = `cancelQueries` → snapshot → `setQueryData` patch → return rollback; `onError` restores; `onSettled` invalidates **via the central seam**. Uses the `context.client` arg (provider-clean). A lightweight variables-render mode for append-only creates. **Resets the v5 sticky error on next `mutate`.** Returns ONE error slot per mutation (`{ error, clear() }`), never multiplexed.
- **`createCollectionSurface`** — one machine for every browse view. Feature supplies the (infinite) query + row renderer + filter config + bulk actions. Bakes `useInfiniteQuery` (never `maxPages`: `orb/windowed-infinite-query` refuses it, because a page window evicts the head of a list being scrolled) + `placeholderData: keepPreviousData` gated on `isPlaceholderData`, the virtual-list seal, the selection store, empty/loading/error, and the tail-fetch guard **off the virtualizer's own range** — no `react-intersection-observer`.
- **`useGatedQuery` / `skipToken`** — a null id yields `skipToken` (never builds the key); kills the `castId("")` sentinel (ESLint `orb/no-fake-disabled-id`). It returns a `UseQueryResult` and never suspends, so a `QueryBoundary` above it catches nothing.
- **`<QueryBoundary>`** — the `QueryErrorResetBoundary` → `ErrorBoundary onReset` handshake (a retry that actually refetches) + `useSuspenseQuery`/`useSuspenseQueries` (non-null data, Compiler-clean; queries-plural for parallel) + `useTransition` around pane switches (pairs with `<Activity>`). Every error boundary (this one, `MarkdownErrorBoundary`, sandbox-frame failures) attaches `captureOwnerStack()` in a DEV-only `onError` — owner-stack attribution for throws from deep inside sealed satellites; no-op in prod.
- **`createSavedEntityForm` / `createAutosaveEntityForm`** — the editor factories (§13.4 for the six-obligation contract + the surface map).
- **`@orb/ui/virtual-list` (generic) + `@orb/ui/message-list` (chat)** — BUILT (§11.3).
- **The central seams:** `invalidation.ts` event→`queryFilter` map (`orb/no-inline-invalidate-outside-seam`); bus→cache `onData` = buffer-local + `invalidate(readKey)`, never a 2nd store (`orb/bus-on-data-no-store-write`); stream writes through the pure reducer (`orb/chat-stream-writes-in-bus-only` refuses the `chatStream` name outside `packages/client/src/data/bus/chat-bus-writes.ts` and tests); queryKeys 100% tRPC-proxy (the `queryKey` selector of `no-restricted-syntax` in `eslint.config.ts`).
- **`QueryClient` defaults:** §6.1 (one home).
- **State — Zustand (§5), standardized:** one store mint per file · the field cap in `tooling/src/eslint/ui-policy.ts` · no exported minted store handle · `persist` with **`partialize` to the persisted key + a total/crash-proof `migrate`** (default `merge` is shallow) · the native factory option types require `version`, `partialize` and `migrate` (field presence only; they do not prove migration cannot throw) · `set(next, true)` **replace** for DU lifecycle transitions (a dropped field is a typecheck error) · `createEntityDraftStore` keeps the frozen `EMPTY` default-ref **and** adds `useShallow` for multi-field selectors (different jobs) · token-stream split from lifecycle (`subscribeWithSelector` + transient `subscribe`, zero renders) · dev-only `devtools`.

### 13.2 The standardization map — for surface X, reach for primitive Y (the cold-agent lookup)

| You are building… | Use | NOT |
| - | - | - |
| a browse/list/grid of entities | `createCollectionSurface` | a hand-wired query+list+filter |
| an entity edit/create form (≥3 fields) | a **form factory** (§13.4) | a hand-rolled `useAppForm` |
| a create/update/delete action | `createEntityMutation` | inline `useMutation` + `setQueryData` |
| a read that shows loading/error | `useSuspenseQuery` in `<QueryBoundary>` | a bare `useQuery` or `useGatedQuery` + `isPending` ladder |
| a conditional/disabled query | `useGatedQuery` (`skipToken`) | `castId("")` + `enabled` |
| a search/filter box over a big collection | `useDeferredValue(query, { initialValue })` feeding the list | a debounce hack · filtering inside a transition |
| a virtualized list | `@orb/ui/virtual-list` | raw `useVirtualizer` |
| the chat message list | `@orb/ui/message-list` | a hand-rolled scroll/anchor hook |
| a virtualized media/thumbnail grid | `@orb/ui/media-grid` | a lanes hack on virtual-list |
| a chart | `@orb/ui/chart` (+ `bar-list`/`histogram`/`stat-figure`) | raw `echarts` / a `<div style=width>` |
| a 1-D magnitude bar | `@orb/ui/meter` | a hand-rolled `<span style=width>` |
| cache invalidation | `invalidate(event)` (the seam) | inline `invalidateQueries` |
| global client state | one gated Zustand store | an exported store handle, a store over the field cap |
| an editor draft | `createEntityDraftStore` | a bespoke persist store |
| an entity list row (chats, presets, books, docs) | `@orb/ui/list-row` (leading · title/subtitle · trailing actions · `data-selected`) | a `Card interactive` or hand-rolled row |
| a settings row | `@orb/ui/field` with `orientation="horizontal"` (Base UI field context wires label/description/ids — the old `setting-row` seal died in the 1.7 migration) | hand-rolled label+control Stacks, manual `useId()` label pairing |
| bulk-select mode chrome | `@orb/ui/selection-bar` | a bespoke count+actions footer |
| an editor's save/dirty bar | `@orb/ui/save-bar` | a bespoke sticky footer |
| the ⌘K palette / any picker-with-search | `@orb/ui/command` (cmdk seal) | a hand-rolled filtered list |
| a keyboard-hint chip | `@orb/ui/kbd` | inline mono spans |
| a route / auth gate | Router `beforeLoad`+`redirect` (§6.1) | `useBlocker` for an in-app pane guard |
| the editor "unsaved? leave?" guard | a **hand-rolled in-app** guard off view-state | `useBlocker` (won't fire on a pane swap) |
| single-route pane transition | hand-rolled `document.startViewTransition()` | the router's VT (won't fire; `pathChanged` is constant) |

### 13.3 The new gates (machine-enforced — added by D54)

The D54 set (plan-time names; as-built in parens): `no-static-staletime-on-bus-keys` (built `orb/no-static-staletime`) · `no-inline-cache-surgery-in-stream` (built `orb/chat-stream-writes-in-bus-only`: it flags the `chatStream` name outside `packages/client/src/data/bus/chat-bus-writes.ts` and tests, so `createEntityMutation.onMutate` is untouched) · native persisted-store factory required-key types plus `orb/no-raw-zustand-persist` · `virtualizer-only-in-seal` (LIVE — dep-cruiser `ui-satellite-seals-*`) · the upstream linters `@tanstack/eslint-plugin-query` + `eslint-plugin-react-hooks` (LIVE — `eslint.config.ts`; the Compiler's Rules-of-React enforcement is mandatory, not optional).

The Form factory bakes: pill off `!isDefaultValue` · **no hand-rolled `fieldValuesEqual`** (lib does deep compare) · post-submit-effect `reset(saved)` · version-locked `dontUpdateMeta` + a guard test · `useSelector` (not `useStore`).

### 13.4 Where to use Form — the surface map (the under-use correction)

The §6.1 rule applied. **Trigger = ≥3 fields OR validation OR save/draft semantics** — *Form is for forms, not for "entities."* The six obligations the factories bake (verified FACTORY-ORIGINAL — no example or doc fixes them): seed-on-load · `key`-remount on id change · post-submit `reset(saved)` · the `seededRef + persistent-isDirty` reseed guard · the Zustand-`persist` draft mirror (autosave; OPTIONAL on saved, see the obligation-5 doctrine below) · `dontUpdateMeta` on non-user writes.

Factory column = the factory each surface uses (code is the truth). Entity editors autosave (D66 A4). An explicit-submit form is for creating something or for input that must not save half-typed.

| Surface | Factory (today) | Why |
| - | - | - |
| Character card editor | `createAutosaveEntityForm` | long authored text; saves as you type |
| Preset editor | `createAutosaveEntityForm` | many fields; saves as you type |
| World-info / lorebook entry | `createAutosaveEntityForm` | multi-field; saves as you type |
| Persona editor | `createAutosaveEntityForm` | multi-field |
| Group-chat create + config | `createAutosaveEntityForm` | immediate-commit chat law (no save-bar); the whole-object DU rebuild lives in the save fn |
| Room overrides (per-chat) | `createAutosaveEntityForm` | flip-and-it-saves |
| Settings panels (appearance / system / connection config) | `createAutosaveEntityForm` | many grouped toggles, save-on-change |
| Connection / credential add | `createSavedEntityForm` | multi-field + validation (never autosave a half-typed credential) |
| User-admin create user | `createSavedEntityForm` | multi-field + validation |
| D294 theme editor | `createAutosaveEntityForm` | the token subset (§12.1) |
| — stays controlled + Zod — | | search box · lone toggle · single rename · login (2-field): trivial, no toolkit tax |

**The under-use correction:** Form is for ANY multi-field / validation / save-or-draft surface — settings, connections, group config, theme, and user-admin all belong in a factory, not just the four entity editors.

**Obligation-5 — the crash-mirror `draft` slot:** only `createAutosaveEntityForm` takes a `draft` store. `createSavedEntityForm` has no draft slot: a saved form creates a row or takes a credential, and half-typed input never persists to browser storage. Every `createEntityDraftStore` name registers in `DEVICE_LOCAL_REGISTRY` (`packages/client/src/state/device-local-registry.ts`); the factory's name type is that registry's keys.

### 13.5 Deferred-with-a-committed-default forks (D54)

- **Editor draft layer** — DEFAULT: TanStack Form + the Zustand-`persist` draft store + the factory seed/dirty guards. Deferred upgrade: **TanStack DB** local-storage-collection + manual transactions would dissolve the dirty/reset/seed dance — revisit when TanStack DB hits 1.0 + a proven Form-editor recipe. **The factory IS the swap seam.**
- **Token enforcement** — DEFAULT Tailwind v4 + DTCG + gates; deferred **Panda `strictTokens`** (§3/§10).

### 13.6 The primitive-or-flag rule (non-negotiable)

The §13.2 map is the cold-agent contract: a surface not using its primitive is the review flag. The primitives + their gates shipped BEFORE the feature lanes (born-compliant) precisely so a feature can never land ahead of the gates that enforce it.

### 13.7 The `@orb/ui` primitive & CT structural contract (BUILT)

`@orb/ui` drifted into competing micro-conventions across parallel builds; this contract is the reconciled canonical shape, **machine-enforced by the `orb/ui-*` rules in `eslint.config.ts`** (private variants barrel, inline SVG, CT colors and providers, overlay anatomy). `tests/ui/primitive-trio.test.ts` checks the file trio, the variants naming and the default-export ban over every `primitives/` directory. The `data-slot` naming and co-located CT clauses have no machine check and stay review work: owner CSS keys on existing slot names, so a rename is a breaking change. This § is the WHY a clause exists. `ui-package-design.md` points here as the canonical home of the structural contract — the §-numbering is fixed; do not renumber it.

- **The primitive trio.** `primitives/<name>/` = `<name>.tsx` (named export, no default) + `index.ts` (the ONLY consumer import) + `variants.ts`, plus optional `handle.ts` (imperative `createHandle`). Variants-exempt allowlist (`VARIANTS_EXEMPT` in `tests/ui/primitive-trio.test.ts`): `aria-announcer`, `file-trigger`, `background-layer` (sealed satellites with no skin of their own); a part whose box takes axes beside a slot recipe exports a sibling `{camelName}<Part>Variants`, so the variant census reads those axes; `icons` takes the singular `icon.tsx` and `iconVariants`; `code-editor`/`content/*`/`markdown`/`lib` live outside `primitives/`; `layout/` shares one `variants.ts` for the kit.
- **Variants naming:** exactly one `tv()` export named **`{camelName}Variants`** (greppable, reserved-word-safe — `switch` forced the suffix anyway).
- **Variants are INTERNAL:** `index.ts` never re-exports `"./variants"` — re-exporting the tv config lets a feature compose raw variants and bypass the component skin, the exact "config leaks out of its owner" vector that rotted neo. A sibling primitive composing another's variants imports the **relative path**, never the public subpath.
- **Component internals:** props `extends {BaseUIProps | ComponentProps<"tag">}, VariantProps<typeof xVariants>`; a component takes `className` only when a caller passes it layout, and composes it as `cn(xVariants({…}), className)`; `className` is layout only for callers, and color, type, border, radius and shadow belong to props and variants; the raw Base UI component never escapes the seal; slots carry `data-slot="<name>-<part>"` (the CT locator surface).
- **Icons:** `@orb/ui/icons` is the ONE icon home (curated lucide re-export + `<Icon>` sizing wrapper, `size.icon-xs/sm/md/lg` = 12/16/20/24 at the authored root). The token-backed variants own ink size and optical stroke. **No inline `<svg>` glyphs in primitives** — control glyphs (checkmark, steppers, chevrons) render the lucide glyph inside the Base UI `Indicator` slot. `<svg>` is legal only under `packages/ui/src/**/charts/**` and `packages/ui/src/art/**` (geometry and art, not icons); `eslint.config.ts` ignores exactly those paths for `orb/ui-no-inline-svg`.
- **CT contract (`tests/ui/**`):** a primitive gets a co-located `<name>.ct.tsx` when its seal adds behavior no feature CT pins: its own logic, a virtualizer, or a state a feature cannot reach. Other primitives are covered through the feature surfaces that mount them; the [layer table](Spine-Testing.md#10-choosing-the-test-layer) picks cases by risk, never by a per-file quota. A primitive CT covers the R7 shapes that apply to it. Token color assertions use **`toHaveCSS(prop, TOKENS[path].value)`** against the generated map — never a hardcoded `oklch()`/hex literal (token values are generated and non-unique; a literal silently keeps passing against the OLD value after a `tokens.json` tweak). Global providers stack once in `tests/support/browser/ct-providers.tsx` via `beforeMount` — no inline `<*Provider>` in a `.ct.tsx` (fail-closed; drawer-local providers are the sole allowlist). `ThemeScope` applies per-case only when a theme override is supplied (it renders a real wrapper `<div>` that would shift the mount root). Overlay/surface primitives keep a co-located `<name>.fixtures.tsx` story — do NOT centralize fixtures, only providers.
- **Overlay anatomy (two sub-families — a naive "all overlays need a Positioner" false-fires):** anchored floats (popover/menu/select/autocomplete/tooltip) = Portal→`Positioner`→`Popup`; modals (dialog/alert-dialog/drawer) = `Backdrop`+`Popup`, correctly NO Positioner.
- **Pixel art: the kit gives the shape, the theme gives the color.** The Cozy Pixel kit enters only through `pnpm art:cozy-pixel` (`tooling/src/art/cozy-pixel.ts`), which writes `packages/ui/src/art/cozy-pixel/` with the kit's LICENSE. A frame, a meter bar, a portrait ring, a rule or a sky pattern ships as a mask: alpha is coverage, painted in the theme's ground role, and gray is ink, painted in the tone's solid. So every palette, `ThemeScope` and owner CSS recolors it, and no component branches on a theme. Only illustrations (pets, decor, emotes, loaders) keep the kit's colors, as content. One art pixel is `--pixel-unit`, a density slot of whole CSS pixels (`packages/ui/src/styles/tiers.css`), so the art scales in whole steps. Pixel art beside text that says the same thing is `aria-hidden`; the text, the meter value and the status label stay real text. The pixel skins are opt-in variants (UI-Density-Law §4.3), and `PixelScene` is the one pixel-art primitive of its own.
- **The dead package:** `@base-ui-components/react` (rc-era) is biome-banned (`noRestrictedImports`); the live package is `@base-ui/react`.

### 13.8 Primitive authoring rules (BINDING — the recurring-mistake preamble for every `@orb/ui` build/extension)

Codified after a full seal review found the same miss-class across agents: thin wraps that under-use Base UI, hand-roll what the lib ships, pick the wrong primitive, and theorize instead of test. **YAGNI is OFF for primitives — a committed primitive gets the FULL cold-read treatment; a missing native capability is a DEFECT, not a deferral.**

- **R1 — Read the shipped `.d.ts` FIRST, never memory or runtime probing.** `node_modules/@base-ui/react/<component>/**/*.d.ts`: the parts list, the Root props, the generics. The wrap is written against THAT surface, not a training-data recollection.
- **R2 — Expose the FULL native part + prop surface.** If Base UI ships it, the seal surfaces it (`Toast.Action`, `Field.Control`, `Menu.CheckboxItem`, `Select multiple`, `Slider` range, `Tabs.Indicator`, `Collapsible keepMounted`, …). A part may be omitted ONLY when a design decision makes it meaningless, documented inline with the reason.
- **R3 — Native-part-first: never hand-roll what the lib ships.** A hand-rolled checkmark, spinner SVG, chip, or dismiss button when Base UI/lucide has it is the seal failing its purpose. Grep the parts list before writing any `<svg>`/`<span>`/`<button>` inside a seal. A feature never reaches into a seal's DOM: it takes a prop, a ref or a part from the seal, and `orb/no-sealed-library-internals` refuses `cmdk-*`, `data-base-ui-*` and `.cm-*` strings outside `packages/ui/src`.
- **R4 — Pick the RIGHT primitive by VALUE TYPE:** multi-select / object-items / chips → **Combobox** (never Autocomplete); free-text + suggestions → **Autocomplete**; single-select fixed list → **Select**; confirm/destructive → **AlertDialog** (never Dialog); pressable on/off → **Toggle**; bound on/off state → **Switch**.
- **R5 — Extend the Base props type for passthrough** (`interface XProps extends BaseXRootProps` or a deliberate `Omit`). Never hand-pick a prop subset that silently drops the rest.
- **R6 — Empirical over theory: no root-cause claim without a failing test.** An "X breaks under Y" claim not backed by a red test is banned from the codebase.
- **R7 — Mandatory acceptance-test shapes:** a collection-prop primitive gets a CT where the parent re-renders passing a freshly-derived array; a Field-composable control gets a CT asserting label association + `aria-describedby` inside `<Field>`; every interactive primitive gets the 8 states (default · hover · focus-visible · active · disabled · loading · error · success) + keyboard operation + the a11y contract.
- **R8 — Verify LIVE-doc behavior the `.d.ts` can't show** (keyboard, animation data-attrs) at `base-ui.com/react/components/<name>`; record any API delta in the component doc-comment, factually.

### 13.9 Homing + the parked list

**The homing rule:** a factory that touches tRPC/Query/Form/Zustand types is CLIENT-side (`packages/client`); a pure component/DOM/string-math primitive is UI-side. The `@orb/ui` inclusion litmus: **domain-agnostic** (a `Button`, never a `CharacterCardTile`) AND ≥1 committed consumer. Domain components live in `client/features`.

**Deliberately NOT `@orb/ui` (adjudicated app-level — do not re-carve):** `resizable`/split panes (D54 dropped `react-resizable-panels`; the shell uses the §11.1 clamp-overlay — reopening it is a ledger decision) · `sheet` (folded into drawer side variants) · `label` (folded into `field`) · app-splash / route-error-fallback / dialog-state-gate (app-shell chrome) · proposal-diff, reasoning-block, swipe-strip, composer internals (feature components over the primitives) · CapabilityGrantList (no committed consumer/design yet — compose at feature level when one appears).

**Primitive deltas land under the §13.7 contract and the authoring rules in §13.8 — one governance home.** The D62 delta set (new `kbd`; `Text` `micro`/`caps`; decoupled `Avatar` size tokens `avatar-sm/md/lg`/`avatar-hero` + per-entity fallback hue; `Dialog` width variants `sm/md/lg/xl` + `full`; `EmptyState` `action`/`decoration` slots; `Skeleton` shimmer; `Button` `secondary` bordered + muted `ghost`) is BUILT — the code + `tokens.json` are the doc. **`table` IS an `@orb/ui` primitive** (built + exported `"./table"`): a data/analytics consumer is anticipated, so it is NOT re-carved to feature level. The table is consumed by `packages/client/src/features/tag/components/labels-suggestions.tsx`.

### 13.10 Namecraft — the accessible-name & control-name contract (BINDING; CT `accessible-name-quality.suite.ct.tsx`)

> **The thesis:** an agent — and a screen-reader user — drives this app through the accessibility tree, by
> **role + accessible name**. A generated Base UI `id` is WIRING (label↔control association, `aria-describedby`)
> and is **never a navigation target** — it is unstable across renders and carries no meaning. Therefore the
> NAME is the whole navigation surface, and a name that is empty, ambiguous, unstable, or divergent from the
> pixels makes a control unreachable no matter how well-formed its attributes are. `form-identity.suite.ct.tsx`
> asks whether a control is IDENTIFIED; this § asks whether it is FINDABLE. Both are required.
>
> Homed HERE, beside §13.7 (the primitive/CT structural contract) and §13.8 (primitive authoring rules),
> because naming is an AUTHORING rule that binds identically in `@orb/ui` and in `client/features` — the same
> governance home §13.9's last paragraph already claims for primitive deltas. The shell's landmark geography
> is `UI-Architecture-and-Layout.md` §4.1–4.2; this § governs what those landmarks are CALLED.

**N1 — Name source, in priority order (the first rule of ARIA use: prefer native, visible semantics over
ARIA attributes).** A **visible text label** beats `aria-labelledby` beats `aria-label`. Reach for `aria-label` only when there is no visible label (an icon-only
control) or when the visible text is too terse to stand alone. A redundant `aria-label` over adequate visible
text is a liability: it silently overrides the pixels and drifts from them.

**N2 — Label in Name (WCAG 2.5.3, AA — the §4a baseline).** When a control has BOTH visible text and an
`aria-label`, every word on screen must appear in the name. A voice-control user says what they see; an agent
matches on what it read. *Mechanically checked.* Two exclusions, both measured, both in the CT helper's header:
container/landmark roles (their content is their children, not their label) and value-bearing roles
(`combobox`/`textbox`/`slider`/`spinbutton` — their content is the current VALUE, so naming a `combobox`
"Bubble" would be the defect). A transient status announced through `aria-describedby` is a DESCRIPTION, not a
label, and is stripped before the comparison (the Members row's "responding" chip is the founding case). The same holds for any text a control's `aria-describedby` points at: a list row's subtitle is its description, never its name, and `packages/ui/src/primitives/list-row/list-row.tsx` owns that split. The accessibility scan judges apart a control that meets this rule when the vendor `label-content-name-mismatch` rule still flags it, because that rule wants every shown word as one run of the name; `tests/support/browser/accessibility-scan.ct.tsx` holds the case.

**N3 — Stable identity FIRST; volatile detail suffixed.** A name may carry live state or a value — and often
must, because with an `aria-label` the visible content is NOT announced — but the STABLE part leads, after
which everything volatile is suffixed behind a separator. `Talkativeness: Aria — talks 50%` ✅ /
`50% — Aria's talkativeness` ❌. Rationale: `getByRole(role, { name })` is a SUBSTRING match, so a
stable-prefixed name stays findable through every value change while a volatile-prefixed one does not.
This is also why the tri-state tag chip's `Filter by <tag>: <state> — <what activating does>` is CORRECT and
stays (`character-filter-chips.tsx` header): its identity leads, and a cycling control has no `aria-pressed`
value that could carry three states.

**N4 — Action-oriented, sentence-case, no role words.** Name a control by what activating it DOES
(`Chat with Aria Nightshade`, `Dismiss panel`), sentence-case, no trailing role noun — a `button` named
"Save button" or a `textbox` named "Name field" announces the role twice. The role is already in the tree.

**N5 — Unique within its scope.** Two same-role controls may share a name only when a NAMED ancestor
(`listitem`/`row`/`group`/`region`/`dialog`) disambiguates them — an agent scopes into the row first. Two
"Edit" buttons under the same scope are unresolvable. *Mechanically checked, scope-aware.* The house pattern
is to parameterize by the subject (`Actions for ${name}`, `Star ${name}`), which the library rows already do.

**N6 — Every landmark is named and distinguishable.** `nav`/`aside`/`region`/`search`/`form` carry an
`aria-label`; `banner`/`contentinfo`/`main` are singletons and need one only when a twin exists. Two landmarks
of one role never share a name. *Mechanically checked.* The shell is the reference: `navigation "Primary"`,
`complementary "<Section> list"` / `"<Section> details"`, `main "<Section> content"`.

**N7 — Heading structure is the reading skeleton.** A pane's headings descend without skipping; a section
title that is only a styled `Text` is invisible to the tree — use a real heading when it names a region of
content.

**N8 — The `name` ATTRIBUTE is a DATA KEY, not a label.** On a bound field it is the TanStack field name,
which `useBoundField` threads verbatim into `<Field name>` — it is the path into the form-state/config object,
so renaming one is a data migration, never a naming cleanup. **House style: `camelCase` mirroring the config
key** (`autoContinueRounds`, `depthPromptRole`), dotted for nesting (`chat.api`). Do not "improve" one to
kebab-case, and do not rename one without migrating the config key, its zod schema, its persisted rows and
every reader in the same commit.

**N9 — Identity-shaped inputs carry the spec `autocomplete` token.** `username` · `current-password` ·
`new-password` · `email` — and an explicit `off` where the field is identity-SHAPED but not the user's own
identity (an invite handle, a persona name, an API-key label). `off` is a decision, not an omission.

**Enforcement.** N2/N5/N6 plus "every interactive role has a non-empty name" are machine-checked by
the accessible-name-quality CT suite (a [restoration register](../plans/restoration-register/design.md) entry) over a growing roster of real feature stories;
adding a surface there is how a new pane joins the contract. N1/N3/N4/N7/N8/N9 are REVIEW rules — a CT that
tried to score whether a verb is the user's verb would be vacuous or wrong. The suite plants each defect class
as its own negative control, so a silently-broken predicate cannot make every surface pass.
