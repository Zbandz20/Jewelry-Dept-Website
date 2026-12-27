import { createHash, randomBytes, scryptSync, timingSafeEqual } from "crypto";
import { cookies } from "next/headers";
import { neon } from "@neondatabase/serverless";

export function getSql() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not configured");
  return neon(process.env.DATABASE_URL);
}

let adminAuthTablePromise: Promise<void> | null = null;

async function ensureAdminAuthTable() {
  if (!adminAuthTablePromise) {
    const sql = getSql();
    adminAuthTablePromise = sql`
      CREATE TABLE IF NOT EXISTS jd_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `.then(() => undefined).catch((error) => {
      adminAuthTablePromise = null;
      throw error;
    });
  }
  return adminAuthTablePromise;
}

async function savedPasswordHash() {
  await ensureAdminAuthTable();
  const rows = await getSql()`SELECT value FROM jd_settings WHERE key = 'admin_password_hash' LIMIT 1`;
  return rows[0]?.value ? String(rows[0].value) : "";
}

function passwordMatches(password: string, saved: string) {
  if (!password || password.length > 512) return false;
  if (!saved) {
    const original = Buffer.from(process.env.ADMIN_PASSWORD || "");
    const attempt = Buffer.from(password);
    return original.length > 0 && attempt.length === original.length && timingSafeEqual(attempt, original);
  }
  const [salt, expected] = saved.split(":");
  if (!salt || !expected) return false;
  const actual = scryptSync(password, salt, 64).toString("hex");
  return actual.length === expected.length && timingSafeEqual(Buffer.from(actual), Buffer.from(expected));
}

export async function verifyAdminPassword(password: string) {
  return passwordMatches(password, await savedPasswordHash());
}

function encodePassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
}

function hashRecoveryAnswer(answer: string, salt: string) {
  return scryptSync(answer.trim().toLocaleLowerCase(), salt, 64).toString("hex");
}

export async function setRecoveryQuestion(question: string, answer: string) {
  await ensureAdminAuthTable();
  const salt = randomBytes(16).toString("hex");
  const answerHash = `${salt}:${hashRecoveryAnswer(answer, salt)}`;
  const sql = getSql();
  await sql`
    INSERT INTO jd_settings (key, value, updated_at) VALUES
      ('admin_security_question', ${question.trim()}, NOW()),
      ('admin_security_answer_hash', ${answerHash}, NOW())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
  `;
}

export async function getRecoveryQuestion() {
  await ensureAdminAuthTable();
  const rows = await getSql()`SELECT value FROM jd_settings WHERE key = 'admin_security_question' LIMIT 1`;
  return rows[0]?.value ? String(rows[0].value) : "";
}

export async function getCheckoutEnabled() {
  await ensureAdminAuthTable();
  const rows = await getSql()`SELECT value FROM jd_settings WHERE key = 'checkout_enabled' LIMIT 1`;
  return rows[0]?.value === "true";
}

export async function setCheckoutEnabled(enabled: boolean) {
  await ensureAdminAuthTable();
  await getSql()`INSERT INTO jd_settings (key, value, updated_at) VALUES ('checkout_enabled', ${enabled ? "true" : "false"}, NOW()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`;
}

export async function verifyRecoveryAnswer(answer: string) {
  await ensureAdminAuthTable();
  const rows = await getSql()`SELECT value FROM jd_settings WHERE key = 'admin_security_answer_hash' LIMIT 1`;
  const saved = rows[0]?.value ? String(rows[0].value) : "";
  const [salt, expected] = saved.split(":");
  if (!salt || !expected) return false;
  const actual = hashRecoveryAnswer(answer, salt);
  return actual.length === expected.length && timingSafeEqual(Buffer.from(actual), Buffer.from(expected));
}

const sessionCookie = "jd_admin";
export const adminSessionMaxAge = 12 * 60 * 60;
function opaqueToken() { return randomBytes(32).toString("hex"); }
function tokenDigest(token: string) { return createHash("sha256").update(token).digest("hex"); }
function validOpaqueToken(token: string) { return /^[a-f0-9]{64}$/.test(token); }
let sessionTables: Promise<void> | null = null;

async function ensureSessionTables() {
  await ensureAdminTables();
  if (!sessionTables) {
    const sql = getSql();
    sessionTables = sql.transaction([
      sql`SELECT pg_advisory_xact_lock(7302642)`,
      sql`CREATE TABLE IF NOT EXISTS jd_admin_sessions (
        token_hash TEXT PRIMARY KEY, credential_revision TEXT NOT NULL,
        expires_at TIMESTAMPTZ NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
      sql`CREATE INDEX IF NOT EXISTS jd_admin_sessions_expiry_idx ON jd_admin_sessions(expires_at)`,
      sql`ALTER TABLE jd_password_resets ADD COLUMN IF NOT EXISTS credential_revision TEXT`,
      sql`INSERT INTO jd_settings (key, value) VALUES ('admin_credential_revision', ${opaqueToken()}) ON CONFLICT (key) DO NOTHING`,
    ]).then(() => undefined).catch(error => {
      sessionTables = null;
      throw error;
    });
  }
  return sessionTables;
}

async function verifyPasswordRevision(password: string) {
  await ensureSessionTables();
  const [row] = await getSql()`SELECT revision.value AS revision, credential.value AS password_hash
    FROM jd_settings AS revision LEFT JOIN jd_settings AS credential ON credential.key = 'admin_password_hash'
    WHERE revision.key = 'admin_credential_revision'`;
  return row?.revision && passwordMatches(password, String(row.password_hash || "")) ? String(row.revision) : null;
}

export async function startAdminSession(password: string) {
  if (!process.env.ADMIN_PASSWORD) return null;
  const revision = await verifyPasswordRevision(password);
  if (!revision) return null;
  const token = opaqueToken();
  const rows = await getSql()`
    WITH cleaned AS (DELETE FROM jd_admin_sessions WHERE expires_at <= NOW())
    INSERT INTO jd_admin_sessions (token_hash, credential_revision, expires_at)
    SELECT ${tokenDigest(token)}, value, NOW() + (${adminSessionMaxAge} * INTERVAL '1 second')
    FROM jd_settings WHERE key = 'admin_credential_revision' AND value = ${revision}
    RETURNING token_hash
  `;
  return rows.length === 1 ? token : null;
}

export async function revokeAdminSession() {
  const token = (await cookies()).get(sessionCookie)?.value || "";
  if (!validOpaqueToken(token)) return;
  await ensureSessionTables();
  await getSql()`DELETE FROM jd_admin_sessions WHERE token_hash = ${tokenDigest(token)}`;
}

export async function isAdmin() {
  if (!process.env.ADMIN_PASSWORD) return false;
  const token = (await cookies()).get(sessionCookie)?.value || "";
  if (!validOpaqueToken(token)) return false;
  await ensureSessionTables();
  const rows = await getSql()`SELECT 1 FROM jd_admin_sessions AS s JOIN jd_settings AS version
    ON version.key = 'admin_credential_revision' AND version.value = s.credential_revision
    WHERE s.token_hash = ${tokenDigest(token)} AND s.expires_at > NOW() LIMIT 1`;
  return rows.length === 1;
}

export async function changeAdminPassword(currentPassword: string, newPassword: string) {
  const revision = await verifyPasswordRevision(currentPassword);
  if (!revision) return false;
  const rows = await getSql()`
    WITH changed AS (
      UPDATE jd_settings SET value = ${opaqueToken()}, updated_at = NOW()
      WHERE key = 'admin_credential_revision' AND value = ${revision} RETURNING key
    )
    INSERT INTO jd_settings (key, value, updated_at)
    SELECT 'admin_password_hash', ${encodePassword(newPassword)}, NOW() FROM changed
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
    RETURNING key
  `;
  return rows.length === 1;
}

export async function issuePasswordReset() {
  await ensureSessionTables();
  const token = opaqueToken();
  await getSql()`
    WITH cleaned AS (DELETE FROM jd_password_resets WHERE expires_at <= NOW() OR used_at IS NOT NULL)
    INSERT INTO jd_password_resets (token_hash, expires_at, credential_revision)
    SELECT ${tokenDigest(token)}, NOW() + INTERVAL '30 minutes', value
    FROM jd_settings WHERE key = 'admin_credential_revision'
  `;
  return token;
}

export async function cancelPasswordReset(token: string) {
  if (!validOpaqueToken(token)) return;
  await ensureSessionTables();
  await getSql()`DELETE FROM jd_password_resets WHERE token_hash = ${tokenDigest(token)}`;
}

export async function consumePasswordReset(token: string, newPassword: string) {
  if (!validOpaqueToken(token)) return false;
  await ensureSessionTables();
  const rows = await getSql()`
    WITH claimed AS (
      UPDATE jd_password_resets SET used_at = NOW()
      WHERE token_hash = ${tokenDigest(token)} AND used_at IS NULL AND expires_at > NOW()
        AND credential_revision IS NOT NULL RETURNING credential_revision
    ), changed AS (
      UPDATE jd_settings SET value = ${opaqueToken()}, updated_at = NOW()
      WHERE key = 'admin_credential_revision' AND value = (SELECT credential_revision FROM claimed)
      RETURNING key
    )
    INSERT INTO jd_settings (key, value, updated_at)
    SELECT 'admin_password_hash', ${encodePassword(newPassword)}, NOW() FROM changed
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
    RETURNING key
  `;
  return rows.length === 1;
}

let adminTablesPromise: Promise<void> | null = null;

async function initializeAdminTables() {
  const sql = getSql();
  await ensureAdminAuthTable();
  const schemaVersion = "2026-10-13-2";
  const currentVersion = await sql`SELECT value FROM jd_settings WHERE key = 'schema_version' LIMIT 1`;
  if (currentVersion[0]?.value === schemaVersion) return;

  await sql`
    CREATE TABLE IF NOT EXISTS jd_products (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      sku TEXT NOT NULL DEFAULT '',
      price NUMERIC(12,2) NOT NULL DEFAULT 0,
      inventory INTEGER NOT NULL DEFAULT 0,
      active BOOLEAN NOT NULL DEFAULT TRUE,
      image_url TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`ALTER TABLE jd_products ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT ''`;
  await sql`
    CREATE TABLE IF NOT EXISTS jd_orders (
      id SERIAL PRIMARY KEY,
      customer_name TEXT NOT NULL DEFAULT 'Online customer',
      customer_email TEXT NOT NULL DEFAULT '',
      total NUMERIC(12,2) NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'new',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`ALTER TABLE jd_orders ADD COLUMN IF NOT EXISTS stripe_session_id TEXT`;
  await sql`ALTER TABLE jd_orders ADD COLUMN IF NOT EXISTS shipping_address JSONB`;
  await sql`ALTER TABLE jd_orders ADD COLUMN IF NOT EXISTS billing_address JSONB`;
  await sql`ALTER TABLE jd_orders ADD COLUMN IF NOT EXISTS address_match_status TEXT NOT NULL DEFAULT 'not_checked'`;
  await sql`ALTER TABLE jd_orders ADD COLUMN IF NOT EXISTS test_order BOOLEAN NOT NULL DEFAULT FALSE`;
  await sql`ALTER TABLE jd_orders ADD COLUMN IF NOT EXISTS label_url TEXT NOT NULL DEFAULT ''`;
  await sql`ALTER TABLE jd_orders ADD COLUMN IF NOT EXISTS tracking_number TEXT NOT NULL DEFAULT ''`;
  await sql`ALTER TABLE jd_orders ADD COLUMN IF NOT EXISTS tracking_url TEXT NOT NULL DEFAULT ''`;
  await sql`ALTER TABLE jd_orders ADD COLUMN IF NOT EXISTS stripe_payment_intent_id TEXT NOT NULL DEFAULT ''`;
  await sql`ALTER TABLE jd_orders ADD COLUMN IF NOT EXISTS stripe_charge_id TEXT NOT NULL DEFAULT ''`;
  await sql`ALTER TABLE jd_orders ADD COLUMN IF NOT EXISTS fraud_risk_level TEXT NOT NULL DEFAULT 'not_assessed'`;
  await sql`ALTER TABLE jd_orders ADD COLUMN IF NOT EXISTS fraud_risk_score INTEGER`;
  await sql`ALTER TABLE jd_orders ADD COLUMN IF NOT EXISTS fraud_signals JSONB NOT NULL DEFAULT '[]'::jsonb`;
  await sql`ALTER TABLE jd_orders ADD COLUMN IF NOT EXISTS fraud_review_status TEXT NOT NULL DEFAULT 'clear'`;
  await sql`ALTER TABLE jd_orders ADD COLUMN IF NOT EXISTS fulfillment_hold BOOLEAN NOT NULL DEFAULT FALSE`;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS jd_orders_stripe_session_idx ON jd_orders(stripe_session_id) WHERE stripe_session_id IS NOT NULL`;
  await sql`CREATE INDEX IF NOT EXISTS jd_orders_stripe_charge_idx ON jd_orders(stripe_charge_id) WHERE stripe_charge_id <> ''`;
  await sql`CREATE INDEX IF NOT EXISTS jd_orders_fraud_review_idx ON jd_orders(fulfillment_hold, fraud_review_status)`;
  await sql`
    CREATE TABLE IF NOT EXISTS jd_checkout_reservations (
      id BIGSERIAL PRIMARY KEY,
      reservation_key TEXT NOT NULL UNIQUE,
      stripe_session_id TEXT UNIQUE,
      cart JSONB NOT NULL,
      status TEXT NOT NULL DEFAULT 'creating',
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`CREATE INDEX IF NOT EXISTS jd_checkout_reservations_status_expiry_idx ON jd_checkout_reservations(status, expires_at)`;
  await sql`
    CREATE TABLE IF NOT EXISTS jd_assets (
      id TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      data_url TEXT NOT NULL DEFAULT '',
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS jd_visits (
      id BIGSERIAL PRIMARY KEY,
      session_id TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`CREATE INDEX IF NOT EXISTS jd_visits_created_idx ON jd_visits(created_at)`;
  await sql`
    CREATE TABLE IF NOT EXISTS jd_events (
      id BIGSERIAL PRIMARY KEY,
      session_id TEXT NOT NULL,
      event_name TEXT NOT NULL,
      product_id INTEGER,
      path TEXT NOT NULL DEFAULT '/',
      amount NUMERIC(12,2),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`CREATE INDEX IF NOT EXISTS jd_events_created_idx ON jd_events(created_at)`;
  await sql`CREATE INDEX IF NOT EXISTS jd_events_name_created_idx ON jd_events(event_name, created_at)`;
  await sql`
    CREATE TABLE IF NOT EXISTS jd_subscribers (
      id BIGSERIAL PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS jd_recovery_attempts (
      id BIGSERIAL PRIMARY KEY,
      client_id TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`CREATE INDEX IF NOT EXISTS jd_recovery_attempts_client_created_idx ON jd_recovery_attempts(client_id, created_at)`;
  await sql`
    CREATE TABLE IF NOT EXISTS jd_password_resets (
      id BIGSERIAL PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TIMESTAMPTZ NOT NULL,
      used_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS jd_rate_limits (
      key TEXT PRIMARY KEY,
      window_start TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      hits INTEGER NOT NULL DEFAULT 1
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS jd_custom_requests (
      id SERIAL PRIMARY KEY,
      customer_name TEXT NOT NULL,
      customer_email TEXT NOT NULL,
      customer_phone TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL,
      karat TEXT NOT NULL,
      grams NUMERIC(12,2) NOT NULL,
      stone TEXT NOT NULL DEFAULT 'No stones',
      complexity TEXT NOT NULL,
      spot_price NUMERIC(12,2) NOT NULL,
      purity NUMERIC(8,6) NOT NULL,
      metal_cost NUMERIC(12,2) NOT NULL,
      metal_allowance NUMERIC(12,2) NOT NULL,
      craftsmanship NUMERIC(12,2) NOT NULL,
      estimated_total NUMERIC(12,2) NOT NULL,
      approved_total NUMERIC(12,2),
      status TEXT NOT NULL DEFAULT 'pending',
      approved_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  const [{ count }] = await sql`SELECT COUNT(*)::int AS count FROM jd_products`;
  if (Number(count) === 0) {
    await sql`
      INSERT INTO jd_products (name, sku, price, inventory, active) VALUES
      ('La Corona', 'JD-LC-12', 1450, 4, TRUE),
      ('La Cadena', 'JD-CD-10', 1290, 6, TRUE),
      ('Solitario', 'JD-SOL-2', 890, 8, TRUE),
      ('La Cruz', 'JD-CRUZ-14', 980, 3, TRUE)
    `;
  }
  await sql`
    UPDATE jd_products SET
      name = CASE name
        WHEN 'La Corona' THEN '12mm Cuban Chain'
        WHEN 'La Cadena' THEN '10mm Cuban Chain'
        WHEN 'Solitario' THEN '2ct Solitaire Ring'
        WHEN 'La Cruz' THEN 'Pavé Cross Pendant'
        ELSE name
      END,
      description = CASE name
        WHEN 'La Corona' THEN '12mm Cuban chain with hand-set stones.'
        WHEN 'La Cadena' THEN '10mm Cuban chain with hand-set stones.'
        WHEN 'Solitario' THEN '2ct round solitaire ring.'
        WHEN 'La Cruz' THEN 'Full pavé cross pendant.'
        ELSE description
      END,
      updated_at = NOW()
    WHERE name IN ('La Corona', 'La Cadena', 'Solitario', 'La Cruz')
  `;
  await sql`
    UPDATE jd_products SET description = CASE name
      WHEN '8mm 22-inch Cuban Chain & Bracelet Set' THEN 'Solid 925 sterling silver and moissanite 8mm Cuban chain with matching bracelet. Chain length: 22 inches.'
      WHEN '13mm Two-Tone Cuban Chain' THEN 'Solid 925 sterling silver and moissanite 13mm two-tone Cuban chain.'
      WHEN '13mm 22-inch Cuban Chain with KC Royals Pendant' THEN 'Solid 925 sterling silver and moissanite 13mm Cuban chain with custom KC Royals pendant. Chain length: 22 inches.'
      WHEN '10mm 22-inch Cuban Chain & Bracelet Set' THEN 'Solid 925 sterling silver and moissanite 10mm Cuban chain with matching bracelet. Chain length: 22 inches.'
      WHEN '3mm 22-inch Tennis Chain, Pendant & Bracelet Set' THEN 'Solid 925 sterling silver and moissanite 3mm tennis chain with pendant and matching bracelet. Chain length: 22 inches.'
      WHEN '3mm 22-inch Tennis Chain with Pendant' THEN 'Solid 925 sterling silver and moissanite 3mm tennis chain with pendant. Chain length: 22 inches.'
      WHEN '10mm Halo Earrings with 3ct Center Stone' THEN 'Solid 925 sterling silver and moissanite 10mm halo earrings with a 3-carat center stone.'
      ELSE description
    END, updated_at = NOW()
    WHERE name IN ('8mm 22-inch Cuban Chain & Bracelet Set', '13mm Two-Tone Cuban Chain', '13mm 22-inch Cuban Chain with KC Royals Pendant', '10mm 22-inch Cuban Chain & Bracelet Set', '3mm 22-inch Tennis Chain, Pendant & Bracelet Set', '3mm 22-inch Tennis Chain with Pendant', '10mm Halo Earrings with 3ct Center Stone')
  `;
  await sql`
    UPDATE jd_products
    SET description = name || ' crafted in solid 925 sterling silver and set with moissanite stones. Finished and inspected by Jewelry Dept.',
        updated_at = NOW()
    WHERE description = '' OR description LIKE 'Authentic % from Jewelry Dept.'
  `;
  await sql`
    INSERT INTO jd_assets (id, label, data_url) VALUES
    ('hero', 'Homepage hero', ''),
    ('featured', 'Featured Cuban chain', '')
    ON CONFLICT (id) DO NOTHING
  `;
  await sql`
    INSERT INTO jd_settings (key, value, updated_at)
    VALUES ('schema_version', ${schemaVersion}, NOW())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
  `;
}

export async function ensureAdminTables() {
  if (!adminTablesPromise) {
    adminTablesPromise = initializeAdminTables().catch((error) => {
      adminTablesPromise = null;
      throw error;
    });
  }

  return adminTablesPromise;
}

// Separate from the legacy catalog migration so this upgrade cannot reseed or rewrite listings.
let fulfillmentTables: Promise<void> | null = null;

export async function ensureFulfillmentTables() {
  await ensureAdminTables();
  if (!fulfillmentTables) {
    const sql = getSql();
    fulfillmentTables = sql.transaction([
      sql`SELECT pg_advisory_xact_lock(7302641)`,
      sql`ALTER TABLE jd_orders
        ADD COLUMN IF NOT EXISTS shippo_rate_id TEXT NOT NULL DEFAULT '',
        ADD COLUMN IF NOT EXISTS shippo_rate_expires_at TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS shippo_purchase_state TEXT NOT NULL DEFAULT '',
        ADD COLUMN IF NOT EXISTS shippo_purchase_started_at TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS shippo_transaction_id TEXT NOT NULL DEFAULT ''`,
      sql`CREATE TABLE IF NOT EXISTS jd_stripe_fraud_events (
        event_id TEXT PRIMARY KEY,
        order_id INTEGER NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`,
    ]).then(() => undefined).catch(error => {
      fulfillmentTables = null;
      throw error;
    });
  }
  return fulfillmentTables;
}
