"use client";

import { useEffect } from "react";
import { reconcilePaidBag, type BagPurchaseItem } from "@/lib/storefront-bag";

export default function ReconcilePaidBag({ sessionId, purchased }: { sessionId: string; purchased: BagPurchaseItem[] }) {
  useEffect(() => {
    reconcilePaidBag(sessionId, purchased);
  }, [sessionId, purchased]);
  return null;
}
