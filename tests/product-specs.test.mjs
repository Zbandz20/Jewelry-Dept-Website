import assert from "node:assert/strict";
import test from "node:test";
import { getProductSpecs } from "../lib/product-specs.ts";

test("surfaces a chain set's explicitly listed metal, stone, size and chain length", () => {
  assert.deepEqual(getProductSpecs({
    name: "8mm 22-inch Cuban Chain & Bracelet Set",
    description: "Solid 925 sterling silver and moissanite 8mm Cuban chain with matching bracelet. Chain length: 22 inches.",
  }), { metal: "Solid 925 sterling silver", stone: "Moissanite", size: "8 mm", length: "22 in (chain)" });
});

test("does not infer metal or dimensions from generic listing text", () => {
  assert.deepEqual(getProductSpecs({
    name: "Santos Style Watch", description: "Authentic Santos Style Watch from Jewelry Dept.",
  }), { metal: undefined, stone: undefined, size: undefined, length: undefined });
});

test("takes the stone and size from an explicit product name", () => {
  const specs = getProductSpecs({ name: "6mm Moissanite Cuban Bracelet", description: "Ready to ship." });
  assert.equal(specs.metal, undefined);
  assert.equal(specs.stone, "Moissanite");
  assert.equal(specs.size, "6 mm");
});

test("does not equate plating, tester readings or simulated stones with the genuine thing", () => {
  const specs = getProductSpecs({
    name: "14K Gold Plated Ring", description: "This piece tests as a natural diamond on a moissanite tester. Not actually moissanite.",
  });
  assert.equal(specs.metal, undefined);
  assert.equal(specs.stone, undefined);
  assert.equal(getProductSpecs({
    name: "14K Gold Cuban Bracelet", description: "Gold-plated over copper.",
  }).metal, undefined);
});

test("does not collapse ranges or ambiguous set components into one spec", () => {
  const specs = getProductSpecs({
    name: "6-8mm Chain & Bracelet Set", description: "Length: 22 inches.",
  });
  assert.equal(specs.size, undefined);
  assert.equal(specs.length, undefined);
  assert.equal(getProductSpecs({ name: "Cuban Chain & Bracelet Set - 22 inches", description: "" }).length, undefined);
  assert.equal(getProductSpecs({ name: "8-inch Bracelet with Cuban Chain Set", description: "" }).length, undefined);
  assert.equal(getProductSpecs({
    name: "8-inch Bracelet with Cuban Chain Set", description: "Chain length: 22 inches. Bracelet length: 8 inches.",
  }).length, "22 in (chain)");
});

test("picks up explicitly labeled dimensions without mistaking carats or stock for sizes", () => {
  const specs = getProductSpecs({
    name: "1.2ct Tennis Bracelet", description: "Width: 3mm. The bracelet is 7 inches long. We have 22 in stock.",
  });
  assert.equal(specs.size, "3 mm");
  assert.equal(specs.length, "7 in");
});
