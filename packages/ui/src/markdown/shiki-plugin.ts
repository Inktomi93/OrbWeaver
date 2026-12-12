// The Shiki CodeHighlighterPlugin for <Streamdown plugins={{ code }}>. Streamdown 2.5 dropped its
// bundled Shiki entirely, so a consumer must supply plugins.code or fenced blocks render unhighlighted.
//
// Engine: @shikijs/engine-javascript, not the oniguruma WASM one, to avoid refattening the client
// entry chunk. Grammars are fine-grained + lazy: createHighlighterCore starts with zero grammars
// loaded, and loadLanguage dynamic-imports one only the first time a fence in that language renders.
//
// Themes: getThemes() returns the token-sourced [light, dark] pair as literal values (not reactive to
// a live theme flip) — Shiki's inline color/--shiki-dark CSS on spans cascades through a theme flip,
// so baking both mode literals up front is what makes both slots correct at once.
//
// Async contract: highlight() returns null while the grammar hasn't loaded yet, and calls `callback`
// once loading + tokenizing finishes; HighlightedCodeBlockBody is written for exactly this.

import { readOwnKey } from "@orb/kit/objects";
import type { HighlighterCore, ThemeRegistration } from "@shikijs/core";
import { createHighlighterCore, ShikiError } from "@shikijs/core";
import { createJavaScriptRegexEngine } from "@shikijs/engine-javascript";
import type { CodeHighlighterPlugin, HighlightOptions } from "streamdown";
import { SEED_THEME_VALUE_SETS, TOKEN_POLARITY_ARMS, TOKENS } from "#tokens";

// HighlightResult is declared in streamdown's .d.ts but not exported publicly — reconstructed here
// structurally. TS still checks this against the real (unexported) interface at the
// CodeHighlighterPlugin assignment below, so a drift in Streamdown's shape still fails tsc.
interface ShikiHighlightToken {
  bgColor?: string;
  color?: string;
  content: string;
  htmlAttrs?: Record<string, string>;
  htmlStyle?: Record<string, string>;
  offset?: number;
}
interface ShikiHighlightResult {
  bg?: string;
  fg?: string;
  rootStyle?: string | false;
  tokens: ShikiHighlightToken[][];
}

// Curated fence-language set: the everyday web/scripting/data languages a chat message actually
// fences. An unlisted fence id falls through to the plaintext branch below.
type LanguageImport = Promise<{ default: Parameters<HighlighterCore["loadLanguage"]>[0] }>;
type LanguageLoader = () => LanguageImport;

const LANGUAGE_LOADERS = {
  javascript: (): LanguageImport => import("@shikijs/langs/javascript"),
  js: (): LanguageImport => import("@shikijs/langs/javascript"),
  typescript: (): LanguageImport => import("@shikijs/langs/typescript"),
  ts: (): LanguageImport => import("@shikijs/langs/typescript"),
  tsx: (): LanguageImport => import("@shikijs/langs/tsx"),
  jsx: (): LanguageImport => import("@shikijs/langs/jsx"),
  json: (): LanguageImport => import("@shikijs/langs/json"),
  python: (): LanguageImport => import("@shikijs/langs/python"),
  py: (): LanguageImport => import("@shikijs/langs/python"),
  bash: (): LanguageImport => import("@shikijs/langs/bash"),
  sh: (): LanguageImport => import("@shikijs/langs/bash"),
  shell: (): LanguageImport => import("@shikijs/langs/bash"),
  html: (): LanguageImport => import("@shikijs/langs/html"),
  css: (): LanguageImport => import("@shikijs/langs/css"),
  markdown: (): LanguageImport => import("@shikijs/langs/markdown"),
  md: (): LanguageImport => import("@shikijs/langs/markdown"),
  rust: (): LanguageImport => import("@shikijs/langs/rust"),
  rs: (): LanguageImport => import("@shikijs/langs/rust"),
  go: (): LanguageImport => import("@shikijs/langs/go"),
  sql: (): LanguageImport => import("@shikijs/langs/sql"),
  yaml: (): LanguageImport => import("@shikijs/langs/yaml"),
  yml: (): LanguageImport => import("@shikijs/langs/yaml"),
  diff: (): LanguageImport => import("@shikijs/langs/diff"),
} as const satisfies Readonly<Record<string, LanguageLoader>>;

// Semantic scope → token, split light/dark. One entry per broad TextMate scope family so any grammar
// in LANGUAGE_LOADERS lands a sensible color.
interface SyntaxPalette {
  readonly muted: string;
  readonly primary: string;
  readonly destructive: string;
  readonly chart2: string;
  readonly chart3: string;
  readonly chart4: string;
  readonly chart5: string;
}

/** The kind a syntax theme declares to Shiki; its own axis, apart from the page's surface polarity. */
const SYNTAX_THEME_TYPES = ["light", "dark"] as const;
type SyntaxThemeType = (typeof SYNTAX_THEME_TYPES)[number];

interface ThemeSpec {
  readonly name: string;
  readonly type: SyntaxThemeType;
  readonly fg: string;
  readonly bg: string;
  readonly palette: SyntaxPalette;
}

function buildTheme({ name, type, fg, bg, palette }: ThemeSpec): ThemeRegistration {
  return {
    name,
    type,
    fg,
    bg,
    colors: { "editor.background": bg, "editor.foreground": fg },
    settings: [
      { scope: ["source", "text"], settings: { foreground: fg } },
      {
        scope: ["comment", "punctuation.definition.comment"],
        settings: { foreground: palette.muted, fontStyle: "italic" },
      },
      {
        scope: ["string", "string.quoted", "constant.character", "punctuation.definition.string"],
        settings: { foreground: palette.chart4 },
      },
      {
        scope: ["constant.numeric", "constant.language", "constant.other", "keyword.other.unit"],
        settings: { foreground: palette.chart2 },
      },
      {
        scope: ["keyword", "storage", "storage.type", "keyword.control", "keyword.operator"],
        settings: { foreground: palette.primary },
      },
      {
        scope: ["entity.name.function", "support.function", "meta.function-call"],
        settings: { foreground: palette.chart3 },
      },
      {
        scope: ["entity.name.type", "entity.name.class", "support.type", "support.class"],
        settings: { foreground: palette.chart5 },
      },
      {
        scope: ["variable", "variable.other", "meta.definition.variable"],
        settings: { foreground: fg },
      },
      {
        scope: ["entity.name.tag", "meta.tag", "support.type.property-name"],
        settings: { foreground: palette.chart5 },
      },
      {
        scope: ["punctuation", "meta.brace", "punctuation.separator", "punctuation.terminator"],
        settings: { foreground: palette.muted },
      },
      {
        scope: ["invalid", "invalid.illegal"],
        settings: { foreground: palette.destructive },
      },
    ],
  } satisfies ThemeRegistration;
}

// Dark literals: TOKENS["color.*"].value (the base/dark palette). Light literals: DERIVED from
// SEED_THEME_VALUE_SETS.light — the same generated [data-theme="light"] override values (source:
// src/tokens/themes/light.json), so a palette edit flows through the ONE seed home (no transcription drift).
const LIGHT_VARS = SEED_THEME_VALUE_SETS.light.vars;
const DARK_SYNTAX = {
  muted: TOKENS["color.muted-foreground"].value,
  primary: TOKENS["color.primary"].value,
  destructive: TOKEN_POLARITY_ARMS["color.destructive"].dark,
  chart2: TOKEN_POLARITY_ARMS["color.chart-2"].dark,
  chart3: TOKEN_POLARITY_ARMS["color.chart-3"].dark,
  chart4: TOKEN_POLARITY_ARMS["color.chart-4"].dark,
  chart5: TOKEN_POLARITY_ARMS["color.chart-5"].dark,
} as const satisfies SyntaxPalette;
const LIGHT_SYNTAX = {
  muted: LIGHT_VARS["--color-muted-foreground"],
  primary: LIGHT_VARS["--color-primary"],
  destructive: TOKEN_POLARITY_ARMS["color.destructive"].light,
  chart2: TOKEN_POLARITY_ARMS["color.chart-2"].light,
  chart3: TOKEN_POLARITY_ARMS["color.chart-3"].light,
  chart4: TOKEN_POLARITY_ARMS["color.chart-4"].light,
  chart5: TOKEN_POLARITY_ARMS["color.chart-5"].light,
} as const satisfies SyntaxPalette;
const ORB_DARK = buildTheme({
  name: "orbweaver-dark",
  type: "dark",
  fg: TOKENS["color.foreground"].value,
  bg: TOKENS["color.card"].value,
  palette: DARK_SYNTAX,
});
const ORB_LIGHT = buildTheme({
  name: "orbweaver-light",
  type: "light",
  fg: LIGHT_VARS["--color-foreground"],
  bg: LIGHT_VARS["--color-card"],
  palette: LIGHT_SYNTAX,
});

const THEMES = [ORB_LIGHT, ORB_DARK] satisfies [ThemeRegistration, ThemeRegistration];

// Lazily constructed on first `highlight()` call — nothing here runs (no engine construction, no
// grammar fetch) until a fenced code block actually mounts.
let highlighterPromise: Promise<HighlighterCore> | null = null;
function getHighlighter(): Promise<HighlighterCore> {
  highlighterPromise ??= createHighlighterCore({
    engine: createJavaScriptRegexEngine(),
    themes: THEMES,
    langs: [],
  });
  return highlighterPromise;
}

async function highlightAsync(code: string, language: string): Promise<ShikiHighlightResult> {
  const highlighter = await getHighlighter();
  const loader = readOwnKey(LANGUAGE_LOADERS, language);
  const lang = loader ? language : "plaintext";
  if (loader && !highlighter.getLoadedLanguages().includes(language)) {
    const mod = await loader();
    await highlighter.loadLanguage(mod.default);
  }
  const result = highlighter.codeToTokens(code, {
    lang,
    themes: { light: ORB_LIGHT, dark: ORB_DARK },
    defaultColor: "light",
  });
  return result;
}

/**
 * The `CodeHighlighterPlugin` for `<Streamdown plugins={{ code }}>`. `getThemes()` wins over the
 * top-level `shikiTheme` prop, so this plugin alone determines both fenced-code palettes.
 * `highlight()` always returns `null` synchronously and delivers the real result via `callback`.
 */
export const MARKDOWN_SHIKI_PLUGIN = {
  name: "shiki",
  type: "code-highlighter",
  getThemes: (): typeof THEMES => THEMES,
  getSupportedLanguages: (): ReturnType<CodeHighlighterPlugin["getSupportedLanguages"]> => Object.keys(LANGUAGE_LOADERS),
  supportsLanguage: (language): boolean => Object.hasOwn(LANGUAGE_LOADERS, language),
  highlight(options: HighlightOptions, callback?: (result: ShikiHighlightResult) => void): ShikiHighlightResult | null {
    // the unfired callback is the
    // RESOLVED state, not a dropped one — re-derived against the vendor 2026-09-04 (item 2). Streamdown's
    // `HighlightedCodeBlockBody` seeds `useState(raw)` with a synchronous PLAIN-TEXT result (its `CodeBlock`
    // memoizes `{bg:"transparent", fg:"inherit", tokens: <one span per line>}` and passes it as `raw`, also as
    // the lazy chunk's Suspense fallback), so a callback that never fires leaves the fence rendered as
    // unhighlighted code — never blank, never pending. Firing our own plain result would DOUBLE that vendor
    // fallback with a token shape we do not own. Ends if `raw`/`useState(raw)` leaves that component.
    highlightAsync(options.code, options.language)
      .then((result) => callback?.(result))
      .catch((error: unknown) => {
        // A grammar that fails to load (the dynamic import's `TypeError`) or to compile or tokenize (`ShikiError`,
        // or the regex engine's `SyntaxError`) leaves the block on Streamdown's own raw/plain-text result. Any other
        // fault rejects.
        if (!(error instanceof ShikiError || error instanceof TypeError || error instanceof SyntaxError)) {
          throw error;
        }
      });
    return null;
  },
} satisfies CodeHighlighterPlugin;
