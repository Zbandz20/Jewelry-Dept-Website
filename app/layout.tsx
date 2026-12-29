import type { Metadata } from "next";
import "./globals.css";
import "./storefront-fixes.css";

export const metadata: Metadata = {
  metadataBase: new URL("https://jewelrydept.co"),
  title: "Jewelry Dept. — Fire Without Compromise",
  description: "Shop Jewelry Dept.’s sterling silver collection or request a custom gold piece with your choice of stone.",
  icons: {
    icon: [{ url: "/images/jewelry-dept-shopify-logo-transparent.png", type: "image/png" }],
    apple: [{ url: "/images/jewelry-dept-shopify-logo-transparent.png", type: "image/png" }],
  },
  alternates: { canonical: "/" },
  openGraph: {
    title: "Jewelry Dept. — Fire Without Compromise",
    description: "Shop sterling silver jewelry or request a custom gold piece.",
    type: "website",
    url: "/",
    siteName: "Jewelry Dept.",
    images: [{
      url: "/og.jpg",
      width: 1734,
      height: 907,
      alt: "Jewelry Dept. — Fire Without Compromise",
    }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Jewelry Dept. — Fire Without Compromise",
    description: "Shop sterling silver jewelry or request a custom gold piece.",
    images: ["/og.jpg"],
  },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
