-- Cashfree (second payment gateway, alongside Razorpay) and a combined
-- bank-transfer + UPI + QR payment option both needed a gateway value that
-- didn't exist yet on ai_credit_purchases.
ALTER TABLE ai_credit_purchases DROP CONSTRAINT IF EXISTS ai_credit_purchases_gateway_check;
ALTER TABLE ai_credit_purchases ADD CONSTRAINT ai_credit_purchases_gateway_check
  CHECK (gateway IN ('razorpay', 'cashfree', 'manual', 'bank', 'upi', 'bank_upi'));
