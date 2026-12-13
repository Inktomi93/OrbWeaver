// What a framed reply's card-frame document needs besides its markup (D354), so the reply reads like its
// neighbours: the app rules its markup can match, the resolved token set at the reply's place in the page (a
// custom theme and a speaker's carried palette included), and the root's `data-*` channels. The frame re-clamps
// the tokens and attributes (`@orb/kit/card-frame`); this only reads the page.
//
// THE CSS IS APP-AUTHORED ONLY. It is read through the CSSOM from the app's own build sheets: a same-origin
// `<link>` (production) or a `<style>` Vite injected for a source module (development). Every other sheet is
// skipped: the owner's custom theme `<style>` (its values reach the frame only as clamped token values), a
// browser extension's sheet, and any sheet the CSSOM refuses to read. A frame cannot load the app's sheets itself:
// its origin is opaque, and every app response carries `Cross-Origin-Resource-Policy: same-origin`.
//
// Only the rules the reply's markup can match travel, so a transcript of framed replies does not carry the whole
// app stylesheet per frame. A rule is matched against the markup parsed into an inert document (no script runs and
// no resource loads in a `DOMParser` document), with interaction states and pseudo-elements stripped first so a
// hover colour or a marker rule still travels. A selector the parser refuses is kept rather than guessed at.

import { clampCardFrameRootAttributes, clampCardFrameThemeTokens } from "@orb/kit/card-frame";
import type { FrameDegrade } from "#lib";
import { LIVE_TOKEN_ROOT_ATTRIBUTE } from "#lib";

// The frame's own rules over the app's: the reply sits inside its bubble, so the frame paints no second surface,
// and the bubble slot keeps only its reading typography; the body's root carries `data-frame-reply`
// (`packages/client/src/features/chat/components/reply-frame.tsx`). The app shell clips its root; a frame must not,
// so markup wider than a phone column at a large text scale scrolls sideways instead of being cut off. The app's
// document floor (`body { min-block-size: 100dvh }`) matches the frame's body too, where `100dvh` is the frame's own
// height: kept, the reported content height could never fall below the height the frame was given, so the root takes
// its content's height only. A markdown table wider than the reply scrolls in its own box, whose scrollbar a phone and a
// headless browser hide: an edge shade on each side that still hides columns is the cue, drawn with backgrounds only
// (a shade fixed to the box under a cover that scrolls with the table), because no script of ours runs in the frame to
// track the scroll. Unlayered and last, so it outranks the app's rules.
const FRAME_REPLY_CSS = [
  "html,body{background:transparent;overflow:visible;min-block-size:0;block-size:auto;}",
  "[data-frame-reply]{background:none;border:0;box-shadow:none;padding:0;margin:0;inline-size:auto;max-inline-size:none;min-block-size:0;}",
  '[data-frame-reply] [data-streamdown="table-wrapper"]>:has(>[data-streamdown="table"]){background:',
  "linear-gradient(to right,var(--color-background) 40%,transparent) left/2rem 100% no-repeat local,",
  "linear-gradient(to left,var(--color-background) 40%,transparent) right/2rem 100% no-repeat local,",
  "radial-gradient(farthest-side at 0 50%,color-mix(in oklab,currentColor 35%,transparent),transparent) left/0.75rem 100% no-repeat scroll,",
  "radial-gradient(farthest-side at 100% 50%,color-mix(in oklab,currentColor 35%,transparent),transparent) right/0.75rem 100% no-repeat scroll,",
  "var(--color-background);}",
].join("");

// What the mint needs besides the markup: the page's look at the reply's place.
interface FrameReplyLook {
  readonly themeTokens: Readonly<Record<string, string>>;
  readonly rootAttributes: Readonly<Record<string, string>>;
  /** The app rules the markup can match, then {@link FRAME_REPLY_CSS}. */
  readonly css: string;
  /** What the read survived and drew without, by class, for the caller to log (D375). */
  readonly degrades: ReadonlySet<FrameDegrade>;
}

const APP_LAYER = "orb-app";
const CUSTOM_PROPERTY_PREFIX = "--";
const DATA_ATTRIBUTE_PREFIX = "data-";
const CSSOM_REFUSAL = "SecurityError";
const SELECTOR_REFUSAL = "SyntaxError";
// States a static document never enters, and parts no element is: stripped before matching so their rules travel.
const UNMATCHABLE_STATE =
  /::?(?:before|after|marker|placeholder|selection|backdrop|first-line|first-letter|file-selector-button|-webkit-[\w-]+|-moz-[\w-]+)|:(?:hover|active|focus-visible|focus-within|focus|visited|target|open|checked|placeholder-shown|popover-open|autofill)(?![\w-])/gu;

function dataAttributes(element: Element | null, into: Record<string, string>): void {
  for (const attribute of element?.attributes ?? []) {
    if (attribute.name.startsWith(DATA_ATTRIBUTE_PREFIX)) {
      into[attribute.name] = attribute.value;
    }
  }
}

function isAppSheet(sheet: CSSStyleSheet): boolean {
  const owner = sheet.ownerNode;
  if (owner instanceof HTMLLinkElement) {
    return sheet.href !== null && new URL(sheet.href).origin === location.origin;
  }
  return owner instanceof HTMLStyleElement && owner.dataset["viteDevId"] !== undefined;
}

// The sheet's rules, or none when the CSSOM refuses to read them (a cross-origin sheet throws `SecurityError`): a
// degrade the frame draws without (D375).
function readableRules(sheet: CSSStyleSheet, degrades: Set<FrameDegrade>): readonly CSSRule[] {
  try {
    return [...sheet.cssRules];
  } catch (error) {
    if (!(error instanceof DOMException && error.name === CSSOM_REFUSAL)) {
      throw error;
    }
    degrades.add("stylesheet-unreadable");
    return [];
  }
}

// A selector the frame's parser does not take (it throws `SyntaxError`) keeps its rule, since its match cannot be read:
// a degrade (D375).
function canMatch(selectorText: string, document: Document, degrades: Set<FrameDegrade>): boolean {
  try {
    return document.querySelector(selectorText.replaceAll(UNMATCHABLE_STATE, "")) !== null;
  } catch (error) {
    if (!(error instanceof DOMException && error.name === SELECTOR_REFUSAL)) {
      throw error;
    }
    degrades.add("selector-unparsed");
    return true;
  }
}

function keptRule(rule: CSSRule, document: Document, degrades: Set<FrameDegrade>): string {
  if (rule instanceof CSSStyleRule) {
    return canMatch(rule.selectorText, document, degrades) ? rule.cssText : "";
  }
  // A font the frame could not fetch (the same cross-origin wall) and an import it could not follow.
  if (rule instanceof CSSFontFaceRule || rule instanceof CSSImportRule) {
    return "";
  }
  if (rule instanceof CSSGroupingRule) {
    const inner = [...rule.cssRules].map((child) => keptRule(child, document, degrades)).join("");
    return inner === "" ? "" : `${rule.cssText.slice(0, rule.cssText.indexOf("{"))}{${inner}}`;
  }
  // Layer order, custom-property registrations, keyframes: small, and their use cannot be read off a selector.
  return rule.cssText;
}

function attributeMarkup(attributes: Readonly<Record<string, string>>): string {
  return Object.entries(attributes)
    .map(([name, value]) => ` ${name}="${value}"`)
    .join("");
}

function matchedAppCss(markup: string, rootAttributes: Readonly<Record<string, string>>, degrades: Set<FrameDegrade>): string {
  const parsed = new DOMParser().parseFromString(`<!doctype html><html${attributeMarkup(rootAttributes)}><body>${markup}</body></html>`, "text/html");
  const kept: string[] = [];
  for (const sheet of document.styleSheets) {
    if (isAppSheet(sheet)) {
      for (const rule of readableRules(sheet, degrades)) {
        kept.push(keptRule(rule, parsed, degrades));
      }
    }
  }
  return kept.join("");
}

/** The page's look at `host` for a reply's rendered `markup`: read once per render of the frame document, after it
 *  renders, so a theme flip, a custom theme or a text scale is read again when the caller renders again. */
export function resolveFrameReplyLook(host: Element, markup: string): FrameReplyLook {
  const computed = getComputedStyle(host);
  const themeTokens: Record<string, string> = {};
  for (const name of computed) {
    if (name.startsWith(CUSTOM_PROPERTY_PREFIX)) {
      const value = computed.getPropertyValue(name).trim();
      if (value !== "") {
        themeTokens[name] = value;
      }
    }
  }
  const rawAttributes: Record<string, string> = {};
  dataAttributes(document.documentElement, rawAttributes);
  dataAttributes(document.querySelector(`[${LIVE_TOKEN_ROOT_ATTRIBUTE}]`), rawAttributes);
  // Clamped here with the frame's own grammars, so the mint never refuses a whole reply over one token or attribute
  // the frame would drop anyway (a Tailwind shadow stack is longer than any token the frame takes).
  const rootAttributes = clampCardFrameRootAttributes(rawAttributes);
  // The app's rules sit in one cascade layer, so every unlayered rule outranks them whatever its specificity: the
  // reply's own `<style>` blocks and inline styles, the frame's token and base rules, and FRAME_REPLY_CSS.
  const degrades = new Set<FrameDegrade>();
  const css = `@layer ${APP_LAYER}{${matchedAppCss(markup, rootAttributes, degrades)}}${FRAME_REPLY_CSS}`;
  return { themeTokens: clampCardFrameThemeTokens(themeTokens), rootAttributes, css, degrades };
}
