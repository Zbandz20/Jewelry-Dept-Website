import { strict as assert } from "node:assert";
import { test } from "node:test";
import { marketQuoteDisplay, marketQuoteTimestamp } from "../lib/metal-quotes.ts";

const now = Date.parse("2026-12-28T19:00:00Z");

test("uses the provider's timestamp for a current quote", () => {
  const providerTime = "2026-12-28T18:57:00.000Z";
  const quote = marketQuoteTimestamp(providerTime, now);
  assert.deepEqual(quote, { updatedAt: providerTime, live: true });
  assert.equal(marketQuoteDisplay({ price: 3500, ...quote }, false).label, "LIVE");
});

test("does not label a stale provider quote or a failed refresh as live", () => {
  const providerTime = "2026-12-28T17:00:00.000Z";
  const stale = marketQuoteTimestamp(providerTime, now);
  assert.deepEqual(stale, { updatedAt: providerTime, live: false });
  assert.equal(marketQuoteDisplay({ price: 3500, ...stale }, false).label, "LAST QUOTE");
  assert.equal(marketQuoteDisplay({ price: 3500, live: true, updatedAt: providerTime }, true).label, "LAST QUOTE");
});

test("does not fabricate a timestamp for estimates or invalid provider times", () => {
  for (const value of [undefined, "not a date", "2026-12-29T00:00:00Z"]) {
    assert.deepEqual(marketQuoteTimestamp(value, now), { updatedAt: null, live: false });
  }
  const fallback = marketQuoteDisplay({ price: 30, updatedAt: null, live: false }, false);
  assert.equal(fallback.label, "ESTIMATE");
  assert.doesNotMatch(fallback.detail, /updated/i);
  assert.equal(marketQuoteDisplay(undefined, true).label, "UNAVAILABLE");
});
