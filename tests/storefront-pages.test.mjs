import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { shopCategories, shopCategoryPath } from "../lib/shop-categories.ts";

const require = createRequire(import.meta.url);
const modules = new Map();

// Render the real component with standard anchor tags in place of Next Link.
// No browser effects, API requests, or checkout run in these tests.
function loadTs(file) {
  if (modules.has(file)) return modules.get(file);
  const code = ts.transpileModule(readFileSync(new URL("../" + file, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const compiled = { exports: {} };
  new Function("exports", "require", "module", code)(compiled.exports, specifier => {
    if (specifier === "next/link") return { default: props => createElement("a", props) };
    if (specifier.endsWith(".css")) return {};
    if (specifier.startsWith("@/lib/")) return loadTs(specifier.slice(2) + ".ts");
    return require(specifier);
  }, compiled);
  modules.set(file, compiled.exports);
  return compiled.exports;
}

const { default: Storefront } = loadTs("app/Storefront.tsx");
const render = props => renderToStaticMarkup(createElement(Storefront, props));

test("home has a featured section and direct category links, not the full catalog or quote form", () => {
  const html = render({ view: "home" });
  assert.match(html, /id="drop"/);
  assert.match(html, /id="pieces"/);
  assert.match(html, /id="custom"/);
  assert.match(html, /href="\/custom#proof"/);
  assert.match(html, /href="\/shop"/);
  for (const { slug } of shopCategories) assert.ok(html.includes(`href="${shopCategoryPath(slug)}"`));
  assert.doesNotMatch(html, /class="productGrid"|class="customQuoteForm"/);
});

test("shop and category views render the catalog and mark the selected tab", () => {
  const all = render({ view: "shop" });
  assert.match(all, /<h1[^>]*>Shop All<\/h1>/);
  assert.match(all, /class="productGrid"/);
  assert.doesNotMatch(all, /id="drop"|class="customQuoteForm"/);
  for (const { slug } of shopCategories) {
    const html = render({ view: "shop", category: slug });
    const categoryLinks = html.match(/<nav[^>]+aria-label="Shop categories"[^>]*>(.*?)<\/nav>/)?.[1];
    assert.ok(categoryLinks?.includes(`href="${shopCategoryPath(slug)}" aria-current="page"`));
    assert.equal(categoryLinks?.match(/aria-current="page"/g)?.length, 1);
  }
});

test("custom view puts the quote form before its stone guide and still has the bag", () => {
  const html = render({ view: "custom" });
  assert.match(html, /<h1>Custom Jewelry<\/h1>/);
  assert.match(html, /aria-label="Open bag with 0 items"/);
  assert.match(html, /class="customQuoteForm"/);
  assert.ok(html.indexOf('id="custom"') < html.indexOf('id="proof"'));
  assert.doesNotMatch(html, /class="productGrid"/);
});
