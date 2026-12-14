const storageKey = "jd-shopping-bag-v1";
const changeEvent = "jd-shopping-bag-change";
export const emptyBagSnapshot = "[]";
export const maxBagProducts = 20;
export const maxBagQuantity = 10;
let temporaryBag: string | undefined;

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
    window.localStorage.setItem(storageKey, value);
    temporaryBag = undefined;
  } catch {
    // A privacy or quota restriction should not break shopping in this tab.
    temporaryBag = value;
  }
  window.dispatchEvent(new Event(changeEvent));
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
