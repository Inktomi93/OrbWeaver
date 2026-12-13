import type { PortableImportOutcome } from "@orb/contracts/portability";

/** ok:false + error for an unparseable file (never thrown); created reflects whether any row was newly written. */
export type GalleryImportOutcome =
  | (Extract<PortableImportOutcome, { readonly ok: true }> & { readonly created: boolean })
  | Extract<PortableImportOutcome, { readonly ok: false }>;
