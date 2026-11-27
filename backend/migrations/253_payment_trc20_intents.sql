-- Native mainnet USDT/TRC20 deposits. Do not delete/reuse amount slots even
-- after cancellation, expiry, fulfillment, or provider removal.
CREATE TABLE IF NOT EXISTS payment_trc20_intents (
 order_id BIGINT PRIMARY KEY REFERENCES payment_orders(id) ON DELETE RESTRICT,
 out_trade_no VARCHAR(64) NOT NULL UNIQUE,
 provider_instance_id VARCHAR(64) NOT NULL,
 address VARCHAR(34) NOT NULL,
 network VARCHAR(16) NOT NULL CHECK(network='TRC20'),
 contract VARCHAR(34) NOT NULL CHECK(contract='TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'),
 expected_units BIGINT NOT NULL CHECK(expected_units>0),
 base_amount NUMERIC(20,2) NOT NULL CHECK(base_amount>0),
 credit_amount NUMERIC(20,2) NOT NULL CHECK(credit_amount>0),
 created_at TIMESTAMPTZ NOT NULL,
 expires_at TIMESTAMPTZ NOT NULL CHECK(expires_at>created_at),
 state VARCHAR(16) NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','confirmed')),
 transaction_id VARCHAR(64),
 event_index INTEGER,
 paid_at TIMESTAMPTZ,
 CONSTRAINT payment_trc20_slot_permanent UNIQUE(address,network,contract,expected_units),
 CONSTRAINT payment_trc20_event_unique UNIQUE(network,transaction_id,event_index),
 CONSTRAINT payment_trc20_confirmation_complete CHECK (
   (state='pending' AND transaction_id IS NULL AND event_index IS NULL AND paid_at IS NULL) OR
   (state='confirmed' AND transaction_id IS NOT NULL AND event_index IS NOT NULL AND paid_at IS NOT NULL AND transaction_id ~ '^[0-9a-f]{64}$' AND event_index>=0 AND paid_at BETWEEN created_at AND expires_at)
 )
);
CREATE INDEX IF NOT EXISTS payment_trc20_reconcile_idx ON payment_trc20_intents(provider_instance_id,state,expires_at);
COMMENT ON TABLE payment_trc20_intents IS 'Permanent USDT exact-amount slots and verified solidified transfer events. Never truncate or recycle slots.';