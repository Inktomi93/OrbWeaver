// admin-provider-features — the provider dialog's quirk editor model: one leaf per field of `EndpointFeatures`, the text
// each leaf is edited as, and the parse back to the block the admin update verb takes. `endpointFeaturesSchema` is the
// one validation authority, so a declared path that names a host, or any other value it refuses, is said on the leaf it
// came from before anything is sent. The leaf table is total over the schema's fields: a new field fails `tsc` until it
// has a leaf here and a name in `@orb/client/lib/provider-labels.ts`.

import type { EndpointFeatures } from "@orb/contracts/inference";
import {
  BANNED_STRINGS_SPELLINGS,
  EFFORT_SPELLINGS,
  endpointFeaturesSchema,
  IMAGE_ARMS,
  MODEL_INFO_APIS,
  NATIVE_CHAT_APIS,
  OUTPUT_CAP_FIELDS,
  PREFILL_MODES,
  REASONING_BUDGET_FIELDS,
  RESPONSES_REASONING_STREAMS,
  SAMPLER_ENVELOPES,
  SAMPLER_KNOBS,
  SAMPLER_ORDER_SPELLINGS,
  STRICT_JSON_MODES,
  THINKING_OFF_SPELLINGS,
  TOKENIZE_APIS,
  WIRE_SCHEMA_MODES,
} from "@orb/contracts/inference";
import type { SelectOption } from "@orb/ui/select";
import { ENDPOINT_FEATURE_LABELS, ENDPOINT_FEATURE_PART_LABELS, samplerKnobWords } from "#lib";

/** The value a closed-choice leaf holds while the row states nothing for it. A text leaf holds `""`. */
const FEATURE_UNSET = "unset";

/** The control a leaf is edited with. `boolean` is a choice of unset, yes and no, because an unset quirk and a stated no differ. */
export type FeatureControl =
  | { readonly kind: "enum"; readonly options: readonly string[] }
  | { readonly kind: "boolean" }
  | { readonly kind: "text" }
  | { readonly kind: "number" }
  | { readonly kind: "list" };

export interface FeatureLeaf {
  /** Dash-joined path: a form field name, so it carries no dot. */
  readonly id: string;
  readonly path: readonly string[];
  readonly label: string;
  readonly control: FeatureControl;
}

/** The text each leaf holds, by leaf id. Every leaf has an entry. */
export type FeatureDrafts = Readonly<Record<string, string>>;

const L = ENDPOINT_FEATURE_LABELS;
const PART = ENDPOINT_FEATURE_PART_LABELS;

function leaf(path: readonly string[], label: string, control: FeatureControl): FeatureLeaf {
  return { id: path.join("-"), path, label, control };
}

const choice = (options: readonly string[]): FeatureControl => ({ kind: "enum", options });
const TEXT: FeatureControl = { kind: "text" };
const NUMBER: FeatureControl = { kind: "number" };
const BOOLEAN: FeatureControl = { kind: "boolean" };
const LIST: FeatureControl = { kind: "list" };

const LEAVES_BY_FEATURE: Record<keyof EndpointFeatures, readonly FeatureLeaf[]> = {
  prefill: [leaf(["prefill"], L.prefill, choice(PREFILL_MODES))],
  prefillSuppressesThinking: [leaf(["prefillSuppressesThinking"], L.prefillSuppressesThinking, BOOLEAN)],
  strictJson: [leaf(["strictJson"], L.strictJson, choice(STRICT_JSON_MODES))],
  structuredMode: [leaf(["structuredMode"], L.structuredMode, choice(WIRE_SCHEMA_MODES))],
  effort: [leaf(["effort"], L.effort, choice(EFFORT_SPELLINGS))],
  effortMaxLiteral: [leaf(["effortMaxLiteral"], L.effortMaxLiteral, BOOLEAN)],
  outputCapField: [leaf(["outputCapField"], L.outputCapField, choice(OUTPUT_CAP_FIELDS))],
  images: [leaf(["images"], L.images, choice(IMAGE_ARMS))],
  modelInfoApi: [leaf(["modelInfoApi"], L.modelInfoApi, choice(MODEL_INFO_APIS))],
  nativeChat: [leaf(["nativeChat"], L.nativeChat, choice(NATIVE_CHAT_APIS))],
  responsesReasoningStream: [leaf(["responsesReasoningStream"], L.responsesReasoningStream, choice(RESPONSES_REASONING_STREAMS))],
  detectServer: [leaf(["detectServer"], L.detectServer, BOOLEAN)],
  keyCheckPath: [leaf(["keyCheckPath"], L.keyCheckPath, TEXT)],
  forbiddenIsNotCredentialVerdict: [leaf(["forbiddenIsNotCredentialVerdict"], L.forbiddenIsNotCredentialVerdict, BOOLEAN)],
  rerankPath: [leaf(["rerankPath"], L.rerankPath, TEXT)],
  sleep: [
    leaf(["sleep", "isSleepingPath"], `${L.sleep}: ${PART.sleep.isSleepingPath}`, TEXT),
    leaf(["sleep", "wakePath"], `${L.sleep}: ${PART.sleep.wakePath}`, TEXT),
  ],
  reasoningKeys: [leaf(["reasoningKeys"], L.reasoningKeys, LIST)],
  betaChatPath: [leaf(["betaChatPath"], L.betaChatPath, TEXT)],
  samplerKeys: SAMPLER_KNOBS.map((knob) => leaf(["samplerKeys", knob], `${L.samplerKeys}: ${samplerKnobWords(knob)}`, TEXT)),
  samplerAliases: SAMPLER_KNOBS.map((knob) => leaf(["samplerAliases", knob], `${L.samplerAliases}: ${samplerKnobWords(knob)}`, LIST)),
  samplerOrder: [leaf(["samplerOrder"], L.samplerOrder, choice(SAMPLER_ORDER_SPELLINGS))],
  bannedStrings: [leaf(["bannedStrings"], L.bannedStrings, choice(BANNED_STRINGS_SPELLINGS))],
  samplerEnvelope: [leaf(["samplerEnvelope"], L.samplerEnvelope, choice(SAMPLER_ENVELOPES))],
  antislop: [leaf(["antislop"], L.antislop, BOOLEAN)],
  tokenizeApi: [leaf(["tokenizeApi"], L.tokenizeApi, choice(TOKENIZE_APIS))],
  thinkingOff: [leaf(["thinkingOff"], L.thinkingOff, choice(THINKING_OFF_SPELLINGS))],
  reasoningBudgetField: [leaf(["reasoningBudgetField"], L.reasoningBudgetField, choice(REASONING_BUDGET_FIELDS))],
  keepAlive: [leaf(["keepAlive"], L.keepAlive, TEXT)],
  numBatch: [leaf(["numBatch"], L.numBatch, NUMBER)],
  pricing: [
    leaf(["pricing", "inputPerMTok"], `${L.pricing}: ${PART.pricing.inputPerMTok}`, NUMBER),
    leaf(["pricing", "outputPerMTok"], `${L.pricing}: ${PART.pricing.outputPerMTok}`, NUMBER),
    leaf(["pricing", "cacheReadPerMTok"], `${L.pricing}: ${PART.pricing.cacheReadPerMTok}`, NUMBER),
    leaf(["pricing", "cacheWritePerMTok"], `${L.pricing}: ${PART.pricing.cacheWritePerMTok}`, NUMBER),
  ],
  concurrency: [
    leaf(["concurrency", "embed"], `${L.concurrency}: ${PART.concurrency.embed}`, NUMBER),
    leaf(["concurrency", "imageEmbed"], `${L.concurrency}: ${PART.concurrency.imageEmbed}`, NUMBER),
    leaf(["concurrency", "summarize"], `${L.concurrency}: ${PART.concurrency.summarize}`, NUMBER),
  ],
  embedBatch: [
    leaf(["embedBatch", "maxTokens"], `${L.embedBatch}: ${PART.embedBatch.maxTokens}`, NUMBER),
    leaf(["embedBatch", "floorTokensPerSec"], `${L.embedBatch}: ${PART.embedBatch.floorTokensPerSec}`, NUMBER),
  ],
  requestTimeoutMs: [leaf(["requestTimeoutMs"], L.requestTimeoutMs, NUMBER)],
};

export const FEATURE_LEAVES: readonly FeatureLeaf[] = Object.values(LEAVES_BY_FEATURE).flat();

/** The options a closed-choice leaf offers: unset first, then each value. A boolean offers yes and no in the schema's own spelling. */
export function featureChoiceItems(control: Extract<FeatureControl, { readonly kind: "enum" | "boolean" }>): readonly SelectOption[] {
  const values = control.kind === "boolean" ? ["true", "false"] : control.options;
  return [{ value: FEATURE_UNSET, label: "Not set" }, ...values.map((value) => ({ value, label: value }))];
}

function valueAt(root: unknown, path: readonly string[]): unknown {
  let cursor: unknown = root;
  for (const segment of path) {
    if (typeof cursor !== "object" || cursor === null) {
      return undefined;
    }
    cursor = Object.entries(cursor).find(([key]) => key === segment)?.[1];
  }
  return cursor;
}

function withValueAt(root: Readonly<Record<string, unknown>>, path: readonly string[], value: unknown): Record<string, unknown> {
  const [head, ...rest] = path;
  if (head === undefined) {
    return { ...root };
  }
  if (rest.length === 0) {
    return { ...root, [head]: value };
  }
  const child = root[head];
  const branch = typeof child === "object" && child !== null && !Array.isArray(child) ? Object.fromEntries(Object.entries(child)) : {};
  return { ...root, [head]: withValueAt(branch, rest, value) };
}

function draftOf(leafOf: FeatureLeaf, value: unknown): string {
  const closed = leafOf.control.kind === "enum" || leafOf.control.kind === "boolean";
  if (value === undefined) {
    return closed ? FEATURE_UNSET : "";
  }
  return Array.isArray(value) ? value.map(scalarText).join(", ") : scalarText(value);
}

// The schema's leaves hold strings, numbers, booleans and lists of strings, so nothing else reaches a draft.
function scalarText(value: unknown): string {
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? String(value) : "";
}

/** The text of every leaf for a row's stored quirks; a row with none reads every leaf as unset. */
export function featureDraftsOf(features: EndpointFeatures | undefined): FeatureDrafts {
  return Object.fromEntries(FEATURE_LEAVES.map((entry) => [entry.id, draftOf(entry, valueAt(features, entry.path))]));
}

function valueOfDraft(control: FeatureControl, text: string): unknown {
  switch (control.kind) {
    case "boolean":
      return text === "true";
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
  for (const entry of FEATURE_LEAVES) {
    const text = (drafts[entry.id] ?? "").trim();
    if (text !== "" && text !== FEATURE_UNSET) {
      raw = withValueAt(raw, entry.path, valueOfDraft(entry.control, text));
    }
  }
  const parsed = endpointFeaturesSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      problems: parsed.error.issues.map((issue) => {
        const owner = FEATURE_LEAVES.find((entry) => entry.path.every((segment, at) => issue.path[at] === segment));
        return owner === undefined ? { leafId: null, text: issue.message } : { leafId: owner.id, text: `${owner.label}: ${issue.message}` };
      }),
    };
  }
  return { ok: true, features: Object.keys(parsed.data).length === 0 ? undefined : parsed.data };
}
