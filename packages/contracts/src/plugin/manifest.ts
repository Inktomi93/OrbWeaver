// @orb/contracts/plugin — the manifest + capability vocabulary. The Zed/WASM-component
// SHAPE borrow D46 named (copy the manifest/capability shape, NOT the runtime). `PLUGIN_CAPABILITIES` is the
// ONE closed capability axis: the manifest DECLARES a subset, the grant RECORDS the confirmed subset, and each
// member maps to a concrete host-side enforcement (coded as `HOST_FUNCTION_CAPABILITY` in host-v1.ts).
// The manifest is the install-time structural trust edge — every field is bounded here so a malformed bundle
// is refused before any guest code runs. A well-formed `hostVersion` is compatibility data: the lifecycle
// funnel compares it with {@link PLUGIN_HOST_VERSIONS} and raises its distinct unserved-version refusal.

// Strip mode: these schemas also read imported files and stored rows, which can carry keys this release does not declare; the wire parses a strict form (`strictTwin` or a `.strict()` view).
import type { Branded } from "@orb/kit/ids";
import { brandedId } from "@orb/kit/ids";
import { SEMVER_RE } from "@orb/kit/semver";
import { z } from "zod";
import { isPluginProviderId, pluginNameOfProviderId } from "../inference/provider-id.ts";
import type { ProviderDef } from "../inference/provider-schema.ts";
import { authoredProviderDefSchema, providerDefSchema, withoutRetiredTasks } from "../inference/provider-schema.ts";
import { PLUGIN_SURFACES_MAX, pluginSurfaceDeclarationSchema } from "./surface-declaration.ts";

/** The closed capability axis. A manifest declares a SUBSET; a new capability is a member here + a
 *  host-function row in `CAPABILITY_HOST_FUNCTIONS` (host-v1.ts) — a capability with no function (or a
 *  function with no capability) fails `tsc` at that map. Order is the confirm-dialog display order. */
export const PLUGIN_CAPABILITIES = [
  "chat.read", // listMessages / getVariables / current()
  "chat.variables.write",
  "chat.quick_reply",
  "chat.transform", // D50 PromptTransform registration
  // The world-info READ half — the benign read-symmetry of `worldinfo.write` below. It lists the
  // books ATTACHED to the invocation chat + their entries: the room's own lore, member-visible, owner-scoped by
  // construction (the bridge resolves the installer's Principal, the attachment gate is the write path's own
  // `isBookAttachedToChat`). BENIGN band (neither spend nor risk): a read of lore the room already renders, never
  // a write and never reaching a book the invocation was not admitted to. It sits BEFORE `worldinfo.write` so a
  // reader scanning "what can this do with my lorebooks" meets the read then the write — benign before risk.
  "worldinfo.read",
  "worldinfo.write",
  "global_vars", // the installing user's {{getglobalvar}} namespace
  "storage.kv", // plugin-private KV
  // The CAS asset READ. A guest reads back the bytes + mime of an asset in the
  // INSTALLER's OWN CAS (e.g. an image it just generated via `imagery.generate`). Owner-scoped by construction:
  // the bridge resolves the installer's Principal and calls the assets domain's OWNER-GATED `readOwnedAssetBytes`,
  // so a guest names an id but can only ever read its own; a foreign/absent id is the leak-free `null`
  // (indistinguishable — no existence oracle). BENIGN band (neither spend nor risk): reading the installer's own
  // stored bytes touches no paid budget and leaves no sandbox, and the read is size-capped host-side.
  "assets.read",
  // The first-party RETRIEVAL read. A guest runs semantic document search over the
  // INSTALLER's OWN indexed corpus (the vectors-extension parity — plugins consume first-party RAG instead of
  // hand-rolling it). Owner-scoped by construction: the bridge closes the installer's `ownerId` over the search
  // scope, so a guest names only the query text and can search no other owner's library. The active embedding
  // connection may be hosted and paid: the query can leave the box under the installer's credential. Consent
  // names that reach and the bridge claims a per-plugin hourly rate slot before the search op. It sits beside
  // `assets.read` for the library-read vocabulary, but belongs to the spend/risk band for consent.
  "search.query",
  "notify",
  "ui.surface", // draw its own house-rendered panels/controls (NOT spend, NOT admin-gated — renders only for the installer)
  // The ESCAPE HATCH, and the one UI capability that is RISK class: a `frame` surface runs the plugin's OWN
  // interface code inside an isolated (opaque-origin, `default-src 'none'`, no `connect-src`) document. It reaches
  // no session, no storage, no app DOM and no sibling frame — but it CAN beacon out over WebRTC/STUN, which no CSP
  // directive Chromium recognizes can close, and in WebKit over a `<link rel=preconnect>`, which no directive covers.
  // Its consent line says exactly that. It sits ADJACENT to `ui.surface` rather than in the reach band beside `net.fetch` because it
  // is the escalation OF that row — a reader deciding "what may this plugin draw" must weigh both in one place.
  "ui.frame",
  "turn.trigger", // SPEND
  "imagery.generate", // SPEND
  "llm.quiet", // SPEND — a non-canon generation on the installer's own summarize-role connection; writes NOTHING
  // The two CANON-WRITE-INTO-YOUR-OWN-LIBRARY capabilities. A scraper
  // plugin ingests into the INSTALLER's own databank / character library — owner-scoped by construction (the
  // bridge closes the installer over the write op; a guest can name no other owner), so past the grant the risk
  // is the installing user's own, exactly like `storage.kv`. They are NOT `net.fetch`/`llm.quiet`-class SPEND:
  // they touch no paid credential and no external host, only the box's own local write + derived-index compute,
  // which is why neither carries an hourly rate floor (the ≤32-in-flight cap + the workload system's own bounds
  // + importHash dedup are the ceiling — the same posture `storage.kv` writes take). Each gets its OWN consent
  // line: a canon write is a distinct reach a person weighs separately from "show its own panels".
  "databank.ingest", // ingest a text document into the installer's OWN databank (a Data Bank scraper)
  "character.ingest", // ingest a V2/V3 card into the installer's OWN character library (a hub-import scraper)
  // PER-CARD PLUGIN STATE (D148, the V2-card-`extensions`-object parity arm).
  // A plugin stores + reads its OWN blob under the RESERVED `data.extensions.plugin_<slug>` key on one of the
  // installer's OWN characters (`host.character.setCardData`/`getCardData`). Its OWN consent line ("store its own
  // data on your characters"): the reach is a distinct one a person weighs apart from "ingest a card" — this
  // MUTATES an EXISTING character the installer already owns, not a fresh import. BENIGN band, and even cheaper
  // than the two ingest capabilities beside it: owner-scoped by construction (the bridge stamps the slug + closes
  // the installer over the write, so no other owner and no other plugin's `plugin_<otherslug>` key is
  // expressible), it touches no paid credential, no external host, and it is METADATA not content — the write
  // never recomputes `contentHash` or re-indexes the character (D148 clause d). It sits right after the two
  // library-write capabilities because a reader scanning "what can this do to my characters" meets all three
  // together.
  "character.card_state",
  "events.subscribe",
  // The PRIVATE plugin-event plane: emit + subscribe to `plugin:<slug>:<name>` events among the SAME
  // installer's plugins. BENIGN band (neither spend nor risk): it is installer-scoped, never touches a domain/
  // chat bus, never becomes a TriggerFact, and never crosses to another user (the forgery wall). It sits beside
  // `events.subscribe` because both are event reach — one over the closed domain taxonomy, one over the plugin's
  // own private vocabulary.
  "plugin_events",
  "tools.register", // D48 tool-use registry, source (b)
  "net.fetch", // requires netHosts
  // The REMOTE-IMAGE-INTO-CAS capability. `host.net.fetchAsset(url)` downloads an
  // image from a manifest-allowlisted host through the SAME audited SSRF egress wall, but a SEPARATE hourly
  // image-download belt from `net.fetch` (EGRESS DELTA ZERO — a plugin that can `net.fetch` a host can already GET its bytes),
  // runs the remote-image guard, and writes the bytes into the INSTALLER's OWN CAS, returning an assetId. It is
  // its OWN consent line rather than folded into `net.fetch` because it adds a CAS-WRITE (a durable asset in
  // your library) on top of the identical egress reach: a plugin granted `net.fetch` to call a text API must
  // not silently also mint images into your storage. Like `net.fetch` it is one of the egress capabilities and
  // so REQUIRES `netHosts` (the biconditional below). SPEND-band-adjacent by REACH (it reaches the open
  // internet) but it draws no paid credential — the CAS write is the installer's own local storage, the
  // `character.ingest` posture — so it sits beside `net.fetch` (both reach the internet, weighed together).
  "net.fetch_asset", // requires netHosts (an egress capability)
] as const;
export type PluginCapability = (typeof PLUGIN_CAPABILITIES)[number];

/** The membrane majors this build serves. ONE contract-owned tuple feeds both install-time lifecycle
 *  compatibility and `orb.host(major)` at guest runtime, so a bundle cannot install under a major the realm
 *  then refuses (or vice versa). The manifest schema deliberately accepts any positive integer major: an
 *  unsupported but well-formed value must survive structural parsing to reach the caller-distinguishable
 *  lifecycle error. */
export const PLUGIN_HOST_VERSIONS = [1] as const;

/** The capabilities that PERFORM allowlisted egress and therefore REQUIRE `netHosts` (the SSRF wall). Both
 *  `net.fetch` (text) and `net.fetch_asset` (a remote image → the installer's CAS) reach the network through
 *  the SAME manifest allowlist but separate hourly rate belts; declaring EITHER requires ≥ 1 host, and a host
 *  list is meaningless without at least one of them (the biconditional's integrity is the SSRF allowlist's).
 *  Derived once so a third egress capability lands in ONE place instead of a hand-updated `||` chain. */
const EGRESS_CAPABILITIES = ["net.fetch", "net.fetch_asset"] as const satisfies readonly PluginCapability[];

// THE MINT'S BYTE BUDGET. `pluginToolWireName` (`registrations.ts`) mints
//  `plugin_<slug'>_<name>` where `slug'` doubles every hyphen, and the ONE registry grammar `TOOL_NAME_RE`
//  (`packages/server/src/domain/tool-use/contract/params.ts`) refuses a name over 64 bytes. Contracts
//  cannot import server (the cake), so the 64 here must match that regex,
//  never a second guess at the number.
//
//  THE TWO BOUNDARIES ARE PROVABLY SUFFICIENT. Bounding `slug` HERE (the manifest parse,
//  this file) and the guest-local tool `name` at the membrane's `tools.register` trust boundary
//  (`infra/plugin-host/membrane.ts`) moves the refusal to the SAME call the author made, and the two
//  boundaries are provably sufficient: a slug ≤ {@link PLUGIN_SLUG_MAX} and a name ≤
//  {@link PLUGIN_TOOL_NAME_LOCAL_MAX} can NEVER mint past 64 bytes (the arithmetic below is the proof),
//  so `registerPluginTool`'s regex test is a pure backstop — unreachable by construction for
//  a plugin-sourced name, kept loud in case a future caller bypasses either boundary.
const PLUGIN_TOOL_WIRE_NAME_MAX = 64;
/** `PLUGIN_TOOL_NAME_PREFIX.length` (`registrations.ts`, the literal `"plugin_"`) restated as a number so
 *  the arithmetic below reads as arithmetic rather than a bare `7`. A same-package import here would reach
 *  BACK into `registrations.ts`, which itself type-imports `./ui.ts` — this file's own downstream
 *  consumer — so the tie is a literal rather than a second
 *  import edge. Keep it equal to that prefix length. */
const PLUGIN_TOOL_WIRE_NAME_PREFIX_LEN = 7;
// The install slug's hard cap: 20 bytes. The longest shipped slug (`research-familiar`,
//  `packages/showcase-plugins/bundles/research-familiar/manifest.json`) is 17, so this clears real slugs with
//  margin. It is the DOMINANT term in the budget below because the mint doubles
//  every hyphen — one byte of slug can cost two bytes of wire name.
const PLUGIN_SLUG_MAX = 20;
/** The guest-local tool name's hard cap — DERIVED, not independently chosen. The mint is
 *  `prefix + slug' + "_" + name`; `slug'` doubles only the HYPHENS in `slug` (not every byte), so its
 *  worst case (a slug of `PLUGIN_SLUG_MAX` bytes that is one leading alnum char plus ALL hyphens, the
 *  maximum `SLUG_RE` admits) is `2 * PLUGIN_SLUG_MAX - 1` bytes, not `2 * PLUGIN_SLUG_MAX` — the `-1`
 *  that separator's own `+1` immediately cancels, which is why the formula below has no `-1`/`+1` of its
 *  own. Raising `PLUGIN_SLUG_MAX` automatically SHRINKS this instead of silently reopening the overrun
 *  this budget closes. A real tool name (`advance_clock`, 13 bytes,
 *  `packages/showcase-plugins/bundles/story-clocks/main.ts`) clears it with margin. Consumed by
 *  `PLUGIN_TOOL_NAME_RE` (`ui.ts`) — the SAME grammar the membrane's `tools.register` trust boundary and
 *  the `tool-card` surface's `toolName` linkage both enforce (one grammar, both boundaries). */
export const PLUGIN_TOOL_NAME_LOCAL_MAX = PLUGIN_TOOL_WIRE_NAME_MAX - PLUGIN_TOOL_WIRE_NAME_PREFIX_LEN - 2 * PLUGIN_SLUG_MAX;

/** A lowercase slug, unique per installing owner — NOT reverse-DNS (nothing federates; a slug is what users
 *  type and logs show). Also the tool namespace prefix root. Length capped at {@link PLUGIN_SLUG_MAX} (the
 *  wire-mint budget above), tighter than an arbitrary "reasonable identifier" cap would otherwise need to be. */
const SLUG_RE = new RegExp(`^[a-z0-9][a-z0-9-]{1,${PLUGIN_SLUG_MAX - 1}}$`);
export type PluginSlug = Branded<"PluginSlug">;
/** The slug as a STANDALONE input schema — the manifest field's own grammar, exported so a transport verb
 *  that takes a slug (`plugin.uninstallForAllUsers`) validates with the ONE rule rather than re-spelling a
 *  length cap that would drift from it. Same regex object, so the two can never disagree. */
export const pluginSlugSchema = z.string().regex(SLUG_RE).pipe(brandedId("PluginSlug")) satisfies z.ZodType<PluginSlug, string>;
/** An exact hostname `net.fetch` may reach (the SSRF posture; the per-request enforcer is `validateUrl`
 *  in the egress module, see below).
 *
 *  A CHARSET REGEX IS NOT A GRAMMAR, AND USING ONE HERE IS A HOLE. `hostAllowed` in
 *  `server/src/infra/network/egress.ts` treats a LEADING-DOT entry as a SUFFIX WILDCARD
 *  (`if (e.startsWith(".")) host.endsWith(e)`), and a charset test like `/^[a-z0-9.-]+$/` happily accepts
 *  `.com` — so a manifest could declare one entry and reach EVERY `.com` host, in direct contradiction of this
 *  field's "exact hostname" contract. It also accepts `-.-`, `...`, `example..com`, `-example.com`, and 64+ char
 *  labels. `z.hostname()` (a real RFC hostname grammar) rejects all of them.
 *
 *  ONE acceptance WIDENING, and it is deliberate: `z.hostname()` is case-insensitive, so `API.Example.com`
 *  now installs. That reaches no new host — the SAME `hostAllowed` lowercases every entry (`entry.toLowerCase()`)
 *  and compares it against `normalizeHost(url.hostname)` (also lowercased, trailing dot stripped), so an
 *  uppercase entry resolves to exactly the host its lowercase spelling would. Refusing the spelling at install
 *  would only reject a manifest the enforcer already normalizes. **These two sites are coupled: if
 *  `hostAllowed` ever stops normalizing case, this schema must pin lowercase again.**
 *
 *  That normalization is symmetric for CASE but not for the TRAILING DOT: `z.hostname()` also accepts the
 *  FQDN form `example.com.`, and `hostAllowed` lowercases an entry WITHOUT stripping its trailing dot while
 *  `normalizeHost` strips it from the REQUEST host — so a trailing-dot entry matches nothing and is a silent
 *  fail-closed dud (the plugin installs; its fetches are all refused). Fail-closed is the safe direction, so
 *  this is a usability wart, not a hole; if it ever needs fixing, fix it in `hostAllowed` (strip both sides),
 *  never by loosening the match.
 *
 *  IP LITERALS are NOT refused here — the
 *  real enforcer is `validateUrl` in that same egress module, which blocks every IP-literal host on the
 *  non-owner-configured path (`blockEgress("ip-literal", …)`), which is the path plugin `net.fetch` takes.
 *
 *  EXPORTED because the re-grant consent act needs the SAME grammar: `plugin.setGrant` makes the caller
 *  ACKNOWLEDGE the exact host list it displayed, and validating that echo against a second, hand-rolled host
 *  rule is how the two spellings drift. One grammar, both boundaries. */
export const pluginNetHostSchema = z.hostname();
/** The longest display name a plugin manifest declares. */
export const PLUGIN_NAME_MAX = 80;
const DESCRIPTION_MAX = 500;
const AUTHOR_MAX = 120;
/** The per-manifest `netHosts` ceiling. Exported for TWO consumers, and it is deliberately ONE constant:
 *  the client says the ceiling out loud next to a host list (the consent screen
 *  asserted the list was exhaustive but gave no way to check it against the declared cap), and the re-grant
 *  acknowledgement echo (`plugin.setGrant`) bounds its array by it, since an echo can never legitimately
 *  name more hosts than a manifest may declare.
 *
 *  16 is a LEGITIMATE aggregator plugin's honest need: ~2 hosts per integrated service (API + art CDN —
 *  netHosts matching is exact, so a CDN is its own
 *  consent line), and the six-hub card-atlas already spends 10. The ceiling stays a consent-screen bound
 *  (a list a person can actually read), never a security wall — every host is still individually consented
 *  and individually SSRF-pinned. */
export const NET_HOSTS_MAX = 16;
const ENGINE_VERSION_MAX = 40;
const ENGINE_COMMIT_MAX = 64;

/** Build provenance — the engine the bundle was built/tested against. Persisted on the plugins row + surfaced in the read/list views so a mismatch
 *  against the RUNNING engine is VISIBLE (display/warn only in v1 — never a hard install gate). OPTIONAL
 *  block: a hand-authored bundle (esbuild + a text manifest) can't always produce provenance; when present,
 *  `engineVersion` is required (declared, trivially producible by any author) and `engineCommit` is
 *  best-effort (a hand-rolled sample can't emit a repo commit — only our build tooling can). */
export const pluginBuiltAgainstSchema = z
  .object({
    engineVersion: z.string().min(1).max(ENGINE_VERSION_MAX),
    engineCommit: z.string().max(ENGINE_COMMIT_MAX).optional(),
  })
  .strip()
  .describe("The engine version/commit the plugin was built against; display+warn provenance, not an install gate.");
export type PluginBuiltAgainst = z.infer<typeof pluginBuiltAgainstSchema>;

/** The zip's METADATA entry — the manifest itself. */
export const PLUGIN_MANIFEST_ENTRY = "manifest.json";
/** The zip's SERVER-guest entry (`manifest.entry`) — one pre-bundled ES script, no module loader. */
export const PLUGIN_MAIN_ENTRY = "main.js";
/** The zip's optional CLIENT-guest entry (`manifest.uiEntry`) — the Tier-C
 *  `ui.js` that runs in the browser QuickJS worker. THREE names is the whole bundle vocabulary, and the three
 *  constants are exported so the zip allow-list, the packer and the schema all derive from ONE home rather than
 *  three "ui.js" literals that can drift apart (the allow-list IS the path-traversal wall: only exact names are
 *  ever admitted, so a name that drifts silently un-admits a real entry or admits an unintended one). */
export const PLUGIN_UI_ENTRY = "ui.js";

/** The compressed install unit's byte ceiling. Shared by every producer and consumer of bundle bytes so a
 * folder packer, a git transport, a browser preview and the authoritative server funnel cannot disagree. */
export const PLUGIN_BUNDLE_MAX_BYTES = 1_048_576;
/** The modification time every bundle packer stamps on each zip entry, so the same files pack to the same bytes.
 *  @remarks A civil time with no zone, on purpose: a zip entry's DOS date has no zone and fflate fills it through
 *  local getters, so an epoch number packs different bytes on hosts in different time zones. */
export const PLUGIN_BUNDLE_ENTRY_MTIME = "1980-07-01T00:00:00";
/** The owner-only download of an install's bundle zip, the unit every install source and the distribution take (D147,
 *  D280): `GET /api/plugin-bundle/:pluginId`. */
export const PLUGIN_BUNDLE_ROUTE = "/api/plugin-bundle";
/** The exact SHA-256 identity of one fetched plugin bundle. URL consent echoes this value so the server can
 *  refuse when the bytes at the source move between preview/check and install/upgrade. */
export type PluginBundleHash = Branded<"PluginBundleHash">;
export const pluginBundleHashSchema = z
  .string()
  .regex(/^[0-9a-f]{64}$/u)
  .pipe(brandedId("PluginBundleHash")) satisfies z.ZodType<PluginBundleHash, string>;
/** The decompressed ceiling for either guest script entry. */
export const PLUGIN_SCRIPT_ENTRY_MAX_BYTES = 1_048_576;
/** The decompressed ceiling for `manifest.json`. */
export const PLUGIN_MANIFEST_ENTRY_MAX_BYTES = 65_536;

/** The zip's optional BUNDLE-ASSET directory — the ONE prefix under which a bundle may ship
 *  static IMAGE bytes (a sprite pack, decorative art) that `install`/`upgrade` extract into the INSTALLER's own
 *  CAS. It is the one admitted entry class that is a PREFIX rather than an exact name, so
 *  it is also the only place a path could ever be attacker-shaped — {@link PLUGIN_UI_ASSET_ENTRY_RE} is what
 *  keeps that from being true (see its own note). */
export const PLUGIN_UI_ASSETS_DIR = "ui/assets/";
/** The ONE spelling an admitted asset entry may have: `ui/assets/<name>`, FLAT (no second level), with `<name>`
 *  drawn from a conservative filename alphabet and starting on an alphanumeric.
 *
 *  THIS REGEX IS THE PATH-TRAVERSAL WALL, and it works by not being able to SPELL an escape rather than by
 *  filtering known-bad shapes: `..` cannot match (the first character must be alphanumeric), `/` and `\` are
 *  outside the alphabet so no second segment and no Windows separator is expressible, a leading `/` or `./`
 *  fails the anchored `ui/assets/` prefix, and a NUL/newline/space/unicode-lookalike is simply not in the
 *  class. There is nothing to normalize, because nothing that would need normalizing is admitted. */
export const PLUGIN_UI_ASSET_ENTRY_RE = /^ui\/assets\/[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
/** How many `ui/assets/` entries ONE bundle may ship. A sprite pack is the shape this exists for,
 *  so 64 is generous; the cap is here because an entry COUNT is a
 *  bomb dimension the per-entry caps do not bound — 10 000 one-byte entries cost 10 000 CAS writes and 10 000
 *  junction rows at install time. */
export const PLUGIN_UI_ASSETS_MAX_COUNT = 64;
/** The DECOMPRESSED cap on ONE bundle asset. A cover/sprite that needs more than this is a plugin shipping
 *  something other than interface art. */
export const PLUGIN_UI_ASSET_MAX_BYTES = 2_097_152;
/** The DECOMPRESSED cap ACROSS every bundle asset — the aggregate the per-entry cap cannot express, and the
 *  half of the bomb guard that matters once a bundle may carry many entries: `count × per-entry` is 128 MiB,
 *  which is not a bound anyone wants a 1 MiB upload to be able to reach. Paired with the 1 MiB COMPRESSED input
 *  cap (`MAX_BUNDLE_BYTES`, the substrate's), this states the amplification ceiling directly — 8:1 — which is a
 *  stronger and simpler guard than a per-entry ratio, because a ratio computed per entry says nothing about
 *  what the entries sum to. */
export const PLUGIN_UI_ASSETS_TOTAL_MAX_BYTES = 8_388_608;
// Provider definitions are metadata but each becomes a deployment-global registry row + contribution write
//  on activation. Bound the fan-out at the manifest trust edge, like capabilities and bundle assets.
export const PLUGIN_PROVIDERS_MAX = 16;

interface ProviderManifestFields {
  readonly id: string;
  readonly capabilities: readonly PluginCapability[];
  readonly netHosts?: readonly string[] | undefined;
  readonly providers?: readonly ProviderDef[] | undefined;
}

/** The WHATWG URL global exists in every runtime that consumes contracts (Node and browsers), while this
 * package deliberately carries neither the DOM nor Node ambient library. Keep the structural surface to the
 * one parsed field the trust check needs. `providerDefSchema` has already admitted the input through `z.url()`.
 */
const WhatwgUrl = Reflect.get(globalThis, "URL") as new (input: string) => { readonly hostname: string };

function refineFixedProviderHost(args: {
  readonly provider: ProviderDef;
  readonly index: number;
  readonly manifest: ProviderManifestFields;
  readonly ctx: z.RefinementCtx;
  readonly declaresEgress: boolean;
}): void {
  const { provider, index, manifest, ctx, declaresEgress } = args;
  if (provider.baseUrl === undefined) {
    return;
  }
  if (!declaresEgress) {
    ctx.addIssue({ code: "custom", message: "a provider with a fixed baseUrl requires an egress capability", path: ["capabilities"] });
  }
  // This is the egress enforcer's exact identity: request hosts are URL-normalized, lowercased, and have one
  // trailing root dot stripped; allowlist entries are lowercased but otherwise literal. Thus a mixed-case
  // declaration matches, while a trailing-dot netHosts entry remains the enforcer's fail-closed dud.
  const providerHost = new WhatwgUrl(provider.baseUrl).hostname.toLowerCase().replace(/\.$/u, "");
  const hostDeclared = (manifest.netHosts ?? []).some((host) => host.toLowerCase() === providerHost);
  if (!hostDeclared) {
    ctx.addIssue({
      code: "custom",
      message: `provider baseUrl host "${providerHost}" must be declared in netHosts`,
      path: ["providers", index, "baseUrl"],
    });
  }
}

/** Cross-field provider trust checks kept together: namespace identity and fixed-host egress consent are one
 * install-time decision over the fully parsed manifest, not properties `providerDefSchema` can judge alone. */
function refineManifestProviders(manifest: ProviderManifestFields, ctx: z.RefinementCtx, declaresEgress: boolean): void {
  const seenProviderIds = new Set<ProviderDef["id"]>();
  for (const [index, provider] of (manifest.providers ?? []).entries()) {
    if (!isPluginProviderId(provider.id) || pluginNameOfProviderId(provider.id) !== manifest.id) {
      ctx.addIssue({
        code: "custom",
        message: `a plugin provider id must be plugin:${manifest.id}/<id>`,
        path: ["providers", index, "id"],
      });
    }
    if (seenProviderIds.has(provider.id)) {
      ctx.addIssue({ code: "custom", message: `duplicate provider id "${provider.id}"`, path: ["providers", index, "id"] });
    }
    refineFixedProviderHost({ provider, index, manifest, ctx, declaresEgress });
    seenProviderIds.add(provider.id);
  }
}

/** The bundle manifest (`manifest.json` in the zip; the FULL validated copy is persisted for provenance and
 *  re-validated on load). `netHosts` ⟺ an egress capability: declaring one requires ≥ 1 host, and a host list
 *  is meaningless without one. Every fixed provider `baseUrl` additionally names one of those exact hosts;
 *  provider dispatch leaves the guest membrane and must not mint undeclared reach. `uiEntry` ⇒ `ui.surface`
 *  and `surfaces` ⇒ `ui.surface` or `ui.frame` are the cross-field gates over the UI vocabulary (see the
 *  fields). */
export const pluginManifestSchema = z
  .object({
    id: z.string().regex(SLUG_RE),
    name: z.string().min(1).max(PLUGIN_NAME_MAX),
    // The plugin's OWN semver (display + upgrade ordering), distinct from `hostVersion` (the membrane major).
    version: z.string().regex(SEMVER_RE),
    hostVersion: z.int().positive(), // structural major; lifecycle parsing checks the served tuple
    entry: z.literal(PLUGIN_MAIN_ENTRY), // ONE fixed entry file in the bundle (the guest has no module loader)
    /** The OPTIONAL Tier-C client entry. Present ⇒ the bundle carries a third
     *  zip entry, `ui.js`, which runs in the BROWSER's QuickJS worker for the plugin's `tier:"scripted"`
     *  surfaces. Additive-optional by the host-evolution law: an existing two-entry bundle installs
     *  unchanged, and a guest feature-detects the plane through `grants`, never through this field.
     *  A fixed LITERAL, not a free path, for the same reason `entry` is: the zip allow-list admits exactly the
     *  names it knows, so path traversal is not expressible rather than merely filtered. */
    uiEntry: z.literal(PLUGIN_UI_ENTRY).optional(),
    description: z.string().max(DESCRIPTION_MAX),
    author: z.string().max(AUTHOR_MAX).optional(),
    capabilities: z.array(z.enum(PLUGIN_CAPABILITIES)).max(PLUGIN_CAPABILITIES.length),
    /** WHERE the surfaces this bundle registers appear, declared beside the registrations because the approval
     *  screen renders from the bundle's bytes and a surface's placement is otherwise known only to a runtime
     *  `host.ui.register`/`host.ui.registerFrame` call. Each entry repeats that call's own `id`, `anchor` and
     *  `title`, so the approval can say "a page under Plugin pages, titled Two Dice" before the person approves;
     *  the plugin toolchain's `check` refuses an entry no registration in the authored source backs.
     *  Additive-optional: an existing bundle installs unchanged and simply says nothing about placement. */
    surfaces: z.array(pluginSurfaceDeclarationSchema).max(PLUGIN_SURFACES_MAX).optional(),
    /** Optional provider DATA this plugin contributes while enabled. The wire stays the closed `WIRES` enum
     *  inside `providerDefSchema`; a plugin can select a shipped backend, never add one. IDs are additionally
     *  pinned to this manifest's own slug below, before bundle bytes can persist. A fixed `baseUrl` is egress
     *  outside the guest membrane, so the cross-field checks below require the same declared capability and
     *  exact-host consent as guest fetch. A feature key this build does not know is refused with its path. */
    providers: z.array(authoredProviderDefSchema).max(PLUGIN_PROVIDERS_MAX).optional(),
    netHosts: z.array(pluginNetHostSchema).max(NET_HOSTS_MAX).optional(),
    /** The cascade opt-in — mirrors an automation rule's `matchAutomationEvents` column.
     *  `false`/absent (fail-closed default) ⇒ the plugin's `events.on` handlers receive ONLY human-plane
     *  (depth-0) facts; a depth ≥ 1 automation/plugin-caused fact is suppressed. `true` ⇒ cascade facts deliver
     *  up to the HARD depth cap (which applies regardless). ONE guard, two consumers (rules + plugins) — a
     *  loop can never be laundered through a plugin. */
    matchAutomationEvents: z.boolean().optional(),
    builtAgainst: pluginBuiltAgainstSchema.optional(),
  })
  .strip()
  .superRefine((m, ctx): void => {
    // The netHosts ⟺ egress biconditional, generalized over EVERY egress capability (net.fetch AND
    // net.fetch_asset). Declaring an egress capability requires ≥ 1 host (an empty allowlist is a fail-closed
    // dud, not a grant); a host list without any egress capability is a dangling allowlist. ONE home so a third
    // egress capability is a single-tuple edit, never a forgotten `||` that silently un-gates a new fetch verb.
    const declaresEgress = m.capabilities.some((c) => (EGRESS_CAPABILITIES as readonly string[]).includes(c));
    const hasHosts = m.netHosts !== undefined && m.netHosts.length > 0;
    if (declaresEgress && !hasHosts) {
      ctx.addIssue({ code: "custom", message: "an egress capability (net.fetch / net.fetch_asset) requires at least one netHosts entry", path: ["netHosts"] });
    }
    if (hasHosts && !declaresEgress) {
      ctx.addIssue({ code: "custom", message: "netHosts requires an egress capability (net.fetch / net.fetch_asset)", path: ["capabilities"] });
    }
    // `uiEntry` ⇒ `ui.surface`, one direction only — and the asymmetry is deliberate, unlike the netHosts
    // biconditional above. A `ui.js` without the capability is code that could never draw anything (a scripted
    // surface is registered through `ui.register`, which the capability gates), so admitting it would put an
    // unreachable third entry through the trust edge — refuse it at the boundary. The CONVERSE is legitimate and
    // common: a plugin with `ui.surface` and no `uiEntry` is every Tier-S plugin there is.
    if (m.uiEntry !== undefined && !m.capabilities.includes("ui.surface")) {
      ctx.addIssue({ code: "custom", message: "uiEntry requires the ui.surface capability", path: ["capabilities"] });
    }
    // A declaration says the bundle registers that surface, and REGISTRATION needs one of the two UI
    // capabilities. The declaration carries no tier, so either capability admits the list; the toolchain's own
    // capability check decides which one each authored registration actually needs.
    const surfaces = m.surfaces ?? [];
    if (surfaces.length > 0 && !m.capabilities.includes("ui.surface") && !m.capabilities.includes("ui.frame")) {
      ctx.addIssue({ code: "custom", message: "surfaces requires the ui.surface or ui.frame capability", path: ["capabilities"] });
    }
    const seenSurfaceIds = new Set<string>();
    for (const [index, surface] of surfaces.entries()) {
      if (seenSurfaceIds.has(surface.id)) {
        ctx.addIssue({ code: "custom", message: `duplicate surface id "${surface.id}"`, path: ["surfaces", index, "id"] });
      }
      seenSurfaceIds.add(surface.id);
    }
    refineManifestProviders(m, ctx, declaresEgress);
  });
export type PluginManifest = z.infer<typeof pluginManifestSchema>;

// A stored provider read through the strip-mode row parse, so a key or task this build retired is dropped; a row that
// parse refuses passes through for the manifest parse to refuse with its path.
function storedProvider(raw: unknown): unknown {
  const read = providerDefSchema.safeParse(withoutRetiredTasks(raw));
  return read.success ? read.data : raw;
}

function manifestWithoutRetiredTasks(raw: unknown): unknown {
  if (typeof raw !== "object" || raw === null || !("providers" in raw) || !Array.isArray(raw.providers)) {
    return raw;
  }
  const providers: readonly unknown[] = raw.providers;
  return { ...raw, providers: providers.map(storedProvider) };
}

/** The read-back parse of an installed manifest: a stored row or the stored bundle of an installed plugin. A
 *  provider there may name a task or a feature key retired since its install, which this drops; a new upload stays on
 *  {@link pluginManifestSchema}, which refuses both. */
export const storedPluginManifestSchema = z.preprocess(manifestWithoutRetiredTasks, pluginManifestSchema);
