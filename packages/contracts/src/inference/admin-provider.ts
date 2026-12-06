// The admin provider-row wire shapes: what the Admin pane reads and the fields an edit may change.
// An admin row is a deployment-wide definition with no secret; each user pairs it with their own credential.
// Its endpoint (id, wire, dialect, auth, base URL) is fixed once created: users' sealed credentials ride the id
// to that base URL, so a delegated admin's edit must never move them (D17). A new endpoint is a new row.

import { brandedId } from "@orb/kit/ids";
import { z } from "zod";
import { CHAT_APIS } from "./apis.ts";
import { apiFeaturesSchema, declaredPathSchema, serverFeaturesSchema } from "./features.ts";
import type { ProviderDef, ProviderDefInput, ProviderRoute } from "./provider-schema.ts";
import { DIALECTS, providerDefFlatInputSchema, providerDefSchema } from "./provider-schema.ts";
import { WIRES } from "./wires.ts";

// The admin create and patch speak the authored FLAT spelling (one route), which the provider schema transforms;
// their field shapes come from that one object.
const def = providerDefFlatInputSchema.shape;

/** The longest label an admin row takes. A picker label needs tens of characters, and the bound keeps the per-code-point
 *  separator check and the stored row small. Only the admin write takes it: a stored or shipped row parses through the
 *  unbounded {@link providerDefSchema}, so a row already stored still loads at boot. */
export const ADMIN_PROVIDER_LABEL_MAX_CHARS = 120;

const adminLabelSchema = def.label.max(ADMIN_PROVIDER_LABEL_MAX_CHARS);

/** A row as an admin create sends it: either authored spelling, with its label bounded. The editor writes the flat
 *  one (it edits a single route); a row that speaks more than one protocol is a routed document and the schema takes
 *  it too, so one server, one credential and several wires is reachable through the one door. The bound is a
 *  `too_big` string issue, the code the pane's refusal reads. */
export const adminProviderCreateSchema: z.ZodType<ProviderDef, ProviderDefInput> = providerDefSchema.superRefine((row, ctx) => {
  if (row.label.length > ADMIN_PROVIDER_LABEL_MAX_CHARS) {
    ctx.addIssue({
      code: "too_big",
      origin: "string",
      maximum: ADMIN_PROVIDER_LABEL_MAX_CHARS,
      inclusive: true,
      path: ["label"],
      message: `an admin provider label carries at most ${ADMIN_PROVIDER_LABEL_MAX_CHARS} characters`,
    });
  }
});

/** Which stored route a route patch edits, by the identity the row stored it under when the editor read it: its wire,
 *  dialect, path and api set. A row reordered or changed between the read and the save never has the wrong route
 *  patched, because a match the row no longer holds is refused. */
export const adminRouteMatchSchema = z.strictObject({
  wire: z.enum(WIRES),
  dialect: z.enum(DIALECTS).nullable(),
  path: declaredPathSchema.nullable(),
  apis: z.array(z.enum(CHAT_APIS)).readonly(),
});
export type AdminRouteMatch = z.infer<typeof adminRouteMatchSchema>;

/** The match for one stored route. */
export function adminRouteMatchOf(route: ProviderRoute): AdminRouteMatch {
  return { wire: route.wire, dialect: route.dialect ?? null, path: route.path ?? null, apis: route.apis };
}

/** Does this stored route answer the match? */
export function routeAnswers(route: ProviderRoute, match: AdminRouteMatch): boolean {
  const own = adminRouteMatchOf(route);
  return (
    own.wire === match.wire &&
    own.dialect === match.dialect &&
    own.path === match.path &&
    own.apis.length === match.apis.length &&
    own.apis.every((api, at) => match.apis[at] === api)
  );
}

/** One route's edit: its api set, its tasks (`null` back to the whole wire set) and its api-level quirks (`null` clears
 *  them). The route's wire, dialect and path are its endpoint, fixed once created (D17). */
const adminRoutePatchSchema = z.strictObject({
  match: adminRouteMatchSchema,
  apis: def.apis.optional(),
  serves: def.serves.unwrap().nullable().optional(),
  features: apiFeaturesSchema.strict().nullable().optional(),
});

/** The fields an edit may change. `null` clears an optional field: `docsUrl` and the server-level `features` away. A
 *  `features` value replaces the whole block, so an edit that drops one quirk sends the rest. Each route the edit
 *  changes is one entry of `routes`; a route no entry names stays as stored. The quirks name no host and move no key:
 *  every declared path is a plain path on the row's own base URL (`features.ts`). */
export const adminProviderPatchSchema = z.strictObject({
  label: adminLabelSchema.optional(),
  features: serverFeaturesSchema.strict().nullable().optional(),
  routes: z.array(adminRoutePatchSchema).readonly().optional(),
  catalog: def.catalog.optional(),
  metered: def.metered.optional(),
  docsUrl: def.docsUrl.unwrap().nullable().optional(),
});
export type AdminProviderPatch = z.infer<typeof adminProviderPatchSchema>;
/** The patch as the client sends it, before the router parse mints its declared paths. */
export type AdminProviderPatchInput = z.input<typeof adminProviderPatchSchema>;

/** One admin row as the Admin pane lists it. `originUserId` is the admin who added it, `null` once that account is
 *  gone; `connectionCount` is how many connections, across every user, name the row. */
const adminProviderViewObjectSchema = z.strictObject({
  provider: providerDefSchema,
  originUserId: brandedId("UserId").nullable(),
  createdAt: z.int().nonnegative(),
  connectionCount: z.int().nonnegative(),
});
export interface AdminProviderView extends z.output<typeof adminProviderViewObjectSchema> {}
export const adminProviderViewSchema: z.ZodType<AdminProviderView> = adminProviderViewObjectSchema;
