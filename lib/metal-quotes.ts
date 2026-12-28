const maxLiveAgeMs = 30 * 60 * 1000;

export type MetalQuote = { price?: number; pricePerGram?: number; live?: boolean; updatedAt?: string | null };

export function marketQuoteTimestamp(value: unknown, now: number) {
  const timestamp = typeof value === "string" ? Date.parse(value) : NaN;
  if (!Number.isFinite(timestamp) || timestamp > now + 60_000) return { updatedAt: null, live: false };
  return { updatedAt: new Date(timestamp).toISOString(), live: now - timestamp <= maxLiveAgeMs };
}

export function marketQuoteDisplay(quote: MetalQuote | undefined, refreshFailed: boolean) {
  if (!quote?.price || !Number.isFinite(quote.price) || quote.price <= 0) {
    return refreshFailed
      ? { label: "UNAVAILABLE", detail: "Market feed unavailable.", live: false }
      : { label: "LOADING", detail: "Checking the market feed…", live: false };
  }

  const time = quote.updatedAt ? Date.parse(quote.updatedAt) : NaN;
  const lastQuote = Number.isFinite(time)
    ? new Date(time).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
    : null;
  if (!lastQuote) return { label: "ESTIMATE", detail: "Reference estimate, not a live quote.", live: false };
  if (quote.live && !refreshFailed) return { label: "LIVE", detail: "Updated " + lastQuote, live: true };
  return { label: "LAST QUOTE", detail: "Last available quote: " + lastQuote, live: false };
}
