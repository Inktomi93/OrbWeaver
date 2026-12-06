// admin-provider-model — the provider dialog's pure vocabulary: the form shape, its seed from a stored row, the
// draft it sends, the field-wise patch an edit sends, the select items and each refusal in the admin's words. The
// provider schema in `@orb/contracts/inference` is the one validation authority; the form parses with it before sending,
// and the server parses again. An edit sends only `AdminProviderPatch` fields, because the endpoint is fixed once created.

import type {
  AdminProviderPatchInput,
  CatalogStrategy,
  ChatApi,
  Dialect,
  EndpointFeatures,
  ProviderAuth,
  ProviderDef,
  ProviderDefFlatInput,
  ProviderId,
  Task,
  Wire,
} from "@orb/contracts/inference";
import {
  BUDDY_TASK,
  CATALOG_STRATEGIES,
  CONNECTION_OP_CODES,
  DIALECTS,
  PROVIDER_AUTHS,
  primaryRoute,
  providerDefSchema,
  WIRE_DEFS,
  WIRES,
} from "@orb/contracts/inference";
import type { RefusalReason } from "@orb/contracts/refusal";
import type { SelectOption } from "@orb/ui/select";
import type { SelectItems } from "@orb/ui/select/items";
import {
  CHAT_API_LABELS,
  PROVIDER_AUTH_LABELS,
  PROVIDER_CATALOG_LABELS,
  PROVIDER_DIALECT_LABELS,
  PROVIDER_TASK_LABELS,
  PROVIDER_WIRE_LABELS,
  trpcErrorReason,
} from "#lib";
import type { FeatureDrafts } from "./admin-provider-features.ts";
import { adminProviderFeatures, featureDraftsOf } from "./admin-provider-features.ts";
import { ADMIN_PROVIDER_REFUSAL_TEXT } from "./user-admin-names.ts";

export interface AdminProviderFormValues {
  /** The id DRAFT: `""` until typed; the provider schema brands the trimmed value on save. */
  readonly id: ProviderId | "";
  readonly label: string;
  readonly wire: Wire;
  /** `""` when the wire takes none; only the `openai-compat` wire names a dialect. */
  readonly dialect: Dialect | "";
  readonly auth: ProviderAuth;
  /** `""` for a row whose connections supply the URL. */
  readonly baseUrl: string;
  readonly apis: readonly ChatApi[];
  /** Empty means every task the wire serves. */
  readonly serves: readonly Task[];
  readonly catalog: CatalogStrategy;
  readonly metered: boolean;
  readonly docsUrl: string;
  /** The text of each server quirk, by leaf id (`admin-provider-features.ts`); a quirk the row does not state reads as unset. */
  readonly featureDrafts: FeatureDrafts;
}

export const ADMIN_PROVIDER_DEFAULTS: AdminProviderFormValues = {
  id: "",
  label: "",
  wire: "openai-compat",
  dialect: "openai-compatible",
  auth: "apiKey",
  baseUrl: "",
  apis: ["chat-completions"],
  serves: [],
  catalog: "url",
  metered: true,
  docsUrl: "",
  featureDrafts: featureDraftsOf(undefined),
};

/** The stored row as the form's flat view: the admin editor edits ONE route (the server's first) beside the
 *  row's server-level block. The two feature levels are disjoint, so their union is the authored flat block. */
function flatFeaturesOf(row: ProviderDef): EndpointFeatures | undefined {
  const route = primaryRoute(row);
  if (row.features === undefined && route.features === undefined) {
    return undefined;
  }
  return { ...row.features, ...route.features };
}

/** The form seeded from a stored row, for an edit. */
export function adminProviderFormValuesOf(row: ProviderDef): AdminProviderFormValues {
  const route = primaryRoute(row);
  return {
    id: row.id,
    label: row.label,
    wire: route.wire,
    dialect: route.dialect ?? "",
    auth: row.auth,
    baseUrl: row.baseUrl ?? "",
    apis: route.apis,
    serves: route.serves ?? [],
    catalog: row.catalog,
    metered: row.metered,
    docsUrl: row.docsUrl ?? "",
    featureDrafts: featureDraftsOf(flatFeaturesOf(row)),
  };
}

/** Does this wire and sign-in carry a fixed base URL? An endpoint row takes its URL from each connection, an in-process
 *  row has none, and the agent-sdk wire is a subprocess. */
export function providerTakesBaseUrl(wire: Wire, auth: ProviderAuth): boolean {
  return wire !== "agent-sdk" && auth !== "endpoint" && auth !== "none";
}

function draftOf(values: AdminProviderFormValues, features: EndpointFeatures | undefined): ProviderDefFlatInput {
  const docsUrl = values.docsUrl.trim();
  const baseUrl = values.baseUrl.trim();
  // A task picked under another wire stays in the form but is no longer shown, so it never reaches the row.
  const serves = values.serves.filter((task) => WIRE_DEFS[values.wire].serves.includes(task));
  return {
    id: values.id.trim(),
    label: values.label.trim(),
    wire: values.wire,
    ...(values.wire === "openai-compat" && values.dialect !== "" ? { dialect: values.dialect } : {}),
    auth: values.auth,
    ...(providerTakesBaseUrl(values.wire, values.auth) && baseUrl !== "" ? { baseUrl } : {}),
    apis: values.apis.filter((api) => WIRE_DEFS[values.wire].apis.includes(api)),
    ...(serves.length === 0 ? {} : { serves }),
    catalog: values.catalog,
    metered: values.metered,
    ...(docsUrl === "" ? {} : { docsUrl }),
    ...(features === undefined ? {} : { features }),
  };
}

const ADMIN_PROVIDER_FIELDS = ["id", "label", "baseUrl", "docsUrl"] as const;

/** The fields a refusal is said on: the ones a refusal can be about and the dialog can mark. */
export type AdminProviderField = (typeof ADMIN_PROVIDER_FIELDS)[number];

/** One refusal in the admin's words: on the field it is about, or `null` for a refusal that is about the whole row. */
export interface AdminProviderProblem {
  readonly field: AdminProviderField | null;
  readonly text: string;
  /** The server quirk the refusal is about, by its leaf id; `field` is `null` then. Absent for every other refusal. */
  readonly leafId?: string;
}

function problemOfIssue(path: readonly PropertyKey[], values: AdminProviderFormValues): AdminProviderProblem {
  const field = path[0];
  if (field === "id") {
    return { field, text: ADMIN_PROVIDER_REFUSAL_TEXT.idFormat };
  }
  if (field === "baseUrl") {
    return { field, text: values.baseUrl.trim() === "" ? ADMIN_PROVIDER_REFUSAL_TEXT.baseUrlMissing : ADMIN_PROVIDER_REFUSAL_TEXT.baseUrlInvalid };
  }
  if (field === "docsUrl") {
    return { field, text: ADMIN_PROVIDER_REFUSAL_TEXT.docsUrlInvalid };
  }
  return { field: null, text: ADMIN_PROVIDER_REFUSAL_TEXT.invalid };
}

/** The form parsed by the provider schema: the flat document the create door takes and the canonical row it
 *  becomes, or what the schema refused, said once per field. */
export function adminProviderDraft(
  values: AdminProviderFormValues,
):
  | { readonly ok: true; readonly draft: ProviderDefFlatInput; readonly row: ProviderDef }
  | { readonly ok: false; readonly problems: readonly AdminProviderProblem[] } {
  const quirks = adminProviderFeatures(values.featureDrafts);
  const draft = draftOf(values, quirks.ok ? quirks.features : undefined);
  const parsed = providerDefSchema.safeParse(draft);
  if (parsed.success && quirks.ok) {
    return { ok: true, draft, row: parsed.data };
  }
  const problems = [
    ...(quirks.ok
      ? []
      : quirks.problems.map(
          (problem): AdminProviderProblem => ({ field: null, text: problem.text, ...(problem.leafId === null ? {} : { leafId: problem.leafId }) }),
        )),
    ...(parsed.success ? [] : parsed.error.issues.map((issue) => problemOfIssue(issue.path, values))),
  ];
  return { ok: false, problems: problems.filter((problem, at) => problems.findIndex((other) => other.text === problem.text) === at) };
}

/** The edit's patch: each field the form's flat draft changes against the stored row (its first route beside the
 *  server-level block), with `null` clearing an optional one. The quirks are compared parsed row to parsed row; the
 *  patch carries the draft's own spelling, which the router parses again. */
export function adminProviderPatch(row: ProviderDef, parsed: { readonly draft: ProviderDefFlatInput; readonly row: ProviderDef }): AdminProviderPatchInput {
  const next = parsed.draft;
  const route = primaryRoute(row);
  const same = (a: readonly string[] | undefined, b: readonly string[] | undefined): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  return {
    ...(next.label === row.label ? {} : { label: next.label }),
    ...(same(next.apis, route.apis) ? {} : { apis: next.apis }),
    ...(same(next.serves, route.serves) ? {} : { serves: next.serves ?? null }),
    ...(next.catalog === row.catalog ? {} : { catalog: next.catalog }),
    ...(next.metered === row.metered ? {} : { metered: next.metered }),
    ...(next.docsUrl === row.docsUrl ? {} : { docsUrl: next.docsUrl ?? null }),
    // Compared as drafts: both sides are written in the leaf table's order, so key order cannot make an unchanged block read as an edit.
    ...(JSON.stringify(featureDraftsOf(flatFeaturesOf(parsed.row))) === JSON.stringify(featureDraftsOf(flatFeaturesOf(row)))
      ? {}
      : { features: next.features ?? null }),
  };
}

const labelled = <V extends string>(values: readonly V[], labels: Readonly<Record<V, string>>): SelectOption[] =>
  values.map((value) => ({ value, label: labels[value] }));

export const WIRE_ITEMS: SelectItems = labelled(WIRES, PROVIDER_WIRE_LABELS);
export const DIALECT_ITEMS: SelectItems = labelled(DIALECTS, PROVIDER_DIALECT_LABELS);
export const AUTH_ITEMS: SelectItems = labelled(PROVIDER_AUTHS, PROVIDER_AUTH_LABELS);
export const CATALOG_ITEMS: SelectItems = labelled(CATALOG_STRATEGIES, PROVIDER_CATALOG_LABELS);

/** The chat APIs and tasks a wire can carry: a row narrows its wire and never widens it. */
export function wireApiItems(wire: Wire): readonly SelectOption[] {
  return labelled(WIRE_DEFS[wire].apis, CHAT_API_LABELS);
}
/** The tasks the editor offers for a wire. The buddy task shows only while the instance's buddy switch is on, a display
 *  filter: a row that already serves it keeps it on show, so saving the row never drops the stored task. */
export function wireTaskItems(wire: Wire, buddyEnabled: boolean, saved: readonly Task[]): readonly SelectOption[] {
  const offered = WIRE_DEFS[wire].serves.filter((task) => task !== BUDDY_TASK || buddyEnabled || saved.includes(BUDDY_TASK));
  return labelled(offered, PROVIDER_TASK_LABELS);
}

const REFUSAL_PROBLEMS: Readonly<Partial<Record<RefusalReason, AdminProviderProblem>>> = {
  [CONNECTION_OP_CODES.providerIdTaken]: { field: "id", text: ADMIN_PROVIDER_REFUSAL_TEXT.idTaken },
  [CONNECTION_OP_CODES.providerIdInUse]: { field: "id", text: ADMIN_PROVIDER_REFUSAL_TEXT.idInUse },
  [CONNECTION_OP_CODES.providerIdReserved]: { field: "id", text: ADMIN_PROVIDER_REFUSAL_TEXT.idReserved },
  [CONNECTION_OP_CODES.providerNotAdminRow]: { field: null, text: ADMIN_PROVIDER_REFUSAL_TEXT.gone },
  [CONNECTION_OP_CODES.providerRowInvalid]: { field: null, text: ADMIN_PROVIDER_REFUSAL_TEXT.invalid },
  [CONNECTION_OP_CODES.providerLabelSeparator]: { field: "label", text: ADMIN_PROVIDER_REFUSAL_TEXT.labelSeparator },
  [CONNECTION_OP_CODES.baseUrlInvalid]: { field: "baseUrl", text: ADMIN_PROVIDER_REFUSAL_TEXT.baseUrlInvalid },
  [CONNECTION_OP_CODES.baseUrlRefused]: { field: "baseUrl", text: ADMIN_PROVIDER_REFUSAL_TEXT.baseUrlRefused },
};

/** What a refused provider write says, and on which field. */
export function adminProviderRefusal(error: unknown): AdminProviderProblem {
  const reason = trpcErrorReason(error);
  return (reason === null ? undefined : REFUSAL_PROBLEMS[reason]) ?? { field: null, text: ADMIN_PROVIDER_REFUSAL_TEXT.other };
}
