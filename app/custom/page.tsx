import type { Metadata } from "next";
import Storefront from "@/app/Storefront";

const title = "Custom Jewelry — Jewelry Dept.";
const description = "Explore gold and stone choices, compare moissanite and diamonds, and request a custom jewelry quote.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/custom" },
  openGraph: { title, description, url: "/custom", siteName: "Jewelry Dept.", images: ["/og.jpg"] },
  twitter: { card: "summary_large_image", title, description, images: ["/og.jpg"] },
};

export default function CustomJewelryPage() {
  return <Storefront view="custom" />;
}
