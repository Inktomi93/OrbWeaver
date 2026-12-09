export interface Request {
  readonly speakerNames?: readonly string[] | undefined;
}

export const witness = { speakerNames: "carried", other: 1 };

export function read(req: Request, speakerNames: readonly string[]): readonly string[] {
  const { speakerNames: aliased } = req;
  const copy = { speakerNames };
  return [...(req.speakerNames ?? []), ...(req?.speakerNames ?? []), ...aliased, ...copy.speakerNames];
}

export function drop({ speakerNames }: Request): boolean {
  return "speakerNames" in witness && witness["speakerNames"] === undefined && speakerNames === undefined;
}

export const FIELD = 'speakerNames';
export const TEMPLATE = `speakerNames`;
