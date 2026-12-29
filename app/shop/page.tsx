import type { Metadata } from "next";
import Storefront from "@/app/Storefront";

const title = "Shop All Jewelry — Jewelry Dept.";
const description = "Browse the Jewelry Dept. collection: chains, bracelets, earrings, rings, pendants, sets, and watches.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/shop" },
  openGraph: { title, description, url: "/shop", type: "website", siteName: "Jewelry Dept.", images: ["/og.jpg"] },
  twitter: { title, description, card: "summary_large_image", images: ["/og.jpg"] },
};

export default function ShopPage() {
  return <Storefront view="shop" />;
}
