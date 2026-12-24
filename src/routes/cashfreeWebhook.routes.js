const express = require('express');
const router = express.Router();
const asyncHandler = require('../utils/asyncHandler');
const webhook = require('../services/cashfreeWebhook.service');

/**
 * @swagger
 * /webhooks/cashfree:
 *   post:
 *     summary: Cashfree webhook (PAYMENT_SUCCESS_WEBHOOK, PAYMENT_FAILED_WEBHOOK, REFUND_STATUS_WEBHOOK) - settles AI credit packs, ad invoices and franchise invoices once each, and confirms AI credit refunds
 *     description: No login. Signed by Cashfree - x-webhook-signature is base64(HMAC-SHA256(x-webhook-timestamp + raw body)) with CASHFREE_WEBHOOK_SECRET. A repeated event (x-webhook-idempotency-key, when sent) is answered 200 and not applied again.
 *     tags: [Payments]
 *     responses:
 *       200: { description: Received }
 *       400: { description: Bad signature }
 *       503: { description: CASHFREE_WEBHOOK_SECRET is not set }
 */
router.post(
  '/',
  asyncHandler(async (req, res) => {
    const r = await webhook.handle(req.rawBody, req.get('x-webhook-signature'), req.get('x-webhook-timestamp'), req.get('x-webhook-idempotency-key'));
    res.status(r.status).json({ success: r.status === 200, outcome: r.outcome });
  })
);

module.exports = router;
