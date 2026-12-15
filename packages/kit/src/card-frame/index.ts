// @orb/kit/card-frame — the ONE card-frame security engine: the sandboxed document body + the CSP that
// makes it a boundary. Pure, isomorphic, zero-I/O. TWO callers assemble the SAME bytes through it:
//   • the SERVER (`entry/http/card-frame.ts`) — the ROUTED arm, `src=`-loaded, policy on the RESPONSE header.
//   • the CLIENT (`@orb/ui` sandbox-frame) — the SRCDOC floor, policy in a `<meta http-equiv>`.
// It lives in kit precisely because a second spelling of a security policy is the defect this prevents.
//
// ── WHY TWO DELIVERY ARMS (measured, Chromium 1.61 headless; probe in the lane report) ─────────
// A `srcdoc` iframe is a LOCAL-scheme document, so it INHERITS the embedding document's CSP ON TOP OF its
// own meta policy. Measured: an app document at `img-src 'self' blob:` framing a srcdoc whose meta policy
// says `img-src 'self' data:` paints the `data:` image at naturalWidth=0 — the parent policy wins the
// intersection. The SAME document served from a URL (`src=/api/card-frame/<id>`) paints it. That is the
// whole mechanism of the trust-gated doorway: only a REAL response can carry a per-trust `img-src`.
//
// Two further measured facts the `document` arm is built on:
//   • `'self'` STILL resolves to the app origin inside a sandboxed (opaque-origin) document — Chromium
//     matches `'self'` against the precursor origin — so same-origin subresources stay expressible.
//   • the CSP `sandbox` DIRECTIVE makes the opaque origin a property of the RESPONSE, not of the embedder's
//     `sandbox=` attribute. A direct top-level navigation to the card URL is then ALSO opaque-origin
//     (measured: `window.origin === null`). Without it the same navigation lands model-authored HTML in the
//     app's own origin. It is not expressible in `<meta>` (the spec ignores
//     `sandbox`/`frame-ancestors`/`report-uri` there), which is the second reason the routed arm is the
//     primary and srcdoc is the floor. That navigation is not
//     script-DEAD — it runs the one hash-pinned height script (which posts to itself and does nothing).
//     On the `static` posture every CARD-authored script stays refused by hash, in a frame and at top
//     level alike; on the `interactive` posture card scripts run — inside the same opaque
//     origin, which is why the `sandbox` directive matters more after the grant, not less.
//
// ── FRAME NAVIGATION (measured, Chromium via playwright-ct — the control the
//    interactive grant depended on) ────────────────────
// QUESTION: with `sandbox allow-scripts` (no `allow-top-navigation`/`allow-popups`/`allow-forms`, never
// `allow-same-origin`), this document's own `default-src 'none'`, and the APP document's `default-src 'self'`
// above it — where can a card document navigate? ANSWER, per vector (probed by serving the REAL bytes under the REAL policies
// inside a parent carrying the app's own directives, and recording every target that is actually REQUESTED):
//   • the FRAME navigating ITSELF off-origin — REFUSED. The EMBEDDER's policy governs where its frame may go,
//     whoever initiates: the app names `frame-src 'self'`. CONTROL: an off-origin meta refresh with the parent
//     widened to `frame-src *` DOES land the request, and a SAME-ORIGIN refresh lands under the app policy — so
//     this is a real block, not a probe that could never navigate anything. A card's http, https or mailto link
//     never reaches this: the pinned script hands its click to the embedder (`CARD_FRAME_HEIGHT_SCRIPT`). A refused
//     navigation leaves the frame blank (measured: a card's `data:` or custom-scheme link under the app policy), so
//     the script reads an image map's `area` as it reads an `a`, and swallows every other card link but a
//     `javascript:` one.
//   • `target="_top"` — REFUSED (two belts: the sandbox has no `allow-top-navigation`, and the destination
//     is off-origin anyway). The top document stays put.
//   • a `<form action="https://elsewhere">` submit — REFUSED (`form-action 'none'`, this document's own).
//   • a `<meta http-equiv="refresh">` — REFUSED. Note this one needs NO script, so it is reachable under
//     today's posture and is not something an interactivity grant would newly enable.
//   • the INTERACTIVE posture (the SHIPPED policy, not a lab arm): card code RUNS
//     (positive control: it stamps the body) and STILL reaches no navigation — `top.location` and
//     `window.open` die on the sandbox, and `location.href` off-origin dies on the app's `default-src
//     'self'`, exactly as the script-free link does. Chromium leaves the refused frame at an empty
//     `about:blank`.
// CONSEQUENCE, now settled: the script grant adds NO navigation reach a static card does not already have.
// The belt is the APP document's CSP — which is why `entry/http/security-headers.ts` now names `frame-src
// 'self'` EXPLICITLY instead of leaning on the `default-src` fallback: the residual was that a deployment
// widening `default-src` for some unrelated reason would silently widen frame navigation for BOTH postures
// at once. Serving a card frame from a page with a looser policy would still lose the control.
//
// ── THE INTERACTIVE GRANT'S REACH CENSUS (measured; Chromium
//    149.0.7827.55, two REAL http servers so "did it land" is a hit counter on the far end, never a
//    devtools event) ───────────────────────────────────────────────────────────────────────────────────
// QUESTION: with `script-src 'unsafe-inline'`, what NEW reach does a card-authored script buy?
// ANSWER: over HTTP, none at all. The same three off-origin requests land with scripts and without them:
//   • floor media (`img-src 'self'`), script-free card → NOTHING lands off-origin.
//   • floor media, SCRIPTED card → NOTHING lands off-origin. `fetch`/XHR/`WebSocket`/`EventSource`/
//     `sendBeacon` are refused by `default-src 'none'` (no `connect-src`, deliberately); an external
//     `<script src>` and a `blob:`/`data:` Worker are refused by the `script-src`/`worker-src` fallback
//     ('unsafe-inline' matches no URL, so naming `worker-src 'none'` would be a directive with nothing to
//     add); a nested `<iframe>` is refused by the `frame-src` fallback; `eval`/`new Function` throw
//     EvalError (no `'unsafe-eval'`).
//   • external media ON, script-free card → `<img>` and `<video>` land. (`<link rel=prefetch>` landed too until
//     authored `<link>` tags were held; see WEBKIT RESOURCE HINTS.)
//   • external media ON, SCRIPTED card → EXACTLY the same. Nothing new.
// So the HTTP exfil channel is the media allowance, it predates the grant, and it stays behind the
// deployment "Block external media" ceiling. What the grant changes is not WHICH channel exists but what
// can be encoded in it: a script composes a URL from what it observed, where authored markup could only
// carry a constant.
// WEBKIT RESOURCE HINTS, which no directive covers. Playwright WebKit 2370 opens the TCP connection a
// `<link rel=preconnect>` names, to any host, from a sandboxed frame under the static card policy and the plugin
// frame policy alike, while the same frame's `fetch` and off-origin `img` are refused. Chromium and Firefox open
// nothing there. So every authored `<link>` start tag is rewritten to an inert element before render
// ({@link buildCardFrameDocument}). A `<link>` is dead weight in a card frame anyway: `style-src` admits no sheet URL.
// A nested `<iframe srcdoc>` is a second door: the browser decodes the attribute (`&lt;link`, `&#60;link`) into the
// nested document's markup, which the text hold never sees, and a srcdoc navigation fetches nothing, so the
// `frame-src` fallback does not refuse it. WebKit preconnected from it on the routed arm, inside `<svg>`
// `foreignObject` and on the srcdoc floor, so every authored `<iframe` start tag is held the same way. Under
// `default-src 'none'` a nested frame can only ever hold a srcdoc or a blank document, so no card loses a feature.
// The other nested-document doors opened nothing on WebKit 2370 from a static card and stay unheld: `<object>` and
// `<embed>` with a `data:` document (refused by the `object-src` fallback), `<frame>` (dropped outside a frameset),
// `<portal>` (no WebKit or Firefox element), an iframe `src` of `data:`, and a meta refresh to `data:`. Together
// the two holds close resource hints for markup with no script. A script that inserts the element itself still
// reaches the host, on WebKit only: residual R2 below.
// The frame's isolation holds under script: `document.cookie`, `localStorage`, `parent.document` and a
// SIBLING card frame's document all throw SecurityError, and a sibling frame cannot be navigated
// ("Unsafe attempt to initiate navigation for frame …"). A card CAN `postMessage` the embedder and its
// siblings; the embedder's listener authenticates by window identity and folds only a clamped height
// ({@link foldCardFrameHeight}), and a card document has no message listener at all.
//
// RESIDUAL R1 — WEBRTC, AND IT IS NOT CLOSEABLE HERE. An interactive card ran
// `new RTCPeerConnection({iceServers:[{urls:"stun:<attacker>:<port>"}]})` and FOUR STUN binding requests
// arrived at an attacker-chosen host:port on a real UDP listener. Reproduced on a plain-http LAN origin
// (`isSecureContext === false`), so the secure-context gate does NOT contain it. `webrtc 'block'` — the
// CSP3 directive for exactly this — is reported "Unrecognized" by Chromium 149, so emitting it would be
// dead config teaching the next reader a lie; it is NOT emitted. This channel is outside `connect-src`
// AND outside the external-media ceiling: an interactive card can beacon a view-receipt, a fingerprint,
// or anything a viewer is socially engineered into typing INSIDE the frame, on any deployment. It cannot
// reach the session, storage, the app DOM, or another card. THE ONLY CONTROL IS NOT SERVING THE POSTURE, and
// three consents decide that (D294): a character's own ladder step, the install's "Default for characters" for
// every character that inherits it, and each viewer's own `UserSettings.chat.runCardScripts`, honored at the
// server mint. The default's floor is Interactive by owner ruling, so R1 is open on a default deployment; an
// operator closes it for inheriting characters by lowering the default, a character's owner keeps it open for
// that character by setting it to Interactive, and a viewer closes it for their own browser.
//
// RESIDUAL R2 — A SCRIPTED WEBKIT PRECONNECT. An interactive card or a plugin frame that creates a `<link
// rel=preconnect>` from script opens a connection to the host it names on WebKit. It carries what R1 carries in
// the hostname, and the same consents that decide R1 decide it.
//
// ── THE COOKIE CEILING (measured in the same probe; corrects a claim that stood in two docs) ──────────────
// An opaque-origin document's same-origin subresource fetch is `Sec-Fetch-Site: cross-site`, so a
// `SameSite=Lax` cookie is WITHHELD. Our session cookie is `SameSite=Lax` (`entry/http/auth-routes.ts`), and
// `/api/blob/<hash>` is session-gated — so an `<img src="/api/blob/…">` inside a card frame 401s and paints
// nothing, on the srcdoc arm TODAY and on the routed arm equally. `'self'` is kept on the media directives
// for parity with the pre-existing policy (dropping it would be an unrequested tightening), but nobody should
// read it as "card images work from the CAS": under the current cookie policy they cannot, and the model
// cannot author a blob hash anyway. `data:` on a trusted card is the path that actually paints.

import { FONT_SCALE_PERCENT } from "#font-scale";
import { isPlainObject } from "#guards";
import { isSafeColor } from "#safe-color";

export {
  APP_INPUT_ACTIVATION_MS,
  admitsFrameFocus,
  FRAME_FOCUS_GRAB_LOOP_BOUND,
  FRAME_PRESS_SIGNALS,
  type FrameFocusEntry,
  type FramePressEvidence,
  type FramePressSignal,
  type FrameRefusalRun,
  foldFramePressSignal,
  foldFrameRefusal,
  learnsUnmarkedPress,
  stopsFrameScripts,
} from "./focus.ts";

/** Where the policy is delivered. `document` = a `Content-Security-Policy` RESPONSE HEADER (the routed arm —
 *  can express `sandbox` + `frame-ancestors`, and is not intersected with the embedder's policy).
 *  `meta` = an in-document `<meta http-equiv>` (the srcdoc floor — those two directives are ignored there,
 *  so emitting them would be dead config that teaches the next reader a lie). */
const CARD_FRAME_DELIVERIES = ["document", "meta"] as const;
export type CardFrameDelivery = (typeof CARD_FRAME_DELIVERIES)[number];

/**
 * The sandbox grant, PER DELIVERY — the ONE home for both spellings of it: the `iframe sandbox=` ATTRIBUTE
 * (`@orb/ui` sandbox-frame reads this record) and the CSP `sandbox` DIRECTIVE below. They were two constants
 * in two packages that a comment asked a reviewer to keep in sync; they are one value indexed by arm now.
 *
 * The MINIMAL grant, and it does NOT move with the card-script grant:
 *   • `document` (routed) = `allow-scripts`. Which scripts may run is decided ENTIRELY by `script-src` in
 *     the same policy ({@link CARD_FRAME_SCRIPT_SOURCES}) — one hash on the `static` posture, the card's
 *     own code on `interactive`. The sandbox is what makes either safe to say: opaque origin, no cookies,
 *     no storage, no reach into the app DOM, no top navigation, no popups, no forms.
 *   • `meta` (srcdoc floor) = EMPTY, every restriction on. A srcdoc document also inherits the app CSP
 *     (`script-src 'self'`), so a hash we do not also add to the APP policy could never match there —
 *     granting the flag would buy nothing and spend a belt. The floor stays script-dead; that arm keeps
 *     the fixed pre-measurement height and that is the accepted outcome (the clipped-card defect the height channel closes is a routed-card defect).
 * NEVER `allow-same-origin` on either arm (that combo lets the frame reach into the app origin and lets it
 * remove its own sandbox) — and the grant made that NEVER load-bearing rather than theoretical: with card
 * code executing, `allow-same-origin` would hand a model-authored script the app's session and DOM.
 */
export const CARD_FRAME_SANDBOX = { document: "allow-scripts", meta: "" } as const satisfies Record<CardFrameDelivery, string>;

/**
 * The card document's SCRIPT POSTURE — the per-document selection seam, GRANTED by leg 3's
 * security pass.
 *
 *   • `static` — only OUR hash-pinned measurement script may execute. What a card gets when its character
 *     sits below the top rung ("Rich HTML", "Plain text"), when the viewer's own switch is off, and on
 *     every failure arm of the mint.
 *   • `interactive` — the card's character resolves to the TOP RUNG of the one ordered html-trust ladder
 *     (`RenderPolicy.htmlTrust`, contracts/chat: `untrusted` then `trusted` then `interactive`), resolved
 *     off the `characters` ladder columns against the install's `defaultHtmlStep` AppSetting. A character set to
 *     Interactive resolves there under any default; a character on "Inherit default" (an imported card included)
 *     resolves there whenever that step is Interactive. Interactive IMPLIES trusted by construction, so a frame in
 *     this posture always has the `data:` door too.
 *
 * The `defaultHtmlStep` AppSetting ("Default for characters") is the DEPLOYMENT OPERATOR's, its floor is Interactive by
 * owner ruling, and it is the step of an inheriting card only: a character's own step wins over it, as Plain text and
 * Rich HTML do (D294). Because of residual R1 in the header above, the grant opens a WebRTC/STUN channel that no CSP
 * directive in Chromium can close, so not serving this posture is the one control that exists: a lower rung on the
 * character's Trust tab, a lower default for inheriting characters, or the viewer's own switch.
 *
 * The sandbox grant does NOT vary by posture: it is still `allow-scripts` alone (never `allow-same-origin`,
 * never `allow-top-navigation`/`allow-forms`/`allow-popups`) and only `script-src` moves — so
 * {@link CARD_FRAME_SANDBOX} stays keyed by delivery alone.
 *
 * `config.features.immersiveHtmlInteractive` is NOT the per-card script knob. It is something else:
 * `contracts/rpg/config.ts` (`default(true)`) drives which TEACHING prose slot the rpg reminder emits
 * (`domain/rpg/substrate/reminder.ts` — `rpg.card.askInteractive` vs `rpg.card.askStatic`). It is per-GAME,
 * defaults ON, shapes the PROMPT, and the program spec that introduced it explicitly REJECTED gating the
 * render on it ("a stored interactive card would break on a later toggle-off"). So it could not be the
 * selector for a script grant: it does not exist for a non-game chat, it says nothing about an imported
 * card, and a prompt-shaping default-on switch is not a security consent. The rpg ask-knob is untouched.
 */
const CARD_FRAME_POSTURES = ["static", "interactive"] as const;
export type CardFramePosture = (typeof CARD_FRAME_POSTURES)[number];

/**
 * The ONE script the routed frame is allowed to run: measure the body and post the height to the embedder, and hand
 * a link click to the embedder instead of navigating the frame, which the app's `frame-src 'self'` would refuse
 * (FRAME NAVIGATION in the header). A link is an `a` or an image map's `area` with an `href`: both navigate the frame
 * the same way. A fragment-only link keeps its default everywhere, so in-document jumps work. In a card, an http, https
 * or mailto link is handed over, a `javascript:` link keeps its default (Chromium did not follow one in an interactive
 * card frame, and the static posture's `script-src` refuses it), and a link of any other scheme (`data:`, a custom
 * scheme) does nothing: the app's `frame-src` refuses its navigation and Chromium would leave the frame blank. Inside a
 * styled reply's body (`[data-frame-reply]`)
 * every other link is swallowed and handed over, so no other scheme runs or navigates there. The embedder decides what
 * a link message may do: {@link readCardFrameLink} admits only an http, https or mailto address, and the host opens it
 * only through its own confirm, raised from a frame its focus gate admitted. A document whose root carries
 * {@link CARD_FRAME_MISSING_ATTRIBUTE} (the server's miss notice) says so once it loads, so a reply frame can mint
 * again instead of showing the notice in place of the reply.
 * PANELS: on every `toggle` it posts the indexes of the document's open `details` elements, and at load it sets
 * each `details` open exactly when the root's {@link CARD_FRAME_OPEN_PANELS_ATTRIBUTE} names its index, so a host
 * that kept the last report can restore the reader's panels in a fresh document. The report flows out only; nothing
 * the host sends reaches a running document, so no card script can forge a host instruction.
 * Kept to a single expression with no dependencies because its BYTES are the security boundary — the CSP
 * hash below is computed over exactly this string, so any edit (even whitespace) must recompute the digest.
 *
 * `document.body.scrollHeight`, NOT `documentElement.scrollHeight`: the latter is floored at the VIEWPORT
 * height, so a short card in a tall frame would measure the frame it is trying to shrink and never report
 * a smaller number — the exact defect this channel exists to fix.
 *
 * `postMessage(..., "*")` because an opaque-origin document cannot know the embedder's origin to target it
 * (and could not be trusted with it): the payload is one integer, and the RECEIVER authenticates by window
 * identity, never by the message. See {@link foldCardFrameHeight}.
 */
const CARD_FRAME_HEIGHT_SCRIPT =
  '(function(){var last=-1;function post(){var body=document.body;if(body===null){return;}var height=body.scrollHeight;if(height!==last){last=height;parent.postMessage({orbCardFrameHeight:height},"*");}}function panels(){var open=[];var all=document.querySelectorAll("details");for(var i=0;i<all.length;i++){if(all[i].open){open.push(i);}}parent.postMessage({orbCardFramePanels:open},"*");}addEventListener("DOMContentLoaded",function(){var root=document.documentElement;var saved=root.getAttribute("data-frame-open-panels");if(saved!==null){var marks=" "+saved+" ";var all=document.querySelectorAll("details");for(var i=0;i<all.length;i++){all[i].open=marks.indexOf(" "+i+" ")!==-1;}}new ResizeObserver(post).observe(document.body);if(root.hasAttribute("data-frame-missing")){parent.postMessage({orbCardFrameMissing:true},"*");}});addEventListener("toggle",panels,true);addEventListener("load",post);addEventListener("click",function(event){var target=event.target;var link=target instanceof Element?target.closest("a[href],area[href]"):null;if(link===null||link.getAttribute("href").charAt(0)==="#"){return;}var scheme=link.protocol;var handed=link.closest("[data-frame-reply]")!==null||scheme==="http:"||scheme==="https:"||scheme==="mailto:";if(!handed&&scheme==="javascript:"){return;}event.preventDefault();if(handed){parent.postMessage({orbCardFrameLink:link.href},"*");}},true);})();';

/** The CSP source expression pinning {@link CARD_FRAME_HEIGHT_SCRIPT} by digest. A literal, because kit is
 *  isomorphic (no `node:crypto`) and WebCrypto's digest is async — the recompute lives in the unit test,
 *  which is the gate: change the script without re-pinning and the suite REDs before the policy ships
 *  (`tests/kit/card-frame/index.test.ts`). */
const CARD_FRAME_HEIGHT_SCRIPT_CSP_HASH = "'sha256-VIclTO6EVLJm+2EQf0XVBy7VYmZzl7ZN6oa/JwIRxEI='";

/** The one keyword that turns the posture into a capability. Named so the grant is greppable and so the
 *  `static` row can assert against it by identity rather than by a re-typed string. */
const UNSAFE_INLINE = "'unsafe-inline'";

/**
 * The `script-src` sources per POSTURE, `document` delivery only (the `meta` floor names none — a srcdoc
 * document inherits the app's `script-src 'self'`, so a hash we did not also add to the APP policy could
 * never match there).
 *
 * THE INTERACTIVE ROW REPLACES THE HASH; IT DOES NOT JOIN IT. That is not a style choice — measured
 * on Chromium 149, a policy of `script-src 'unsafe-inline' 'sha256-…'` REFUSES the card's script
 * and says why: *"Note that 'unsafe-inline' is ignored if either a hash or nonce value is present in the
 * source list."* (CSP3 §"Match element to source list": the keyword is skipped whenever the list carries a
 * nonce- or hash-source.) An appended grant would therefore have read as live and granted nothing — the
 * dead-opt-in class this repo hunts. {@link CARD_FRAME_HEIGHT_SCRIPT} still runs on this arm because it is
 * ITSELF an inline script, so the height channel needs no second allowance and no exception.
 *
 * What the interactive row deliberately does NOT name, each with a measured reason in the header's reach
 * census: no `'unsafe-eval'` (eval/`new Function` throw), no host or scheme source (an external
 * `<script src>` is refused, so a card cannot pull remote code at render), no `worker-src` of its own (the
 * fallback to this directive already refuses `blob:`/`data:` workers), no `webrtc` (unrecognized by the
 * browser — R1), and still no `connect-src` anywhere, so `default-src 'none'` keeps the fetch/socket/beacon
 * family closed under BOTH postures.
 */
const CARD_FRAME_SCRIPT_SOURCES = {
  static: [CARD_FRAME_HEIGHT_SCRIPT_CSP_HASH],
  interactive: [UNSAFE_INLINE],
} as const satisfies Record<CardFramePosture, readonly string[]>;

/** The height channel's clamp. The message is UNTRUSTED input from a document whose body is model-authored,
 *  so the number it reports is an assertion, not a measurement we made — and on the `interactive` posture
 *  it is an assertion the CARD can make directly (its own script may `postMessage` whatever it likes; the
 *  static arm's hash is what stopped that). The clamp is therefore the whole defence, and the worst an
 *  interactive card buys itself is the cap: 720px, which it could already occupy by authoring tall content.
 *  • FLOOR: a card that reports 0 (or a hostile 1) must not collapse to an invisible hairline the reader
 *    cannot see or hit — one touch target is the smallest thing that still reads as an object.
 *  • CAP: the failure mode the clamp exists for is unbounded growth. 720px is about the mobile viewport
 *    the height channel is measured against; past it an INLINE card owns the whole screen and the reader loses the
 *    transcript, so taller content scrolls inside the frame (what every card past 320px already did) and the
 *    lightbox stays the see-it-big path. */
const CARD_FRAME_MIN_HEIGHT_PX = 48;
const CARD_FRAME_MAX_HEIGHT_PX = 720;

/** The cap for a frame that holds a WHOLE styled reply rather than one card. A reply is prose the reader scrolls
 *  with the transcript, so it grows to its content and never scrolls inside itself; this bound exists only so a
 *  hostile document cannot report an unbounded height. Measured in a routed reply frame: a long scene drawn by
 *  a heavy public preset's display scripts (six trackers, drawers closed) stands 16,792px tall at a 320px
 *  phone width and 300% text, and 1,623px on a desktop at 100%; the cap sits an order of magnitude above it.
 *  The resize ration in {@link foldCardFrameHeight} bounds the measure loop. */
const REPLY_FRAME_MAX_HEIGHT_PX = 200_000;

/** The height bound a frame folds its self-reports against: one card, or one whole reply. */
const CARD_FRAME_HEIGHT_CAPS = { card: CARD_FRAME_MAX_HEIGHT_PX, reply: REPLY_FRAME_MAX_HEIGHT_PX } as const;
export type CardFrameHeightCap = keyof typeof CARD_FRAME_HEIGHT_CAPS;

const HEIGHT_KEY = "orbCardFrameHeight";
const LINK_KEY = "orbCardFrameLink";
const MISSING_KEY = "orbCardFrameMissing";
const PANELS_KEY = "orbCardFramePanels";

/** The root attribute that marks the server's miss notice: the handle is unknown, expired or evicted. The pinned
 *  script reads it by this exact name. */
export const CARD_FRAME_MISSING_ATTRIBUTE = "data-frame-missing";

/** Whether one `message` payload is a frame's report that its handle is gone. UNTRUSTED like every frame message:
 *  the caller still owes the sender check, and the worst a lying frame earns is one fresh mint of its own reply. */
export function readCardFrameMissing(data: unknown): boolean {
  return isPlainObject(data) && data[MISSING_KEY] === true;
}

/** The root attribute that carries a document's open panels into a fresh build: the indexes, in document order, of
 *  the `details` elements to open, space-separated. The pinned script reads it by this exact name. */
export const CARD_FRAME_OPEN_PANELS_ATTRIBUTE = "data-frame-open-panels";

/** The bound on one panels report, sized so the longest value stays inside the root-attribute grammar's length. */
export const CARD_FRAME_PANEL_LIMITS = { count: 32, maxIndex: 999 } as const;

/**
 * The open panels one `message` payload reports, sorted, deduplicated and within {@link CARD_FRAME_PANEL_LIMITS}, or
 * `undefined` when the payload is no panels report. UNTRUSTED like every frame message: an interactive card's own
 * script can post any report, so the caller still owes the sender check, and the worst a lying frame earns is which of
 * its own panels open in its next document.
 */
export function readCardFramePanels(data: unknown): readonly number[] | undefined {
  if (!isPlainObject(data)) {
    return undefined;
  }
  const raw: unknown = data[PANELS_KEY];
  // A list longer than the indexes it can name is no report, and refusing it unread keeps the scan bounded.
  if (!Array.isArray(raw) || raw.length > CARD_FRAME_PANEL_LIMITS.maxIndex + 1) {
    return undefined;
  }
  const entries: readonly unknown[] = raw;
  const open = new Set<number>();
  for (const index of entries) {
    if (typeof index === "number" && Number.isSafeInteger(index) && index >= 0 && index <= CARD_FRAME_PANEL_LIMITS.maxIndex) {
      open.add(index);
    }
  }
  return [...open].toSorted((left, right) => left - right).slice(0, CARD_FRAME_PANEL_LIMITS.count);
}

/** The {@link CARD_FRAME_OPEN_PANELS_ATTRIBUTE} value for a report {@link readCardFramePanels} returned. An empty value
 *  is a report too: the reader closed every panel, so the fresh document opens none. */
export function cardFrameOpenPanelsValue(panels: readonly number[]): string {
  return panels.join(" ");
}
// The only addresses a framed link may hand the host: a page (an absolute http or https URL with a host) or a mail
// draft. `javascript:`, `data:`, `blob:`, a relative path and every app-internal scheme stay refused. No control
// character or space, which a browser-normalized `href` never holds. Kit has no `URL`, so the shape is matched here.
const FRAME_LINK_RE = /^(?:https?:\/\/[^\s/?#\\@][^\s\\]*|mailto:\S+)$/iu;
const LAST_SPACE_OR_CONTROL = 0x20;
const DELETE_CONTROL = 0x7f;

function holdsControlOrSpace(text: string): boolean {
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code <= LAST_SPACE_OR_CONTROL || code === DELETE_CONTROL) {
      return true;
    }
  }
  return false;
}

/**
 * Read one `message` payload as a framed link click: the absolute address when the payload carries one whose
 * scheme is http, https or mailto, else `undefined`. The payload is UNTRUSTED (an interactive frame can post it
 * without a click), so the caller still owes the sender check (`event.source === iframe.contentWindow`), a live
 * user activation, its focus gate's admission of that frame, and its own parse and confirm before anything opens.
 */
export function readCardFrameLink(data: unknown): string | undefined {
  if (!isPlainObject(data)) {
    return;
  }
  const raw = data[LINK_KEY];
  return typeof raw === "string" && FRAME_LINK_RE.test(raw) && !holdsControlOrSpace(raw) ? raw : undefined;
}

/** How long after its first report a reply frame resizes freely, while its document loads its fonts and images. */
export const REPLY_FRAME_SETTLE_MS = 1000;
/** After that, how many resizes, up or down, a reply frame may apply at once. A reply's own drawers open and close, and
 *  a reply that cannot resize leaves the reader a blank tail under a closed drawer or clips an opened one. */
export const REPLY_FRAME_RESIZE_BURST = 4;
/** One resize credit per this many ms, up to the burst: a reader toggles a drawer far slower, and a document that resizes
 *  every frame relayouts the transcript at most this often once the burst is spent. */
export const REPLY_FRAME_RESIZE_REFILL_MS = 500;

/**
 * A frame's applied height. A reply frame also carries its resize credit (`credit`, counted from `at` on the caller's
 * clock), when its first report came (`since`), and the latest height it asked for while it had no credit
 * (`pendingPx`), which {@link settleCardFrameHeight} applies once a credit is back.
 */
export interface CardFrameHeight {
  readonly px: number;
  readonly credit: number;
  readonly at: number;
  readonly since: number;
  readonly pendingPx: number | undefined;
}

function refilled(height: CardFrameHeight, nowMs: number): CardFrameHeight {
  const gained = Math.floor((nowMs - height.at) / REPLY_FRAME_RESIZE_REFILL_MS);
  if (gained <= 0) {
    return height;
  }
  const credit = Math.min(REPLY_FRAME_RESIZE_BURST, height.credit + gained);
  return { ...height, credit, at: credit === REPLY_FRAME_RESIZE_BURST ? nowMs : height.at + gained * REPLY_FRAME_RESIZE_REFILL_MS };
}

// A reply frame's request for `requested` px: free while it settles, then one credit per change; with no credit the
// request waits as `pendingPx`, the latest replacing any earlier one.
function resizeReply(current: CardFrameHeight, requested: number, nowMs: number): CardFrameHeight {
  if (nowMs - current.since < REPLY_FRAME_SETTLE_MS) {
    return requested === current.px && current.pendingPx === undefined ? current : { ...current, px: requested, pendingPx: undefined };
  }
  const height = refilled(current, nowMs);
  if (requested === height.px) {
    return height.pendingPx === undefined ? height : { ...height, pendingPx: undefined };
  }
  if (height.credit < 1) {
    return { ...height, pendingPx: requested };
  }
  return { ...height, px: requested, credit: height.credit - 1, pendingPx: undefined };
}

/** Apply a reply frame's waiting height if a credit has come back; unchanged otherwise. The caller calls it after
 *  {@link cardFrameSettleDelayMs}, so the last height a document asks for always lands and never stays clipped. */
export function settleCardFrameHeight(current: CardFrameHeight, nowMs: number): CardFrameHeight {
  return current.pendingPx === undefined ? current : resizeReply({ ...current, pendingPx: undefined }, current.pendingPx, nowMs);
}

/** How long until a reply frame's waiting height can land, or `undefined` when none waits. */
export function cardFrameSettleDelayMs(current: CardFrameHeight, nowMs: number): number | undefined {
  return current.pendingPx === undefined ? undefined : Math.max(0, current.at + REPLY_FRAME_RESIZE_REFILL_MS - nowMs);
}

/**
 * Fold one `message` payload into the frame's applied height. Returns `current` UNCHANGED for anything that is not
 * a valid change: a foreign or garbage payload, a non-finite or non-numeric height, and a shrink the frame has no
 * credit for. The first report sets the height whatever it is.
 *
 * The caller still owes the sender check (`event.source === iframe.contentWindow`); this half owns the
 * payload. Window identity is the only usable authentication: every sandboxed frame's `event.origin` is the
 * string `"null"`, so origin cannot tell OUR frame from any other opaque sender.
 *
 * RESIZES ARE RATIONED, deliberately: frame height feeds back into content height (`vh` units, percentage heights,
 * media queries), and every applied change relayouts the whole transcript, so a document, hostile or merely fluid, can
 * otherwise drive an endless measure/resize/measure loop. A card is grow-only: one downward step per mount, which closes
 * the void on the first measurement, and its growth stops at the card cap, so a card can cause a bounded number of
 * relayouts per mount. A reply resizes freely for {@link REPLY_FRAME_SETTLE_MS} after its first report, then spends one
 * credit per change, up or down, from a small burst that refills ({@link REPLY_FRAME_RESIZE_BURST}). A change asked for
 * with no credit waits and lands when one comes back ({@link settleCardFrameHeight}), so a drawer closes promptly, real
 * content is never left clipped, and a document that resizes every frame relayouts the transcript at most once per
 * refill.
 */
export function foldCardFrameHeight(
  current: CardFrameHeight | undefined,
  data: unknown,
  cap: CardFrameHeightCap = "card",
  nowMs = 0,
): CardFrameHeight | undefined {
  if (!isPlainObject(data)) {
    return current;
  }
  const raw = data[HEIGHT_KEY];
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    return current;
  }
  // Ceil, not round: a fractional content height rounded DOWN clips its own last device pixel and the frame
  // grows a scrollbar over one subpixel.
  const clamped = Math.min(CARD_FRAME_HEIGHT_CAPS[cap], Math.max(CARD_FRAME_MIN_HEIGHT_PX, Math.ceil(raw)));
  if (current === undefined) {
    return { px: clamped, credit: REPLY_FRAME_RESIZE_BURST, at: nowMs, since: nowMs, pendingPx: undefined };
  }
  if (cap === "card") {
    return clamped > current.px ? { ...current, px: clamped } : current;
  }
  return resizeReply(current, clamped, nowMs);
}

/** The card frame's ONE variable axis pair — both decided by the SERVER (a client may select which
 *  character's policy applies, never what that policy IS). Absent/false ⇒ the safe floor. */
export interface CardFrameMediaPolicy {
  /** The app-tier "Block external media" ceiling ∧ the per-character verdict ⇒ `https:` on img/media. */
  readonly allowExternalMedia: boolean;
  /** The DOORWAY: `data:` on img/media, granted only when the character's resolved `renderPolicy.htmlTrust` is
   *  at or above `trusted` (the same step D294 uses to grant the tierB sandbox). Expressible ONLY on the `document` delivery —
   *  the srcdoc floor cannot out-vote the app document's `img-src`, which is why this door needed a route. */
  readonly allowInlineData: boolean;
}

export const CARD_FRAME_SAFE_FLOOR: CardFrameMediaPolicy = { allowExternalMedia: false, allowInlineData: false };

/** The card body the frame renders. `html`/`css` are MODEL-AUTHORED and pass through VERBATIM by design —
 *  the frame is the boundary, not a sanitizer. `themeTokens`/`fontFamily` are ours and ARE clamped. */
export interface CardFrameContent {
  readonly html: string;
  readonly css: string | undefined;
  readonly themeTokens: Readonly<Record<string, string>> | undefined;
  readonly fontFamily: string | undefined;
  /** The NON-COLOR slice: {@link CARD_FRAME_STYLE_TOKEN}. It rides its OWN slot for the reason `fontFamily`
   *  already does: `isSafeColor` is COLOR-ONLY, so a length or a family list is rejected by it outright and
   *  could never travel in `themeTokens`. Clamped by {@link clampCardFrameStyleTokens}. Every field on this
   *  interface EXISTS on every construction site (never `?`), so a new one is a tsc-forced decision at each. */
  readonly styleTokens: Readonly<Record<string, string>> | undefined;
  /** `data-*` attributes set on the document's `<html>`, mirroring the host root's appearance and skin channels
   *  the prose rules key on. Clamped by {@link clampCardFrameRootAttributes}. */
  readonly rootAttributes: Readonly<Record<string, string>> | undefined;
}

/** The closed NON-COLOR slice the frame document reads, by role. Each name has its own value grammar in
 *  {@link clampCardFrameStyleToken}; a name outside this record never reaches a frame. */
export const CARD_FRAME_STYLE_TOKEN = {
  radius: "--sandbox-radius",
  monoFamily: "--sandbox-font-mono",
  rootSize: "--sandbox-root-size",
  /** The card body's inset from the card's edge. A card sends it; a styled reply does not, so its body sits flush. */
  inset: "--sandbox-inset",
} as const;
export type CardFrameStyleTokenName = (typeof CARD_FRAME_STYLE_TOKEN)[keyof typeof CARD_FRAME_STYLE_TOKEN];
/** The clamped style slice: any subset of {@link CARD_FRAME_STYLE_TOKEN}, each value already past its grammar. */
export type CardFrameStyleTokens = Readonly<Partial<Record<CardFrameStyleTokenName, string>>>;

const CUSTOM_PROP_KEY = /^--[\w-]+$/u;
// A theme var carrying CSS-escape chars could break out of the <style> — drop it (per-field, never a
// whole-object reject: one bad token must not blank the card's whole surface/text theming).
const CSS_ESCAPE = /[<>{}]/u;
// A font-family LIST grammar (`isSafeColor` is color-only), the one grammar for the `fontFamily` slot and the
// mono style token. Each comma-separated name is a bare word sequence or one name wholly inside matching
// quotes with no quote, backslash or newline inside. An unbalanced quote would open a CSS string that runs to
// the end of the one-line <style> and swallow every rule after it, so a theme-written `--font-sans` or
// `--font-mono` that carries one is dropped here, never emitted.
const FONT_FAMILY_LIST_MAX_CHARS = 120;
const FONT_FAMILY_NAME = String.raw`(?:[\w-]+(?: +[\w-]+)*|"[\w -]+"|'[\w -]+')`;
const FONT_FAMILY_LIST = new RegExp(`^(?=.{1,${FONT_FAMILY_LIST_MAX_CHARS}}$)${FONT_FAMILY_NAME}(?: *, *${FONT_FAMILY_NAME})*$`, "u");
// A CSS LENGTH shape check — a bare or unit-suffixed non-negative number, nothing else. No parens, no
// separators, no escapes, so it can carry neither a `url()` nor a `<style>` break-out.
const CSS_LENGTH = /^\d{1,4}(?:\.\d{1,4})?(?:px|rem|em|%)?$/u;
const CSS_PERCENT = /^(\d{1,4}(?:\.\d{1,4})?)%$/u;

// Out-of-range is clamped, not dropped: a dropped root size renders at 100%, further from the viewer's scale than either bound.
function clampRootSize(value: string): string | undefined {
  const percent = CSS_PERCENT.exec(value)?.[1];
  if (percent === undefined) {
    return;
  }
  const { min, max } = FONT_SCALE_PERCENT;
  return `${Math.min(max, Math.max(min, Number(percent)))}%`;
}

const STYLE_TOKEN_GRAMMAR: Record<CardFrameStyleTokenName, (value: string) => string | undefined> = {
  [CARD_FRAME_STYLE_TOKEN.radius]: (value) => (CSS_LENGTH.test(value) ? value : undefined),
  [CARD_FRAME_STYLE_TOKEN.monoFamily]: (value) => (FONT_FAMILY_LIST.test(value) ? value : undefined),
  [CARD_FRAME_STYLE_TOKEN.rootSize]: clampRootSize,
  [CARD_FRAME_STYLE_TOKEN.inset]: (value) => (CSS_LENGTH.test(value) ? value : undefined),
};

function isStyleTokenName(name: string): name is CardFrameStyleTokenName {
  return Object.hasOwn(STYLE_TOKEN_GRAMMAR, name);
}

/** One style token through its own grammar: the value to emit (a root size may come back clamped into the
 *  appearance font-scale range, `FONT_SCALE_PERCENT`), or `undefined` for an unknown name or a value its
 *  grammar refuses. No grammar admits `<`, `>`, `{`, `}`, `(`, `;` or `\`, and every quote the font-family
 *  grammar admits closes inside the same name, so no admitted value can leave its declaration. */
export function clampCardFrameStyleToken(name: string, value: unknown): string | undefined {
  return isStyleTokenName(name) && typeof value === "string" ? STYLE_TOKEN_GRAMMAR[name](value) : undefined;
}

// A token value the frame admits: a colour (the SAME `isSafeColor` predicate `<ThemeScope>` uses), a plain
// length, or a font-family list. None of the three grammars admits a `(`, `;`, brace, angle bracket or backslash
// outside a colour function `isSafeColor` itself vets, so no value can leave its declaration or name a URL.
function isSafeTokenValue(value: string): boolean {
  return isSafeColor(value) || CSS_LENGTH.test(value) || FONT_FAMILY_LIST.test(value);
}

/** The size of a theme-token set the frame takes, in one home: the mint's parse bounds read it and the clamp keeps
 *  to it, so a set the client clamped is never refused at the mint. A framed reply carries the app's whole resolved
 *  token set so a custom theme reaches it: 565 tokens today, so the count sits well above use. Every value grammar
 *  the clamp admits is already shorter than `valueChars` (a colour 64, a font list 120, a length 11). */
export const CARD_FRAME_THEME_TOKEN_LIMITS = { count: 1024, nameChars: 64, valueChars: 128 } as const;

/** Keeps only entries whose key is a `--*` custom-property name and whose value is a safe colour, a plain length
 *  or a font-family list, each within {@link CARD_FRAME_THEME_TOKEN_LIMITS}, so the app's whole resolved token set
 *  (a custom theme included) can ride into a framed reply. Applied at BOTH boundaries (the client before minting,
 *  the server before assembling): the server's call is the trust boundary. */
export function clampCardFrameThemeTokens(raw: unknown): Readonly<Record<string, string>> {
  if (!isPlainObject(raw)) {
    return {};
  }
  const { count, nameChars } = CARD_FRAME_THEME_TOKEN_LIMITS;
  const out: Record<string, string> = {};
  let kept = 0;
  for (const [key, value] of Object.entries(raw)) {
    if (kept === count) {
      break;
    }
    if (typeof value === "string" && key.length <= nameChars && CUSTOM_PROP_KEY.test(key) && !CSS_ESCAPE.test(`${key}${value}`) && isSafeTokenValue(value)) {
      out[key] = value;
      kept += 1;
    }
  }
  return out;
}

const ROOT_ATTRIBUTE_NAME = /^data-[a-z][a-z0-9-]{0,63}$/u;
// A channel value is a keyword or a number: no quote, angle bracket or ampersand can reach the attribute.
const ROOT_ATTRIBUTE_VALUE = /^[\w .:-]{0,128}$/u;

/** Keeps only `data-*` names whose values are plain keywords or numbers. */
export function clampCardFrameRootAttributes(raw: unknown): Readonly<Record<string, string>> {
  if (!isPlainObject(raw)) {
    return {};
  }
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(raw)) {
    if (typeof value === "string" && ROOT_ATTRIBUTE_NAME.test(name) && ROOT_ATTRIBUTE_VALUE.test(value)) {
      out[name] = value;
    }
  }
  return out;
}

/** Keeps only the {@link CARD_FRAME_STYLE_TOKEN} names, each through {@link clampCardFrameStyleToken}. It is
 *  the {@link clampCardFrameThemeTokens} discipline applied to the shapes `isSafeColor` structurally cannot
 *  judge: per-field, so one bad token never blanks the rest. Applied at BOTH boundaries — the client before
 *  minting, the server before assembling — because the server's call is the trust boundary. */
export function clampCardFrameStyleTokens(raw: unknown): CardFrameStyleTokens {
  if (!isPlainObject(raw)) {
    return {};
  }
  const out: Partial<Record<CardFrameStyleTokenName, string>> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!isStyleTokenName(key)) {
      continue;
    }
    const clamped = clampCardFrameStyleToken(key, value);
    if (clamped !== undefined) {
      out[key] = clamped;
    }
  }
  return out;
}

/** Re-validates a caller-supplied font-family list at the frame boundary; drops anything unsafe (the body
 *  then falls back to `sans-serif` — never serif). */
export function clampCardFrameFontFamily(raw: unknown): string | undefined {
  return typeof raw === "string" && FONT_FAMILY_LIST.test(raw) ? raw : undefined;
}

function mediaSources(policy: CardFrameMediaPolicy, delivery: CardFrameDelivery): string {
  const sources = ["'self'"];
  // `data:` is a DOCUMENT-arm capability by physics, not by choice: on the meta arm the embedder's `img-src`
  // is intersected in and drops it, so emitting it there would be a directive that can never match.
  if (policy.allowInlineData && delivery === "document") {
    sources.push("data:");
  }
  // `https:` only, NEVER `http:` — the app is commonly served over plain-http LAN with no HSTS, so an
  // `http:` allowance would be an unauthenticated cleartext channel (the app CSP's own rule, one vocabulary).
  if (policy.allowExternalMedia) {
    sources.push("https:");
  }
  return sources.join(" ");
}

/**
 * The card frame's Content-Security-Policy, verbatim. `default-src 'none'` denies everything not named —
 * including `connect-src`, so a card can style itself and can never fetch or phone home. `form-action`/
 * `base-uri` are named EXPLICITLY because neither falls back to `default-src` (a card
 * `<form action="https://evil">` and a `<base href>` retarget were both expressible under the old policy).
 * `style-src 'unsafe-inline'` is the card's whole point — the sandbox, not a nonce, is the guard.
 *
 * The DOCUMENT arm additionally names `script-src`, whose sources come from the document's POSTURE
 * ({@link CARD_FRAME_POSTURES}) — the only place scripts are nameable at all, and the ONLY directive the
 * posture moves. The META arm names none (and takes no posture), so `default-src 'none'` keeps covering
 * script-src there. The posture is REQUIRED rather than defaulted: a call site that has not decided which
 * document it is building must say `"static"` out loud, not inherit it from an argument it forgot.
 */
export function buildCardFrameCsp(policy: CardFrameMediaPolicy, delivery: CardFrameDelivery, posture: CardFramePosture): string {
  const media = mediaSources(policy, delivery);
  const directives = [
    `default-src 'none'`,
    `img-src ${media}`,
    `media-src ${media}`,
    `style-src 'unsafe-inline'`,
    `font-src 'self'`,
    `form-action 'none'`,
    `base-uri 'none'`,
  ];
  if (delivery === "meta") {
    return directives.join("; ");
  }
  // `sandbox` FIRST so a reader sees the isolation before the allowances, and the ONE script allowance
  // immediately after it — the two halves of the tier-B grant read as the pair they are reviewed as.
  // `frame-ancestors 'self'` says only our own origin may embed the card document (and, measured,
  // supersedes any X-Frame-Options on the same response — so the route owns its framing verdict outright).
  const grant = [`sandbox ${CARD_FRAME_SANDBOX.document}`.trim(), `script-src ${CARD_FRAME_SCRIPT_SOURCES[posture].join(" ")}`];
  return [...grant, ...directives, `frame-ancestors 'self'`].join("; ");
}

/** The response headers a routed frame document goes out with beside its policy, which the server's own-policy
 *  registrar writes. `no-store` because the document holds one viewer's bytes; `nosniff` because the body is
 *  attacker-influenced markup and must never be re-typed by a sniffing browser; `no-referrer` so a permitted
 *  external fetch cannot carry our URL anywhere. */
export function cardFrameResponseHeaders(): Record<string, string> {
  return {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  };
}

function themeVarsBlock(themeTokens: Readonly<Record<string, string>>): string {
  const decls = Object.entries(themeTokens)
    .map(([key, value]) => `${key}: ${value};`)
    .join(" ");
  return decls === "" ? "" : `:root { ${decls} }`;
}

/** The generic family the frame body ends its font list with, and paints alone when the theme font is dropped. */
export const FRAME_FONT_FALLBACK = "sans-serif";

// The base body rule so an UNSTYLED model card lands IN the app theme instead of browser-default
// white/serif. It USES the injected surface/text vars (`--sandbox-bg`/`--sandbox-fg`) — so an under-filled
// frame is a dark themed surface, not a white slab. The card's own CSS still layers on top of this.
// The root's scrollbar is the app's thin one (ui globals.css), tinted from the frame's own foreground token:
// a frame that outgrows its box scrolls inside itself, and the platform's wide light bar reads as a stray
// native control in a dark room. The frame has no access to the app's stylesheet, so the rule is restated here.
function baseBodyBlock(fontFamily: string | undefined): string {
  const font = fontFamily === undefined ? FRAME_FONT_FALLBACK : `${fontFamily}, ${FRAME_FONT_FALLBACK}`;
  const scrollbar = "html { scrollbar-width: thin; scrollbar-color: color-mix(in oklab, var(--sandbox-fg) 22%, transparent) transparent; }";
  // The host's root font-size carries the user's font scale; the frame cannot inherit it, so the host injects it
  // as a root percentage and the frame's root follows. Card text in rem/em scales; authored px stays fixed.
  const rootSize = `html { font-size: var(${CARD_FRAME_STYLE_TOKEN.rootSize}, 100%); }`;
  // A flow root, so the first and last children's margins stay inside the body: the pinned script measures
  // `body.scrollHeight`, and a margin that collapsed through the body would be cut from the frame.
  // The inset is the body's padding, so an authored background still fills the card to its edge.
  return `${scrollbar} ${rootSize} body { display: flow-root; margin: 0; padding: var(${CARD_FRAME_STYLE_TOKEN.inset}, 0); background: var(--sandbox-bg); color: var(--sandbox-fg); font-family: ${font}; }`;
}

// An external image the frame's policy holds draws as a designed placeholder instead of the browser's broken-image icon.
// The selector covers every absolute URL an `img` can name, so it needs no list of the card's URLs. The box is collapsed
// to its padding so the icon is clipped; an `img` with alt text lays the icon out beside the text where clipping misses
// it, so a pseudo-element paints over the box as well. Painting needs no request: a `url()` here would itself be held.
const HELD_IMAGE = 'img:is([src^="http:" i], [src^="https:" i], [src^="//"])';
const HELD_MEDIA_PATTERN = "repeating-linear-gradient(135deg, color-mix(in oklab, currentColor 10%, transparent) 0 0.5rem, transparent 0.5rem 1rem)";
const HELD_MEDIA_CSS = [
  `${HELD_IMAGE} { position: relative; box-sizing: content-box; width: 0; height: 0; overflow: hidden; font-size: 0; padding: 1.5rem 3rem; vertical-align: middle;`,
  `border: 1px dashed color-mix(in oklab, currentColor 45%, transparent); border-radius: 0.4rem; background: ${HELD_MEDIA_PATTERN}; }`,
  `${HELD_IMAGE}::before { content: ""; position: absolute; inset: 0; background: ${HELD_MEDIA_PATTERN}, var(--sandbox-bg); }`,
].join(" ");

/**
 * Adds the held-media placeholder sheet to a document {@link buildCardFrameDocument} produced, ahead of the card's own
 * sheet. The server calls it at each serve whose external-media grant is withdrawn, because a serve can narrow a grant
 * minted wider and the stored bytes are the wider document.
 */
export function holdCardFrameMedia(doc: string): string {
  return doc.replace("<style>", () => `<style>${HELD_MEDIA_CSS} `);
}

// A `<link>` or `<iframe>` start tag as the HTML tokenizer reads one: its name ends at whitespace, `/` or `>`, in any
// letter case. Matching every spelling of the tag, never its `rel` or `srcdoc`, leaves no hint keyword, rel-token or
// entity spelling to slip past. A match inside a comment, a raw-text element or an attribute value changes only that
// text.
const HELD_START_TAG = /<(?:link|iframe)(?=[\t\n\f\r />])/giu;
// What a held start tag becomes: a void element, so nothing after it is re-parented, and one that fetches nothing
// and loads no document whatever attributes it keeps. A held `<iframe>`'s raw text is parsed as markup instead,
// after the same hold ran over it.
const HELD_TAG_START = "<wbr";

// Authored markup with every `<link>` and `<iframe>` start tag held (the WEBKIT RESOURCE HINTS note in the header).
// It runs on the stylesheet too, because a sheet that closes its own `<style>` writes markup into the document head.
function holdAuthoredHints(text: string): string {
  return text.replace(HELD_START_TAG, HELD_TAG_START);
}

/**
 * Assembles the full card document. `metaCsp` is the SRCDOC arm's in-document policy; the routed arm passes
 * it `undefined` because its policy rides the response header (a `<meta>` copy there would be a second,
 * silently-diverging spelling of the same rule).
 *
 * `metaCsp` is therefore also the DELIVERY discriminator, and it decides whether the height script is
 * emitted: absent ⇒ the routed document, whose response policy names the script's hash ⇒ emit it; present ⇒
 * the srcdoc floor, where the embedder's `script-src 'self'` is intersected in and the hash can never match,
 * so a script tag there would be dead markup teaching the next reader that the floor measures itself. Same
 * physics as `data:` on the media directives.
 *
 * The script goes in `<head>`, ahead of the card body, so model-authored markup cannot swallow it (an
 * unclosed `<!--` in the body would) and so the untrusted content has no way to influence the one thing in
 * the document that is allowed to execute. It measures on DOMContentLoaded, hence never runs before a body.
 *
 * The clamps and the `<link>` and `<iframe>` hold run HERE, on every call, regardless of what the caller already did — the
 * server's call is a trust boundary and must not inherit the client's word for it.
 */
export function buildCardFrameDocument(content: CardFrameContent, metaCsp?: string): string {
  // Colors and non-color scalars land in ONE `:root` block but pass through TWO clamps, because the shapes
  // they admit are disjoint — see `clampCardFrameStyleTokens`. A key present in both records resolves to the
  // style one (declaration order in the same block), which is inert: the two slices name different vars.
  const themeCss = themeVarsBlock({ ...clampCardFrameThemeTokens(content.themeTokens), ...clampCardFrameStyleTokens(content.styleTokens) });
  const baseBody = baseBodyBlock(clampCardFrameFontFamily(content.fontFamily));
  const meta = metaCsp === undefined ? "" : `<meta http-equiv="Content-Security-Policy" content="${metaCsp}">`;
  const script = metaCsp === undefined ? `<script>${CARD_FRAME_HEIGHT_SCRIPT}</script>` : "";
  const rootAttributes = Object.entries(clampCardFrameRootAttributes(content.rootAttributes))
    .map(([name, value]) => ` ${name}="${value}"`)
    .join("");
  return [
    "<!doctype html>",
    `<html${rootAttributes}><head><meta charset="utf-8">`,
    meta,
    `<style>${themeCss} ${baseBody} ${holdAuthoredHints(content.css ?? "")}</style>`,
    script,
    "</head><body>",
    holdAuthoredHints(content.html),
    "</body></html>",
  ].join("");
}
