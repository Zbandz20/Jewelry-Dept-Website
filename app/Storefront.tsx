"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { marketQuoteDisplay, type MetalQuote } from "@/lib/metal-quotes";
import { getProductSpecs } from "@/lib/product-specs";
import { getProductCategory, getShopCategory, shopCategories, shopCategoryPath, type ShopCategorySlug } from "@/lib/shop-categories";
import { qualifiesForFreeStandardShipping } from "@/lib/shipping-policy";
import { captureBagForCheckout, emptyBagSnapshot, fitBagToStock, getBagSnapshot, maxBagProducts, maxBagQuantity, readBag, rememberBagCheckout, saveBag, subscribeToBag } from "@/lib/storefront-bag";
import "./storefront-pages.css";

type Product = { id: number; name: string; description: string; price: number; inventory: number; image_url: string };
type GoldPricing = {
  market?: MetalQuote;
  metals?: { gold?: MetalQuote; silver?: MetalQuote };
  purity?: Record<string, number>;
  craftsmanship?: Record<string, { label?: string; perGram: number; minimum: number }>;
  metalAllowancePercent?: number;
};
const minCustomGrams = 1;
const maxCustomGrams = 1000;
const serverBagSnapshot = () => emptyBagSnapshot;
type StorefrontProps = { view: "home" | "shop" | "custom"; category?: ShopCategorySlug };

function productSpec(product: Product) {
  const { metal, stone, size, length } = getProductSpecs(product);
  return [metal, stone, size, length].filter(Boolean).join(" · ") || "VIEW PIECE DETAILS";
}
function trackStoreEvent(eventName: "product_view" | "add_to_cart" | "checkout_start" | "newsletter_signup" | "custom_request", productId?: number, amount?: number) {
  let sessionId = "";
  try { sessionId = sessionStorage.getItem("jd-session") || ""; } catch { return; }
  if (!sessionId) return;
  fetch("/api/track", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sessionId, eventName, productId, amount, path: window.location.pathname }),
  }).catch(() => {});
}
export default function Storefront({ view, category }: StorefrontProps) {
  const isHome = view === "home";
  const isShop = view === "shop";
  const isCustom = view === "custom";
  const shopCategory = category ? getShopCategory(category) : undefined;
  const activeShopPath = shopCategory ? shopCategoryPath(shopCategory.slug) : "/shop";
  const bagSnapshot = useSyncExternalStore(subscribeToBag, getBagSnapshot, serverBagSnapshot);
  const [cartOpen, setCartOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  const [menuSuppressed, setMenuSuppressed] = useState(false);
  const [siteImages, setSiteImages] = useState({ hero: "/images/hero.jpg", featured: "/images/cuban.jpg" });
  const [checkoutEnabled, setCheckoutEnabled] = useState(false);
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const [checkoutError, setCheckoutError] = useState("");
  const [products, setProducts] = useState<Product[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogFailed, setCatalogFailed] = useState(false);
  const [catalogAttempt, setCatalogAttempt] = useState(0);
  const [goldPricing, setGoldPricing] = useState<GoldPricing | null>(null);
  const [metalRefreshFailed, setMetalRefreshFailed] = useState(false);
  const [customForm, setCustomForm] = useState({ name: "", email: "", phone: "", description: "", karat: "14K", grams: "", stone: "Moissanite", complexity: "detailed" });
  const [customBusy, setCustomBusy] = useState(false);
  const [customMessage, setCustomMessage] = useState("");
  const [newsletterEmail, setNewsletterEmail] = useState("");
  const [newsletterMessage, setNewsletterMessage] = useState("");
  const [newsletterBusy, setNewsletterBusy] = useState(false);
  const [shopSort, setShopSort] = useState("featured");
  const [availableOnly, setAvailableOnly] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const cartItems = fitBagToStock(readBag(bagSnapshot), products);
  const cart = cartItems.length;
  const cartQuantities = new Map<number, number>();
  for (const id of cartItems) cartQuantities.set(id, (cartQuantities.get(id) ?? 0) + 1);
  const cartLines = products.map(product => ({ ...product, quantity: cartQuantities.get(product.id) ?? 0 })).filter(product => product.quantity > 0);
  const cartSubtotalCents = cartLines.reduce((total, product) => total + Math.round(product.price * 100) * product.quantity, 0);
  const cartTotal = cartSubtotalCents / 100;
  const freeShipping = qualifiesForFreeStandardShipping(cartSubtotalCents);
  const featuredProduct = products[0];
  const featuredSpecs = featuredProduct ? getProductSpecs(featuredProduct) : null;
  const visibleProducts = products
    .filter(product => !category || getProductCategory(product.name) === category)
    .filter(product => !availableOnly || product.inventory > 0)
    .sort((a, b) => shopSort === "price-low" ? a.price - b.price : shopSort === "price-high" ? b.price - a.price : shopSort === "name" ? a.name.localeCompare(b.name) : a.id - b.id);

  function addToBag(product: Product) {
    const current = fitBagToStock(readBag(getBagSnapshot()), products);
    const next = fitBagToStock([...current, product.id], products);
    if (next.length === current.length) return;
    saveBag(next);
    trackStoreEvent("add_to_cart", product.id, product.price);
  }

  function removeFromBag(productId: number) {
    const current = fitBagToStock(readBag(getBagSnapshot()), products);
    const index = current.indexOf(productId);
    if (index !== -1) saveBag(current.filter((_, itemIndex) => itemIndex !== index));
  }

  function bagButtonLabel(product: Product) {
    const quantity = cartQuantities.get(product.id) ?? 0;
    if (product.inventory < 1) return "SOLD OUT";
    if (quantity >= Math.min(product.inventory, maxBagQuantity)) return "IN BAG";
    if (!quantity && cartQuantities.size >= maxBagProducts) return "BAG LIMIT REACHED";
    return "ADD TO BAG";
  }

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/site-content", { signal: controller.signal }).then(response => {
      if (!response.ok) throw new Error("Inventory unavailable");
      return response.json();
    }).then(content => {
      if (controller.signal.aborted) return;
      if (!Array.isArray(content?.products)) throw new Error("Inventory unavailable");
      if (content?.assets) setSiteImages(current => ({ ...current, ...content.assets }));
      setProducts(content.products.map((product: Product) => ({ ...product, id: Number(product.id), price: Number(product.price), inventory: Number(product.inventory) })));
      setCheckoutEnabled(Boolean(content?.checkoutEnabled));
      setCatalogFailed(false);
    }).catch(() => {
      if (!controller.signal.aborted) {
        setCatalogFailed(true);
        setCheckoutEnabled(false);
      }
    }).finally(() => {
      if (!controller.signal.aborted) setCatalogLoading(false);
    });
    return () => controller.abort();
  }, [catalogAttempt]);

  useEffect(() => {
    try {
      const storageKey = "jd-session";
      let sessionId = sessionStorage.getItem(storageKey);
      if (!sessionId) { sessionId = crypto.randomUUID(); sessionStorage.setItem(storageKey, sessionId); }
      fetch("/api/track", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sessionId }) }).catch(() => {});
    } catch { /* Analytics must not block shopping or load of the metals feed. */ }
  }, [activeShopPath, view]);

  useEffect(() => {
    if (isShop) return;
    const controller = new AbortController();
    const refreshMetals = async () => {
      try {
        const response = await fetch("/api/custom-quote", { signal: controller.signal });
        if (!response.ok) throw new Error("Market feed unavailable");
        const quote = await response.json();
        if (controller.signal.aborted) return;
        setGoldPricing(quote);
        setMetalRefreshFailed(false);
      } catch {
        if (!controller.signal.aborted) setMetalRefreshFailed(true);
      }
    };
    refreshMetals();
    const metalTimer = window.setInterval(refreshMetals, 300_000);
    return () => {
      window.clearInterval(metalTimer);
      controller.abort();
    };
  }, [isShop]);

  useEffect(() => {
    if (!menu) return;
    function closeOutside(event: PointerEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenu(false);
    }
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setMenu(false);
      setMenuSuppressed(true);
      menuRef.current?.querySelector("button")?.focus();
    }
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [menu]);

  async function startCheckout() {
    if (checkoutBusy) return;
    setCheckoutError("");
    if (!checkoutEnabled) return setCheckoutError("Checkout is opening soon.");
    const captured = captureBagForCheckout();
    const currentItems = fitBagToStock(readBag(captured.snapshot), products);
    if (!currentItems.length) return setCheckoutError("Your bag is empty.");
    trackStoreEvent("checkout_start", undefined, cartTotal);
    const counts = currentItems.reduce<Record<number, number>>((all, id) => ({ ...all, [id]: (all[id] || 0) + 1 }), {});
    setCheckoutBusy(true);
    try {
      const response = await fetch("/api/checkout", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: Object.entries(counts).map(([id, quantity]) => ({ id: Number(id), quantity })) }),
      });
      const result = await response.json();
      if (!response.ok || typeof result.url !== "string" || !result.url.startsWith("https://")) return setCheckoutError(result.error || "Checkout could not start.");
      rememberBagCheckout(result.sessionId, captured);
      window.location.assign(result.url);
    } catch {
      setCheckoutError("Checkout could not connect. Your bag is saved; please try again.");
    } finally {
      setCheckoutBusy(false);
    }
  }

  async function submitCustomRequest(event: React.FormEvent) {
    event.preventDefault();
    if (!validWeight) return setCustomMessage(`Enter an estimated weight between ${minCustomGrams} and ${maxCustomGrams} grams.`);
    setCustomBusy(true); setCustomMessage("");
    try {
      const response = await fetch("/api/custom-quote", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...customForm, grams: weightGrams }) });
      const result = await response.json();
      if (!response.ok) return setCustomMessage(result.error || "Your request could not be sent.");
      trackStoreEvent("custom_request", undefined, Number(result.request?.estimated_total || 0));
      setCustomMessage(`Request #${result.request.id} received. No payment was taken. We will review and approve your final quote.`);
      setCustomForm(current => ({ ...current, description: "", grams: "" }));
    } catch {
      setCustomMessage("We couldn't confirm your request. Please try again in a moment.");
    } finally {
      setCustomBusy(false);
    }
  }

  async function joinNewsletter(event: React.FormEvent) {
    event.preventDefault();
    setNewsletterMessage("");
    setNewsletterBusy(true);
    const response = await fetch("/api/newsletter", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: newsletterEmail }),
    });
    const result = await response.json();
    setNewsletterBusy(false);
    setNewsletterMessage(result.message || result.error || "Signup could not be completed.");
    if (response.ok) { trackStoreEvent("newsletter_signup"); setNewsletterEmail(""); }
  }

  const goldMarket = goldPricing?.metals?.gold || goldPricing?.market;
  const silverMarket = goldPricing?.metals?.silver;
  const spot = Number(goldMarket?.price || 0);
  const goldPerGram = Number(goldMarket?.pricePerGram || 0);
  const gold10KPerGram = goldPerGram * Number(goldPricing?.purity?.["10K"] || 0.417);
  const gold14KPerGram = goldPerGram * Number(goldPricing?.purity?.["14K"] || 0.585);
  const purity = Number(goldPricing?.purity?.[customForm.karat] || 0);
  const craft = goldPricing?.craftsmanship?.[customForm.complexity];
  const weightGrams = Number(customForm.grams);
  const validWeight = Number.isFinite(weightGrams) && weightGrams >= minCustomGrams && weightGrams <= maxCustomGrams;
  const customEstimate = validWeight && goldPerGram > 0 && purity > 0 && craft
    ? Math.ceil((goldPerGram * weightGrams * purity * (1 + (goldPricing?.metalAllowancePercent ?? 15) / 100) + Math.max(craft.minimum, weightGrams * craft.perGram)) / 5) * 5
    : 0;
  const formatMarketPrice = (value: unknown, digits = 2) => {
    const price = Number(value);
    return Number.isFinite(price) && price > 0
      ? price.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: digits, maximumFractionDigits: digits })
      : "—";
  };
  const goldQuoteDisplay = marketQuoteDisplay(goldMarket, metalRefreshFailed);
  const silverQuoteDisplay = marketQuoteDisplay(silverMarket, metalRefreshFailed);

  function toggleMenu() {
    const willOpen = !menu;
    setMenu(willOpen);
    setMenuSuppressed(!willOpen);
  }

  function closeMenu() {
    setMenu(false);
    setMenuSuppressed(false);
  }

  return (
    <main className={`storefront storefront-${view}`}>
      <div className="ticker">
        <div className="tickerTrack">
          {[0, 1].map((copy) => (
            <div className="tickerGroup" aria-hidden={copy === 1} key={copy}>
              <span>CUSTOMS</span><b>◆</b>
              <span>925 SILVER · 10K · 14K · 18K · 24K GOLD</span><b>◆</b>
              <span>NATURAL DIAMONDS · LAB DIAMONDS · MOISSANITE</span><b>◆</b>
              <span>MADE TO ORDER</span><b>◆</b>
            </div>
          ))}
        </div>
      </div>

      <nav className="nav" aria-label="Store navigation">
        {menu && <button className="menuDismiss" onClick={closeMenu} aria-label="Close navigation menu" />}
        <div className="desktopNav" aria-label="Primary navigation">
          <Link href="/shop" aria-current={isShop && !category ? "page" : undefined}>SHOP ALL</Link>
          <Link href="/shop/chains" aria-current={category === "chains" ? "page" : undefined}>CHAINS</Link>
          <Link href="/shop/bracelets" aria-current={category === "bracelets" ? "page" : undefined}>BRACELETS</Link>
          <Link href="/shop/earrings" aria-current={category === "earrings" ? "page" : undefined}>EARRINGS</Link>
          <Link href="/custom" aria-current={isCustom ? "page" : undefined}>CUSTOM</Link>
          <Link href="/reviews">REVIEWS</Link>
        </div>
        <div className={`menuCluster ${menuSuppressed ? "menuSuppressed" : ""}`} ref={menuRef} onPointerLeave={() => setMenuSuppressed(false)}>
          <button className="menuButton" onClick={toggleMenu} aria-label="Toggle navigation" aria-expanded={menu} aria-controls="store-menu">MENU</button>
          <div id="store-menu" className={`navlinks ${menu ? "open" : ""}`}>
            <Link href="/#drop" onClick={closeMenu}>FEATURED</Link>
            <Link href="/shop" onClick={closeMenu} aria-current={isShop && !category ? "page" : undefined}>SHOP ALL</Link>
            {shopCategories.map(item => <Link href={shopCategoryPath(item.slug)} key={item.slug} onClick={closeMenu} aria-current={category === item.slug ? "page" : undefined}>{item.label}</Link>)}
            <Link href="/custom" onClick={closeMenu} aria-current={isCustom ? "page" : undefined}>CUSTOM</Link>
            <Link href="/reviews" onClick={closeMenu}>REVIEWS</Link>
            <Link href="/faq" onClick={closeMenu}>FAQ</Link>
            <Link href="/custom#proof" onClick={closeMenu}>STONE GUIDE</Link>
          </div>
        </div>
        <Logo />
        <button className="cart" onClick={() => setCartOpen(true)} aria-label={`Open bag with ${cart} items`}>BAG <span>{cart}</span></button>
      </nav>

      {isHome && <section className={`featured ${catalogLoading ? "catalogLoading" : ""}`} id="drop" aria-busy={catalogLoading}>
        <h1 className="srOnly">Jewelry Dept.</h1>
        <div className="productVisual">
          <img src={featuredProduct?.image_url || siteImages.featured} alt={featuredProduct?.name || ""} fetchPriority="high" decoding="async" />
          <span className="dropTag">DROP 05 · LIMITED</span>
        </div>
        <div className="featuredInfo">
          <p className="eyebrow featuredEyebrow">
            <span>FEATURED — THE DROP</span>
            <Link className="featuredShopLink" href="/shop" aria-label="Shop all jewelry">SHOP ALL <span aria-hidden="true">→</span></Link>
          </p>
          <h2>{catalogLoading ? "Loading the latest drop…" : featuredProduct?.name ?? "Shop the collection"}</h2>
          <p>{catalogLoading ? "Checking current inventory and pricing." : catalogFailed ? "We couldn't load the featured piece. Try Shop All or browse by category below." : featuredProduct?.description || "Explore the Jewelry Dept. collection by category below."}</p>
          {(featuredSpecs?.metal || featuredSpecs?.stone) && <div className="inventoryMaterial">
            {featuredSpecs.metal && <b>{featuredSpecs.metal}</b>}
            {featuredSpecs.stone && <span>{featuredSpecs.stone}</span>}
          </div>}
          {!catalogFailed && featuredProduct && <div className="buyRow">
            <div><small>FROM</small><strong>{"$" + featuredProduct.price.toLocaleString()}</strong></div>
            <button disabled={bagButtonLabel(featuredProduct) !== "ADD TO BAG"} onClick={() => addToBag(featuredProduct)}>{bagButtonLabel(featuredProduct)}</button>
          </div>}
          {!catalogFailed && featuredProduct && <div className="assurances"><Link href={`/products/${featuredProduct.id}`}>VIEW PIECE DETAILS →</Link></div>}
        </div>
      </section>}

      {isHome && <section className="trustStrip" aria-label="Shopping benefits">
        <span>FREE SHIPPING OVER $100</span>
        <span>CUSTOM GOLD BY REQUEST</span>
        <Link href="/reviews">★ 4.9 FACEBOOK RATING</Link>
      </section>}

      {isHome && <section className="shopDirectory" id="pieces" aria-labelledby="shop-category-heading">
        <div className="shopDirectoryHeading">
          <div><p className="eyebrow">THE COLLECTION</p><h2 id="shop-category-heading">Shop by category</h2></div>
          <Link href="/shop" className="catalogAction">SHOP ALL <span aria-hidden="true">→</span></Link>
        </div>
        <div className="shopDirectoryGrid">
          {shopCategories.map(item => <Link href={shopCategoryPath(item.slug)} key={item.slug}>
            <span>{item.label}</span><span aria-hidden="true">↗</span>
          </Link>)}
        </div>
      </section>}

      {isShop && <section className="pieces shopPage" id="pieces" aria-labelledby="shop-page-heading">
        <nav className="storeBreadcrumbs" aria-label="Breadcrumb">
          <Link href="/">Home</Link><span aria-hidden="true">/</span>
          {shopCategory ? <><Link href="/shop">Shop All</Link><span aria-hidden="true">/</span><span aria-current="page">{shopCategory.label}</span></> : <span aria-current="page">Shop All</span>}
        </nav>
        <header className="catalogPageHeader">
          <p className="eyebrow">JEWELRY DEPT. COLLECTION</p>
          <h1 id="shop-page-heading">{shopCategory?.label ?? "Shop All"}</h1>
          <p>{shopCategory?.description ?? "Browse the collection or jump straight to the kind of piece you’re looking for."}</p>
        </header>
        <div className="shopTools">
          <nav className="categoryFilters categoryPageLinks" aria-label="Shop categories">
            <Link href="/shop" aria-current={!category ? "page" : undefined}>ALL PIECES</Link>
            {shopCategories.map(item => <Link href={shopCategoryPath(item.slug)} aria-current={item.slug === category ? "page" : undefined} key={item.slug}>{item.label}</Link>)}
          </nav>
          <div className="shopOptions">
            <span aria-live="polite">{catalogLoading ? "LOADING PIECES" : catalogFailed ? "INVENTORY UNAVAILABLE" : `${visibleProducts.length} ${visibleProducts.length === 1 ? "PIECE" : "PIECES"}`}</span>
            <label><input type="checkbox" checked={availableOnly} onChange={event => setAvailableOnly(event.target.checked)} /> IN STOCK ONLY</label>
            <label><span className="srOnly">Sort products</span><select value={shopSort} onChange={event => setShopSort(event.target.value)}><option value="featured">FEATURED</option><option value="price-low">PRICE: LOW</option><option value="price-high">PRICE: HIGH</option><option value="name">NAME</option></select></label>
          </div>
        </div>
        <div className="productGrid">
          {catalogLoading ? Array.from({ length: 6 }).map((_, index) => (
            <article className="card cardSkeleton" key={index} aria-hidden="true">
              <div className="cardImage skeletonBlock" />
              <div className="skeletonLine skeletonTitle" />
              <div className="skeletonLine" />
            </article>
          )) : visibleProducts.map((product, index) => (
            <article className="card" key={product.id}>
              <Link className={`cardImage crop${index + 1}`} href={`/products/${product.id}`} aria-label={`View details for ${product.name}`}>
                <img src={product.image_url || siteImages.featured} alt={product.name} loading="lazy" decoding="async" />
                <span>{product.inventory > 0 ? `${product.inventory} AVAILABLE` : "SOLD OUT"}</span>
              </Link>
              <div className="cardTop"><h3><Link href={`/products/${product.id}`}>{product.name}</Link></h3><strong>${product.price.toLocaleString()}</strong></div>
              <p className="cardSpec">{productSpec(product)}</p>
              <button aria-label={bagButtonLabel(product) === "ADD TO BAG" ? `Add ${product.name} to bag` : `${product.name}: ${bagButtonLabel(product).toLowerCase()}`} disabled={bagButtonLabel(product) !== "ADD TO BAG"} onClick={() => addToBag(product)}>{bagButtonLabel(product)} {bagButtonLabel(product) === "ADD TO BAG" && <span>→</span>}</button>
            </article>
          ))}
          {!catalogLoading && catalogFailed && <div className="emptyCollection"><b>We couldn’t load the collection.</b><button type="button" onClick={() => { setCatalogLoading(true); setCatalogAttempt(attempt => attempt + 1); }}>TRY AGAIN</button></div>}
          {!catalogLoading && !catalogFailed && !visibleProducts.length && <div className="emptyCollection">
            <b>{availableOnly ? "No in-stock pieces match this view." : "No pieces in this collection yet."}</b>
            {availableOnly ? <button type="button" onClick={() => setAvailableOnly(false)}>SHOW ALL STOCK</button> : <Link href="/shop" className="catalogAction">BROWSE ALL PIECES →</Link>}
          </div>}
        </div>
      </section>}

      {isHome && <section className="homeCustomLink" id="custom">
        <div><p className="eyebrow">MADE TO ORDER</p><h2>Custom Jewelry</h2><p>Choose your gold and stone, then send us your idea for a quote.</p></div>
        <div className="customPageLinks">
          <Link className="catalogAction" href="/custom">START A CUSTOM PIECE <span aria-hidden="true">→</span></Link>
          <Link id="proof" href="/custom#proof">COMPARE STONES</Link>
        </div>
      </section>}

      {isCustom && <header className="catalogPageHeader customPageHeader">
        <nav className="storeBreadcrumbs" aria-label="Breadcrumb"><Link href="/">Home</Link><span aria-hidden="true">/</span><span aria-current="page">Custom Jewelry</span></nav>
        <p className="eyebrow">JEWELRY DEPT. · MADE TO ORDER</p>
        <h1>Custom Jewelry</h1>
        <p>Tell us what you have in mind. We’ll review your design and confirm the final quote before any payment.</p>
        <div className="customPageLinks"><a className="catalogAction" href="#custom">REQUEST A QUOTE <span aria-hidden="true">↓</span></a><a href="#proof">COMPARE STONES</a></div>
      </header>}

      {isCustom && <section className="custom" id="custom">
        <div className="customIntro">
          <p className="eyebrow">05 / CUSTOM GOLD DEPT.</p>
          <h2>Your idea.<br /><em>Priced responsibly.</em></h2>
          <p>Custom gold requests use a gold price reference, karat purity, estimated finished weight, a 15% sourcing and casting allowance, and craftsmanship. This is an estimate only—no payment is taken before approval.</p>
          <div className="marketPrice"><span>GOLD MARKET</span><b>{spot > 0 ? formatMarketPrice(spot) + " / TROY OZ" : "—"}</b><small>{goldQuoteDisplay.detail}</small></div>
          <div className="steps"><div><b>01</b><span>Submit design and estimated weight</span></div><div><b>02</b><span>Management verifies and approves</span></div><div><b>03</b><span>Final quote and payment terms</span></div></div>
        </div>
        <form className="customQuoteForm" onSubmit={submitCustomRequest}>
          <div className="customFields"><label>Name<input required value={customForm.name} onChange={event => setCustomForm({...customForm, name:event.target.value})} /></label><label>Email<input type="email" required value={customForm.email} onChange={event => setCustomForm({...customForm, email:event.target.value})} /></label></div>
          <div className="customFields"><label>Phone<input value={customForm.phone} onChange={event => setCustomForm({...customForm, phone:event.target.value})} /></label><label>Gold purity<select value={customForm.karat} onChange={event => setCustomForm({...customForm, karat:event.target.value})}><option>10K</option><option>14K</option><option>18K</option><option>24K</option></select></label></div>
          <div className="customFields">
            <label>Estimated weight (grams)<input type="number" inputMode="decimal" min={minCustomGrams} max={maxCustomGrams} step="0.01" required value={customForm.grams} onChange={event => setCustomForm(current => ({ ...current, grams: event.target.value }))} placeholder="e.g. 10" /></label>
            <label>Craftsmanship<select value={customForm.complexity} onChange={event => setCustomForm({...customForm, complexity:event.target.value})}><option value="classic">Classic / simple — $150 minimum</option><option value="detailed">Detailed custom — $250 minimum</option><option value="pave">Pavé / stone intensive — $400 minimum</option></select></label>
          </div>
          <label>Stone choice<select value={customForm.stone} onChange={event => setCustomForm({...customForm, stone:event.target.value})}><option>No stones</option><option>Moissanite</option><option>Lab diamond</option><option>Natural diamond</option></select></label>
          <label>Describe the piece<textarea required value={customForm.description} onChange={event => setCustomForm({...customForm, description:event.target.value})} placeholder="Piece type, dimensions, stones, and any notes for the design." /></label>
          <div className="estimateBox" aria-live="polite"><span>ESTIMATED CUSTOM GOLD TOTAL</span><strong>{customEstimate ? "$" + customEstimate.toLocaleString() : "—"}</strong><small>{!validWeight ? "Enter an estimated weight from 1 to 1,000 grams to calculate a quote." : "Includes estimated metal value, sourcing allowance, and craftsmanship. Final review may adjust pricing."}</small></div>
          <button className="primary" disabled={customBusy}>{customBusy ? "SENDING REQUEST…" : "REQUEST MANAGEMENT APPROVAL →"}</button>
          {customMessage && <p className="customMessage" role="status">{customMessage}</p>}
        </form>
      </section>}

      {isCustom && <section className="proof" id="proof">
        <div className="stoneIntro">
          <p className="eyebrow">CHOOSE YOUR STONE</p>
          <h2>Natural, lab<br /><em>or moissanite?</em></h2>
          <p>Each option has its own look, story, and price point. Compare the details below and choose what matters most to you.</p>
        </div>
        <div className="stoneCards">
          <article>
            <span>01</span><h3>Moissanite</h3>
            <p>A lab-created gemstone known for intense brilliance and colorful fire. It is not a diamond, but it is exceptionally durable and gives the biggest visual impact for the price.</p>
            <dl><div><dt>Hardness</dt><dd>9.25 Mohs</dd></div><div><dt>Look</dt><dd>Maximum rainbow fire</dd></div><div><dt>Best for</dt><dd>Bold sparkle and value</dd></div></dl>
          </article>
          <article>
            <span>02</span><h3>Lab Diamond</h3>
            <p>A real diamond grown in a controlled laboratory. It has the same carbon crystal structure, hardness, and optical properties as a mined diamond.</p>
            <dl><div><dt>Hardness</dt><dd>10 Mohs</dd></div><div><dt>Look</dt><dd>Classic diamond brilliance</dd></div><div><dt>Best for</dt><dd>Diamond quality at a lower price</dd></div></dl>
          </article>
          <article>
            <span>03</span><h3>Natural Diamond</h3>
            <p>Created deep within the earth over billions of years and then mined. Every stone carries natural rarity, traditional prestige, and its own geological history.</p>
            <dl><div><dt>Hardness</dt><dd>10 Mohs</dd></div><div><dt>Look</dt><dd>Classic diamond brilliance</dd></div><div><dt>Best for</dt><dd>Rarity, tradition, and provenance</dd></div></dl>
          </article>
        </div>
        <div className="stoneTable">
          <div className="stoneTableHead"><strong>DETAIL</strong><strong>MOISSANITE</strong><strong>LAB DIAMOND</strong><strong>NATURAL DIAMOND</strong></div>
          <div><span>Origin</span><b>Created in a lab</b><b>Grown in a lab</b><b>Formed in the earth</b></div>
          <div><span>Material</span><b>Silicon carbide</b><b>Crystallized carbon</b><b>Crystallized carbon</b></div>
          <div><span>Sparkle</span><b>Most colorful fire</b><b>Classic diamond fire</b><b>Classic diamond fire</b></div>
          <div><span>Durability</span><b>Excellent for daily wear</b><b>Highest hardness</b><b>Highest hardness</b></div>
          <div><span>Price profile</span><b>Most accessible</b><b>Lower than natural</b><b>Premium for rarity</b></div>
        </div>
        <p className="stoneNote">Prices vary by size, cut, color, clarity, metal, and setting. We can source and set all three options for custom pieces.</p>
        <a className="primary stoneCta" href="#custom">START A CUSTOM PIECE</a>
      </section>}

      {!isShop && <section className="metalMarket" aria-labelledby="metal-market-heading">
        <div className="metalMarketIntro">
          <p className="eyebrow">METAL PRICES · USD</p>
          <h2 id="metal-market-heading">Gold &amp; silver<br /><em>market reference.</em></h2>
          <p>We check for new quotes about every five minutes. Estimates and last quotes are not live prices. Finished jewelry pricing also includes purity, weight, sourcing, casting, stone setting, craftsmanship, taxes, and shipping.</p>
        </div>
        <div className="metalQuotes" aria-live="polite">
          <article className="goldQuote">
            <div><span className="metalSymbol">AU</span><p>GOLD <small>XAU</small></p></div>
            <strong>{formatMarketPrice(goldMarket?.price)}</strong>
            <p className="marketQuoteUnit">PER TROY OUNCE <span className={goldQuoteDisplay.live ? "marketLive" : "marketReference"}>{goldQuoteDisplay.label}</span></p>
            <div className="metalQuoteFoot"><div className="goldKaratPrices" aria-label="Gold market value per gram by karat"><b>24K {formatMarketPrice(goldPerGram)} / G</b><b>14K {formatMarketPrice(gold14KPerGram)} / G</b><b>10K {formatMarketPrice(gold10KPerGram)} / G</b></div></div>
          </article>
          <article className="silverQuote">
            <div><span className="metalSymbol">AG</span><p>SILVER <small>XAG</small></p></div>
            <strong>{formatMarketPrice(silverMarket?.price)}</strong>
            <p className="marketQuoteUnit">PER TROY OUNCE <span className={silverQuoteDisplay.live ? "marketLive" : "marketReference"}>{silverQuoteDisplay.label}</span></p>
          </article>
        </div>
      </section>}

      {isHome && <section className="signup">
        <p className="eyebrow">PRIVATE CLIENT LIST</p>
        <h2>First access.<br /><em>No restocks.</em></h2>
        <form onSubmit={joinNewsletter}>
          <label className="srOnly" htmlFor="email">Email address</label>
          <input id="email" type="email" placeholder="YOUR EMAIL" value={newsletterEmail} onChange={event => setNewsletterEmail(event.target.value)} required />
          <button type="submit" disabled={newsletterBusy}>{newsletterBusy ? "JOINING…" : "JOIN THE LIST →"}</button>
          {newsletterMessage && <small className="newsletterMessage" role="status">{newsletterMessage}</small>}
        </form>
      </section>}

      {cartOpen && <div className="cartOverlay" onClick={() => setCartOpen(false)}>
        <aside className="cartDrawer" role="dialog" aria-modal="true" aria-label="Shopping bag" onClick={event => event.stopPropagation()}>
          <div className="cartDrawerHead"><div><p>YOUR BAG</p><h2>{cart} {cart === 1 ? "piece" : "pieces"}</h2></div><button onClick={() => setCartOpen(false)} aria-label="Close shopping bag">CLOSE</button></div>
          <div className="cartLines">
            {cartLines.map(product => <article key={product.id}>
              <img src={product.image_url || siteImages.featured} alt="" loading="lazy" decoding="async" />
              <div><h3>{product.name}</h3><p>Quantity {product.quantity}</p><button onClick={() => removeFromBag(product.id)}>REMOVE</button></div>
              <strong>${(product.price * product.quantity).toLocaleString()}</strong>
            </article>)}
          </div>
          <div className="cartTotal"><span>Merchandise subtotal</span><strong>${cartTotal.toLocaleString()}</strong></div>
          <p className="cartNote">{freeShipping ? "✓ Free standard shipping applied. Taxes are calculated at checkout." : cart === 0 ? "Free standard shipping on merchandise totals over $100." : "Shipping and taxes are calculated at checkout. Free standard shipping on merchandise totals over $100."}</p>
          {checkoutError && <p className="cartError">{checkoutError}</p>}
          <div className="cartActions"><button className="continueShopping" onClick={() => setCartOpen(false)}>CONTINUE SHOPPING</button><button className="cartCheckout" onClick={startCheckout} disabled={checkoutBusy || cart < 1 || !checkoutEnabled}>{checkoutBusy ? "CHECKING OUT…" : checkoutEnabled ? "SECURE CHECKOUT →" : "CHECKOUT COMING SOON"}</button></div>
        </aside>
      </div>}

      {cart > 0 && <div className="checkoutBar">
        <div><b>{cart} {cart === 1 ? "PIECE" : "PIECES"} · ${cartTotal.toLocaleString()}</b>{checkoutError && <span>{checkoutError}</span>}</div>
        <div className="checkoutBarActions"><button onClick={() => setCartOpen(true)}>VIEW BAG</button><button onClick={startCheckout} disabled={checkoutBusy || !checkoutEnabled}>{checkoutBusy ? "PROCESSING…" : checkoutEnabled ? "SECURE CHECKOUT →" : "CHECKOUT COMING SOON"}</button></div>
      </div>}

      <footer>
        <Logo />
        <p>Fire without compromise.<br />Sterling silver jewelry. Custom gold by request.</p>
        <div className="footerLinks"><Link href="/shop">SHOP</Link><Link href="/custom">CUSTOM</Link><a href="mailto:hello@jewelrydept.co">CONTACT</a></div>
        <div className="footerPolicies"><Link href="/faq">FAQ</Link><Link href="/policies/shipping">SHIPPING</Link><Link href="/policies/returns">RETURNS</Link><Link href="/policies/privacy">PRIVACY</Link><Link href="/policies/terms">TERMS</Link></div>
        <small>© 2026 JEWELRY DEPT. · ALL RIGHTS RESERVED</small>
      </footer>
    </main>
  );
}

function Logo() {
  return (
    <Link className="wordmark" href="/" aria-label="Jewelry Dept. home">
      <img src="/images/jewelry-dept-shopify-logo-transparent.png" alt="Jewelry Dept." />
    </Link>
  );
}
