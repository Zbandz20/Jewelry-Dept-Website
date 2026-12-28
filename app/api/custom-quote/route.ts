import { ensureAdminTables, getSql } from "@/lib/admin";
import { escapeHtml, ownerEmail, sendTransactionalEmail } from "@/lib/email";
import { marketQuoteTimestamp } from "@/lib/metal-quotes";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

const TROY_OUNCE_GRAMS = 31.1034768;
const PURITY: Record<string, number> = { "10K": 10 / 24, "14K": 14 / 24, "18K": 18 / 24, "24K": 1 };
const CRAFT: Record<string, { label: string; perGram: number; minimum: number }> = {
  classic: { label: "Classic / simple", perGram: 35, minimum: 150 },
  detailed: { label: "Detailed custom", perGram: 55, minimum: 250 },
  pave: { label: "Pavé / stone intensive", perGram: 85, minimum: 400 },
};

type MetalSymbol = "XAU" | "XAG";

async function metalSpot(symbol: MetalSymbol) {
  const fallback = symbol === "XAU"
    ? Number(process.env.GOLD_PRICE_FALLBACK_USD_OZ || 2400)
    : Number(process.env.SILVER_PRICE_FALLBACK_USD_OZ || 30);
  const minimum = symbol === "XAU" ? 100 : 1;
  try {
    const response = await fetch(`https://api.gold-api.com/price/${symbol}`, { next: { revalidate: 300 } });
    if (!response.ok) throw new Error("market unavailable");
    const result = await response.json();
    const price = Number(result.price);
    if (!Number.isFinite(price) || price < minimum) throw new Error("invalid market price");
    const freshness = marketQuoteTimestamp(result.updatedAt, Date.now());
    return {
      symbol,
      price,
      pricePerGram: price / TROY_OUNCE_GRAMS,
      source: "Gold API",
      ...freshness,
    };
  } catch {
    return {
      symbol,
      price: fallback,
      pricePerGram: fallback / TROY_OUNCE_GRAMS,
      source: "Protected fallback",
      live: false,
      updatedAt: null,
    };
  }
}

function calculate(spot: number, karat: string, grams: number, complexity: string) {
  const purity = PURITY[karat];
  const craft = CRAFT[complexity];
  const pureGoldPerGram = spot / TROY_OUNCE_GRAMS;
  const metalCost = pureGoldPerGram * grams * purity;
  const metalAllowance = metalCost * 0.15;
  const craftsmanship = Math.max(craft.minimum, grams * craft.perGram);
  const estimate = Math.ceil((metalCost + metalAllowance + craftsmanship) / 5) * 5;
  return { purity, metalCost, metalAllowance, craftsmanship, estimate, craft };
}

export async function GET() {
  const [gold, silver] = await Promise.all([metalSpot("XAU"), metalSpot("XAG")]);
  return Response.json(
    {
      market: gold,
      metals: { gold, silver },
      purity: PURITY,
      craftsmanship: CRAFT,
      metalAllowancePercent: 15,
    },
    { headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300" } },
  );
}

export async function POST(request: Request) {
  const limit = await checkRateLimit(request, "custom-quote", 6, 60 * 60);
  if (!limit.allowed) return rateLimitResponse(limit.retryAfter);
  const body = await request.json();
  const name = String(body.name || "").trim().slice(0, 120);
  const email = String(body.email || "").trim().toLowerCase().slice(0, 180);
  const phone = String(body.phone || "").trim().slice(0, 40);
  const description = String(body.description || "").trim().slice(0, 2000);
  const karat = String(body.karat || "14K");
  const complexity = String(body.complexity || "detailed");
  const grams = Number(body.grams);
  const stone = String(body.stone || "No stones").slice(0, 80);
  if (!name || !email.includes("@") || !description) return Response.json({ error: "Name, email, and a piece description are required." }, { status: 400 });
  if (!PURITY[karat] || !CRAFT[complexity] || !Number.isFinite(grams) || grams < 1 || grams > 1000) return Response.json({ error: "Choose valid gold, weight, and craftsmanship options." }, { status: 400 });

  await ensureAdminTables();
  const market = await metalSpot("XAU");
  const quote = calculate(market.price, karat, grams, complexity);
  const [customRequest] = await getSql()`
    INSERT INTO jd_custom_requests
      (customer_name, customer_email, customer_phone, description, karat, grams, stone, complexity, spot_price, purity, metal_cost, metal_allowance, craftsmanship, estimated_total, status)
    VALUES
      (${name}, ${email}, ${phone}, ${description}, ${karat}, ${grams}, ${stone}, ${complexity}, ${market.price}, ${quote.purity}, ${quote.metalCost}, ${quote.metalAllowance}, ${quote.craftsmanship}, ${quote.estimate}, 'pending')
    RETURNING id, estimated_total, status, created_at
  `;
  const requestId = Number(customRequest.id);
  const estimate = Number(customRequest.estimated_total || 0).toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
  const notifications: Array<Promise<unknown>> = [
    sendTransactionalEmail({
      to: email,
      subject: `Jewelry Dept. custom request #${requestId} received`,
      html: `<div style="font-family:Arial,sans-serif;color:#111"><p style="letter-spacing:.12em">JEWELRY DEPT.</p><h1>Your custom request is under review.</h1><p>We received your request for a ${escapeHtml(karat)} piece using ${escapeHtml(stone)}. The preliminary estimate is <strong>${escapeHtml(estimate)}</strong>.</p><p>No payment was taken. Management must review the design and approve a final quote before payment is available.</p><p>Request number: <strong>#${requestId}</strong></p></div>`,
    }),
  ];
  const admin = ownerEmail();
  if (admin) notifications.push(sendTransactionalEmail({
    to: admin,
    subject: `New Jewelry Dept. custom request #${requestId}`,
    html: `<div style="font-family:Arial,sans-serif;color:#111"><h1>New custom request #${requestId}</h1><p><strong>${escapeHtml(name)}</strong> · ${escapeHtml(email)} · ${escapeHtml(phone)}</p><p>${escapeHtml(karat)} · ${escapeHtml(String(grams))} grams · ${escapeHtml(stone)} · ${escapeHtml(complexity)}</p><p>${escapeHtml(description)}</p><p>Preliminary estimate: <strong>${escapeHtml(estimate)}</strong></p><p>Review it in the Jewelry Dept. management dashboard.</p></div>`,
  }));
  await Promise.allSettled(notifications);
  return Response.json({ request: customRequest, market, message: "Request received. No payment was taken. Jewelry Dept. will review and approve the final quote." });
}
