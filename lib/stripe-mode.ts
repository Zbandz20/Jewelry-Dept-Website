export function isLiveStripeKey(key: string | undefined): key is string {
  return Boolean(key && (key.startsWith("sk_live_") || key.startsWith("rk_live_")));
}

export function hasLiveStripeConfiguration() {
  const signingSecret = process.env.STRIPE_WEBHOOK_SECRET;
  return isLiveStripeKey(process.env.STRIPE_SECRET_KEY)
    && Boolean(signingSecret?.startsWith("whsec_") && signingSecret !== process.env.STRIPE_TEST_WEBHOOK_SECRET);
}
