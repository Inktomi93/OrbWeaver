// admin-provider-features — the provider dialog's quirk editor model: one leaf per field of `EndpointFeatures`, read off
// the shared quirk table (`@orb/client/lib/endpoint-feature-leaves.ts`, the same table the connection editor reads), the
// text each leaf is edited as, and the parse back to the block the admin update verb takes. `endpointFeaturesSchema` is
// the one validation authority, so a declared path that names a host, or any other value it refuses, is said on the leaf
// it came from before anything is sent.

import type { EndpointFeatures } from "@orb/contracts/inference";
import { endpointFeaturesSchema, serverFeaturesSchema } from "@orb/contracts/inference";
import type { KeyChain } from "@orb/kit/objects";
import { valueAt, withValueAt } from "@orb/kit/objects";
import type { SelectOption } from "@orb/ui/select";
import type { QuirkLeaf } from "#lib";
import { ENDPOINT_FEATURE_LEAVES_BY_FIELD } from "#lib";
import { ADMIN_FEATURE_UNSET } from "./user-admin-names.ts";

/** The value a closed-choice leaf holds while the row states nothing for it. A text leaf holds `""`. */
const FEATURE_UNSET = "unset";

/** The control a leaf is edited with. `boolean` is a choice of unset, yes and no, because an unset quirk and a stated no
 *  differ; `switch` is a choice of unset and on, because its off is the absence. */
type FeatureControl =
  | Extract<QuirkLeaf["edit"], { readonly kind: "enum" }>
  | { readonly kind: "boolean" }
  | { readonly kind: "switch"; readonly on: unknown }
  | { readonly kind: "text" }
  | { readonly kind: "number" }
  | { readonly kind: "list" };

export interface FeatureLeaf {
  /** Dash-joined keys: a form field name, so it carries no dot. */
  readonly id: string;
  readonly keys: KeyChain<EndpointFeatures>;
  readonly label: string;
  readonly control: FeatureControl;
}

/** The text each leaf holds, by leaf id. Every leaf has an entry. */
export type FeatureDrafts = Readonly<Record<string, string>>;

function controlOf(edit: QuirkLeaf["edit"]): FeatureControl {
  switch (edit.kind) {
    case "enum":
      return { kind: "enum", options: edit.options, ...(edit.labelOf === undefined ? {} : { labelOf: edit.labelOf }) };
    case "switch":
      return { kind: "switch", on: edit.on };
    case "boolean":
    case "text":
    case "number":
    case "list":
      return { kind: edit.kind };
    // A closed set is typed as its members' list; the schema refuses a word outside the set on the leaf it came from.
    case "set":
      return { kind: "list" };
  }
}

function leafOf(quirk: QuirkLeaf): FeatureLeaf {
  return { id: quirk.keys.join("-"), keys: quirk.keys, label: `${quirk.name.charAt(0).toUpperCase()}${quirk.name.slice(1)}`, control: controlOf(quirk.edit) };
}

export const FEATURE_LEAVES: readonly FeatureLeaf[] = Object.values(ENDPOINT_FEATURE_LEAVES_BY_FIELD).flat().map(leafOf);

/** The quirks of the server as a whole, which the row holds once. */
export const SERVER_FEATURE_LEAVES: readonly FeatureLeaf[] = FEATURE_LEAVES.filter((leaf) => Object.hasOwn(serverFeaturesSchema.shape, leaf.keys[0]));

/** The quirks of one route's protocol, which each route holds for itself. */
export const ROUTE_FEATURE_LEAVES: readonly FeatureLeaf[] = FEATURE_LEAVES.filter((leaf) => !SERVER_FEATURE_LEAVES.includes(leaf));

/** The options a closed-choice leaf offers: unset first, then each value. A boolean offers yes and no in the schema's own spelling. */
export function featureChoiceItems(control: Extract<FeatureControl, { readonly kind: "enum" | "boolean" | "switch" }>): readonly SelectOption[] {
  const labelOf = control.kind === "enum" ? control.labelOf : undefined;
  return [{ value: FEATURE_UNSET, label: ADMIN_FEATURE_UNSET }, ...choiceValues(control).map((value) => ({ value, label: labelOf?.(value) ?? value }))];
}

function choiceValues(control: Extract<FeatureControl, { readonly kind: "enum" | "boolean" | "switch" }>): readonly string[] {
  if (control.kind === "enum") {
    return control.options;
  }
  return control.kind === "boolean" ? ["true", "false"] : ["true"];
}

function draftOf(leaf: FeatureLeaf, value: unknown): string {
  const closed = leaf.control.kind === "enum" || leaf.control.kind === "boolean" || leaf.control.kind === "switch";
  if (value === undefined) {
    return closed ? FEATURE_UNSET : "";
  }
  if (leaf.control.kind === "switch") {
    return value === leaf.control.on ? "true" : FEATURE_UNSET;
  }
  return Array.isArray(value) ? value.map(scalarText).join(", ") : scalarText(value);
}

// The schema's leaves hold strings, numbers, booleans and lists of strings, so nothing else reaches a draft.
function scalarText(value: unknown): string {
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? String(value) : "";
}

/** The text of every leaf for a row's stored quirks; a row with none reads every leaf as unset. */
export function featureDraftsOf(features: EndpointFeatures | undefined): FeatureDrafts {
  return Object.fromEntries(FEATURE_LEAVES.map((leaf) => [leaf.id, draftOf(leaf, valueAt(features, leaf.keys))]));
}

function valueOfDraft(control: FeatureControl, text: string): unknown {
  switch (control.kind) {
    case "boolean":
      return text === "true";
    case "switch":
      return control.on;
    case "number":
      return Number(text);
    case "list":
      return text
        .split(",")
        .map((part) => part.trim())
        .filter((part) => part !== "");
    case "enum":
    case "text":
      return text;
  }
}

/** One refusal of the quirks: on the leaf it is about, or `null` when it is about the block as a whole. */
export interface FeatureProblem {
  readonly leafId: string | null;
  readonly text: string;
}

/** The quirks the leaves state, parsed by the schema the server parses with; `undefined` when every leaf is unset. */
export function adminProviderFeatures(
  drafts: FeatureDrafts,
): { readonly ok: true; readonly features: EndpointFeatures | undefined } | { readonly ok: false; readonly problems: readonly FeatureProblem[] } {
  let raw: Record<string, unknown> = {};
  for (const leaf of FEATURE_LEAVES) {
    const text = (drafts[leaf.id] ?? "").trim();
    if (text !== "" && text !== FEATURE_UNSET) {
      raw = withValueAt(raw, leaf.keys, valueOfDraft(leaf.control, text));
    }
  }
  const parsed = endpointFeaturesSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      problems: parsed.error.issues.map((issue) => {
        const owner = FEATURE_LEAVES.find((leaf) => leaf.keys.every((key, at) => issue.path[at] === key));
        return owner === undefined ? { leafId: null, text: issue.message } : { leafId: owner.id, text: `${owner.label}: ${issue.message}` };
      }),
    };
  }
  return { ok: true, features: Object.keys(parsed.data).length === 0 ? undefined : parsed.data };
}
