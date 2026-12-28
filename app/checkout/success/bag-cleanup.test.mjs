import assert from "node:assert/strict";
import test from "node:test";
import {
  captureBagForCheckout,
  getBagSnapshot,
  parseBagPurchase,
  readBag,
  reconcilePaidBag,
  rememberBagCheckout,
  saveBag,
} from "../../../lib/storefront-bag.ts";
import { hasVerifiedPayment, readPaidBagCart } from "./verified-payment.ts";

const sessionId = "cs_live_example123";
const cart = [{ id: 5, quantity: 1 }, { id: 9, quantity: 1 }];
const receipt = {
  id: sessionId,
  livemode: true,
  mode: "payment",
  status: "complete",
  payment_status: "paid",
  metadata: { cart: JSON.stringify(cart), reservation_key: "a1b2c3d4-0123-4123-8123-0123456789ab" },
};

class FakeStorage {
  items = new Map();
  getItem(key) { return this.items.get(key) ?? null; }
  setItem(key, value) { this.items.set(key, value); }
  removeItem(key) { this.items.delete(key); }
}

function mockBrowser(context, bag) {
  const priorWindow = globalThis.window;
  const localStorage = new FakeStorage();
  const sessionStorage = new FakeStorage();
  globalThis.window = { localStorage, sessionStorage, dispatchEvent() {} };
  context.after(() => { globalThis.window = priorWindow; });
  // Simulate pre-deployment bags without a revision key.
  localStorage.setItem("jd-shopping-bag-v1", JSON.stringify(bag));
}

test("cleanup only removes purchased quantities and cannot repeat on refresh", t => {
  mockBrowser(t, [5, 5, 9, 20]);
  rememberBagCheckout(sessionId, captureBagForCheckout());
  const purchased = parseBagPurchase(readPaidBagCart(receipt, sessionId));
  assert.deepEqual(purchased, cart);
  assert.equal(reconcilePaidBag(sessionId, purchased), true);
  assert.deepEqual(readBag(getBagSnapshot()), [5, 20]);
  assert.equal(reconcilePaidBag(sessionId, purchased), false);
  assert.deepEqual(readBag(getBagSnapshot()), [5, 20]);
});

test("a direct purchase, another tab, or an unrelated receipt leaves the bag alone", t => {
  mockBrowser(t, [5, 9, 20]);
  assert.equal(reconcilePaidBag(sessionId, cart), false);
  rememberBagCheckout("cs_live_different", captureBagForCheckout());
  assert.equal(reconcilePaidBag(sessionId, cart), false);
  rememberBagCheckout(sessionId, captureBagForCheckout());
  globalThis.window.sessionStorage = new FakeStorage();
  assert.equal(reconcilePaidBag(sessionId, cart), false);
  assert.deepEqual(readBag(getBagSnapshot()), [5, 9, 20]);
});

test("edits during or after checkout invalidate cleanup even if contents are restored", t => {
  mockBrowser(t, [5, 9]);
  const originalSnapshot = captureBagForCheckout();
  saveBag([5, 9, 20]);
  rememberBagCheckout(sessionId, originalSnapshot);
  assert.equal(reconcilePaidBag(sessionId, cart), false);
  rememberBagCheckout(sessionId, captureBagForCheckout());
  saveBag([5]);
  saveBag([5, 9, 20]);
  assert.equal(reconcilePaidBag(sessionId, cart), false);
  assert.deepEqual(readBag(getBagSnapshot()), [5, 9, 20]);
});

test("blocked tab storage leaves checkout and the saved bag untouched", t => {
  mockBrowser(t, [5, 9]);
  globalThis.window.sessionStorage = {
    getItem() { throw new Error("storage denied"); },
    removeItem() { throw new Error("storage denied"); },
  };
  const captured = captureBagForCheckout();
  assert.doesNotThrow(() => rememberBagCheckout(sessionId, captured));
  assert.equal(reconcilePaidBag(sessionId, cart), false);
  assert.deepEqual(readBag(getBagSnapshot()), [5, 9]);
});

test("confirmation is preserved but cleanup requires a paid live session and valid reservation data", () => {
  assert.ok(hasVerifiedPayment(receipt));
  assert.ok(hasVerifiedPayment({ ...receipt, payment_status: "no_payment_required" }));
  assert.equal(readPaidBagCart({ ...receipt, payment_status: "no_payment_required" }, sessionId), null);
  assert.equal(hasVerifiedPayment({ ...receipt, payment_status: "unpaid" }), false);
  assert.equal(readPaidBagCart({ ...receipt, payment_status: "unpaid" }, sessionId), null);
  assert.equal(readPaidBagCart({ ...receipt, livemode: false }, sessionId), null);
  assert.equal(readPaidBagCart({ ...receipt, mode: "setup" }, sessionId), null);
  assert.equal(readPaidBagCart({ ...receipt, id: "cs_live_unrelated" }, sessionId), null);
  assert.equal(readPaidBagCart({ ...receipt, metadata: { cart: JSON.stringify(cart) } }, sessionId), null);
  assert.deepEqual(parseBagPurchase(readPaidBagCart(receipt, sessionId)), cart);
});

test("malformed, duplicate, or out of range receipt quantities are rejected", () => {
  assert.equal(parseBagPurchase("["), null);
  assert.equal(parseBagPurchase(JSON.stringify([{ id: 5, quantity: 11 }])), null);
  assert.equal(parseBagPurchase(JSON.stringify([{ id: 5, quantity: 1 }, { id: 5, quantity: 1 }])), null);
  assert.equal(parseBagPurchase(JSON.stringify([{ id: 0, quantity: 1 }])), null);
  assert.equal(parseBagPurchase(JSON.stringify([{ id: 5, quantity: "1" }])), null);
});
