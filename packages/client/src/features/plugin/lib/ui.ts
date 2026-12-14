import type {
  PluginBoundBoolean,
  PluginBoundGridTile,
  PluginBoundKeyValueRow,
  PluginButtonNode,
  PluginCommandArgSpec,
  PluginCommandArgs,
  PluginCommandArgValue,
  PluginPrimaryArbitration,
  PluginSelectOption,
  PluginStateBinding,
  PluginSurfaceAnchor,
  PluginSurfaceNode,
} from "@orb/contracts/plugin";
import {
  assertNever,
  IDENT_RE,
  LABEL_MAX,
  labelSchema,
  PLUGIN_GRID_TILES_MAX,
  PLUGIN_ROWS_MAX,
  PLUGIN_TABS_OPTIONS_MAX,
  PLUGIN_TILE_TAGS_MAX,
  pluginBoundKeyValueRowSchema,
  pluginChildNodes,
  readonlyArrayOutput,
} from "@orb/contracts/plugin";
import type { AssetId } from "@orb/kit/ids";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { z } from "zod";

/** WHICH ANCHORS HONOUR A `primary` BUTTON — coded in the
 *  {@link PLUGIN_FOOTER_NODE_KIND_ALLOWED} pattern one axis over (a TOTAL `Record<anchor, boolean>`, so a new
 *  {@link PLUGIN_SURFACE_ANCHORS} member fails `tsc` until someone DECIDES its attention budget rather than
 *  inheriting an answer from silence).
 *
 *  The line is WHO OWNS THE REGION'S ATTENTION BUDGET:
 *   - `page` / `dialog` — TRUE. The plugin's surface IS the whole region (a full CONTENT pane; a modal body),
 *     so its one decision affordance is the region's one primary.
 *   - every other anchor — FALSE, and each for the same reason: the surface is a GUEST inside host chrome whose
 *     primary belongs to the host. `chat-flank`/`chat-settings-section` are the chat CONTROL BAND whose
 *     one-primary law this honours; `settings` is a row inside the plugins pane; `tool-card` is one card in a
 *     transcript; `message-footer` is per-row decoration that already refuses `button` outright
 *     ({@link PLUGIN_FOOTER_NODE_KIND_ALLOWED}) — `false` here is the belt under that suspender.
 *
 *  This record decides ADMISSION only. The one-per-anchor count is {@link resolvePluginPrimaryButton}'s. */
export const PLUGIN_ANCHOR_PRIMARY_ALLOWED = {
  settings: false,
  "chat-flank": false,
  "chat-settings-section": false,
  "tool-card": false,
  "message-footer": false,
  page: true,
  dialog: true,
} as const satisfies Record<PluginSurfaceAnchor, boolean>;

// ONE bound tile as published state, validated at RESOLVE — the registration gate cannot see state, so this
//  schema is where an untrusted entry is judged. `assetId` is FORMAT-validated exactly like the `image` node's
//  (a URL or garbage is unspellable); OWNERSHIP is the server resolve's job, same as everywhere.
const pluginBoundGridTileSchema = z
  .object({
    id: z.string().regex(IDENT_RE),
    title: z.string().max(LABEL_MAX),
    subtitle: z.string().max(LABEL_MAX).optional(),
    badge: z.string().max(LABEL_MAX).optional(),
    assetId: typeIdSchema(ID_PREFIX.asset).optional(),
    alt: z.string().max(LABEL_MAX).optional(),
    tags: readonlyArrayOutput(z.array(z.string().max(LABEL_MAX)).max(PLUGIN_TILE_TAGS_MAX)).optional(),
  })
  .strip() satisfies z.ZodType<PluginBoundGridTile>;

/** Resolve a grid's `tilesFrom` binding against published state: read the path, validate EVERY entry, clamp
 *  the count. The three postures, each deliberate:
 *   - a missing/non-array path resolves to NO tiles (the binding-miss posture every `$state` slot has — the
 *     grid renders its `empty` line, never a crash);
 *   - a malformed ENTRY is DROPPED, not fatal (one bad row must not blank a whole results page — the D53
 *     skip posture applied to data);
 *   - the count clamps to {@link PLUGIN_GRID_TILES_MAX} (the same cap the declared arm's schema enforces —
 *     state must not be a loophole past a registration bound; past-cap results are the plugin's paging
 *     problem, exactly as they are for declared tiles).
 *  Pure + isomorphic: the client renderer resolves with it, and a test can drive it with no DOM. The
 *  aggregate payload is already bounded upstream by the `ui.setState` 16 KiB cap. */
export function resolvePluginBoundTiles(state: Record<string, unknown>, binding: PluginStateBinding): readonly PluginBoundGridTile[] {
  return resolveBoundArray(state, binding, pluginBoundGridTileSchema, PLUGIN_GRID_TILES_MAX);
}

/** The dotted-path read every bound-arm resolver shares: `{ $state: "a.b" }` against published state,
 *  `undefined` for any miss or non-object hop (the binding-miss posture every `$state` slot has). */
function readBindingPath(state: Record<string, unknown>, binding: PluginStateBinding): unknown {
  let cursor: unknown = state;
  for (const segment of binding.$state.split(".")) {
    if (typeof cursor !== "object" || cursor === null) {
      return;
    }
    // A binding path walks arrays by index as well as objects by key.
    cursor = Reflect.get(cursor, segment);
  }
  return cursor;
}

/** The shared bound-ARRAY resolve (tiles / select options / keyValue rows): read the path, validate
 *  EVERY entry against the arm's own schema (malformed ⇒ DROPPED, never fatal — one bad row must not
 *  blank a page), clamp the count to the same cap the declared arm's schema enforces (state is never a
 *  loophole past a registration bound). Pure + isomorphic, like every resolver here. */
function resolveBoundArray<T>(state: Record<string, unknown>, binding: PluginStateBinding, schema: z.ZodType<T>, cap: number): readonly T[] {
  const cursor = readBindingPath(state, binding);
  if (!Array.isArray(cursor)) {
    return [];
  }
  const out: T[] = [];
  for (const entry of cursor) {
    if (out.length >= cap) {
      break;
    }
    const parsed = schema.safeParse(entry);
    if (parsed.success) {
      out.push(parsed.data);
    }
  }
  return out;
}

// Strip mode: also reads plugin guest data.
// ONE bound select option as published state — the declared `PluginSelectOption` shape, judged at
//  RESOLVE (the registration gate cannot see state).
const pluginBoundSelectOptionSchema = z.object({ value: z.string().max(LABEL_MAX), label: labelSchema }).strip() satisfies z.ZodType<PluginSelectOption>;

/** Resolve a select's `optionsFrom` binding: the per-entry gate + the {@link PLUGIN_ROWS_MAX}
 *  clamp, the `resolvePluginBoundTiles` posture exactly. A miss resolves to NO options — the renderer
 *  shows an empty select rather than crashing (the plugin publishes its vocabulary with the same state
 *  write that populates the page). */
export function resolvePluginBoundSelectOptions(state: Record<string, unknown>, binding: PluginStateBinding): readonly PluginSelectOption[] {
  return resolveBoundArray(state, binding, pluginBoundSelectOptionSchema, PLUGIN_ROWS_MAX);
}

/** Resolve a `tabs` node's `optionsFrom` binding — the select resolver's twin, differing ONLY in the
 *  clamp: a strip paints every option at once, so it clamps to {@link PLUGIN_TABS_OPTIONS_MAX}, the same
 *  bound its declared arm's schema enforces. State is never a loophole past a registration bound, and here
 *  the bound is the layout's. */
export function resolvePluginBoundTabOptions(state: Record<string, unknown>, binding: PluginStateBinding): readonly PluginSelectOption[] {
  return resolveBoundArray(state, binding, pluginBoundSelectOptionSchema, PLUGIN_TABS_OPTIONS_MAX);
}

/** Resolve a bindable BOOLEAN (`grid.loading`): a `{ $state }` binding read against published state,
 *  else the literal. TRUE only on a real `true` — a missing path, a non-boolean, or a truthy string all
 *  resolve FALSE, because "loading" is a claim a plugin makes deliberately and a binding miss must never
 *  wedge a grid into a permanent skeleton (the binding-miss posture every `$state` slot has, pointed at the
 *  safe arm). Pure + isomorphic, like every resolver here. */
export function resolvePluginBoundBoolean(state: Record<string, unknown>, value: PluginBoundBoolean): boolean {
  if (typeof value === "boolean") {
    return value;
  }
  return readBindingPath(state, value) === true;
}

/** Does `node` render? Absent `when` ⇒ yes; a literal decides; a binding hides ONLY on a published `false`. The
 *  miss posture is the opposite arm from {@link resolvePluginBoundBoolean}'s on purpose: a missing path or a
 *  non-boolean SHOWS the node, because a binding typo that silently removed a control would strand the person,
 *  while one that leaves it visible is a defect the author sees. Pure + isomorphic, like every resolver here. */
export function resolvePluginNodeShown(state: Record<string, unknown>, node: PluginSurfaceNode): boolean {
  if (node.when === undefined || typeof node.when === "boolean") {
    return node.when ?? true;
  }
  return readBindingPath(state, node.when) !== false;
}

/** Resolve a keyValue's `rowsFrom` binding — same gate, same clamp, same miss posture. */
export function resolvePluginBoundKeyValueRows(state: Record<string, unknown>, binding: PluginStateBinding): readonly PluginBoundKeyValueRow[] {
  return resolveBoundArray(state, binding, pluginBoundKeyValueRowSchema, PLUGIN_ROWS_MAX);
}

/** Resolve an image's `assetFrom` binding: the path's value IFF it is a well-formed asset id — the same
 *  format wall the declared `assetId` passes at registration, applied at resolve because state cannot be
 *  judged earlier. Anything else (missing path, wrong type, malformed id) is `undefined` ⇒ the node paints
 *  its placeholder. Ownership is the server resolve's, as everywhere. */
export function resolvePluginBoundAssetId(state: Record<string, unknown>, binding: PluginStateBinding): AssetId | undefined {
  let cursor: unknown = state;
  for (const segment of binding.$state.split(".")) {
    if (typeof cursor !== "object" || cursor === null) {
      return;
    }
    // A binding path walks arrays by index as well as objects by key.
    cursor = Reflect.get(cursor, segment);
  }
  const parsed = typeIdSchema(ID_PREFIX.asset).safeParse(cursor);
  return parsed.success ? parsed.data : undefined;
}

/** Coerce a bag of RAW STRING inputs — the composer's parsed `name=value` map, or the palette's typed-field
 *  strings — into the typed {@link PluginCommandArgValue} bag per `specs`, collecting a human error per offending
 *  arg (missing-required, non-number, off-enum). Pure + isomorphic: it runs CLIENT-side for UX (block dispatch on
 *  an error, show the sentence), and the SERVER independently re-validates the typed result at the membrane
 *  ({@link pluginCommandArgsSchema}) — a client is untrusted on both ends of this boundary. Keys not naming a
 *  declared arg are DROPPED (a command receives only what it declared). */
export function coercePluginCommandArgs(
  specs: readonly PluginCommandArgSpec[],
  raw: Readonly<Record<string, string>>,
): { readonly values: PluginCommandArgs; readonly errors: readonly string[] } {
  const values: PluginCommandArgs = {};
  const errors: string[] = [];
  for (const spec of specs) {
    const input = raw[spec.name];
    if (input === undefined || input === "") {
      if (spec.required === true) {
        errors.push(`${spec.name} is required`);
      }
      continue;
    }
    const coerced = coerceArgValue(spec, input);
    if (coerced.ok) {
      values[spec.name] = coerced.value;
    } else {
      errors.push(`${spec.name}: ${coerced.error}`);
    }
  }
  return { values, errors };
}

/** One raw input, coerced to its declared type. The `type` dispatch is exhaustive via `assertNever`, so a new
 *  {@link PLUGIN_COMMAND_ARG_TYPES} member fails `tsc` here until it is given a coercion. */
function coerceArgValue(
  spec: PluginCommandArgSpec,
  input: string,
): { readonly ok: true; readonly value: PluginCommandArgValue } | { readonly ok: false; readonly error: string } {
  switch (spec.type) {
    case "string":
      return { ok: true, value: input };
    case "number": {
      const n = Number(input);
      return Number.isFinite(n) ? { ok: true, value: n } : { ok: false, error: `'${input}' is not a number` };
    }
    case "boolean": {
      if (input === "true") {
        return { ok: true, value: true };
      }
      if (input === "false") {
        return { ok: true, value: false };
      }
      return { ok: false, error: `'${input}' is not true or false` };
    }
    case "enum":
      return spec.enumValues.includes(input) ? { ok: true, value: input } : { ok: false, error: `'${input}' is not one of ${spec.enumValues.join(", ")}` };
    default:
      return assertNever(spec);
  }
}

/** ARBITRATE the spec's `primary` buttons for the anchor it is mounted at. PURE and total — the ONE home
 *  for "who gets the primary", so the seven mount sites cannot each invent an answer.
 *
 *  WHY IT IS A RENDER RULE. A spec is registered once and could be mounted at any anchor, so admissibility
 *  cannot be decided at parse; and a spec that DOES over-claim must still render — demotion is a legible
 *  outcome, a refused registration is a dead surface. First-in-document-order wins because that is the order a
 *  person reads the surface in, and it makes the outcome deterministic rather than dependent on which subtree
 *  React commits first. It takes the binding root because a hidden node ({@link resolvePluginNodeShown}) is not
 *  in the document a person reads: a hidden primary claiming the slot would demote the one they can see. */
export function resolvePluginPrimaryButton(spec: PluginSurfaceNode, anchor: PluginSurfaceAnchor, state: Record<string, unknown>): PluginPrimaryArbitration {
  const claimants: PluginButtonNode[] = [];
  const walk = (node: PluginSurfaceNode): void => {
    if (!resolvePluginNodeShown(state, node)) {
      return;
    }
    if (node.kind === "button" && node.variant === "primary") {
      claimants.push(node);
    }
    // The recursion seam, never a per-kind guess — a `masterDetail` stage body holds the browse genre's
    // real CTA, and a walk blind to it would hand the primary to a button nobody can see.
    for (const child of pluginChildNodes(node)) {
      walk(child);
    }
  };
  walk(spec);
  if (!PLUGIN_ANCHOR_PRIMARY_ALLOWED[anchor]) {
    return { granted: null, refused: claimants };
  }
  return { granted: claimants[0] ?? null, refused: claimants.slice(1) };
}
