import type { SchemaTableName } from "@orb/db/wiring";
import type { Hono } from "hono";

export const NON_PORTABLE_CLASSES = ["RULED-OUT", "DERIVED", "RUNTIME", "DEFERRED"] as const;
export type NonPortableClass = (typeof NON_PORTABLE_CLASSES)[number];

export interface NonPortableCanon {
  readonly classification: NonPortableClass;
  /** The governing reason and the condition that ends this classification. */
  readonly why: string;
}

/** One table the portable kinds leave out, with its classification. */
export interface NonPortableCanonRow extends NonPortableCanon {
  readonly table: SchemaTableName;
}

export type LifecycleDoor =
  | { readonly transport: "trpc"; readonly cite: string }
  | { readonly transport: "http"; readonly method: Hono["routes"][number]["method"]; readonly cite: string }
  | { readonly ruled: string };

export const LIFECYCLE_CHROME_HOMES = ["band+kebab", "backup-pane"] as const;
export type LifecycleChromeHome = (typeof LIFECYCLE_CHROME_HOMES)[number];

export interface LifecycleDoors {
  readonly singleExport: LifecycleDoor;
  readonly singleImport: LifecycleDoor;
  readonly chrome: LifecycleChromeHome;
}
