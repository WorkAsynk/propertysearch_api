-- ar_mandate_complete_link's destination (/m/:id on the website): a WhatsApp
-- seller who chose Exclusive Mandate enters their minimum/maximum price
-- here, with no app account and no OTP (see chatIntake.service.js's
-- handleMandateOfferReply - interest-only by design; staff create the real
-- OTP-verified mandate when they review the listing).
ALTER TABLE chat_listing_submissions ADD COLUMN mandate_price_min NUMERIC(14, 2);
ALTER TABLE chat_listing_submissions ADD COLUMN mandate_price_max NUMERIC(14, 2);
ALTER TABLE chat_listing_submissions ADD COLUMN mandate_range_submitted_at TIMESTAMPTZ;
