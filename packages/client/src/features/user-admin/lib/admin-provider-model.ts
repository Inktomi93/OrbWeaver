// admin-provider-model — the provider dialog's pure vocabulary: the form shape, its seed from a stored row, the
// draft it sends, the field-wise patch an edit sends, and the select items. The provider schema in
// `@orb/contracts/inference` is the one validation authority; the form parses with it before sending, and the
// server parses again. An edit sends only `AdminProviderPatch` fields, because the endpoint is fixed once created.

import type {
  AdminProviderPatch,
  CatalogStrategy,
  ChatApi,
  Dialect,
  ProviderAuth,
  ProviderDef,
  ProviderDefInput,
  ProviderId,
  Task,
  Wire,
} from "@orb/contracts/inference";
import { CATALOG_STRATEGIES, CONNECTION_OP_CODES, DIALECTS, PROVIDER_AUTHS, providerDefSchema, WIRE_DEFS, WIRES } from "@orb/contracts/inference";
import type { RefusalReason } from "@orb/contracts/refusal";
import type { SelectOption } from "@orb/ui/select";
import type { SelectItems } from "@orb/ui/select/items";
import { trpcErrorReason } from "#lib";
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
};

/** The form seeded from a stored row, for an edit. */
export function adminProviderFormValuesOf(row: ProviderDef): AdminProviderFormValues {
  return {
    id: row.id,
    label: row.label,
    wire: row.wire,
    dialect: row.dialect ?? "",
    auth: row.auth,
    baseUrl: row.baseUrl ?? "",
    apis: row.apis,
    serves: row.serves ?? [],
    catalog: row.catalog,
    metered: row.metered,
    docsUrl: row.docsUrl ?? "",
  };
}

/** Does this wire and sign-in carry a fixed base URL? An endpoint row takes its URL from each connection, an in-process
 *  row has none, and the agent-sdk wire is a subprocess. */
export function providerTakesBaseUrl(wire: Wire, auth: ProviderAuth): boolean {
  return wire !== "agent-sdk" && auth !== "endpoint" && auth !== "none";
}

function draftOf(values: AdminProviderFormValues): ProviderDefInput {
  const docsUrl = values.docsUrl.trim();
  const baseUrl = values.baseUrl.trim();
  return {
    id: values.id.trim(),
    label: values.label.trim(),
    wire: values.wire,
    ...(values.wire === "openai-compat" && values.dialect !== "" ? { dialect: values.dialect } : {}),
    auth: values.auth,
    ...(providerTakesBaseUrl(values.wire, values.auth) && baseUrl !== "" ? { baseUrl } : {}),
    apis: values.apis.filter((api) => WIRE_DEFS[values.wire].apis.includes(api)),
    ...(values.serves.length === 0 ? {} : { serves: [...values.serves] }),
    catalog: values.catalog,
    metered: values.metered,
    ...(docsUrl === "" ? {} : { docsUrl }),
  };
}

/** The form parsed by the provider schema: the row to create, or one line per field the schema refuses. */
export function adminProviderDraft(
  values: AdminProviderFormValues,
): { readonly ok: true; readonly row: ProviderDef } | { readonly ok: false; readonly problems: readonly string[] } {
  const parsed = providerDefSchema.safeParse(draftOf(values));
  if (parsed.success) {
    return { ok: true, row: parsed.data };
  }
  return { ok: false, problems: parsed.error.issues.map((issue) => (issue.path.length === 0 ? issue.message : `${issue.path.join(".")}: ${issue.message}`)) };
}

/** The edit's patch: each changed field, with `null` clearing an optional one. */
export function adminProviderPatch(row: ProviderDef, next: ProviderDef): AdminProviderPatch {
  const same = (a: readonly string[] | undefined, b: readonly string[] | undefined): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  return {
    ...(next.label === row.label ? {} : { label: next.label }),
    ...(same(next.apis, row.apis) ? {} : { apis: next.apis }),
    ...(same(next.serves, row.serves) ? {} : { serves: next.serves ?? null }),
    ...(next.catalog === row.catalog ? {} : { catalog: next.catalog }),
    ...(next.metered === row.metered ? {} : { metered: next.metered }),
    ...(next.docsUrl === row.docsUrl ? {} : { docsUrl: next.docsUrl ?? null }),
  };
}

// The schema vocabulary is the label: the admin is configuring wire-level facts, and the row stores these words.
const plain = (values: readonly string[]): SelectOption[] => values.map((value) => ({ value, label: value }));

export const WIRE_ITEMS: SelectItems = plain(WIRES);
export const DIALECT_ITEMS: SelectItems = plain(DIALECTS);
export const AUTH_ITEMS: SelectItems = plain(PROVIDER_AUTHS);
export const CATALOG_ITEMS: SelectItems = plain(CATALOG_STRATEGIES);

/** The chat APIs and tasks a wire can carry: a row narrows its wire and never widens it. */
export function wireApiItems(wire: Wire): readonly SelectOption[] {
  return plain(WIRE_DEFS[wire].apis);
}
export function wireTaskItems(wire: Wire): readonly SelectOption[] {
  return plain(WIRE_DEFS[wire].serves);
}

const REFUSAL_COPY: Readonly<Partial<Record<RefusalReason, string>>> = {
  [CONNECTION_OP_CODES.providerIdTaken]: ADMIN_PROVIDER_REFUSAL_TEXT.idTaken,
  [CONNECTION_OP_CODES.providerIdInUse]: ADMIN_PROVIDER_REFUSAL_TEXT.idInUse,
  [CONNECTION_OP_CODES.providerIdReserved]: ADMIN_PROVIDER_REFUSAL_TEXT.idReserved,
  [CONNECTION_OP_CODES.providerNotAdminRow]: ADMIN_PROVIDER_REFUSAL_TEXT.gone,
  [CONNECTION_OP_CODES.providerRowInvalid]: ADMIN_PROVIDER_REFUSAL_TEXT.invalid,
  [CONNECTION_OP_CODES.baseUrlInvalid]: ADMIN_PROVIDER_REFUSAL_TEXT.baseUrlInvalid,
  [CONNECTION_OP_CODES.baseUrlRefused]: ADMIN_PROVIDER_REFUSAL_TEXT.baseUrlRefused,
};

/** What a refused provider write says in its dialog. */
export function adminProviderRefusalText(error: unknown): string {
  const reason = trpcErrorReason(error);
  return (reason === null ? undefined : REFUSAL_COPY[reason]) ?? ADMIN_PROVIDER_REFUSAL_TEXT.other;
}
