-- Deleting an order must not be blocked by its payment notification ledger.
-- Keep the payment events (idempotency records) but detach them from the
-- deleted order, mirroring what the admin delete action does before deleting.

DO $$
DECLARE
  v_constraint text;
BEGIN
  SELECT conname INTO v_constraint
  FROM pg_constraint
  WHERE conrelid = 'commerce.payment_events'::regclass
    AND contype = 'f'
    AND conkey = ARRAY[
      (SELECT attnum FROM pg_attribute
       WHERE attrelid = 'commerce.payment_events'::regclass
         AND attname = 'order_id')
    ];

  IF v_constraint IS NOT NULL THEN
    EXECUTE format('ALTER TABLE commerce.payment_events DROP CONSTRAINT %I', v_constraint);
  END IF;
END $$;

ALTER TABLE commerce.payment_events
  ADD CONSTRAINT payment_events_order_id_fkey
  FOREIGN KEY (order_id) REFERENCES commerce.orders(id) ON DELETE SET NULL;
