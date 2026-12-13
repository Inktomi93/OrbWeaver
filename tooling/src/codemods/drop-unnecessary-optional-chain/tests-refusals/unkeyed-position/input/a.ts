declare const r: { readonly n: Readonly<Record<string, number>> };
export const a = r.n?.["x"];
