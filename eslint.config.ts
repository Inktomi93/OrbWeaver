import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { relative } from "node:path";
import { env } from "node:process";
import { fileURLToPath } from "node:url";
import { staticImportGraph, unsupportedAtFloor, withoutPolyfilled } from "@orb/tooling/browser-support";
import {
  authorClassIgnores,
  baseUiDoors,
  classClassifier,
  createOrbPlugin,
  customPropertyUses,
  DESTRUCTIVE_EXEMPT,
  DIRECTIVE_REASON_PROCESSOR,
  exportedLabels,
  exportedProductionValues,
  exportedRosters,
  homeReasons,
  homes,
  inlineUnionPairs,
  lazy,
  libClusters,
  listSlotSurfacePaths,
  memberNamed,
  OWNED_ROOT_ACQUISITIONS,
  posixPath,
  productionModules,
  sharedConstants,
  shellOwnedSlots,
} from "@orb/tooling/eslint";
import { TEST_WORLDS } from "@orb/tooling/floor/testing/test-world-names";
import { worldSpecs } from "@orb/tooling/floor/testing/test-worlds";
import { BUTTON_BOX_OVERFLOW } from "@orb/ui/button/box-hit-area";
import { MEDIA_QUERIES, TOKENS, TONES } from "@orb/ui/tokens";
import pluginQuery from "@tanstack/eslint-plugin-query";
import pluginRouter from "@tanstack/eslint-plugin-router";
import vitest from "@vitest/eslint-plugin";
import type { Linter } from "eslint";
import betterTailwindcss from "eslint-plugin-better-tailwindcss";
import { getDefaultSelectors } from "eslint-plugin-better-tailwindcss/api/defaults";
import type { Selector, SelectorObjectValueMatcher, SelectorStringMatcher } from "eslint-plugin-better-tailwindcss/api/types";
import { MatcherType, SelectorKind } from "eslint-plugin-better-tailwindcss/api/types";
import drizzle from "eslint-plugin-drizzle";
import jsxA11y from "eslint-plugin-jsx-a11y";
import playwright from "eslint-plugin-playwright";
import reactHooks from "eslint-plugin-react-hooks";
import reactWebApi from "eslint-plugin-react-web-api";
import reactX from "eslint-plugin-react-x";
import reactNoEffect from "eslint-plugin-react-you-might-not-need-an-effect";
import regexp from "eslint-plugin-regexp";
import tsdoc from "eslint-plugin-tsdoc";
import { __unstable__loadDesignSystem } from "tailwindcss";
import type { FlatConfig } from "typescript-eslint";
import tseslint from "typescript-eslint";
import biomeConfig from "./biome.json" with { type: "json" };
import { appearanceChannelVocabulary } from "./packages/client/appearance-channel.build.ts";
import { BROWSER_TARGETS, HARMLESS_WHEN_UNSUPPORTED, POLYFILLED_BUILTINS } from "./packages/client/browser-targets.ts";
import { OWNER_CSS_SHELL_CLASSES } from "./packages/client/owner-css-surface.ts";
import { PRINCIPAL_RULES } from "./tooling/src/eslint/principal.ts";
import { CHAT_ART_GATE_RESTRICTION, CHAT_ART_GATE_ROOT, ROLE_DATA_RESTRICTIONS, SERVER_IMPORT_HOMES } from "./tooling/src/eslint/security-policy.ts";
import { packageRootDoors } from "./tooling/src/eslint/type-forward.ts";
import { classOwners } from "./tooling/src/eslint/ui-classes/class-owners.ts";
import { moduleDoorGlobs } from "./tooling/src/floor/shared-facts/module-shapes.ts";
import {
  CLIENT_JSX_SOURCE,
  CLIENT_SRC,
  DB_SCHEMA_SOURCES,
  DOMAIN_CONTRACT_SOURCES,
  NODE_TOOL_SOURCE,
  PACKAGE_SOURCE,
  REACT_SOURCE,
  SERVER_SOURCE_ROOT,
  SOURCE,
} from "./tooling/src/floor/shared-facts/source-globs.ts";

const ROOT = fileURLToPath(new URL(".", import.meta.url));
const UI_STYLESHEET = fileURLToPath(new URL("./packages/ui/src/styles/globals.css", import.meta.url));
const CLIENT_STYLESHEET = fileURLToPath(new URL("./packages/client/src/styles/globals.css", import.meta.url));
const SHELL_STYLESHEET = fileURLToPath(new URL("./packages/client/src/features/app-shell/surfaces/shell.css", import.meta.url));
const THEME_STYLESHEET = fileURLToPath(new URL("./packages/ui/src/styles/theme.css", import.meta.url));
// better-tailwindcss blocks on a worker thread per ESLint thread and gives up on a call after 30 s. The first
// `enforce-canonical-classes` call per design system (one per entry point below) builds Tailwind's canonical-spelling tables
// from the whole generated theme, which takes tens of seconds and several times that on a loaded box; every later call is
// instant. The tables cannot be shared across threads or loaded earlier, so the bound is sized past the loaded cold build.
// An exported SYNCKIT_TIMEOUT still wins.
const TAILWIND_WORKER_TIMEOUT_MS = 300_000;
env["SYNCKIT_TIMEOUT"] ??= String(TAILWIND_WORKER_TIMEOUT_MS);
// The design system `feature-classname-layout-only` compiles tokens through: the stock theme plus the generated theme.
const designSystem = await __unstable__loadDesignSystem(
  `${readFileSync(createRequire(import.meta.url).resolve("tailwindcss/theme.css"), "utf8")}\n${readFileSync(THEME_STYLESHEET, "utf8")}`,
);

// The D336 tones that carry a base `--color-*` token; neutral binds the ramp instead and has none.
const INTENT_COLORS = TONES.filter((tone) => `color.${tone}` in TOKENS);
// Every other colour token, longest name first so an alternation never stops on a prefix. The tone roles are the row above's.
const NEUTRAL_COLORS = Object.keys(TOKENS)
  .filter((path) => path.startsWith("color."))
  .map((path) => path.slice("color.".length))
  .filter((name) => !(name.startsWith("tone-") || INTENT_COLORS.some((tone) => name === tone || name === `${tone}-foreground`)))
  .sort((a, b) => b.length - a.length);

// Tailwind utilities the namespace resets cannot remove (the compiler still accepts them), refused here instead.
// `size`, `height` and `width` tokens compile as bare `size-<name>`/`h-<name>`/`w-<name>` on some axes only, so the
// `(--namespace-name)` form is the one spelling for every axis and the bare forms are refused.
const BARE_NAMESPACE_UTILITIES = Object.keys(TOKENS).flatMap((path) => {
  const [group, name] = [path.slice(0, path.indexOf(".")), path.slice(path.indexOf(".") + 1)];
  const roots =
    {
      size: ["size"],
      height: ["h", "min-h", "max-h", "block", "min-block", "max-block"],
      width: ["w", "min-w", "max-w", "inline", "min-inline", "max-inline"],
    }[group] ?? [];
  return roots.map((root) => `${root}-${name}`);
});
// Class strings live in every kind of binding (`SELECTION_RAIL`, a local `weldRounding`, a `toneClasses` map) and in
// function returns (`cellWidthClass`), where the plugin's default selectors, which read only `className`-named
// variables, do not look. These selectors read every binding, every function's returns (the patched plugin applies a
// variable selector to a function declaration by name) and every string in a `tv()` recipe. Only the pattern and the
// logical-properties rules take them: the order and unknown-class rules would read a prose string's words as classes.
const CLASS_STRING_MATCHERS: (SelectorStringMatcher | SelectorObjectValueMatcher)[] = [{ type: MatcherType.String }, { type: MatcherType.ObjectValue }];
const CLASS_SELECTORS: Selector[] = [
  ...getDefaultSelectors().filter(({ kind }) => kind !== SelectorKind.Variable),
  {
    kind: SelectorKind.Variable,
    name: "^.*$",
    match: [...CLASS_STRING_MATCHERS, { type: MatcherType.AnonymousFunctionReturn, match: CLASS_STRING_MATCHERS }],
  },
  { kind: SelectorKind.Callee, name: "^tv$", match: CLASS_STRING_MATCHERS },
];
// A colour as a class names it: `foreground`, or the variable it reads, `(--color-foreground)` / `(color:--color-foreground)`.
// Both compile to the same `color-mix()` under an opacity modifier, so a row that names only the first leaves a hole.
const colorRef = (names: string): string => String.raw`(?:${names}|\((?:color:)?--color-${names}\))`;
const RESTRICTED_CLASSES = [
  {
    // D336: a translucent intent or tone colour has no fixed contrast, because its pair depends on the host under it.
    pattern: String.raw`^(?:[^\s]*:)?!?[a-z-]+-${colorRef(`(?:${INTENT_COLORS.join("|")}|tone-[a-z-]+?)(?:-foreground)?`)}\/[^\s]+$`,
    message: "An opacity modifier on an intent or tone colour (D336); paint an opaque *-tone-* role (tint, edge, text-on-tint) under the element's tone.",
  },
  {
    // A neutral colour mixes alpha by hand the same way: the page inks and grounds, borders and fills. A step is named
    // once instead: an opaque role, a colour token, or an element opacity step (`opacity-receded`). The one step a colour
    // may carry is the derived disabled step, whose composite D355's solve judges; only the disabled home may spell it.
    pattern: String.raw`^(?:[^\s]*:)?!?[a-z-]+-(?:current|${colorRef(`(?:${NEUTRAL_COLORS.join("|")})`)})\/(?!\(--opacity-disabled\)$)[^\s]+$`,
    message:
      "An opacity modifier on a neutral colour; paint an opaque role or colour token, or an element opacity step such as opacity-receded (opacity-<step> in tokens.json).",
  },
  {
    // `0` is the reset and stays legal; the ring's weight is `--border-width-rule` and its offset `--focus-ring-offset`.
    pattern: String.raw`^(?:[^\s]*:)?-?(?:ring-offset|outline-offset|outline)-[1-9]\d*$`,
    message: "A numeric ring offset or outline width; spell the focus tokens: ring-offset-(length:--focus-ring-offset), outline-(length:--border-width-rule).",
  },
  {
    // An arbitrary class value that carries a design number: a length, a decimal, or a track share other than 1fr.
    // A keyword, `0`, `1fr`, `100%` or a `var(--token)` inside the brackets is structure and stays legal.
    pattern: String.raw`^(?:[^\s\[]*:)?[a-z-]+-\[[^\]]*(?:\d+(?:\.\d+)?(?:px|rem|em|ch|cq[whib]|v[wh]|dvh|svh|lvh|ms|s|deg)|\d\.\d+|(?:[2-9]|\d{2,})fr)[^\]]*\]`,
    message: "An arbitrary value with a design number bypasses the token scale; use a token utility or add one in tokens.json.",
  },
  {
    // A size the arbitrary-value rules above admit as structure (a formula, a typed custom property) is still off the ramp.
    pattern: String.raw`^(?:[^\s]*:)?!?text-(?:\[(?:length:|calc\(|min\(|max\(|clamp\()|\(length:)`,
    message: "A font size is a type step: pass a Text voice, or add a --text-* token in tokens.json and its utility.",
  },
  {
    pattern: String.raw`^(?:[^\s]*:)?!?leading-(?:tight|snug|normal|relaxed|loose|\d+)!?$`,
    message: "A stock line-height; every line box is a leading token (docs/law/integer-line-boxes.md).",
  },
  {
    pattern: `^(?:[^\\s]*:)?!?-?(?:${BARE_NAMESPACE_UTILITIES.join("|")})!?$`,
    message: "Spell a size, height or width token as <utility>-(--<namespace>-<name>), the one form that works on every axis.",
  },
  {
    // The important modifier escapes the cascade a variant should own; a site that must beat an inline style names its reason.
    pattern: String.raw`^(?:[^\s]*:)?!.|.!$`,
    message: "The `!` modifier escapes the cascade; add a variant in @orb/ui, or name the inline style it beats beside a disable.",
  },
  {
    // An arbitrary layout, size or type value; a custom property, a formula and `inherit` are structure and stay legal.
    pattern: String.raw`^(?:[^\s]*:)?-?(?:[whz]|min-w|min-h|max-w|max-h|inline|block|min-inline|min-block|max-inline|max-block|size|p[xytrbles]?|m[xytrbles]?|gap(?:-x|-y)?|space-[xy]|inset(?:-x|-y|-s|-e)?|top|left|right|bottom|start|end|translate(?:-x|-y|-z)?|text|leading|tracking|rounded)-\[(?!(?:--|var\(|calc\(|inherit\]))[^\s:]+\]$`,
    message: "Arbitrary Tailwind layout/size/type value bypasses the token scale; use a token utility or extend tokens.json.",
  },
  {
    // A permanent layer promotion: the browser promotes what it animates, and a standing hint costs memory on small devices.
    pattern: String.raw`^(?:[^\s]*:)?(?:will-change-[a-z-]+|transform-gpu|backface-(?:hidden|visible)|translate-z-[^\s]+)$`,
    message:
      "A forced compositor layer (will-change, transform-gpu, backface, translate-z); animate transform, translate, scale, rotate, opacity or filter and let the browser promote.",
  },
  {
    pattern: String.raw`^(?:[^\s]*:)?@?(?:min|max)-\[[^\s\]]+\]:`,
    message: "An arbitrary breakpoint variant bypasses the named conditions; use a breakpoint or container token (tokens.json) or add one.",
  },
  {
    pattern: String.raw`\(--primitive-[a-z0-9-]+\)`,
    message: "A primitive ramp step is referenced directly; use the semantic token that aliases it, or add one in tokens.json.",
  },
  {
    pattern: String.raw`^(?:[^\s]*:)?(?:bg|text|border|ring|fill|stroke)-(?:black|white)(?:\/\d+)?$`,
    message: "A named non-token color bypasses the theme; use a semantic token, or bg-backdrop for a scrim.",
  },
  {
    pattern: String.raw`^(?:[^\s]*:)?(?:bg|text|border|ring|fill|stroke|from|via|to|outline|decoration|accent|caret|divide|placeholder|shadow|ring-offset)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}(?:\/\d+)?$`,
    message: "A palette-scale color bypasses the theme; use a semantic token such as text-destructive or bg-primary.",
  },
  {
    pattern: String.raw`-\[#[0-9a-fA-F]{3,8}\]`,
    message: "An arbitrary hex color bypasses the theme; use a semantic color token from theme.css.",
  },
  {
    // `all` fades a focus ring, animates the layout vars Base UI recomputes live and inherits properties the part never
    // opted into; every transition names its properties (motion-and-animation-guide.md §1.2).
    pattern: String.raw`^(?:[^\s]*:)?!?transition-(?:all|\[(?:[^\]]*,)?all(?:,[^\]]*)?\])!?$`,
    message: "`transition-all` animates every property; name them, for example transition-[opacity,scale] (motion-and-animation-guide.md §1.2).",
  },
  {
    // Lifecycle motion is a transition keyed off data-starting-style / data-ending-style, which a mid-flight close can
    // retarget; a keyframe animation cannot. The stock infinite loops are not lifecycle motion. The word-reveal fade stays a
    // stylesheet keyframe the markdown seal anchors with a negative delay, so no class string spells it.
    pattern: String.raw`^(?:[^\s]*:)?(?:(?:group|peer|has|in)-)*data-(?:open|closed|starting-style|ending-style|\[(?:open|closed|starting-style|ending-style)\])(?:\/[a-z0-9-]+)?:(?:[^\s:]+:)*!?animate-(?!(?:none|spin|ping|pulse|bounce)!?$)`,
    message:
      "A keyframe animation keyed on a Base UI lifecycle attribute; use a transition off data-starting-style / data-ending-style (motion-and-animation-guide.md §5.1).",
  },
  {
    pattern: String.raw`^(?:[^\s]*:)?max-(?:w|inline)-prose$`,
    message:
      "Tailwind's max-w-prose matches no house reading measure. Body/teaching prose takes max-w-(--reading-measure-prose) on the paragraph; editor content takes max-w-(--width-content-col).",
  },
];

/** Viewport breakpoints, stock and shell-named, are the shell's; a feature adapts to its pane with a container query. */
const VIEWPORT_CLASSES = {
  pattern: String.raw`^(?:[^\s]*:)?(?:(?:max-|min-)?(?:sm|md|lg|xl|2xl)|shell-(?:mobile|desktop|narrow|short)|(?:min|max)-\[[^\s\]]+\]):`,
  message: "Viewport breakpoints belong to app-shell; adapt to the pane with a container query or Container size.",
};
/** Pointer and hover capability variants are the tokens' or the shell's, never a feature's. */
const POINTER_CLASSES = {
  pattern: String.raw`^(?:[^\s]*:)?(?:(?:any-)?pointer-(?:coarse|fine)|hover-capable|\[@media\([^\s)]*(?:any-pointer|pointer|hover):[^\s)]*\)\]):`,
  message: "Device capability adaptation belongs to shared tokens or app-shell, not feature-local pointer/hover capability variants.",
};
/** A raw content width; the container scale and the Container primitive own widths. */
const WIDTH_CLASSES = {
  pattern: String.raw`^(?:[^\s]*:)?(?:(?:max-|min-)?(?:w|inline)-\[[^\s\]]+\]|(?:max-)?(?:w|inline)-(?:[1-9]\d*|\d+\.\d+))$`,
  message: "Raw content widths bypass the container scale; use Container size or a max-w-cq-* token utility.",
};

/** Paint the client spells in a class instead of taking it from a primitive prop or variant. */
const PAINT_CLASSES = {
  pattern: String.raw`^(?:[^\s]*:)?!?-?(?:rounded-(?:[xytrbsel]{1,2}-)?(?:none|xs|sm|md|lg|xl|2xl|3xl)|shadow-(?:xs|sm|md|lg|xl|2xl|inner|none)|border-(?:[xytrbse]-)?\d+|border-[xytrbse]|(?:ring|outline)-\d+|opacity-\d+|z-(?:\d+|auto)|(?:translate-[xyz]|rotate|scale(?:-[xy])?|skew-[xy])-(?:\d+(?:\/\d+)?|px|full)|clip-[^\s]+|bg-(?:gradient|linear|radial|conic)-[^\s]+)$`,
  message:
    "A raw radius, shadow, border, opacity, z-index, gradient, transform or clip class in the client; take it from a primitive prop or variant, or add the variant in @orb/ui.",
};

/** The disabled look's one home (D355): every other file composes its constants. */
const DISABLED_STATE_HOME = "packages/ui/src/lib/disabled-state.ts";
/** The disabled step as a utility or a colour alpha, or an opacity, fill, ink, edge or shadow behind any disabled variant. Pointer and cursor stay legal. */
const DISABLED_LOOK_CLASSES = {
  pattern: String.raw`^(?:[^\s]*:)?!?opacity-disabled!?$|^[^\s]*\/\(--opacity-disabled\)$|^(?:[^\s:]*:)*[^\s:]*disabled[^\s:]*:(?:[^\s:]*:)*!?-?(?:opacity|bg|text|border|fill|stroke|shadow|ring|outline)-[^\s]+$`,
  message: `A hand-spelled disabled look; compose the control kind's constant from ${DISABLED_STATE_HOME} (D355).`,
};

const BROWSER_MOUNT_SOURCE = ["tests/**/*.tsx", "scripts/**/*.tsx", "playwright/**/*.{ts,tsx}"];

const REACT_TEST_SOURCE = [
  "tests/**/*.ct.tsx",
  "tests/{ui,client,showcase-plugins}/**/_*.tsx",
  "tests/ui/**/*.fixtures.tsx",
  "tests/ui/**/*.stories.tsx",
  "tests/client/**/*.fixtures.tsx",
  "tests/client/**/*-fixtures.tsx",
  "tests/tooling/**/_ct-stories.tsx",
  "tests/support/browser/**/*.tsx",
];

const REACT_HOOK_RULES: Linter.RulesRecord = {
  ...reactHooks.configs["recommended-latest"].rules,
  "react-hooks/exhaustive-deps": "error",
  "react-hooks/unsupported-syntax": "error",
  "react-hooks/incompatible-library": "warn",
};

// The only tests/support files that may read rows directly; each line says why its read cannot go through a verb.
const ROW_READ_HOMES = [
  // The rows tier behind the rows door: each `<seed>Rows` twin and capture reads what its verb-only seed left.
  "tests/support/node/factories/rows/*.ts",
  // Testkit self-tests prove a seed or capture stored what it claims; they are the testkit's own persistence tier.
  "tests/support/**/*.test.ts",
  ...homes(
    // The rows door: persistence-tier suites assert stored facts no read verb shows, and dependency-cruiser fences its importers.
    "tests/support/node/factories/rows.ts",
    // A child process with no server: its one query takes the WAL lock a layout migration must refuse to move under.
    "tests/support/node/db-holder.ts",
    // Corpus publication producers: the fixture CT and snap consumers replay is a snapshot of the rows each producer's
    // production pass left, and that snapshot is the product, so no read verb can stand in for it.
    // corpus.ts also refuses a copied private db holding unfinished work before the server that would resume it boots.
    "tests/support/node/corpus.ts",
    // Surface intake identifies the original owner, inventories consent/completed embedding metadata and refuses resumable work before composition.
    "tests/support/node/surface-data.ts",
    "tests/support/node/corpus-chat-lifecycle.ts",
    "tests/support/node/corpus-connection.ts",
    "tests/support/node/corpus-image-variants.ts",
    "tests/support/node/corpus-imagery.ts",
    "tests/support/node/corpus-knowledge-images.ts",
    "tests/support/node/corpus-knowledge-variants.ts",
    "tests/support/node/corpus-library-views.ts",
    "tests/support/node/corpus-notifications.ts",
    "tests/support/node/corpus-oidc.ts",
    "tests/support/node/corpus-plugin.ts",
    "tests/support/node/corpus-rpg.ts",
    "tests/support/node/corpus-search.ts",
    "tests/support/node/corpus-stats-settings.ts",
  ),
];
const PLAYWRIGHT_TESTS = ["tests/**/*.ct.tsx", "tests/**/*.spec.ts", "tests/e2e/**/!(*.test).{ts,tsx}"];

const MOCK_CALL =
  "CallExpression:matches([callee.name=/^(mock|doMock)$/], [callee.property.name=/^(mock|doMock)$/], [callee.property.value=/^(mock|doMock)$/])";
const INTERNAL_MODULE_SPECIFIER = String.raw`:matches([arguments.0.type='Literal'][arguments.0.value=/^(@orb\/|#|\.\.?\/)/], [arguments.0.type='ImportExpression'][arguments.0.source.value=/^(@orb\/|#|\.\.?\/)/])`;

const INTERNAL_MODULE_MOCK_RESTRICTION = {
  selector: `${MOCK_CALL}${INTERNAL_MODULE_SPECIFIER}`,
  message: "Do not replace internal modules in product tests. Script external execution through the production test root.",
};

// A module mock cannot replace cached importers in the shared Node registry. Tooling remains outside this
// product-test restriction, but that exemption does not make its mocks independent of import order.
const EXTERNAL_MODULE_MOCK_RESTRICTION = {
  selector: `${MOCK_CALL}:not(${INTERNAL_MODULE_SPECIFIER})`,
  message:
    "Do not mock a module in tests. Pass the external edge through an injected seam on the production options (as buildConnector is on ScopedEgressOptions), or add one.",
};

// useDisposables judges a declaration, so an acquisition passed, awaited alone or read through a member escapes it.
// A selector matches a bare name and a member call (`kit.freshDb()`), because a namespace import hides the callee.
const OWNED_DB_MESSAGE =
  "A test database has one owner. Write `using held = await freshDb()` before the graph that borrows it, or pass it to a stack's `.use(...)`; a fixture writes `using held` and then `await use(held)`.";
const OWNED_PLAN_MESSAGE =
  "A reply plan has one owner, or its spare replies go unseen. Write `using plan = finiteReplies(...)` before the root, or pass it to a stack's `.use(...)`.";
// A harness or room has a `Db` member, and a member typed `Db` by name blinds useDisposables, so this rule is the only check on these acquisitions.
const OWNED_ROOT_MESSAGE =
  "A root has one owner. Write `await using root = await createServerHarness()`, pass it to a stack's `.use(...)`, or return it from a helper that owns it.";
const RAW_DB_OPEN_MESSAGE =
  "A raw `createDb` handle has no owner. Write `using opened = ownDb(await createDb(url))`, or `await using held = ownFileDb(await createDb(url))` for a file the next reader opens. A suite whose subject is the client opens it by hand.";
const PLAN_ORDER_MESSAGE =
  "A reply plan is judged when it is disposed, and disposal runs in reverse. Declare the plan above every `await using` in its block, so the root closes first.";
const OWNED_ROOT_NAMES = `/^(${OWNED_ROOT_ACQUISITIONS.join("|")})$/`;
// Every helper that returns a plan the caller declares: a new one joins this list in the change that adds it.
const REPLY_PLAN_ACQUISITIONS =
  "/^(finiteReplies|textProvider|openAiServer|ollamaServer|scriptedResponses|physicalScene|physicalExecution|tailSwipeScene|paidReplies|provider|planned|createCorpusChatWire|createCorpusRpgWire|createKnowledgeSwipeWire|createRpgFlightWire|createCorpusConnectionWire|createCorpusImageWire|createCorpusPluginDownloads|replayCorpusSearchWire)$/";
const ownedCall = (names: string): string =>
  `CallExpression:matches([callee.name=${names}], [callee.property.name=${names}], [callee.property.value=${names}])`;
const RAW_DB_OPEN_RESTRICTION = {
  selector: `${ownedCall("/^createDb$/")}:not(CallExpression[callee.name=/^(ownDb|ownFileDb)$/] > AwaitExpression > CallExpression)`,
  message: RAW_DB_OPEN_MESSAGE,
};
const OWNED_DB_RESTRICTIONS = [
  {
    selector: `${ownedCall("/^(freshDb|freshHeldDb|freshCountedDb)$/")}:not(VariableDeclaration[kind=/using/] > VariableDeclarator > AwaitExpression > CallExpression):not(CallExpression[callee.property.name='use'] > AwaitExpression > CallExpression)`,
    message: OWNED_DB_MESSAGE,
  },
  {
    selector: `${ownedCall("/^(ownDb|ownFileDb)$/")}:not(VariableDeclaration[kind=/using/] > VariableDeclarator > CallExpression):not(CallExpression[callee.property.name='use'] > CallExpression):not(ReturnStatement > CallExpression)`,
    message: OWNED_DB_MESSAGE,
  },
  {
    selector: `${ownedCall("/^(finiteReplies|textProvider|openAiServer|ollamaServer|scriptedResponses)$/")}:not(VariableDeclaration[kind=/using/] > VariableDeclarator > CallExpression):not(CallExpression[callee.property.name='use'] > CallExpression)`,
    message: OWNED_PLAN_MESSAGE,
  },
  {
    // The plan check runs at disposal, and a later `await using` disposes before an earlier `using`.
    selector: `VariableDeclaration[kind='await using'] ~ VariableDeclaration[kind='using'] > VariableDeclarator > ${ownedCall(REPLY_PLAN_ACQUISITIONS)}`,
    message: PLAN_ORDER_MESSAGE,
  },
  {
    // The same order inside a helper's stack: a plan registered after a root is judged before the root closes.
    selector: `:matches(VariableDeclaration, ExpressionStatement):has(CallExpression[callee.property.name='use'] AwaitExpression > ${ownedCall(OWNED_ROOT_NAMES)}) ~ :matches(VariableDeclaration, ExpressionStatement):has(CallExpression[callee.property.name='use'] > ${ownedCall(REPLY_PLAN_ACQUISITIONS)})`,
    message: PLAN_ORDER_MESSAGE,
  },
  {
    // A refusal test may leave the root unbuilt; `.resolves` hands the caller a root nobody closes.
    selector: `${ownedCall(OWNED_ROOT_NAMES)}:not(VariableDeclaration[kind=/using/] > VariableDeclarator > AwaitExpression > CallExpression):not(VariableDeclaration[kind=/using/] > VariableDeclarator > ConditionalExpression > AwaitExpression > CallExpression):not(CallExpression[callee.property.name='use'] > AwaitExpression > CallExpression):not(ReturnStatement > AwaitExpression > CallExpression):not(ReturnStatement > CallExpression):not(ArrowFunctionExpression > CallExpression):not(ArrowFunctionExpression > AwaitExpression > CallExpression):not(MemberExpression[property.name='rejects'] > CallExpression[callee.name='expect'] > CallExpression):not(CallExpression:matches([callee.name=/^(beforeAll|beforeEach)$/], [callee.property.name=/^(beforeAll|beforeEach)$/]) > ArrowFunctionExpression > BlockStatement > ExpressionStatement > AssignmentExpression > AwaitExpression > CallExpression)`,
    message: OWNED_ROOT_MESSAGE,
  },
  RAW_DB_OPEN_RESTRICTION,
];

const FILESYSTEM_MODULE_MOCK_RESTRICTION = {
  selector: `${MOCK_CALL}:matches(${["fs", "node:fs", "fs/promises", "node:fs/promises"]
    .flatMap((module) => [
      `[arguments.0.type='Literal'][arguments.0.value='${module}']`,
      `[arguments.0.type='ImportExpression'][arguments.0.source.value='${module}']`,
    ])
    .join(",")})`,
  message:
    "Do not replace filesystem modules in tooling tests: shared imports can bypass mocks and read operator files. Use @orb/testkit/tooling scratch/plantedTree resources or an explicit filesystem dependency.",
};

// These selectors recognize explicit process-door spellings, not aliases or dynamically built commands.
const PORTABLE_PROCESS_METHOD =
  "/^(spawn|spawnSync|execFile|execFileSync|runNicedSync|execNicedSync|execNicedSyncBuffer|spawnFullPrioritySync|spawnFullPriorityChild|spawnNiced|spawnNicedChild|spawnNicedTranscript)$/";
const PORTABLE_PROCESS_CALL = `CallExpression:matches([callee.name=${PORTABLE_PROCESS_METHOD}], [callee.property.name=${PORTABLE_PROCESS_METHOD}], [callee.property.value=${PORTABLE_PROCESS_METHOD}])`;
const PORTABLE_PROCESS_SYNTAX = [
  {
    selector: `${PORTABLE_PROCESS_CALL}[arguments.0.type='Literal'][arguments.0.value=/^(rm|cp|mkdir)$/]`,
    message: "Use node:fs rm/cp/mkdir for portable filesystem work, not an external shell utility.",
  },
  {
    selector: `${PORTABLE_PROCESS_CALL}[arguments.0.type='Literal'][arguments.0.value='kill']`,
    message: "Use killPidGroup from @orb/tooling/floor/process/proc for process groups, not the external kill utility.",
  },
  {
    selector: `${PORTABLE_PROCESS_CALL} > ObjectExpression.arguments > Property:matches([key.name='shell'], [key.value='shell']):matches([value.value=true], [value.type='Literal'][value.value=type(string)])`,
    message: "Portable process calls use an executable and argv with no shell; keep OS-specific shell behavior in the process/platform adapter.",
  },
  {
    selector: `${PORTABLE_PROCESS_CALL}[arguments.0.type='Literal'][arguments.0.value=/^(bash|sh)$/][arguments.1.type='ArrayExpression'][arguments.1.elements.0.type='Literal'][arguments.1.elements.0.value=/^-[a-z]*c[a-z]*$/]`,
    message: "Pass the executable and argv directly instead of a first bash/sh -c option; a deliberate Bash script invocation remains allowed.",
  },
];
// These existing adapters own native OS process behavior; ordinary tooling callers do not.
const PROCESS_ADAPTER_HOMES = ["tooling/src/floor/host/platform.ts", "tooling/src/floor/host/platform-probes.ts", "tooling/src/floor/process/proc.ts"] as const;

// A cast compiles over any brand, so the load-emulation brand keeps its one construction door here: the RESULT line it
// feeds must not echo an argv the browser never received.
const LOAD_EMULATION_MINT_HOME = "tooling/src/snap/ops/session.ts";
// A caught Playwright error's call log quotes a noted value Playwright cut short, which only the Playwright scrub masks;
// the whole-value scrub keeps the cut prefix. `playwrightErrorLine` is the one door that picks the right scrub.
const SNAP_ERROR_SCRUB_RESTRICTION = {
  selector: "CallExpression[callee.name='scrubPrivateText'] CallExpression[callee.name='errorMessage']",
  message:
    "Turn a caught error into its scrubbed line with playwrightErrorLine (tooling/src/snap/lib/private-values.ts). scrubPrivateText over errorMessage leaves the prefix of a value Playwright cut short.",
};
// The brand is named bare, behind a namespace, or through an `import("...")` type. A local alias and an import rename
// are refused where they are declared, because a cast through the alias names no brand.
const LOAD_EMULATION_TYPE =
  ":matches(TSTypeReference[typeName.name='AppliedLoadEmulation'], TSTypeReference[typeName.right.name='AppliedLoadEmulation'], TSImportType[qualifier.name='AppliedLoadEmulation'], TSImportType[qualifier.right.name='AppliedLoadEmulation']).typeAnnotation";
const LOAD_EMULATION_CAST_RESTRICTION = {
  selector: `:matches(TSAsExpression, TSTypeAssertion) > ${LOAD_EMULATION_TYPE}, TSTypeAliasDeclaration > ${LOAD_EMULATION_TYPE}, ImportSpecifier[imported.name='AppliedLoadEmulation'][local.name!='AppliedLoadEmulation']`,
  message: `Only applyLoadEmulation (${LOAD_EMULATION_MINT_HOME}) mints an AppliedLoadEmulation, from what each page was sent. Take the value it returns, under its own name.`,
};

// A walker segment is a template literal, which consumes a single backslash: `/\s+/` there emits `/s+/`, a regex over the
// letter s, and `\d` and `\w` fail the same way. The cooked text is what the page receives, so the selector reads it.
// It writes the slash as \x2f because esquery's regex grammar ends at the first `/`.
const WALKER_LETTER_REGEX_SYNTAX = {
  selector: String.raw`TemplateElement[value.cooked=/\x2f[sdwSDW][+*]\x2f/]`,
  message:
    "A walker segment is a template literal: write a character class with a double backslash (\\\\s, \\\\d, \\\\w), or the emitted regex matches the bare letter.",
};

// `tagName` is uppercased only for HTML-namespace elements, so a walker comparison against an uppercase SVG name never
// matches. The source is a string to every other check, and the selector reads the page's code from the cooked text.
// The names are the SVG elements a walker can meet in the page. Each is caught as a quoted name, an object-table key
// and a regex alternative; prose such as "RECT: a pseudo" is not a key, because a key's value is a number, a boolean or a string.
const SVG_UPPERCASE_TAG_NAMES =
  "SVG|G|PATH|CIRCLE|ELLIPSE|LINE|POLYLINE|POLYGON|RECT|TEXT|TSPAN|TEXTPATH|IMAGE|USE|SYMBOL|DEFS|FOREIGNOBJECT|MASK|PATTERN|CLIPPATH|MARKER|FILTER|STOP|LINEARGRADIENT|RADIALGRADIENT";
const WALKER_UPPERCASE_SVG_TAG_SYNTAX = {
  selector: String.raw`TemplateElement[value.cooked=/["'](${SVG_UPPERCASE_TAG_NAMES})["']|\b(${SVG_UPPERCASE_TAG_NAMES})\s*:\s*(\d|true\b|false\b|["'])|\x2f[\^(]*([A-Z]+\|)*(${SVG_UPPERCASE_TAG_NAMES})(\|[A-Z]+)*[)$]*\x2f/]`,
  message: "An inline SVG element reports a lowercase tagName: compare el.localName against the lowercase name.",
};

// The integration project shares one module registry (`isolate: false`), so a stubbed or written process
// environment leaks across files and the first file's value wins. Tests pass the value through the harness seam
// (`createServerHarness` options) or the subject's own parameter instead.
const ENV_MESSAGE =
  "Do not stub or write the process environment in tests. Pass the value through a harness seam (tests/support/node/server.ts) or the module's own parameter.";
const PROCESS_ENV = "[object.name='process'][property.name='env']";
const TEST_ENVIRONMENT_RESTRICTIONS = [
  {
    selector: "CallExpression[callee.object.name='vi'][callee.property.name=/^(stubEnv|unstubAllEnvs)$/]",
    message: ENV_MESSAGE,
  },
  {
    selector: `AssignmentExpression:matches([left.object.object.name='process'][left.object.property.name='env'], [left.object.name='process'][left.property.name='env'])`,
    message: ENV_MESSAGE,
  },
  {
    selector: "UnaryExpression[operator='delete'][argument.object.object.name='process'][argument.object.property.name='env']",
    message: ENV_MESSAGE,
  },
  {
    selector: "CallExpression[callee.object.name='Object'][callee.property.name='assign'][arguments.0.object.name='process'][arguments.0.property.name='env']",
    message: ENV_MESSAGE,
  },
  {
    selector: `CallExpression[callee.object.name='vi'][callee.property.name='hoisted'] MemberExpression${PROCESS_ENV}`,
    message: ENV_MESSAGE,
  },
];

// A check true of nothing reads like a check that ran: a negative on a field of a row that was never found compares
// `undefined`, and `every` holds on an empty list. Both narrow through `@orb/testkit/iso` first.
// An `every` on an optional receiver parses as a ChainExpression around the call, so the second rule names both forms.
// A `??` or `||` fallback around the chain hides the ChainExpression from the subject, so both its sides are searched too.
// "No row matches" is the same check as "every row fails", so `some(...)` held to false needs the same proof.
const unproven = (method: string): string => `[callee.property.name='${method}']:not([callee.object.callee.name='nonEmpty'])`;
const EXPECT_CALL = "CallExpression:matches([callee.name='expect'], [callee.object.name='expect'][callee.property.name='soft'])";
const NEGATED_EXPECT = `MemberExpression[property.name='not'] > ${EXPECT_CALL}.object`;
const FALLBACK_SUBJECT = `${NEGATED_EXPECT} > LogicalExpression.arguments:first-child:matches([operator='??'], [operator='||'])`;
const subjectOf = (call: string, method: string): string =>
  `${call} > CallExpression.arguments:first-child${unproven(method)}, ${call} > ChainExpression.arguments:first-child > CallExpression.expression${unproven(method)}`;
const FALSE_MATCHER =
  "CallExpression:matches([callee.property.name=/^(toBe|toEqual|toStrictEqual)$/][arguments.0.value=false], [callee.property.name='toBeFalsy'])";
const TRUE_MATCHER =
  "CallExpression:matches([callee.property.name=/^(toBe|toEqual|toStrictEqual)$/][arguments.0.value=true], [callee.property.name='toBeTruthy'])";
const HELD_FALSE = `:matches(${FALSE_MATCHER} > MemberExpression.callee > ${EXPECT_CALL}.object, ${TRUE_MATCHER} > MemberExpression.callee > ${NEGATED_EXPECT})`;
// A filtered list held empty passes when its source is empty too, so the filter's receiver needs the same proof.
const EMPTY_MATCHER =
  "CallExpression:matches([callee.property.name=/^(toEqual|toStrictEqual)$/][arguments.0.type='ArrayExpression'][arguments.0.elements.length=0], [callee.property.name='toHaveLength'][arguments.0.value=0])";
const ZERO_MATCHER = "CallExpression[callee.property.name=/^(toBe|toEqual|toStrictEqual)$/][arguments.0.value=0]";
const HELD_EMPTY = `${EMPTY_MATCHER} > MemberExpression.callee > ${EXPECT_CALL}.object`;
const HELD_ZERO = `${ZERO_MATCHER} > MemberExpression.callee > ${EXPECT_CALL}.object`;
const FILTER_EMPTY_MESSAGE =
  "A filtered list held empty passes when its source is empty. Prove the source first: expect(nonEmpty(rows).filter(...)).toEqual([]), with nonEmpty from @orb/testkit/iso. When the source is empty on purpose, assert it whole beside a positive control that fails when nothing was recorded.";
const EMPTY_POPULATION_RESTRICTIONS = [
  {
    selector: `${NEGATED_EXPECT}[arguments.0.type='ChainExpression'], ${FALLBACK_SUBJECT} > ChainExpression:matches(.left, .right), ${FALLBACK_SUBJECT} > :matches(.left, .right) ChainExpression`,
    message:
      "A negative check on an optional chain passes when the chain is missing. Narrow the value first: present(row).field, or nonEmpty(rows)[0], from @orb/testkit/iso.",
  },
  {
    selector: subjectOf(EXPECT_CALL, "every"),
    message: "`every` holds on an empty list. Prove the population first: expect(nonEmpty(rows).every(...)), with nonEmpty from @orb/testkit/iso.",
  },
  {
    selector: subjectOf(HELD_FALSE, "some"),
    message: "`some` is false on an empty list. Prove the population first: expect(nonEmpty(rows).some(...)).toBe(false), with nonEmpty from @orb/testkit/iso.",
  },
  { selector: subjectOf(HELD_EMPTY, "filter"), message: FILTER_EMPTY_MESSAGE },
  {
    selector: `${HELD_ZERO} > MemberExpression.arguments:first-child[property.name='length'] > CallExpression.object${unproven("filter")}, ${HELD_ZERO} > ChainExpression.arguments:first-child > MemberExpression.expression[property.name='length'] > CallExpression.object${unproven("filter")}`,
    message: FILTER_EMPTY_MESSAGE,
  },
];

// Package source reads time through an injected clock (Spine-Testing §3). The ambient clock is a `Date.now` read
// (called, passed or destructured), `Date()` called without `new`, a bare `new Date()`, each also through
// `globalThis.Date`, and `performance.timeOrigin + performance.now()`. Each home below constructs the clock it injects.
const dateAt = (path: string): string =>
  `:matches([${path}.type='Identifier'][${path}.name='Date'], [${path}.type='MemberExpression'][${path}.object.name='globalThis'][${path}.property.name='Date'])`;
const performanceRead = (path: string, name: string): string => `[${path}.object.name='performance'][${path}.property.name='${name}']`;
const CLOCK_SYNTAX = {
  selector: `:matches(${[
    `MemberExpression${dateAt("object")}${memberNamed("now")}`,
    `VariableDeclarator${dateAt("init")} > ObjectPattern > Property[key.name='now']`,
    `CallExpression${dateAt("callee")}`,
    `NewExpression${dateAt("callee")}[arguments.length=0]`,
    `BinaryExpression[operator='+']${performanceRead("left", "timeOrigin")}${performanceRead("right.callee", "now")}`,
    `BinaryExpression[operator='+']${performanceRead("right", "timeOrigin")}${performanceRead("left.callee", "now")}`,
  ].join(", ")})`,
  message:
    "Read time through the injected clock (Spine-Testing §3); `Date.now`, `Date()`, a bare `new Date()` and `performance.timeOrigin + performance.now()` read the ambient clock.",
};
// A test reads the same ambient clock the package selector names, and the ambient PRNG beside it (Spine-Testing §3).
const mathAt = (path: string): string =>
  `:matches([${path}.type='Identifier'][${path}.name='Math'], [${path}.type='MemberExpression'][${path}.object.name='globalThis'][${path}.property.name='Math'])`;
// A credential or a run's own identity must differ on every run, so its mint draws from `node:crypto`; every other
// value a test names draws from a seeded or run-scoped source. `TEST_SECRET_HOMES` names the files that mint one.
const CRYPTO_RANDOM_NAMES = "/^(randomUUID|randomBytes|randomInt|randomFill|randomFillSync|getRandomValues)$/";
const TEST_CRYPTO_RANDOM_RESTRICTION = {
  selector: `:matches(${[
    String.raw`ImportDeclaration[source.value=/^(node:)?crypto$/] > ImportSpecifier[imported.name=${CRYPTO_RANDOM_NAMES}]`,
    `MemberExpression[property.name=${CRYPTO_RANDOM_NAMES}]:matches([object.name=/^(crypto|webcrypto)$/], [object.property.name=/^(crypto|webcrypto)$/])`,
  ].join(", ")})`,
  message:
    "A test draws ids and names from a seeded or run-scoped source (createSeededIds from @orb/testkit/iso, runName in tests/e2e/support/run-names.ts) (Spine-Testing §3); crypto randomness differs on every run. A credential mints in a TEST_SECRET_HOMES file.",
};
const TEST_SECRET_HOMES = {
  "tests/e2e/support/modes.ts": "the run token that names this run's disposable state, and a run-only password for an account a spec mints",
  "tests/e2e/support/oidc-issuer.ts": "the fake issuer's authorization codes and access tokens",
} as const satisfies Readonly<Record<string, string>>;
// A module object hides its members from the entry above, so the module is imported by name in every test file.
const TEST_CRYPTO_BY_NAME_RESTRICTION = {
  selector: String.raw`:matches(ImportDeclaration[source.value=/^(node:)?crypto$/] > :matches(ImportNamespaceSpecifier, ImportDefaultSpecifier), ImportExpression[source.value=/^(node:)?crypto$/])`,
  message: "Import node:crypto members by name, so the randomness entry can see each one (Spine-Testing §3).",
};
const TEST_DETERMINISM_SYNTAX = [
  TEST_CRYPTO_RANDOM_RESTRICTION,
  TEST_CRYPTO_BY_NAME_RESTRICTION,
  {
    selector: CLOCK_SYNTAX.selector,
    message:
      "A test reads time from the frozen clock (createFrozenClock from @orb/testkit/iso) and passes it to the harness (Spine-Testing §3); `Date.now`, `Date()` and a bare `new Date()` read the wall clock.",
  },
  {
    selector: `:matches(MemberExpression${mathAt("object")}${memberNamed("random")}, VariableDeclarator${mathAt("init")} > ObjectPattern > Property[key.name='random'])`,
    message: "A test draws ids and values from a seeded source (createSeededIds from @orb/testkit/iso) (Spine-Testing §3); `Math.random` differs on every run.",
  },
];

// The traps .claude/rules/browser-tests.md names: `innerText` is layout-aware, so an sr-only or hidden name reads as
// empty; a bare `route.abort()` takes Playwright's default `failed` code, which reads as a real network failure. A
// zero-argument `abort()` is also AbortController's, so the abort selector judges a receiver named `route` (or `…Route`)
// and any receiver inside a handler written in a `.route()` call. It cannot see a handler passed by reference whose
// parameter is not named as a route: a typed `Route` parameter cannot be told from an AbortController in the same body.
const TRAP_TEXT_READ = "/^(innerText|allInnerTexts)$/";
const BARE_ABORT = `CallExpression[arguments.length=0]${memberNamed("abort", "callee.")}`;
const BROWSER_TEST_TRAPS = [
  {
    selector: `:matches(MemberExpression${memberNamed("innerText")}, MemberExpression${memberNamed("allInnerTexts")}, ObjectPattern > Property:matches([key.name=${TRAP_TEXT_READ}], [key.value=${TRAP_TEXT_READ}]))`,
    message: "Read an accessible name with textContent, ariaSnapshot or getByRole(..., { exact: true }); innerText drops a name the layout hides.",
  },
  {
    selector: `:matches(${[
      `${BARE_ABORT}[callee.object.name=/^(route|.*Route)$/]`,
      `CallExpression[callee.property.name=/^route(FromHAR|WebSocket)?$/] > :function ${BARE_ABORT}`,
    ].join(", ")})`,
    message: 'Abort a route with route.abort("aborted"); a bare route.abort() sends the default `failed` code, which reads as a real network failure.',
  },
];

// A later block that sets `no-restricted-syntax` replaces this list, so every test class composes it instead of restating a part.
const TEST_SYNTAX = [
  INTERNAL_MODULE_MOCK_RESTRICTION,
  EXTERNAL_MODULE_MOCK_RESTRICTION,
  ...TEST_ENVIRONMENT_RESTRICTIONS,
  ...OWNED_DB_RESTRICTIONS,
  ...EMPTY_POPULATION_RESTRICTIONS,
  ...TEST_DETERMINISM_SYNTAX,
  ...BROWSER_TEST_TRAPS,
];
// A suite whose subject is the database client, the testkit's own database owners and the child process that holds a raw connection open and close the handle themselves.
const CLIENT_SUBJECT_TEST_SYNTAX = TEST_SYNTAX.filter((restriction) => restriction !== RAW_DB_OPEN_RESTRICTION);
// `playwright/no-wait-for-timeout` judges one method, so a timer inside `page.evaluate` passes it. `test.setTimeout` is the case budget.
const PAGE_SLEEP_RESTRICTION = {
  selector: String.raw`CallExpression:matches([callee.name='setTimeout'], [callee.property.name='setTimeout']:not([callee.object.name='test'])), ImportDeclaration[source.value=/^(node:)?timers(\/promises)?$/] > ImportSpecifier[imported.name='setTimeout']`,
  message:
    "A fixed wait proves nothing. Wait on a rendered witness; an absence window goes through absenceWindow from @orb/testkit/ct with a positive control.",
};

// One alert picked by position out of every alert on the page: `first()`, `last()` or `nth(n)` over a role read or a role selector.
const ALERT_LOCATOR = String.raw`:matches([callee.object.callee.property.name='getByRole'][callee.object.arguments.0.value='alert'], [callee.object.callee.property.name='locator'][callee.object.arguments.0.value=/role\s*=\s*["']?alert["']?\s*\]/])`;
const FIRST_ALERT_RESTRICTION = {
  selector: `CallExpression[callee.property.name=/^(first|last|nth)$/]${ALERT_LOCATOR}`,
  message:
    "A first-alert read accepts any toast, including the generic one. Read the notice with noticeToast from @orb/testkit/ct, over the copy production computes for it.",
};

// `TEST_WORLDS` are the test worlds, each one typed program. A file two worlds name takes the earlier world's project,
// the one a list of all three gave it.
const TEST_TYPED_SOURCE = ["tests/**/*.{ts,tsx,mts,cts}", "scripts/**/*.tsx", "playwright/**/*.{ts,tsx}"];

// A tsconfig `include` or `exclude` spec as globs: a spec whose last segment has no wildcard names a file or a directory.
const worldGlobs = (specs: readonly string[]): string[] =>
  specs.flatMap((spec) => (spec.split("/").at(-1)?.includes("*") === true ? [spec] : [spec, `${spec}/**`]));

// A world's parser block, matched from the `include` and `exclude` its tsconfig resolves to, so a part that lints one
// world's files builds that world's program alone. A project list would build each earlier program to look for the file.
function testWorldParser(world: string): FlatConfig.Config {
  const { include, exclude } = worldSpecs(ROOT, world);
  return {
    files: TEST_TYPED_SOURCE.flatMap((scope) => worldGlobs(include).map((spec) => [scope, spec])),
    // Playwright's declaration files are linted without a program.
    ignores: [...worldGlobs(exclude), "playwright/**/*.d.{ts,mts,cts}"],
    languageOptions: { parserOptions: { project: [world], projectService: false, tsconfigRootDir: ROOT } },
  };
}

// Flat config replaces a rule's options per block, so this record is spread into each block that carries type
// information (SOURCE below and ASYNC_SAFETY_RULES).
const TYPE_SAFETY_RULES: Linter.RulesRecord = {
  "@typescript-eslint/no-unsafe-call": "error",
  "@typescript-eslint/no-unsafe-assignment": "error",
  "@typescript-eslint/no-unsafe-return": "error",
  "@typescript-eslint/no-unsafe-argument": "error",
  "@typescript-eslint/no-unsafe-member-access": "error",
  "@typescript-eslint/no-unsafe-class-instance-assignment": "error",
  "@typescript-eslint/no-explicit-any": "error",
  "@typescript-eslint/no-for-in-array": "error",
  "@typescript-eslint/no-array-delete": "error",
  "@typescript-eslint/no-unsafe-unary-minus": "error",
  "@typescript-eslint/no-unsafe-function-type": "error",
  "@typescript-eslint/no-unnecessary-type-constraint": "error",
  "@typescript-eslint/no-non-null-asserted-optional-chain": "error",
  "@typescript-eslint/no-unsafe-enum-comparison": "error",
  "@typescript-eslint/no-unnecessary-type-assertion": "error",
  "@typescript-eslint/no-unnecessary-type-arguments": "error",
  "@typescript-eslint/no-unnecessary-boolean-literal-compare": "error",
  "@typescript-eslint/no-meaningless-void-operator": "error",
  "@typescript-eslint/no-unnecessary-template-expression": "error",
  "@typescript-eslint/no-dynamic-delete": "error",
  "@typescript-eslint/no-redundant-type-constituents": "error",
  "@typescript-eslint/no-unnecessary-type-parameters": "error",
  // The router throws its own control-flow objects, and a tRPC error rethrown to a boundary is typed as an interface.
  "@typescript-eslint/only-throw-error": [
    "error",
    {
      allow: [
        { from: "package", name: ["Redirect", "NotFoundError"], package: "@tanstack/router-core" },
        { from: "package", name: "TRPCClientErrorLike", package: "@trpc/client" },
      ],
    },
  ],
  "@typescript-eslint/prefer-promise-reject-errors": "error",
  "@typescript-eslint/prefer-includes": "error",
  "@typescript-eslint/prefer-regexp-exec": "error",
  "@typescript-eslint/prefer-nullish-coalescing": "error",
  "@typescript-eslint/prefer-string-starts-ends-with": "error",
  "@typescript-eslint/no-misused-spread": "error",
  "@typescript-eslint/prefer-readonly": "error",
  // Arrow shorthand stays legal so `onClick={() => setX()}` reads as written; only a void value used as a value reports.
  "@typescript-eslint/no-confusing-void-expression": ["error", { ignoreArrowShorthand: true }],
};

const ASYNC_SAFETY_RULES: Linter.RulesRecord = {
  ...TYPE_SAFETY_RULES,
  "@typescript-eslint/no-floating-promises": ["error", { ignoreVoid: false }],
  "@typescript-eslint/no-misused-promises": ["error", { checksVoidReturn: { attributes: false } }],
  "@typescript-eslint/await-thenable": "error",
  // Biome's useWhile spells an endless loop `while (true)`; a condition constant only by its type still reports.
  "@typescript-eslint/no-unnecessary-condition": ["error", { allowConstantLoopConditions: "only-allowed-literals" }],
  "@typescript-eslint/require-array-sort-compare": ["error", { ignoreStringArrays: true }],
  "@typescript-eslint/no-base-to-string": "error",
  "@typescript-eslint/no-unnecessary-type-conversion": "error",
  "@typescript-eslint/switch-exhaustiveness-check": "error",
  "@typescript-eslint/restrict-template-expressions": "error",
  "@typescript-eslint/no-deprecated": "error",
};

// The server import restriction blocks, generated from SERVER_IMPORT_HOMES: one block refuses every row outside every
// home, and each row's block lifts that row alone for its homes. The art gate's block comes last and keeps every row,
// because a later block's options replace the earlier ones for its files; its files sit in no home.
type ServerImportRow = (typeof SERVER_IMPORT_HOMES)[number];
const serverImportGlob = (home: string): string => (home.endsWith("/") ? `${home}**/*.{ts,tsx}` : home);
// The per-route chat facts a server caller would read off a connection's first offered route. Each is a field of the
// turn route inference's `turnRouteOf` answers for the route the turn is sent on. No server source is a home.
const TURN_VERDICT_RESTRICTION = {
  regex: "^@orb/contracts/inference(?:/|$)",
  importNames: [
    "acceptsAssistantPrefill",
    "coEmitsProseWithTools",
    "acceptsImageInput",
    "bindsThinkingToPrefix",
    "acceptsTurnScopedSystem",
    "acceptsMidConversationSystem",
    "acceptsHistorySystemRows",
  ],
  message: "Ask inference's turnRouteOf for the route the turn is sent on, and read its prefill, coEmitsProse, imageInput or systemRows.",
};
const serverImportRules = (lifted: ServerImportRow | null, ...added: readonly object[]): Linter.RulesRecord => ({
  "no-restricted-imports": [
    "error",
    { patterns: [...SERVER_IMPORT_HOMES.filter((row) => row !== lifted).map(({ restriction }) => restriction), TURN_VERDICT_RESTRICTION, ...added] },
  ],
});
// Each row with a home under the chat gate, and those homes, for the gate block to lift that row in. The row is kept
// by reference: `serverImportRules` lifts a row by identity.
const CHAT_GATE_HOMES = SERVER_IMPORT_HOMES.flatMap((row) => {
  const chatHomes = row.homes.filter((home) => home.startsWith(CHAT_ART_GATE_ROOT));
  return chatHomes.length === 0 ? [] : [{ row, chatHomes }];
});
const SERVER_IMPORT_BLOCKS: FlatConfig.Config[] = [
  {
    files: [serverImportGlob(SERVER_SOURCE_ROOT)],
    ignores: SERVER_IMPORT_HOMES.flatMap(({ homes: owned }) => owned.map(serverImportGlob)),
    rules: serverImportRules(null),
  },
  ...SERVER_IMPORT_HOMES.map((row): FlatConfig.Config => ({ files: row.homes.map(serverImportGlob), rules: serverImportRules(row) })),
  // The chat gate restates every row's restriction, so a row's home under chat keeps its row lifted.
  {
    files: [serverImportGlob(CHAT_ART_GATE_ROOT)],
    ignores: CHAT_GATE_HOMES.flatMap(({ chatHomes }) => chatHomes.map(serverImportGlob)),
    rules: serverImportRules(null, CHAT_ART_GATE_RESTRICTION),
  },
  ...CHAT_GATE_HOMES.map(
    ({ row, chatHomes }): FlatConfig.Config => ({ files: chatHomes.map(serverImportGlob), rules: serverImportRules(row, CHAT_ART_GATE_RESTRICTION) }),
  ),
];

// A NUL is not text in this app: a free-string TEXT column is `nulFreeText` (`packages/db/src/custom-types/index.ts`),
// which removes NUL on its way to the driver, because SQLite's text functions (`length()`, `LIKE`) stop at a NUL.
// Drizzle's own `text` stays only where a value cannot carry a raw NUL: a `mode: "json"` or an `enum` column.
const NUL_FREE_TEXT_MESSAGE =
  'A free-string TEXT column is nulFreeText from "../custom-types/index.ts", which removes NUL on its way to the driver; drizzle\'s text is only for a mode "json" or an enum column.';
const PLAIN_TEXT_COLUMN_SYNTAX = [
  { selector: "CallExpression[callee.name='text'][arguments.length=1]", message: NUL_FREE_TEXT_MESSAGE },
  {
    // A `mode` exempts the column only when it is "json": `mode: "text"` is the plain column spelled out.
    selector: "CallExpression[callee.name='text'][arguments.length>1]:not(:has(Property:matches([key.name='mode'][value.value='json'], [key.name='enum'])))",
    message: NUL_FREE_TEXT_MESSAGE,
  },
  {
    selector: "ImportDeclaration[source.value='drizzle-orm/sqlite-core'] ImportSpecifier[imported.name='text'][local.name!='text']",
    message: "Import drizzle's text under its own name, so the free-string column check sees every use of it.",
  },
];

// A row stamp comes from the injected clock: `stampColumn` (`packages/db/src/custom-types/index.ts`) makes the insert
// state it. A wall-clock SQL expression in a schema file, inline or hoisted into a const, would stamp a row by SQLite time.
const WALL_CLOCK_SQL = String.raw`/unixepoch|current_timestamp|current_time|current_date|datetime\(\s*'now'/i`;
const STAMP_DEFAULT_SYNTAX = [
  {
    selector: `TemplateElement[value.raw=${WALL_CLOCK_SQL}], Literal[value=${WALL_CLOCK_SQL}]`,
    message:
      'A row stamp is stampColumn from "../custom-types/index.ts", which each insert states from the injected clock; a schema file spells no wall-clock SQL.',
  },
];

// dependency-cruiser sees only literal import edges, so a computed specifier or a host loader reaches any db door
// unseen (D335). `node:module` itself is a dependency-cruiser rule; these are the loaders no import names.
const MODULE_LOADER_SYNTAX = [
  {
    selector: "ImportExpression:not([source.type='Literal'])",
    message: "Write a dynamic import with a string-literal specifier; the db admission rules see only literal specifiers (D335).",
  },
  {
    selector:
      ":matches(MemberExpression[property.name='getBuiltinModule'], MemberExpression[property.value='getBuiltinModule'], Property[key.name='getBuiltinModule'])",
    message: "Import the builtin by a literal specifier; process.getBuiltinModule hands back node:module past the db admission rules (D335).",
  },
  {
    selector: ":matches(Property[key.name='importModuleDynamically'], Property[key.value='importModuleDynamically'])",
    message: "A vm script gets no dynamic-import hook; it would load any module past the db admission rules (D335).",
  },
];

// The raw stream reader homes `orb/no-unbounded-reply-read` admits (tooling/src/eslint/raw-stream-reader.ts): kit's shared
// reader, and the server egress door and the client's POST event source, whose readers an abort or a lifetime discard
// cancels while a read is pending.
const SHARED_STREAM_READER_HOME = {
  path: "packages/kit/src/stream-read/index.ts",
  reason: "the one shared reader: it cancels the source on every exit it leaves unread, and a consumer's cancel reaches a pending read",
};
const ABORTED_READ_REASON = "an abort or a lifetime discard must cancel a reader with a read pending, which iteration cannot";
const STREAM_READER_HOMES = [
  SHARED_STREAM_READER_HOME,
  { path: "packages/server/src/infra/network/egress.ts", reason: ABORTED_READ_REASON },
  { path: "packages/server/src/infra/network/response-body.ts", reason: ABORTED_READ_REASON },
  { path: "packages/client/src/data/stream/post-event-source.ts", reason: ABORTED_READ_REASON },
];
// kit and contracts compile with no stream lib, so their reader methods are the ones the shared reader's source shape
// declares: its `getReader`, and `releaseLock` on the reader that returns.
const KIT_STREAM_SHAPES = { path: SHARED_STREAM_READER_HOME.path, source: "ItemSource" };

// What a role means is encoded once, in the identity contracts (Spine-Identity-and-Auth.md invariant 6); every other
// package source asks them through `orb/no-role-comparison`. The kit's message-author door is `ParticipantRole`'s own
// home (`PARTICIPANT_ROLES`, which `tooling/src/eslint/role-comparison.ts` reads) and holds its one standing predicate,
// as kit cannot import the contracts.
const ROLE_MEANING_HOME = homes("packages/contracts/src/identity/index.ts", "packages/kit/src/message-author/index.ts");
// The account role chip: its label, its tone and whether it shows beside the handle. That is a view field, the data
// projection class of D121 clause (A)(2), and a client display read is never an authorization (D121 clause A).
const ROLE_DISPLAY_HOME = homes("packages/client/src/components/user-role-status.ts");

// An optional cancel is one a caller can drop without a word (Spine-TypeScript-and-Patterns §4). `orb/required-signal`
// judges every `AbortSignal` slot by its resolved type. This selector holds the one spelling no checker can judge: the
// `Signal` type parameter the isomorphic packages bind a signal through is unconstrained at its declaration, so only its
// name says it is a signal. Refused: an optional member or parameter typed by it, a union with `undefined` or `null`, a
// defaulted parameter, and an optional or `Partial<>` inline bag that holds one. The union arm reads direct members
// through the sibling combinator, so a nullable function type whose parameter is a signal is not a finding.
const SIGNAL_PARAMETER = "TSTypeReference[typeName.name='Signal']";
const OPTIONAL_SLOT = ":matches(TSPropertySignature[optional=true], PropertyDefinition[optional=true], Identifier[optional=true]) > TSTypeAnnotation";
const SIGNAL_PARAMETER_MEMBER = `TSPropertySignature > TSTypeAnnotation > ${SIGNAL_PARAMETER}`;
const EMPTY_MEMBER = ":matches(TSUndefinedKeyword, TSNullKeyword)";
const OPTIONAL_SIGNAL_SYNTAX = {
  selector: [
    `${OPTIONAL_SLOT} > ${SIGNAL_PARAMETER}`,
    `TSUnionType > ${SIGNAL_PARAMETER} ~ ${EMPTY_MEMBER}`,
    `TSUnionType > ${EMPTY_MEMBER} ~ ${SIGNAL_PARAMETER}`,
    `AssignmentPattern > Identifier > TSTypeAnnotation > ${SIGNAL_PARAMETER}`,
    `TSTypeReference[typeName.name='Partial'] ${SIGNAL_PARAMETER_MEMBER}`,
    `${OPTIONAL_SLOT} > TSTypeLiteral > ${SIGNAL_PARAMETER_MEMBER}`,
    `${OPTIONAL_SLOT} > TSIntersectionType > TSTypeLiteral > ${SIGNAL_PARAMETER_MEMBER}`,
  ].join(", "),
  message:
    "Require the Signal: thread the caller's real signal, and where none exists above, create one with a comment that says why (docs/law/Spine-TypeScript-and-Patterns.md).",
};

const SERVER_BASE_SYNTAX = [
  {
    selector: String.raw`:matches(Literal[value=type(string)][raw=/corsproxy\.io/], TemplateElement[value.raw=/corsproxy\.io/])`,
    message:
      "D61 B5a: the rejected third-party CORS proxy cannot be spelled in server, inference or workbench literals; use the guarded network owner directly.",
  },
  ...MODULE_LOADER_SYNTAX,
  OPTIONAL_SIGNAL_SYNTAX,
];
// A child process or Worker launched without `env` inherits the whole process environment, so a reserved agent-SDK
// key or secret the boot scrub missed reaches it (D8's credential firewall). Every launch in server, inference and workbench
// source names its environment inline: an inheriting child takes `childProcessEnv` from the env foundation, and the
// agent-SDK, plugin and workbench sandbox children pass their own built record. Seen: a bare named import (`spawn`, `new Worker`) and
// the `seam ?? spawn` fallback; a member call or a renamed import is a review question. esquery 1.7 never matches a
// `:has(> …)` child form, so the `env` property is found under any call or `new` inside the launch: an options
// record built by an inner call that holds an `env` key passes too.
const CHILD_LAUNCHER_NAME = "/^(spawn|spawnSync|exec|execSync|execFile|execFileSync|fork)$/";
const CHILD_ENV_SYNTAX = {
  selector: `:matches(CallExpression:matches([callee.name=${CHILD_LAUNCHER_NAME}], [callee.type='LogicalExpression'][callee.right.name=${CHILD_LAUNCHER_NAME}]), NewExpression[callee.name='Worker']):not(:has(:matches(CallExpression, NewExpression) > ObjectExpression > Property:matches([key.name='env'], [key.value='env'])))`,
  message:
    "Pass `env` inline: an inheriting child takes childProcessEnv from packages/server/src/foundation/env/index.ts; a child without it inherits every reserved and secret name.",
};
const SERVER_SYNTAX = [...SERVER_BASE_SYNTAX, CHILD_ENV_SYNTAX];
// One home per type: only a door forwards a type. Knip keeps a dead `export type { X } from` alive whenever a used
// export of the same file names `X`, so a forward outside a door is a second door no other check judges. Each spelling
// of a type forward is refused: the declaration, a type star, a `type` specifier, and an export of a type import.
// The doors that may forward a type: a module's index file and each file that is a module of its own. A package root,
// a file its exports map names, may also forward another workspace package's type; a door below it may not (Core-0 §1.2).
const MODULE_DOORS = moduleDoorGlobs();
const PACKAGE_ROOT_DOORS = packageRootDoors(ROOT);
// D327: each foundation env policy module keeps type-only reexports of its own contract module's declarations.
const FOUNDATION_ENV_POLICY_MODULES = ["allowed-hosts", "bind", "diagnostics", "fallback-peers"].map((name) => `packages/server/src/foundation/env/${name}.ts`);
const FOUNDATION_ENV_CONTRACT = "./contract.ts";
const PACKAGE_SOURCES = [
  ...rootSources("@server", "@inference", "@workbench", "@db", "@client", "@kit", "@contracts", "@ui", "@default-content", "@showcase", "@plugin-toolchain"),
  "packages/*/*.{ts,tsx}",
];
// The packaged-FFmpeg probe runs only from `entry/check-media.ts` at install and image build, before any app secret is
// loaded, and the image copies that file without the env foundation it would need to import.
const CHILD_ENV_EXEMPT_HOME = homes("packages/server/src/infra/media/runtime/index.ts");

// A route with its own content security policy hands that policy to the registrar in its one home, which writes the
// header and exempts the route from the app policy in the same call. A handler that writes the header itself on an
// unregistered route is overwritten by the app policy with nothing red. Literal spellings only: a computed name is a
// review question.
const OWN_POLICY_HEADER_HOME = homes("packages/server/src/entry/http/security-headers.ts");
const OWN_POLICY_HEADER_NAME = "/^content-security-policy$/i";
const OWN_POLICY_HEADER_SYNTAX = {
  selector: `:matches(Literal[value=${OWN_POLICY_HEADER_NAME}], TemplateLiteral[expressions.length=0] > TemplateElement[value.cooked=${OWN_POLICY_HEADER_NAME}])`,
  message:
    "Return the route's policy to registerOwnPolicyRoute in packages/server/src/entry/http/security-headers.ts; that file alone writes the Content-Security-Policy header.",
};
// Every server source but the header's home refuses the name; inference serves no response.
const SERVER_SOURCE_SYNTAX = [...SERVER_SYNTAX, OWN_POLICY_HEADER_SYNTAX];
// Each process entry that composes its own root mints the one real clock it injects.
const SERVER_CLOCK_HOME = homes("packages/server/src/entry/lifecycle.ts", "packages/server/src/entry/reset-owner-password.ts");
const KIT_CLOCK_HOME = homes("packages/kit/src/time/index.ts");
// Every server stream is a room on the one `stream.connect` socket (D118). The stream router is the socket's own home,
// and `chat.impersonateStream` in the chat router is the one permanent exception, owner-ruled.
const STREAM_ROUTER_HOME = homes("packages/server/src/transport/trpc/routers/stream.ts");
const IMPERSONATE_STREAM_HOME = homes("packages/server/src/transport/trpc/routers/chat.ts");
const subscriptionCall = (exempt: string): string => `CallExpression[callee.type='MemberExpression']${memberNamed("subscription", "callee.")}${exempt}`;
const SERVER_STREAM_MESSAGE = "Fold a stream into a room source on `stream.connect` (D118); only `chat.impersonateStream` declares its own subscription.";
const SERVER_STREAM_SYNTAX = { selector: subscriptionCall(""), message: SERVER_STREAM_MESSAGE };
const IMPERSONATE_STREAM_SYNTAX = {
  selector: subscriptionCall(":not(Property[key.name='impersonateStream'] > CallExpression)"),
  message: SERVER_STREAM_MESSAGE,
};
// The transport answers a failure by its base in the domain error tree; a contract error that extends `Error` directly
// is unclassified and reaches the client as an unknown fault.
const DOMAIN_CONTRACT_ERROR_SYNTAX = {
  selector: "ClassDeclaration[superClass.name='Error'], ClassExpression[superClass.name='Error']",
  message:
    "Extend a base of the domain error tree in `@orb/kit/errors` (`packages/kit/src/errors/index.ts`); a contract error that extends `Error` directly answers as an unknown fault.",
};

// Literal bidi controls and C0/C1 controls make the reviewed text differ from what runs (trojan source).
// Biome keeps escapes as written; this rejects the literal code points so source spells them as escapes.
// Ranges are hex text so this file never carries the characters it bans. Tab, LF and CR stay allowed.
const INVISIBLE_CONTROL_RANGES = [
  ["0000", "0008"],
  ["000b", "000c"],
  ["000e", "001f"],
  ["007f", "009f"],
  ["061c", "061c"],
  ["200e", "200f"],
  ["202a", "202e"],
  ["2066", "2069"],
] as const;
const HEX = 16;
const INVISIBLE_CONTROL_CLASS = `[${INVISIBLE_CONTROL_RANGES.map(([first, last]) => `\\u${first}-\\u${last}`).join("")}]`;
const INVISIBLE_CONTROL_MESSAGE = "Write bidi and C0/C1 control characters as escapes (\\uXXXX); a literal one hides what the code does from review.";
const INVISIBLE_CONTROL_SYNTAX = {
  selector: `:matches(Literal[raw=/${INVISIBLE_CONTROL_CLASS}/], TemplateElement[value.raw=/${INVISIBLE_CONTROL_CLASS}/], JSXText[raw=/${INVISIBLE_CONTROL_CLASS}/])`,
  message: INVISIBLE_CONTROL_MESSAGE,
};
// An empty or whitespace-only name, or `undefined`, names nothing. Client and @orb/ui blocks spread this entry.
const EMPTY_ARIA_NAME_SYNTAX = {
  selector:
    "JSXAttribute[name.name=/^aria-label(?:ledby)?$/]:matches([value.type='Literal'][value.value=/^\\s*$/], [value.expression.type='Identifier'][value.expression.name='undefined'], [value.expression.type='Literal'][value.expression.value=/^\\s*$/], [value.expression.type='UnaryExpression'][value.expression.operator='void'], [value.expression.type='TemplateLiteral'][value.expression.expressions.length=0][value.expression.quasis.0.value.cooked=/^\\s*$/])",
  message: "An empty aria-label or aria-labelledby names nothing: give it text, or omit the attribute.",
};
// A literal font size in a style object, a chart option, an SVG attribute or a canvas font never meets the type ramp and
// ignores the font-scale setting; a value resolved from a `--text-*` token, or a `text.*` token path naming one, stays legal.
// A template with expressions is judged by its fixed text: a size spelled beside a hole is raw, a hole alone is resolved.
const FONT_SIZE_SPELLING = String.raw`\d(?:\.\d+)?(?:px|rem|em|pt)\b`;
// A style text that sets `font-size` or the `font` shorthand to anything but a token or `inherit`.
const FONT_STYLE_TEXT = String.raw`font(?:-size)?\s*:(?!\s*(?:var\(|inherit))`;
const RAW_FONT_SIZE_SYNTAX = {
  selector: [
    String.raw`Property:matches([key.name="fontSize"], [key.value="font-size"]):matches([value.type="Literal"]:not([value.value=/^(?:text\.[a-z-]+|var\(--text-[a-z-]+\))$/]), [value.type="TemplateLiteral"][value.expressions.length=0])`,
    `Property:matches([key.name="font"], [key.value="font"]):matches([value.type="Literal"][value.value=/${FONT_SIZE_SPELLING}/], [value.type="TemplateLiteral"][value.expressions.length=0][value.quasis.0.value.raw=/${FONT_SIZE_SPELLING}/])`,
    `Property:matches([key.name="font"], [key.value="font"]) > TemplateLiteral.value[expressions.length>0] > TemplateElement[value.raw=/${FONT_SIZE_SPELLING}/]`,
    `AssignmentExpression[left.property.name="font"] > TemplateLiteral.right[expressions.length>0] > TemplateElement[value.raw=/${FONT_SIZE_SPELLING}/]`,
    `AssignmentExpression[left.property.name="cssText"][right.value=/${FONT_STYLE_TEXT}/]`,
    `AssignmentExpression[left.property.name="cssText"] TemplateElement[value.raw=/${FONT_STYLE_TEXT}/]`,
    `CallExpression[callee.property.name="setAttribute"][arguments.0.value="style"][arguments.1.value=/${FONT_STYLE_TEXT}/]`,
    `CallExpression[callee.property.name="setAttribute"][arguments.0.value="style"] TemplateElement[value.raw=/${FONT_STYLE_TEXT}/]`,
    'JSXAttribute:matches([name.name="fontSize"], [name.name="font-size"]):matches([value.type="Literal"], [value.expression.type="Literal"], [value.expression.type="TemplateLiteral"][value.expression.expressions.length=0])',
    'AssignmentExpression:matches([left.property.name="fontSize"], [left.property.name="font"]):matches([right.type="Literal"], [right.type="TemplateLiteral"][right.expressions.length=0])',
    'CallExpression[callee.property.name="setProperty"][arguments.0.value="font-size"]:matches([arguments.1.type="Literal"], [arguments.1.type="TemplateLiteral"][arguments.1.expressions.length=0])',
  ].join(", "),
  message: "A literal font size bypasses the type ramp and the font-scale setting; pass a Text voice or resolve a --text-* token.",
};
// no-warning-comments matches each term as a plain substring when it holds no word character.
const INVISIBLE_CONTROL_TERMS = INVISIBLE_CONTROL_RANGES.flatMap(([firstHex, lastHex]) => {
  const first = Number.parseInt(firstHex, HEX);
  return Array.from({ length: Number.parseInt(lastHex, HEX) - first + 1 }, (_, offset) => String.fromCodePoint(first + offset));
});
// A work marker stands where the work belongs (AGENTS.md "No escape hatches"); tracked debt is a docs/work item.
const WORK_MARKER_TERMS = ["todo", "fixme"];

const CLIENT_QUERY_KEY_SYNTAX = {
  selector: "Property[computed=false][key.name='queryKey'][value.type='ArrayExpression']",
  message:
    "A hand-built queryKey array: tRPC reads take their key from the proxy (`trpc.<path>.queryKey(input)`), so the reader and every invalidation share one key (client-architecture-state-and-gates.md §10).",
};
const CLIENT_FORM_NAME_SYNTAX = {
  // The accessibility registries mount only registered surfaces, so auth and dialog forms rely on this guard.
  selector: "JSXOpeningElement[name.type='JSXIdentifier'][name.name='form']:not(:has(> JSXAttribute[name.name=/^aria-label(?:ledby)?$/]))",
  message: "A <form> needs an accessible name: add aria-label, or aria-labelledby pointing at its visible heading.",
};
// A room's track is a stamp the client stylesheet keys on. It is written in the one file below, and every carrier renders through the chat
// feature's `Track` component, so a copy cannot drift from the CSS that reads it.
const TRACK_STAMP_HOMES = homes("packages/client/src/features/chat/lib/chat-track.tsx");
const TRACK_STAMP_PATTERN = String.raw`/\bdata-track\b/`;
const TRACK_STAMP_SYNTAX = {
  selector: `:matches(JSXAttribute[name.name='data-track'], Literal[value=${TRACK_STAMP_PATTERN}], TemplateElement[value.raw=${TRACK_STAMP_PATTERN}])`,
  message: "A `data-track` stamp belongs to its home file; render the carrier through the chat feature's `Track` component.",
};
// Flat config replaces rule options, so each authored override carries the invariant.
const restrictedSyntax = (...restrictions: object[]): Linter.RuleEntry => ["error", INVISIBLE_CONTROL_SYNTAX, ...restrictions];

const CLIENT_SYNTAX = [CLIENT_QUERY_KEY_SYNTAX, CLIENT_FORM_NAME_SYNTAX, EMPTY_ARIA_NAME_SYNTAX, RAW_FONT_SIZE_SYNTAX, CLOCK_SYNTAX];

function rootSources(...refs: string[]): string[] {
  return refs.map((ref) => {
    const root =
      new Map([
        ["@tooling", "tooling/src"],
        ["@tests", "tests"],
        ["@scripts", "scripts"],
        ["@ui-authoring", "packages/ui"],
        ["@showcase", "packages/showcase-plugins/src"],
      ]).get(ref) ?? `packages/${ref.slice(1)}/src`;
    return `${root}/**/*.{ts,tsx}`;
  });
}

const SHOWCASE_AUTHOR_SOURCES = "packages/showcase-plugins/bundles/*/{main,ui,frame}.ts";
const AUTHORED_SRC = rootSources(
  "@client",
  "@ui",
  "@ui-authoring",
  "@server",
  "@db",
  "@contracts",
  "@kit",
  "@showcase",
  "@plugin-toolchain",
  "@workbench",
  "@default-content",
  "@inference",
  "@tooling",
  "@tests",
  "@scripts",
);

// The plugin host reads guest values in the membrane, the realm and the sandbox; only the marshal touches the binding's
// value calls, so the dump and C-string guards cover every other host file.
const PLUGIN_HOST = "packages/server/src/infra/plugin-host/**/*.ts";
const PLUGIN_MARSHAL = homes("packages/server/src/infra/plugin-host/marshal.ts");

const NATIVE_CONFIG: FlatConfig.Config[] = [
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/.cache/**",
      "**/.claude/worktrees/**",
      // Mutation sandboxes hold rewritten source, never authored input.
      ".stryker-tmp/**",
      "reports/**",
      "coverage/**",
      "playwright-report/**",
      "test-results/**",

      "packages/ui/src/tokens/index.ts",
      "tooling/src/snap/lib/devtools-frontend/**",
      "tooling/src/codemods/*/tests*/**",
    ],
  },
  {
    files: ["**/*.{js,mjs,cjs,ts,tsx,mts,cts}"],
    linterOptions: { reportUnusedDisableDirectives: "error" },
    rules: {
      "no-extend-native": "error",
      "no-proto": "error",
      "no-restricted-properties": [
        "error",
        { object: "Object", property: "setPrototypeOf", message: "Create the intended object without replacing its prototype." },
        { object: "Reflect", property: "setPrototypeOf", message: "Create the intended object without replacing its prototype." },
      ],
      "no-restricted-syntax": restrictedSyntax(),
      "no-warning-comments": ["error", { terms: [...INVISIBLE_CONTROL_TERMS, ...WORK_MARKER_TERMS], location: "anywhere" }],
    },
  },
  {
    files: ["**/*.{ts,tsx,mts,cts}"],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: { ecmaFeatures: { jsx: true }, sourceType: "module" },
    },
    plugins: { "@typescript-eslint": tseslint.plugin, tsdoc },
  },
  {
    files: ["**/*.{ts,tsx,mts,cts}"],
    rules: {
      "@typescript-eslint/ban-ts-comment": ["error", { "ts-expect-error": true, "ts-ignore": true, "ts-nocheck": true, "ts-check": false }],
      "tsdoc/syntax": "error",
    },
  },
  {
    files: ["tests/**/*.test-d.ts"],
    rules: {
      // Negative type assertions must fail compilation when the expected error disappears.
      "@typescript-eslint/ban-ts-comment": [
        "error",
        { "ts-expect-error": "allow-with-description", "ts-ignore": true, "ts-nocheck": true, "ts-check": false, minimumDescriptionLength: 10 },
      ],
    },
  },
  {
    files: ["**/*.{js,cjs,mjs}", ...AUTHORED_SRC, ...NODE_TOOL_SOURCE, "packages/showcase-plugins/bundles/**/*.ts"],
    plugins: { regexp },
    rules: {
      ...Object.fromEntries(
        Object.entries(regexp.configs["flat/recommended"].rules)
          .filter(([id]) => id.startsWith("regexp/"))
          .map(([id, setting]) => {
            const [, ...options] = Array.isArray(setting) ? setting : [];
            return [id, Array.isArray(setting) ? ["error", ...options] : "error"];
          }),
      ),
      // Spelling and unused-capture suggestions are not semantic correctness policies.
      "regexp/prefer-w": "off",
      "regexp/use-ignore-case": "off",
      "regexp/no-unused-capturing-group": "off",
      "regexp/no-super-linear-move": "error",
    },
  },
  {
    files: [".claude/**", "tooling/**", "tests/**", "scripts/**"],
    rules: { "regexp/no-super-linear-backtracking": "off" },
  },
  {
    // The shell guard's hooks are written against the Claude mod engine's API, not this repo's house style. The
    // `.opencode/plugins/orb-guard/tests/guard.test.ts` runs the shared rule modules.
    ignores: [".claude/marketplace/plugins/orb-guard/hooks/**"],
  },
  {
    // The OpenTUI JSX pragma is a compiler directive carried in a docblock; tsdoc reads its import source as a
    // malformed tag. Only a TUI part's first line is affected.
    files: [".opencode/plugins/**/*.tsx"],
    rules: { "tsdoc/syntax": "off" },
  },
  { files: SOURCE, languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: ROOT } } },
  {
    files: SOURCE,
    ignores: ["**/*.d.ts"],
    rules: {
      ...TYPE_SAFETY_RULES,
      "@typescript-eslint/no-floating-promises": ["error", { ignoreVoid: false }],
      // JSX event handlers may return a Promise; non-JSX void callbacks still require correct handling.
      "@typescript-eslint/no-misused-promises": ["error", { checksVoidReturn: { attributes: false } }],
      "@typescript-eslint/await-thenable": "error",
      "@typescript-eslint/require-await": "error",
      // Biome's useWhile spells an endless loop `while (true)`; a condition constant only by its type still reports.
      "@typescript-eslint/no-unnecessary-condition": ["error", { allowConstantLoopConditions: "only-allowed-literals" }],
      "@typescript-eslint/require-array-sort-compare": ["error", { ignoreStringArrays: true }],
      "@typescript-eslint/no-base-to-string": "error",
      "@typescript-eslint/no-unnecessary-type-conversion": "error",
      "@typescript-eslint/switch-exhaustiveness-check": "error",
      "@typescript-eslint/strict-boolean-expressions": "error",
      "@typescript-eslint/restrict-template-expressions": "error",
      "@typescript-eslint/no-deprecated": "error",
      "orb/derived-port-member": "error",
    },
  },
  {
    files: ["eslint.config.ts", "tooling/src/eslint/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: "(?:^|/)(?:brand-flow|brand-names|css-names|unwired)(?:/|$)",
              message: "D333: the lint modules never import an analysis tool. A judgment both share lives in the lint modules or in tooling/src/floor/.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["tooling/src/eslint/**/*.{ts,tsx}"],
    rules: {
      // AST readers deliberately ignore unrelated node kinds in their explicit default branches.
      "@typescript-eslint/switch-exhaustiveness-check": ["error", { considerDefaultExhaustiveForUnions: true }],
    },
  },
  ...["main", "ui", "frame"].map(
    (runtime): FlatConfig.Config => ({
      files: [`packages/showcase-plugins/bundles/*/${runtime}.ts`],
      languageOptions: {
        parserOptions: { project: [`packages/showcase-plugins/tsconfig.author-${runtime}.json`], projectService: false, tsconfigRootDir: ROOT },
      },
      rules: {
        ...ASYNC_SAFETY_RULES,
        "@typescript-eslint/require-await": "error",
        "@typescript-eslint/strict-boolean-expressions": "error",
        "@typescript-eslint/triple-slash-reference": ["error", { lib: "never", types: "never", path: "never" }],
      },
    }),
  ),
  // Reversed, so the earlier world's block comes last and its project wins a file two worlds name.
  ...TEST_WORLDS.toReversed().map(testWorldParser),
  {
    files: TEST_TYPED_SOURCE,
    ignores: ["**/*.d.{ts,mts,cts}"],
    // Async test doubles implement Promise contracts without asynchronous work.
    rules: ASYNC_SAFETY_RULES,
  },
  {
    // The patched plugin of the old config under-reported these two on literal operands; without the patch they report less.
    files: ["tests/**/*.{ts,tsx,mts,cts}"],
    ignores: ["**/*.d.{ts,mts,cts}"],
    rules: {
      "@typescript-eslint/consistent-type-assertions": [
        "error",
        { assertionStyle: "as", objectLiteralTypeAssertions: "never", arrayLiteralTypeAssertions: "never" },
      ],
      "@typescript-eslint/no-unsafe-type-assertion": "error",
    },
  },
  {
    files: ["tests/**/*.test-d.ts"],
    rules: {
      // The generic under test is the subject of a type assertion, so a single-use type parameter is the point.
      "@typescript-eslint/no-unnecessary-type-parameters": "off",
      // A negative assertion calls a member the type removed; the unresolved call is the subject.
      "@typescript-eslint/no-unsafe-call": "off",
      // A type test plants a literal or a bare value where a nominal class is asked for under `@ts-expect-error`; the
      // compiler's refusal of that plant is the subject, and no value in a type test runs.
      "@typescript-eslint/no-unsafe-class-instance-assignment": "off",
      "@typescript-eslint/no-unsafe-return": "off",
    },
  },
  {
    // Generic bridges between a runtime value and a conditional or mapped testkit type; an assertion is the only way to build the target.
    files: homes(
      "tests/support/node/ct-corpus-procedures.ts",
      "tests/support/iso/corpus-admission.ts",
      "tests/support/node/route-trpc.ts",
      "tests/support/node/corpus-capture.ts",
      "tests/support/node/corpus-procedure.ts",
      "tests/support/node/sdk-process-control.ts",
      "tests/support/node/route-orb-socket.ts",
    ),
    rules: { "@typescript-eslint/no-unsafe-type-assertion": "off", "@typescript-eslint/consistent-type-assertions": "off" },
  },
  {
    // The one home of the deliberately invalid input cast.
    files: homes("tests/support/iso/forged.ts"),
    rules: {
      "@typescript-eslint/no-unsafe-type-assertion": "off",
      "@typescript-eslint/consistent-type-assertions": "off",
      "@typescript-eslint/no-unnecessary-type-parameters": "off",
    },
  },
  {
    files: NODE_TOOL_SOURCE,
    ignores: ["**/*.d.{ts,mts,cts}"],
    languageOptions: { parserOptions: { project: ["tsconfig.node.json"], projectService: false, tsconfigRootDir: ROOT } },
    rules: ASYNC_SAFETY_RULES,
  },
  {
    files: ["packages/*/src/**/*.{ts,tsx,mts,cts}", "tooling/src/**/*.{ts,tsx,mts,cts}", "tests/**/*.{ts,mts,cts}", ...NODE_TOOL_SOURCE],
    ignores: [...REACT_SOURCE, ...PLAYWRIGHT_TESTS, "tests/**/*.dom.test.ts", "tests/**/*.dom.test-d.ts", "tests/support/browser/**"],
    rules: { "@typescript-eslint/triple-slash-reference": ["error", { lib: "never", types: "never", path: "never" }] },
  },
  {
    files: homes("packages/plugin-sdk/main.d.ts", "packages/plugin-sdk/ui.d.ts"),
    rules: { "@typescript-eslint/triple-slash-reference": ["error", { lib: "never", types: "never", path: "always" }] },
  },
  {
    files: REACT_SOURCE,
    plugins: {
      "react-hooks": reactHooks,
      "react-web-api": reactWebApi,
      "react-x": reactX,
      "react-you-might-not-need-an-effect": reactNoEffect,
      "jsx-a11y": jsxA11y,
    },
    settings: {
      "jsx-a11y": {
        components: {
          Button: "button",
          IconButton: "button",
          Toggle: "button",
          // Field context supplies the accessible name of these composite input controls at runtime.
          Switch: "input",
          Checkbox: "input",
          Input: "input",
          CommandInput: "input",
          Textarea: "textarea",
          Slider: "input",
          Select: "select",
        },
      },
    },
    rules: {
      ...REACT_HOOK_RULES,
      "react-web-api/no-leaked-event-listener": "error",
      "react-web-api/no-leaked-fetch": "error",
      "react-web-api/no-leaked-intersection-observer": "error",
      "react-web-api/no-leaked-interval": "error",
      "react-web-api/no-leaked-resize-observer": "error",
      "react-web-api/no-leaked-timeout": "error",
      "react-x/no-forward-ref": "error",
      "react-x/no-use-context": "error",
      "react-x/no-context-provider": "error",
      "react-x/no-clone-element": "error",
      "react-x/no-create-ref": "error",
      "react-x/no-children-count": "error",
      "react-x/no-children-for-each": "error",
      "react-x/no-children-map": "error",
      "react-x/no-children-only": "error",
      "react-x/no-class-component": "error",
      "react-x/no-missing-context-display-name": "error",
      "react-x/no-unstable-default-props": "error",
      "react-x/no-implicit-children": "error",
      "react-x/no-implicit-ref": "error",
      "react-x/no-unnecessary-use-prefix": "error",
      "react-x/no-children-to-array": "error",
      "react-x/no-set-state-in-component-did-update": "error",
      "react-you-might-not-need-an-effect/no-pass-live-state-to-parent": "error",
      "react-you-might-not-need-an-effect/no-derived-state": "error",
      "react-you-might-not-need-an-effect/no-chain-state-updates": "error",
      "react-you-might-not-need-an-effect/no-adjust-state-on-prop-change": "error",
      "react-you-might-not-need-an-effect/no-reset-all-state-on-prop-change": "error",
      "react-you-might-not-need-an-effect/no-initialize-state": "error",
      "react-you-might-not-need-an-effect/no-external-store-subscription": "error",
      ...jsxA11y.flatConfigs.strict.rules,
      // Outside the strict preset. It resolves a mapped control through `components` above, which Biome's native-only rule cannot.
      "jsx-a11y/no-aria-hidden-on-focusable": "error",
      "jsx-a11y/control-has-associated-label": [
        "error",
        { labelAttributes: ["label"], ignoreElements: ["audio", "canvas", "embed", "input", "textarea", "tr", "video"] },
      ],
      "jsx-a11y/label-has-associated-control": ["error", { controlComponents: ["Checkbox", "Switch", "Toggle", "Input"], assert: "either" }],
    },
  },
  {
    files: REACT_TEST_SOURCE,
    plugins: { "react-hooks": reactHooks },
    rules: REACT_HOOK_RULES,
  },
  {
    // The React compiler deliberately skips these third-party virtualizer wrappers.
    files: homes(
      "packages/ui/src/primitives/virtual-list/virtual-list.tsx",
      "packages/ui/src/primitives/message-list/message-list.tsx",
      "packages/ui/src/primitives/media-grid/media-grid.tsx",
    ),
    rules: { "react-hooks/incompatible-library": "off" },
  },
  {
    files: ["packages/client/src/**/*.{ts,tsx}"],
    plugins: { "@tanstack/query": pluginQuery, "@tanstack/router": pluginRouter },
    rules: {
      // A display pass's queue slot (`use-display-text.ts`) is a scheduling hint the query function reads, never an
      // input to its answer: rows whose pass is equal share one cached answer, whichever row asked first.
      "@tanstack/query/exhaustive-deps": ["error", { allowlist: { types: ["DisplayQueueSlot"] } }],
      "@tanstack/query/no-unstable-deps": "error",
      "@tanstack/query/no-void-query-fn": "error",
      "@tanstack/query/stable-query-client": "error",
      "@tanstack/query/prefer-query-options": "error",
      "@tanstack/query/mutation-property-order": "error",
      "@tanstack/query/infinite-query-property-order": "error",
      "@tanstack/query/no-rest-destructuring": "error",
      "@tanstack/router/create-route-property-order": "error",
      "@tanstack/router/route-param-names": "error",
    },
  },
  ...(
    [
      // The ui package: viewport variants and raw widths are refused; the layout and markdown primitives own widths.
      {
        name: "ui",
        files: ["packages/ui/src/**/*.{ts,tsx}"],
        ignores: ["packages/ui/src/layout/**", "packages/ui/src/markdown/**", DISABLED_STATE_HOME],
        restrict: [VIEWPORT_CLASSES, WIDTH_CLASSES, DISABLED_LOOK_CLASSES],
      },
      { name: "ui", files: [DISABLED_STATE_HOME], ignores: [], restrict: [VIEWPORT_CLASSES, WIDTH_CLASSES] },
      {
        name: "ui",
        files: ["packages/ui/src/layout/**/*.{ts,tsx}", "packages/ui/src/markdown/**/*.{ts,tsx}"],
        ignores: [],
        restrict: [VIEWPORT_CLASSES, DISABLED_LOOK_CLASSES],
      },
      // The app shell is the one home of viewport and pointer variants.
      {
        name: "client",
        files: ["packages/client/src/features/app-shell/**/*.{ts,tsx}"],
        ignores: [],
        restrict: [WIDTH_CLASSES, PAINT_CLASSES, DISABLED_LOOK_CLASSES],
      },
      {
        name: "client",
        files: ["packages/client/src/features/**/*.{ts,tsx}"],
        ignores: ["packages/client/src/features/app-shell/**"],
        restrict: [VIEWPORT_CLASSES, POINTER_CLASSES, WIDTH_CLASSES, PAINT_CLASSES, DISABLED_LOOK_CLASSES],
      },
      {
        name: "client",
        files: ["packages/client/src/**/*.{ts,tsx}"],
        ignores: ["packages/client/src/features/**"],
        restrict: [VIEWPORT_CLASSES, WIDTH_CLASSES, PAINT_CLASSES, DISABLED_LOOK_CLASSES],
      },
    ] as const
  ).map(({ name, files, ignores, restrict }): FlatConfig.Config => {
    const entryPoint = name === "ui" ? UI_STYLESHEET : CLIENT_STYLESHEET;
    const stylesheets = name === "ui" ? [UI_STYLESHEET] : [UI_STYLESHEET, CLIENT_STYLESHEET, SHELL_STYLESHEET];
    return {
      files: [...files],
      ignores: [...ignores],
      plugins: { "better-tailwindcss": betterTailwindcss },
      settings: { "better-tailwindcss": { entryPoint } },
      rules: {
        "better-tailwindcss/enforce-consistent-variable-syntax": ["error", { syntax: "shorthand" }],
        "better-tailwindcss/no-deprecated-classes": "error",
        "better-tailwindcss/no-unknown-classes": ["error", { ignore: authorClassIgnores(stylesheets) }],
        "better-tailwindcss/no-conflicting-classes": "error",
        "better-tailwindcss/no-duplicate-classes": "error",
        "better-tailwindcss/no-concatenated-classes": "error",
        // The namespace resets remove the stock scales; the patterns close the spellings a reset cannot see, per scope.
        "better-tailwindcss/no-restricted-classes": ["error", { restrict: [...RESTRICTED_CLASSES, ...restrict], selectors: CLASS_SELECTORS }],
        // Tailwind's own order, so a class list reads the same everywhere; component and unknown classes keep their place.
        "better-tailwindcss/enforce-consistent-class-order": ["error", { order: "official" }],
        "better-tailwindcss/enforce-consistent-variant-order": "error",
        // Canonical spellings only: `collapse` is off because it folds two house tokens with one value into the wrong name
        // (`text-label leading-label` into `text-code/label`), and the `(--token)` forms are ignored because the bare forms
        // it would prefer are the ones `no-restricted-classes` refuses; `logical` is enforce-logical-properties' axis.
        "better-tailwindcss/enforce-canonical-classes": ["error", { collapse: false, logical: false, ignore: [String.raw`\(--`] }],
        "better-tailwindcss/enforce-shorthand-classes": "error",
        "better-tailwindcss/enforce-logical-properties": ["error", { selectors: CLASS_SELECTORS }],
        // The trailing form is Tailwind v4's; the modifier itself is refused above, so this governs only a named exception.
        "better-tailwindcss/enforce-consistent-important-position": ["error", { position: "recommended" }],
        // Biome's lineWidth is 160; the same width here means the two never fight over a class string.
        "better-tailwindcss/enforce-consistent-line-wrapping": ["error", { printWidth: 160, group: "newLine", preferSingleLine: true, indent: 2 }],
        "better-tailwindcss/no-unnecessary-whitespace": ["error", { allowMultiline: true }],
      },
    };
  }),
  {
    files: ["packages/server/src/**/*.ts", "packages/db/src/**/*.ts"],
    plugins: { drizzle },
    // The plugin matches a receiver by its last member name, so `db` also covers `ctx.db`, `deps.db` and `this.db`;
    // every database handle in these trees is named `db`, and an empty list would flag every Map and Set `delete`.
    rules: {
      "drizzle/enforce-delete-with-where": ["error", { drizzleObjectName: ["db"] }],
      "drizzle/enforce-update-with-where": ["error", { drizzleObjectName: ["db"] }],
    },
  },
  {
    files: ["tests/**/*.{ts,tsx}"],
    ignores: PLAYWRIGHT_TESTS,
    plugins: { vitest },
    settings: {
      vitest: {
        vitestImports: ["@orb/testkit/node", "@orb/testkit/tooling", /(?:^|\/)(?:_fixtures|_support|fixtures|tool-fixtures|[\w-]+\.fixtures)\.ts$/u],
      },
    },
    rules: {
      "vitest/expect-expect": [
        "error",
        { assertFunctionNames: ["expect", "expectTypeOf"], additionalTestBlockFunctions: ["auditRuleTest", "cellTest", "forEachAuthMode"] },
      ],
      "vitest/valid-expect": ["error", { maxArgs: 2 }],
      "vitest/no-standalone-expect": ["error", { additionalTestBlockFunctions: ["auditRuleTest", "beforeAll", "cellTest", "forEachAuthMode", "portraitTest"] }],
      "vitest/valid-title": ["error", { allowArguments: true }],
      "vitest/valid-describe-callback": "error",
      "vitest/no-disabled-tests": "error",
      "vitest/warn-todo": "error",
      "vitest/no-interpolation-in-snapshots": "error",
      "vitest/require-local-test-context-for-concurrent-snapshots": "error",
      "vitest/no-focused-tests": "error",
      "vitest/no-identical-title": "error",
      "vitest/no-commented-out-tests": "error",
      "vitest/no-conditional-expect": "error",
      "vitest/no-duplicate-hooks": "error",
      "vitest/valid-expect-in-promise": "error",
      "vitest/require-awaited-expect-poll": "error",
      "vitest/no-conditional-tests": "error",
      "vitest/prefer-strict-boolean-matchers": "error",
    },
  },
  {
    files: ["tests/**/*.test.ts"],
    ignores: PLAYWRIGHT_TESTS,
    rules: { "vitest/no-import-node-test": "error" },
  },
  {
    files: PLAYWRIGHT_TESTS,
    plugins: { playwright },
    rules: {
      "playwright/expect-expect": ["error", { assertFunctionNames: ["expect", "expectTypeOf"] }],
      "playwright/no-skipped-test": ["error", { allowConditional: true }],
      "playwright/prefer-to-have-count": "error",
      "playwright/prefer-web-first-assertions": "error",
      "playwright/no-unnecessary-assertions": "error",
      "playwright/no-unused-locators": "error",
      "playwright/no-unsafe-references": "error",
      "playwright/valid-expect": "error",
      "playwright/missing-playwright-await": "error",
      "playwright/no-focused-test": "error",
      "playwright/no-wait-for-timeout": "error",
      "playwright/no-wait-for-selector": "error",
      "playwright/no-wait-for-navigation": "error",
      "playwright/no-networkidle": "error",
      "playwright/no-element-handle": "error",
      "playwright/no-page-pause": "error",
      "playwright/no-eval": "error",
      "playwright/no-identical-title": "error",
      "playwright/no-useless-await": "error",
      "playwright/valid-expect-in-promise": "error",
      "playwright/prefer-to-have-length": "error",
      "playwright/prefer-native-locators": "error",
      "playwright/no-useless-not": "error",
      "playwright/no-magic-timeouts": "error",
      "playwright/no-action-timeout": "error",
      "playwright/no-force-option": "error",
      "playwright/no-get-by-title": "error",
      "playwright/no-conditional-expect": "error",
      "playwright/prefer-locator": "error",
    },
  },
];
const browserGlobalsOverride = biomeConfig.overrides.find(
  ({ includes, linter }) => includes.includes("packages/client/**") && linter?.rules.style?.noRestrictedGlobals !== undefined,
);
if (browserGlobalsOverride?.linter?.rules.style?.noRestrictedGlobals === undefined) {
  throw new Error("The browser Node-global policy must be configured in Biome");
}
const UNSUPPORTED_AT_FLOOR = unsupportedAtFloor(BROWSER_TARGETS);
// The page script and what it imports statically run before the polyfills are installed (packages/client/src/entry.ts), so nothing there is trusted.
// A `files` pattern matches with `/` only, so the native relative path is rewritten on Windows.
const PRE_POLYFILL_SOURCE = staticImportGraph(fileURLToPath(new URL("./packages/client/src/entry.ts", import.meta.url))).map((file) =>
  posixPath(relative(ROOT, file)),
);
// Exact DOM-boundary calls; additional calls in these files remain findings.
export const DOM_LOOKUP_HOMES = [
  {
    file: "packages/client/src/components/overflow-actions.tsx",
    function: "firstControlIn",
    method: "querySelector",
    receiver: "cell",
    selector: "button, a[href]",
    reason:
      "A row action is whatever its caller placed in its cell, so a folded action's focus passes to the next shown action's control; the cell publishes no handle to it",
  },
  {
    file: "packages/client/src/components/setting-teach-row.tsx",
    function: "SettingRow/focusControl",
    method: "querySelector",
    receiver: "rowRef.current",
    selector: 'input, textarea, select, [role="combobox"], [role="switch"], [role="checkbox"], [role="slider"], [role="radio"], [role="spinbutton"]',
    reason:
      "A setting's value control is whatever its caller placed in the row, so Reset hands focus back to the first one by role; the row publishes no handle to it",
  },
  {
    file: "packages/client/src/features/app-shell/components/context-bracket.tsx",
    function: "ContextBracket",
    method: "querySelector",
    receiver: "rootRef.current",
    selector: '[data-slot="tabs-tab"][data-active]',
    reason: "the shell's tab rail scrolls its own active cell into view; the Tabs part publishes no active-cell handle",
  },
  {
    file: "packages/client/src/features/app-shell/components/modal-host.tsx",
    function: "visibleModalTrigger",
    method: "querySelectorAll",
    receiver: "document",
    selector: "[data-modal-trigger]",
    reason: "the focus return finds the rendered rail or topbar trigger that opened the modal, which the shell chrome draws",
  },
  {
    file: "packages/client/src/features/app-shell/components/modal-host.tsx",
    function: "DialogModal",
    method: "closest",
    receiver: "trigger",
    selector: '[data-slot="you-sheet"]',
    reason: "the focus return finds the rendered rail or topbar trigger that opened the modal, which the shell chrome draws",
  },
  {
    file: "packages/client/src/features/app-shell/hooks/use-shell-track-flip.ts",
    function: "holdTrailWidth",
    method: "querySelector",
    receiver: "grid",
    selector: ".shell-topbar-trail",
    reason: "the FLIP records the topbar trail row's width at the stamp, from its inline claim; the row publishes no handle",
  },
  {
    file: "packages/client/src/features/app-shell/lib/bug-report-capture.ts",
    function: "readRoute",
    method: "querySelector",
    receiver: "document",
    selector: '[aria-current="page"]',
    reason: "dev bug-report capture reads the live page the reporter was looking at",
  },
  {
    file: "packages/client/src/features/app-shell/lib/bug-report-capture.ts",
    function: "readObservableElement",
    method: "querySelector",
    receiver: "document",
    selector: "(selector)",
    reason: "dev bug-report capture reads the live page the reporter was looking at",
  },
  {
    file: "packages/client/src/features/app-shell/surfaces/app-shell.tsx",
    function: "useOverlayFocus",
    method: "querySelector",
    receiver: "grid.current",
    selector: `(\`[data-focus-return-marker="\${focusReturnMarker}"]\`)`,
    reason: "a closed panel hands focus to its toggle, which the shell frame stamps with a marker",
  },
  {
    file: "packages/client/src/features/character/hooks/use-roving-chip-focus.ts",
    function: "useRovingChipFocus/onKeyDown",
    method: "querySelectorAll",
    receiver: "event.currentTarget",
    selector: "(itemSelector)",
    reason: "a roving group discovers its items under its own container",
  },
  {
    file: "packages/client/src/features/character/hooks/use-roving-chip-focus.ts",
    function: "useRovingChipFocus/onFocus",
    method: "querySelectorAll",
    receiver: "event.currentTarget",
    selector: "(itemSelector)",
    reason: "a roving group discovers its items under its own container",
  },
  {
    file: "packages/client/src/features/chat/components/members-panel.tsx",
    function: "rowControls",
    method: "closest",
    receiver: "from",
    selector: '[data-slot="member-row"]',
    reason: "a roving row discovers its own controls, which depend on the row kind and the pointer",
  },
  {
    file: "packages/client/src/features/chat/components/members-panel.tsx",
    function: "rowControls",
    method: "querySelectorAll",
    receiver: "row",
    selector: "button",
    reason: "a roving row discovers its own controls, which depend on the row kind and the pointer",
  },
  {
    file: "packages/client/src/features/chat/hooks/use-flank-presentation.ts",
    function: "useOverlayDismiss/onPointerDown",
    method: "closest",
    receiver: "event.target",
    selector: '[data-slot="toast-viewport"]',
    reason: "the overlay's outside-press exit treats a press in the portaled notice region as inside, since an Undo there restores a panel into the overlay",
  },
  {
    file: "packages/client/src/features/config/hooks/use-config-scroll-spy.ts",
    function: "useConfigScrollSpy/initialCompute",
    method: "querySelector",
    receiver: "container",
    selector: `(\`[id^="\${prefix}"]\`)`,
    reason: "the settings host addresses contribution anchors by the registry-minted id prefix (client-architecture-lockdown.md §8)",
  },
  {
    file: "packages/client/src/features/config/lib/config-jump.ts",
    function: "scrollToAnchor/find",
    method: "querySelector",
    receiver: "container",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: Selector interpolation is literal source; the formatter reverts its escaped template form.
    selector: "(`#${CSS.escape(anchorId)}`)",
    reason: "the settings host addresses contribution anchors by the registry-minted id prefix (client-architecture-lockdown.md §8)",
  },
  {
    file: "packages/client/src/features/config/lib/config-scroll-spy.ts",
    function: "computeActiveSub",
    method: "querySelectorAll",
    receiver: "container",
    selector: `(\`[id^="\${prefix}"]\`)`,
    reason: "the settings host addresses contribution anchors by the registry-minted id prefix (client-architecture-lockdown.md §8)",
  },
  {
    file: "packages/client/src/features/config/lib/config-scroll-spy.ts",
    function: "computeVisibleSettings",
    method: "querySelectorAll",
    receiver: "container",
    selector: '[data-slot="setting-row"][data-setting]',
    reason: "the settings host addresses contribution anchors by the registry-minted id prefix (client-architecture-lockdown.md §8)",
  },
  {
    file: "packages/client/src/features/config/lib/config-scroll-spy.ts",
    function: "computeVisibleSettings",
    method: "closest",
    receiver: "row",
    selector: `(\`[id^="\${prefix}"]\`)`,
    reason: "the settings host addresses contribution anchors by the registry-minted id prefix (client-architecture-lockdown.md §8)",
  },
  {
    file: "packages/client/src/features/config/lib/config-jump.ts",
    function: "whenControlMounts/find",
    method: "querySelector",
    receiver: "root",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: Selector interpolation is literal source; the formatter reverts its escaped template form.
    selector: "(`#${CSS.escape(controlId)}`)",
    reason: "the settings host addresses a setting control by the registry-minted control id (client-architecture-lockdown.md §8)",
  },
  {
    file: "packages/client/src/features/home/lib/use-balanced-foot.ts",
    function: "useBalancedFoot/balance",
    method: "querySelector",
    receiver: "hearth",
    selector: '[data-slot="skeleton"], [data-home-held]',
    reason: "the balancer measures the two columns it does not render and asks whether a placeholder is left in them",
  },
  {
    file: "packages/client/src/features/home/lib/use-balanced-foot.ts",
    function: "useBalancedFoot/balance",
    method: "querySelector",
    receiver: "shelf",
    selector: '[data-slot="skeleton"], [data-home-held]',
    reason: "the balancer measures the two columns it does not render and asks whether a placeholder is left in them",
  },
  {
    file: "packages/client/src/features/persona/components/persona-switch-list.tsx",
    function: "PersonaSwitchList/onKeyDown",
    method: "querySelectorAll",
    receiver: "event.currentTarget",
    selector: "[data-switch-row-button]",
    reason: "a roving group discovers its items under its own container",
  },
  {
    file: "packages/client/src/features/stats/lib/leaderboard-row-focus.ts",
    function: "openerRow",
    method: "querySelector",
    receiver: "document",
    selector: `(\`[\${LEADERBOARD_ROW_ATTR}="\${characterId}"] [data-slot="list-row-body"]\`)`,
    reason: "Back returns focus to a virtualized finder row in a sibling pane, addressed by the character attribute the row publishes",
  },
  {
    file: "packages/client/src/features/stats/lib/use-leaderboard-roving.ts",
    function: "rowsIn",
    method: "querySelectorAll",
    receiver: "container",
    selector: '[data-slot="list-row-body"]',
    reason: "a roving group discovers its items under its own container",
  },
  {
    file: "packages/client/src/features/tag/lib/labels-focus-targets.ts",
    function: "bySlot",
    method: "querySelector",
    receiver: "document",
    selector: `(\`[data-slot="\${slot}"]\`)`,
    reason: "the finder and the library are sibling panes with no shared ancestor; each is addressed by its stamped data-slot",
  },
  {
    file: "packages/client/src/features/tag/lib/labels-focus-targets.ts",
    function: "focusFinderSearch",
    method: "querySelector",
    receiver: "finderRoot()",
    selector: "input",
    reason: "the finder and the library are sibling panes with no shared ancestor; each is addressed by its stamped data-slot",
  },
  {
    file: "packages/client/src/features/tag/lib/labels-focus-targets.ts",
    function: "labelRowOpener",
    method: "querySelector",
    receiver: "document",
    selector: `(\`[data-label-row="\${tagId}"] [data-slot="list-row-actions"] button\`)`,
    reason: "the finder and the library are sibling panes with no shared ancestor; each is addressed by its stamped data-slot",
  },
  {
    file: "packages/client/src/dev/agent-nav/panel-request.ts",
    function: "readPanelElement",
    method: "querySelector",
    receiver: "document",
    selector: `(\`.shell-panel[data-panel-side="\${panel}"]\`)`,
    reason: "The development navigation adapter addresses shell-owned panel markers to drive the requested panel.",
  },
  {
    file: "packages/client/src/dev/agent-nav/panel-request.ts",
    function: "resolvePanelRequest",
    method: "querySelector",
    receiver: "document",
    selector: ".shell-grid",
    reason: "The development navigation adapter addresses shell-owned panel markers to drive the requested panel.",
  },
  {
    file: "packages/client/src/lib/view-transition.ts",
    function: "destinationDeadline",
    method: "querySelector",
    receiver: "g.document",
    selector: ".shell-grid",
    reason: "The transition lifecycle adapter reads the frame's declared swap deadline from the one element that carries it.",
  },
  {
    file: "packages/client/src/lib/view-transition.ts",
    function: "destinationSettled/check",
    method: "querySelector",
    receiver: "g.document",
    selector:
      '.shell-content [data-slot="skeleton"], .shell-content [data-ready="false"], .shell-panel[data-panel-side="list"]:not([data-panel-mode="collapsed"]) [data-slot="skeleton"], .shell-panel[data-panel-side="list"]:not([data-panel-mode="collapsed"]) [data-ready="false"]',
    reason: "The transition lifecycle adapter reads its destination-pending marker before releasing the transition.",
  },
  {
    file: "packages/client/src/lib/use-focus-on-mount.ts",
    function: "keepsFocus",
    method: "closest",
    receiver: "active",
    selector: '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]',
    reason: "The shared focus boundary checks overlay ownership before moving focus, including a surviving global dialog or an open menu.",
  },
  {
    file: "packages/client/src/lib/use-focus-on-mount.ts",
    function: "keepsFocus",
    method: "closest",
    receiver: "target",
    selector: '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]',
    reason: "The shared focus boundary checks overlay ownership before moving focus, including a surviving global dialog or an open menu.",
  },
  {
    file: "packages/client/src/lib/use-focus-on-mount.ts",
    function: "useArrivalFocus",
    method: "querySelector",
    receiver: "browserDocument",
    selector:
      '[data-panel-side="list"] [data-slot="list-pane-action"] :is(button, a[href], input, select, textarea):not(:disabled):not([inert] *):not([data-overflowed] *)',
    reason: "A list surface lands arrival focus on its LIST band's first control; the band is a sibling shell region, so no ref reaches it.",
  },
  {
    file: "packages/client/src/lib/motion-dead-class-flagger.ts",
    function: "addsStylesheet",
    method: "querySelector",
    receiver: "node",
    selector: 'style, link[rel="stylesheet"]',
    reason: "Development motion diagnostics inspect the live document against stylesheet selectors.",
  },
  {
    file: "packages/client/src/lib/motion-animation-state.ts",
    function: "isExternalDevtoolsElement",
    method: "closest",
    receiver: "el",
    selector: '[data-testid^="tsd-"], [aria-label="Open TanStack Devtools"]',
    reason: "Development motion diagnostics exclude the external developer-tools host.",
  },
  {
    file: "packages/client/src/lib/agent-bridge.ts",
    function: "installAgentDebugHandle/shell",
    method: "querySelector",
    receiver: "document",
    selector: '[aria-current="page"]',
    reason: "The development agent adapter projects rendered shell state and visible chat articles.",
  },
  {
    file: "packages/client/src/lib/agent-bridge.ts",
    function: "installAgentDebugHandle/shell",
    method: "querySelectorAll",
    receiver: "document",
    selector: ".shell-panel",
    reason: "The development agent adapter projects rendered shell state and visible chat articles.",
  },
  {
    file: "packages/client/src/lib/agent-bridge.ts",
    function: "installAgentDebugHandle/shell",
    method: "querySelectorAll",
    receiver: "document",
    selector: 'article,[role="article"]',
    reason: "The development agent adapter projects rendered shell state and visible chat articles.",
  },
  {
    file: "packages/client/src/lib/motion-flaggers.ts",
    function: "scanUnreservedSpace",
    method: "querySelectorAll",
    receiver: "document",
    selector: "img, video, iframe, canvas",
    reason: "Development motion diagnostics inspect replaced-element geometry in the live document.",
  },
  {
    file: "packages/client/src/lib/motion-stats.ts",
    function: "sourcesAreVirtualized",
    method: "closest",
    receiver: "source.node",
    selector: '[data-slot="message-list-viewport"],[data-slot="virtual-list-viewport"]',
    reason: "Development motion diagnostics identify virtualized scroll viewports before judging layout shifts.",
  },
  {
    file: "packages/client/src/dev/agent-plugin/ui.ts",
    function: "hostObservation",
    method: "closest",
    receiver: "element",
    selector: '[aria-hidden="true"]',
    reason: "The read-only development plugin inventory observes existing host ancestry without changing eligibility or mounting UI.",
  },
  {
    file: "packages/client/src/dev/agent-plugin/ui.ts",
    function: "surfaceHosts",
    method: "querySelectorAll",
    receiver: "document",
    selector: "(selector)",
    reason: "The read-only development plugin inventory addresses private DEV identity attributes on existing plugin attribution shells.",
  },
  {
    file: "packages/client/src/dev/agent-plugin/ui.ts",
    function: "commandHosts",
    method: "querySelectorAll",
    receiver: "document",
    selector: "(selector)",
    reason: "The read-only development plugin inventory addresses private DEV identity attributes on existing composer controls.",
  },
  {
    file: "packages/client/src/dev/agent-plugin/ui.ts",
    function: "menuHosts",
    method: "querySelectorAll",
    receiver: "document",
    selector: "(selector)",
    reason: "The read-only development plugin inventory reads the composer's resolved command roster while its menu is closed.",
  },
  {
    file: "packages/client/src/lib/agent-bridge-appearance.ts",
    function: "domObservableSamples",
    method: "querySelectorAll",
    receiver: "document",
    selector: "(observable.selector)",
    reason: "The development appearance adapter reads the production observable manifest and rendered message roles.",
  },
  {
    file: "packages/client/src/lib/agent-bridge-appearance.ts",
    function: "readAppearanceMatrixBridgeContract",
    method: "querySelectorAll",
    receiver: "document",
    selector: '[data-slot="message-row"][data-message-id]',
    reason: "The development appearance adapter reads the production observable manifest and rendered message roles.",
  },
  {
    file: "packages/client/src/lib/select-entrance-evidence.ts",
    function: "controlledIds",
    method: "querySelectorAll",
    receiver: "positioner",
    selector: "[id]",
    reason: "The development select diagnostic adapter correlates portalled select parts by their public data-slot and aria-controls contract.",
  },
  {
    file: "packages/client/src/lib/select-entrance-evidence.ts",
    function: "relatedTrigger",
    method: "querySelectorAll",
    receiver: "document",
    selector: '[data-slot="select-trigger"]',
    reason: "The development select diagnostic adapter correlates portalled select parts by their public data-slot and aria-controls contract.",
  },
  {
    file: "packages/client/src/lib/select-entrance-evidence.ts",
    function: "confirmPositionerForTrigger",
    method: "querySelectorAll",
    receiver: "document",
    selector: '[data-slot="select-positioner"]',
    reason: "The development select diagnostic adapter correlates portalled select parts by their public data-slot and aria-controls contract.",
  },
  {
    file: "packages/client/src/lib/select-entrance-evidence.ts",
    function: "confirmPositioner",
    method: "querySelector",
    receiver: "positioner",
    selector: '[data-slot="select-popup"]',
    reason: "The development select diagnostic adapter correlates portalled select parts by their public data-slot and aria-controls contract.",
  },
  {
    file: "packages/client/src/lib/select-entrance-evidence.ts",
    function: "recordAddedNode",
    method: "querySelectorAll",
    receiver: "node",
    selector: '[data-slot="select-positioner"]',
    reason: "The development select diagnostic adapter correlates portalled select parts by their public data-slot and aria-controls contract.",
  },
  {
    file: "packages/client/src/lib/select-entrance-evidence.ts",
    function: "installSelectEntranceObserver",
    method: "querySelectorAll",
    receiver: "document",
    selector: '[data-slot="select-positioner"]',
    reason: "The development select diagnostic adapter correlates portalled select parts by their public data-slot and aria-controls contract.",
  },
  {
    file: "packages/client/src/main.tsx",
    function: "<module>",
    method: "getElementById",
    receiver: "document",
    selector: "root",
    reason: "The browser composition root mounts React into the HTML entry root.",
  },
  {
    file: "packages/client/src/components/skip-to-first-row.tsx",
    function: "SkipToFirstRow",
    method: "querySelector",
    receiver: "containerRef.current",
    selector: '[data-slot="list-row-body"]',
    reason: "The list skip-link adapter resolves the first rendered ListRow inside its caller-supplied container ref.",
  },
  {
    file: "packages/client/src/components/query-boundary.tsx",
    function: "isVisibleTabStop",
    method: "closest",
    receiver: "element",
    selector: '[aria-hidden="true"], [inert]',
    reason: "The shared retry focus boundary finds the first visible tab stop in its mounted recovery subtree.",
  },
  {
    file: "packages/client/src/components/query-boundary.tsx",
    function: "firstVisibleTabStop",
    method: "querySelectorAll",
    receiver: "root",
    selector: 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [contenteditable="true"], [tabindex]',
    reason: "The shared retry focus boundary finds the first visible tab stop in its mounted recovery subtree.",
  },
  {
    file: "packages/client/src/components/use-roving-radio-group.ts",
    function: "radiosIn",
    method: "querySelectorAll",
    receiver: "container",
    selector: '[role="radio"]',
    reason: "The shared radio composite discovers its rendered radio buttons inside its caller-supplied group ref.",
  },
  {
    file: "packages/client/src/forms/editor/focus-invalid-field.ts",
    function: "focusFirstInvalidField",
    method: "querySelector",
    receiver: "document",
    selector: '[aria-invalid="true"]',
    reason: "The form submission focus adapter resolves the first aria-invalid control after native form validation.",
  },
  {
    file: "packages/client/src/forms/editor/focus-invalid-field.ts",
    function: "focusFirstInvalidFieldIn",
    method: "querySelector",
    receiver: "form",
    selector: '[aria-invalid="true"]',
    reason: "The form submission focus adapter resolves the first aria-invalid control after native form validation.",
  },
] as const;
// One read of production source for every test-authoring index, made when the first of them is asked for.
const PRODUCTION_MODULES = lazy(() => productionModules(ROOT));

const localPlugin = createOrbPlugin({
  domLookupHomes: DOM_LOOKUP_HOMES,
  baseUiDoors: baseUiDoors(fileURLToPath(new URL("./packages/ui", import.meta.url))),
  browserNodeGlobals: new Set([...Object.keys(browserGlobalsOverride.linter.rules.style.noRestrictedGlobals.options.deniedGlobals), "process"]),
  // The map keys each component by its camelCase name; the rule matches the element name.
  floorlessControls: new Set(
    Object.entries(BUTTON_BOX_OVERFLOW)
      .filter(([, steps]) => Object.values(steps).every(Boolean))
      .map(([component]) => `${component.charAt(0).toUpperCase()}${component.slice(1)}`),
  ),
  shellClasses: new Set(OWNER_CSS_SHELL_CLASSES),
  shellSlots: shellOwnedSlots(ROOT),
  exportedLabels: lazy(() => exportedLabels(ROOT, PRODUCTION_MODULES())),
  exportedProductionValues: lazy(() => exportedProductionValues(ROOT, PRODUCTION_MODULES())),
  exportedRosters: lazy(() => exportedRosters(ROOT, PRODUCTION_MODULES())),
  inlineUnionPairs: lazy(() => inlineUnionPairs(PRODUCTION_MODULES())),
  appearanceVocabulary: appearanceChannelVocabulary(),
  browserUnsupported: withoutPolyfilled(UNSUPPORTED_AT_FLOOR, POLYFILLED_BUILTINS),
  browserUnsupportedBeforePolyfills: UNSUPPORTED_AT_FLOOR,
  browserHarmless: HARMLESS_WHEN_UNSUPPORTED,
  candidatesToCss: (classes) => designSystem.candidatesToCss(classes),
  customProperties: customPropertyUses(ROOT),
  classifyClass: classClassifier((classes) => designSystem.candidatesToCss(classes)),
  propOwners: classOwners(ROOT),
  intentColors: INTENT_COLORS,
  cssVocabulary: {
    tokens: new Map(Object.entries(TOKENS).map(([key, { cssVar }]) => [cssVar, key])),
    media: new Map(Object.entries(MEDIA_QUERIES).map(([key, condition]) => [condition, key])),
  },
  libClusters: lazy(() => libClusters(ROOT)),
  sharedConstants: lazy(() => sharedConstants(ROOT)),
});
const APPEARANCE_LITERAL_FIXTURES = homes(
  "tests/tooling/eslint-appearance-name.test.ts",
  "tests/tooling/eslint-custom-property-declared.test.ts",
  "tests/tooling/eslint-test-authoring.test.ts",
  "tests/tooling/stylelint-rules.test.ts",
);
// The only files that may spell a portal-float z token: each is a surface that portals to
// [data-slot="portal-root"] or mounts at the document root. A new consumer is a finding, not an entry here.
const PORTAL_FLOAT_HOMES = homeReasons({
  "packages/ui/src/lib/popup-surface.ts": "the shared popup surface every portaled popup composes",
  "packages/ui/src/primitives/combobox/variants.ts": "its positioner portals to the portal root",
  "packages/ui/src/primitives/popover/variants.ts": "its positioner portals to the portal root",
  "packages/ui/src/primitives/menu/variants.ts": "its positioner portals to the portal root",
  "packages/ui/src/primitives/select/variants.ts": "its positioner portals to the portal root",
  "packages/ui/src/primitives/autocomplete/variants.ts": "its positioner portals to the portal root",
  "packages/ui/src/primitives/tooltip/variants.ts": "its positioner portals to the portal root",
  "packages/ui/src/primitives/toast/variants.ts": "its viewport portals to the portal root",
  "packages/ui/src/primitives/alert-dialog/variants.ts": "its viewport portals to the portal root",
  "packages/ui/src/primitives/dialog/variants.ts": "its viewport portals to the portal root",
  "packages/ui/src/primitives/drawer/variants.ts": "its backdrop and viewport portal to the portal root",
  "packages/ui/src/art/web-weave/variants.ts": "the boot veil mounts at the document root, above the whole shell",
});
// The only files that make motion in JS (motion-and-animation-guide.md §1.5). Each carries a shape the rule matches and says
// why CSS cannot express it; tests/tooling/eslint-motion-gates.test.ts fails a home the rule no longer matches.
const FLIP_INVERSION_HOMES = homeReasons({
  "packages/ui/src/primitives/tabs/tabs.tsx":
    "the tabs indicator glide: the delta between two runtime boxes, inverted inline and flushed so the slot's transition runs it home",
  "packages/ui/src/art/web-weave/web-weave.tsx":
    "the brand web's canvas frame loop paints pixels, not style; the canvas has no CSS property to key a transition off",
  "packages/ui/src/stream/use-smooth-text.ts": "the streamed-text pacer reveals a string prefix on frames; text content has no style property to transition",
  "packages/client/src/features/refinery/hooks/use-count-up.ts":
    "the hero gauge counts a printed figure that must equal the Meter's value; the figure is text content, not a style",
});
// The only client files that touch browser storage directly. client-architecture-state-and-gates.md §10a sanctions each one and states why.
const RAW_STORAGE_HOMES = homes(
  "packages/client/src/state/durable-local.ts",
  "packages/client/src/data/session-resume.ts",
  "packages/client/src/lib/probe-mode.ts",
  "packages/client/src/main.tsx",
);
// The DB probes Tier-2-Foundation.md names: they read @orb/db down, with no port. Each takes ReadOnlyDb, so a write
// from a probe fails the typecheck (tests/server/foundation/observability/debug/inspect/read-only-probes.test-d.ts).
const DEBUG_DB_PROBES = "packages/server/src/foundation/observability/debug/inspect/**";
const LOCAL_RULE_BLOCKS: FlatConfig.Config[] = (
  [
    { files: ["tests/**/*.{ts,tsx}"], rules: { "orb/no-test-fabrication": "error" } },
    {
      files: ["packages/**/*.{ts,tsx}", "tooling/src/**/*.{ts,tsx}", "tests/**/*.{ts,tsx}"],
      ignores: homes(
        // Generated CSS is exempt (D336): the token map the build emits, and the generator that emits the appearance channel.
        "packages/ui/src/tokens/index.ts",
        "packages/client/appearance-channel.build.ts",
        // The rules' own refusal fixtures spell the recipes they refuse.

        "tests/tooling/eslint-intent-color-recipe.test.ts",
        "tests/tooling/stylelint-intent-color-recipe.test.ts",
      ),
      rules: { "orb/no-intent-color-recipe": "error" },
    },
    {
      files: ["packages/client/src/**/*.{ts,tsx}", "packages/ui/src/**/*.{ts,tsx}"],
      ignores: Object.keys(PORTAL_FLOAT_HOMES),
      rules: { "orb/no-portal-float-token": "error" },
    },
    {
      files: ["packages/client/src/**/*.{ts,tsx}", "packages/ui/src/**/*.{ts,tsx}"],
      ignores: Object.keys(FLIP_INVERSION_HOMES),
      rules: { "orb/no-unruled-flip-inversion": "error" },
    },
    {
      files: ["packages/client/src/**/*.{ts,tsx}", "packages/ui/src/**/*.{ts,tsx}"],
      rules: {
        "orb/baseui-state-data-attributes": "error",
        "orb/no-off-token-inline-style": "error",
        "orb/theme-override-only-via-scope": "error",
      },
    },
    { files: ["packages/client/src/**/*.{ts,tsx}"], rules: { "orb/trpc-payload-declared-keys": "error" } },
    {
      files: [
        "packages/server/src/**/*.ts",
        "packages/inference/src/**/*.ts",
        "packages/workbench/src/**/*.ts",
        "packages/client/src/**/*.{ts,tsx}",
        "packages/kit/src/**/*.ts",
        "packages/ui/src/**/*.{ts,tsx}",
      ],
      rules: { "orb/trpc-output-declared-keys": "error" },
    },
    { files: ["packages/*/src/**/*.{ts,tsx}"], rules: { "orb/no-unsafe-cast": "error", "orb/narrowed-json-brand": "error" } },
    // A cast in a test or a tool asserts a shape nothing checks, so a fixture or a file read drifts silently.
    { files: ["tests/**/*.{ts,tsx}", "tooling/src/**/*.{ts,tsx}", "scripts/**/*.{ts,tsx}"], rules: { "orb/no-unsafe-cast": "error" } },
    // A role call's result read through the checker's type: no cast to a resolution, and a one-input batch read only through
    // its sole-item door, which is the one place that indexes it.
    { files: ["packages/{server,inference,workbench}/src/**/*.ts"], rules: { "orb/no-resolution-cast": "error" } },
    {
      files: ["packages/{server,inference,workbench}/src/**/*.ts"],
      ignores: ["packages/inference/src/roles/sole-item.ts"],
      rules: { "orb/sole-item-read": "error" },
    },
    // A capability row names a closed set of model ids only through its vendor's typed model table.
    { files: ["packages/inference/src/capability/sources/{curated,measured}/*.ts"], rules: { "orb/closed-model-ids": "error" } },
    // A model fact enters a row file through a table field or a row's match, never a branch on the model's id.
    { files: ["packages/inference/src/capability/sources/{curated,measured}/*.ts"], rules: { "orb/model-id-branch": "error" } },
    // No exempt file: a room token minted or cast anywhere would vouch for a gate or a claim in every verb (D166).
    { files: ["packages/*/src/**/*.{ts,tsx}"], rules: { "orb/room-token-mint": "error" } },
    { files: ["packages/server/src/**/*.{ts,tsx}"], rules: { "orb/viewer-visibility-parameter-checked": "error" } },
    // Tooling and scripts parse subprocess reports, browser protocol payloads and CI API bodies: each states its mode too.
    {
      files: ["packages/*/src/**/*.{ts,tsx}", "tooling/src/**/*.{ts,tsx}", "scripts/**/*.{ts,tsx}"],
      rules: { "orb/wire-object-declares-mode": "error" },
    },
    { files: ["packages/client/src/**/*.{ts,tsx}"], rules: { "orb/trpc-error-code-via-helper": "error" } },
    { files: CLIENT_JSX_SOURCE, rules: { "orb/no-raw-intrinsic-paint": "error" } },
    { files: CLIENT_JSX_SOURCE, rules: { "orb/text-voice-only": "error" } },
    // Tooling is outside: its CLI flags share the `--appearance-` prefix (`--appearance-preset`). The owner-CSS rename
    // table is outside too: its rows name channels the manifest retired, so an owner theme written against them still loads.
    {
      files: ["packages/client/src/**/*.{ts,tsx}", "packages/ui/src/**/*.{ts,tsx}", "tests/client/**/*.{ts,tsx}", "tests/ui/**/*.{ts,tsx}"],
      ignores: homes("packages/client/src/owner-css/renames.ts"),
      rules: { "orb/appearance-name-in-manifest": "error" },
    },
    {
      files: ["packages/client/src/**/*.{ts,tsx}", "packages/ui/src/**/*.{ts,tsx}", "tests/support/**/*.{ts,tsx}", "tests/**/*.ct.tsx"],
      rules: { "orb/custom-property-declared": "error" },
    },
    {
      files: CLIENT_JSX_SOURCE,
      rules: { "orb/feature-classname-layout-only": "error", "orb/no-built-class-string": "error" },
    },
    // A class run a shared @orb/ui lib constant owns is written as that constant (tooling/src/eslint/class-clusters.ts).
    { files: REACT_SOURCE, rules: { "orb/no-hand-spelled-cluster": "error" } },
    {
      files: ["packages/client/src/**/*.{ts,tsx}"],
      ignores: homes("packages/client/src/state/entity-draft-store-implementation.ts", "packages/client/src/state/persisted-store-implementation.ts"),
      rules: { "orb/no-raw-zustand-persist": "error" },
    },
    { files: ["packages/client/src/state/durable-local.ts"], rules: { "orb/no-raw-zustand-persist-registry": "error" } },
    {
      files: AUTHORED_SRC,
      ignores: homes("packages/client/src/forms/editor/contexts.ts", "packages/client/src/forms/editor/use-app-form.ts"),
      rules: { "orb/no-direct-useform": "error" },
    },
    {
      files: ["packages/server/src/**/*.{ts,tsx}"],
      ignores: homes(
        "packages/server/src/entry/compose/automation-watcher.ts",
        "packages/server/src/entry/compose/turn-ends.ts",
        "packages/server/src/transport/trpc/index.ts",
      ),
      rules: { "orb/firehose-import-allowlist": "error" },
    },
    {
      files: ["packages/server/src/transport/**/*.{ts,tsx}"],
      ignores: homes("packages/server/src/transport/trpc/bus-channel.ts"),
      rules: { "orb/bus-channel-primitive": "error" },
    },
    {
      files: ["packages/client/src/**/*.{ts,tsx}", "packages/ui/src/**/*.{ts,tsx}"],
      // Polarity is light-dark()'s job, not a named condition (client-architecture-lockdown.md §4.6), so the
      // colour-scheme read keeps its own query.
      ignores: homes("packages/ui/src/lib/use-prefers-light-color-scheme.ts"),
      rules: { "orb/no-raw-matchmedia": "error" },
    },
    { files: ["packages/client/src/features/**/*.{ts,tsx}"], rules: { "orb/fetch-fn-in-features": "error" } },
    {
      files: ["packages/client/src/**/*.{ts,tsx}"],
      rules: {
        "orb/windowed-infinite-query": "error",
        "orb/no-mutating-register-api": "error",
        "orb/registry-context-via-mint": "error",
        "orb/no-fake-disabled-id": "error",
      },
    },
    { files: ["packages/client/src/**/*.{ts,tsx}"], ignores: RAW_STORAGE_HOMES, rules: { "orb/persistence-boundary": "error" } },
    {
      files: ["packages/client/src/**/*.{ts,tsx}"],
      ignores: ["packages/client/src/data/**"],
      rules: { "orb/client-cache-surgery-only-in-data": "error" },
    },
    {
      files: ["packages/client/src/**/*.{ts,tsx}"],
      ignores: homes("packages/client/src/data/invalidation.ts"),
      rules: { "orb/no-inline-invalidate-outside-seam": "error" },
    },
    {
      files: ["packages/client/src/**/*.{ts,tsx}"],
      ignores: homes("packages/client/src/data/create-entity-mutation.ts"),
      rules: { "orb/mutation-only-in-factory": "error" },
    },
    {
      files: ["packages/client/src/**/*.{ts,tsx}"],
      ignores: ["packages/client/src/features/*/lib/**"],
      rules: { "orb/modal-definition-home": "error", "orb/config-group-definition-home": "error" },
    },
    { files: ["packages/client/src/**/*.{ts,tsx}"], rules: { "orb/modal-definition-literal": "error" } },
    {
      files: ["packages/client/src/features/**/*.{ts,tsx}"],
      // The shell tier owns the layout and appearance root effects (ui-architecture-state-and-stack.md §5.1).
      ignores: ["packages/client/src/features/app-shell/**"],
      rules: { "orb/no-effect-on-shared-selection": "error" },
    },
    {
      files: ["packages/client/src/features/**/*.{ts,tsx}", "packages/client/src/components/**/*.{ts,tsx}"],
      // The composites themselves: each types the way out a raw dialog could lose.
      ignores: homes(
        "packages/client/src/components/commit-row.tsx",
        "packages/client/src/components/content-dialog.tsx",
        "packages/client/src/components/form-dialog.tsx",
      ),
      rules: { "orb/dialog-via-composite": "error" },
    },
    {
      files: ["packages/client/src/features/**/*.{ts,tsx}", "packages/client/src/components/**/*.{ts,tsx}"],
      rules: { "orb/dialog-failure-via-owner": "error" },
    },
    {
      files: ["packages/client/src/features/**/*.{ts,tsx}", "packages/client/src/components/**/*.{ts,tsx}"],
      // The composite that wraps the drawer primitive.
      ignores: homes("packages/client/src/components/sheet-dialog.tsx"),
      rules: { "orb/sheet-via-composite": "error" },
    },
    { files: ["packages/client/src/**/*.{ts,tsx}"], rules: { "orb/no-query-state-ladder": "error" } },
    {
      files: ["packages/client/src/**/*.{ts,tsx}"],
      // The forced first-run ask, ruled by D330.
      ignores: homes("packages/client/src/features/persona/anchors/first-run-persona-dialog.tsx"),
      rules: { "orb/required-dialog-home": "error" },
    },
    { files: ["packages/client/src/features/**/*.{ts,tsx}"], rules: { "orb/page-template-shapes": "error" } },
    {
      files: ["packages/client/src/features/**/surfaces/**/*.tsx"],
      // The room lays its transcript and composer track itself, pending the track decision in docs/work/3610-decide-whether-the-chat-composer-shares-the-transcript.md.
      ignores: homes("packages/client/src/features/chat/surfaces/chat-room-surface.tsx"),
      rules: { "orb/content-pane-scroller": "error" },
    },
    { files: CLIENT_JSX_SOURCE, rules: { "orb/no-single-row-textarea": "error", "orb/copy-ellipsis": "error" } },
    // The surfaces a section mounts in its `list` slot: the same set the composition census reads.
    { files: [...listSlotSurfacePaths(ROOT)], rules: { "orb/library-surface-row": "error" } },
    {
      files: ["packages/client/src/**/*.tsx"],
      // Each exempt file names its reason in DESTRUCTIVE_EXEMPT (docs/law/client-architecture-state-and-gates.md §14).
      ignores: Object.keys(DESTRUCTIVE_EXEMPT),
      rules: { "orb/destructive-needs-confirm": "error" },
    },
    // No exempt file: a ConfirmedAction minted or cast anywhere would vouch for a confirm in every file.
    { files: ["packages/client/src/**/*.{ts,tsx}"], rules: { "orb/confirmed-action-mint": "error" } },
    {
      files: ["packages/client/src/**/*.{ts,tsx}"],
      ignores: ["packages/client/src/**/hooks/**", "packages/client/src/**/*-mutations.ts", "packages/client/src/data/**"],
      rules: { "orb/mutation-factory-in-hooks-file": "error" },
    },
    {
      files: ["packages/client/src/features/**/*.tsx"],
      ignores: homes("packages/client/src/features/app-shell/surfaces/app-shell.tsx"),
      rules: { "orb/no-raw-interactive-intrinsics": "error" },
    },
    {
      files: AUTHORED_SRC,
      ignores: ["**/*.test.{ts,tsx}"],
      rules: { "orb/no-static-staletime": "error" },
    },
    {
      files: AUTHORED_SRC,
      ignores: homes("packages/ui/src/markdown/dialogue-paragraph.tsx"),
      rules: { "orb/no-legacy-react-api": "error" },
    },
    { files: ["packages/server/src/infra/auth/**/*.{ts,tsx}"], rules: { "orb/infra-auth-no-userid": "error", "orb/infra-auth-pre-row-imports": "error" } },
    { files: ["packages/server/src/domain/discovery/**/*.{ts,tsx}"], rules: { "orb/discovery-no-stats-rollups": "error" } },
    // DEBUG_DB_PROBES holds a read role in the users, inbox and vector rows; the rest of `debug/` holds none.
    {
      files: ["packages/server/src/domain/**/*.{ts,tsx}", "packages/server/src/entry/**/*.{ts,tsx}", "packages/server/src/foundation/**/*.{ts,tsx}"],
      ignores: ["packages/server/src/domain/sessions/**", "packages/server/src/domain/admin/**", DEBUG_DB_PROBES],
      rules: { "orb/no-direct-users-read": "error" },
    },
    {
      files: ["packages/server/src/**/*.{ts,tsx}"],
      ignores: ["packages/server/src/domain/notifications/persistence/**", DEBUG_DB_PROBES],
      rules: { "orb/notifications-inbox-owner": "error" },
    },
    {
      files: ["packages/server/src/**/*.{ts,tsx}"],
      ignores: ["packages/server/src/domain/settings/persistence/**"],
      rules: { "orb/settings-kv-owner": "error" },
    },
    {
      files: ["packages/server/src/**/*.{ts,tsx}"],
      rules: {
        "orb/no-direct-users-read-reexport": "error",
        "orb/notifications-inbox-owner-reexport": "error",
        "orb/settings-kv-owner-reexport": "error",
        "orb/vector-scope-derived-reexport": "error",
        "orb/users-write-plain-spelling": "error",
        "orb/handle-key-writer": "error",
        "orb/member-card-clamped-verb": "error",
      },
    },
    {
      files: ["packages/server/src/**/*.{ts,tsx}"],
      ignores: [
        "packages/server/src/domain/embeddings/**",
        "packages/server/src/domain/search/persistence/**",
        "packages/server/src/domain/chat/memory/persistence/**",
        "packages/server/src/domain/discovery/persistence/**",
        DEBUG_DB_PROBES,
      ],
      rules: { "orb/vector-scope-derived": "error" },
    },
    {
      files: ["packages/server/src/**/*.{ts,tsx}"],
      ignores: ["packages/server/src/domain/embeddings/persistence/**"],
      rules: { "orb/vector-scope-derived-write": "error" },
    },
    {
      files: ["packages/server/src/**/*.{ts,tsx}"],
      ignores: ["packages/server/src/domain/search/persistence/**"],
      rules: { "orb/vector-scope-derived-cosine": "error" },
    },
    {
      files: ["packages/server/src/**/*.{ts,tsx}"],
      // The debug DB probes hold only ReadOnlyDb, so a write from them fails the typecheck
      // (`tests/server/foundation/observability/debug/inspect/read-only-probes.test-d.ts`).
      ignores: [
        ...homes(
          "packages/server/src/domain/chat/persistence/canon-write.ts",
          "packages/server/src/domain/chat/persistence/import-write.ts",
          "packages/server/src/domain/chat/verbs/fork.ts",
        ),
        DEBUG_DB_PROBES,
      ],
      rules: { "orb/canon-text-write": "error" },
    },
    {
      files: ["packages/server/src/**/*.{ts,tsx}"],
      ignores: homes(
        "packages/server/src/domain/sessions/persistence/users.ts",
        "packages/server/src/domain/sessions/verbs/link-external-id.ts",
        "packages/server/src/domain/sessions/verbs/provision-identity.ts",
      ),
      rules: { "orb/external-id-claim-writer-callers": "error" },
    },
    {
      files: ["packages/server/src/**/*.{ts,tsx}"],
      ignores: homes("packages/server/src/domain/sessions/persistence/users.ts", "packages/server/src/domain/sessions/verbs/pending-signup.ts"),
      rules: { "orb/external-id-pending-join-writer-callers": "error" },
    },
    { files: ["packages/server/src/domain/sessions/persistence/users.ts"], rules: { "orb/external-id-writer-home": "error" } },
    {
      files: ["packages/server/src/**/*.{ts,tsx}"],
      ignores: homes("packages/server/src/domain/sessions/persistence/users.ts", "packages/server/src/domain/sessions/verbs/provision-identity.ts"),
      rules: { "orb/external-id-subject-binds": "error", "orb/external-id-opaque-users-writes": "error" },
    },
    {
      files: ["packages/server/src/**/*.{ts,tsx}"],
      ignores: homes("packages/server/src/domain/sessions/persistence/users.ts"),
      rules: { "orb/external-id-raw-users-writes": "error" },
    },
    { files: ["packages/ui/src/**/*.{ts,tsx}"], ignores: ["packages/ui/src/lib/**"], rules: { "orb/ui-skin-fragment-purity": "error" } },
    {
      files: ["packages/client/src/features/**/*.{ts,tsx}"],
      ignores: ["packages/client/src/features/app-shell/**"],
      rules: { "orb/context-shell-chrome": "error" },
    },
    {
      files: ["packages/client/src/**/*.tsx", "packages/ui/src/**/*.tsx"],
      rules: { "orb/no-layout-context-props": "error" },
    },
    { files: ["packages/client/src/features/**/*.{ts,tsx}"], rules: { "orb/no-raw-container-in-features": "error" } },
    { files: ["packages/client/src/features/*/surfaces/**/*.tsx"], rules: { "orb/surface-consumes-container": "error" } },
    { files: ["packages/client/src/features/*/anchors/**/*.tsx"], rules: { "orb/anchor-provides-container": "error" } },
    ...ROLE_DATA_RESTRICTIONS.map(({ id, path }): FlatConfig.Config => ({ files: [`packages/server/src/${path}`], rules: { [`orb/${id}`]: "error" } })),
    { files: ["packages/server/src/domain/chat/engine/**/*.{ts,tsx}"], rules: { "orb/turn-identity-name": "error", "orb/turn-identity-principal": "error" } },
    {
      files: AUTHORED_SRC,
      ignores: ["packages/contracts/**"],
      rules: { "orb/member-card-clamped": "error" },
    },
    {
      files: ["packages/server/src/**/*.{ts,tsx}"],
      ignores: ["packages/server/src/domain/chat/substrate/auth/**"],
      rules: { "orb/member-card-clamped-clamp": "error" },
    },
    { files: ["packages/server/src/domain/chat/**/*.{ts,tsx}"], rules: { "orb/membership-fan-guard": "error" } },
    {
      files: ["packages/server/src/**/*.{ts,tsx}", "packages/inference/src/**/*.{ts,tsx}", "packages/workbench/src/**/*.{ts,tsx}"],
      ignores: homes("packages/server/src/infra/network/egress.ts"),
      rules: { "orb/no-raw-egress": "error" },
    },
    { files: ["packages/**/*.{ts,tsx}"], rules: { "orb/unbracketed-host-judgement": "error" } },
    {
      files: ["packages/server/src/**/*.{ts,tsx}", "packages/inference/src/**/*.{ts,tsx}", "packages/workbench/src/**/*.{ts,tsx}"],
      ignores: homes("packages/server/src/infra/network/tls-terminator.ts"),
      rules: { "orb/no-raw-http-client": "error" },
    },
    {
      files: ["packages/server/src/**/*.{ts,tsx}", "packages/inference/src/**/*.{ts,tsx}", "packages/workbench/src/**/*.{ts,tsx}"],
      ignores: homes("packages/server/src/foundation/env/index.ts", "packages/server/src/foundation/env/launch/index.ts"),
      rules: { "orb/sole-env-reader": "error" },
    },
    {
      // Law 1: a cast in the inference package is a boundary, disabled inline with its reason and listed in UNSAFE_CAST_HOMES.
      files: ["packages/inference/src/**/*.{ts,tsx}"],
      rules: {
        "@typescript-eslint/consistent-type-assertions": [
          "error",
          { assertionStyle: "as", objectLiteralTypeAssertions: "never", arrayLiteralTypeAssertions: "never" },
        ],
        "@typescript-eslint/no-unsafe-type-assertion": "error",
      },
    },
    {
      files: [
        "packages/client/src/**/*.{ts,tsx}",
        "packages/ui/src/**/*.{ts,tsx}",
        "packages/server/src/**/*.{ts,tsx}",
        "packages/db/src/**/*.{ts,tsx}",
        "packages/contracts/src/**/*.{ts,tsx}",
        "packages/kit/src/**/*.{ts,tsx}",
        "packages/showcase-plugins/src/**/*.{ts,tsx}",
        "packages/default-content/src/**/*.{ts,tsx}",
        "packages/inference/src/**/*.{ts,tsx}",
        "packages/workbench/src/**/*.{ts,tsx}",
        "packages/plugin-toolchain/src/**/*.{ts,tsx}",
      ],
      ignores: homes("packages/server/src/domain/chat/substrate/member-visibility.ts"),
      rules: { "orb/scrubber-home": "error" },
    },
    { files: ["packages/client/src/features/config/surfaces/config-content-surface.tsx"], rules: { "orb/config-host-no-feature-import": "error" } },
    {
      files: ["packages/client/src/forms/editor/bound-fields/**/*.{ts,tsx}"],
      ignores: homes("packages/client/src/forms/editor/bound-fields/use-bound-field.ts"),
      rules: { "orb/bound-field-via-hook": "error" },
    },
    {
      files: AUTHORED_SRC,
      ignores: ["**/*.test.{ts,tsx}", "**/*.spec.{ts,tsx}", ...homes("packages/client/src/data/bus/chat-bus-writes.ts")],
      rules: { "orb/chat-stream-writes-in-bus-only": "error" },
    },
    { files: ["packages/client/src/data/bus/**/*.{ts,tsx}"], rules: { "orb/bus-on-data-no-store-write": "error" } },
    {
      files: ["packages/client/src/state/*-selection-store.ts"],
      ignores: homes(
        "packages/client/src/state/create-drill-selection-store.ts",
        "packages/client/src/state/create-kinded-selection-store.ts",
        "packages/client/src/state/message-selection-store.ts",
      ),
      rules: { "orb/selection-store-via-factory": "error" },
    },
    {
      files: ["packages/client/src/**/*.{ts,tsx}"],
      ignores: ["packages/client/src/compose/**"],
      rules: { "orb/registry-assembly-at-door-only": "error" },
    },
    { files: ["packages/client/src/state/*.{ts,tsx}"], ignores: homes("packages/client/src/state/index.ts"), rules: { "orb/state-files": "error" } },
    { files: ["tests/**/_*stories.tsx", "tests/**/*.stories.tsx"], rules: { "orb/testid-typed-only-stories": "error" } },
    { files: ["tests/**/*.ct.tsx"], rules: { "orb/route-trpc-lifo-order": "error" } },
    { files: ["packages/server/src/domain/*/contract/service.ts"], rules: { "orb/types-in-contract": "error" } },
    {
      files: ["packages/server/src/**/*.{ts,tsx}"],
      ignores: homes("packages/server/src/domain/character/codec/index.ts"),
      rules: { "orb/serde-core-definition-uniqueness": "error" },
    },
    { files: DB_SCHEMA_SOURCES, rules: { "orb/db-enum-from-tuple": "error" } },
    { files: ["packages/ui/src/**/index.ts"], rules: { "orb/ui-variants-barrel-private": "error" } },
    { files: ["packages/ui/src/**/*.tsx"], ignores: ["packages/ui/src/**/charts/**", "packages/ui/src/art/**"], rules: { "orb/ui-no-inline-svg": "error" } },
    { files: ["tests/ui/**/*.ct.tsx", "tests/ui/**/*.fixtures.tsx"], rules: { "orb/ui-ct-no-inline-provider": "error" } },
    {
      files: [
        "packages/ui/src/primitives/popover/popover.tsx",
        "packages/ui/src/primitives/menu/menu.tsx",
        "packages/ui/src/primitives/select/select.tsx",
        "packages/ui/src/primitives/autocomplete/autocomplete.tsx",
        "packages/ui/src/primitives/tooltip/tooltip.tsx",
      ],
      rules: { "orb/ui-overlay-anchored-anatomy": "error" },
    },
    {
      files: [
        "packages/ui/src/primitives/dialog/dialog.tsx",
        "packages/ui/src/primitives/alert-dialog/alert-dialog.tsx",
        "packages/ui/src/primitives/drawer/drawer.tsx",
      ],
      rules: { "orb/ui-overlay-modal-anatomy": "error" },
    },
    {
      files: ["packages/*/src/**/*.{ts,tsx}", SHOWCASE_AUTHOR_SOURCES],
      rules: { "orb/closed-vocabulary": "error" },
    },
    {
      files: ["packages/*/src/**/*.{ts,tsx}"],
      ignores: [...ROLE_MEANING_HOME, ...ROLE_DISPLAY_HOME],
      rules: { "orb/no-role-comparison": "error" },
    },
    // An error is matched by its class, never by its `name` string (tooling/src/eslint/error-name.ts).
    {
      files: ["packages/*/src/**/*.{ts,tsx}"],
      rules: { "orb/no-error-name-comparison": "error" },
    },
    // Inference reads a route's facts and never branches on who the route is (.claude/rules/inference.md). A planner
    // also reads the folded features alone, and a backend keys no read by dialect (docs/law/inference-model-facts-detail.md, standard 2 and "Decisions").
    {
      files: ["packages/inference/src/**/*.ts"],
      ignores: ["packages/inference/src/plan/**", "packages/inference/src/backends/**"],
      rules: { "orb/no-route-identity-branch": ["error", { scope: "inference" }] },
    },
    {
      files: ["packages/inference/src/plan/**/*.ts"],
      rules: { "orb/no-route-identity-branch": ["error", { scope: "planner" }] },
    },
    {
      files: ["packages/inference/src/backends/**/*.ts"],
      rules: { "orb/no-route-identity-branch": ["error", { scope: "backend" }] },
    },
    // The inference HTTP door (tooling/src/eslint/inference-http.ts): a reply body is read capped, a backend sends through
    // the door, and provider error text and causes are scrubbed through the shared helpers. Each home is the one file or
    // folder that owns the pattern.
    // The one bounded drain is kit's (packages/kit/src/stream-read/index.ts), outside this scope, so no inference file
    // drains a reply body itself. A raw stream reader lives only in its homes (STREAM_READER_HOMES), in every package.
    {
      files: ["packages/*/src/**/*.{ts,tsx}"],
      rules: { "orb/no-unbounded-reply-read": ["error", { replyBodies: false, readerHomes: STREAM_READER_HOMES }] },
    },
    {
      files: ["packages/kit/src/**/*.{ts,tsx}", "packages/contracts/src/**/*.{ts,tsx}"],
      rules: { "orb/no-unbounded-reply-read": ["error", { replyBodies: false, readerShapes: KIT_STREAM_SHAPES, readerHomes: STREAM_READER_HOMES }] },
    },
    {
      files: ["packages/inference/src/**/*.{ts,tsx}"],
      rules: { "orb/no-unbounded-reply-read": ["error", { readerHomes: STREAM_READER_HOMES }] },
    },
    {
      files: ["packages/inference/src/**/*.{ts,tsx}"],
      ignores: ["packages/inference/src/backends/http/**"],
      rules: { "orb/no-raw-injected-fetch": "error" },
    },
    {
      files: ["packages/inference/src/**/*.{ts,tsx}"],
      ignores: homes("packages/inference/src/contract/sanitize.ts"),
      rules: { "orb/no-hand-built-scrub": "error" },
    },
    // The inference contracts own the protocol tables, so they read tables and total switches freely (the `inference`
    // scope) and never compare a wire, api, dialect or catalog reader with a name.
    {
      files: ["packages/contracts/src/inference/**/*.ts"],
      rules: { "orb/no-route-identity-branch": ["error", { scope: "inference" }] },
    },
    // A closed inference vocabulary's member is spelled once, at its home; every other site imports it (Spine-TypeScript-and-Patterns §3).
    // The rule's own suite feeds its fixtures to a Linter as text, so it holds the spellings it probes.
    {
      files: [PACKAGE_SOURCE, ...TEST_TYPED_SOURCE],
      ignores: ["tests/tooling/eslint-vocabulary-literal.test.ts", "playwright/**/*.d.{ts,mts,cts}"],
      rules: { "orb/vocabulary-literal": "error" },
    },
    // A chain that dispatches on a closed inference union ends in a never sink, so a new member fails `tsc` there
    // (tooling/src/eslint/closed-union-dispatch.ts).
    {
      files: ["packages/inference/src/**/*.{ts,tsx}", "packages/contracts/src/inference/**/*.{ts,tsx}"],
      rules: { "orb/closed-union-dispatch": "error" },
    },
    // A server domain asks `@orb/inference` for a route fact and never re-decides one from who the route is.
    {
      files: ["packages/server/src/**/*.ts"],
      rules: { "orb/no-route-identity-branch": ["error", { scope: "server" }] },
    },
    {
      files: AUTHORED_SRC,
      rules: { "orb/no-raw-id": "error", "orb/no-inline-union-alias": "error" },
    },
    {
      files: [...AUTHORED_SRC, SHOWCASE_AUTHOR_SOURCES],
      rules: { "orb/no-optional-alternatives": "error" },
    },
    {
      files: [
        "packages/client/src/**/*.{ts,tsx}",
        "packages/server/src/**/*.{ts,tsx}",
        "packages/inference/src/**/*.{ts,tsx}",
        "packages/workbench/src/**/*.{ts,tsx}",
      ],
      rules: { "orb/wire-json-parsed-at-consumer": "error" },
    },
  ] satisfies FlatConfig.Config[]
).map((block): FlatConfig.Config => ({ ...block, plugins: { orb: localPlugin } }));

// Client and @orb/ui law that was review-only: manual memo, `use()` on a promise, and `useInfiniteQuery` outside its factory.
const INFINITE_QUERY_HOME = "packages/client/src/data/create-collection-surface.ts";
const SUSPENSE_READS_HOME = "packages/client/src/data/suspense-reads.ts";
const INFINITE_QUERY_IMPORT = {
  name: "@tanstack/react-query",
  importNames: ["useInfiniteQuery"],
  message: "Paginated browse is createCollectionSurface; useInfiniteQuery appears only inside that factory (client-architecture-state-and-gates.md §14).",
};
const SUSPENSE_READ_IMPORT = {
  name: "@tanstack/react-query",
  importNames: ["useSuspenseQuery", "useSuspenseQueries", "useSuspenseInfiniteQuery"],
  message: "Import the suspending reads from #data: they check that a QueryBoundary sits above the read (client-architecture-state-and-gates.md §11).",
};
// The only client files that page a suspending read; each says why the collection factory cannot carry it.
const SUSPENSE_INFINITE_HOMES = homeReasons({
  "packages/client/src/components/character-picker.tsx":
    "a cmdk Command body whose search suspends behind a deferred value and whose tail-fetch error shows beside the retained rows; the factory is a virtual-list machine that neither suspends nor exposes the tail error",
  "packages/client/src/features/chat/components/transcript-window.tsx":
    "a bidirectional message window with before and after cursors; the factory pages one direction",
});
const SUSPENSE_INFINITE_IMPORT = {
  name: "#data",
  importNames: ["useSuspenseInfiniteQuery"],
  message: "A paged suspending read belongs to createCollectionSurface; the files in SUSPENSE_INFINITE_HOMES (eslint.config.ts) name why they cannot use it.",
};
// The kit executor runs a regex script on the calling thread, and a find pattern can backtrack for minutes. The client
// runs it only in the display-pass Worker's two engine modules; kit regex is one module that also carries the gate
// and the labels features read, so the refusal is by name (depcruise `display-scripts-off-main-thread` holds the modules).
const REGEX_EXECUTOR_HOMES = homes("packages/client/src/lib/display-styled.ts", "packages/client/src/lib/regex-instrumented.ts");
const REGEX_EXECUTOR_IMPORT = {
  name: "@orb/kit/regex",
  importNames: ["executeRegexScripts"],
  message: "Run a regex script in the display-pass Worker: useDisplayText for a row, runRegexPreview for the editor's preview.",
};
const refuseImports = (...paths: readonly object[]): Linter.RulesRecord => ({ "no-restricted-imports": ["error", { paths }] });

const VITEST_TEST_IMPORT = { name: "vitest", importNames: ["test", "it"], message: "Import test from @orb/testkit/node, the shared test entry." };
const TEST_SERVICE_ASSEMBLY_PATTERN = {
  regex: "^(@orb/server(?:/|$)|#server/|.*packages/server/)",
  importNamePattern: "^create(?:Services|.*(?:Service|Context))$",
  allowTypeImports: true,
  message: "Use the production graph from testkit; application tests must not assemble replacement services or contexts.",
};
// The auto fixtures live on the shared bases, so a spec that takes test from Playwright runs without them.
const PLAYWRIGHT_TEST_IMPORT = {
  name: "@playwright/test",
  importNames: ["test"],
  message: "Import test from @orb/testkit/ct-corpus in a CT spec, or from the e2e corpus-test or surface-test base in an e2e spec.",
};
const BROWSER_SPEC_FILES = ["tests/**/*.ct.tsx", "tests/e2e/**/*.spec.ts"];
const UI_LAW_BLOCKS: FlatConfig.Config[] = [
  { files: REACT_SOURCE, plugins: { orb: localPlugin }, rules: { "orb/no-manual-memo": "error", "orb/no-use-promise": "error" } },
  // Flat config replaces a rule's options per block, so each file gets the one block naming every path it must refuse.
  {
    files: [CLIENT_SRC],
    ignores: [...homes(INFINITE_QUERY_HOME, SUSPENSE_READS_HOME), ...Object.keys(SUSPENSE_INFINITE_HOMES), ...REGEX_EXECUTOR_HOMES],
    rules: refuseImports(INFINITE_QUERY_IMPORT, SUSPENSE_READ_IMPORT, SUSPENSE_INFINITE_IMPORT, REGEX_EXECUTOR_IMPORT),
  },
  { files: Object.keys(SUSPENSE_INFINITE_HOMES), rules: refuseImports(INFINITE_QUERY_IMPORT, SUSPENSE_READ_IMPORT, REGEX_EXECUTOR_IMPORT) },
  { files: [INFINITE_QUERY_HOME], rules: refuseImports(SUSPENSE_READ_IMPORT, SUSPENSE_INFINITE_IMPORT, REGEX_EXECUTOR_IMPORT) },
  { files: [SUSPENSE_READS_HOME], rules: refuseImports(INFINITE_QUERY_IMPORT, REGEX_EXECUTOR_IMPORT) },
  { files: REGEX_EXECUTOR_HOMES, rules: refuseImports(INFINITE_QUERY_IMPORT, SUSPENSE_READ_IMPORT, SUSPENSE_INFINITE_IMPORT) },
];

// Files whose module state is one process's by construction: each is its own process root or a documented
// per-process latch, so `orb/no-module-state` does not apply. Each entry names its reason.
const MODULE_STATE_OWN_PROCESS = homes(
  // The one process.env reader: the .env file's provenance is written once, at load, from this process's file.
  "packages/server/src/foundation/env/index.ts",
  // The process's build identity, read once and frozen so every surface reports the same string.
  "packages/server/src/foundation/version/index.ts",
  // The OTel provider and context manager are process-global by design; the boot latch guards their one install.
  "packages/server/src/foundation/observability/tracing.ts",
  // The plugin broker, its watchdog and its guest Worker are each their own process root.
  "packages/server/src/infra/plugin-host/broker-entry.ts",
  "packages/server/src/infra/plugin-host/broker-watchdog.ts",
  "packages/server/src/infra/plugin-host/worker-runtime.ts",
  // The compiled QuickJS WASM module the guest runtime shares, compiled once per process.
  "packages/server/src/infra/plugin-host/module.ts",
  // The preload the broker and each guest Worker run before their entry, which removes process-wide calls.
  "packages/server/src/infra/plugin-host/broker-preload.ts",
  // A workbench bash child is its own process root, one per run.
  "packages/workbench/src/bash-child.ts",
  // The preload each workbench child runs in its own process before its entry, which removes process-wide calls.
  "packages/workbench/src/sandbox-preload.ts",
  // The read grants and flags each workbench child kind starts with, built from the install layout once per process.
  "packages/workbench/src/sandbox.ts",
);
const PRINCIPAL_SCOPE = rootSources("@server", "@inference", "@workbench");

// Hand-rolled DOM and style work in the client (docs/law/client-architecture-lockdown.md §0 and §4, motion-and-animation-guide.md §5.3).
const CLIENT_DOM_LOCK_BLOCKS: FlatConfig.Config[] = [
  { files: [CLIENT_SRC], rules: { "orb/no-static-style-prop": "error", "orb/no-sealed-library-internals": "error" } },
  {
    files: [CLIENT_SRC],
    rules: { "orb/no-dom-lookup-in-features": "error" },
  },
  { files: REACT_SOURCE, rules: { "orb/no-class-list-write": "error" } },
  { files: REACT_SOURCE, rules: { "orb/no-render-layout-read": "error" } },
];

export default [
  ...NATIVE_CONFIG.map((block) =>
    block.files === undefined || block.rules === undefined ? block : { ...block, ignores: [...(block.ignores ?? []), "**/*.gen.{ts,tsx}"] },
  ),
  ...LOCAL_RULE_BLOCKS,
  ...CLIENT_DOM_LOCK_BLOCKS,
  ...UI_LAW_BLOCKS,
  ...SERVER_IMPORT_BLOCKS,
  {
    files: rootSources("@inference", "@workbench"),
    rules: { "no-restricted-syntax": restrictedSyntax(...SERVER_SYNTAX, CLOCK_SYNTAX) },
  },
  {
    files: rootSources("@server"),
    ignores: [
      ...SERVER_CLOCK_HOME,
      ...STREAM_ROUTER_HOME,
      ...IMPERSONATE_STREAM_HOME,
      ...DOMAIN_CONTRACT_SOURCES,
      ...OWN_POLICY_HEADER_HOME,
      ...CHILD_ENV_EXEMPT_HOME,
    ],
    rules: { "no-restricted-syntax": restrictedSyntax(...SERVER_SOURCE_SYNTAX, CLOCK_SYNTAX, SERVER_STREAM_SYNTAX) },
  },
  {
    files: CHILD_ENV_EXEMPT_HOME,
    rules: { "no-restricted-syntax": restrictedSyntax(...SERVER_BASE_SYNTAX, OWN_POLICY_HEADER_SYNTAX, CLOCK_SYNTAX, SERVER_STREAM_SYNTAX) },
  },
  { files: OWN_POLICY_HEADER_HOME, rules: { "no-restricted-syntax": restrictedSyntax(...SERVER_SYNTAX, CLOCK_SYNTAX, SERVER_STREAM_SYNTAX) } },
  {
    files: DOMAIN_CONTRACT_SOURCES,
    rules: { "no-restricted-syntax": restrictedSyntax(...SERVER_SOURCE_SYNTAX, CLOCK_SYNTAX, SERVER_STREAM_SYNTAX, DOMAIN_CONTRACT_ERROR_SYNTAX) },
  },
  { files: IMPERSONATE_STREAM_HOME, rules: { "no-restricted-syntax": restrictedSyntax(...SERVER_SOURCE_SYNTAX, CLOCK_SYNTAX, IMPERSONATE_STREAM_SYNTAX) } },
  { files: SERVER_CLOCK_HOME, rules: { "no-restricted-syntax": restrictedSyntax(...SERVER_SOURCE_SYNTAX, SERVER_STREAM_SYNTAX) } },
  { files: STREAM_ROUTER_HOME, rules: { "no-restricted-syntax": restrictedSyntax(...SERVER_SOURCE_SYNTAX, CLOCK_SYNTAX) } },
  { files: rootSources("@db"), rules: { "no-restricted-syntax": restrictedSyntax(...MODULE_LOADER_SYNTAX, CLOCK_SYNTAX) } },
  {
    files: DB_SCHEMA_SOURCES,
    rules: {
      "no-restricted-syntax": restrictedSyntax(...MODULE_LOADER_SYNTAX, CLOCK_SYNTAX, ...PLAIN_TEXT_COLUMN_SYNTAX, ...STAMP_DEFAULT_SYNTAX),
    },
  },
  {
    files: rootSources("@kit", "@default-content", "@showcase", "@plugin-toolchain"),
    ignores: KIT_CLOCK_HOME,
    rules: { "no-restricted-syntax": restrictedSyntax(CLOCK_SYNTAX, OPTIONAL_SIGNAL_SYNTAX) },
  },
  { files: KIT_CLOCK_HOME, rules: { "no-restricted-syntax": restrictedSyntax(OPTIONAL_SIGNAL_SYNTAX) } },
  {
    files: rootSources("@contracts"),
    rules: {
      "no-restricted-syntax": restrictedSyntax(CLOCK_SYNTAX, OPTIONAL_SIGNAL_SYNTAX, {
        selector:
          "Property:matches([key.name=/^(url|uri|email|baseUrl|sourceUrl|provenanceUrl)$/], [key.value=/^(url|uri|email|baseUrl|sourceUrl|provenanceUrl)$/]) CallExpression[callee.object.name='z'][callee.property.name='string']",
        message: "Use a Zod format for an address. Use its owning text schema for preserved metadata or diagnostic text.",
      }),
    },
  },
  {
    files: [CLIENT_SRC],
    ignores: TRACK_STAMP_HOMES,
    rules: { "no-restricted-syntax": restrictedSyntax(...CLIENT_SYNTAX, TRACK_STAMP_SYNTAX) },
  },
  {
    files: TRACK_STAMP_HOMES,
    rules: { "no-restricted-syntax": restrictedSyntax(...CLIENT_SYNTAX) },
  },
  {
    files: ["packages/ui/src/**/*.{ts,tsx}"],
    rules: { "no-restricted-syntax": restrictedSyntax(EMPTY_ARIA_NAME_SYNTAX, RAW_FONT_SIZE_SYNTAX, CLOCK_SYNTAX) },
  },
  {
    files: ["packages/server/src/domain/settings/seed-themes.ts", "packages/server/src/domain/preset/seed.ts"],
    rules: {
      "no-restricted-syntax": restrictedSyntax(...SERVER_SOURCE_SYNTAX, CLOCK_SYNTAX, SERVER_STREAM_SYNTAX, {
        selector:
          "Program > :matches(ExportAllDeclaration, ExportDefaultDeclaration, ExportNamedDeclaration[exportKind!='type'][declaration.type!='FunctionDeclaration'])",
        message:
          "System seed roots cannot forward exports through specifiers, defaults, stars or non-function value declarations; keep the declared seed functions. Function-return escape is outside this syntax claim (D328).",
      }),
    },
  },
  ...PRINCIPAL_RULES.map(
    ({ id, scope }): FlatConfig.Config => ({
      files: PRINCIPAL_SCOPE,
      ...(scope === "outside-entry" ? { ignores: ["packages/server/src/entry/**"] } : {}),
      plugins: { orb: localPlugin },
      rules: { [`orb/${id}`]: "error" },
    }),
  ),
  {
    files: ["**/*.{ts,tsx}"],
    plugins: { orb: localPlugin },
    rules: { "orb/commented-code": "error" },
  },
  {
    // Every block above that carries type information; the rule asks the checker whether the copied operand is an array.
    files: [
      ...SOURCE,
      ...NODE_TOOL_SOURCE,
      "tests/**/*.{ts,tsx,mts,cts}",
      "scripts/**/*.tsx",
      "playwright/**/*.{ts,tsx}",
      "packages/showcase-plugins/bundles/*/{main,ui,frame}.ts",
    ],
    ignores: ["**/*.d.{ts,mts,cts}"],
    plugins: { orb: localPlugin },
    rules: { "orb/prefer-to-sorted": "error" },
  },
  {
    // Code that runs on Node 26 alone, which carries `Map.prototype.getOrInsert`. The client bundle's packages answer to
    // `orb/browser-support`, whose floor lacks it; the plugin toolchain publishes a Node floor of its own. A root module of a
    // client-bundle package can ship in the bundle (`packages/client/browser-targets.ts` does), so none is mounted.
    files: [
      ...rootSources("@server", "@inference", "@workbench", "@db", "@default-content", "@tooling"),
      ...NODE_TOOL_SOURCE,
      "tests/{server,inference,tooling,workbench,db}/**/*.ts",
    ],
    ignores: ["**/*.d.{ts,mts,cts}", "packages/{client,ui,kit,contracts,plugin-sdk,showcase-plugins}/*.{ts,mts,cts}"],
    plugins: { orb: localPlugin },
    rules: { "orb/prefer-get-or-insert": "error" },
  },
  {
    files: ["packages/**/*.{ts,tsx}", "tooling/**/*.{ts,tsx}", "tests/**/*.{ts,tsx}", "scripts/**/*.{ts,tsx}"],
    plugins: { orb: localPlugin },
    rules: { "orb/enforcement-claim-cites-checker": "error" },
  },
  {
    // Every package's source and the test helpers; a test case may walk a chain by hand to prove it ends.
    files: ["packages/**/*.{ts,tsx}", "tooling/src/**/*.{ts,tsx}", "scripts/**/*.{ts,tsx}", "tests/support/**/*.{ts,tsx}"],
    // A declaration file carries no runtime walk, and the root lint part parses it without a Program.
    ignores: ["**/*.d.{ts,mts,cts}"],
    plugins: { orb: localPlugin },
    rules: { "orb/no-hand-cause-walk": "error" },
  },
  {
    // The unwired scans walk whole programs, whose deepest bodies nest past Node's call stack.
    files: ["tooling/src/unwired/**/*.{ts,tsx}"],
    plugins: { orb: localPlugin },
    rules: { "orb/no-recursive-tree-walk": "error" },
  },
  {
    files: ["packages/**/*.{ts,tsx}", "tooling/**/*.{ts,tsx}", "tests/**/*.{ts,tsx}", "scripts/**/*.{ts,tsx}"],
    plugins: { orb: localPlugin },
    // A blanket or self-naming disable would suppress the rule's report about itself; the processor keeps it.
    processor: `orb/${DIRECTIVE_REASON_PROCESSOR}`,
    rules: { "orb/disable-directive-reason": "error" },
  },
  {
    files: rootSources("@server", "@inference", "@workbench"),
    ignores: ["packages/server/src/**/persistence/**"],
    plugins: { orb: localPlugin },
    rules: { "orb/assumes-single-replica": "error" },
  },
  {
    files: rootSources("@server", "@inference", "@workbench"),
    ignores: MODULE_STATE_OWN_PROCESS,
    plugins: { orb: localPlugin },
    rules: { "orb/no-module-state": "error" },
  },
  {
    files: rootSources("@server", "@inference", "@workbench"),
    plugins: { orb: localPlugin },
    rules: { "orb/detached-work-traced": "error" },
  },
  {
    files: [
      ...rootSources(
        "@server",
        "@inference",
        "@workbench",
        "@db",
        "@client",
        "@kit",
        "@contracts",
        "@ui",
        "@default-content",
        "@showcase",
        "@plugin-toolchain",
      ),
      SHOWCASE_AUTHOR_SOURCES,
    ],
    plugins: { orb: localPlugin },
    rules: { "orb/no-blind-catch": "error" },
  },
  // A cancel a caller can drop never reaches the provider call (tooling/src/eslint/required-signal.ts).
  {
    files: rootSources("@server", "@inference", "@workbench", "@contracts", "@kit", "@default-content", "@showcase", "@plugin-toolchain"),
    plugins: { orb: localPlugin },
    rules: { "orb/required-signal": "error" },
  },
  // A refusal leaves a domain as a coded domain error whose code is imported from its one home
  // (tooling/src/eslint/refusal-code.ts).
  { files: ["packages/server/src/domain/**/*.{ts,tsx}"], plugins: { orb: localPlugin }, rules: { "orb/refusal-code-literal": "error" } },
  {
    files: ["packages/server/src/domain/**/verbs/**/*.{ts,tsx}", "packages/server/src/domain/**/persistence/**/*.{ts,tsx}"],
    plugins: { orb: localPlugin },
    rules: { "orb/no-platform-throw": "error" },
  },
  { files: PACKAGE_SOURCES, ignores: [...MODULE_DOORS, ...PACKAGE_ROOT_DOORS], plugins: { orb: localPlugin }, rules: { "orb/no-type-forward": "error" } },
  { files: FOUNDATION_ENV_POLICY_MODULES, rules: { "orb/no-type-forward": ["error", { contractHome: FOUNDATION_ENV_CONTRACT }] } },
  {
    files: MODULE_DOORS,
    ignores: PACKAGE_ROOT_DOORS,
    plugins: { orb: localPlugin },
    rules: { "orb/no-type-forward": ["error", { workspaceOnly: true }] },
  },
  { files: [...rootSources("@tooling"), ...PLAYWRIGHT_TESTS], plugins: { orb: localPlugin }, rules: { "orb/evaluate-no-scope-capture": "error" } },
  {
    // The code that folds and builds a side-generation request is where `resolveSideGenSampling` lives, so a literal
    // there is refused as it is in the server's callers. The capability and catalog areas are out of scope on purpose:
    // curated rows state a route's sampling defaults, and a wire backend spells the plan it is handed.
    files: ["packages/server/src/domain/**/*.{ts,tsx}", "packages/server/src/entry/**/*.{ts,tsx}", "packages/inference/src/{roles,resolve,plan}/**/*.{ts,tsx}"],
    ignores: ["**/*.test.{ts,tsx}"],
    plugins: { orb: localPlugin },
    rules: { "orb/no-hardcoded-side-gen-sampling": "error" },
  },
  {
    files: rootSources("@client", "@ui"),
    plugins: { orb: localPlugin },
    rules: {
      "orb/no-tailwind-dark-variant": "error",
      "orb/no-overwritten-ref": "error",
      "orb/no-unresolved-style-spread": "error",
      "orb/no-native-callback-narrowing": "error",
      "orb/no-floorless-control-in-wrap": "error",
      "orb/browser-no-node-globals": "error",
      "orb/no-same-then-handlers": "error",
      "orb/no-describing-tooltip-on-disabled-trigger": "error",
    },
  },
  {
    files: rootSources("@client", "@ui"),
    ignores: ["packages/ui/src/primitives/field/**"],
    plugins: { orb: localPlugin },
    rules: { "orb/no-field-state-variant": "error" },
  },
  {
    files: rootSources("@client", "@ui"),
    ignores: homes("packages/client/src/data/trpc.ts", "packages/client/src/data/stream/post-event-source.ts"),
    plugins: { orb: localPlugin },
    rules: { "orb/event-source-home": "error" },
  },
  {
    // The packages the client bundle ships; plugin bundles run in the WASM sandbox, not the browser's main realm.
    files: rootSources("@client", "@ui", "@kit", "@contracts"),
    plugins: { orb: localPlugin },
    rules: { "orb/browser-support": "error" },
  },
  {
    files: PRE_POLYFILL_SOURCE,
    plugins: { orb: localPlugin },
    rules: { "orb/browser-support": "off", "orb/browser-support-entry": "error" },
  },
  {
    files: BROWSER_MOUNT_SOURCE,
    ignores: ["tests/**/*.ct.tsx", "{tests,scripts}/support/{iso,node}/**"],
    plugins: { orb: localPlugin },
    rules: { "orb/browser-no-node-globals": "error" },
  },
  {
    files: [CLIENT_SRC],
    plugins: { orb: localPlugin },
    rules: { "orb/zustand-selector-derived": "error", "orb/testid-typed-only": "error" },
  },
  {
    files: REACT_SOURCE,
    plugins: { orb: localPlugin },
    rules: { "orb/no-native-title": "error" },
  },
  {
    files: [CLIENT_SRC],
    plugins: { orb: localPlugin },
    rules: { "orb/no-opaque-variant-spread": "error", "orb/no-opaque-class-spread": "error" },
  },
  {
    files: [CLIENT_SRC],
    ignores: homes("packages/client/src/lib/session-channel.ts"),
    plugins: { orb: localPlugin },
    rules: { "orb/session-channel-boundary": "error" },
  },
  { files: ["tests/**/*.{ts,tsx}"], plugins: { orb: localPlugin }, rules: { "orb/ct-poll-intervals-shared": "error" } },
  { files: ["tests/**/*.{ts,tsx}"], plugins: { orb: localPlugin }, rules: { "orb/ct-responder-reads-input": "error" } },
  {
    // The planted channel names of these files are the lint fixtures their rules are proven against.
    files: ["tests/**/*.{ts,tsx}"],
    ignores: APPEARANCE_LITERAL_FIXTURES,
    plugins: { orb: localPlugin },
    rules: { "orb/no-hand-typed-appearance-channel": "error" },
  },
  {
    files: ["tests/**/*.{ts,tsx}"],
    plugins: { orb: localPlugin },
    rules: {
      "orb/ct-negative-only-case": ["error", { absence: false, literal: true }],
      "orb/no-bare-throw-assertion": "error",
      "orb/no-filtered-case-table": "error",
      "orb/no-unproven-filter-binding": "error",
      "orb/no-subject-derived-expected": "error",
      "orb/no-tail-recorder-read": "error",
      "orb/owned-root-alias": "error",
    },
  },
  {
    // Typed: the received value is judged by the class its type names.
    files: TEST_TYPED_SOURCE,
    ignores: ["**/*.d.{ts,mts,cts}"],
    plugins: { orb: localPlugin },
    rules: { "orb/no-structural-match-on-private-class": "error" },
  },
  {
    files: ["tests/**/*.ct.tsx", "tests/e2e/**/*.spec.ts"],
    plugins: { orb: localPlugin },
    rules: { "orb/ct-negative-only-case": ["error", { absence: true, literal: true }] },
  },
  {
    // Spine-Testing §9 governs product tests; a tooling suite's literal is its tool's input.
    files: ["tests/**/*.{ts,tsx}"],
    ignores: ["tests/tooling/**"],
    plugins: { orb: localPlugin },
    rules: { "orb/no-hand-typed-css-token": "error" },
  },
  {
    // A type contract runs nothing, so its one-argument mint draws no id.
    files: ["tests/**/*.{ts,tsx}"],
    ignores: ["tests/**/*.test-d.ts"],
    plugins: { orb: localPlugin },
    rules: { "orb/no-unseeded-type-id": "error" },
  },
  {
    // This suite's subject is that a spread capture cannot answer playback.
    files: ["tests/**/*.{ts,tsx}"],
    ignores: homes("tests/support/node/corpus-read-responder.int.test.ts"),
    plugins: { orb: localPlugin },
    rules: { "orb/no-spread-corpus-capture": "error" },
  },
  {
    // These two suites pin the wire spelling itself, so a derived value would make them assert nothing: the first
    // asserts that a code is a member of two vocabularies, the second reads the key spellings of the shipped env files.
    // A script copies a production value as a test does, and drifts the same way.
    files: ["tests/**/*.{ts,tsx}", "scripts/**/*.ts"],
    ignores: homes("tests/contracts/inference/warnings.contract.test.ts", "tests/tooling/container-security-config.int.test.ts"),
    plugins: { orb: localPlugin },
    rules: { "orb/no-hand-copied-label": ["error", { scope: "all" }] },
  },
  // A package's copy text equal to a label its file may import is written as the label (tooling/src/eslint/test-labels.ts).
  { files: [PACKAGE_SOURCE], plugins: { orb: localPlugin }, rules: { "orb/no-hand-copied-label": ["error", { scope: "source" }] } },
  { files: ["tests/**/*.{ts,tsx}"], plugins: { orb: localPlugin }, rules: { "orb/no-restated-roster": "error" } },
  // A file-local copy of a constant a shared package's door exports imports it (tooling/src/eslint/shared-constants.ts).
  {
    files: [...SOURCE, ...NODE_TOOL_SOURCE, "tests/**/*.{ts,tsx}"],
    plugins: { orb: localPlugin },
    rules: { "orb/no-local-shared-constant": "error" },
  },
  { files: ["tests/ui/**/*-stories.tsx", "tests/client/**/*-stories.tsx"], plugins: { orb: localPlugin }, rules: { "orb/ct-story-root-composition": "error" } },
  {
    files: ["tests/**/*-stories.tsx", "tests/**/*.stories.tsx"],
    ignores: ["tests/client/features/app-shell/**"],
    plugins: { orb: localPlugin },
    rules: { "orb/no-hand-built-shell-dom": "error" },
  },
  { files: ["tests/ui/**/*.ct.tsx"], plugins: { orb: localPlugin }, rules: { "orb/ui-ct-no-color-literal": "error" } },
  {
    files: [PLUGIN_HOST],
    ignores: PLUGIN_MARSHAL,
    plugins: { orb: localPlugin },
    rules: { "orb/plugin-dump-guard": "error", "orb/plugin-marshal-strings": "error" },
  },
  { files: [PLUGIN_HOST], plugins: { orb: localPlugin }, rules: { "orb/plugin-arg-coercion": "error" } },
  { files: ["packages/contracts/src/plugin/**/*.ts"], plugins: { orb: localPlugin }, rules: { "orb/sandbox-wire-id": "error" } },
  { files: ["packages/ui/src/**/*.{ts,tsx}"], plugins: { orb: localPlugin }, rules: { "orb/baseui-portal-container-seam": "error" } },
  {
    files: ["tests/support/node/factories/**/*.{ts,tsx}", "**/tests/support/node/factories/**/*.{ts,tsx}"],
    plugins: { orb: localPlugin },
    rules: { "orb/test-factory-contract": "error" },
  },
  {
    // The persistence tier matches the rows door's audience (testkit-rows-persistence-only); every other test seeds through verbs.
    // tests/tooling is outside: those tests exercise tooling that owns its row writes and reads (seeders, migrators, snap
    // stages), and Spine-Testing §9 governs product tests, as with the TEST_ENVIRONMENT_RESTRICTIONS tooling exemption.
    files: ["tests/**/*.{ts,tsx}", "scripts/**/*.{ts,tsx}", "playwright/**/*.{ts,tsx}"],
    ignores: ["tests/support/**", "tests/db/**", "tests/tooling/**", "**/persistence/**", "**/*.d.ts"],
    plugins: { orb: localPlugin },
    rules: { "orb/no-direct-row-writes": "error" },
  },
  {
    // Reads take a closed list inside tests/support, so a seed or door helper cannot read a row and hand it to a verb suite.
    files: ["tests/**/*.{ts,tsx}", "scripts/**/*.{ts,tsx}", "playwright/**/*.{ts,tsx}"],
    ignores: ["tests/db/**", "tests/tooling/**", "**/persistence/**", "**/*.d.ts", ...ROW_READ_HOMES],
    plugins: { orb: localPlugin },
    rules: { "orb/no-direct-row-reads": "error" },
  },
  {
    // A nested files entry matches only when every glob in it matches: an authored source that is a context.ts.
    files: AUTHORED_SRC.map((glob) => [glob, "**/context.ts"]),
    plugins: { orb: localPlugin },
    rules: { "orb/no-context-returntype": "error" },
  },
  {
    files: ["tests/**/*.{ts,tsx}"],
    ignores: ["tests/support/**", "tests/tooling/**", "**/*.test-d.ts"],
    rules: { "no-restricted-imports": ["error", { paths: [VITEST_TEST_IMPORT], patterns: [TEST_SERVICE_ASSEMBLY_PATTERN] }] },
  },
  // Flat config replaces a rule's options per block, so a browser spec's block restates the refusals its files already carry.
  {
    files: BROWSER_SPEC_FILES,
    ignores: ["tests/support/**", "tests/tooling/**"],
    rules: { "no-restricted-imports": ["error", { paths: [VITEST_TEST_IMPORT, PLAYWRIGHT_TEST_IMPORT], patterns: [TEST_SERVICE_ASSEMBLY_PATTERN] }] },
  },
  {
    files: ["tests/support/**/*.ct.tsx", "tests/tooling/**/*.ct.tsx"],
    rules: { "no-restricted-imports": ["error", { paths: [PLAYWRIGHT_TEST_IMPORT] }] },
  },
  {
    files: ["tooling/src/**/*.{ts,tsx}", "scripts/**/*.{ts,tsx}"],
    ignores: homes(...PROCESS_ADAPTER_HOMES, LOAD_EMULATION_MINT_HOME),
    rules: { "no-restricted-syntax": restrictedSyntax(...PORTABLE_PROCESS_SYNTAX, LOAD_EMULATION_CAST_RESTRICTION) },
  },
  { files: homes(...PROCESS_ADAPTER_HOMES), rules: { "no-restricted-syntax": restrictedSyntax(LOAD_EMULATION_CAST_RESTRICTION) } },
  { files: homes(LOAD_EMULATION_MINT_HOME), rules: { "no-restricted-syntax": restrictedSyntax(...PORTABLE_PROCESS_SYNTAX, SNAP_ERROR_SCRUB_RESTRICTION) } },
  {
    files: ["tooling/src/snap/**/*.{ts,tsx}"],
    ignores: homes(LOAD_EMULATION_MINT_HOME),
    rules: { "no-restricted-syntax": restrictedSyntax(...PORTABLE_PROCESS_SYNTAX, LOAD_EMULATION_CAST_RESTRICTION, SNAP_ERROR_SCRUB_RESTRICTION) },
  },
  {
    files: ["tooling/src/ui-audit/ops/walker/**/*.ts"],
    rules: {
      "no-restricted-syntax": restrictedSyntax(
        ...PORTABLE_PROCESS_SYNTAX,
        WALKER_LETTER_REGEX_SYNTAX,
        WALKER_UPPERCASE_SVG_TAG_SYNTAX,
        LOAD_EMULATION_CAST_RESTRICTION,
      ),
    },
  },
  {
    files: ["tests/tooling/**/*.{ts,tsx,mts,cts}"],
    rules: {
      "no-restricted-syntax": restrictedSyntax(
        FILESYSTEM_MODULE_MOCK_RESTRICTION,
        LOAD_EMULATION_CAST_RESTRICTION,
        ...OWNED_DB_RESTRICTIONS,
        ...EMPTY_POPULATION_RESTRICTIONS,
        ...TEST_DETERMINISM_SYNTAX,
      ),
    },
  },
  {
    files: ["tests/tooling/**/*.{ts,tsx,mts,cts}"],
    // Tooling tests read subprocess reports and fake OS-level protocol faults whose shapes have no production schema.
    rules: { "@typescript-eslint/no-unsafe-type-assertion": "off" },
  },
  {
    files: ["tests/**/*.{ts,tsx}"],
    // Tooling CLI subjects own process-environment inputs; inherited runner cleanup restores their stubs.
    ignores: ["tests/tooling/**", "**/*.test-d.ts"],
    rules: { "no-restricted-syntax": restrictedSyntax(...TEST_SYNTAX) },
  },
  {
    files: ["tests/db/client/**/*.{ts,tsx}", "tests/support/node/db.ts", "tests/support/node/db-holder.ts"],
    rules: { "no-restricted-syntax": restrictedSyntax(...CLIENT_SUBJECT_TEST_SYNTAX) },
  },
  {
    files: Object.keys(TEST_SECRET_HOMES),
    rules: { "no-restricted-syntax": restrictedSyntax(...TEST_SYNTAX.filter((restriction) => restriction !== TEST_CRYPTO_RANDOM_RESTRICTION)) },
  },
  {
    files: ["tests/e2e/**/*.spec.ts"],
    rules: {
      "no-restricted-syntax": restrictedSyntax(...TEST_SYNTAX, PAGE_SLEEP_RESTRICTION, FIRST_ALERT_RESTRICTION, {
        selector: "Literal[value=/data-role=/], TemplateElement[value.raw=/data-role=/]",
        message: "A hand-written role selector accepts retained rows. Read the ids a send driver returns and assert through messageRow.",
      }),
    },
  },
  {
    files: ["tests/**/*.ct.tsx"],
    rules: {
      "no-restricted-syntax": restrictedSyntax(
        ...TEST_SYNTAX,
        PAGE_SLEEP_RESTRICTION,
        FIRST_ALERT_RESTRICTION,
        { selector: "JSXElement, JSXFragment", message: "Keep component composition in browser stories; CT specs call native mount with data props." },
        {
          selector: "CallExpression[callee.name='mount']:not([typeArguments])",
          message: "Use mount<typeof Story> so the compiler checks mount and update props.",
        },
        {
          selector:
            "CallExpression:matches([callee.name='mount'], [callee.property.name='update']) > ObjectExpression.arguments Property > :matches(ArrowFunctionExpression, FunctionExpression)",
          message: "Create callbacks inside the browser story; mount props carry data, not Node callbacks.",
        },
        {
          selector: String.raw`ImportDeclaration[importKind!='type'][source.value=/(?:-stories|-fixtures|\.stories|\.fixtures)(?:\.tsx)?$/] > :matches(ImportDefaultSpecifier, ImportNamespaceSpecifier, ImportSpecifier[importKind!='type'])`,
          message: "Import story types only in CT specs; the gallery loads the browser implementation.",
        },
      ),
    },
  },
] satisfies FlatConfig.Config[];
