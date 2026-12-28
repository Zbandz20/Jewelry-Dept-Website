export function hasVerifiedPayment(session: unknown): boolean {
  return typeof session === "object" && session !== null
    && "status" in session && session.status === "complete"
    && "payment_status" in session && (session.payment_status === "paid" || session.payment_status === "no_payment_required");
}

export function readPaidBagCart(session: unknown, requestedId: string): string | null {
  if (!/^cs_live_[A-Za-z0-9_]+$/.test(requestedId) || !hasVerifiedPayment(session)
    || typeof session !== "object" || session === null
    || !("id" in session) || session.id !== requestedId
    || !("livemode" in session) || session.livemode !== true
    || !("mode" in session) || session.mode !== "payment"
    || !("payment_status" in session) || session.payment_status !== "paid"
    || !("metadata" in session) || typeof session.metadata !== "object" || session.metadata === null) return null;

  const metadata = session.metadata;
  if (!("reservation_key" in metadata) || typeof metadata.reservation_key !== "string"
    || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(metadata.reservation_key)
    || !("cart" in metadata) || typeof metadata.cart !== "string") return null;

  return metadata.cart;
}
