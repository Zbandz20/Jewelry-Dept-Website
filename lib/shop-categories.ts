export const shopCategories = [
  { slug: "chains", label: "Chains", description: "Explore chains in the Jewelry Dept. collection, from Cuban links to tennis styles." },
  { slug: "bracelets", label: "Bracelets", description: "Explore bracelets in the Jewelry Dept. collection, from Cuban links to tennis styles." },
  { slug: "earrings", label: "Earrings", description: "Explore the Jewelry Dept. earring collection, including studs and statement styles." },
  { slug: "rings", label: "Rings", description: "Explore the Jewelry Dept. ring collection and review the details of each piece." },
  { slug: "pendants", label: "Pendants", description: "Explore Jewelry Dept. pendants, including cross and statement styles." },
  { slug: "sets-and-watches", label: "Sets & Watches", description: "Explore matching jewelry sets and watches in the Jewelry Dept. collection." },
] as const;

export type ShopCategorySlug = (typeof shopCategories)[number]["slug"];

export function getShopCategory(slug: string) {
  return shopCategories.find(category => category.slug === slug);
}

export function shopCategoryPath(slug: ShopCategorySlug): string {
  return `/shop/${slug}`;
}

function isNamedSet(title: string) {
  if (/\b(?:(?:matching|jewelry|gift|bridal|wedding|[a-z0-9]+-piece)\s+(?:sets?|bundles?)|sets?\s+of)\b/.test(title)) return true;
  const suffix = title.match(/(?:^|\s)(?:sets?|bundles?)(?:\s*\([^)]*\))?[.!]?$/);
  if (!suffix) return false;
  const before = title.slice(0, suffix.index).trimEnd();
  return !/\b(?:hand|pav[eé]|bezel|prong|channel|flush|pressure|invisible|tension|stone)\s*$/.test(before);
}

/** Classify names only when they name a piece; unknown items remain in Shop All. */
export function getProductCategory(name: string): ShopCategorySlug | undefined {
  const title = name.toLowerCase().replace(/[‐‑‒–—]/g, "-").trim();
  if (isNamedSet(title)) return "sets-and-watches";

  // Look at the named piece before attachments ("chain with pendant"). Within
  // that phrase use the last piece noun, e.g. a "chain link ring" is a ring.
  for (const phrase of title.split(/\s*[&+]\s*|\s+(?:and|with|on)\s+/)) {
    const pieces = phrase.match(/\b(?:ear[ -]?rings?|watch(?:es)?(?!\s+(?:band|strap|case|box)s?\b)|bracelets?|chains?|pendants?|rings?)\b/g);
    const piece = pieces?.at(-1);
    if (!piece) continue;
    if (/^ear/.test(piece)) return "earrings";
    if (/^watch/.test(piece)) return "sets-and-watches";
    if (/^bracelet/.test(piece)) return "bracelets";
    if (/^chain/.test(piece)) return "chains";
    if (/^pendant/.test(piece)) return "pendants";
    if (/^ring/.test(piece)) return "rings";
  }

  return /\bstuds?[.!]?$/.test(title) ? "earrings" : undefined;
}
