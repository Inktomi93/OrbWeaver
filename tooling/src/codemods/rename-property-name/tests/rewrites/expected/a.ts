export interface Request {
  readonly slopAllowNames?: readonly string[] | undefined;
}

export const witness = { slopAllowNames: "carried", other: 1 };

export function read(req: Request, slopAllowNames: readonly string[]): readonly string[] {
  const { slopAllowNames: aliased } = req;
  const copy = { slopAllowNames };
  return [...(req.slopAllowNames ?? []), ...(req?.slopAllowNames ?? []), ...aliased, ...copy.slopAllowNames];
}

export function drop({ slopAllowNames }: Request): boolean {
  return "slopAllowNames" in witness && witness["slopAllowNames"] === undefined && slopAllowNames === undefined;
}

export const FIELD = 'slopAllowNames';
export const TEMPLATE = `slopAllowNames`;
