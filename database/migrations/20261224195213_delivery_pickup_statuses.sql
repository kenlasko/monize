-- Pickup orders (docs/specs/pickup-orders.md sections 2 and 6): a delivery and
-- its events may be `ready_for_pickup` (the order waits at a store, a post
-- office or a locker) or `collected` (the person has it).
--
-- The value list is DELIVERY_STATUSES in
-- backend/src/deliveries/delivery-status.ts; delivery-status.contract.spec.ts
-- compares it with database/schema.sql in both directions.
--
-- Expand only: both CHECKs are widened, so every stored row passes and the
-- previous release keeps running: it never writes the new values. It ranks them
-- below the others, so a pod of it that adds an event to a pickup order during
-- a rolling update stores an older status until that order's next event
-- (docs/specs/pickup-orders.md section 6). No row is rewritten and no email is
-- read again.

ALTER TABLE deliveries
    DROP CONSTRAINT IF EXISTS chk_deliveries_status;
ALTER TABLE deliveries
    ADD CONSTRAINT chk_deliveries_status
    CHECK (status IN ('order_received', 'ready_to_ship', 'picked_up',
                      'in_transit', 'out_for_delivery', 'delivered',
                      'ready_for_pickup', 'collected'));

ALTER TABLE delivery_events
    DROP CONSTRAINT IF EXISTS chk_delivery_events_status;
ALTER TABLE delivery_events
    ADD CONSTRAINT chk_delivery_events_status
    CHECK (status IN ('order_received', 'ready_to_ship', 'picked_up',
                      'in_transit', 'out_for_delivery', 'delivered',
                      'ready_for_pickup', 'collected'));
