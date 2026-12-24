const express = require('express');
const router = express.Router();
const asyncHandler = require('../utils/asyncHandler');
const webhook = require('../services/cashfreeWebhook.service');

// A plain GET/HEAD reachability check (some dashboards probe the URL before
// letting you save it) - answered 200 with no signature involved, since
// there's nothing to verify about a request that isn't the real webhook call.
router.get('/', (req, res) => res.status(200).json({ success: true }));
router.head('/', (req, res) => res.status(200).end());

/**
 * @swagger
 * /webhooks/cashfree:
 *   post:
 *     summary: Cashfree webhook (PAYMENT_SUCCESS_WEBHOOK, PAYMENT_FAILED_WEBHOOK, REFUND_STATUS_WEBHOOK) - settles AI credit packs, ad invoices and franchise invoices once each, and confirms AI credit refunds
 *     description: No login. Signed by Cashfree - x-webhook-signature is base64(HMAC-SHA256(x-webhook-timestamp + raw body)) using CASHFREE_SECRET_KEY (Cashfree signs with your Client Secret Key itself, not a separate webhook secret). A repeated event (x-webhook-idempotency-key, when sent) is answered 200 and not applied again.
 *     tags: [Payments]
 *     responses:
 *       200: { description: Received }
 *       400: { description: Bad signature }
 *       503: { description: CASHFREE_SECRET_KEY is not set }
 */
router.post(
  '/',
  asyncHandler(async (req, res) => {
    const r = await webhook.handle(req.rawBody, req.get('x-webhook-signature'), req.get('x-webhook-timestamp'), req.get('x-webhook-idempotency-key'));
    res.status(r.status).json({ success: r.status === 200, outcome: r.outcome });
  })
);

module.exports = router;
