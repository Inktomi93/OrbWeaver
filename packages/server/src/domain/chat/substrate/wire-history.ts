// domain/chat/substrate/wire-history — the ONE CONVERT home: SHAPE's string history → the provider's
// content-part rows (§3.5, the WIRE plane of the content-class visibility registry), plus the cost rows the
// history FIT prices them by.
//
// WHY IT LIVES IN substrate/ AND NOT IN engine/: the conversion is LOSSY on purpose (a stored card collapses
// to `[card: Title]`, a choices block drops entirely, a display-only image becomes a short marker), so what
// the FIT must price is the CONVERTED text, never the shaped body. CONVERT runs before FIT in
// the turn pipeline for exactly that reason, and on the READ side too: a `previewContextFit`
// (the transcript divider's boundary) or `previewAssembly` (the host's budget readout) that runs the fit over
// the RAW shaped rows makes a card-heavy or choices-heavy chat's preview claim rows were out of context that
// the very next turn keeps. Both callers — `engine/pipeline.ts` (the turn) and `verbs/read.ts` (the previews)
// — now build their fit input HERE, so there is one conversion, one cost rule and one ordering to drift.
//
// THE LAW IS D51 and this file is the seam it names: content-parts are produced
// exactly ONCE, here, and everything upstream stays `content: string`. D51's CONVERT step lives in
// this substrate module rather than `engine/pipeline.ts` — the ruling
// survives, its input changed: still one producer, still the request seam's conversion, now reachable by the
// read verb that has to price the same rows.
//
// `engine/` → `substrate/` is the legal downward edge; nothing here imports `engine/` or `assembly/` at run time
// (`domain-substrate-no-io`): the fit's cost rule and fitter arrive as `fit`, the assembly ops each caller holds.
//
// A MODEL PANEL IS A CARD TO THE WINDOW. In a game, every panel a stored reply wrote (`modelPanels`, the reading the
// reply frame draws by, D354) joins the `cardKeepLastX` window in document order with the marked cards: the newest ride
// whole, and an older one collapses to the untitled card stub, `[card]`. Outside a game there is no window, so nothing
// collapses, panel or card: the room sends what the user arranged, and a preset that wants old panels out of the prompt
// ships its own prompt-pass regex for them.
//
// THE `conversation` CARRY ON OPENROUTER: each stored reply of a same-role run carries its own thinking as its own
// row, and OpenRouter folds consecutive same-role messages into one upstream message that keeps only the FIRST
// row's thinking. The later replies' thinking never reaches the model, and nothing reports it. One message
// holding every reply's thinking is refused on both OpenRouter endpoints (OR-9, the OpenRouter probe).

import type { ChatReasoningPart, ContentClassPolicy, ContentSignatures, MessageView, ProviderExecutedItem, ToolCallRecord } from "@orb/contracts/chat";
import { CONTENT_CLASS_POLICY } from "@orb/contracts/chat";
import type { PassageCounter, ReasoningReplayMode, SystemRowFacts } from "@orb/contracts/inference";
import { systemRowFolds } from "@orb/contracts/inference";
import type { AssistantContentPart, AttachmentVerdict, ChatHistoryMessage, GeneratedImage, ToolCallInput, UserContentPart, WireMeta } from "@orb/inference";
import {
  cacheDepthCovering,
  mediaPart,
  providerItemPart,
  reasoningPart,
  reasoningPartsFor,
  rowIndexAtCacheDepth,
  textPart,
  toolCallPart,
  toolResultRow,
  toolResultText,
} from "@orb/inference";
import type { ContentImageRef, ContentSpan, ContentSpanKind } from "@orb/kit/content";
import { cardWireStub, contentSpanRaw, modelPanels, tokenizeContent } from "@orb/kit/content";
import type { AssetId, MessageId } from "@orb/kit/ids";
import type { TokenCountMechanism } from "@orb/kit/tokens";
import type { ChatAssemblyOps } from "../assembly/ops.ts";
import type { LoadInlineReplyAssetIdsOp, ResolveTurnImageUrlOp } from "../contract/engine-context.ts";
import type { DroppedAttachment, ResolvedMediaRef, TurnEconomics } from "../contract/results.ts";
import { attachmentTokens } from "./attachment-cost.ts";

/** A media-only row whose every part drops must not collapse to an empty text part — the runner's
 *  empty-row wire filter would delete it, ending the delivered history on the prior assistant row (then
 *  400s on some providers). Substitute the dropped media's alt text (or a neutral marker) instead. The
 *  label names the dropped KIND (`image`/`video`; a mixed drop says `media`) so the model's stand-in stays
 *  honest about what it didn't see. */
function droppedMediaPlaceholder(dropped: readonly DroppedMedia[]): string {
  const kinds = new Set(dropped.map((d) => d.media));
  const label = kinds.size === 1 ? (dropped[0]?.media ?? "image") : "media";
  const named = dropped.filter((d) => d.alt.length > 0).map((d) => d.alt);
  return named.length > 0 ? `[${label}: ${named.join(", ")}]` : `[${label} omitted]`;
}

/** The DISPLAY-ONLY image's wire stand-in (the ST-parity rule below): the reader keeps the real picture, the
 *  model gets a short marker in its place — it learns an image was shown without a vision part or the raw
 *  URL bytes riding the prompt. Inline (never a part boundary), so it merges with the surrounding text. */
function displayOnlyImageText(alt: string): string {
  return alt.length > 0 ? `[image: ${alt}]` : "[image]";
}

/** MAY this image span become a model-visible image part? There are exactly TWO admitted classes, and
 *  everything else is DISPLAY-ONLY: it renders in the transcript forever and never rides as an image part.
 *
 *  THE SCHEME GATE IS UNCONDITIONAL — an `external` http(s) ref NEVER rides, on any row. Those are authored
 *  bytes (a character card's greeting image, a world-info illustration, a pasted link) and riding one makes
 *  the PROVIDER fetch a third-party URL — the same tracking-pixel/exfil vector `forbidExternalMedia` exists
 *  for — for content that can change under us. Only an owned-CAS `asset:<id>` is a candidate.
 *
 *  CLASS 1 — a deliberate USER ATTACHMENT (the owner ruling, ST parity). `role` is the DELIVERED wire role,
 *  so it already covers the id-less rows (the regen/continue synthetic user turn, injections); the
 *  `userAuthored` predicate additionally rejects the SCOPED-FOLD demotion — `shape.scopeToSpeaker` re-roles
 *  another character's assistant row to a `Name: …` USER line, and those images are still character-authored
 *  (a narrator/`/imagine` post carries real `asset:` refs, so the scheme alone would let them through).
 *  Class 1 only names the candidate. Any author can spell any id, so the injected resolver
 *  (`verbs/resolve-media-ref`) still refuses an asset the room has not placed itself.
 *
 *  CLASS 2 — THE MODEL'S OWN INLINE REPLY PICTURE (§6.7), and this relaxation is PER-ASSET, never per-row.
 *  The row it admits is the very row class the old rule refused wholesale, and that refusal was not
 *  conservatism: an `/imagine` illustration post is an ASSISTANT row that carries REAL `asset:` refs today
 *  (`verbs/post-narrator-message.ts`), so "assistant rows may now carry assets" would hand the model every
 *  picture anyone in the room ever generated. The discriminator is the `message_assets` link's `origin`
 *  column — minted for exactly this (§5.3b) — and the question asked is the narrowest one the column can
 *  answer: does the link for THIS slot and THIS asset say `inline-reply`?
 *
 *  KEYED ON THE (slot, asset) PAIR for the same reason. A chat-wide id set would admit any
 *  assistant-delivered row that merely SPELLS `![x](asset:<id>)` — a world-info entry, an author's note, a
 *  card greeting, a spliced injection — and those bodies are authored text whose ids are readable straight
 *  off the transcript. The link row is the generation's own receipt; authored prose cannot forge one.
 *
 *  A row delivered as `user` is judged by class 1 ALONE even when its slot has inline-reply links: the
 *  scoped-fold demotion is precisely the case §6.7 names, and a picture that stops riding when another
 *  character's line folds into the user channel is a bounded fidelity loss, not a leak. */
function ridesAsModelMedia(span: { readonly ref: ContentImageRef }, row: WireRowFacts, inlineReply: InlineReplyAssets): boolean {
  if (span.ref.kind !== "asset") {
    return false;
  }
  if (row.role === "user") {
    return row.userAuthored;
  }
  if (row.role !== "assistant" || row.userAuthored || row.messageId === undefined) {
    return false;
  }
  return inlineReply.get(row.messageId)?.has(span.ref.assetId) === true;
}

/** THE §6.7 EXFIL FENCE'S ONE INPUT: for each canon slot, the asset ids whose `message_assets` link is
 *  stamped `inline-reply` — pictures the model emitted inside that slot's own generation. Loaded per chat by
 *  `persistence/message-asset-links.loadInlineReplyAssetIds` (the tenancy belt is its `messages` join) and handed in,
 *  because this module holds no db handle. EMPTY is the safe value: no asset rides off an assistant row. */
type InlineReplyAssets = ReadonlyMap<MessageId, ReadonlySet<AssetId>>;

const DATA_URL_PAYLOAD_RE = /^data:(?<type>[^;,]+)(?:;[^,]*)?;base64,(?<data>.*)$/s;

/** The `InlineReplyAssets` a history with no assistant-row `asset:` span needs — nobody is asked, nothing
 *  is loaded, and the predicate answers `false` for every assistant row. */
const NO_INLINE_REPLY_ASSETS: InlineReplyAssets = new Map<MessageId, ReadonlySet<AssetId>>([]);

/** A SHAPE row marked turn-scoped goes out clearing at the next user message. */
const TURN_SCOPED: WireMeta = { clearAt: "next_user_message" };

/** One dropped attachment: its alt text + which media kind the drop was (drives the per-kind warning
 *  flags and the honest placeholder label). */
interface DroppedMedia {
  readonly alt: string;
  readonly media: ResolvedMediaRef["media"];
  /** It was left out for its size, not its kind. */
  readonly oversize?: true;
}

/** The per-assembly wire environment for the span→part projection (§3.5 — the WIRE plane). */
interface WirePartsEnv {
  /** What the route does with an attachment of a media type: a withheld one drops with a warning. */
  readonly attachmentVerdict: Parameters<typeof buildWireHistory>[0]["attachmentVerdict"];
  /** An attachment that alone costs more than this drops with a warning. */
  readonly attachmentRoomTokens: Parameters<typeof buildWireHistory>[0]["attachmentRoomTokens"];
  readonly resolveImageUrl: ResolveTurnImageUrlOp;
  /** The card spans riding FULL this assembly (the M2 keep-last-X window; empty = every card stubs). */
  readonly fullCards: ReadonlySet<ContentSpan>;
  /** §6.7's per-(slot, asset) inline-reply set — see {@link ridesAsModelMedia}. */
  readonly inlineReply: InlineReplyAssets;
  readonly contentSignatures: ReadonlyMap<MessageId, ContentSignatures> | undefined;
}

/** The PER-ROW facts the projection needs (only the image arm reads them — see {@link ridesAsModelMedia}). */
interface WireRowFacts {
  /** The DELIVERED wire role. */
  readonly role: ChatHistoryMessage["role"];
  /** The row's bytes were authored by a human user: it is not a canon ASSISTANT row (an id-less shaped row —
   *  the synthetic regen/continue user turn, a spliced injection — is judged by `role` alone). */
  readonly userAuthored: boolean;
  /** The row's canon slot id, or `undefined` for a SYNTHETIC row (a spliced injection, the regen/continue
   *  turn). §6.7's inline-reply lookup is keyed on it, which is what stops an authored body that merely
   *  spells another slot's `asset:<id>` from laundering that picture onto the wire. */
  readonly messageId: MessageId | undefined;
}

/** The M2 keep-last-X window: at least the LAST X card spans across the assembly (document order) ride the wire
 *  full; older cards stub in whole chunks of X (see {@link windowed}). Deterministic PER ASSEMBLY — the same
 *  history at a given turn always yields the same set (§3.5).
 *
 *  A CARD IN A SYNTHETIC ROW IS INSTRUCTION, NOT CONTENT — it never stubs and never consumes the window.
 *  A synthetic row is id-less by construction (a spliced injection or the regen/continue user turn; canon
 *  rows always carry a `messageId` — the same discriminator {@link ridesAsModelMedia} reads two functions up).
 *  The rpg card-teach block embeds a literal `:::card` worked example, so under the old rule the default
 *  `cardKeepLastX = 0` collapsed the model's own teaching example to `[card: Crossing sign]` before it was
 *  ever sent: the one measured intervention that pins the opener's exact bytes, deleted by the wire seam on
 *  every game. Worse at `keepLastX >= 1` — the example rides the tail, so it WON the window and stubbed the
 *  model's real cards instead. Stored cards still obey the window; authored ones are not stored cards. */
function resolveFullCards(
  tokenized: readonly { readonly h: { readonly messageId?: MessageId | undefined }; readonly spans: readonly ContentSpan[] }[],
  /** ABSENT ≠ ZERO. Contributed ONLY by an rpg game's gather, so a chat with no game supplies nothing —
   *  `undefined` ⇒ NO window (every card rides whole); `0` ⇒ keep none (rpg's explicit default); `n` ⇒ last n.
   *  This used to be `?? 0` at the call site, which silently gave every non-rpg chat the strictest setting of
   *  a feature it never opted into: all its cards stubbed on every turn, with no knob to change it. */
  keepLastX: number | undefined,
): ReadonlySet<ContentSpan> {
  const full = new Set<ContentSpan>();
  const canonCards: ContentSpan[] = [];
  for (const { h, spans } of tokenized) {
    for (const span of spans) {
      if (span.kind !== "card") {
        continue;
      }
      if (h.messageId === undefined) {
        full.add(span); // authored this turn — instruction, exempt from the window
      } else {
        canonCards.push(span);
      }
    }
  }
  for (const card of windowed(canonCards, keepLastX)) {
    full.add(card);
  }
  return full;
}

interface LocatedSpan {
  readonly span: ContentSpan;
  readonly start: number;
  readonly end: number;
}

// Each panel widened to whole non-text spans: a panel's edges sit at tag boundaries, so a span it cuts is an image or a
// dice roll inside its markup, and the collapse takes it whole. Overlaps merge.
function panelRanges(content: string, located: readonly LocatedSpan[]): readonly { readonly start: number; readonly end: number }[] {
  const ranges: { start: number; end: number }[] = [];
  for (const panel of modelPanels(content)) {
    let { start, end } = panel;
    for (const piece of located) {
      if (piece.span.kind !== "text" && piece.start < end && start < piece.end) {
        start = Math.min(start, piece.start);
        end = Math.max(end, piece.end);
      }
    }
    const last = ranges.at(-1);
    if (last !== undefined && start <= last.end) {
      last.end = Math.max(last.end, end);
    } else {
      ranges.push({ start, end });
    }
  }
  return ranges;
}

/** A stored reply's spans with each model panel as an untitled card span holding its exact bytes, so the card window
 *  counts and collapses it as it does a marked card. The spans still join to `content` byte for byte. */
function panelsAsCards(content: string, spans: readonly ContentSpan[]): readonly ContentSpan[] {
  let cursor = 0;
  const located = spans.map((span): LocatedSpan => {
    const start = cursor;
    cursor += contentSpanRaw(span).length;
    return { span, start, end: cursor };
  });
  const ranges = panelRanges(content, located);
  if (ranges.length === 0) {
    return spans;
  }
  const pieces: { readonly start: number; readonly span: ContentSpan }[] = ranges.map(({ start, end }) => {
    const raw = content.slice(start, end);
    return { start, span: { kind: "card", title: null, body: raw, origin: "lenient", raw } };
  });
  for (const piece of located) {
    if (piece.span.kind === "text") {
      pieces.push(...textOutside(content, piece, ranges));
    } else if (!ranges.some((range) => range.start <= piece.start && piece.end <= range.end)) {
      pieces.push(piece);
    }
  }
  return pieces.toSorted((a, b) => a.start - b.start).map(({ span }) => span);
}

// The parts of one text span no panel covers, each its own text span.
function textOutside(
  content: string,
  { start, end }: LocatedSpan,
  ranges: readonly { readonly start: number; readonly end: number }[],
): readonly { readonly start: number; readonly span: ContentSpan }[] {
  const out: { readonly start: number; readonly span: ContentSpan }[] = [];
  let from = start;
  for (const range of ranges) {
    if (range.end > from && range.start < end) {
      if (range.start > from) {
        out.push({ start: from, span: { kind: "text", text: content.slice(from, range.start) } });
      }
      from = Math.min(range.end, end);
    }
  }
  if (from < end) {
    out.push({ start: from, span: { kind: "text", text: content.slice(from, end) } });
  }
  return out;
}

/** The stored-card slice the window keeps FULL. Absent window ⇒ all of them (a chat that never opted into
 *  the rpg budget tradeoff); `0` ⇒ none; `n` ⇒ the newest n to 2n−1 in document order.
 *
 *  STUBBING IS CHUNKED FOR THE PROMPT CACHE. A stubbed card rewrites a row above the cache breakpoint, and the
 *  provider cache is an exact prefix. Stubbing one card per new card would break the cache on every
 *  card-bearing turn; stubbing n at once, counted from the first card, breaks it once per n cards. */
function windowed(canonCards: readonly ContentSpan[], keepLastX: number | undefined): readonly ContentSpan[] {
  if (keepLastX === undefined) {
    return canonCards;
  }
  if (keepLastX === 0) {
    return [];
  }
  const overflow = Math.max(0, canonCards.length - keepLastX);
  return canonCards.slice(Math.floor(overflow / keepLastX) * keepLastX);
}

type WirePartResult = AssistantContentPart | { droppedAlt: string; droppedMedia: ResolvedMediaRef["media"]; oversize?: true } | null;
type WireClass = ContentClassPolicy["wire"];
type KindsWithWire<W extends WireClass> = {
  readonly [K in ContentSpanKind]: (typeof CONTENT_CLASS_POLICY)[K]["wire"] extends W ? K : never;
}[ContentSpanKind];
type SpanWithWire<W extends WireClass> = Extract<ContentSpan, { readonly kind: KindsWithWire<W> }>;
type WireClassHandler<W extends WireClass> = (span: SpanWithWire<W>, env: WirePartsEnv, row: WireRowFacts) => WirePartResult | Promise<WirePartResult>;
type AnyWireClassHandler = (span: ContentSpan, env: WirePartsEnv, row: WireRowFacts) => WirePartResult | Promise<WirePartResult>;

// ATTACHMENT-ONLY (owner ruling, ST parity): a non-attachment image is DISPLAY-ONLY and collapses to its short
// marker; an attachment resolves-or-drops-to-alt gated by the route's verdict on its media type (its kind must be one
// the capability states, and the route's converter must take it), then by its own cost against the room the fit has.
// The type is only known after resolve; URL preparation waits until the gate admits the resolver's answer.
async function imageWirePart(span: Extract<ContentSpan, { readonly kind: "image" }>, env: WirePartsEnv, row: WireRowFacts): Promise<WirePartResult> {
  if (!ridesAsModelMedia(span, row, env.inlineReply)) {
    // DISPLAY-ONLY, unconditionally — not a capability drop, so it never joins `droppedKinds` (the
    // `image_dropped` warning means "your model can't see the image you attached", and nagging it on
    // every turn of a chat whose greeting embeds a picture would be a lie).
    return textPart(displayOnlyImageText(span.alt));
  }
  // The resolve reads the asset's row and the room's two facts, never its bytes (only a GIF's), so the kind of a drop
  // is always the kind the attachment is, on a media-blind model too.
  const resolved = await env.resolveImageUrl(span.ref);
  if (resolved === null) {
    return { droppedAlt: span.alt, droppedMedia: "image" };
  }
  if (env.attachmentVerdict(resolved.mime) === "withheld") {
    return { droppedAlt: span.alt, droppedMedia: resolved.media };
  }
  const url = typeof resolved.url === "string" ? resolved.url : await resolved.url();
  // An attachment no fit could keep is not sent: the newest row always rides, so it would overflow every turn.
  if (url === null) {
    return { droppedAlt: span.alt, droppedMedia: resolved.media };
  }
  if (dataUrlTokens(url) > env.attachmentRoomTokens) {
    return { droppedAlt: span.alt, droppedMedia: resolved.media, oversize: true };
  }
  const assetId = span.ref.kind === "asset" ? span.ref.assetId : undefined;
  const signature =
    row.role === "assistant" && row.messageId !== undefined
      ? env.contentSignatures?.get(row.messageId)?.images.find((image) => image.assetId === assetId)?.thoughtSignature
      : undefined;
  // Only a reply's own generated picture carries a signature, so every other kind finds none.
  return mediaPart({ kind: resolved.media, url, mediaType: resolved.mime }, signature);
}

/** The WIRE plane (§3.5): one handler per `wire` class of {@link CONTENT_CLASS_POLICY}, the table that picks
 *  each span kind's class. Each handler's span type derives from the table, so moving a kind to another class
 *  fails to build until that class's handler accepts the span. An image's `drop` is wider than its runtime
 *  behavior: only a deliberate attachment is a resolve-or-drop candidate, and every other image rides as its
 *  display-only marker. */
const WIRE_CLASS_HANDLERS: { readonly [W in WireClass]: WireClassHandler<W> } = {
  // The stored bytes: hidden and directive bytes ride so the model remembers its own lie and the true event.
  full: (span) => {
    const raw = contentSpanRaw(span);
    return raw.length > 0 ? textPart(raw) : null;
  },
  // The reader keeps the rich card forever; the model gets the deterministic stub outside the M2 keep-last-X window.
  stub: (span, env) => textPart(env.fullCards.has(span) ? span.raw : cardWireStub(span.title)),
  // A CYOA fence must not re-pile unselected options into context on later turns.
  drop: (span, env, row) => (span.kind === "image" ? imageWirePart(span, env, row) : null),
};

function wireClassOf(span: ContentSpan): WireClass {
  return CONTENT_CLASS_POLICY[span.kind].wire;
}

/** One span → its wire part through its policy row's wire class. The cast is the one spot the table's per-kind
 *  narrowing is lost to a dynamic key lookup; each handler stays narrowed via {@link SpanWithWire}. */
function spanToWirePart(span: ContentSpan, env: WirePartsEnv, row: WireRowFacts): Promise<WirePartResult> {
  const handler = WIRE_CLASS_HANDLERS[wireClassOf(span)] as AnyWireClassHandler;
  return Promise.resolve(handler(span, env, row));
}

/** Which spans convert to NOTHING, answered before the conversion runs, because SHAPE judges a system row's slot
 *  by the rows the wire will deliver. It reads the same wire class as {@link spanToWirePart}: an empty `full` span
 *  and a non-image `drop` span convert to nothing; a stub and an image always leave a part. */
function spanConvertsToNothing(span: ContentSpan): boolean {
  const wire = wireClassOf(span);
  if (wire === "full") {
    return contentSpanRaw(span).length === 0;
  }
  return wire === "drop" && span.kind !== "image";
}

/** A shaped row body that converts to an empty wire row, so {@link dropEmptyWireRows} removes it. SHAPE reads
 *  this to skip such a row when it judges a system row's neighbours (`assembly/shape` deliverSystemRows). */
export function convertsToEmptyWireRow(content: string): boolean {
  return tokenizeContent(content, { committed: true }).every(spanConvertsToNothing);
}

/** Projects a row's spans into provider content-parts. Adjacent text parts MERGE, so a body whose spans all
 *  ride as text (the common no-image case — hidden tags and all) stays ONE text part, byte-identical to the
 *  pre-registry wire for every wire=full class. */
async function toContentParts(
  spans: readonly ContentSpan[],
  env: WirePartsEnv,
  row: WireRowFacts,
): Promise<{ parts: AssistantContentPart[]; droppedKinds: ReadonlySet<DroppedAttachment>; source: ResolvedSpanParts }> {
  const resolved = await Promise.all(spans.map((span) => spanToWirePart(span, env, row)));
  return { ...joinedParts(resolved), source: { spans, resolved } };
}

interface ResolvedSpanParts {
  readonly spans: readonly ContentSpan[];
  readonly resolved: readonly WirePartResult[];
}

function joinedParts(resolved: readonly WirePartResult[]): { parts: AssistantContentPart[]; droppedKinds: ReadonlySet<DroppedAttachment> } {
  const parts: AssistantContentPart[] = [];
  let mergeBlocked = false;
  const droppedMedia: DroppedMedia[] = [];
  for (const r of resolved) {
    if (r === null) {
      continue;
    }
    if ("droppedAlt" in r) {
      // A drop is a part BOUNDARY (the pre-registry wire shape): text on either side of a dropped image
      // stays two parts — only text that was truly adjacent in the body merges.
      mergeBlocked = true;
      droppedMedia.push({ alt: r.droppedAlt, media: r.droppedMedia, ...(r.oversize === true ? { oversize: true } : {}) });
      continue;
    }
    const prev = parts.at(-1);
    if (!mergeBlocked && r.type === "text" && prev !== undefined && prev.type === "text") {
      parts[parts.length - 1] = textPart(prev.text + r.text);
      continue;
    }
    mergeBlocked = false;
    parts.push(r);
  }
  if (parts.length === 0) {
    // Only substitute a placeholder when a drop emptied the row; a genuinely empty body keeps its empty text part.
    parts.push(textPart(droppedMedia.length > 0 ? droppedMediaPlaceholder(droppedMedia) : ""));
  }
  return { parts, droppedKinds: new Set(droppedMedia.map((d): DroppedAttachment => (d.oversize === true ? "oversize" : d.media))) };
}

/** One row of SHAPE's output — derived from `shapeTurn`, never re-spelled, so the fit and the conversion
 *  both consume exactly what SHAPE produced (`fitHistory` takes the same rows). */
type ShapedHistoryRow = ReturnType<ChatAssemblyOps["shapeTurn"]>["history"][number];

/** One shaped row after the WIRE conversion: the provider row itself, the string the FIT prices it by, and
 *  the per-row media verdicts. `costRow` re-states the row's canon identity because the fit reads it (the
 *  irreducible-tail anchor + the context-boundary id), and carries the WIRE text as its `content`. */
interface WireRow {
  readonly row: ChatHistoryMessage;
  readonly prefixRows?: readonly ChatHistoryMessage[];
  readonly costRow: ShapedHistoryRow & { readonly extraTokens?: number; readonly passageTokens?: number; readonly attachmentTokens?: number };
  /** Why this row's attachments were dropped: each kind the route does not take, or `oversize`. */
  readonly droppedKinds: ReadonlySet<DroppedAttachment>;
}

/** THE `conversation` CARRY MATERIALIZATION (§8.8) — a prior turn's own thinking put back on its assistant
 *  row, in the order the provider streamed it, AHEAD of everything else the row carries.
 *
 *  ORDER IS NOT COSMETIC: Anthropic requires the `thinking` block at the head of an assistant turn, and the
 *  wire converters emit parts in array order, so a signed block behind the prose is not the turn the model
 *  signed. Tool-bearing rows materialize each depth
 *  separately below, so its thinking stays ahead of that depth's prose and tool calls.
 *
 *  ONLY ASSISTANT ROWS, and only rows that already carry something: a row whose body converted to nothing is
 *  about to be dropped (`dropEmptyWireRows`), and prepending thinking to it would resurrect a row the model
 *  never wrote as an assistant turn made of pure thinking — which every converter refuses. */
function carryReasoningParts(
  parts: readonly AssistantContentPart[],
  stored: readonly ChatReasoningPart[] | undefined,
  replay: ReasoningReplayMode,
): readonly AssistantContentPart[] {
  const carried = reasoningPartsFor(stored ?? [], replay);
  if (carried.length === 0 || isEmptyPartList(parts)) {
    return parts;
  }
  return [...carried.map(reasoningPart), ...parts];
}

/** A prior turn's provider-executed tool items put back on its assistant row, behind its thinking and ahead of its
 *  prose: the order the provider streamed them. Every route gets them; the turns planner strips them on a route that
 *  takes none and says so (`planItemReplay` in `packages/inference/src/plan/turns.ts`). Same empty-row rule as
 *  {@link carryReasoningParts}. */
function carryProviderItems(parts: readonly AssistantContentPart[], stored: readonly ProviderExecutedItem[] | undefined): readonly AssistantContentPart[] {
  if (stored === undefined || stored.length === 0 || isEmptyPartList(parts)) {
    return parts;
  }
  return [...stored.map(providerItemPart), ...parts];
}

/** The wire text a row costs the model — prose, reasoning, and replayed tool payloads.
 *  A resolved image/video part carries a URL or a data payload the token estimator cannot price and the
 *  provider does not charge as prompt text, so it contributes ZERO here; what it replaced (a multi-KB
 *  `![alt](orb://…)` blob, or a card body collapsed to `[card: Title]`) is gone by construction because
 *  this reads the CONVERTED parts, not the shaped body.
 *
 *  A REPLAYED `reasoning` part (§8.8) DOES count: unlike a media URL its prose is real prompt bytes the
 *  provider bills, so a `conversation` carry that the fit priced at zero would silently overflow the window
 *  it was fitted to. Its opaque provenance (an Anthropic signature, an encrypted-reasoning blob) is not
 *  priceable from here and is not estimated — absence over a fabricated number, the same posture as the
 *  economics fields. */
// The bytes and base type a data URL carries; a URL that holds no data (an external picture) carries none.
function dataUrlPayload(url: string): { readonly mediaType: string; readonly bytes: Uint8Array } | null {
  const match = DATA_URL_PAYLOAD_RE.exec(url);
  const mediaType = match?.groups?.["type"];
  const data = match?.groups?.["data"];
  return mediaType === undefined || data === undefined ? null : { mediaType: mediaType.toLowerCase(), bytes: Buffer.from(data, "base64") };
}

function dataUrlTokens(url: string): number {
  const payload = dataUrlPayload(url);
  return payload === null ? 0 : attachmentTokens(payload.mediaType, payload.bytes);
}

// What a row's attachments cost: each file part's own payload, priced by its type.
function rowAttachmentTokens(parts: readonly AssistantContentPart[]): number {
  return parts.reduce((sum, part) => {
    if (part.type !== "file" || part.data.type !== "data") {
      return sum;
    }
    const { data } = part.data;
    const bytes = typeof data === "string" ? Buffer.from(data, "base64") : data;
    return sum + attachmentTokens(part.mediaType.split(";", 1)[0]?.trim().toLowerCase() ?? "", bytes);
  }, 0);
}

function wireCostText(parts: readonly AssistantContentPart[]): string {
  return parts.flatMap(wirePartCost).join("");
}

// A tool call costs the arguments the converter re-serializes from its `input`, which is what the provider bills.
function wirePartCost(p: AssistantContentPart): readonly string[] {
  switch (p.type) {
    case "text":
    case "reasoning":
      return [p.text];
    case "tool-call":
      return [p.toolName, p.toolCallId, JSON.stringify(p.input)];
    case "tool-result":
      return [p.toolCallId, toolResultText(p)];
    case "file":
    case "reasoning-file":
    case "custom":
      return [];
    default: {
      const exhausted: never = p;
      throw new Error(`unhandled content part ${JSON.stringify(exhausted)}`);
    }
  }
}

/** The wire text one built row costs: a system row's string, a tool row's results, every other row's parts. */
function rowCostText(row: ChatHistoryMessage): string {
  switch (row.role) {
    case "system":
      return row.content;
    case "tool":
      return row.content.flatMap((part) => (part.type === "tool-result" ? [part.toolCallId, toolResultText(part)] : [])).join("");
    case "user":
    case "assistant":
      return wireCostText(row.content);
    default: {
      const exhausted: never = row;
      throw new Error(`unhandled history row ${JSON.stringify(exhausted)}`);
    }
  }
}

/** What a shaped row states besides its role and parts. */
type RowFacts = Pick<ChatHistoryMessage, "name" | "wireMeta" | "toolExchange" | "turnCue">;

function isUserPart(part: AssistantContentPart): part is UserContentPart {
  return part.type === "text" || part.type === "file";
}

/** A converted row's parts as the SDK message of its role. A system row's text is its string, and a user row keeps the
 *  parts a user message carries: the reasoning a fold re-roled to `user` never rides as the user speaking. */
function historyRow(role: ShapedHistoryRow["role"], parts: readonly AssistantContentPart[], facts: RowFacts): ChatHistoryMessage {
  switch (role) {
    case "system":
      return { ...facts, role, content: parts.map((part) => (part.type === "text" ? part.text : "")).join("") };
    case "user":
      return { ...facts, role, content: parts.filter(isUserPart) };
    case "assistant":
      return { ...facts, role, content: [...parts] };
    default: {
      const exhausted: never = role;
      throw new Error(`unhandled history role ${JSON.stringify(exhausted)}`);
    }
  }
}

function replayableToolCalls(records: readonly ToolCallRecord[] | undefined): readonly ToolCallRecord[] {
  return (records ?? []).filter((record) => record.result !== null && record.replayHistory !== false && record.hidden !== true && record.deleted !== true);
}

/** Tool-bearing canon rows stay separate until conversion materializes their exchange. */
export function replayToolMessageIds(canon: readonly MessageView[], toolsOk: boolean): ReadonlySet<MessageId> {
  return new Set(
    toolsOk
      ? canon
          .filter((message) => message.role === "assistant" && !message.excludedFromPrompt && replayableToolCalls(message.toolCalls).length > 0)
          .map((message) => message.id)
      : [],
  );
}

function replayToolRows(
  row: { readonly role: ShapedHistoryRow["role"]; readonly facts: RowFacts; readonly parts: readonly AssistantContentPart[] },
  records: readonly ToolCallRecord[],
  options: {
    readonly canonical: string;
    readonly shapedContent: string;
    readonly source: ResolvedSpanParts;
    readonly signatures: ContentSignatures | undefined;
    readonly allRecords: readonly ToolCallRecord[];
    readonly carryToolReasoning: boolean;
    readonly reasoningReplay: ReasoningReplayMode;
    /** The message's stored provider-executed items, read off the store rather than the row's parts: a row with no
     *  prose of its own never had them carried. */
    readonly providerItems: readonly ProviderExecutedItem[];
  },
): ChatHistoryMessage[] {
  const { canonical, signatures, shapedContent, source } = options;
  const thinking = row.parts.filter((part) => part.type === "reasoning");
  const origin = shapedContent.indexOf(canonical);
  const exact = canonical.length > 0 && origin !== -1;
  const groups = Map.groupBy(records, (record, index) => `${record.turnId ?? "legacy"}:${record.exchangeOrdinal ?? record.callOrdinal ?? index}`);
  const output: ChatHistoryMessage[] = [];
  const placed = new Set<ProviderExecutedItem>();
  let consumed = 0;
  for (const batch of groups.values()) {
    const replayed = replayToolBatch(row, batch, { ...options, origin, exact, start: consumed });
    // The provider ran a depth's tools before the model called ours in that depth, so they open its exchange frame.
    const [first] = batch;
    const ran = options.providerItems.filter(
      (item) =>
        item.turnId !== undefined && item.turnId === first?.turnId && item.exchangeOrdinal !== undefined && item.exchangeOrdinal === first.exchangeOrdinal,
    );
    for (const item of ran) {
      placed.add(item);
    }
    pushToolCallFrame(output, row, afterLeadingReasoning(replayed.parts, ran.map(providerItemPart)));
    output.push(...batch.map((record) => toolResultRow(record, { materialized: true })));
    consumed = replayed.end;
  }
  // The answering depth's items, and any stored without a place, ride ahead of the closing prose.
  const closing = options.providerItems.filter((item) => !placed.has(item)).map(providerItemPart);
  const remaining = replayTextSignatures(
    joinedParts(resolvedBetween(source, consumed, shapedContent.length)).parts,
    row.role === "assistant" ? signatures : undefined,
  );
  if (!isEmptyPartList(remaining) && remaining.length > 0) {
    output.push(historyRow(row.role, [...thinking, ...closing, ...remaining], row.facts));
  } else {
    appendToLastFrame(output, closing);
  }
  return output;
}

// With no closing prose, the answering depth's items join the last exchange frame rather than open a row of their own.
function appendToLastFrame(output: ChatHistoryMessage[], parts: readonly AssistantContentPart[]): void {
  const at = output.findLastIndex((message) => message.role === "assistant");
  const frame = output[at];
  if (parts.length > 0 && frame?.role === "assistant") {
    output[at] = { ...frame, content: [...frame.content, ...parts] };
  }
}

function replayToolBatch(
  row: Parameters<typeof replayToolRows>[0],
  batch: readonly ToolCallRecord[],
  options: Parameters<typeof replayToolRows>[2] & { readonly origin: number; readonly exact: boolean; readonly start: number },
): { readonly parts: readonly AssistantContentPart[]; readonly end: number } {
  const { signatures, allRecords, source } = options;
  const parts: AssistantContentPart[] = options.carryToolReasoning
    ? reasoningPartsFor(toolProvenance(batch[0], signatures, allRecords)?.reasoningParts ?? [], options.reasoningReplay).map(reasoningPart)
    : [];
  const proseSignatures = row.role === "assistant" ? signatures : undefined;
  let consumed = options.start;
  for (const record of batch) {
    const offset = canonicalToolOffset(record.textOffset, options);
    parts.push(...replayProseBetween(source, consumed, offset, proseSignatures), toolCallPart(record, toolProvenance(record, signatures, allRecords)));
    consumed = offset;
  }
  const boundary = batch[0]?.exchangeTextEnd;
  const end = row.role === "assistant" && options.exact && boundary !== undefined ? canonicalToolOffset(boundary, options) : consumed;
  parts.push(...replayProseBetween(source, consumed, end, proseSignatures));
  return { parts, end };
}

function canonicalToolOffset(offset: number | undefined, options: { readonly exact: boolean; readonly origin: number; readonly canonical: string }): number {
  return options.exact && offset !== undefined ? options.origin + Math.min(options.canonical.length, offset) : 0;
}

/** In-turn replay uses original provider parts, before CAS storage or canonical image encoding. */
export function receivedToolExchangeMessages(input: {
  readonly content: string;
  readonly reasoning: readonly ChatReasoningPart[];
  readonly calls: readonly ToolCallInput[];
  readonly records: readonly ToolCallRecord[];
  readonly economics: TurnEconomics | null;
}): ChatHistoryMessage[] {
  const images = input.economics?.replyImages ?? [];
  const events = [
    ...images.flatMap((image, index) => {
      const part = generatedReplyImagePart(image);
      return part === null ? [] : [{ part, at: image.atChars ?? input.content.length, ordinal: image.partOrdinal ?? index }];
    }),
    ...input.calls.map((call, index) => ({
      part: toolCallPart(call, call),
      at: call.atChars ?? input.content.length,
      ordinal: call.partOrdinal ?? images.length + index,
    })),
  ].toSorted((a, b) => a.ordinal - b.ordinal);
  // This depth's own provider-executed items ride the next depth's request behind its thinking, as they ran.
  const parts: AssistantContentPart[] = [...input.reasoning.map(reasoningPart), ...(input.economics?.providerItems ?? []).map(providerItemPart)];
  const signatures: ContentSignatures = { text: [...(input.economics?.textSignatures ?? [])], images: [] };
  let cursor = 0;
  for (const event of events) {
    parts.push(...receivedProse(input.content.slice(cursor, event.at), signatures), event.part);
    cursor = event.at;
  }
  parts.push(...receivedProse(input.content.slice(cursor), signatures));
  return [{ role: "assistant", toolExchange: true, content: parts }, ...input.records.map((record) => toolResultRow(record, { materialized: true }))];
}

/** The history of the next tool-recursion request: `history` with the tool `exchange` after it. A system note that
 *  ends `history` stays at the end when the exchange would leave it inside the history on a route that folds a note
 *  there, so the role floor changes nothing on the recursion request. Where the route takes the note inside the
 *  history, the exchange follows it as sent. */
export function appendToolExchange(
  history: readonly ChatHistoryMessage[],
  exchange: readonly ChatHistoryMessage[],
  facts: SystemRowFacts,
): ChatHistoryMessage[] {
  const noteAt = history.findLastIndex((row) => row.role !== "system") + 1;
  const appended = [...history, ...exchange];
  const verdicts = systemRowFolds(
    appended.map((row) => ({ role: row.role, live: row.role !== "system" || row.content.trim().length > 0 })),
    facts,
  );
  return verdicts.slice(noteAt, history.length).some((verdict) => verdict !== null)
    ? [...history.slice(0, noteAt), ...exchange, ...history.slice(noteAt)]
    : appended;
}

function receivedProse(text: string, signatures: ContentSignatures): readonly AssistantContentPart[] {
  return text.length === 0 ? [] : replayTextSignatures([textPart(text)], signatures);
}

function generatedReplyImagePart(image: GeneratedImage): AssistantContentPart | null {
  const url = image.url ?? (image.mediaType !== undefined ? `data:${image.mediaType};base64,${image.base64}` : undefined);
  return url === undefined ? null : mediaPart({ kind: "image", url }, image.thoughtSignature);
}

function resolvedBetween(source: ResolvedSpanParts, from: number, to: number): readonly WirePartResult[] {
  let cursor = 0;
  return source.spans.flatMap((span, index): readonly WirePartResult[] => {
    const start = cursor;
    cursor += contentSpanRaw(span).length;
    const part = source.resolved[index] ?? null;
    if (part !== null && "type" in part && part.type === "text" && part.text === contentSpanRaw(span)) {
      const text = part.text.slice(Math.max(0, from - start), Math.min(part.text.length, to - start));
      return start < to && cursor > from && text.length > 0 ? [textPart(text)] : [];
    }
    return start >= from && start < to ? [part] : [];
  });
}

function replayProseBetween(source: ResolvedSpanParts, from: number, to: number, signatures: ContentSignatures | undefined): readonly AssistantContentPart[] {
  const parts = replayTextSignatures(joinedParts(resolvedBetween(source, from, to)).parts, signatures);
  return isEmptyPartList(parts) ? [] : parts;
}

function afterLeadingReasoning(parts: readonly AssistantContentPart[], inserted: readonly AssistantContentPart[]): readonly AssistantContentPart[] {
  const lead = parts.findIndex((part) => part.type !== "reasoning");
  const at = lead === -1 ? parts.length : lead;
  return [...parts.slice(0, at), ...inserted, ...parts.slice(at)];
}

function pushToolCallFrame(output: ChatHistoryMessage[], row: Parameters<typeof replayToolRows>[0], parts: readonly AssistantContentPart[]): void {
  if (row.role === "assistant") {
    // The stored row's own prose stays counted (SHAPE saw it); the frame materialized here does not.
    output.push(historyRow("assistant", parts, { ...row.facts, toolExchange: true }));
    return;
  }
  const prose = parts.filter((part) => part.type !== "tool-call" && part.type !== "reasoning");
  if (prose.length > 0) {
    output.push(historyRow(row.role, prose, row.facts));
  }
  output.push({ role: "assistant", toolExchange: true, content: parts.filter((part) => part.type === "tool-call") });
}

/** Old provenance has no ordinal. Bind it by full occurrence order only when that order is complete. */
function toolProvenance(
  record: ToolCallRecord | undefined,
  signatures: ContentSignatures | undefined,
  allRecords: readonly ToolCallRecord[],
): NonNullable<ContentSignatures["tools"]>[number] | undefined {
  if (record === undefined) {
    return;
  }
  const candidates = signatures?.tools?.filter((item) => item.toolCallId === record.toolCallId && item.turnId === record.turnId) ?? [];
  const exact = candidates.find((item) => item.callOrdinal !== undefined && item.callOrdinal === record.callOrdinal);
  if (exact !== undefined) {
    return exact;
  }
  const occurrences = allRecords.filter((item) => item.toolCallId === record.toolCallId && item.turnId === record.turnId);
  const legacy = candidates.filter((item) => item.callOrdinal === undefined);
  return legacy.length === occurrences.length ? legacy[occurrences.indexOf(record)] : undefined;
}

/** The fit's cost rule and fitter, the `assembly/` entries a caller hands in. */
type HistoryFitOps = Pick<ChatAssemblyOps, "fitHistory" | "historyTurnTokens">;

// The row as projected, beside the role, facts and parts a tool replay rebuilds it from.
interface ProjectedRow {
  readonly wire: WireRow;
  readonly converted: Parameters<typeof replayToolRows>[0];
}

function withToolReplay(
  { wire, converted }: ProjectedRow,
  h: ShapedHistoryRow,
  env: Parameters<typeof buildWireHistory>[0],
  source: ResolvedSpanParts,
): WireRow {
  const stored = h.messageId === undefined ? undefined : env.canon.find((message) => message.id === h.messageId);
  const records = env.toolsOk === true && stored?.role === "assistant" ? replayableToolCalls(stored.toolCalls) : [];
  if (records.length === 0) {
    return wire;
  }
  const signatures = h.messageId === undefined ? undefined : env.contentSignaturesByMessage?.get(h.messageId);
  const replay = replayToolRows(converted, records, {
    canonical: stored?.content ?? "",
    shapedContent: h.content,
    source,
    signatures,
    allRecords: stored?.toolCalls ?? [],
    carryToolReasoning: env.carryToolReasoning === true && h.role === "assistant",
    reasoningReplay: env.reasoningReplay,
    providerItems: h.role === "assistant" && h.messageId !== undefined ? (env.providerItemsByMessage.get(h.messageId) ?? []) : [],
  });
  const content = replay.map(rowCostText).join("");

  return {
    ...wire,
    row: replay.at(-1) ?? wire.row,
    prefixRows: replay.slice(0, -1),
    costRow: { ...wire.costRow, content, extraTokens: extraFrameTokens(env.fit, replay, content) },
  };
}

function extraFrameTokens(fit: HistoryFitOps, frames: readonly ChatHistoryMessage[], content: string): number {
  return frames.reduce((sum, frame) => sum + fit.historyTurnTokens({ content: rowCostText(frame) }), 0) - fit.historyTurnTokens({ content });
}

/** The REQUEST-step history build: tokenize each shaped row ONCE, resolve the keep-last-X card window over
 *  the whole assembly, then project every row through the ONE span→part seam (§3.5).
 *
 *  THIS RUNS BEFORE THE FIT. It used to run after, which meant the token fitter priced bytes the
 *  provider never sees: it charged the full multi-KB body of every stored card that the very next step
 *  collapsed to `[card: Title]`, and charged every choices block that the next step DROPPED — so a
 *  card-heavy chat evicted useful older turns to make room for content it was about to delete, and
 *  `fitUsedTokens` (the managed-compaction trigger) overstated the real request. Converting first costs one
 *  extra media resolve for rows the fit then drops — rare, since only a deliberate user ATTACHMENT resolves
 *  anything — and buys a fit and a boundary that describe the actual wire.
 *
 *  The card window MOVED with the conversion: it used to be resolved over the FITTED tail (this ran after
 *  the fit), and it is now resolved over the WHOLE shaped assembly. That is not a behaviour change, and the
 *  reason is worth stating because it is the thing that makes the reorder safe — the window is the newest
 *  cards in DOCUMENT ORDER, and the fit only ever removes OLDER rows, so every card it could remove was
 *  already outside the window (a stub-zone card). The extra entries the window may now hold belong to rows
 *  the fit drops, and a dropped row's spans are never projected. */
export async function buildWireHistory(
  /** The per-assembly inputs the conversion needs, spelled INLINE (an exported shape declared in
   *  `substrate/` breaks §7.4 — a domain type home is `contract/`), and identical on both
   *  callers: the turn reads them off `RunTurnPipelineArgs`, the previews off `PreviewInputs` + the chat ctx. */
  env: {
    readonly fit: HistoryFitOps;
    readonly toolsOk?: boolean;
    readonly carryToolReasoning?: boolean;
    /** What the route's model takes back of its own thinking (`reasoningReplayOf`): the gate every carried part passes,
     *  so plain thinking stored on one route never reaches a route that replays only signed thinking. */
    readonly reasoningReplay: ReasoningReplayMode;
    /** The route's verdict on an attachment's media type (`turnAttachmentVerdict`, asked of the route the turn is sent on): which attachments resolve into parts. */
    readonly attachmentVerdict: (mediaType: string) => AttachmentVerdict;
    /** The most tokens the fit can give the history (`historyRoomTokens`): an attachment that alone costs more drops. */
    readonly attachmentRoomTokens: number;
    readonly resolveImageUrl: ResolveTurnImageUrlOp;
    /** The M2 keep-last-X card window. ABSENT ≠ ZERO — see {@link resolveFullCards}; contributed only by an
     *  rpg game's gather, so a chat with no game passes `undefined` (no window) on BOTH paths. */
    readonly cardKeepLastX: number | undefined;
    /** The loaded canon — read ONLY for the assistant-authored set below (the §8.8 carry's own source is
     *  `reasoningByMessage`, not this list). */
    readonly canon: readonly MessageView[];
    /** §8.8's `conversation` CARRY SOURCE: each canon slot's persisted replayable thinking, keyed by slot id.
     *  Supplied ONLY on that rung (the caller resolves it through `resolveCarryReasoning`, the one policy
     *  home, and passes an EMPTY map otherwise) — `tool-chain` carries inside the ACTIVE chain, which is the
     *  engine's in-turn loop and never reaches the persisted history. A map rather than a `MessageView` field
     *  because these blobs are host-side replay material that must not cross to a client. */
    readonly reasoningByMessage: ReadonlyMap<MessageId, readonly ChatReasoningPart[]>;
    /** Each canon slot's stored provider-executed tool items, keyed by slot id. Host-side replay material, like
     *  {@link reasoningByMessage}. */
    readonly providerItemsByMessage: ReadonlyMap<MessageId, readonly ProviderExecutedItem[]>;
    readonly contentSignaturesByMessage?: ReadonlyMap<MessageId, ContentSignatures> | undefined;
    /** §6.7's INLINE-REPLY ORIGIN SET, LAZY — awaited at most ONCE per build, and only when some
     *  assistant-delivered row actually carries an `asset:` span. A history with no model-emitted picture
     *  (every history today, and every history on a text-only model forever) performs NO read, the same
     *  posture the §8.8 carry takes. Both callers close it over their own chat id; the query is the ONE home
     *  (`persistence/message-asset-links.loadInlineReplyAssetIds`) so the fence cannot be re-derived differently on the
     *  turn path and the preview path. */
    readonly loadInlineReplyAssetIds: LoadInlineReplyAssetIdsOp;
  },
  shapedHistory: readonly ShapedHistoryRow[],
): Promise<WireRow[]> {
  // The canon rows a SHAPE fold may have re-roled to `user` (`scopeToSpeaker` stamps another character's
  // assistant line as `Name: …`) — their images stay character-authored, so they never count as attachments.
  const assistantMessageIds = new Set(env.canon.filter((m) => m.role === "assistant").map((m) => m.id));
  // In a game, a stored reply's model panels join the card window (see the header); with no window they stay text.
  const panelsWindowed = (h: ShapedHistoryRow): boolean => env.cardKeepLastX !== undefined && h.messageId !== undefined && assistantMessageIds.has(h.messageId);
  // COMMITTED canon (the shaped history is stored rows, never the in-flight stream), so an unterminated
  // card closes at EOF and STUBS like any other card instead of riding the wire as a multi-KB raw blob.
  const tokenized = shapedHistory.map((h) => {
    const spans = tokenizeContent(h.content, { committed: true });
    return { h, spans: panelsWindowed(h) ? panelsAsCards(h.content, spans) : spans };
  });
  // The §6.7 origin read is DEMAND-DRIVEN: only an assistant-delivered row bearing an `asset:` span can ever
  // reach class 2 of `ridesAsModelMedia`, so a history without one asks nothing and pays nothing. The probe
  // is deliberately WIDER than the predicate (it ignores `userAuthored`, which needs the canon fold below):
  // over-loading costs one indexed query, under-loading would silently drop a real picture.
  const mayCarryInlineReply = tokenized.some(({ h, spans }) => h.role === "assistant" && spans.some((s) => s.kind === "image" && s.ref.kind === "asset"));
  const partsEnv: WirePartsEnv = {
    attachmentVerdict: env.attachmentVerdict,
    attachmentRoomTokens: env.attachmentRoomTokens,
    resolveImageUrl: env.resolveImageUrl,
    fullCards: resolveFullCards(tokenized, env.cardKeepLastX),
    inlineReply: mayCarryInlineReply ? await env.loadInlineReplyAssetIds() : NO_INLINE_REPLY_ASSETS,
    contentSignatures: env.contentSignaturesByMessage,
  };
  return await Promise.all(
    tokenized.map(async ({ h, spans }): Promise<WireRow> => {
      const userAuthored = h.messageId === undefined || !assistantMessageIds.has(h.messageId);
      const { parts: bodyParts, droppedKinds, source } = await toContentParts(spans, partsEnv, { role: h.role, userAuthored, messageId: h.messageId });
      // A SHAPE fold may have re-roled a character's assistant line to `user` (`scopeToSpeaker`); its thinking
      // must not ride back on a row the wire will deliver as the user speaking.
      const signedParts =
        h.role === "assistant" && h.messageId !== undefined ? replayTextSignatures(bodyParts, env.contentSignaturesByMessage?.get(h.messageId)) : bodyParts;
      const parts =
        h.role === "assistant" && h.messageId !== undefined
          ? carryReasoningParts(
              carryProviderItems(signedParts, env.providerItemsByMessage.get(h.messageId)),
              env.reasoningByMessage.get(h.messageId),
              env.reasoningReplay,
            )
          : signedParts;
      const facts = shapedRowFacts(h);
      const row = historyRow(h.role, parts, facts);
      return withToolReplay({ wire: { row, costRow: costRowOf(h, parts), droppedKinds }, converted: { role: h.role, facts, parts } }, h, env, source);
    }),
  );
}

// What a shaped row states besides its role and parts: its wire name, a system cue's clear point, and the turn's own
// cue, which the cache depth skips.
function shapedRowFacts(h: ShapedHistoryRow): RowFacts {
  return {
    ...(h.name === undefined ? {} : { name: h.name }),
    ...(h.turnScoped === true ? { wireMeta: TURN_SCOPED } : {}),
    ...(h.turnCue === true ? { turnCue: true } : {}),
  };
}

// The row the fit prices: the wire text, the canon identity, and the cue flag the breakpoint shift counts with.
function costRowOf(h: ShapedHistoryRow, parts: readonly AssistantContentPart[]): WireRow["costRow"] {
  const attachmentCost = rowAttachmentTokens(parts);
  return {
    role: h.role,
    content: wireCostText(parts),
    ...(h.name === undefined ? {} : { name: h.name }),
    messageId: h.messageId,
    ...(h.turnCue === true ? { turnCue: true } : {}),
    ...(attachmentCost === 0 ? {} : { attachmentTokens: attachmentCost }),
  };
}

/** A converted row that carries NOTHING for the provider: one empty text part, which is what
 *  `toContentParts` emits when every span was `wire:"drop"`ped and no media drop left a placeholder. */
function isEmptyWireRow(wire: WireRow): boolean {
  return (wire.prefixRows?.length ?? 0) === 0 && isEmptyRow(wire.row);
}

// A system row converts to its string, so its empty form is the empty string.
function isEmptyRow(row: ChatHistoryMessage): boolean {
  switch (row.role) {
    case "system":
      return row.content.length === 0;
    case "user":
    case "assistant":
      return isEmptyPartList(row.content);
    case "tool":
      return false;
    default: {
      const exhausted: never = row;
      throw new Error(`unhandled history row ${JSON.stringify(exhausted)}`);
    }
  }
}

/** The part-list half of {@link isEmptyWireRow}, so the §8.8 carry can ask the same question BEFORE the row
 *  exists (it must not resurrect a would-be-dropped row as a turn made of pure thinking). */
function isEmptyPartList(parts: readonly AssistantContentPart[]): boolean {
  return parts.length === 1 && parts[0]?.type === "text" && parts[0].text.length === 0;
}

/** Drop the rows that converted to nothing.
 *
 *  A CHOICES-ONLY canon row is the reachable case: the `choices` handler returns `null` for every span
 *  (the CYOA fence — unselected options must not re-pile into context), `toContentParts` skips nulls, and
 *  with no dropped media to placeholder the row falls through to `{type:"text", text:""}`. Providers reject
 *  empty messages, and shipping one contradicts the fence's own intent to remove the block entirely.
 *
 *  THE FINAL ROW IS NEVER DROPPED. It is the turn's own tail — the user's message, the regen/continue
 *  synthetic, or the assistant prefill — and its POSITION is load-bearing to every wire (`acceptsAssistantPrefill`,
 *  the continuation nudge, the cache breakpoint's offset-from-end). An empty tail is a different defect and
 *  silently deleting it would hide it. */
export function dropEmptyWireRows(
  built: readonly WireRow[],
  cacheBreakpointFromEnd: number | undefined,
): { kept: WireRow[]; cacheBreakpointFromEnd: number | null } {
  const lastIdx = built.length - 1;
  const keeps = built.map((wire, i) => i === lastIdx || !isEmptyWireRow(wire));
  const kept = built.filter((_, i) => keeps[i] === true);
  return { kept, cacheBreakpointFromEnd: shiftBreakpoint(cacheBreakpointFromEnd, built, keeps, kept) };
}

/** The new-chat marker SHAPE placed, derived from `shapeTurn` like {@link ShapedHistoryRow}. */
type NewChatMarker = ReturnType<ChatAssemblyOps["shapeTurn"]>["newChatMarker"];

/** Place SHAPE's new-chat marker at the head of the rows the history fit KEPT, as its own user row: the role-floor step
 *  or the wire makes it one message with a user row after it. A row added at the head leaves every cache depth below
 *  it unchanged: depths count from the end. */
function withNewChatMarkerAtHead(kept: readonly WireRow[], marker: NonNullable<NewChatMarker>): WireRow[] {
  const row: ChatHistoryMessage = { role: "user", content: [textPart(marker.content)] };
  return [{ row, costRow: { role: "user", content: marker.content, messageId: undefined }, droppedKinds: new Set<DroppedAttachment>() }, ...kept];
}

type MeasurePassage = (text: string) => Promise<number>;

/** Only the failed endpoint lookup triggers estimate fallback. Conversion and shape errors still surface. */
class PassageCountUnavailable extends Error {}

function turnPassageCounter(counter: PassageCounter<AbortSignal>, signal: AbortSignal): MeasurePassage {
  const costs = new Map<string, number>();
  return async (text) => {
    if (text === "") {
      return 0;
    }
    const known = costs.get(text);
    if (known !== undefined) {
      return known;
    }
    try {
      const { tokens } = await counter.count(text, signal);
      costs.set(text, tokens);
      return tokens;
    } catch (cause) {
      signal.throwIfAborted();
      throw new PassageCountUnavailable("The connection could not count prompt passages.", { cause });
    }
  };
}

/** Tool replay is atomic for trimming, but each emitted provider message pays its own framing overhead. */
async function measuredRows(fit: HistoryFitOps, rows: WireRow[], measure: MeasurePassage | undefined): Promise<WireRow[]> {
  if (measure === undefined) {
    return rows;
  }
  const result: WireRow[] = [];
  for (const wire of rows) {
    const frames = [...(wire.prefixRows ?? []), wire.row];
    let passageTokens = 0;
    for (const frame of frames) {
      passageTokens += await measure(rowCostText(frame));
    }
    const extraTokens = (frames.length - 1) * fit.historyTurnTokens({ content: "" });
    result.push({ ...wire, costRow: { ...wire.costRow, passageTokens, extraTokens } });
  }
  return result;
}

/** THE FIT over the converted rows — the one home both the turn pipeline and the read previews call, so the wire
 *  and the preview keep the same rows and report the same cost. The fit drops the OLDEST rows, and the new-chat
 *  marker is the oldest row, so a trimmed history reserves the marker's own row before it trims and then places
 *  the marker at the head of what it kept (`kept`, the rows the wire sends; `fitted.history`, their cost rows).
 *  `fitted.usedTokens` prices the rows as delivered, marker included. */
async function fitWireHistory(
  converted: readonly WireRow[],
  {
    fit,
    budget,
    marker,
    measure,
  }: {
    readonly fit: HistoryFitOps;
    readonly budget: Parameters<ChatAssemblyOps["fitHistory"]>[1];
    readonly marker: NewChatMarker;
    readonly measure: MeasurePassage | undefined;
  },
): Promise<{ readonly fitted: ReturnType<ChatAssemblyOps["fitHistory"]>; readonly kept: WireRow[] }> {
  const fitted = fit.fitHistory(wireCostRows(converted), budget);
  if (marker === null || fitted.droppedCount === 0) {
    return { fitted, kept: converted.slice(fitted.droppedCount) };
  }
  const reserve = fit.historyTurnTokens({ content: marker.content, ...(measure === undefined ? {} : { passageTokens: await measure(marker.content) }) });
  const trimmed = fit.fitHistory(wireCostRows(converted), { ...budget, systemTokens: budget.systemTokens + reserve });
  const kept = await measuredRows(fit, withNewChatMarkerAtHead(converted.slice(trimmed.droppedCount), marker), measure);
  const history = wireCostRows(kept);
  return { fitted: { ...trimmed, history, usedTokens: history.reduce((sum, row) => sum + fit.historyTurnTokens(row), 0) }, kept };
}

/** The stored rows SHAPE takes, derived from `toShapeCanon` like {@link ShapedHistoryRow}. */
type ShapeCanonRows = ReturnType<ChatAssemblyOps["toShapeCanon"]>;

interface ShapedFit {
  readonly shaped: ReturnType<ChatAssemblyOps["shapeTurn"]>;
  readonly fitted: ReturnType<ChatAssemblyOps["fitHistory"]>;
  readonly kept: WireRow[];
  /** What every delivered row costs before the fit drops any. */
  readonly deliveredTokens: number;
}

function costOf(fit: HistoryFitOps, rows: readonly ShapedHistoryRow[]): number {
  return rows.reduce((sum, row) => sum + fit.historyTurnTokens(row), 0);
}

// How far system + kept history overruns the room the fit packs them into. Zero when they fit or nothing bounds them.
function overrun(fitted: ReturnType<ChatAssemblyOps["fitHistory"]>, budget: Parameters<ChatAssemblyOps["fitHistory"]>[1]): number {
  return fitted.ceilingTokens === null ? 0 : Math.max(0, budget.systemTokens + fitted.usedTokens - fitted.ceilingTokens);
}

// Whether SHAPE's squash joined stored rows into the newest id-bearing delivered row. A squashed row carries its run's
// first stored id, so a non-empty stored row after that id has no delivered row of its own: it rode in the tail.
function tailSquashesStoredRows(canon: ShapeCanonRows, history: readonly ShapedHistoryRow[]): boolean {
  const tailId = history.findLast((row) => row.messageId !== undefined)?.messageId;
  const at = canon.findIndex((row) => row.messageId !== undefined && row.messageId === tailId);
  return at !== -1 && canon.slice(at + 1).some((row) => row.content.trim().length > 0);
}

/** SHAPE → CONVERT → FIT over the stored rows, the one sequence the turn pipeline and the read previews both run.
 *
 *  @remarks The post-shape fit can only drop whole delivered rows older than the newest id-bearing one. A merging
 *  level on a wire that does not keep stored rows apart joins a same-role run into ONE row, so a run larger than the
 *  room becomes an irreducible tail and the request overruns the window. Only then, when the overrunning tail is such
 *  a squash, are the oldest STORED rows trimmed before SHAPE, by the fit's own rule (same estimator over the converted
 *  rows, same room, same chunk grid, the newest row kept), with the room lowered by what SHAPE adds over the rows it
 *  was handed; SHAPE then shapes the survivors as the turn's level says, and that result is taken only when it fits.
 *  Every other request, including one that overruns for another reason (a lone oversized row, stored rows kept
 *  apart, level `none`), runs SHAPE once and is returned as the post-shape fit left it, so its wire bytes, its cut and
 *  its cache prefix are what they were without the pre-trim. After a pre-trim the dropped count is the stored rows
 *  before the first one kept, which the boundary names. */
interface ShapeFitArgs {
  readonly fit: HistoryFitOps;
  readonly canon: ShapeCanonRows;
  readonly shape: (canon: ShapeCanonRows) => ReturnType<ChatAssemblyOps["shapeTurn"]>;
  readonly convert: (history: readonly ShapedHistoryRow[]) => Promise<WireRow[]>;
  readonly budget: Parameters<ChatAssemblyOps["fitHistory"]>[1];
  readonly passage: { readonly counter: PassageCounter<AbortSignal>; readonly system: readonly string[]; readonly signal: AbortSignal };
}

type PassageFitNotice = "context_tokenizer_trimmed" | "context_tokenizer_unavailable";

/** The rows' own estimate, which the fit uses whenever the counter did not measure. */
const ESTIMATE = "quad-chars" satisfies TokenCountMechanism;

/** Unsupported servers use the same estimate. A real endpoint prices text only; opaque media and the provider's own chat template are not tokenized. */
export async function shapeConvertFit(args: ShapeFitArgs): Promise<
  Omit<ShapedFit, "deliveredTokens"> & {
    readonly fitBudget: ShapeFitArgs["budget"];
    readonly notice: PassageFitNotice | null;
    readonly exceedsHardWindow: boolean;
    /** How the fit's numbers were produced: the counter's mechanism when it measured them, the estimate otherwise. */
    readonly countMechanism: TokenCountMechanism;
  }
> {
  const window = args.budget.windowTokens;
  const { counter } = args.passage;
  if (counter.mechanism === ESTIMATE || window === undefined || !Number.isFinite(window)) {
    return { ...(await fitShapedRows(args)), fitBudget: args.budget, notice: null, exceedsHardWindow: false, countMechanism: ESTIMATE };
  }
  const measure = turnPassageCounter(counter, args.passage.signal);
  try {
    let systemTokens = 0;
    for (const passage of args.passage.system) {
      systemTokens += await measure(passage);
    }
    const fitBudget = { ...args.budget, systemTokens };
    const measured = await fitShapedRows({ ...args, budget: fitBudget }, measure);
    return {
      ...measured,
      fitBudget,
      notice: measured.fitted.droppedCount > 0 ? "context_tokenizer_trimmed" : null,
      exceedsHardWindow: systemTokens + measured.fitted.usedTokens + fitBudget.reserveOutputTokens > window,
      countMechanism: counter.mechanism,
    };
  } catch (error) {
    if (!(error instanceof PassageCountUnavailable)) {
      throw error;
    }
    return {
      ...(await fitShapedRows(args)),
      fitBudget: args.budget,
      notice: "context_tokenizer_unavailable",
      exceedsHardWindow: false,
      countMechanism: ESTIMATE,
    };
  }
}

async function fitShapedRows(args: ShapeFitArgs, measure?: MeasurePassage): Promise<Omit<ShapedFit, "deliveredTokens">> {
  const run = async (canon: ShapeCanonRows): Promise<ShapedFit> => {
    const shaped = args.shape(canon);
    const converted = await measuredRows(args.fit, await args.convert(shaped.history), measure);
    return {
      shaped,
      ...(await fitWireHistory(converted, { fit: args.fit, budget: args.budget, marker: shaped.newChatMarker, measure })),
      deliveredTokens: costOf(args.fit, wireCostRows(converted)),
    };
  };
  const whole = await run(args.canon);
  if (overrun(whole.fitted, args.budget) === 0 || !tailSquashesStoredRows(args.canon, whole.shaped.history)) {
    return whole;
  }
  const stored = wireCostRows(
    await measuredRows(args.fit, await args.convert(args.canon.map((row) => ({ role: row.role, content: row.content, messageId: row.messageId }))), measure),
  );
  let attempt = whole;
  let trimmed = 0;
  // Each pass either cuts deeper or stops: a cut no deeper than the last means the stored rows already fit with
  // SHAPE's cost added, so the attempt fits, or the cut reached the newest row, which is never dropped.
  while (overrun(attempt.fitted, args.budget) > 0) {
    const shapingTokens = attempt.deliveredTokens - costOf(args.fit, stored.slice(trimmed));
    const cut = args.fit.fitHistory(stored, { ...args.budget, systemTokens: args.budget.systemTokens + shapingTokens }).droppedCount;
    if (cut <= trimmed) {
      break;
    }
    trimmed = cut;
    attempt = await run(args.canon.slice(cut));
  }
  // A trim that still overruns (the system prompt or one oversized row is the overrun) changes bytes for nothing.
  if (trimmed === 0 || overrun(attempt.fitted, args.budget) > 0) {
    return whole;
  }
  const { fitted } = attempt;
  const earliestKeptMessageId = fitted.earliestKeptMessageId ?? fitted.history.find((row) => row.messageId !== undefined)?.messageId ?? null;
  // Counted in stored rows: a synthetic row the post-shape fit dropped (a new-chat marker SHAPE could no longer merge
  // into the survivors' head) is not a message the turn left out.
  const keptFrom = args.canon.findIndex((row) => row.messageId !== undefined && row.messageId === earliestKeptMessageId);
  return {
    ...attempt,
    fitted: { ...fitted, droppedCount: keptFrom === -1 ? trimmed + fitted.droppedCount : keptFrom, earliestKeptMessageId },
  };
}

/** Re-anchor the §8 cache breakpoint after a MID-ARRAY drop.
 *
 *  The breakpoint is a DEPTH in role groups from the end (`@orb/inference` `rowIndexAtCacheDepth`, the counter
 *  SHAPE and the runner share). The fit's front-trim leaves it alone for free; a drop from anywhere else can
 *  merge two role groups (an emptied assistant row between two user rows) or remove the pinned row itself, so
 *  the depth is resolved to the row it pins, that row is carried across the drop (or the nearest kept row above
 *  it, when the drop took it), and the depth is recomputed on the kept rows. `null` ⇒ nothing is left to pin —
 *  `shape.ts` refuses that same case, so it resolves to NO breakpoint rather than to a placement nobody
 *  measured. */
function shiftBreakpoint(
  cacheBreakpointFromEnd: number | undefined,
  before: readonly WireRow[],
  keeps: readonly boolean[],
  kept: readonly WireRow[],
): number | null {
  if (cacheBreakpointFromEnd === undefined) {
    return null;
  }
  const pinned = rowIndexAtCacheDepth(
    before.map((wire) => wire.costRow),
    cacheBreakpointFromEnd,
  );
  if (pinned === undefined) {
    return null;
  }
  const keptAtOrAbove = keeps.slice(0, pinned + 1).filter(Boolean).length - 1;
  const shifted = cacheDepthCovering(
    kept.flatMap((wire) => [...(wire.prefixRows ?? []), wire.row]),
    kept.slice(0, keptAtOrAbove + 1).reduce((sum, wire) => sum + 1 + (wire.prefixRows?.length ?? 0), 0) - 1,
  );
  // Depth 0 is a real pin: the covering depth never reaches past the pinned row, so depth 0 means only system rows
  // (transparent to the depth) follow it, the shape a turn-scoped cue after a committed user row leaves.
  return shifted ?? null;
}

// The ROWS THE FIT PRICES — the single spelling of the fit's input. Both callers hand
//  `fitHistory` exactly this: the turn pipeline, whose `droppedCount` then slices the kept wire rows back
//  out of the same array, and the read verb's previews, which read only the boundary + the numbers. Spelling
//  it once is the point of the ticket: a second `.map(w => w.costRow)` on the read side is how the two
//  paths silently disagreed about what a card-heavy history costs.
function wireCostRows(converted: readonly WireRow[]): ShapedHistoryRow[] {
  return converted.map((w) => w.costRow);
}

/** Signed boundaries must cover a complete canonical text run; edits cannot acquire a signature by substring. */
function replayTextSignatures(parts: readonly AssistantContentPart[], signatures: ContentSignatures | undefined): readonly AssistantContentPart[] {
  if (signatures === undefined) {
    return parts;
  }
  return parts.flatMap((part): readonly AssistantContentPart[] => {
    if (part.type !== "text") {
      return [part];
    }
    const matched = matchingRun(part.text, signatures.text);
    if (matched === undefined) {
      return [part];
    }
    const text = matched.map((item) => item.text).join("");
    const start = part.text.indexOf(text);
    const before = part.text.slice(0, start);
    const after = part.text.slice(start + text.length);
    return [
      ...(before.length === 0 ? [] : [textPart(before)]),
      ...matched.map((item) => textPart(item.text, item.thoughtSignature)),
      ...(after.length === 0 ? [] : [textPart(after)]),
    ];
  });
}

function matchingRun(content: string, parts: ContentSignatures["text"]): ContentSignatures["text"] | undefined {
  const matches: ContentSignatures["text"][] = [];
  for (let start = 0; start < parts.length; start += 1) {
    let joined = "";
    for (let end = start; end < parts.length; end += 1) {
      joined += parts[end]?.text ?? "";
      if (joined.length > content.length) {
        break;
      }
      if (joined.length > 0 && joined.trim() === content.trim() && content.includes(joined)) {
        matches.push(parts.slice(start, end + 1));
      }
    }
  }
  return matches.length === 1 ? matches[0] : undefined;
}
