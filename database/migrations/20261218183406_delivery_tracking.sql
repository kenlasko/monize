-- Delivery tracking tables (docs/specs/delivery-tracking.md section 3):
-- `deliveries`, one package of one transaction with its furthest status; and
-- `delivery_events`, one observation of a status at a time, read from a stored
-- email or entered by a person. Plus `email_receipts.delivery_scanned_at`,
-- set when the delivery pass has read the email.
--
-- A delivery never moves money and never changes a transaction: it is a record
-- beside one, and dies with it (ON DELETE CASCADE). Deleting the stored email
-- keeps the event (ON DELETE SET NULL).
--
-- The CHECK value lists are the constants in
-- backend/src/deliveries/delivery-status.ts; delivery-status.contract.spec.ts
-- compares them with database/schema.sql in both directions.
--
-- Both tables are in the Direct RLS bucket (`user_id`, owner only), so each
-- ships the uniform policy and its own ENABLE here, and joins `direct_tables`
-- in database/schema.sql.
--
-- Expand only: two new tables nothing earlier reads, and a nullable column with
-- a partial index on email_receipts. The email_receipts updated_at trigger is
-- replaced by one that does not fire on a write of delivery_scanned_at, so the
-- delivery pass's scan mark leaves updated_at alone; the previous release
-- never writes that column, so its writes stamp updated_at as before.

CREATE TABLE IF NOT EXISTS deliveries (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    transaction_id UUID NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
    tracking_number VARCHAR(60),
    carrier VARCHAR(40),
    status VARCHAR(20) NOT NULL,
    status_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_deliveries_transaction_tracking
        UNIQUE NULLS NOT DISTINCT (transaction_id, tracking_number),
    CONSTRAINT chk_deliveries_status
        CHECK (status IN ('order_received', 'ready_to_ship', 'picked_up',
                          'in_transit', 'out_for_delivery', 'delivered'))
);

-- A transaction's own deliveries are served by
-- uq_deliveries_transaction_tracking, which leads with transaction_id.
CREATE INDEX IF NOT EXISTS idx_deliveries_user ON deliveries(user_id);

DROP TRIGGER IF EXISTS update_deliveries_updated_at ON deliveries;
CREATE TRIGGER update_deliveries_updated_at
  BEFORE UPDATE ON deliveries
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TABLE IF NOT EXISTS delivery_events (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    delivery_id UUID REFERENCES deliveries(id) ON DELETE CASCADE,
    email_receipt_id UUID REFERENCES email_receipts(id) ON DELETE SET NULL,
    status VARCHAR(20) NOT NULL,
    occurred_at TIMESTAMPTZ NOT NULL,
    source VARCHAR(10) NOT NULL,
    detected_by VARCHAR(10) NOT NULL,
    match_kind VARCHAR(20),
    tracking_number VARCHAR(60),
    carrier VARCHAR(40),
    dismissed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_delivery_events_status
        CHECK (status IN ('order_received', 'ready_to_ship', 'picked_up',
                          'in_transit', 'out_for_delivery', 'delivered')),
    CONSTRAINT chk_delivery_events_source
        CHECK (source IN ('email', 'manual')),
    CONSTRAINT chk_delivery_events_detected_by
        CHECK (detected_by IN ('rules', 'ai', 'manual')),
    CONSTRAINT chk_delivery_events_match_kind
        CHECK (match_kind IS NULL
               OR match_kind IN ('tracking', 'receipt', 'reference',
                                 'payee_domain', 'manual')),
    CONSTRAINT chk_delivery_events_manual_has_delivery
        CHECK (source = 'email' OR delivery_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_delivery_events_delivery
    ON delivery_events(delivery_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_delivery_events_email_receipt
    ON delivery_events(email_receipt_id) WHERE email_receipt_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_delivery_events_unmatched
    ON delivery_events(user_id, occurred_at)
    WHERE delivery_id IS NULL AND dismissed_at IS NULL;

ALTER TABLE deliveries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS deliveries_isolation ON deliveries;
CREATE POLICY deliveries_isolation ON deliveries
    USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()))
    WITH CHECK (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

ALTER TABLE delivery_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS delivery_events_isolation ON delivery_events;
CREATE POLICY delivery_events_isolation ON delivery_events
    USING (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()))
    WITH CHECK (user_id = (SELECT app_current_user_id()) OR (SELECT app_bypass_rls()));

ALTER TABLE email_receipts ADD COLUMN IF NOT EXISTS delivery_scanned_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_email_receipts_delivery_scan
    ON email_receipts(mailbox_id, received_at)
    WHERE delivery_scanned_at IS NULL AND status <> 'skipped';

-- Bulk reprocessing takes each email once by `updated_at < since`, and a
-- profile's reprocess count treats an email updated after the profile as read
-- by it (email-receipts.service.ts, email-receipt-parsers.service.ts): the
-- scan mark is not a change to the receipt and must not move either. The only
-- writer of delivery_scanned_at (markDeliveryScanned) sets that column alone.
DROP TRIGGER IF EXISTS update_email_receipts_updated_at ON email_receipts;
CREATE TRIGGER update_email_receipts_updated_at BEFORE UPDATE ON email_receipts FOR EACH ROW
    WHEN (OLD.delivery_scanned_at IS NOT DISTINCT FROM NEW.delivery_scanned_at)
    EXECUTE FUNCTION update_updated_at_column();
