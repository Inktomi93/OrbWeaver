// The native Stylelint configuration: stylelint-config-standard over the hand-written sheets, with Tailwind's
// directives declared, the house value allow-lists, and the orb/ rules (client-architecture-lockdown.md §4.4).
// Biome formats CSS and lints nothing in it, so every CSS check has one owner here.
import { join } from "node:path";
import { appearanceChannelName } from "@orb/kit/appearance-manifest";
import { unsupportedAtFloor } from "@orb/tooling/browser-support";
import { TOKENS, TONES } from "@orb/ui/tokens";
import type { Config } from "stylelint";
import { appearanceChannelVocabulary } from "./packages/client/appearance-channel.build.ts";
import { BROWSER_TARGETS, HARMLESS_WHEN_UNSUPPORTED } from "./packages/client/browser-targets.ts";
import tokens from "./packages/ui/src/tokens/tokens.json" with { type: "json" };
import { browserSupportCssPlugin } from "./stylelint-browser-support.ts";
import { CUSTOM_PROPERTY_RULES } from "./stylelint-custom-properties.ts";
import {
  APPEARANCE_UNIT_CONVERSION,
  CSS_RULES,
  FONT_SIZE_VALUES,
  FONT_WEIGHT_TOKEN,
  FONT_WEIGHT_VALUES,
  LENGTH_FROM_TOKENS,
  LENGTH_PROPERTIES,
  LETTER_SPACING_VALUES,
  TEXT_STEP,
  Z_INDEX_VALUES,
} from "./stylelint-rules.ts";
import { declaredCustomProperties } from "./tooling/src/floor/shared-facts/custom-properties.ts";

const leadings = Object.keys(tokens.leading)
  .filter((name) => !name.startsWith("$"))
  .map((name) => `var(--leading-${name})`);

/** The rem value of every dimension token in a vault group, which a query's hand-spelled threshold must equal. */
function remSteps(group: Record<string, unknown>): number[] {
  return Object.entries(group)
    .filter(([name]) => !name.startsWith("$"))
    .flatMap(([, step]) => (isDimensionToken(step) ? [step.$value.value] : []));
}

function isDimensionToken(step: unknown): step is { readonly $value: { readonly value: number } } {
  return typeof step === "object" && step !== null && "$value" in step;
}

const thresholdSteps = { container: remSteps(tokens.container), media: remSteps(tokens.breakpoint) };

/** Tailwind's own at-rules and functions (tailwindcss.com/docs/functions-and-directives). */
const TAILWIND_AT_RULES = ["theme", "utility", "variant", "custom-variant", "source", "reference", "apply", "config", "plugin"];
const TAILWIND_FUNCTIONS = ["--theme", "--spacing", "--alpha"];

const SHEETS = [
  "packages/ui/src/styles/theme.css",
  "packages/ui/src/styles/tiers.css",
  "packages/ui/src/styles/primitives.css",
  "packages/ui/src/styles/waystone.css",
  "packages/ui/src/styles/weave.css",
  "packages/client/src/styles/globals.css",
  "packages/client/src/styles/platform.css",
  "packages/client/src/features/app-shell/surfaces/shell/grid.css",
  "packages/client/src/features/app-shell/surfaces/shell/motion.css",
  "packages/client/src/features/app-shell/surfaces/shell/panels.css",
  "packages/client/src/features/app-shell/surfaces/shell/chrome.css",
].map((relative) => join(import.meta.dirname, relative));

/** The slots a shell region selector may name: what the shell renders, plus the room and list-header carriers its geometry and motion coordinate. */
const SHELL_SLOTS = [
  // Rendered by the app-shell feature.
  "panel-overlay-close",
  "context-bracket-band",
  "context-tab-strip",
  "context-rail-fade",
  // The list pane header the shell sheds on a phone and counters through a FLIP.
  "list-pane-title",
  "list-pane-action",
  "list-pane-identity",
  "list-pane-back",
  // The room's carriers that the centred counter and the flank motion move with the content track.
  "chat-room-surface",
  "chat-room-body",
  "chat-room-flank-row",
  "chat-room-composer-region",
  // The LIST page's rows, which a short pane floors while the page scrolls around them.
  "library-list-scroll",
  "library-list-bounded",
  // The room's plugin column, whose slide and lift ride the shell's motion tokens in the panel sheet.
  "chat-thread-flank",
];
const SHELL_CLASSES = ["orb-chat-track", "orb-composer-track"];

const appearance = appearanceChannelVocabulary();
// The D336 tones that carry a base `--color-*` token; neutral binds the ramp instead and has none.
const INTENT_COLORS = TONES.filter((tone) => `color.${tone}` in TOKENS);
// The one declaration the font-scale setting reaches the ramp through: the root size every `--text-*` rem step multiplies.
const ROOT_FONT_SCALE = `calc(100% * var(${appearanceChannelName("fontScale")}))`;
// The disabled look's one home is packages/ui/src/lib/disabled-state.ts (D355), so a sheet names no disabled state. The one
// exception is the disabled CTA ring: it is a pseudo-element painted in the `ui` layer, which sorts after `utilities`, so a
// class from that home could reach it only with the important modifier.
const DISABLED_SELECTOR = /:disabled|\[(?:data|aria)-disabled/;
const CTA_DISABLED_RING = '[data-slot="button"][data-cta]:is(:disabled, [data-disabled]):not([aria-busy="true"])::after';
const DISABLED_SELECTOR_MESSAGE = "A disabled look spelled in a sheet; compose the control kind's constant from packages/ui/src/lib/disabled-state.ts (D355).";
const disabledSelectorRule = (refused: RegExp): [RegExp[], { message: string }] => [[refused], { message: DISABLED_SELECTOR_MESSAGE }];
const DISABLED_SELECTOR_BUT_CTA_RING = new RegExp(`^(?!${RegExp.escape(CTA_DISABLED_RING)}$).*(?:${DISABLED_SELECTOR.source})`, "s");
// Class recipes write custom properties too; both native variable rules use the same declaration inventory.
const CUSTOM_PROPERTIES = Object.fromEntries([...declaredCustomProperties(import.meta.dirname)].map((name) => [name, "initial"]));

const config: Config = {
  extends: ["stylelint-config-standard"],
  // Codemod fixtures are data: an input spells the old form on purpose. The DevTools frontend closure is vendored bytes
  // its manifest pins by checksum, outside every lint population, the same as Biome's and ESLint's.
  ignoreFiles: ["**/dist/**", "**/node_modules/**", "**/codemods/*/tests*/**", "tooling/src/snap/lib/devtools-frontend/**"],
  plugins: [
    ...CSS_RULES,
    ...CUSTOM_PROPERTY_RULES,
    browserSupportCssPlugin(unsupportedAtFloor(BROWSER_TARGETS)),
    "stylelint-value-no-unknown-custom-properties",
    "stylelint-plugin-logical-css",
  ],
  reportNeedlessDisables: true,
  reportDescriptionlessDisables: true,
  reportUnscopedDisables: true,
  reportInvalidScopeDisables: true,
  rules: {
    "orb/rule-in-layer": true,
    "orb/no-duplicate-layer-block": true,
    "orb/motion-token-purity": true,
    "orb/no-raw-color-in-css": true,
    "orb/rest-transform-grid": [true, { reportDisables: true }],
    "orb/no-raw-media-condition": true,
    "orb/query-threshold-from-token": [true, thresholdSteps],
    "orb/shadow-from-ingredients": true,
    "orb/appearance-name-in-manifest": [true, appearance],
    "orb/browser-support-css": [true, { harmless: HARMLESS_WHEN_UNSUPPORTED, compiledAtRules: TAILWIND_AT_RULES }],
    "orb/no-undeclared-var-fallback": true,
    "orb/no-lifecycle-keyframes": true,
    "orb/font-scale-on-root": [true, { value: ROOT_FONT_SCALE }],
    "orb/no-arbitrary-apply": true,
    "orb/no-intent-color-recipe": [true, { intents: INTENT_COLORS }],
    // Compositor hacks: a permanent layer hint or a backface flip promotes a layer the browser would not, and costs memory on
    // the small devices this app runs on. Animate transform, translate, scale, rotate, opacity and filter.
    "property-disallowed-list": ["/^--leading-[a-z-]+$/", "will-change", "backface-visibility", "-webkit-overflow-scrolling"],
    "declaration-property-value-disallowed-list": {
      "/^(?:-webkit-)?transform$/": ["/translate(?:3d|Z)\\(/i"],
      // `all` fades a focus ring and animates the layout vars Base UI recomputes live; a transition names its properties.
      "/^transition(?:-property)?$/": ["/(?:^|[\\s,])all(?:$|[\\s,])/i"],
    },
    "declaration-property-value-allowed-list": {
      "line-height": [...leadings, "/^var\\(--orb-tier-[a-z-]+-leading\\)$/"],
      "/^--orb-tier-[a-z-]+-leading$/": leadings,
      [LENGTH_PROPERTIES]: [LENGTH_FROM_TOKENS, APPEARANCE_UNIT_CONVERSION],
      "z-index": [...Z_INDEX_VALUES],
      "font-weight": [...FONT_WEIGHT_VALUES],
      "/^--orb-tier-[a-z-]+-weight$/": [FONT_WEIGHT_TOKEN],
      "letter-spacing": [...LETTER_SPACING_VALUES],
      // A raw size, a keyword, a percentage or a viewport unit leaves the ramp, and the last ignores the font-scale setting.
      "/^font-size$/i": [...FONT_SIZE_VALUES, ROOT_FONT_SCALE],
      "/^--orb-tier-[a-z-]+-size$/": [TEXT_STEP],
      font: ["inherit"],
    },
    "at-rule-no-unknown": [true, { ignoreAtRules: TAILWIND_AT_RULES }],
    // `@apply` takes a utility name, which the prelude grammar does not know.
    "at-rule-prelude-no-invalid": [true, { ignoreAtRules: ["apply"] }],
    "function-no-unknown": [true, { ignoreFunctions: TAILWIND_FUNCTIONS }],
    // Tailwind processes the string form of `@import`.
    "import-notation": "string",
    // The vault's DTCG colour components are numbers and the generator emits them unchanged, so the served value reads against its source.
    "alpha-value-notation": "number",
    "lightness-notation": "number",
    "hue-degree-notation": "number",
    // Tailwind's namespace resets (`--spacing-*: initial`) end in the wildcard.
    "custom-property-pattern": [
      "^([a-z][a-z0-9]*)(-[a-z0-9]+)*(-\\*)?$",
      { message: (name: string) => `Expected custom property name "${name}" to be kebab-case` },
    ],
    // A rem spelled from a half pixel needs five decimals (10.5px is 0.65625rem).
    "number-max-precision": 5,
    // Font family names are not keywords.
    "value-keyword-case": ["lower", { ignoreProperties: ["/^--font-/"] }],
    // Biome formats the sheets; stylelint does not judge blank lines.
    "at-rule-empty-line-before": null,
    "comment-empty-line-before": null,
    "custom-property-empty-line-before": null,
    "declaration-empty-line-before": null,
    "rule-empty-line-before": null,
    // The sheets' structural maxima, measured; a selector past them is a new specificity trick.
    "selector-max-specificity": "0,9,0",
    "selector-max-compound-selectors": 5,
    "max-nesting-depth": [1, { ignoreAtRules: ["variant"] }],
    "selector-max-id": 0,
    "selector-no-qualifying-type": true,
    "selector-disallowed-list": disabledSelectorRule(DISABLED_SELECTOR),
    "declaration-no-important": true,
    "property-no-vendor-prefix": true,
    "value-no-vendor-prefix": true,
    "declaration-property-value-no-unknown": true,
    "comment-word-disallowed-list": [["/#\\d+/", "/\\b[A-Z]+-\\d+\\b/", "former", "previously", "load-bearing", "used to", "measured"]],
    "csstools/value-no-unknown-custom-properties": [
      true,
      {
        importFrom: [...SHEETS, { customProperties: CUSTOM_PROPERTIES }],
      },
    ],
    // `overflow-block` and `overflow-inline` are Safari 26, and the floor is Safari 18, so the two axes stay spelled `overflow-y` and `overflow-x`.
    "logical-css/require-logical-properties": [true, { ignore: ["overflow-x", "overflow-y"] }],
    "logical-css/require-logical-keywords": true,
    // The viewport units stay physical: `dvh` and `dvw` are the iPhone platform rules the owner keeps.
    "logical-css/require-logical-units": null,
  },
  overrides: [
    {
      // The shell paints its own regions from tokens and never skins a component (client-architecture-lockdown.md §4.2).
      files: ["packages/client/src/features/app-shell/surfaces/shell/*.css"],
      rules: {
        "orb/shell-paint-law": [true, { slots: SHELL_SLOTS, classes: SHELL_CLASSES }],
        "color-named": "never",
      },
    },
    {
      // Generated from the vault: its values are the token sources, so the allow-lists and the orb/ value rules do not apply.
      // Its query thresholds stay under `orb/query-threshold-from-token`, which flags a sheet the generator has not rewritten.
      files: ["packages/ui/src/styles/theme.css"],
      rules: {
        "orb/no-raw-color-in-css": null,
        "orb/no-raw-media-condition": null,
        "orb/shadow-from-ingredients": null,
        "orb/no-intent-color-recipe": null,
        "property-disallowed-list": null,
        "declaration-property-value-allowed-list": null,
      },
    },
    {
      // The ui entry compiles without the client's generated variants, so its sheets spell a preference's OS arm as the
      // OS variant over the root guard, beside the root attribute's on arm (motion-floor.css).
      files: ["packages/ui/src/styles/**/*.css"],
      rules: { "orb/appearance-name-in-manifest": [true, { ...appearance, osGuard: true }] },
    },
    {
      // Generated from the appearance manifest: a preference variant's body is Tailwind's `&` + `@slot` form, and its
      // query is read from `MEDIA_QUERIES`, the conditions' one home.
      files: ["packages/client/src/styles/appearance-channel.gen.css"],
      rules: { "nesting-selector-no-missing-scoping-root": null, "orb/no-raw-media-condition": null, "orb/no-intent-color-recipe": null },
    },
    {
      files: ["packages/ui/src/styles/primitives.css"],
      rules: { "selector-disallowed-list": disabledSelectorRule(DISABLED_SELECTOR_BUT_CTA_RING) },
    },
    {
      // The reduced-motion floor exists to beat inline styles; every declaration in it is `!important` by design.
      files: ["packages/ui/src/styles/motion-floor.css"],
      rules: { "declaration-no-important": null },
    },
  ],
};

export default config;
