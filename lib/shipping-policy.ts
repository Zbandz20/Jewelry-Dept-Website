const freeShippingCutoffCents = 10_000;

export function qualifiesForFreeStandardShipping(merchandiseSubtotalCents: number) {
  return merchandiseSubtotalCents > freeShippingCutoffCents;
}
