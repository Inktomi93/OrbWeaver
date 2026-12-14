// Shared declarations for the public Orbweaver plugin SDK, version 1.
//
// This is a script-kind declaration shared by the realm-specific package entry points. Authors select
// `@orb/plugin-sdk/main`, `@orb/plugin-sdk/ui`, or `@orb/plugin-sdk/frame`; no source program receives two
// runtime doors.
//
// IT IS A MIRROR, NOT A SOURCE. The one true contract lives in the application
// (`@orb/contracts/plugin` — host-v1.ts, manifest.ts, ui.ts); this file re-states it for authors outside the
// repository and is PINNED byte-for-meaning against it by a conformance test
// (`tests/client/features/plugin/lib/sdk-conformance.test-d.ts`) — a drifted mirror fails the application's native typecheck. Two
// deliberate simplifications, both author-invisible: the app's BRANDED ids (`ChatHandle`, asset/character
// ids) appear here as `string` with their semantics documented — a guest never constructs one, only passes
// them back — and internal enforcement-map types are omitted (they gate the HOST side, not yours). One
// deliberate narrowing: `ui.register` and `ui.registerCommand` infer action ids and command values from your
// literal declaration, so they admit only definitions the host's registration schemas also admit.
//
// The realm rules these types cannot express, restated because they bite:
//   - Registrations run at ACTIVATION; an UNGRANTED host call THROWS. Feature-detect with
//     `host.grants.includes("…")` before every registration (the guard idiom).
//   - There is no `Date`, no `Math.random`, no timers, no `fetch`, no module loader. Time and entropy are
//     the injected seams below.
//   - Every host call rejects after a fixed real-time bound, with an error whose `name` is
//     `"PluginHostDeadlineError"` (and `hostFunction` the call that ran long). The host stops waiting but
//     does not cancel the work, so treat it as "no answer yet", not a refusal. A run of consecutive crashed
//     invocations auto-disables the plugin.
//   - Rate ceilings are per plugin and per hour. A call past its ceiling rejects; the host sets each ceiling and
//     may change it, so debounce rather than spend up to it.
//   - A host call the host could not serve fails with `name` `"PluginHostUnavailable"`: an async call rejects, and a
//     synchronous seam (the clock, entropy, ids) throws. Both kinds are retryable. With `code` `"channel_full"`
//     (`PluginHostRefusalCode`), a channel inside the host was full and only this call was refused: retry it soon.
//     With no `code`, the host itself was lost or restarting: retry later. Left uncaught, it is never a strike: the
//     invocation fails as that refusal.
//   - A host call that reaches your installer's account rejects with `name` `"PluginInstallerDisabledError"` while
//     that account is disabled, never a strike, even uncaught.
//   - Handlers must never throw: wrap, log, return.

// ── capabilities (the manifest's closed axis — declaring is ASKING; `host.grants` is what was ANSWERED) ─────

type PluginCapability =
  | "chat.read"
  | "chat.variables.write"
  | "chat.quick_reply"
  | "chat.transform"
  | "worldinfo.read"
  | "worldinfo.write"
  | "global_vars"
  | "storage.kv"
  | "notify"
  | "ui.surface"
  | "ui.frame"
  | "turn.trigger"
  | "imagery.generate"
  | "assets.read"
  | "llm.quiet"
  | "databank.ingest"
  | "search.query"
  | "character.ingest"
  | "character.card_state"
  | "events.subscribe"
  | "plugin_events"
  | "tools.register"
  | "net.fetch"
  | "net.fetch_asset";

// ── shared wire shapes ──────────────────────────────────────────────────────────────────────────────────────

/** The `code` a `"PluginHostUnavailable"` rejection carries when the host can say why; absent otherwise. */
type PluginHostRefusalCode = "channel_full";

/** The `code` a rejected `orb.ui(1).host` call carries when the host refused it as that call's own mistake: the
 *  plugin is not enabled, the function is not callable from a UI or not granted, the arguments are not JSON or do
 *  not match, a room-scoped call has no room, the result is over its cap, or `storage.kv` is full. */
type PluginUiHostCallCode =
  | "plugin_ui_not_enabled"
  | "plugin_ui_not_proxyable"
  | "plugin_ui_not_granted"
  | "plugin_ui_args_not_json"
  | "plugin_ui_args_invalid"
  | "plugin_ui_scope_required"
  | "plugin_ui_result_too_large"
  | "plugin_storage_cap";

/** What a rejected `orb.ui(1).host` call rejects with. `code` is present only for a {@link PluginUiHostCallCode}
 *  refusal; any other failure has no `code`, and its `message` is one fixed sentence. Key on `code`, never on
 *  `message`. An isolated frame gets none of this: its refusals are the bare `"refused"`. */
interface PluginUiHostCallError extends Error {
  readonly name: "Error";
  readonly code?: PluginUiHostCallCode;
}

/** Why a server guest's `llm.quiet` failed: the provider failure's kind, with no upstream text. */
type PluginLlmFailureKind =
  | "rate_limit"
  | "auth_failed"
  | "billing"
  | "moderation"
  | "refused"
  | "forbidden"
  | "invalid"
  | "model_unavailable"
  | "server"
  | "truncated"
  | "max_output"
  | "context_overflow"
  | "uncomposable"
  | "aborted"
  | "unknown";

/** What a failed `llm.quiet` rejects with: one fixed `message`, the failure's `kind`, and whether a retry may succeed.
 *  Key on `kind` and `retryable`, never on `message`; the provider, the model and the upstream reply never cross. */
interface PluginLlmFailure extends Error {
  readonly name: "Error";
  readonly kind: PluginLlmFailureKind;
  readonly retryable: boolean;
}

/** An OPAQUE room token, minted per invocation by the host (`chat.current()`), valid only inside the
 *  invocation that minted it. Pass it back to room-scoped calls; never store, compare across calls, or
 *  fabricate one — a forged/stale handle fails resolution at the membrane. */
type ChatHandle = string;

type MessageRole = "system" | "user" | "assistant";

/** What `chat.listMessages` answers: the member-visible transcript projection — no economics, no params, no
 *  prompt internals, clamped to what the INSTALLER may see. */
interface PluginMessageView {
  readonly id: string;
  readonly role: MessageRole;
  readonly authorDisplayName: string;
  readonly characterId: string | null;
  readonly seq: number;
  readonly content: string;
}

/** What `chat.listCharacters` answers: the room's present CHARACTER seats (never humans, never full cards) —
 *  id, resolved display name, avatar asset id. Member-visible room state only, this room only. */
interface PluginCharacterView {
  readonly id: string;
  readonly name: string;
  readonly avatarAssetId: string | null;
}

/** One runtime-variable mutation — the SAME delta vocabulary automation's `set_variable` arm uses. */
type PluginVariableOp =
  | { readonly op: "set"; readonly key: string; readonly value: string }
  | { readonly op: "add"; readonly key: string; readonly value: string }
  | { readonly op: "inc"; readonly key: string }
  | { readonly op: "dec"; readonly key: string }
  | { readonly op: "delete"; readonly key: string };

/** One belief about the CURRENT value of a room variable, attached to `chat.applyVariableOps` to make the
 *  write a compare-and-set. `expected: null` means "I believe this key is unset" (which is NOT the same claim
 *  as the empty string). */
interface PluginVariablePrecondition {
  readonly key: string;
  readonly expected: string | null;
}

/** What `chat.applyVariableOps` answers. `applied` = your ops landed. `stale` = one of your preconditions no
 *  longer held, NOTHING was written, and `actual` carries the live value of each key you named (`null` =
 *  unset) so you can re-derive and try again. A lost race is DATA, not an exception. */
type PluginVariableWriteResult = { readonly outcome: "applied" } | { readonly outcome: "stale"; readonly actual: Record<string, string | null> };

/** A lore-book upsert — attached-book-only, `entryKey`-idempotent (same key updates, never duplicates). The
 *  optional `position` names a seat (before or after the character definitions, the top or bottom of the chat's
 *  Author's Note or of the example messages) the entry is stored at; without it a new entry lands at the default
 *  seat and an updated entry keeps its seat. */
interface PluginWorldEntryUpsert {
  readonly bookId: string;
  readonly entryKey: string;
  readonly keys: readonly string[];
  readonly contentTemplate: string;
  readonly position?: "before" | "after" | "authors_note_top" | "authors_note_bottom" | "example_messages_top" | "example_messages_bottom";
}

/** One lore book ATTACHED to the invocation chat (`worldInfo.listBooks`). `id` is what you pass to
 *  `worldInfo.listEntries`. */
interface PluginWorldBookView {
  readonly id: string;
  readonly name: string;
}

/** One entry of an attached book (`worldInfo.listEntries`) — the read symmetry of the upsert: keys +
 *  content + enabled, content host-capped like a message body. */
interface PluginWorldEntryView {
  readonly id: string;
  readonly keys: readonly string[];
  readonly content: string;
  readonly enabled: boolean;
}

/** What `assets.read` answers for an asset in the INSTALLER's OWN CAS. Bytes cross as base64 (there are no
 *  bytes in the realm); an owned asset over `PLUGIN_ASSET_READ_MAX_BYTES` returns its metadata with `dataBase64: null` (never a
 *  truncated read — you must not mistake a clipped image for the whole one). A foreign or absent id is the
 *  call answering `null` instead of this shape. */
interface PluginAssetView {
  readonly mime: string;
  readonly sizeBytes: number;
  readonly dataBase64: string | null;
}

/** One ranked hit from `search.documents` — the matched chunk's text plus its document provenance and the
 *  relevance score. Index plumbing (chunk ids, hashes) is deliberately withheld. */
interface PluginSearchHit {
  readonly documentId: string;
  readonly documentName: string;
  readonly content: string;
  readonly score: number;
}

/** The structured-output ask on `llm.quiet` — your JSON Schema, host-validated, run on the installer's
 *  `structured`-role connection. The answer is the model's JSON AS TEXT: parse it, then clamp it (a schema
 *  constrains shape, not sense). */
interface PluginQuietSchema {
  readonly name: string;
  readonly description?: string;
  readonly schema: Record<string, unknown>;
}

/** `llm.quiet`'s optional second argument — both arms independent. `imageAssetIds` (at most `PLUGIN_QUIET_IMAGES_MAX`) names assets in the
 *  INSTALLER's own CAS for vision-capable models; text-only models ignore them. */
interface PluginQuietOptions {
  readonly schema?: PluginQuietSchema;
  readonly imageAssetIds?: readonly string[];
}

/** The `generate_image` argument vocabulary — the SAME shape automation rules use. NOTE the required fields:
 *  this is the resolved form (`mode`, `n`, `useAvatarReference`, `reuse`, `quiet` are yours to state).
 *  `quiet: false` posts the finished picture to the room; `true` returns only the assetId to you. */
interface GenerateImageActionFields {
  readonly negative?: string | undefined;
  readonly n: number;
  readonly size?: "square" | "portrait" | "landscape" | "square2k" | "portrait2k" | "landscape2k" | "square4k" | "portrait4k" | "landscape4k" | undefined;
  readonly subjectCharacterId?: string | undefined;
  readonly useAvatarReference: boolean;
  readonly reuse: "prefer" | "never";
  readonly quiet: boolean;
}

type GenerateImageActionArgs = GenerateImageActionFields &
  (
    | { readonly mode: "free"; readonly prompt: string }
    | { readonly mode: "character" | "face" | "scenario" | "background" | "character_multimodal" | "face_multimodal"; readonly prompt?: string | undefined }
  );

/** Who a plugin notice may reach — the participant-only subset of the notification recipient axis. */
type PluginNotificationRecipient = "host" | "all_members";

// ── events (the closed trigger taxonomy — plugins get no private DOMAIN vocabulary) ─────────────────────────

type ChatTriggerType =
  | "chatOpened"
  | "messageCommitted"
  | "messageEdited"
  | "variantSelected"
  | "turnStarted"
  | "turnCompleted"
  | "turnAborted"
  | "worldInfoActivated"
  | "personaSwitched"
  | "chatCreated"
  | "reactionsChanged"
  | "messageHidden"
  | "messagesDeleted"
  | "chatUpdated"
  | "wiEntryAttached"
  | "wiEntryDetached";

type DomainTriggerType = "character.updated" | "asset.created" | "persona.updated" | "world-info.updated";

/** The fact a subscribed handler receives. Fields are populated PER TRIGGER TYPE — read them behind `?.`
 *  (a `turnCompleted` fact has `turn` and no `message`; a domain fact has `chatId: null`). All ids cross as
 *  plain strings. */
interface PluginTriggerFactPayload {
  readonly chatId: string | null;
  readonly message?:
    | {
        readonly id: string;
        readonly role: MessageRole;
        readonly authorUserId: string | null;
        readonly characterId: string | null;
        readonly seq: number;
        readonly content: string;
      }
    | undefined;
  readonly turn?:
    | {
        readonly intent: string;
        readonly api: string;
        readonly provider: string;
        readonly model: string;
        readonly speakerCharacterId: string | null;
        readonly abortReason?: string | undefined;
        readonly automationDepth: number;
      }
    | undefined;
  readonly worldInfo?: { readonly entryIds: readonly string[] } | undefined;
  readonly reaction?: { readonly messageId: string; readonly variantId: string; readonly emoji: string; readonly added: boolean } | undefined;
  readonly persona?: { readonly from: string | null; readonly to: string | null } | undefined;
  readonly character?: { readonly id: string; readonly contentChanged: boolean } | undefined;
  readonly assetId?: string | undefined;
  readonly personaId?: string | undefined;
  readonly worldBookId?: string | undefined;
}

type PluginTriggerFact =
  | (PluginTriggerFactPayload & { readonly bus: "chat"; readonly type: ChatTriggerType })
  | (PluginTriggerFactPayload & { readonly bus: "domain"; readonly type: DomainTriggerType });

// ── prompt/display transforms ───────────────────────────────────────────────────────────────────────────────

/** Where a prompt transform hooks: the member's outgoing draft, or the assembled prompt's dynamic half. */
type PromptTransformPoint = "user_input" | "assembled_dynamic";

/** A transform's answer: the rewritten draft, or a deliberate ABORT of the generation. An abort ends the turn before
 *  any provider call and runs no later transform. You read your plugin's name, then "stopped this turn", then your reason
 *  (cut to 200 characters); anyone else in the room reads only that the room's plugin stopped it. It ends only a turn in
 *  a room you host.
 *  A throw, a deadline overrun, an empty or blank string or any other return value is a SKIP: the draft passes on unchanged. */
type PromptTransformOutcome = string | { readonly abort: string };

// ── the declarative UI vocabulary (`ui.surface`) ────────────────────────────────────────────────────────────

/** Where a surface may mount. `dialog` mounts nowhere by itself — it opens via `ui.openDialog`, only as the
 *  outcome of a round-trip the person just made. `message-footer` is static-only decoration under EVERY
 *  committed row (`PLUGIN_FOOTER_MAX_NODES` nodes, `PLUGIN_FOOTER_MAX_DEPTH` deep, no bindings, no interactive/bulk/prose kinds). */
type PluginSurfaceAnchor = "settings" | "chat-flank" | "chat-settings-section" | "tool-card" | "message-footer" | "page" | "dialog";

/** Who computes the pixels: `static` (this spec + published state), `scripted` (your `ui.js` publishes
 *  trees), `frame` (your own document — registered through `ui.registerFrame`, its own capability). */
type PluginSurfaceTier = "static" | "scripted" | "frame";

type PluginGapToken = "tight" | "field" | "row" | "block" | "section";
type PluginTextVoice = "body" | "gloss" | "label";
type PluginBadgeIntent = "neutral" | "info" | "success" | "warning" | "danger";
/** A button's weight. `primary` (#818) is honoured ONLY at the `page` and `dialog` anchors and only ONCE per
 *  surface — the FIRST one in document order wins; every later one, and every `primary` at any other anchor,
 *  renders at the neutral weight and is logged to the browser console. Your spec is never REFUSED for it. */
type PluginButtonVariant = "neutral" | "outline" | "primary";
type PluginImageAspect = "square" | "portrait" | "landscape";
type PluginPageStageKind = "browse" | "detail";
type PluginToastLevel = "info" | "success" | "warn" | "error";

/** A late-bound value: resolved by the renderer against the surface's published state (`ui.setState`). A
 *  missing path renders nothing (or the node's fallback) — never an error. */
interface PluginStateBinding {
  readonly $state: string;
}
type PluginBoundString = string | PluginStateBinding;
type PluginBoundNumber = number | PluginStateBinding;
type PluginBoundBoolean = boolean | PluginStateBinding;
/** Whether a node renders, on every node kind. Absent shows it. A literal decides; a `{ $state }` binding hides
 *  the node only when the path holds `false`, so a missing path or a non-boolean shows it. A hidden node takes
 *  no space and no focus. Your spec's ROOT takes no `when`: publish nothing for a surface you want gone. */
interface PluginNodeVisibility {
  readonly when?: PluginBoundBoolean | undefined;
}
/** The curated glyph vocabulary an `icon` node may name. Chrome-identity, consent/trust and identity glyphs
 *  are deliberately absent — a plugin cannot dress its content in the app's own trust iconography. */
type PluginIconName =
  | "star"
  | "heart"
  | "flame"
  | "sparkles"
  | "award"
  | "crown"
  | "gem"
  | "bookmark"
  | "download"
  | "eye"
  | "clock"
  | "hash"
  | "tag"
  | "users"
  | "chartColumn"
  | "images"
  | "fileText"
  | "bookOpen"
  | "scroll"
  | "library"
  | "drama"
  | "swords"
  | "leaf"
  | "globe"
  | "compass"
  | "map"
  | "check"
  | "info"
  | "circleAlert"
  | "alertTriangle"
  | "search"
  | "externalLink"
  | "chevronRight"
  | "arrowLeft"
  | "x";

interface PluginStackNode {
  readonly kind: "stack";
  readonly gap?: PluginGapToken | undefined;
  readonly children: readonly PluginSurfaceNode[];
}
interface PluginRowNode {
  readonly kind: "row";
  readonly gap?: PluginGapToken | undefined;
  readonly children: readonly PluginSurfaceNode[];
}
interface PluginSectionNode {
  readonly kind: "section";
  readonly kicker: string;
  readonly children: readonly PluginSurfaceNode[];
}
interface PluginTextNode {
  readonly kind: "text";
  readonly value: PluginBoundString;
  readonly voice?: PluginTextVoice | undefined;
}
interface PluginBadgeNode {
  readonly kind: "badge";
  readonly text: PluginBoundString;
  readonly intent?: PluginBadgeIntent | undefined;
}
interface PluginMeterNode {
  readonly kind: "meter";
  readonly value: PluginBoundNumber;
  readonly max?: number | undefined;
  readonly label?: string | undefined;
}
type PluginOneSource<T, Keys extends keyof T> = {
  [Selected in Keys]-?: T & { readonly [Key in Selected]-?: Exclude<T[Key], undefined> } & { readonly [Key in Exclude<Keys, Selected>]?: undefined };
}[Keys];

type PluginOptionalSource<T, Keys extends keyof T> = {
  [Selected in Keys]-?: T & { readonly [Key in Exclude<Keys, Selected>]?: undefined };
}[Keys];

interface PluginKeyValueRow {
  readonly key: string;
  readonly value: PluginBoundString;
}
/** A fact sheet. Exactly one of `rows` (declared — values may still bind) / `rowsFrom` (bound: the row
 *  set itself is published state, `[{key, value}]` plain strings — for a sheet whose cardinality is data,
 *  like a per-provider stat list; validated + clamped at resolve). */
type PluginKeyValueNode = PluginOneSource<
  {
    readonly kind: "keyValue";
    readonly rows?: readonly PluginKeyValueRow[] | undefined;
    readonly rowsFrom?: PluginStateBinding | undefined;
  },
  "rows" | "rowsFrom"
>;
interface PluginListNode {
  readonly kind: "list";
  readonly items: readonly PluginBoundString[];
}
/** An image source is exactly one of an installer-owned CAS id, a state-bound CAS id, or a flat raster path
 *  shipped under `ui/assets/`. A bundle path is a name resolved through this plugin's install-time asset map,
 *  never a URL or filesystem location. */
type PluginImageNode = PluginOneSource<
  {
    readonly kind: "image";
    readonly assetId?: string | undefined;
    readonly assetFrom?: PluginStateBinding | undefined;
    readonly bundleAsset?: string | undefined;
    readonly alt?: string | undefined;
    readonly aspect?: PluginImageAspect | undefined;
  },
  "assetId" | "assetFrom" | "bundleAsset"
>;
interface PluginMarkdownNode {
  readonly kind: "markdown";
  readonly value: PluginBoundString;
}
interface PluginTextFieldNode {
  readonly kind: "textField";
  readonly name: string;
  readonly label: string;
  readonly value?: string | undefined;
  readonly placeholder?: string | undefined;
}
interface PluginNumberFieldNode {
  readonly kind: "numberField";
  readonly name: string;
  readonly label: string;
  readonly value?: number | undefined;
  readonly min?: number | undefined;
  readonly max?: number | undefined;
  readonly step?: number | undefined;
}
interface PluginToggleNode {
  readonly kind: "toggle";
  readonly name: string;
  readonly label: string;
  readonly value?: boolean | undefined;
  /** LIVE toggle: the flip fires this action immediately (the fresh value rides the round-trip). */
  readonly actionId?: string | undefined;
}
interface PluginSelectOption {
  readonly value: string;
  readonly label: string;
}
/** Exactly one of `options` (declared, registration-fixed) / `optionsFrom` (bound: the option set is
 *  published state, `[{value, label}]` — for a menu whose vocabulary is data, like a per-hub sort list;
 *  validated + clamped at resolve). A select naming `actionId` is LIVE: a pick fires it immediately. */
type PluginSelectNode = PluginOneSource<
  {
    readonly kind: "select";
    readonly name: string;
    readonly label: string;
    readonly options?: readonly PluginSelectOption[] | undefined;
    readonly optionsFrom?: PluginStateBinding | undefined;
    /** The host renders its own catalog; the guest receives only the person's selected id. */
    readonly optionsFromHost?: "owned-lore-books" | undefined;
    readonly value?: string | undefined;
    readonly actionId?: string | undefined;
  },
  "options" | "optionsFrom" | "optionsFromHost"
>;
/** A glyph from the curated set. `label` ABSENT = decorative (aria-hidden, the house default for an icon
 *  beside text); naming one claims the glyph is the only thing saying this and gives it an accessible name. */
interface PluginIconNode {
  readonly kind: "icon";
  readonly name: PluginIconName;
  readonly label?: string | undefined;
}
/** The ONE-OF-N segmented strip — the page's own axis, every option visible (a small capped count; a bigger vocabulary is a
 *  `select`). Same option arms as `select`: exactly one of `options`/`optionsFrom`. A pick fires `actionId`
 *  immediately. It is NOT a tab panel container: what a pick changes is whatever you republish. */
type PluginTabsNode = PluginOneSource<
  {
    readonly kind: "tabs";
    readonly name: string;
    readonly label: string;
    readonly options?: readonly PluginSelectOption[] | undefined;
    readonly optionsFrom?: PluginStateBinding | undefined;
    readonly value?: string | undefined;
    readonly actionId?: string | undefined;
  },
  "options" | "optionsFrom"
>;
interface PluginSliderNode {
  readonly kind: "slider";
  readonly name: string;
  readonly label: string;
  readonly min: number;
  readonly max: number;
  readonly step?: number | undefined;
  readonly value?: number | undefined;
}
interface PluginButtonNode {
  readonly kind: "button";
  readonly actionId: string;
  readonly label: string;
  readonly variant?: PluginButtonVariant | undefined;
  /** TRUE (or a `{ $state }` path holding `true`) disables the button and its action. A missing or non-boolean
   *  path reads as enabled. */
  readonly disabled?: PluginBoundBoolean | undefined;
}
/** Destructive confirms ride the HOUSE dialog, plugin-attributed — you cannot draw your own. */
interface PluginConfirmButtonNode {
  readonly kind: "confirmButton";
  readonly actionId: string;
  readonly label: string;
  readonly confirmTitle: string;
  readonly confirmBody?: string | undefined;
}
/** One DECLARED grid tile. `actionId` makes the tile a round-trip (`values.tile` = its id). */
type PluginGridTile = PluginOptionalSource<
  {
    readonly id: string;
    readonly title: PluginBoundString;
    readonly subtitle?: PluginBoundString | undefined;
    readonly badge?: PluginBoundString | undefined;
    readonly assetId?: string | undefined;
    /** A declared flat raster path shipped by this plugin, such as `ui/assets/cover.png`. */
    readonly bundleAsset?: string | undefined;
    readonly alt?: string | undefined;
    readonly tags?: readonly string[] | undefined;
    readonly actionId?: string | undefined;
  },
  "assetId" | "bundleAsset"
>;
/** One BOUND grid tile as you publish it in state (the `tilesFrom` arm) — plain strings, no per-tile action
 *  (the grid-level `tileAction` owns the round-trip). Entries are validated at resolve; malformed ones are
 *  dropped; the count is clamped. */
interface PluginBoundGridTile {
  readonly id: string;
  readonly title: string;
  readonly subtitle?: string | undefined;
  readonly badge?: string | undefined;
  readonly assetId?: string | undefined;
  readonly alt?: string | undefined;
  readonly tags?: readonly string[] | undefined;
}
/** The media-forward tile grid. Exactly one of `tiles` (declared — the set is spec structure) /
 *  `tilesFrom` (bound — the set is published state, so its COUNT is data: search results, growing albums). */
type PluginGridNode = PluginOneSource<
  {
    readonly kind: "grid";
    readonly tiles?: readonly PluginGridTile[] | undefined;
    readonly tilesFrom?: PluginStateBinding | undefined;
    readonly tileAction?: string | undefined;
    readonly aspect?: PluginImageAspect | undefined;
    /** What the grid says with no tiles. Bind it to say WHY it is empty ("search first" vs "nothing matched");
     *  absent, or a binding that resolves to no text, shows the host's neutral line. */
    readonly empty?: PluginBoundString | undefined;
    /** TRUE ⇒ the grid renders a shape- and aspect-matched SKELETON instead of tiles or the empty line. Publish
     *  `true` before you float the wire work and `false` with the results — the loading arm outranks both. */
    readonly loading?: PluginBoundBoolean | undefined;
  },
  "tiles" | "tilesFrom"
> &
  ({ readonly tiles?: undefined } | { readonly tileAction?: undefined });
type PluginPageHero = PluginOneSource<
  {
    readonly assetId?: string | undefined;
    readonly assetFrom?: PluginStateBinding | undefined;
    readonly bundleAsset?: string | undefined;
    readonly alt?: string | undefined;
  },
  "assetId" | "assetFrom" | "bundleAsset"
>;
interface PluginPageStage {
  readonly id: string;
  readonly kind: PluginPageStageKind;
  readonly title?: PluginBoundString | undefined;
  readonly hero?: PluginPageHero | undefined;
  readonly body: PluginSurfaceNode;
}
/** The page arrangement: declared stages, one active — and `active` is a BINDING, so stage navigation is
 *  ordinary published state and survives leaving the section. An `active` naming no stage shows the first. */
interface PluginMasterDetailNode {
  readonly kind: "masterDetail";
  readonly stages: readonly PluginPageStage[];
  readonly active?: PluginBoundString | undefined;
}
/** The page's ONE prominent query (at most one per spec). `filters` renders as a collapsed disclosure. */
interface PluginSearchBarNode {
  readonly kind: "searchBar";
  readonly name: string;
  readonly label: string;
  readonly placeholder?: string | undefined;
  readonly value?: string | undefined;
  readonly actionId?: string | undefined;
  readonly filters?: readonly PluginSurfaceNode[] | undefined;
  readonly filtersLabel?: string | undefined;
}

/** The closed node union. Each spec is capped by `PLUGIN_SPEC_MAX_BYTES`, `PLUGIN_SPEC_MAX_NODES` and `PLUGIN_SPEC_MAX_DEPTH`, and every string is bounded.
 *  What it deliberately CANNOT express: HTML/CSS, host chrome, modals, focus theft, any write channel. */
type PluginSurfaceNode = PluginNodeVisibility &
  (
    | PluginStackNode
    | PluginRowNode
    | PluginSectionNode
    | PluginTextNode
    | PluginBadgeNode
    | PluginMeterNode
    | PluginKeyValueNode
    | PluginListNode
    | PluginImageNode
    | PluginMarkdownNode
    | PluginTextFieldNode
    | PluginNumberFieldNode
    | PluginToggleNode
    | PluginSelectNode
    | PluginSliderNode
    | PluginButtonNode
    | PluginConfirmButtonNode
    | PluginGridNode
    | PluginMasterDetailNode
    | PluginSearchBarNode
    | PluginIconNode
    | PluginTabsNode
  );

/** A whole surface's tree: any node, except that its root takes no `when`. */
type PluginSurfaceSpec = PluginSurfaceNode & { readonly when?: undefined };

/** A host-owned target for a registered command. A command may name each target at most once;
 *  the host validates the bounded label and curated icon before exposing the affordance. */
type PluginCommandPlacementTarget = "composer-action" | "composer-media" | "topbar";
interface PluginCommandPlacement {
  readonly target: PluginCommandPlacementTarget;
  readonly label: string;
  readonly icon?: PluginIconName | undefined;
}

/** One declared command argument (#791 typed args). `enumValues` iff `type === "enum"`. The platform
 *  collects, autocompletes and validates on both client surfaces AND re-validates at the membrane; your
 *  `onRun` sees only well-typed, in-enum, required-present values. */
type PluginCommandArgSpec =
  | (PluginCommandArgSpecBase & { readonly type: "string" | "number" | "boolean"; readonly enumValues?: undefined })
  | (PluginCommandArgSpecBase & { readonly type: "enum"; readonly enumValues: readonly string[] });
interface PluginCommandArgSpecBase {
  readonly name: string;
  readonly required?: boolean | undefined;
  readonly describe?: string | undefined;
  /** The value the args dialog opens with; it must match the arg's type (an enum default is one of its
   *  `enumValues`) or the command is refused at registration. Only the dialog prefills it: a `name=value`
   *  typed in the composer is never filled in for you. */
  readonly default?: PluginCommandArgValue | undefined;
}
/** The shape `registerCommand` infers `args` from, before the enum rule in {@link PluginCommandArgSpec} applies. */
interface PluginCommandArgDeclaration extends PluginCommandArgSpecBase {
  readonly type: PluginCommandArgSpec["type"];
  readonly enumValues?: readonly string[] | undefined;
}
type PluginCommandArgValue = string | number | boolean;

/** The value one declared argument delivers: its scalar type, narrowed to the declared members for an enum. */
type PluginCommandArgValueOf<TArg> = TArg extends { readonly type: "number" }
  ? number
  : TArg extends { readonly type: "boolean" }
    ? boolean
    : TArg extends { readonly type: "enum"; readonly enumValues: readonly (infer TMember extends string)[] }
      ? TMember
      : string;

/** The `values` bag `onRun` receives for one literal `args` declaration: required args are present, optional
 *  args may be absent, and undeclared names do not exist. A dynamically built declaration keeps the open bag. */
type PluginCommandValuesFor<TArgs extends readonly PluginCommandArgSpecBase[]> = string extends TArgs[number]["name"]
  ? Readonly<Record<string, PluginCommandArgValue>>
  : {
      readonly [TArg in TArgs[number] as TArg extends { readonly required: true } ? TArg["name"] : never]: PluginCommandArgValueOf<TArg>;
    } & {
      readonly [TArg in TArgs[number] as TArg extends { readonly required: true } ? never : TArg["name"]]?: PluginCommandArgValueOf<TArg>;
    };

/** The action ids a static spec can fire: every literal `actionId` and `tileAction` in the tree. A spec typed
 *  as the open node union, or any id widened to `string`, answers `string`. */
type PluginActionIdsOf<TSpec> = [PluginSurfaceSpec] extends [TSpec]
  ? string
  : TSpec extends readonly (infer TChild)[]
    ? PluginActionIdsOf<TChild>
    : TSpec extends object
      ? {
          [TKey in keyof TSpec]-?: TKey extends "actionId" | "tileAction" ? Exclude<TSpec[TKey], undefined> : PluginActionIdsOf<TSpec[TKey]>;
        }[keyof TSpec]
      : never;

/** The `actionId` an `onAction` handler receives for one spec. */
type PluginSurfaceActionId<TSpec> = [PluginActionIdsOf<TSpec>] extends [never] ? PluginSpecDeclaresNoAction : PluginActionIdsOf<TSpec>;

/** Stands in for the action id of a spec with no `actionId` or `tileAction`. Such a handler never runs, and
 *  `never` would let any comparison against it pass, so this type makes each comparison a type error. */
interface PluginSpecDeclaresNoAction {
  readonly noActionDeclared: never;
}

// ── the server-guest surface (`orb.host(1)` in main.js) ─────────────────────────────────────────────────────

interface PluginHostV1 {
  readonly version: 1;
  /** The capabilities actually GRANTED (⊆ your manifest's declarations). THE feature-detection surface —
   *  check before every registration; an ungranted call throws. */
  readonly grants: readonly PluginCapability[];

  /** The ONLY time source in the realm (there is no `Date` — `new Date()` throws). */
  readonly clock: { nowEpochMs: () => number };
  /** The ONLY entropy source ([0,1) — `Math.random` throws). */
  readonly random: { next: () => number };
  /** Opaque unique ids (not TypeIDs). */
  readonly ids: { mint: () => string };

  /** Always granted; rate-limited host-side; lands in your plugin's log view (Settings → Plugins). */
  readonly log: {
    info: (msg: string) => void;
    warn: (msg: string) => void;
    error: (msg: string) => void;
  };

  /** Token-count ESTIMATION over your own text — free (no capability), synchronous, deterministic: the same
   *  estimator the host budgets prompts with, available in BOTH realms at native latency. An estimate, not
   *  the model's tokenizer — treat it as a budgeting heuristic, not an exact count. A server guest's text past
   *  the host's inbound argument cap, the one every host call has, is refused with a thrown `Error`. */
  readonly tokens: {
    count: (text: string) => number;
  };

  readonly chat: {
    /** The invocation's admitted room. THROWS outside a chat scope (a domain fact, the palette or top bar on a
     *  non-chat screen) — the honest answer, not a synthesized room. capability: chat.read */
    current: () => ChatHandle;
    /** Recent canon, oldest→newest, a capped count, clamped to the installer's visibility.
     *  capability: chat.read */
    listMessages: (chat: ChatHandle, opts?: { limit?: number }) => Promise<readonly PluginMessageView[]>;
    /** The room's runtime variable fold (read). capability: chat.read */
    getVariables: (chat: ChatHandle) => Promise<Record<string, string>>;
    /** The room's present CHARACTER roster (never humans, never full cards) — this room only, member-gated:
     *  a room you are not in answers `[]`, not an error. capability: chat.read */
    listCharacters: (chat: ChatHandle) => Promise<readonly PluginCharacterView[]>;
    /** Room-state write, HOST AUTHORITY required (flat refusal elsewhere). capability: chat.variables.write
     *  Pass `expect` to make it a COMPARE-AND-SET: the ops land only while every named key still reads the
     *  value you believe it holds (`null` = you believe it is unset). A belief that no longer holds writes
     *  NOTHING and answers `{ outcome: "stale", actual }` — data to branch on, never a throw — with the live
     *  value of each key, so a read → compute → write (ticking a counter, advancing a clock) can retry instead
     *  of losing its update to a writer on the other side of the invoke queue. Omit `expect` and the write is
     *  unconditional, which can only ever answer `applied`. */
    applyVariableOps: (
      chat: ChatHandle,
      ops: readonly PluginVariableOp[],
      expect?: readonly PluginVariablePrecondition[],
    ) => Promise<PluginVariableWriteResult>;
    /** Quick-reply chips (a capped count), always compose-mode, host authority required. capability: chat.quick_reply */
    surfaceQuickReply: (chat: ChatHandle, choices: readonly { label: string; sendText: string }[]) => Promise<void>;
    /** Ask for an autonomous turn — SPEND, budget-gated; without host authority it becomes a confirm card
     *  and throws `PluginSuggestedError` ("it became a question"). capability: turn.trigger */
    requestTurn: (chat: ChatHandle, p?: { speakerCharacterId?: string; guided?: string }) => Promise<void>;
  };

  readonly worldInfo: {
    /** The books attached to THIS room, member-gated (a room you are not in answers `[]`).
     *  capability: worldinfo.read */
    listBooks: (chat: ChatHandle) => Promise<readonly PluginWorldBookView[]>;
    /** One attached book's entries. A `bookId` not attached to this room (or not yours to see) answers `[]`
     *  — indistinguishable from an empty book, by design (no existence oracle). capability: worldinfo.read */
    listEntries: (chat: ChatHandle, bookId: string) => Promise<readonly PluginWorldEntryView[]>;
    /** Attached-book-only, `entryKey`-idempotent, at most `PLUGIN_LORE_ENTRIES_PER_BOOK_MAX` entries per book per plugin; without host authority it becomes
     *  a confirm card (`PluginSuggestedError`). capability: worldinfo.write */
    upsertEntry: (chat: ChatHandle, e: PluginWorldEntryUpsert) => Promise<void>;
  };

  readonly assets: {
    /** Read back one asset from the INSTALLER's OWN CAS — e.g. the id `imagery.generatePicture` just
     *  returned. A foreign or absent id answers `null` (leak-free, no existence oracle); an owned asset over
     *  `PLUGIN_ASSET_READ_MAX_BYTES` answers its metadata with `dataBase64: null`. capability: assets.read */
    read: (assetId: string) => Promise<PluginAssetView | null>;
  };

  readonly search: {
    /** Semantic search over the INSTALLER's OWN indexed corpus (their databank shelves — including what your
     *  `databank.ingest` wrote). Query text may reach the installer's hosted embedding provider and cost
     *  money, so it has an hourly rate ceiling. Ranked hits, at most `PLUGIN_SEARCH_RESULTS_MAX` per call. No chat scope needed.
     *  capability: search.query */
    documents: (queryText: string, opts?: { limit?: number }) => Promise<readonly PluginSearchHit[]>;
  };

  /** The installing user's global `{{getglobalvar}}` namespace. A key or value holding a NUL character is refused:
   *  stored text reads back cut at its first NUL. capability: global_vars */
  readonly variables: {
    get: (key: string) => Promise<string | null>;
    set: (key: string, value: string) => Promise<void>;
    delete: (key: string) => Promise<void>;
  };

  /** Your plugin-PRIVATE KV (per plugin × installer): at most `PLUGIN_KV_MAX_KEYS` keys, `PLUGIN_KV_VALUE_MAX_BYTES` per value. A key or value holding a NUL
   *  character is refused: stored text reads back cut at its first NUL. capability: storage.kv */
  readonly storage: {
    get: (key: string) => Promise<string | null>;
    set: (key: string, value: string) => Promise<void>;
    delete: (key: string) => Promise<void>;
    list: (prefix?: string) => Promise<readonly string[]>;
    /** ATOMIC compare-and-set. Writes `next` only while the key still holds `expected` — pass `null` for
     *  `expected` to mean "the key must not exist yet". Resolves `{ applied, current }`: `applied` is whether
     *  YOUR write landed, and `current` is what the key holds now, which on a refusal is the value that beat
     *  you and is therefore your next `expected`. Losing the race is DATA, never a throw. Same `storage.kv`
     *  grant and the same ceilings as `set`.
     *
     *  USE THIS, NOT `get` + `set`, FOR ANY VALUE YOU DERIVE FROM ITS OWN PREVIOUS VALUE — counters, tallies,
     *  running scores, session records. Your handlers run CONCURRENTLY inside one process: a message event, a
     *  tool call and a surface action can each be awaiting a host call between your read and your write, and
     *  the last `set` silently wins, discarding the others. You cannot fix that guest-side — there are no
     *  timers, no randomness and no locks in here — so the retry is a plain bounded loop with no waiting:
     *
     *      async function bump(key) \{
     *        for (let attempt = 0; attempt \< 5; attempt += 1) \{
     *          const current = await host.storage.get(key);
     *          const next = String((Number(current) || 0) + 1);
     *          const result = await host.storage.compareAndSet(key, current, next);
     *          if (result.applied) return next;
     *        \}
     *        return null; // contended past the bound — decide what that means for YOUR plugin
     *      \}
     *
     *  (After the first attempt you can skip the `get` and feed `result.current` back in as `expected`.) */
    compareAndSet: (key: string, expected: string | null, next: string) => Promise<{ applied: boolean; current: string | null }>;
  };

  readonly notifications: {
    /** The DURABLE notice channel — participants only, `AUTOMATION_NOTICE_MESSAGE_MAX` chars, a
     *  per-room cooldown of `AUTOMATION_NOTICE_COOLDOWN_SECONDS`.
     *  capability: notify */
    post: (chat: ChatHandle, recipient: PluginNotificationRecipient, message: string) => Promise<void>;
  };

  readonly imagery: {
    /** SPEND. Same ceilings and args as the automation `generate_image` arm; without host authority it
     *  becomes a confirm card. `quiet:false` posts the picture to the room. capability: imagery.generate */
    generatePicture: (chat: ChatHandle, p: GenerateImageActionArgs) => Promise<{ assetId: string }>;
  };

  readonly llm: {
    /** SPEND — one bounded, non-canon generation on the installer's own connection, under an hourly rate ceiling.
     *  No chat scope needed; writes nothing; you get a string. `opts.schema` = structured output;
     *  `opts.imageAssetIds` = vision inputs from the installer's own CAS. A provider failure rejects with a
     *  {@link PluginLlmFailure}. capability: llm.quiet */
    quiet: (prompt: string, opts?: PluginQuietOptions) => Promise<string>;
  };

  readonly databank: {
    /** A canon write into the INSTALLER's OWN databank (indexed automatically, content-hash deduped). No
     *  chat scope, no host authority — your shelves are yours. capability: databank.ingest */
    ingest: (doc: { name: string; text: string }) => Promise<{ documentId: string }>;
  };

  readonly character: {
    /** Import a V2/V3 card (plain JSON) into the installer's OWN library — the same funnel a file upload
     *  takes (validation, dedup by importHash: `created:false` = byte-identical re-ingest).
     *  capability: character.ingest */
    ingest: (card: Record<string, unknown>) => Promise<{ characterId: string; created: boolean }>;
    /** Import a character from a PNG ASSET you already have in the installer's CAS (e.g. one `net.fetchAsset`
     *  just returned) — the SAME funnel `ingest` uses, but a PNG carries its embedded avatar through, so the
     *  character arrives WITH its art (the JSON `ingest` path cannot). A foreign/absent id rejects leak-free.
     *  capability: character.ingest */
    ingestAsset: (assetId: string) => Promise<{ characterId: string; created: boolean }>;
    /** Store YOUR plugin's own blob on one of the installer's OWN characters, under the reserved
     *  `data.extensions.plugin_<your-slug>` key (host-stamped — you cannot name another plugin's). Portable:
     *  survives export→import. A foreign/absent character rejects leak-free.
     *  capability: character.card_state */
    setCardData: (characterId: string, data: Record<string, unknown>) => Promise<void>;
    /** Read back your own per-card blob, or `null` when you have written none. capability: character.card_state */
    getCardData: (characterId: string) => Promise<Record<string, unknown> | null>;
    /** The installer's OWN characters whose blob from YOUR plugin holds any of `values` as a string, at any depth,
     *  each with its whole blob. Characters with identical blobs collapse to one match, so `characterId` names one
     *  holder, not every holder. Imported cards carry blobs too, so treat a match as data, not proof. Refuses more
     *  than `PLUGIN_CARD_DATA_FIND_MAX` values and answers at most that many distinct blobs. capability: character.card_state */
    findCardData: (values: readonly string[]) => Promise<readonly { characterId: string; data: Record<string, unknown> }[]>;
  };

  readonly events: {
    /** Subscribe to the closed trigger taxonomy. Delivery is pre-filtered to what the INSTALLER may see, and
     *  to human-caused (depth-0) facts unless the manifest opts into `matchAutomationEvents`. A fact your own
     *  plugins raised (a character one ingested, an entry one wrote) runs its handler one step deeper than the run
     *  that raised it, as a pubsub delivery does. A chain of such handlers stops after two steps: the next fact is
     *  not delivered. capability: events.subscribe */
    on: (type: ChatTriggerType | DomainTriggerType, handler: (fact: PluginTriggerFact) => void | Promise<void>) => void;
  };

  /** The PRIVATE event plane between the SAME installer's plugins — `plugin:<slug>:<name>` channels. Never a
   *  domain event, never automation, never another user. capability: plugin_events */
  readonly pubsub: {
    /** Publish on YOUR channel (slug host-stamped). Emitting to nobody is free. The payload is at most `PLUGIN_PUBSUB_PAYLOAD_MAX_BYTES`. Emits have an hourly
     *  rate ceiling; past it the emit rejects until the hour turns, whether anyone listens or not. A handler may
     *  answer an announcement with one of its own, but an emit from inside that answer's own delivery rejects with
     *  `PluginPubsubDepthError`, so plugins cannot wake each other, or themselves, in a loop. The same chain counts a
     *  trigger fact your plugins raised (see `events.on`), so a loop through either plane stops at the same depth. */
    emit: (name: string, data: Record<string, unknown>) => Promise<void>;
    /** Listen to one of the installer's plugins by slug. A slug not installed simply never fires. The
     *  handler runs with NO chat scope — put everything it needs in the payload. */
    on: (emitterSlug: string, name: string, handler: (event: { name: string; data: Record<string, unknown> }) => void | Promise<void>) => void;
  };

  readonly tools: {
    /** Register a model-callable tool. Your `name` is prefixed to `plugin_<slug'>_<name>`; `parameters` is
     *  raw JSON Schema (host-validated); the returned STRING is what the model reads, verbatim.
     *  capability: tools.register */
    register: (def: {
      name: string;
      /** Human-readable transcript label; defaults to your local name with spaces. */
      displayName?: string;
      /** Completed calls replay on later tool-capable turns. False keeps transient results out of history. */
      replayHistory?: boolean;
      description: string;
      parameters: Record<string, unknown>;
      handler: (args: unknown) => Promise<string>;
    }) => void;
  };

  readonly transforms: {
    /** A PROMPT transform: rewrites text on its way to the model. A short deadline, skip-on-failure, rooms
     *  the installer hosts only. `input.env.vars` arrives synchronously — no host call needed inside the
     *  deadline. capability: chat.transform */
    register: (def: {
      name: string;
      point: PromptTransformPoint;
      apply: (input: { draft: string; env: { chatId: string; vars: Record<string, string> } }) => Promise<PromptTransformOutcome>;
    }) => void;
    /** A DISPLAY transform: rewrites what the INSTALLER'S OWN SCREEN shows — after their macros and display
     *  regex, before markdown. No canon, no other viewer, skip-on-failure. capability: chat.transform */
    registerDisplay: (def: { name: string; apply: (input: { text: string; env: { chatId: string; messageId: string } }) => Promise<string> }) => void;
  };

  readonly macros: {
    /** A VALUE macro — `{{plugin_<slug'>_<name>}}`. No arguments (the engine is synchronous; your `resolve`
     *  runs once per turn and its answer is the substitution); degrades to "" on throw/overrun.
     *  capability: chat.transform */
    register: (def: { name: string; description: string; resolve: () => Promise<string> }) => void;
  };

  readonly net: {
    /** Host-performed fetch: allowlisted to your manifest's `netHosts` ONLY, GET/POST, with a deadline, a
     *  response size cap and an hourly rate ceiling, SSRF-guarded. The body is text — there are no bytes in the realm.
     *  capability: net.fetch */
    fetch: (url: string, init?: { method?: "GET" | "POST"; headers?: Record<string, string>; body?: string }) => Promise<{ status: number; body: string }>;
    /** Download a remote IMAGE into the installer's OWN storage and get back an assetId — allowlisted to your
     *  manifest's `netHosts` ONLY (the same hosts; its OWN larger hourly rate ceiling, so covers never starve
     *  your `fetch` budget), SSRF-guarded, and
     *  image-validated (magic bytes, not the server's Content-Type; dimension and size caps). You never see
     *  the bytes or a URL — only the assetId, which you can render in an `image`/`hero` node or hand to
     *  `character.ingestAsset`. Rejects on a non-image, an oversize download, or a blocked host.
     *  capability: net.fetch_asset */
    fetchAsset: (url: string) => Promise<{ assetId: string }>;
  };

  /** The declarative UI plane — see the authoring guide's "The UI plane" and the oracle-deck example.
   *  capability: ui.surface (all of it), except `registerFrame` — capability: ui.frame. */
  readonly ui: {
    /** Register a surface at activation (resident — rebuilt on re-activation, dropped on disable). An
     *  invalid spec is a registration refusal (logged, surface absent), never activation-fatal. */
    register: <const TSpec extends PluginSurfaceSpec = PluginSurfaceSpec>(def: {
      id: string;
      anchor: PluginSurfaceAnchor;
      title: string;
      tier: PluginSurfaceTier;
      toolName?: string;
      spec?: TSpec;
      onAction?: (a: { actionId: PluginSurfaceActionId<TSpec>; values: Record<string, string>; chat: ChatHandle | null }) => void | Promise<void>;
    }) => void;
    /** Publish the state your spec's `{ $state }` bindings resolve against (size-capped, replaces whole).
     *  With `chat`: a PER-ROOM row (only that room sees it); without: one plugin-wide row. */
    setState: (surfaceId: string, state: Record<string, unknown>, chat?: ChatHandle) => Promise<void>;
    /** Register a command: `/plugin <slug> <name> …`, the palette, and optional host-owned placements.
     *  A command with no placement stays reachable through those two doors. Declare typed `args` (at most `PLUGIN_COMMAND_ARGS_DECLARED_MAX`) and `values` arrives validated; the raw
     *  remainder always arrives as `args`. Inside a room the command's invocation carries that room — reach
     *  it via `chat.current()`. */
    registerCommand: <const TArgs extends readonly PluginCommandArgDeclaration[] = readonly []>(
      def: {
        name: string;
        describe: string;
        // Inference reads the loose declaration so one invalid arg cannot collapse `values` to the open bag.
        args?: TArgs & readonly PluginCommandArgSpec[];
        group?: string;
        placements?: readonly PluginCommandPlacement[];
      } & (
        | { composerDraft: true; onRun: (a: { args: string; values: PluginCommandValuesFor<TArgs>; draft: string }) => string | Promise<string> }
        | { composerDraft?: never; onRun: (a: { args: string; values: PluginCommandValuesFor<TArgs> }) => void | Promise<void> }
      ),
    ) => void;
    /** A transient house toast, prefixed with your plugin's name (host-stamped), at most `PLUGIN_TOAST_MAX_CHARS`
     *  chars, with a per-plugin cooldown of `PLUGIN_TOAST_COOLDOWN_SECONDS`. Delivered on the round-trip the person just made — the durable channel is
     *  `notifications.post`. */
    toast: (level: PluginToastLevel, message: string) => Promise<void>;
    /** Open one of YOUR OWN registered `dialog` surfaces — only ever as the outcome of a round-trip the
     *  person initiated (a spontaneous modal is unspellable). An unknown id is dropped. */
    openDialog: (surfaceId: string) => Promise<void>;
    /** THE ESCAPE HATCH — your own document (html + css, verbatim) in an isolated frame: opaque origin, no
     *  network, html and css each length-capped, at most `PLUGIN_FRAME_SURFACES_MAX` frames. Anchors: the application's `PLUGIN_ANCHOR_TIERS` map decides;
     *  today every anchor except `chat-settings-section` and `message-footer`.
     *  There is no `orb` inside a frame. It reaches the host by
     *  `parent.postMessage({ orbPluginFrameCall: { callId, fn, args } }, "*")`, where `fn` is one of the
     *  functions `ui.host` proxies for a scripted surface, `args` is that function's opaque wire input, and the call is
     *  re-gated against this plugin's grants. The answer arrives as `{ orbPluginFrameResult: { callId, ok, value } }` or, on any refusal, `{ callId, ok: false, error: "refused" }`, with at most the application's `PLUGIN_FRAME_CALLS_IN_FLIGHT_MAX` calls in flight.
     *  Frame code must check that `event.source === parent` before obeying a received message, because other
     *  frames on the same page can post to it. See the pocket-arcade example. capability: ui.frame */
    registerFrame: (def: { id: string; anchor: PluginSurfaceAnchor; title: string; html: string; css?: string }) => void;
  };
}

// ── the browser-guest surface (`orb.ui(1)` in ui.js — Tier C, `tier: "scripted"` surfaces) ──────────────────

/** What a scripted surface's event handler receives: the surface it happened on, the interaction, and the
 *  whole current form draft (so a handler reads one consistent bag). */
interface PluginUiEvent {
  readonly surfaceId: string;
  readonly event: { readonly type: "action"; readonly actionId: string } | { readonly type: "field"; readonly name: string; readonly value: string };
  readonly values: Record<string, string>;
}

/** The `ui.js` realm: compute trees locally, at native latency. Same determinism law as the server guest
 *  (no Date, no Math.random); a hung handler is terminated from outside and the surface collapses to null.
 *  The three rules that keep a scripted surface alive: render something immediately, never block, and batch
 *  host calls at startup (each one is a real network round-trip). Its contract is the application's
 *  `PluginHostV1` members it shares, the `UI_PROXYABLE_HOST_FUNCTIONS` relay with its argument schemas, and
 *  `PluginUiGuestEvent`. */
interface PluginUiV1 {
  readonly version: 1;
  /** Display-only feature detection — the server re-gates every relayed call against the stored grant. */
  readonly grants: readonly string[];
  readonly clock: { nowEpochMs: () => number };
  readonly random: { next: () => number };
  readonly log: {
    info: (msg: string) => void;
    warn: (msg: string) => void;
    error: (msg: string) => void;
  };
  /** The SAME free token-count estimator as `orb.host(1).tokens` — computed locally in this realm, no
   *  round-trip, no capability. */
  readonly tokens: {
    count: (text: string) => number;
  };
  /** Publish a WHOLE tree (same vocabulary as a static spec) for one of YOUR registered scripted surfaces.
   *  Retained-mode: the app diffs; a render for a surface you did not register is dropped with a log line. */
  render: (surfaceId: string, tree: PluginSurfaceSpec) => void;
  /** ONE handler per guest; a second call replaces the first. Events arrive locally — no network. */
  onEvent: (handler: (event: PluginUiEvent) => void | Promise<void>) => void;
  /** The admitted host proxy subset; each call is re-gated server-side against the stored grant. A refused or
   *  failed call rejects with a {@link PluginUiHostCallError}. */
  readonly host: {
    /** Room reads use the surface's mounting room; no guest-supplied room handle is accepted. */
    readonly chat: {
      listMessages: (opts?: { limit?: number }) => Promise<readonly PluginMessageView[]>;
      getVariables: () => Promise<Record<string, string>>;
    };
    readonly variables: {
      get: (key: string) => Promise<string | null>;
      set: (key: string, value: string) => Promise<void>;
      delete: (key: string) => Promise<void>;
    };
    readonly storage: {
      get: (key: string) => Promise<string | null>;
      set: (key: string, value: string) => Promise<void>;
      delete: (key: string) => Promise<void>;
      list: (prefix?: string) => Promise<readonly string[]>;
      compareAndSet: PluginHostV1["storage"]["compareAndSet"];
    };
  };
}
