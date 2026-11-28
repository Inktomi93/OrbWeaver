// The admin provider-row wire shapes: what the Admin pane reads and the fields an edit may change.
// An admin row is a deployment-wide definition with no secret; each user pairs it with their own credential.
// Its endpoint (id, wire, dialect, auth, base URL) is fixed once created: users' sealed credentials ride the id
// to that base URL, so a delegated admin's edit must never move them (D17). A new endpoint is a new row.

import { brandedId } from "@orb/kit/ids";
import { z } from "zod";
import { providerDefSchema } from "./provider-schema.ts";

const def = providerDefSchema.shape;

/** The fields an edit may change. `null` clears an optional field: `serves` back to the whole wire set, `docsUrl` and
 *  `features` away. A `features` value replaces the whole block, so an edit that drops one quirk sends the rest. The
 *  quirks name no host and move no key: every declared path is a plain path on the row's own base URL (`features.ts`). */
export const adminProviderPatchSchema = z.strictObject({
  label: def.label.optional(),
  features: def.features.unwrap().nullable().optional(),
  apis: def.apis.optional(),
  serves: def.serves.unwrap().nullable().optional(),
  catalog: def.catalog.optional(),
  metered: def.metered.optional(),
  docsUrl: def.docsUrl.unwrap().nullable().optional(),
});
export type AdminProviderPatch = z.infer<typeof adminProviderPatchSchema>;

/** One admin row as the Admin pane lists it. `originUserId` is the admin who added it, `null` once that account is
 *  gone; `connectionCount` is how many connections, across every user, name the row. */
export const adminProviderViewSchema = z.strictObject({
  provider: providerDefSchema,
  originUserId: brandedId("UserId").nullable(),
  createdAt: z.int().nonnegative(),
  connectionCount: z.int().nonnegative(),
});
export type AdminProviderView = z.infer<typeof adminProviderViewSchema>;
