// The brand vocabulary the TypeScript 7.1 tools share with the lint rules. It re-exports the two leaf modules, never
// ../eslint/index.ts, whose rules load the TypeScript 6 compiler that only the ports census may load (D357).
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
} from "../eslint/brand-names.ts";
export { packageNameOf } from "../eslint/library-source.ts";
