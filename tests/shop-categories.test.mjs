import assert from "node:assert/strict";
import test from "node:test";
import { getProductCategory, getShopCategory, shopCategories, shopCategoryPath } from "../lib/shop-categories.ts";

test("all six categories have unique, valid path slugs", () => {
  assert.deepEqual(shopCategories.map(({ slug }) => slug), [
    "chains", "bracelets", "earrings", "rings", "pendants", "sets-and-watches",
  ]);
  for (const category of shopCategories) {
    assert.equal(getShopCategory(category.slug), category);
    assert.equal(shopCategoryPath(category.slug), `/shop/${category.slug}`);
    assert.ok(category.label && category.description);
  }
  assert.equal(getShopCategory("unknown"), undefined);
  assert.equal(getShopCategory("__proto__"), undefined);
});

test("classifies the clearly named piece in catalog-style titles", () => {
  for (const [title, slug] of [
    ["8mm 22-inch Cuban Chain", "chains"],
    ["4mm Tennis Bracelet", "bracelets"],
    ["9.2mm Cluster Earrings", "earrings"],
    ["2ct Solitaire Ring", "rings"],
    ["Pavé Cross Pendant", "pendants"],
    ["Santos Style Watch", "sets-and-watches"],
    ["22-inch Cuban Chain & Bracelet Set", "sets-and-watches"],
    ["Set of 2 Bracelets", "sets-and-watches"],
    ["10.5mm Studs", "earrings"],
  ]) {
    assert.equal(getProductCategory(title), slug, title);
  }
});

test("does not mistake appearance or setting words for a product type", () => {
  assert.equal(getProductCategory("Sterling Earring"), "earrings");
  assert.equal(getProductCategory("Cuban Chain Link Ring"), "rings");
  assert.equal(getProductCategory("Prong-Set Moissanite Ring"), "rings");
  assert.equal(getProductCategory("Moissanite Tennis Bracelet, Hand Set"), "bracelets");
  assert.equal(getProductCategory("Moissanite Ring Set in Sterling Silver"), "rings");
  for (const name of ["Spring Collection", "Sunset Collection", "Bezel Setting", "Watch Strap", "Piece 43"]) {
    assert.equal(getProductCategory(name), undefined, name);
  }
});

test("keeps an attached pendant or chain with the product named first", () => {
  assert.equal(getProductCategory("13mm Cuban Chain with KC Royals Pendant"), "chains");
  assert.equal(getProductCategory("Moissanite Cross Pendant on a Tennis Chain"), "pendants");
});
