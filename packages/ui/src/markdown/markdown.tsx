import { stripUnreadElements } from "@orb/kit/content";
import type { ErrorInfo, ReactElement, ReactNode } from "react";
import { Component, useState } from "react";
import type { StreamdownProps } from "streamdown";
import { Streamdown } from "streamdown";
import { cn, SCROLLER, usePrefersReducedMotion } from "#lib";
import { MARKDOWN_RENDER_FAILED_TEXT } from "./markdown-names.ts";
import { MARKDOWN_MATH_PLUGIN } from "./math.ts";
import {
  MARKDOWN_REMARK_PLUGINS,
  ownOriginMediaOnly,
  TIER_A_UNTRUSTED_ELEMENTS,
  TRUSTED_LITERAL_TAG_CONTENT,
  TRUSTED_REHYPE_PLUGINS,
  UNTRUSTED_REHYPE_PLUGINS,
  untrustedUrlTransform,
} from "./policy.ts";
import { createRevealPlugin } from "./reveal-plugin.ts";
import { DICE_REMARK_PLUGINS, markdownRootClass, sealComponents } from "./seal.ts";
import { MARKDOWN_SHIKI_PLUGIN } from "./shiki-plugin.ts";
import { holdAmbiguousTail } from "./tail-hold.ts";

const TRUSTS = ["trusted", "untrusted"] as const;
const MODES = ["static", "streaming"] as const;

// Large-block perf guard: Streamdown's Shiki re-highlight can freeze the tab on a huge fenced
// block. Guarding on the whole input's length (not per-block, which would mean re-parsing markdown
// ourselves) — above the threshold, fall back to a plain, scrollable, un-highlighted <pre>.
const MAX_RENDER_LENGTH = 20_000;

// Streamdown checks reduced-motion for nobody — this seal owns it via the shared usePrefersReducedMotion.

export interface MarkdownProps {
  /**
   * The render trust tier. `untrusted` is the safe posture: the Tier-A element allowlist + url gate and
   * no `<speaker>` passthrough. `trusted` is for the viewer's own input or a character the server resolved
   * at or above `trusted` (every inheriting character by default, D294); it still sanitizes. The
   * boundary is the caller's to resolve; never pick `trusted` for convenience.
   */
  readonly trust: (typeof TRUSTS)[number];
  /**
   * `static` = a settled message (no repair effect, no reveal fade, no caret). `streaming` = the
   * live/ghost path with Streamdown's `parseIncompleteMarkdown` repair, per-block fade, and caret.
   * Required — there is no ambient default (Streamdown's own default is `streaming`, wrong for settled canon).
   */
  readonly mode: (typeof MODES)[number];
  readonly children: string;
  readonly className?: string;
  /**
   * Opt-in quoted-speech tinting (`dialogue.ts` + `dialogue-paragraph.tsx`): wrap each closed `"…"` / `“…”` run in a
   * `--color-dialogue` span. OFF by default — this is CHAT prose grammar, not a property of markdown,
   * so a docs/panel surface never gets it; the chat message + ghost seals pass the user's
   * `appearance.colorQuotedSpeech` pref through.
   */
  readonly colorQuotes?: boolean;
  /** Chat-only inline dice stamps; ordinary Markdown keeps its original grammar and components. */
  readonly inlineDice?: boolean;
  /** A console's output rather than prose: a fenced block past the log's fold folds behind a control that shows the rest. */
  readonly foldCode?: boolean;
  /**
   * Whether this content may load off-origin media. Read under `trusted` only; `untrusted` drops every
   * image. Off by default: a trusted caller passes its row's resolved external-media verdict, and off keeps
   * own-origin images while dropping every off-origin `img` and every `source`.
   */
  readonly allowExternalMedia?: boolean;
}

interface BoundaryProps {
  readonly children: ReactNode;
  /** The RENDER INPUTS whose change makes a retry meaningful — see the reset note on the boundary. */
  readonly resetKeys: readonly unknown[];
}
interface BoundaryState {
  readonly failed: boolean;
}

// Streamdown's lazy CodeBlock chunks can crash on a stale deploy hash — a class error
// boundary converts that white-screen into a graceful fallback (React error boundaries have no hook form).
//
// AND IT RETRIES, because the boundary wraps ONE message's `<Streamdown>` for that message's whole life:
// a latched `failed` turned a single transient throw (a chunk that failed to load once mid-stream) into a
// permanently dead message — "Content failed to render." for the rest of the session, over content that
// renders fine. It resets when `resetKeys` change, which for the streaming path is the next delta and for
// a settled one is the next edit/swipe. NOT a `key` on the boundary: keying it on the body would remount
// the whole Streamdown subtree on every streamed delta, which is the cost the seal's stable-identity
// props (SEAL_COMPONENTS, revealPlugins) exist to avoid. A deterministic failure re-throws and latches
// again on the same commit — the fallback still holds; only the LATCH is gone.
class MarkdownErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  override state: BoundaryState = { failed: false };

  static getDerivedStateFromError(): BoundaryState {
    return { failed: true };
  }

  override componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Swallow — the fallback renders the raw text; nothing actionable at the call site.
  }

  override componentDidUpdate(prev: BoundaryProps): void {
    const changed = prev.resetKeys.length !== this.props.resetKeys.length || prev.resetKeys.some((key, i) => key !== this.props.resetKeys[i]);
    if (this.state.failed && changed) {
      // eslint-disable-next-line react-x/no-set-state-in-component-did-update -- the latch clears after commit, so a deterministic failure re-throws and latches in that same commit.
      this.setState({ failed: false });
    }
  }

  override render(): ReactNode {
    if (this.state.failed) {
      return <div className="text-body leading-body text-muted-foreground">{MARKDOWN_RENDER_FAILED_TEXT}</div>;
    }
    return this.props.children;
  }
}

/**
 * `@orb/ui/markdown` — the one markdown renderer, sealing Streamdown 2.5 behind a 4-prop API: both
 * `mode`s, the token-sourced Shiki `code` plugin, the KaTeX `math` plugin, `controls`, `linkSafety`, and (#42) the seal-owned streamed-word reveal fade
 * (`reveal-plugin.ts` + the `[data-orb-reveal]` CSS in ui globals) with the seal-owned caret
 * (the client's `ghost-stream-body` scope — Streamdown's `caret`/`animated` props are deliberately
 * unused, see the render comments). Two trust policies, picked by the caller (D294): `untrusted` applies
 * the Tier-A element allowlist + url gate and drops `<speaker>`; `trusted`
 * restores Streamdown's permissive defaults (and, having no streaming consumer, gets no reveal
 * fade — the `allowedTags` schema merge is identity-gated on the default rehype pipeline), minus
 * off-origin media unless `allowExternalMedia` admits it.
 * Streamdown runs rehype-sanitize + rehype-harden by default under both policies. A pathologically
 * large input falls back to a plain `<pre>`. Streaming input additionally passes the seal-owned M1
 * tail-hold pre-pass (`tail-hold.ts`) before Streamdown parses it.
 */
export function Markdown({
  trust,
  mode,
  children,
  className,
  colorQuotes = false,
  inlineDice = false,
  foldCode = false,
  allowExternalMedia = false,
}: MarkdownProps): ReactElement {
  const reducedMotion = usePrefersReducedMotion();
  const untrusted = trust === "untrusted";
  const ownOriginMedia = !(untrusted || allowExternalMedia);
  // No diagram plugin is supplied, so a ```mermaid fence renders as inert code under both policies. KaTeX
  // stays for both tiers — rehype-katex defaults trust:false, so it's math-only and inert.
  // #42 word-reveal fade (D168): our reveal plugin replaces Streamdown's
  // `animated` arm (that knob was DEAD — its `streamdown/styles.css` was never imported — and its
  // duration-0 re-render machinery snaps every fade at this app's commit cadence). UNTRUSTED-streaming
  // only: no trusted surface streams today. Resolved reduced motion (the app's setting over the OS query, `usePrefersReducedMotion`) injects nothing
  // at all — REMOVE, guide §3.9; the CSS floor also collapses the fade to instant.
  // One plugin instance per mount (its reveal-time log is the fade's memory), minted in a lazy
  // useState initializer: identity-stable for the component's whole life — Streamdown's Block memo
  // reference-compares `rehypePlugins`, so a fresh array per render would re-parse every settled
  // block — and mode-flip-safe (a reasoning block flips streaming→static mid-mount). The mint is a
  // closure + one array (no work happens until a streaming render passes it), so a static mount
  // paying it is cheaper than the ref-branch the react-hooks/refs render ban forbids.
  const reveal = mode === "streaming" && untrusted && !reducedMotion;
  const [revealPlugins] = useState<NonNullable<StreamdownProps["rehypePlugins"]>>(() => [...UNTRUSTED_REHYPE_PLUGINS, createRevealPlugin().rehypePlugin]);
  const tierPlugins = untrusted ? UNTRUSTED_REHYPE_PLUGINS : TRUSTED_REHYPE_PLUGINS;

  // M1 tail-hold (tail-hold.ts, arm 1): streaming only, and a
  // pure PREFIX of the input — the still-undecidable trailing construct (a lone pipe row, a bare list
  // marker, a setext-underline candidate) is withheld for one commit so the tail paints as the block it
  // already is instead of flipping type under the reader. Runs before the repair layer; remend still sees
  // a well-formed prefix, and the caret keeps landing on a real leaf block (the pre-pass never empties
  // the body).
  if (children.length > MAX_RENDER_LENGTH) {
    return (
      <pre className={cn(`${SCROLLER} text-body leading-body whitespace-pre-wrap max-block-(--height-prose-cap)`, className)} data-slot="markdown-oversized">
        {children}
      </pre>
    );
  }
  // THE UNTRUSTED ALLOWLIST UNWRAPS what it drops, so a panel's words stay as prose. An element whose content HTML
  // reads raw or as text (a stylesheet, a script, a `textarea`) goes first with that content, or it would print.
  // Below the guard, so an oversized body costs no read.
  const read = untrusted ? stripUnreadElements(children) : children;
  const body = mode === "streaming" ? holdAmbiguousTail(read) : read;

  // Emphasis/italic reads as narration in this app's prose voice — the base className tints every
  // rendered <em> with --color-narration, re-themed for free per palette.
  // Streamdown's root div HARDCODES its own spacing utilities (a 1rem block gap + whitespace-normal +
  // first/last-child margin trims) and twMerges our className over them. Its dist is deliberately NOT a
  // Tailwind source (its raw spacing would fight the reading-typography tokens —
  // the reader's line spacing owns prose spacing via the higher-specificity
  // `[data-slot="message-bubble"] p + p` rule), so those defaults were DEADCSS in the DOM. The base
  // className below neutralizes them with COMPILED equivalents: `space-y-0` replaces the 1rem gap via
  // the twMerge conflict group; the other three dedupe to the identical literal, which this scanned
  // source makes real. All four are visual no-ops (preflight zeroes margins) — the rendering is
  // byte-identical, minus the dead classes. (Don't spell the replaced gap utility here — Tailwind
  // scans comments, and the literal would resurrect it as an unused rule.)
  //
  // THE BLOCKQUOTE, taken the #1085 way (`blockquote-component.tsx`). Streamdown styles it with its own
  // utilities, and those generated nothing, so a quote rendered with `border-left-width: 0 · padding-left: 0 ·
  // margin-top: 0` — italic + muted, byte-identical to how this seal paints NARRATION (`[&_em]:text-narration`).
  // Quoted content and the narrator's voice became the same rendering, on a surface whose entire voice system is
  // typographic. The element now carries house tokens only, so no dead vendor class stays in the DOM. Adding
  // `@source "…/streamdown/dist"` would have resurrected the vendor's whole spacing scale app-wide, the thing
  // the line-spacing-derived paragraph gap exists to own.
  //
  // #490 — THE INLINE-CODE HALF of that ruling. Inline code was first paid only a horizontal padding (`px-tight`). The vendor also spells
  // a SIZE and a VERTICAL padding on that element, and both were dropping on the floor: measured in a room
  // (side-eye 2026-08-22) an inline chip rendered at `fontSize 15px` (= body — its `text-sm` never
  // compiled) with `padding: 0px 4px` (its `py-0.5` never compiled) and an 18px box inside a 23.25px
  // line — a muted bar hugging the glyphs rather than the chip the design system draws everywhere else
  // (`font-mono text-code` is the house inline-code voice, kbd/tool-call/option-strip). Same technique,
  // same reason: `text-code` (13px, the token) and `py-tight` (4px, matching the `px-tight` already here),
  // never the vendor's `text-sm`/`0.125rem`.
  //
  // #1085 — THE SAME FAMILY'S THIRD AND WORST CASE, PAID A DIFFERENT WAY, ON PURPOSE. Streamdown's
  // list elements carry the same never-compiled utilities, and preflight zeroes list-style/margin/padding
  // on `ul`/`ol`, so every chat list rendered as flat unmarked text (owner-observed live). Here the seal
  // takes the ELEMENTS over (`components`, see `list-components.tsx` for the full ruling) instead of
  // out-painting them from this root: owning them means our tokens are the ONLY classes on the element
  // rather than a compiled layer over dead vendor residue. Inline code is owned the same way now
  // (`inline-code-component.tsx`), through Streamdown's `inlineCode` slot. The unscanned-dist ruling is untouched — the values are house tokens.
  //
  // H19 — THE FAMILY'S FOURTH CASE (side-eye HOME 2026-09-02), taken the #1085 way. Streamdown's `hr` is
  // `cn("my-6 border-border", …)`, so a message containing `---` rendered `[css] dead class · .my-6` in
  // the transcript AND a rule flush against the prose on both sides (preflight zeroes margins). Owned, for
  // the #1085 test: one vendor `jsx` call, no branch behind it, so owning it removes the dead class from
  // the DOM rather than out-painting it. Its spacing is the descendant variant above, and
  // `rule-component.tsx` states why that one is a margin where the blockquote's is padding.
  //
  // `break-words` (overflow-wrap: break-word, inherited by every rendered block) is the ONE reading-surface
  // guard against a long unbroken token — a pasted URL/hash/run-on word — overflowing its column and
  // dragging a horizontal scrollbar onto the whole surface. Inert for normal prose (only breaks a word
  // that can't otherwise fit) and inert inside code fences (white-space:pre never wraps).
  return (
    <MarkdownErrorBoundary resetKeys={[body, mode, trust]}>
      <Streamdown
        // Streamdown's Block memo compares content, components and plugins, never the element filters, so a
        // settled block would keep media the verdict no longer admits. A verdict flip remounts instead.
        key={ownOriginMedia ? "own-origin-media" : "any-media"}
        mode={mode}
        dir="auto"
        remarkPlugins={inlineDice ? DICE_REMARK_PLUGINS : MARKDOWN_REMARK_PLUGINS}
        plugins={{ code: MARKDOWN_SHIKI_PLUGIN, math: MARKDOWN_MATH_PLUGIN }}
        // Incomplete-markdown repair is a streaming concern only; a settled body must render as-authored.
        parseIncompleteMarkdown={mode === "streaming"}
        // ALWAYS passed since #1085 — the seal owns the three list elements (`list-components.tsx`) and,
        // since H19, the thematic break (`rule-component.tsx`); the dialogue paragraph joins that map
        // rather than replacing it. Both arms are module-level constants: Streamdown's Block memo compares
        // `components` key by key, so a stable identity is what keeps a settled block from re-rendering on
        // every commit.
        components={sealComponents(inlineDice, colorQuotes, foldCode)}
        className={markdownRootClass(className)}
        // The word-reveal fade + the caret are OURS (#42): `animated`/`isAnimating` are deliberately NOT
        // passed (dead knob, see above — and their absence routes streaming block updates through
        // Streamdown's useTransition arm), and the `caret` prop is dropped because its `::after` attaches
        // to the per-block `dir` wrapper and renders on a fresh line below the text; the client ghost's
        // `ghost-stream-body` scope paints the caret on the true leaf block instead.
        // Each pipeline holds the seal's sanitize schema and keeps one identity (module-level, or one per mount for the
        // reveal): Streamdown's Block memo reference-compares it, so a fresh array would re-parse every settled block.
        rehypePlugins={reveal ? revealPlugins : tierPlugins}
        {...(untrusted
          ? { allowedElements: TIER_A_UNTRUSTED_ELEMENTS, unwrapDisallowed: true, urlTransform: untrustedUrlTransform }
          : {
              literalTagContent: [...TRUSTED_LITERAL_TAG_CONTENT],
              ...(ownOriginMedia ? { allowElement: ownOriginMediaOnly } : {}),
            })}
      >
        {body}
      </Streamdown>
    </MarkdownErrorBoundary>
  );
}
