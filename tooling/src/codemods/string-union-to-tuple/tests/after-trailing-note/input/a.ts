export const LIMIT = 2; // the note trails LIMIT
export type SliceDelivery = "system-half" | "in-chat";

export function deliver(where: SliceDelivery): string {
  return where;
}
