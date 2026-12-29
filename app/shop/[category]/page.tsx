import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Storefront from "@/app/Storefront";
import { getShopCategory, shopCategories, shopCategoryPath } from "@/lib/shop-categories";

type CategoryProps = { params: Promise<{ category: string }> };

export const dynamicParams = false;

export function generateStaticParams() {
  return shopCategories.map(({ slug }) => ({ category: slug }));
}

export async function generateMetadata({ params }: CategoryProps): Promise<Metadata> {
  const category = getShopCategory((await params).category);
  if (!category) notFound();

  const title = `${category.label} — Jewelry Dept.`;
  const { description } = category;
  const url = shopCategoryPath(category.slug);
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { title, description, url, type: "website", siteName: "Jewelry Dept.", images: ["/og.jpg"] },
    twitter: { title, description, card: "summary_large_image", images: ["/og.jpg"] },
  };
}

export default async function ShopCategoryPage({ params }: CategoryProps) {
  const category = getShopCategory((await params).category);
  if (!category) notFound();
  return <Storefront view="shop" category={category.slug} />;
}
