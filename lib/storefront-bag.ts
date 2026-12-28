const storageKey = "jd-shopping-bag-v1";
const revisionKey = "jd-shopping-bag-revision-v1";
const pendingCheckoutKey = "jd-pending-bag-checkout-v1";
const changeEvent = "jd-shopping-bag-change";
const liveCheckoutSessionId = /^cs_live_[A-Za-z0-9_]+$/;
export const emptyBagSnapshot = "[]";
export const maxBagProducts = 20;
export const maxBagQuantity = 10;
let temporaryBag: string | undefined;

type CheckoutBagSnapshot = { snapshot: string; revision: string | null };
export type BagPurchaseItem = { id: number; quantity: number };

export function getBagSnapshot() {
  if (temporaryBag !== undefined) return temporaryBag;
  try { return window.localStorage.getItem(storageKey) ?? emptyBagSnapshot; }
  catch { return emptyBagSnapshot; }
}

export function subscribeToBag(onChange: () => void) {
  function onStorage(event: StorageEvent) {
    if (event.key === storageKey || event.key === null) onChange();
  }
  window.addEventListener("storage", onStorage);
  window.addEventListener(changeEvent, onChange);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(changeEvent, onChange);
  };
}

export function saveBag(items: number[]) {
  const value = JSON.stringify(items);
  try {
    // Keep the existing array format so tabs running an older build can still read it.
    const revision = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
    window.localStorage.setItem(revisionKey, revision);
    window.localStorage.setItem(storageKey, value);
    temporaryBag = undefined;
  } catch {
    // A privacy or quota restriction should not break shopping in this tab.
    temporaryBag = value;
  }
  window.dispatchEvent(new Event(changeEvent));
}

function persistedBagState(): CheckoutBagSnapshot | null {
  if (temporaryBag !== undefined) return null;
  try {
    const revision = window.localStorage.getItem(revisionKey);
    const snapshot = window.localStorage.getItem(storageKey) ?? emptyBagSnapshot;
    if (revision !== window.localStorage.getItem(revisionKey)) return null;
    return { snapshot, revision };
  } catch {
    return null;
  }
}

function sameBag(current: CheckoutBagSnapshot | null, expected: CheckoutBagSnapshot) {
  return current !== null && current.snapshot === expected.snapshot && current.revision === expected.revision;
}

export function captureBagForCheckout(): CheckoutBagSnapshot {
  return persistedBagState() ?? { snapshot: getBagSnapshot(), revision: null };
}

export function rememberBagCheckout(sessionId: unknown, captured: CheckoutBagSnapshot): void {
  try {
    // A newer redirect supersedes any older, canceled checkout in this tab.
    window.sessionStorage.removeItem(pendingCheckoutKey);
    if (typeof sessionId !== "string" || !liveCheckoutSessionId.test(sessionId)) return;
    if (!sameBag(persistedBagState(), captured) || !readBag(captured.snapshot).length) return;
    window.sessionStorage.setItem(pendingCheckoutKey, JSON.stringify({ sessionId, ...captured }));
  } catch {
    // Shopping still works when storage is blocked; only automatic cleanup is skipped.
  }
}

export function parseBagPurchase(rawCart: unknown): BagPurchaseItem[] | null {
  if (typeof rawCart !== "string") return null;
  try {
    const cart: unknown = JSON.parse(rawCart);
    if (!Array.isArray(cart) || !cart.length || cart.length > maxBagProducts) return null;
    const seen = new Set<number>();
    const items: BagPurchaseItem[] = [];
    for (const item of cart) {
      if (typeof item !== "object" || item === null) return null;
      const { id, quantity } = item;
      if (typeof id !== "number" || !Number.isInteger(id) || id < 1 || id > 2_147_483_647 || seen.has(id)
        || typeof quantity !== "number" || !Number.isInteger(quantity) || quantity < 1 || quantity > maxBagQuantity) return null;
      seen.add(id);
      items.push({ id, quantity });
    }
    return items;
  } catch {
    return null;
  }
}

export function reconcilePaidBag(sessionId: string, purchased: BagPurchaseItem[]): boolean {
  if (!liveCheckoutSessionId.test(sessionId)) return false;
  let pending: unknown;
  try {
    const raw = window.sessionStorage.getItem(pendingCheckoutKey);
    if (!raw) return false;
    pending = JSON.parse(raw);
    if (typeof pending !== "object" || pending === null || !("sessionId" in pending) || pending.sessionId !== sessionId) return false;
    // Consume this tab's marker even if the bag has changed. Refreshes cannot undo a new bag.
    window.sessionStorage.removeItem(pendingCheckoutKey);
  } catch {
    return false;
  }
  if (!("snapshot" in pending) || typeof pending.snapshot !== "string"
    || !("revision" in pending) || (pending.revision !== null && typeof pending.revision !== "string")
    || !sameBag(persistedBagState(), { snapshot: pending.snapshot, revision: pending.revision })) return false;

  const before = readBag(pending.snapshot);
  const counts = new Map(purchased.map(({ id, quantity }) => [id, quantity]));
  const remaining = before.filter(id => {
    const quantity = counts.get(id) ?? 0;
    if (quantity < 1) return true;
    counts.set(id, quantity - 1);
    return false;
  });
  if (remaining.length === before.length) return false;
  saveBag(remaining);
  return true;
}

export function readBag(snapshot: string): number[] {
  try {
    const value: unknown = JSON.parse(snapshot);
    if (!Array.isArray(value)) return [];
    return value.filter((id): id is number => Number.isSafeInteger(id) && id > 0).slice(0, maxBagProducts * maxBagQuantity);
  } catch {
    return [];
  }
}

export function fitBagToStock(items: number[], products: { id: number; inventory: number }[]) {
  const availability = new Map(products.map(product => [product.id, Math.min(maxBagQuantity, Math.floor(product.inventory))]));
  const counts = new Map<number, number>();
  return items.filter(id => {
    const quantity = counts.get(id) ?? 0;
    const inStock = availability.get(id) ?? 0;
    if (!(quantity < inStock) || (!quantity && counts.size >= maxBagProducts)) return false;
    counts.set(id, quantity + 1);
    return true;
  });
}
