import type { CatalogSource, ProviderDef } from "@orb/contracts/inference";
import { CATALOG_READER_DEFS, catalogReaderOf, catalogWire } from "@orb/contracts/inference";

export function catalogSourceOf(provider: ProviderDef): CatalogSource {
  return CATALOG_READER_DEFS[catalogReaderOf(provider)].ownSource ?? catalogWire(provider);
}
