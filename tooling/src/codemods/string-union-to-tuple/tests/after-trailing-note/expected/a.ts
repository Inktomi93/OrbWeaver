export const LIMIT = 2; // the note trails LIMIT
const SLICE_DELIVERIES = ["system-half", "in-chat"] as const;
export type SliceDelivery = (typeof SLICE_DELIVERIES)[number];

export function deliver(where: SliceDelivery): string {
  return where;
}
