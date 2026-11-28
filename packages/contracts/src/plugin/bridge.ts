// @orb/contracts/plugin/bridge — the domain↔infra op-bridge WIRE. `infra/plugin-host` cannot import
// a domain (plugin-no-ambient) and the domain never imports `#infra`, so the shape the membrane's host functions
// call across that seam has its ONE home here in the cake — below both. `domain/plugin` BUILDS a `PluginBridge`
// (adapting `PluginHostOps` per-installer: closing global-vars over the installer, mapping worldInfo/imagery to
// the membrane's arg/result shapes) and gates the chat authority UPSTREAM; `infra/plugin-host` consumes it
// authority-blind — every function receives an ALREADY-ADMITTED `ChatId` (the domain's invocation-chat-context
// admission did the `can(installer,"read"/"host",chat)` check). Infra therefore never sees a Principal or roster.

import type { AssetId, CharacterId, ChatId, DocumentId, SandboxWireId, WorldBookId } from "@orb/kit/ids";
import type { VarOp } from "@orb/kit/macro";
import type { VariablePrecondition, VariableWriteResult } from "#chat";
import type { GenerateImageActionArgs } from "#imagery";
import type { PluginNotificationRecipient } from "#notifications";
import type {
  PluginAssetView,
  PluginCardDataMatch,
  PluginCharacterView,
  PluginMessageView,
  PluginQuietOptions,
  PluginSearchHit,
  PluginWorldBookView,
  PluginWorldEntryUpsert,
  PluginWorldEntryView,
} from "./host-v1.ts";
import type { PluginSuggestedAct } from "./suggestion.ts";
import type { PluginToastLevel } from "./ui.ts";

/** Isomorphic invocation liveness crossing the contracts cake. `AbortSignal` itself is a DOM/server type and
 *  cannot live in `@orb/contracts`; infra adapts its controller to this subscription seam, and the server-side
 *  bridge re-mints an AbortSignal only at the provider door that accepts one. */
export interface PluginInvocationLiveness {
  readonly aborted: boolean;
  /** Subscribe to cancellation. If the invocation is already aborted, the listener runs synchronously. */
  readonly onAbort: (listener: () => void) => () => void;
}

/** The JSON-shaped, authority-agnostic op bridge the membrane calls. Chat-scoped fns take an admitted
 *  `ChatId`; global-vars is pre-scoped to the installer by the domain builder. Exposes the composable set:
 *  chat.read / chat.variables.write / global_vars + the two host-gated writers worldInfo + imagery (the domain
 *  builder closes each over the installer — worldInfo maps the guest entry onto the shared `upsertEntries`
 *  writer, imagery onto the `{assetId}` front door). The write ceiling (host authority) is enforced UPSTREAM in
 *  the membrane via `InvocationChat.canWrite`; the bridge only ever receives already-admitted ids. */
export interface PluginBridge {
  readonly chat: {
    readonly listMessages: (chatId: ChatId, limit: number | undefined, liveness?: PluginInvocationLiveness) => Promise<readonly PluginMessageView[]>;
    readonly getVariables: (chatId: ChatId, liveness?: PluginInvocationLiveness) => Promise<Record<string, string>>;
    /** The invocation chat's present CHARACTER roster (`chat.listCharacters`, chat.read). The membrane
     *  passes the ALREADY-ADMITTED `chatId`; the domain builder resolves the installer's viewer visibility
     *  (membership) before the read and short-circuits a non-member to `[]` (the `listMessages` viewer choke), so
     *  a plugin sees only the roster of a room it is in. Reduced to id/name/avatar — never a co-participant's full
     *  card. */
    readonly listCharacters: (chatId: ChatId, liveness?: PluginInvocationLiveness) => Promise<readonly PluginCharacterView[]>;
    /** The room's variable write, with the OPTIONAL compare-and-set. The membrane parses the guest's
     *  preconditions before they reach here; the domain applies the ops only while every one still holds and
     *  answers `stale` (with the live values) otherwise, having written nothing. */
    readonly applyVariableOps: (
      chatId: ChatId,
      ops: readonly VarOp[],
      expect?: readonly VariablePrecondition[],
      liveness?: PluginInvocationLiveness,
    ) => Promise<VariableWriteResult>;
    /** Request an autonomous turn (`chat.requestTurn`, turn.trigger — SPEND). The membrane passes the
     *  ALREADY-ADMITTED `chatId` (the invocation-chat-context ran `can(installer,"host",chat)` → `canWrite`),
     *  the CHILD cascade depth to stamp (already-incremented; the domain seam refuses past the hard cap), and the
     *  guest-supplied speaker/guided hints. The FUNDER is closed over by the domain builder (the installer —
     *  NEVER infra/guest-supplied); chat's `requestTurn` resolves the funding box from the room host, gates the
     *  funder's membership (leak-free NOT_FOUND), and runs the D17 by-proxy consent + per-member budget belts —
     *  so infra stays authority-blind. */
    readonly requestTurn: (
      chatId: ChatId,
      automationDepth: number,
      p: { readonly speakerCharacterId?: SandboxWireId<CharacterId>; readonly guided?: string },
      liveness?: PluginInvocationLiveness,
    ) => Promise<void>;
  };
  readonly worldInfo: {
    /** List the books ATTACHED to the invocation chat (`worldInfo.listBooks`, worldinfo.read). The
     *  membrane passes the ALREADY-ADMITTED `chatId`; the domain builder resolves the installer's Principal and
     *  reads world-info's own member-gated attachment front door (`listForChat`), so a non-member/kicked caller
     *  gets `[]` and a plugin sees only THIS room's lore. Reduced to `{id, name}`. */
    readonly listBooks: (chatId: ChatId, liveness?: PluginInvocationLiveness) => Promise<readonly PluginWorldBookView[]>;
    /** List the entries of one attached book (`worldInfo.listEntries`, worldinfo.read). The membrane
     *  passes the ADMITTED `chatId` + the guest-supplied `bookId`; the domain builder gates the book on ATTACHMENT
     *  to this chat (the write path's own `isBookAttachedToChat`) before reading its entries, so a `bookId` not
     *  attached to this room — even one the installer owns in another chat — resolves to `[]`, leak-free. */
    readonly listEntries: (chatId: ChatId, bookId: SandboxWireId<WorldBookId>, liveness?: PluginInvocationLiveness) => Promise<readonly PluginWorldEntryView[]>;
    /** Upsert one ATTACHED-book entry (`worldInfo.upsertEntry`). The entry carries its own guest-supplied
     *  `bookId`, so the ADMITTED `chatId` rides along as the domain's consent anchor: the
     *  capability is "grant + host + book-attached-to-chat + the 64-entry cap", and only the domain can answer
     *  the last two. Without the chatId the bridge could not express the attachment gate at all — a plugin
     *  invoked in chat X could write into any book its installer owns, including books attached only to chat Y.
     *  The domain builder also resolves the installer's Principal (so a cross-owner book write is refused by
     *  the shared writer's ownership gate) and NEUTRALIZES macros in the guest content. `automationDepth` is the
     *  CHILD cascade depth the write stamps on `wiEntryAttached` (invocation depth + 1, as `requestTurn`'s). */
    readonly upsertEntry: (chatId: ChatId, automationDepth: number, entry: PluginWorldEntryUpsert, liveness?: PluginInvocationLiveness) => Promise<void>;
  };
  readonly imagery: {
    /** SPEND-classed generation (`imagery.generatePicture`); returns the primary image's asset id. The
     *  domain builder closes over the installer for connection + spend attribution. `automationDepth` is the CHILD
     *  depth each new picture's `asset.created` carries (invocation depth + 1, as `requestTurn`'s). */
    readonly generatePicture: (
      chatId: ChatId,
      automationDepth: number,
      args: GenerateImageActionArgs,
      liveness: PluginInvocationLiveness,
    ) => Promise<{
      readonly assetId: SandboxWireId<AssetId>;
    }>;
  };
  readonly variables: {
    readonly get: (key: string, liveness?: PluginInvocationLiveness) => Promise<string | null>;
    readonly set: (key: string, value: string, liveness?: PluginInvocationLiveness) => Promise<void>;
    readonly delete: (key: string, liveness?: PluginInvocationLiveness) => Promise<void>;
  };
  /** Read one asset from the installer's OWN CAS (`assets.read`, assets.read). The
   *  membrane passes ONLY the guest-supplied `assetId`; the domain builder closes the INSTALLER over the op and
   *  reads through the assets domain's OWNER-GATED front door (`readOwnedAssetBytes`), so a guest names an id but
   *  can only ever read its own. A foreign/absent id is the leak-free `null` (indistinguishable — no existence
   *  oracle), and an owned asset over the read cap returns metadata with `dataBase64: null`. Authority-agnostic
   *  like every bridge op — infra holds no principal or CAS. */
  readonly assets: {
    readonly read: (assetId: SandboxWireId<AssetId>, liveness?: PluginInvocationLiveness) => Promise<PluginAssetView | null>;
    /** Write ALREADY-FETCHED-AND-VALIDATED image bytes into the installer's OWN CAS and return the assetId
     *  (`net.fetchAsset`, capability `net.fetch_asset`). Infra PERFORMS the fetch +
     *  the SSRF egress wall + the remote-image guard (all live in `infra/network`, which a domain may not
     *  import), then hands the domain ONLY the validated bytes + the SNIFFED mime (never the remote
     *  Content-Type); the domain builder closes the INSTALLER over the store so the asset lands owner-scoped (a
     *  guest names no owner). The bytes cross the infra→domain seam but NEVER the guest realm — the guest
     *  receives an assetId string only. Authority-agnostic like every bridge op — infra holds no principal.
     *  `automationDepth` is the CHILD depth the stored asset's `asset.created` carries. */
    readonly storeFetched: (
      bytes: Uint8Array,
      mime: string,
      automationDepth: number,
      liveness?: PluginInvocationLiveness,
    ) => Promise<{
      readonly assetId: SandboxWireId<AssetId>;
    }>;
  };
  /** Semantic document search over the installer's OWN indexed corpus (`search.documents`, search.query).
   *  The membrane passes ONLY the guest-supplied query text + the (host-clamped) limit; the domain builder
   *  closes the INSTALLER's ownerId over the search scope, so a guest searches no other owner's library. Returns
   *  ranked reduced hits. Query embedding may use the installer's hosted, paid provider; the domain bridge
   *  claims a per-plugin hourly slot before the search op. Authority-agnostic like every bridge op — infra
   *  holds no principal. */
  readonly search: {
    readonly documents: (queryText: string, limit: number | undefined, liveness: PluginInvocationLiveness) => Promise<readonly PluginSearchHit[]>;
  };
  /** The plugin-PRIVATE KV (`storage.*`). Distinct from `variables` (the installing USER's namespace,
   *  shared with macros/CEL): `storage` is per plugin × installing owner (the `plugin_kv` plane). The domain
   *  builder closes each op over the concrete `pluginId` + installer, so a cross-plugin (or cross-owner) read is
   *  structurally impossible — the guest supplies ONLY the key/prefix. The value/key-size + 256-key caps are
   *  enforced host-side by the domain op. */
  readonly storage: {
    readonly get: (key: string, liveness?: PluginInvocationLiveness) => Promise<string | null>;
    readonly set: (key: string, value: string, liveness?: PluginInvocationLiveness) => Promise<void>;
    readonly delete: (key: string, liveness?: PluginInvocationLiveness) => Promise<void>;
    readonly list: (prefix: string | undefined, liveness?: PluginInvocationLiveness) => Promise<readonly string[]>;
    /** The ATOMIC write: apply `next` only while the key still holds `expected` (`null` = absent).
     *  ONE statement at the persistence layer — the predicate rides the write, so nothing can interleave —
     *  which is the only thing a guest can build a lost-update-free counter on. `current` is the post-state
     *  value (advisory on a refusal: the caller's next `expected`). */
    readonly compareAndSet: (
      key: string,
      expected: string | null,
      next: string,
      liveness?: PluginInvocationLiveness,
    ) => Promise<{ applied: boolean; current: string | null }>;
  };
  /** Post a durable `automation-notice` to the chat's PARTICIPANTS (`notifications.post`). The membrane passes
   *  the ALREADY-ADMITTED `chatId` + the guest recipient
   *  selector + the (host-capped) message; the domain builder closes over the `pluginId` (the notice source) +
   *  installer, resolves the recipient set DOMAIN-side (host = the installer; all_members = the present human
   *  roster — a plugin can never notify a non-participant), and emits through the SAME durable inbox path a
   *  `post_notification` arm uses. The selector is the PLUGIN SUBSET of the recipient axis — the
   *  actor-excluding member needs a triggering fact this call does not have
   *  (`PLUGIN_NOTIFICATION_RECIPIENTS`). */
  readonly notifications: {
    readonly post: (chatId: ChatId, recipient: PluginNotificationRecipient, message: string, liveness?: PluginInvocationLiveness) => Promise<void>;
  };
  /** ONE bounded non-canon generation on the INSTALLER's own resolved `summarize`-role connection
   *  (`llm.quiet`, SPEND). The domain builder closes the installer over it — a guest supplies ONLY the prompt
   *  text and can never name a funder, a connection, a model, or a chat. It also claims the plugin's HOURLY
   *  quiet-call floor before spending (the check-and-claim is inside the builder, before the first await, for
   *  the same reason the notify floor's is: the membrane admits up to 32 concurrent host calls per instance,
   *  so a check that awaited before recording would let a burst straight through the gap). Returns raw text;
   *  the guest never sees cost (cost VISIBILITY rides the stats domain off the generation itself). */
  readonly llm: {
    /** `opts` is the structured-output widening travelling as inert JSON-safe data: a RAW
     *  structured-output schema the DOMAIN lifts + projects (a guest can never hand a wire an unprojected
     *  schema — D79) and asset ids the DOMAIN resolves to bytes under the INSTALLER's own ownership gate.
     *  Infra performs neither resolution: it holds no principal and no CAS, which is exactly why both arms
     *  cross as ids/blobs rather than as anything live. */
    readonly quiet: (prompt: string, opts: PluginQuietOptions | undefined, liveness: PluginInvocationLiveness) => Promise<{ readonly text: string }>;
  };
  /** POSTURE 2 — stash `act` as a SUGGESTION for the ADMITTED chat's host to confirm, instead of performing
   *  it. Called by the membrane on the arm with no standing authority: the installer holds the
   *  grant but not host authority on this chat (`InvocationChat.canWrite === false`).
   *
   *  THE MEMBRANE STAYS AUTHORITY-BLIND. It decides "no standing authority" from the `canWrite` the DOMAIN
   *  already resolved and hands the act down; it does not mint an id, render the question, know the plugin's
   *  name, or touch the S4 store — all of which are domain state it holds none of. The domain builder closes
   *  the plugin identity + installer over this, so a guest can no more name whose ask this is than it can
   *  name a funder.
   *
   *  It resolves when the ASK IS STORED, never when the act happens — the membrane converts that into the
   *  typed `PluginSuggestedError` the guest sees, because "your act became a question" is a different
   *  outcome from both "done" and "refused" and a guest that cannot tell them apart will do the wrong next
   *  thing. It REJECTS only if the ask itself could not be raised. */
  readonly suggest: (chatId: ChatId, act: PluginSuggestedAct, liveness?: PluginInvocationLiveness) => Promise<void>;
  /** CHECK-AND-CLAIM one `net.fetch` egress slot for this plugin's hourly floor; THROWS when the plugin is
   *  over its ceiling. Synchronous and atomic for the same reason `NotifyFloor.admit` is.
   *
   *  WHY THE ADMISSION IS A BRIDGE MEMBER WHILE THE FETCH IS NOT: `safeFetch` is the audited SSRF guard and it
   *  lives in `infra/network` — a domain may not import it, so infra must keep PERFORMING the fetch. But the
   *  belt is per-INSTALLED-PLUGIN state, which infra cannot key (it holds no `pluginId` and is authority-blind
   *  by construction). So the domain hands the admission down as a closure, exactly as it hands `netHosts`
   *  down as data, and infra calls it without knowing whose budget it just spent.
   *
   *  WHAT IT CLOSES: `safeFetch`
   *  bounds each REQUEST — deadline, byte cap, redirect budget — and the manifest bounds the target SET, but
   *  nothing bounded the RATE. A plugin subscribing to `messageCommitted` egresses once per committed message,
   *  forever; the ≤32-in-flight cap is a concurrency bound and says nothing about how many calls per hour.
   *  The belt is on the RESOURCE (egress), not on the amplifier (event delivery): a delivery-side belt would
   *  miss the identical egress reachable from a tool handler or a D50 transform, while throttling legitimate
   *  non-egress work. */
  readonly admitEgress: () => void;
  /** CHECK-AND-CLAIM one `net.fetchAsset` slot for this plugin's OWN hourly floor (the belt split).
   *  The asset arm has its own belt rather than riding `admitEgress` because the two channels
   *  price differently: `net.fetch` carries a POST body OUT (the D46 exfil channel the tight ceiling is
   *  for), while `fetchAsset` is GET-only to the manifest allowlist and its product lands in the
   *  installer's OWN CAS — its honest cost is an art GRID's (a fresh browse page is ~30 covers), which a
   *  belt priced for text egress starved. Same closure mechanics as `admitEgress`; THROWS over ceiling. */
  readonly admitAssetEgress: () => void;
  /** CHECK that the installer still stands: REJECTS when the installer's account is disabled (a departed member
   *  stands as one). The app-side dispatch awaits it before every host call that reaches the installer's
   *  rooms, data, connections, credentials or egress, so a guest that was already running when its installer was
   *  disabled spends nothing on that account. Same closure mechanics as `admitEgress`: infra calls it without
   *  knowing whose standing it checked. */
  readonly admitInstaller: () => Promise<void>;
  /** Surface transient quick-reply chips into the admitted chat (`surfaceQuickReply`; the automation-bus
   *  `quickReplySurfaced` event). Host-authority gated UPSTREAM in the membrane (same write ceiling as
   *  the plugin's other chat writes) via `InvocationChat.canWrite`. The domain builder closes over the `pluginId`
   *  (stamped as the emit `source`) + the injected bus sink (`publishAutomationEvent`, composed UP — infra never
   *  imports transport). Transient (no row): the chips are ephemeral display strings. */
  readonly surfaceQuickReply: (
    chatId: ChatId,
    choices: readonly { readonly label: string; readonly sendText: string }[],
    liveness?: PluginInvocationLiveness,
  ) => Promise<void>;
  /** Publish a UI surface's STATE (`host.ui.setState`, capability ui.surface). The
   *  membrane passes the guest-named `surfaceId` + the whole replacement state as JSON-safe data; the domain
   *  builder closes over the `pluginId` + installer, writes the per-`(pluginId, surfaceId)` in-memory state row
   *  (the suggestion-store precedent — respawn wipes; durable state is the plugin's own `storage.kv` job) and
   *  emits the per-user freshness poke (`pluginSurfaceStateChanged`) so the installer's own client refetches.
   *
   *  `chatId` is the ROOM DIMENSION: `null` ⇒ the plugin-wide row every room shares; a chat id ⇒ the
   *  per-room row a room-anchored surface reads. It arrives ALREADY ADMITTED, like every other chat-scoped
   *  bridge op — the membrane resolved the guest's opaque `ChatHandle` against the invocation's one admitted
   *  token before calling, so infra stays authority-blind and a guest can never name a room it was not admitted
   *  to. Authority-agnostic like every bridge op — infra holds no pluginId or Principal. */
  readonly ui: {
    readonly setState: (surfaceId: string, state: Record<string, unknown>, chatId: ChatId | null, liveness?: PluginInvocationLiveness) => Promise<void>;
    /** Stash a host-mediated TOAST for this plugin (`host.ui.toast`). The domain builder closes over
     *  the `pluginId` + the plugin's DISPLAY NAME (the attribution prefix — a guest can no more name whose toast
     *  this is than it can name a funder) and applies the per-plugin rate floor + the length cap before the item
     *  reaches the bounded outbox. THROWS when the floor refuses, so a flooding guest is told rather than
     *  silently swallowed. Infra stays authority-blind: it holds no pluginId, no name, and no outbox. */
    readonly toast: (level: PluginToastLevel, message: string, liveness?: PluginInvocationLiveness) => Promise<void>;
    /** Stash an OPEN-DIALOG ask for one of this plugin's own registered `dialog` surfaces (`host.ui.openDialog`).
     *  Resolves when the ask is recorded; the DOMAIN resolves the id against the resident instance
     *  when the outbox drains onto a client round-trip, so an id naming no registered dialog costs nothing and a
     *  cross-plugin open is not expressible (the outbox is keyed by the plugin the guest is). */
    readonly openDialog: (surfaceId: string, liveness?: PluginInvocationLiveness) => Promise<void>;
  };
  /** Ingest a text document into the installer's OWN databank (`host.databank.ingest`, capability
   *  `databank.ingest`). The domain builder closes the INSTALLER over the op
   *  (owner-scoped by construction — a guest names only the document), writes canon through databank's
   *  `createFromText` and returns the new document id. NO chat scope + NO host authority, the `storage`/`llm`
   *  posture: a library write is the installer's own reach, not room state. Authority-agnostic like every bridge
   *  op — infra holds no principal. */
  readonly databank: {
    readonly ingest: (
      doc: { readonly name: string; readonly text: string },
      liveness: PluginInvocationLiveness,
    ) => Promise<{
      readonly documentId: SandboxWireId<DocumentId>;
    }>;
  };
  /** Ingest a V2/V3 character card object into the installer's OWN library (`host.character.ingest`, capability
   *  `character.ingest`). The domain builder closes the installer over the op,
   *  serializes the guest card to JSON bytes and runs the SAME `importCharacter` funnel a file upload takes (the
   *  ContentChanged-emitting path — the indexer auto-runs), returning the new character id + whether it was
   *  freshly created (a byte-identical re-ingest deduplicates). Same owner-scoped, no-chat, no-host posture as
   *  `databank.ingest`. Each op's `automationDepth` is the CHILD depth the import's `character.updated` and
   *  `asset.created` carry: the invocation's own depth + 1, which a chat-less invocation has too. */
  readonly character: {
    readonly ingest: (
      card: Record<string, unknown>,
      automationDepth: number,
      liveness?: PluginInvocationLiveness,
    ) => Promise<{
      readonly characterId: SandboxWireId<CharacterId>;
      readonly created: boolean;
    }>;
    /** Ingest a character from a PNG ASSET in the installer's OWN CAS (`host.character.ingestAsset`, capability
     *  `character.ingest`). The membrane passes ONLY the guest-supplied `assetId`;
     *  the domain builder closes the installer over the op, reads the PNG bytes through the assets domain's
     *  OWNER-GATED front door (a foreign/absent id rejects leak-free), and runs the SAME `importCharacter` funnel
     *  a file upload takes — which parses the card chunk AND CAS-stores the embedded avatar, so the character
     *  arrives WITH its art. Same owner-scoped, no-chat, no-host posture as `ingest`; rides its SAME grant (the
     *  reach is identical, only the input form differs). Returns the new character id + whether it was freshly
     *  created (a byte-identical re-ingest deduplicates by importHash). */
    readonly ingestAsset: (
      assetId: SandboxWireId<AssetId>,
      automationDepth: number,
      liveness?: PluginInvocationLiveness,
    ) => Promise<{
      readonly characterId: SandboxWireId<CharacterId>;
      readonly created: boolean;
    }>;
    /** Store this plugin's per-card state under `data.extensions.plugin_<slug>` on one of the installer's OWN
     *  characters (`host.character.setCardData`, capability `character.card_state` — D148). The membrane passes
     *  ONLY the guest-supplied `characterId` + inert `data`; the domain builder closes over the INSTALLER (the
     *  owner-scope predicate) AND the emitter's own un-forgeable manifest SLUG (the `pubsub.emit` precedent — a
     *  guest names no slug, so it can target only its own key on the character), derives the reserved
     *  `plugin_<slug>` key and MERGES it into the character's residual `extensions` touching that one key only. A
     *  `characterId` the installer does not own writes nothing and rejects leak-free (the `PluginNotFoundError`
     *  posture). METADATA, not content: the write does NOT bump `contentHash` or re-index the character (D148
     *  clause d). NO chat scope, NO host authority (the `storage.kv` posture). Authority-agnostic like every
     *  bridge op — infra holds no pluginId, slug, or Principal. */
    readonly setCardData: (characterId: SandboxWireId<CharacterId>, data: Record<string, unknown>, liveness?: PluginInvocationLiveness) => Promise<void>;
    /** Read back this plugin's per-card state (`data.extensions.plugin_<slug>`) from one of the installer's OWN
     *  characters (`host.character.getCardData`, capability `character.card_state`). Same installer-owner-scope +
     *  host-stamped-slug walls as {@link setCardData}: a foreign/absent character rejects leak-free, and the read
     *  targets only this plugin's own key. Returns the stored blob or `null` when none is stored on that owned
     *  character. */
    readonly getCardData: (characterId: SandboxWireId<CharacterId>, liveness?: PluginInvocationLiveness) => Promise<Record<string, unknown> | null>;
    /** The installer's characters whose stamp for this plugin holds any of `values` (`host.character.findCardData`,
     *  capability `character.card_state`). The domain builder closes over the installer and the slug. */
    readonly findCardData: (values: readonly string[], liveness?: PluginInvocationLiveness) => Promise<readonly PluginCardDataMatch[]>;
  };
  /** Publish a PRIVATE plugin event (`host.pubsub.emit`, capability `plugin_events`). The
   *  domain builder closes over the INSTALLER + the emitter's own manifest SLUG (both un-forgeable — a guest
   *  supplies only `name` + `data`), and the op publishes on the installer-scoped resident plugin-event bus. It
   *  NEVER touches a domain/chat bus and the delivered payload is `{name, data}`, never a `TriggerFact` — the
   *  forgery wall. `on` is NOT a bridge op: a subscription is a RESIDENT registration collected at the membrane
   *  and wired through the registrar (the `events.on` pattern), not a runtime call. Authority-agnostic like every
   *  bridge op — infra holds no pluginId, slug, or Principal. The membrane stamps both {@link PluginEmitDepths}, the app
   *  checks each against the command's authority, and the domain refuses a cascade depth past `PLUGIN_CASCADE_DEPTH_MAX`. */
  readonly pubsub: {
    readonly emit: (name: string, data: Record<string, unknown>, depths: PluginEmitDepths, liveness?: PluginInvocationLiveness) => Promise<void>;
  };
}

/** Where the deliveries of one `pubsub.emit` run. */
interface PluginEmitDepths {
  /** The plugin cascade depth of the deliveries: the emitting invocation's own plus one, as `chat.requestTurn`'s
   *  `automationDepth` is. */
  readonly cascadeDepth: number;
  /** The emitting invocation's own rule-cascade depth, which each delivery runs at: an emit is no write, so it neither
   *  deepens nor resets the depth its subscribers' writes answer for. */
  readonly automationDepth: number;
}

/** The admitted invocation chat + whether the acting principal is HOST of it (the write ceiling:
 *  variables.write / worldinfo.write / imagery.generate are host-gated). The domain sets it per-invocation
 *  (fixed for a snippet's single run; re-set before each resident tool handler call). `null` = no chat scope
 *  (an installed plugin's `activate` run — `chat.current()` throws).
 *
 *  @remarks The invocation's automation depth is NOT here: a chat-less invocation (an owner-global rule's
 *  `run_tool`, a domain fact's delivery) has a depth too, and a write it causes must carry it. The depth rides
 *  {@link PluginInvocationScope} beside this scope. */
export interface InvocationChat {
  readonly chatId: ChatId;
  readonly canWrite: boolean;
}

/** Where one guest call runs: its chat scope, and the rule-cascade depth of the context it runs in, chat or not
 *  (the loop-prevention lever; mirrors the `messages.automationDepth` column and a fact's depth). A tool handler in a
 *  human turn and a human-run command are cascade roots at 0; a fact's delivery and a rule arm's call run at the
 *  depth that caused them. Every write the guest causes carries this depth + 1, stamped at the membrane and
 *  re-checked by the app against the command's own authority, so a plugin can never launder an event→write→event
 *  loop past the hard cap. */
export interface PluginInvocationScope {
  readonly chat: InvocationChat | null;
  readonly automationDepth: number;
}
