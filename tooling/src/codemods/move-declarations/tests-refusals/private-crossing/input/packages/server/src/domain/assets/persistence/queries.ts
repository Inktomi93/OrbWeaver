const LIMIT_ONE = 1;

type OwnedAssetRow = { readonly id: string };

export const ownedAssetForGallery = (rows: readonly OwnedAssetRow[]): OwnedAssetRow[] => rows.slice(0, LIMIT_ONE);

export const ownedAssetCasRef = (rows: readonly OwnedAssetRow[]): OwnedAssetRow[] => rows.slice(LIMIT_ONE);
