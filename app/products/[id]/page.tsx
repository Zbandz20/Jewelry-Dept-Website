import { notFound } from "next/navigation";
import type { Metadata } from "next";
import Link from "next/link";
import { cache } from "react";
import { ensureAdminTables, getCheckoutEnabled, getSql } from "@/lib/admin";
import { getProductSpecs } from "@/lib/product-specs";
import ProductPurchase from "./ProductPurchase";

type Product = { id: number; name: string; sku: string; price: number; inventory: number; image_url: string; description: string };

export const revalidate = 30;

const productById = cache(async (id: number): Promise<Product | null> => {
  if (!Number.isInteger(id) || id < 1) return null;
  await ensureAdminTables();
  const rows = await getSql()`SELECT id, name, sku, price, inventory, image_url, description, updated_at FROM jd_products WHERE id = ${id} AND active = TRUE LIMIT 1`;
  if (!rows[0]) return null;
  const imageUrl = String(rows[0].image_url || "");
  return {
    ...rows[0],
    id: Number(rows[0].id),
    price: Number(rows[0].price),
    inventory: Number(rows[0].inventory),
    image_url: imageUrl.startsWith("data:image/")
      ? `/api/product-image/${rows[0].id}?v=${new Date(rows[0].updated_at).getTime()}`
      : imageUrl,
  } as Product;
});

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const product = await productById(Number((await params).id));
  const title = product ? `${product.name} — Jewelry Dept.` : "Product — Jewelry Dept.";
  const description = product?.description || "Jewelry Dept. product details.";
  return {
    title,
    description,
    alternates: { canonical: product ? `/products/${product.id}` : undefined },
    openGraph: {
      title,
      description,
      type: "website",
      url: product ? `/products/${product.id}` : undefined,
      images: product?.image_url ? [{ url: product.image_url, alt: product.name }] : [],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: product?.image_url ? [product.image_url] : [],
    },
  };
}

export default async function ProductPage({ params }: { params: Promise<{ id: string }> }) {
  const product = await productById(Number((await params).id));
  if (!product) notFound();
  const checkoutEnabled = await getCheckoutEnabled();
  const specs = getProductSpecs(product);
  const productStructuredData = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.name,
    description: product.description,
    image: product.image_url ? [product.image_url] : [],
    sku: product.sku || `JD-${product.id}`,
    brand: { "@type": "Brand", name: "Jewelry Dept." },
    ...(specs.metal ? { material: specs.metal } : {}),
    offers: {
      "@type": "Offer",
      priceCurrency: "USD",
      price: product.price,
      availability: product.inventory > 0 ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
      url: `https://jewelrydept.co/products/${product.id}`,
    },
  };
  return (
    <main className="productPage">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(productStructuredData).replace(/</g, "\\u003c") }} />
      <nav className="simpleNav"><Link href="/">JEWELRY DEPT.</Link><Link href="/#pieces">BACK TO SHOP</Link></nav>
      <section className="productDetail">
        <div className="productDetailImage"><img src={product.image_url || "/images/cuban.jpg"} alt={product.name} fetchPriority="high" decoding="async" /></div>
        <div className="productDetailInfo">
          <p className="eyebrow">JEWELRY DEPT. COLLECTION</p>
          <h1>{product.name}</h1>
          <p className="productPrice">${product.price.toLocaleString()}</p>
          <p className="productDescription">{product.description || "Hand-finished by Jewelry Dept."}</p>
          {(specs.metal || specs.stone) && <div className="detailBadges">
            {specs.metal && <span>{specs.metal}</span>}
            {specs.stone && <span>{specs.stone}</span>}
          </div>}
          <div className={product.inventory > 0 ? "stockStatus available" : "stockStatus"}>{product.inventory > 0 ? `${product.inventory} ready to ship` : "Currently sold out"}</div>
          <ProductPurchase id={product.id} price={product.price} inventory={product.inventory} checkoutEnabled={checkoutEnabled} />
          <dl className="productFacts">
            {specs.size && <div><dt>Size</dt><dd>{specs.size}</dd></div>}
            {specs.length && <div><dt>Length</dt><dd>{specs.length}</dd></div>}
            <div><dt>Authenticity</dt><dd>Inspected by Jewelry Dept.</dd></div>
            <div><dt>Returns</dt><dd><Link href="/policies/returns" style={{ textDecoration: "underline", textUnderlineOffset: "3px" }}>View return eligibility and instructions</Link></dd></div>
          </dl>
          <section className="careCard"><h2>Care instructions</h2><p>Store separately in a dry pouch. Avoid chlorine, harsh chemicals, and abrasive cleaners. Wipe gently with a soft jewelry cloth after wear.</p></section>
          <small>SKU: {product.sku || `JD-${product.id}`}</small>
        </div>
      </section>
    </main>
  );
}
