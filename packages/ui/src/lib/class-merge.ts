// The ONE tailwind-merge configuration and the TWO seams that ride it: `cn` and `tv`. Tailwind
// Variants composes raw ordinary/slot candidates with its internal merge disabled; Orb applies one
// configured final merge so the receipt sees the same candidates that decide the rendered output.
//
// WHY THIS FILE EXISTS (2026-08-02 root-fix). `@orb/ui/lib` used to re-export tailwind-variants' own
// `cn`, and configure the merger only through `createTV`. tailwind-variants keeps the twMerge config in
// MODULE-LEVEL MUTABLE STATE (`state.cachedTwMergeConfig`, dist/chunk-RZF76H2U.js) that `createTV`
// alone does NOT prime — it is written the first time a tv-built variants factory is actually CALLED.
// So the raw `cn` merged with an UNCONFIGURED tailwind-merge for as long as no variants module had run,
// and with the configured one afterwards: identical source, different result, decided by import-graph
// order. The failure is silent and visual — `cn("text-title", "text-muted-foreground")` returned only
// the color, because an unconfigured tailwind-merge reads the custom `--text-*` DTCG utilities as text
// COLORS and drops the size as a conflict. Building `cn` on our OWN configured merger makes the
// unconfigured one unrepresentable: there is no shared state left to lose a race with.
//
// Enforcers (a prose-only boundary is a wish — constitution §2): dep-cruiser seals both tailwind-merge and
// runtime tailwind-variants imports to this file. Type-only VariantProps imports remain legal.
import type { Config, DefaultClassGroupIds } from "tailwind-merge";
import { extendTailwindMerge, getDefaultConfig, validators } from "tailwind-merge";
import type { CnOptions, CnReturn, TV } from "tailwind-variants";
import { createTV, cx } from "tailwind-variants";
import { TOKENS } from "#tokens";
import type { CssMergeClassification } from "./css-merge-contract.ts";

export const CSS_MERGE_FAMILY_NAMES = [
  "color",
  "spacing",
  "radius",
  "aspect",
  "shadow",
  "blur",
  "border-width",
  "stroke-width",
  "font",
  "font-weight",
  "text",
  "leading",
  "tracking",
  "container",
  "width",
  "size",
  "height",
  "ease",
  "opacity",
] as const;
type CssMergeFamily = (typeof CSS_MERGE_FAMILY_NAMES)[number];

// The DTCG type-scale utilities are custom `--text-*`/`--leading-*`/`--tracking-*` namespaces, so
// tailwind-merge cannot classify them: it reads `text-title` as a text COLOR (dropping the size beside
// a real color class), and does not know `leading-body` conflicts with core `leading-tight` (keeping
// BOTH, leaving the winner to stylesheet source order, i.e. luck). The four-voice grammar
// (primitives/text/variants.ts) rides exactly this override — a voice re-spells leading/tracking over
// the size default — so an unregistered group is a silently-wrong line-height, not a lint nit.
// THE THREE TYPE SCALES ARE DERIVED, NOT HAND-LISTED — the rule the spacing block below states in
// full ("a token added to `tokens.json` is registered by existing"), finally applied to the namespaces that
// were written before it. The hand-lists here were missing `text-field` / `text-field-dense` and
// `leading-field` / `leading-field-dense` the whole time they existed, and the cost was not hypothetical: an
// unregistered size beside a real text COLOR is read as a second color and DROPPED, so `Combobox` and
// `Autocomplete` — whose control class lists end `… text-field leading-field text-foreground …` — painted
// no field step at all and re-armed the iOS focus zoom this repo had already fixed once.
// `Input` escaped only because its class lists carry no `text-<color>`. Deriving closes the class AND
// registers `text.code-field` / `leading.code-field` without a second edit.
// `--text-shadow-*` (`text-shadow-wordmark`) is Tailwind's text-shadow namespace and sits under `text.`, so the type scale is
// every `text.` token but those: left in, a shadow reads as a font size and evicts the size and the leading beside it.
const TEXT_SHADOW_PREFIX = "shadow-";
const TEXT_TOKEN_NAMES = scaleOf("text");
const TYPE_SCALE = TEXT_TOKEN_NAMES.filter((name) => !name.startsWith(TEXT_SHADOW_PREFIX));
const TEXT_SHADOW_SCALE = TEXT_TOKEN_NAMES.filter((name) => name.startsWith(TEXT_SHADOW_PREFIX)).map((name) => name.slice(TEXT_SHADOW_PREFIX.length));

const CUSTOM_CLASS_GROUPS = {
  "font-size": [{ text: TYPE_SCALE }],
  leading: [{ leading: scaleOf("leading") }],
  tracking: [{ tracking: scaleOf("tracking") }],
};

// THE SPACING SCALE (#146) — the same defect, one namespace wider. `--spacing-*` is a Tailwind THEME
// namespace, not a single utility family: it feeds `gap`/`gap-x`/`gap-y`, every `p`/`m` side and axis,
// `w`/`h`/`size`/`min-*`/`max-*`, `inset`/`top`…, `space-x|y`, `scroll-m*`/`scroll-p*` and `translate`.
// tailwind-merge's default spacing scale is `["px", isNumber]`, so `gap-tight` is opaque to it and
// survives beside `gap-field` — the winner then being whichever class Tailwind emitted LAST, which is
// alphabetical within the family and has nothing to do with which layer meant to override which. Two
// live instances were rendering right only by that accident (`CHIP_BOX`'s `gap-tight` over the control
// primitives' `gap-field` base; the `Section` root's `gap-tight` over its own `gap-block`), and one was
// rendering WRONG (a tab arm's `gap-0` losing to the tab base's `gap-field`).
//
// So this extends the THEME entry rather than enumerating class groups: one registration, every group
// Tailwind itself derives from the namespace — registering only `gap` would leave the identical latent
// bug in padding, in the sealed control HEIGHTS, and in every family added later. The scale is DERIVED
// from the generated token map, so a token added to `tokens.json` is registered by existing.
/** Every token name under one DTCG namespace, e.g. `radius.control` → `control`. The scale is DERIVED,
 *  never hand-listed: a token added to `tokens.json` is registered by existing. */
function scaleOf(namespace: string): string[] {
  const prefix = `${namespace}.`;
  return Object.keys(TOKENS)
    .filter((path) => path.startsWith(prefix))
    .map((path) => path.slice(prefix.length));
}

const SPACING_SCALE = scaleOf("spacing");

// THE OTHER CUSTOM NAMESPACES (#169) — the same latent defect, one namespace at a time.
//
// `--radius-*` feeds `rounded` and every corner/side variant of it. Live instance: Button's and Toggle's
// `shape` axis (`rounded-control` vs `rounded-full`) and Card's `elevated`/`nested` arms over its
// `rounded-base` — all of which kept BOTH classes and were decided by the emitted stylesheet's order.
const RADIUS_SCALE = scaleOf("radius");
// `--container-*` feeds `w`/`min-w`/`max-w`/`basis` (the `max-w-cq-*` container-query steps).
const CONTAINER_SCALE = scaleOf("container");
// `--width-*`, `--size-*` and `--height-*` are not tailwind-merge theme keys; the engine compiles their bare
// forms on some axes only (`w-<name>`, `size-<name>`, `h-<name>`), so lint refuses the bare forms and code spells
// the `(--namespace-name)` variable on every axis. The compiler still accepts the bare forms, so each registers
// as a classGroup extension (which concats onto the built-in group), derived from the token map.
const WIDTH_SCALE = scaleOf("width");
const SIZE_SCALE = scaleOf("size");
const HEIGHT_SCALE = scaleOf("height");
const ASPECT_SCALE = scaleOf("aspect");
const BLUR_SCALE = scaleOf("blur");
// `--shadow-*` (`shadow-overlay`, `shadow-glow`) feeds `shadow`; unregistered, a token beside `shadow-none` survives and the stylesheet order decides.
const SHADOW_SCALE = scaleOf("shadow");
const EASE_SCALE = scaleOf("ease");
// `--opacity-*` (`opacity-receded`) sits beside the stock numeric steps; unregistered, a stock step beside it survives.
const OPACITY_SCALE = scaleOf("opacity");
const STROKE_WIDTH_SCALE = scaleOf("stroke-width");
// `--border-width-*` (`border-hairline`, `border-s-rule`) is a width, but tailwind-merge reads an unknown `border-<name>`
// as a border colour, so a later edge colour (`border-tone-edge`) evicted the width and left a ring at zero width. Each
// side group takes the scale too. A ring width has no theme namespace here: it is spelled `ring-(length:--border-width-rule)`,
// which tailwind-merge already reads as a width, so no ring group is registered.
const BORDER_WIDTH_SCALE = scaleOf("border-width");
const BORDER_WIDTH_SIDES = ["x", "y", "s", "e", "t", "r", "b", "l", "bs", "be"] as const;
const BORDER_WIDTH_GROUPS = {
  "border-w": [{ border: BORDER_WIDTH_SCALE }],
  ...Object.fromEntries(BORDER_WIDTH_SIDES.map((side) => [`border-w-${side}`, [{ [`border-${side}`]: BORDER_WIDTH_SCALE }]])),
};

// The focus ring's offset is spelled `ring-offset-(length:--focus-ring-offset)`. tailwind-merge's offset width takes a
// number or an arbitrary length only, so the variable form fell to the offset COLOR group and `ring-offset-sidebar`
// evicted it, leaving a ring with no offset. Registering the variable length keeps both.
const RING_OFFSET_WIDTH = [{ "ring-offset": [validators.isArbitraryVariableLength] }];

const CLASS_GROUPS = {
  ...CUSTOM_CLASS_GROUPS,
  ...BORDER_WIDTH_GROUPS,
  "ring-offset-w": RING_OFFSET_WIDTH,
  w: [{ w: WIDTH_SCALE }],
  size: [{ size: SIZE_SCALE }],
  h: [{ h: HEIGHT_SCALE }],
  "min-h": [{ "min-h": HEIGHT_SCALE }],
  "max-h": [{ "max-h": HEIGHT_SCALE }],
  opacity: [{ opacity: OPACITY_SCALE }],
  "stroke-w": [{ stroke: STROKE_WIDTH_SCALE }],
};
const THEME = {
  spacing: SPACING_SCALE,
  radius: RADIUS_SCALE,
  container: CONTAINER_SCALE,
  aspect: ASPECT_SCALE,
  blur: BLUR_SCALE,
  shadow: SHADOW_SCALE,
  "text-shadow": TEXT_SHADOW_SCALE,
  ease: EASE_SCALE,
};

const SIZING_UTILITIES = [
  "w",
  "h",
  "size",
  "min-w",
  "max-w",
  "min-h",
  "max-h",
  "inline",
  "block",
  "min-inline",
  "max-inline",
  "min-block",
  "max-block",
  "basis",
];
const BORDER_UTILITIES = ["border", ...BORDER_WIDTH_SIDES.map((side) => `border-${side}`)];

// Each family a theme key names answers with its own name, and every other key with nothing.
const THEME_PROBE: Record<string, readonly string[]> = Object.fromEntries(CSS_MERGE_FAMILY_NAMES.map((family) => [family, [family]]));
type ClassDefinitions = Config<string, string>["classGroups"][string];

/** Every `[family, utility]` pair under a class group: the merger's own config says which utilities a theme feeds, so a new utility joins its family unlisted. */
function themeFeeds(utility: string, definitions: ClassDefinitions): readonly (readonly [family: string, utility: string])[] {
  return definitions.flatMap((definition) => {
    if (typeof definition === "string") {
      return [];
    }
    if (typeof definition === "function") {
      return "isThemeGetter" in definition ? definition(THEME_PROBE).flatMap((family) => (typeof family === "string" ? [[family, utility] as const] : [])) : [];
    }
    return Object.entries(definition).flatMap(([key, nested]) => themeFeeds([utility, key].filter(Boolean).join("-"), nested));
  });
}

// `leading` also takes the spacing theme as a bare number, but a line height is never a spacing class.
const THEME_FEEDS = Object.values<ClassDefinitions>(getDefaultConfig().classGroups)
  .flatMap((group) => themeFeeds("", group))
  .filter(([family, utility]) => family !== "spacing" || utility !== "leading");

/** The families no theme key feeds: their scales reach the merger as plain class groups here. */
const UNTHEMED_UTILITIES: Record<CssMergeFamily, readonly string[] | null> = {
  "border-width": BORDER_UTILITIES,
  "stroke-width": ["stroke"],
  width: SIZING_UTILITIES,
  size: SIZING_UTILITIES,
  height: SIZING_UTILITIES,
  opacity: ["opacity"],
  color: null,
  spacing: null,
  radius: null,
  aspect: null,
  shadow: null,
  blur: null,
  font: null,
  "font-weight": null,
  text: null,
  leading: null,
  tracking: null,
  container: null,
  ease: null,
};

/** A class belongs to a family only through a utility that family feeds: `flex-col` is no spacing class, though `col` is a spacing token. */
const familyUtilities = (family: CssMergeFamily): readonly string[] => [
  ...THEME_FEEDS.filter(([fed]) => fed === family).map(([, utility]) => utility),
  ...(UNTHEMED_UTILITIES[family] ?? []),
];

const familyScale = (family: CssMergeFamily): readonly string[] => (family === "text" ? TYPE_SCALE : scaleOf(family));
const FAMILY_SCALES = CSS_MERGE_FAMILY_NAMES.map((family) => ({ family, utilities: familyUtilities(family), tokens: new Set(familyScale(family)) }));
const FAMILY_OF_VARIABLE = new Map<string, CssMergeFamily>(
  FAMILY_SCALES.flatMap(({ family, tokens }) => [...tokens].map((token) => [`--${family}-${token}`, family] as const)),
);
const VARIABLE_VALUE = /\((?:[a-z-]+:)?(--[^)]+)\)$/u;

/** The token family a class draws on: its utility with a token of that family, or the family's own variable (`block-(--size-control-sm)`). */
function familyOf(className: string): CssMergeFamily | undefined {
  const base = baseUtility(className).replace(/^-/u, "");
  const variable = VARIABLE_VALUE.exec(base)?.[1];
  if (variable !== undefined) {
    return FAMILY_OF_VARIABLE.get(variable);
  }
  return FAMILY_SCALES.find(({ utilities, tokens }) =>
    utilities.some((utility) => base.startsWith(`${utility}-`) && tokens.has(base.slice(utility.length + 1))),
  )?.family;
}

function conflictAxis(loser: string, winner: string): string {
  const family = familyOf(loser) ?? familyOf(winner);
  return family === undefined ? "tailwind-core" : `orb:${family}`;
}

// CROSS-GROUP EVICTION — the defect made detectable.
//
// `conflictAxis` above answers "which orb family is this conflict ABOUT", and it tags a pair `orb:<family>`
// when EITHER side carries a family token. That made a scale-vs-COLOR eviction — `text-field` dropped by
// `text-foreground`, because `text-field` was unregistered and tailwind-merge read it as a second text
// COLOR — indistinguishable from a legitimate size-over-size override, so the trace filed it as a normal
// receipt and shipped. An eviction ACROSS class groups is not an override at all: it is the merger
// mis-classifying a utility, and the rendered result is a declaration that silently never paints.
//
// THE DISCRIMINATOR IS COLOR-NESS UNDER A SHARED UTILITY PREFIX, not "one side carries a scale token".
// The broader reading is unusable: a custom token overriding a CORE keyword on the same axis (`gap-block`
// over `gap-0`, `h-(--size-control-sm)` over `h-auto`, `rounded-control` over `rounded-none`, `leading-body` over
// `leading-tight`) also has a token on exactly one side, and every one of those is a LEGITIMATE override
// tests/ui/class-merge-trace.test.ts pins by name. What cannot be legitimate is an eviction between a color utility and a
// non-color one: Tailwind's color groups (text-color, bg-color, border-color, …) conflict only with
// themselves, so if the merger made one evict the other it has put them in one group by mistake.
//
// Both sides must share a color-capable prefix, because that is the only place the two vocabularies meet —
// `text-` is font-size AND text-color, `border-` is width AND color. An arbitrary value (`bg-[#fff]`) is
// unclassifiable from the class name alone and is left to the ordinary conflict arm rather than guessed at.
const COLOR_CAPABLE_PREFIXES = ["inset-ring", "inset-shadow", "text", "bg", "border", "outline", "ring", "shadow", "decoration", "divide", "stroke"] as const;
// Tailwind's own color vocabulary. Recognizing it is what keeps a core-color override (`text-red-500`
// dropped by `text-foreground`) out of the instrument-error arm — both sides are colors, one group.
const CORE_COLOR_NAMES = new Set(["current", "inherit", "transparent", "black", "white"]);
const CORE_PALETTE_STEP = /^[a-z]+-\d{2,3}$/u;
const COLOR_TOKEN_NAMES = new Set(scaleOf("color"));

// A colon inside a value (`ring-(length:--border-width-rule)`, or a `has-` selector whose brackets hold one) belongs to the value, not to a modifier.
function modifiersEnd(className: string): number {
  let depth = 0;
  let end = 0;
  for (let index = 0; index < className.length; index += 1) {
    const char = className.charAt(index);
    depth += "([".includes(char) ? 1 : 0;
    depth -= ")]".includes(char) ? 1 : 0;
    end = char === ":" && depth === 0 ? index + 1 : end;
  }
  return end;
}

/** `hover:text-foreground/50!` → `text-foreground`: the merge groups a class by its base utility, so the
 *  modifier prefix, the important marker and the opacity postfix are all stripped before classification. */
function baseUtility(className: string): string {
  const afterModifiers = className.slice(modifiersEnd(className));
  const withoutImportant = afterModifiers.startsWith("!") ? afterModifiers.slice(1) : afterModifiers.replace(/!$/u, "");
  const slash = withoutImportant.indexOf("/");
  return slash === -1 ? withoutImportant : withoutImportant.slice(0, slash);
}

/** The longest color-capable prefix this class is built on, or `undefined` when it is on none of them or
 *  carries an arbitrary value (which the class name cannot classify). */
function colorCapableSplit(className: string): { readonly prefix: string; readonly name: string } | undefined {
  const base = baseUtility(className);
  if (base.includes("[")) {
    return;
  }
  let found: { readonly prefix: string; readonly name: string } | undefined;
  for (const prefix of COLOR_CAPABLE_PREFIXES) {
    if (base.startsWith(`${prefix}-`) && (found === undefined || prefix.length > found.prefix.length)) {
      found = { prefix, name: base.slice(prefix.length + 1) };
    }
  }
  return found;
}

function isColorName(name: string): boolean {
  return COLOR_TOKEN_NAMES.has(name) || CORE_COLOR_NAMES.has(name) || CORE_PALETTE_STEP.test(name);
}

function classifyConflict(loser: string, winner: string): CssMergeClassification {
  const loserSplit = colorCapableSplit(loser);
  const winnerSplit = colorCapableSplit(winner);
  if (loserSplit !== undefined && winnerSplit !== undefined && loserSplit.prefix === winnerSplit.prefix) {
    const loserIsColor = isColorName(loserSplit.name);
    if (loserIsColor !== isColorName(winnerSplit.name)) {
      const color = loserIsColor ? loser : winner;
      const other = loserIsColor ? winner : loser;
      return {
        kind: "cross-group",
        detail: `cross-group eviction under the "${loserSplit.prefix}-" prefix: "${loser}" was evicted by "${winner}" — "${color}" is a COLOR utility and "${other}" is not, so they are different Tailwind class groups and BOTH must survive. The merger is mis-classifying one of them (an unregistered custom token reads as a color — #2450).`,
      };
    }
  }
  return { kind: "conflict", axis: conflictAxis(loser, winner) };
}

type MergeClassList = (classList: string) => string;
type ClassifyConflict = (loser: string, winner: string) => CssMergeClassification;
type CssMergeObserver = (classList: string, output: string, merge: MergeClassList, classify: ClassifyConflict) => void;

let cssMergeObserver: CssMergeObserver | undefined;

/** Dev/test instrumentation registers here; production keeps no trace implementation in its graph. */
export function setCssMergeObserver(observer: CssMergeObserver): void {
  cssMergeObserver = observer;
}

// A logical utility and its physical twin set the same declaration in the horizontal-tb left-to-right writing
// mode this app renders in, but tailwind-merge keeps them in separate class groups, so `cn("border-l-2",
// "border-s-0")` kept both and the stylesheet order chose the width. Each pair is one axis here, both ways, for
// every sided family: sizing, padding, margin, inset, border width and colour, corner radius, scroll margin and
// padding. The physical axis groups (`px`, `rounded-t`, …) also evict the logical sides they cover.
const LOGICAL_TWINS: readonly (readonly [physical: DefaultClassGroupIds, logical: DefaultClassGroupIds])[] = [
  ["w", "inline-size"],
  ["min-w", "min-inline-size"],
  ["max-w", "max-inline-size"],
  ["h", "block-size"],
  ["min-h", "min-block-size"],
  ["max-h", "max-block-size"],
  ["pl", "ps"],
  ["pr", "pe"],
  ["pt", "pbs"],
  ["pb", "pbe"],
  ["ml", "ms"],
  ["mr", "me"],
  ["mt", "mbs"],
  ["mb", "mbe"],
  ["left", "start"],
  ["right", "end"],
  ["top", "inset-bs"],
  ["bottom", "inset-be"],
  ["border-w-l", "border-w-s"],
  ["border-w-r", "border-w-e"],
  ["border-w-t", "border-w-bs"],
  ["border-w-b", "border-w-be"],
  ["border-color-l", "border-color-s"],
  ["border-color-r", "border-color-e"],
  ["border-color-t", "border-color-bs"],
  ["border-color-b", "border-color-be"],
  ["rounded-l", "rounded-s"],
  ["rounded-r", "rounded-e"],
  ["rounded-tl", "rounded-ss"],
  ["rounded-tr", "rounded-se"],
  ["rounded-br", "rounded-ee"],
  ["rounded-bl", "rounded-es"],
  ["scroll-ml", "scroll-ms"],
  ["scroll-mr", "scroll-me"],
  ["scroll-mt", "scroll-mbs"],
  ["scroll-mb", "scroll-mbe"],
  ["scroll-pl", "scroll-ps"],
  ["scroll-pr", "scroll-pe"],
  ["scroll-pt", "scroll-pbs"],
  ["scroll-pb", "scroll-pbe"],
];

// Axis utilities that tailwind-merge already resolves over the physical sides, extended to the logical twins.
// Tailwind emits every logical corner and side before the physical sides, so a logical class written after a physical
// side it overlaps (`rounded-t-card` then `rounded-ss-none`) can win its corners only by evicting that side.
const LOGICAL_AXIS_CONFLICTS: Partial<Record<DefaultClassGroupIds, readonly DefaultClassGroupIds[]>> = {
  size: ["inline-size", "block-size"],
  "rounded-t": ["rounded-ss", "rounded-se"],
  "rounded-b": ["rounded-es", "rounded-ee"],
  "rounded-s": ["rounded-tl", "rounded-bl", "rounded-t", "rounded-b"],
  "rounded-e": ["rounded-tr", "rounded-br", "rounded-t", "rounded-b"],
  "rounded-ss": ["rounded-t", "rounded-l"],
  "rounded-se": ["rounded-t", "rounded-r"],
  "rounded-es": ["rounded-b", "rounded-l"],
  "rounded-ee": ["rounded-b", "rounded-r"],
};

function logicalConflicts(): Partial<Record<DefaultClassGroupIds, readonly DefaultClassGroupIds[]>> {
  const conflicts: Partial<Record<DefaultClassGroupIds, DefaultClassGroupIds[]>> = {};
  for (const [physical, logical] of LOGICAL_TWINS) {
    conflicts[physical] = [logical];
    conflicts[logical] = [physical];
  }
  for (const [group, evicted] of Object.entries(LOGICAL_AXIS_CONFLICTS) as [DefaultClassGroupIds, readonly DefaultClassGroupIds[]][]) {
    conflicts[group] = [...(conflicts[group] ?? []), ...evicted];
  }
  return conflicts;
}

/** The configured tailwind-merge instance — built once, at module scope, from the customizations above. */
const mergeClasses = extendTailwindMerge({
  extend: { classGroups: CLASS_GROUPS, theme: THEME, conflictingClassGroups: logicalConflicts() },
});

/**
 * Join class values (strings / arrays / `{cls: cond}` objects, like clsx) and resolve Tailwind
 * conflicts through the CONFIGURED merger. Returns `undefined` for an empty result — the exact
 * contract tailwind-variants' `cn` had, so this is a drop-in for every existing call site.
 */
export function cn(...classes: CnOptions): CnReturn {
  const joined = cx(...classes);
  if (joined === undefined) {
    return;
  }
  const output = mergeClasses(joined);
  cssMergeObserver?.(joined, output, mergeClasses, classifyConflict);
  // `|| undefined` not `??`: tailwind-merge returns "" for an all-dropped list, and the contract is
  // undefined-when-empty (a `className=""` attribute would otherwise appear where none did before).
  return output || undefined;
}

type RuntimeSlots = Readonly<Record<string, (...args: unknown[]) => string>>;
type RuntimeVariantResult = string | RuntimeSlots | undefined;
type RuntimeVariantComponent = ((...args: unknown[]) => RuntimeVariantResult) & Readonly<Record<string, unknown>>;

const composeVariants = createTV({ twMerge: false });

function finalizeVariantResult(result: RuntimeVariantResult): string | RuntimeSlots {
  if (typeof result === "string" || result === undefined) {
    // Tailwind Variants' public TV contract returns `string`, including an empty recipe. `cn` keeps its
    // own undefined-when-empty contract, so normalize only at this adapter boundary instead of lying to
    // TypeScript about TV's return shape.
    return cn(result) ?? "";
  }
  const slots: Record<string, (...args: unknown[]) => string> = {};
  for (const [slot, render] of Object.entries(result)) {
    slots[slot] = (...args: unknown[]): string => cn(render(...args)) ?? "";
  }
  return slots;
}

function wrapVariantComponent<Component extends RuntimeVariantComponent>(component: Component): Component {
  // Proxy preserves Tailwind Variants' generic callable type and attached recipe metadata while routing
  // every invocation through Orb's configured final merge. A cast here would erase the API mismatch that
  // caught the old undefined return; the platform's Proxy type keeps Component exact.
  return new Proxy(component, {
    apply(target, thisArg, args): RuntimeVariantResult {
      return finalizeVariantResult(Reflect.apply(target, thisArg, args));
    },
  });
}

/** Tailwind Variants composes raw candidates; every returned ordinary/slot string gets one Orb merge. */
export const tv: TV = new Proxy(composeVariants, {
  apply(target, thisArg, args): RuntimeVariantComponent {
    // `TV`'s overloads resolve to `any` through `Reflect.apply`; every one of them returns a variant component.
    return wrapVariantComponent(Reflect.apply(target, thisArg, args) as RuntimeVariantComponent);
  },
});
