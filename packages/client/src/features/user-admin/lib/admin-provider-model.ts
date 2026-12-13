// admin-provider-model — the provider dialog's pure vocabulary: the form shape, its seed from a stored row, the
// draft it sends, the field-wise patch an edit sends, the select items and each refusal in the admin's words. The
// provider schema in `@orb/contracts/inference` is the one validation authority; the form parses with it before sending,
// and the server parses again. The form holds every route of the row; an edit sends only `AdminProviderPatch` fields, each
// route's keyed by the identity it was stored under, because the endpoint is fixed once created (D17).

import type {
  AdminProviderPatchInput,
  ApiFeatures,
  CatalogStrategy,
  ChatApi,
  Dialect,
  EndpointFeatures,
  ProviderAuth,
  ProviderDef,
  ProviderDefRoutedInput,
  ProviderId,
  ProviderRoute,
  ProviderRouteInput,
  Task,
  Wire,
} from "@orb/contracts/inference";
import {
  adminRouteMatchOf,
  BUDDY_TASK,
  CATALOG_STRATEGIES,
  CONNECTION_OP_CODES,
  DIALECT,
  DIALECTS,
  PROVIDER_AUTHS,
  primaryRoute,
  providerDefSchema,
  splitEndpointFeatures,
  WIRE,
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

/** One route as the form edits it. Its wire, dialect and path are its endpoint: chosen at create, fixed after (D17). */
export interface AdminRouteFormValues {
  readonly wire: Wire;
  /** `""` when the wire takes none (`WIRE_DEFS[wire].takesDialect`). */
  readonly dialect: Dialect | "";
  /** `""` for the base URL as stated; shown, never edited. */
  readonly path: string;
  readonly apis: readonly ChatApi[];
  /** Empty means every task the wire serves. */
  readonly serves: readonly Task[];
  /** The text of each of this route's protocol quirks, by leaf id (`ROUTE_FEATURE_LEAVES`). */
  readonly featureDrafts: FeatureDrafts;
}

export interface AdminProviderFormValues {
  /** The id DRAFT: `""` until typed; the provider schema brands the trimmed value on save. */
  readonly id: ProviderId | "";
  readonly label: string;
  readonly auth: ProviderAuth;
  /** `""` for a row whose connections supply the URL. */
  readonly baseUrl: string;
  readonly catalog: CatalogStrategy;
  readonly metered: boolean;
  readonly docsUrl: string;
  /** The text of each server quirk, by leaf id (`SERVER_FEATURE_LEAVES`); a quirk the row does not state reads as unset. */
  readonly featureDrafts: FeatureDrafts;
  /** Every route of the row, in its order; a new row has one. */
  readonly routes: readonly [AdminRouteFormValues, ...AdminRouteFormValues[]];
}

export const ADMIN_PROVIDER_DEFAULTS: AdminProviderFormValues = {
  id: "",
  label: "",
  auth: "apiKey",
  baseUrl: "",
  catalog: "url",
  metered: true,
  docsUrl: "",
  featureDrafts: featureDraftsOf(undefined),
  routes: [
    { wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, path: "", apis: ["chat-completions"], serves: [], featureDrafts: featureDraftsOf(undefined) },
  ],
};

function routeFormValuesOf(route: ProviderRoute): AdminRouteFormValues {
  return {
    wire: route.wire,
    dialect: route.dialect ?? "",
    path: route.path ?? "",
    apis: route.apis,
    serves: route.serves ?? [],
    featureDrafts: featureDraftsOf(route.features),
  };
}

/** The form seeded from a stored row, for an edit: the server-level block and every route. */
export function adminProviderFormValuesOf(row: ProviderDef): AdminProviderFormValues {
  const [first, ...rest] = [primaryRoute(row), ...row.routes.slice(1)];
  return {
    id: row.id,
    label: row.label,
    auth: row.auth,
    baseUrl: row.baseUrl ?? "",
    catalog: row.catalog,
    metered: row.metered,
    docsUrl: row.docsUrl ?? "",
    featureDrafts: featureDraftsOf(row.features),
    routes: [routeFormValuesOf(first), ...rest.map(routeFormValuesOf)],
  };
}

/** Does any route's wire carry a fixed base URL under this sign-in? An endpoint row takes its URL from each connection,
 *  an in-process row has none, and a subprocess wire has none. */
export function providerTakesBaseUrl(wires: readonly Wire[], auth: ProviderAuth): boolean {
  return auth !== "endpoint" && auth !== "none" && wires.some((wire) => WIRE_DEFS[wire].runtime === "http");
}

/** The quirks of one level, parsed: the server's block or one route's. A refusal names the form field it came from. */
function levelFeatures<L extends "server" | "api">(
  drafts: FeatureDrafts,
  level: L,
  field: string,
):
  | { readonly ok: true; readonly features: ReturnType<typeof splitEndpointFeatures>[L] }
  | { readonly ok: false; readonly problems: readonly AdminProviderProblem[] } {
  const parsed = adminProviderFeatures(drafts);
  if (!parsed.ok) {
    return {
      ok: false,
      problems: parsed.problems.map((problem) => ({
        field: null,
        text: problem.text,
        ...(problem.leafId === null ? {} : { leafId: `${field}.${problem.leafId}` }),
      })),
    };
  }
  return { ok: true, features: splitEndpointFeatures(parsed.features)[level] };
}

function routeDraftOf(route: AdminRouteFormValues, features: ApiFeatures | undefined): ProviderRouteInput {
  const def = WIRE_DEFS[route.wire];
  // A task picked under another wire stays in the form but is no longer shown, so it never reaches the row.
  const serves = route.serves.filter((task) => def.serves.includes(task));
  return {
    wire: route.wire,
    ...(def.takesDialect && route.dialect !== "" ? { dialect: route.dialect } : {}),
    apis: route.apis.filter((api) => def.apis.includes(api)),
    ...(serves.length === 0 ? {} : { serves }),
    ...(route.path === "" ? {} : { path: route.path }),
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

/** The form parsed by the provider schema: the routed document the create door takes and the canonical row it becomes,
 *  or what the schema refused, said once per field. */
export function adminProviderDraft(
  values: AdminProviderFormValues,
):
  | { readonly ok: true; readonly draft: ProviderDefRoutedInput; readonly row: ProviderDef }
  | { readonly ok: false; readonly problems: readonly AdminProviderProblem[] } {
  const server = levelFeatures(values.featureDrafts, "server", "featureDrafts");
  const routes = values.routes.map((route, at) => levelFeatures(route.featureDrafts, "api", `routes[${String(at)}].featureDrafts`));
  const docsUrl = values.docsUrl.trim();
  const baseUrl = values.baseUrl.trim();
  const [first, ...rest] = values.routes;
  const routeDraft = (route: AdminRouteFormValues, at: number): ProviderRouteInput => {
    const quirks = routes[at];
    return routeDraftOf(route, quirks?.ok === true ? quirks.features : undefined);
  };
  const draft: ProviderDefRoutedInput = {
    id: values.id.trim(),
    label: values.label.trim(),
    auth: values.auth,
    ...(providerTakesBaseUrl(
      values.routes.map((route) => route.wire),
      values.auth,
    ) && baseUrl !== ""
      ? { baseUrl }
      : {}),
    catalog: values.catalog,
    metered: values.metered,
    ...(docsUrl === "" ? {} : { docsUrl }),
    ...(server.ok && server.features !== undefined ? { features: server.features } : {}),
    routes: [routeDraft(first, 0), ...rest.map((route, at) => routeDraft(route, at + 1))],
  };
  const parsed = providerDefSchema.safeParse(draft);
  const quirkProblems = [server, ...routes].flatMap((level) => (level.ok ? [] : level.problems));
  if (parsed.success && quirkProblems.length === 0) {
    return { ok: true, draft, row: parsed.data };
  }
  const problems = [...quirkProblems, ...(parsed.success ? [] : parsed.error.issues.map((issue) => problemOfIssue(issue.path, values)))];
  return { ok: false, problems: problems.filter((problem, at) => problems.findIndex((other) => other.text === problem.text) === at) };
}

const same = (a: readonly string[] | undefined, b: readonly string[] | undefined): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

// Quirk blocks compared as drafts: both sides are written in the leaf table's order, so key order cannot make an
// unchanged block read as an edit.
const sameFeatures = (a: EndpointFeatures | undefined, b: EndpointFeatures | undefined): boolean =>
  JSON.stringify(featureDraftsOf(a)) === JSON.stringify(featureDraftsOf(b));

// One stored route's edit against the form's route, matched by the identity the editor read it under, or nothing when
// the route is unchanged.
function routePatchOf(stored: ProviderRoute, next: ProviderRoute | undefined): NonNullable<AdminProviderPatchInput["routes"]>[number][] {
  if (next === undefined) {
    return [];
  }
  const edit = {
    ...(same(next.apis, stored.apis) ? {} : { apis: next.apis }),
    ...(same(next.serves, stored.serves) ? {} : { serves: next.serves ?? null }),
    ...(sameFeatures(next.features, stored.features) ? {} : { features: next.features ?? null }),
  };
  return Object.keys(edit).length === 0 ? [] : [{ match: adminRouteMatchOf(stored), ...edit }];
}

/** The edit's patch: each field the form changes against the stored row, with `null` clearing an optional one, and one
 *  entry per changed route keyed by that route's stored identity. The form holds the stored routes in their order and
 *  cannot add, drop or move one, so route `n` of the parsed form is stored route `n`. */
export function adminProviderPatch(row: ProviderDef, parsed: { readonly draft: ProviderDefRoutedInput; readonly row: ProviderDef }): AdminProviderPatchInput {
  const next = parsed.row;
  const routes = row.routes.flatMap((stored, at) => routePatchOf(stored, next.routes[at]));
  return {
    ...(next.label === row.label ? {} : { label: next.label }),
    ...(next.catalog === row.catalog ? {} : { catalog: next.catalog }),
    ...(next.metered === row.metered ? {} : { metered: next.metered }),
    ...(next.docsUrl === row.docsUrl ? {} : { docsUrl: next.docsUrl ?? null }),
    ...(sameFeatures(next.features, row.features) ? {} : { features: next.features ?? null }),
    ...(routes.length === 0 ? {} : { routes }),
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
  [CONNECTION_OP_CODES.providerRouteMissing]: { field: null, text: ADMIN_PROVIDER_REFUSAL_TEXT.routeMissing },
  [CONNECTION_OP_CODES.providerLabelSeparator]: { field: "label", text: ADMIN_PROVIDER_REFUSAL_TEXT.labelSeparator },
  [CONNECTION_OP_CODES.baseUrlInvalid]: { field: "baseUrl", text: ADMIN_PROVIDER_REFUSAL_TEXT.baseUrlInvalid },
  [CONNECTION_OP_CODES.baseUrlRefused]: { field: "baseUrl", text: ADMIN_PROVIDER_REFUSAL_TEXT.baseUrlRefused },
};

/** What a refused provider write says, and on which field. */
export function adminProviderRefusal(error: unknown): AdminProviderProblem {
  const reason = trpcErrorReason(error);
  return (reason === null ? undefined : REFUSAL_PROBLEMS[reason]) ?? { field: null, text: ADMIN_PROVIDER_REFUSAL_TEXT.other };
}
