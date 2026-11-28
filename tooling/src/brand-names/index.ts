// The brand vocabulary and library-source facts the lint rules and the TypeScript 7.1 tools share. Neither module loads
// a compiler, so a tool reads them without the TypeScript 6 compiler the lint rules run on (D357).
export {
  BRAND_MAKERS,
  type BrandMatch,
  BrandTable,
  type BrandVerdict,
  brandOfLabel,
  brandOfPhantomKeys,
  type Inflow,
  isLibrarySource,
  isPhantomKey,
  type NameMatch,
  type PhantomKey,
  type SourceOrigin,
  sharesBrand,
  siteBrand,
  TYPE_ID_BRANDS,
} from "../floor/shared-facts/id-brands.ts";
export { packageNameOf } from "../floor/shared-facts/package-names.ts";
