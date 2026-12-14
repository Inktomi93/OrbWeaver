import type { ControlCarriage, ControlOffer, ControlOfferKind } from "@orb/contracts/preset";

/** The offer of a carried control when it is of `kind`; `undefined` for a refused control. The wire states one kind per
 *  control, so a control read for another kind than its own is refused too. */
export function carriedOffer<K extends ControlOfferKind>(carriage: ControlCarriage, kind: K): Extract<ControlOffer, { readonly kind: K }> | undefined {
  if (carriage.status !== "carried") {
    return;
  }
  const { offer } = carriage;
  return isOfKind(offer, kind) ? offer : undefined;
}

function isOfKind<K extends ControlOfferKind>(offer: ControlOffer, kind: K): offer is Extract<ControlOffer, { readonly kind: K }> {
  return offer.kind === kind;
}
