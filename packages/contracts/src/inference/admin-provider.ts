// The admin provider-row wire shapes: what the Admin pane reads and the fields an edit may change.
// An admin row is a deployment-wide definition with no secret; each user pairs it with their own credential.
// Its endpoint (id, wire, dialect, auth, base URL) is fixed once created: users' sealed credentials ride the id
// to that base URL, so a delegated admin's edit must never move them (D17). A new endpoint is a new row.

import { brandedId } from "@orb/kit/ids";
import { z } from "zod";
import type { ProviderDef, ProviderDefInput } from "./provider-schema.ts";
import { providerDefFlatInputSchema, providerDefSchema } from "./provider-schema.ts";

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

/** The fields an edit may change. `null` clears an optional field: `serves` back to the whole wire set, `docsUrl` and
 *  `features` away. A `features` value replaces the whole block, so an edit that drops one quirk sends the rest. The
 *  quirks name no host and move no key: every declared path is a plain path on the row's own base URL (`features.ts`). */
export const adminProviderPatchSchema = z.strictObject({
  label: adminLabelSchema.optional(),
  features: def.features.unwrap().nullable().optional(),
  apis: def.apis.optional(),
  serves: def.serves.unwrap().nullable().optional(),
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
