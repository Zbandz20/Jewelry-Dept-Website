import { ensureFulfillmentTables, getSql, isAdmin } from "@/lib/admin";
import { escapeHtml, sendTransactionalEmail } from "@/lib/email";
import { isSameOriginAdminRequest } from "@/lib/admin-origin";

const shippoHeaders = () => ({
  Authorization: `ShippoToken ${process.env.SHIPPO_API_TOKEN || ""}`,
  "Content-Type": "application/json",
  "SHIPPO-API-VERSION": "2018-02-08",
});

function httpsUrl(value: unknown) {
  try { return typeof value === "string" && new URL(value).protocol === "https:" ? value : ""; }
  catch { return ""; }
}

export async function POST(request: Request) {
  if (!isSameOriginAdminRequest(request)) return Response.json({ error: "Invalid request origin." }, { status: 403 });
  if (!(await isAdmin())) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => null);
  const orderId = Number(body?.orderId);
  if (!Number.isSafeInteger(orderId) || orderId < 1 || orderId > 2_147_483_647 || !["quote", "purchase"].includes(body?.action)) {
    return Response.json({ error: "Choose a valid order and shipping action." }, { status: 400 });
  }
  await ensureFulfillmentTables();
  const sql = getSql();
  const [order] = await sql`SELECT * FROM jd_orders WHERE id = ${orderId} LIMIT 1`;
  if (!order) return Response.json({ error: "Order not found." }, { status: 404 });
  if (order.test_order) {
    return Response.json({ error: "Test orders can never create or purchase shipping labels." }, { status: 409 });
  }
  if (order.fulfillment_hold || !["clear", "approved"].includes(order.fraud_review_status)) {
    return Response.json({ error: "This order is on a fraud-review hold. Approve it in Orders before creating a shipping label." }, { status: 409 });
  }
  if (order.label_url && !["cancelled", "refunded", "disputed", "fraud_rejected"].includes(order.status)) {
    return Response.json({ alreadyPurchased: true, labelUrl: order.label_url, trackingNumber: order.tracking_number || "" });
  }
  if (!["paid", "ready_to_ship"].includes(order.status)) return Response.json({ error: "Only eligible paid orders can create shipping labels." }, { status: 409 });
  if (order.shippo_purchase_state) {
    return Response.json({ error: "A label purchase is already being processed or needs review. Check Shippo before taking any further action." }, { status: 409 });
  }
  const shippoToken = process.env.SHIPPO_API_TOKEN || "";
  if (!shippoToken || shippoToken.startsWith("shippo_test_")) return Response.json({ error: "Connect a live Shippo account before creating customer labels." }, { status: 400 });

  if (body.action === "quote") {
    const shipping = order.shipping_address || {};
    const destination = shipping.address || shipping;
    if (!destination?.line1 || !destination?.postal_code) return Response.json({ error: "This order does not have a complete shipping address." }, { status: 400 });
    const requiredOrigin = ["SHIP_FROM_NAME", "SHIP_FROM_STREET1", "SHIP_FROM_CITY", "SHIP_FROM_STATE", "SHIP_FROM_ZIP"];
    if (requiredOrigin.some(key => !process.env[key])) return Response.json({ error: "Your return address must be added before labels can be created." }, { status: 400 });
    const shipmentResponse = await fetch("https://api.goshippo.com/shipments", {
      method: "POST", headers: shippoHeaders(), body: JSON.stringify({
        address_from: { name: process.env.SHIP_FROM_NAME, company: process.env.SHIP_FROM_COMPANY || "Jewelry Dept.", street1: process.env.SHIP_FROM_STREET1, street2: process.env.SHIP_FROM_STREET2 || "", city: process.env.SHIP_FROM_CITY, state: process.env.SHIP_FROM_STATE, zip: process.env.SHIP_FROM_ZIP, country: process.env.SHIP_FROM_COUNTRY || "US", phone: process.env.SHIP_FROM_PHONE || "", email: process.env.SHIP_FROM_EMAIL || "" },
        address_to: { name: shipping.name || order.customer_name, street1: destination.line1, street2: destination.line2 || "", city: destination.city, state: destination.state, zip: destination.postal_code, country: destination.country || "US", email: order.customer_email },
        parcels: [{ length: process.env.SHIP_PARCEL_LENGTH || "8", width: process.env.SHIP_PARCEL_WIDTH || "6", height: process.env.SHIP_PARCEL_HEIGHT || "3", distance_unit: "in", weight: process.env.SHIP_PARCEL_WEIGHT_OZ || "16", mass_unit: "oz" }],
        async: false,
      }), signal: AbortSignal.timeout(12_000),
    }).catch(() => null);
    const shipment = await shipmentResponse?.json().catch(() => null);
    const rates = Array.isArray(shipment?.rates) ? shipment.rates.filter((rate: { amount?: string; object_id?: string; test?: boolean }) =>
      rate && typeof rate.object_id === "string" && rate.object_id.length > 0 && rate.object_id.length <= 128
      && Number.isFinite(Number(rate.amount)) && Number(rate.amount) > 0 && rate.test !== true) : [];
    rates.sort((a: { amount: string }, b: { amount: string }) => Number(a.amount) - Number(b.amount));
    const rate = rates[0];
    if (!shipmentResponse?.ok || shipment?.test === true || !rate) return Response.json({ error: "No live shipping rates were returned. Check the order address and Shippo account." }, { status: 502 });
    const saved = await sql`
      UPDATE jd_orders SET shippo_rate_id = ${rate.object_id}, shippo_rate_expires_at = NOW() + INTERVAL '15 minutes'
      WHERE id = ${orderId} AND test_order = FALSE AND fulfillment_hold = FALSE
        AND fraud_review_status IN ('clear', 'approved') AND status IN ('paid', 'ready_to_ship')
        AND label_url = '' AND shippo_purchase_state = ''
      RETURNING id
    `;
    if (!saved.length) return Response.json({ error: "This order is no longer available for a new label quote." }, { status: 409 });
    return Response.json({ rateId: rate.object_id, amount: rate.amount, provider: rate.provider, service: rate.servicelevel?.name || "shipping" });
  }

  if (body.action === "purchase") {
    const rateId = typeof body.rateId === "string" ? body.rateId : "";
    if (!rateId || rateId.length > 128) return Response.json({ error: "Choose a shipping rate first." }, { status: 400 });
    const claimed = await sql`
      UPDATE jd_orders SET shippo_purchase_state = 'purchasing', shippo_purchase_started_at = NOW()
      WHERE id = ${orderId} AND test_order = FALSE AND fulfillment_hold = FALSE
        AND fraud_review_status IN ('clear', 'approved') AND status IN ('paid', 'ready_to_ship')
        AND label_url = '' AND shippo_purchase_state = ''
        AND shippo_rate_id = ${rateId} AND shippo_rate_expires_at > NOW()
      RETURNING id
    `;
    if (!claimed.length) return Response.json({ error: "This quote has expired, the order is on hold, or a label purchase was already started. Check the order before trying again." }, { status: 409 });
    // Once the provider request is attempted, never automatically buy again: a timeout may still have charged.
    const transactionResponse = await fetch("https://api.goshippo.com/transactions", {
      method: "POST", headers: shippoHeaders(), signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({ rate: rateId, async: false, label_file_type: "PDF_4x6", metadata: `Jewelry Dept. order ${orderId}` }),
    }).catch(() => null);
    const transaction = await transactionResponse?.json().catch(() => null);
    const transactionId = typeof transaction?.object_id === "string" ? transaction.object_id : "";
    const labelUrl = httpsUrl(transaction?.label_url);
    if (!transactionResponse?.ok || transaction?.status !== "SUCCESS" || transaction?.test === true || !labelUrl) {
      await sql`UPDATE jd_orders SET shippo_purchase_state = 'needs_review', shippo_transaction_id = ${transactionId}
        WHERE id = ${orderId} AND shippo_purchase_state = 'purchasing'`;
      return Response.json({ error: "Shippo could not confirm this purchase. Check the order in Shippo; another purchase is blocked to prevent a duplicate charge." }, { status: 502 });
    }
    const trackingNumber = typeof transaction.tracking_number === "string" ? transaction.tracking_number : "";
    const trackingUrl = httpsUrl(transaction.tracking_url_provider);
    const [updated] = await sql`
      UPDATE jd_orders SET label_url = ${labelUrl}, tracking_number = ${trackingNumber}, tracking_url = ${trackingUrl},
        shippo_purchase_state = 'purchased', shippo_transaction_id = ${transactionId},
        status = CASE WHEN fulfillment_hold = FALSE AND fraud_review_status IN ('clear', 'approved')
          AND status IN ('paid', 'ready_to_ship') THEN 'ready_to_ship' ELSE status END
      WHERE id = ${orderId} AND shippo_purchase_state = 'purchasing'
      RETURNING status, fulfillment_hold
    `;
    if (!updated || updated.fulfillment_hold || updated.status !== "ready_to_ship") {
      return Response.json({ error: "A label may have been created, but fulfillment changed during purchase. Do not ship. Review the order and its label in Shippo." }, { status: 409 });
    }
    if (order.customer_email) {
      const trackingAction = trackingUrl
        ? `<p><a href="${escapeHtml(trackingUrl)}" style="display:inline-block;padding:13px 18px;background:#287fad;color:#fff;text-decoration:none">TRACK YOUR ORDER</a></p>`
        : "";
      await sendTransactionalEmail({
        to: String(order.customer_email),
        subject: `Jewelry Dept. order #${orderId} is ready to ship`,
        html: `<div style="font-family:Arial,sans-serif;color:#111"><p style="letter-spacing:.12em">JEWELRY DEPT.</p><h1>Your tracking is ready.</h1><p>Your order #${orderId} has been prepared for shipment.</p><p>Tracking number: <strong>${escapeHtml(trackingNumber || "Pending carrier scan")}</strong></p>${trackingAction}<p>Carrier scans can take several hours to appear.</p></div>`,
      }).then(result => { if (!result.sent) console.warn("Shipping tracking email was not sent."); })
        .catch(() => console.warn("Shipping tracking email was not sent."));
    }
    return Response.json({ labelUrl, trackingNumber });
  }
  return Response.json({ error: "Unknown shipping action." }, { status: 400 });
}
