const crypto = require('crypto');
const pool = require('../config/db');
const { settleOrder, settleRefund } = require('./razorpayWebhook.service');

// Cashfree webhook (Dashboard -> Developers -> Webhooks, events
// PAYMENT_SUCCESS_WEBHOOK, PAYMENT_FAILED_WEBHOOK, REFUND_STATUS_WEBHOOK).
// Unlike Razorpay, Cashfree does not hand out a separate per-webhook secret -
// it signs with your Client SECRET KEY itself (the same one used to
// authenticate API calls): base64(HMAC-SHA256(timestamp + rawBody,
// CASHFREE_SECRET_KEY)). Settlement itself (AI credit packs, ad invoices,
// franchise invoices) is gateway-agnostic, so this reuses the exact same
// settleOrder/settleRefund that the Razorpay webhook uses - only the
// signature check and payload shape differ between the two gateways.

function signatureOk(rawBody, signature, timestamp) {
  const secret = process.env.CASHFREE_SECRET_KEY;
  if (!secret || !rawBody || !signature || !timestamp) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${timestamp}${rawBody}`).digest('base64');
  const a = Buffer.from(expected);
  const b = Buffer.from(String(signature));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const paise = (inr) => Math.round(Number(inr) * 100);

async function handle(rawBody, signature, timestamp, eventIdHeader) {
  if (!process.env.CASHFREE_SECRET_KEY) return { status: 503, outcome: 'not_configured' };
  if (!signatureOk(rawBody, signature, timestamp)) return { status: 400, outcome: 'bad_signature' };
  let body;
  try {
    body = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return { status: 400, outcome: 'bad_json' };
  }
  const type = String(body.type || '');
  const order = body.data?.order || {};
  const payment = body.data?.payment || {};
  const refund = body.data?.refund || {};
  const orderId = order.order_id || null;
  const paymentId = payment.cf_payment_id ? String(payment.cf_payment_id) : refund.cf_payment_id ? String(refund.cf_payment_id) : null;
  // Cashfree's amounts are rupees (unlike Razorpay's paise) - converted here so
  // settleOrder()'s paise-based amount check works the same for either gateway.
  const amount = payment.payment_amount != null ? paise(payment.payment_amount) : order.order_amount != null ? paise(order.order_amount) : null;
  const eventId = String(eventIdHeader || `${type}:${paymentId || orderId || crypto.randomUUID()}`).slice(0, 80);

  const fresh = (await pool.query(
    `INSERT INTO razorpay_webhook_events (event_id, event, order_id, payment_id, amount_paise, outcome) VALUES ($1, $2, $3, $4, $5, 'received') ON CONFLICT (event_id) DO NOTHING RETURNING event_id`,
    [eventId, type.slice(0, 60), orderId, paymentId, amount]
  )).rows[0];
  if (!fresh) return { status: 200, outcome: 'duplicate' };

  let outcome = 'ignored';
  let detail = null;
  try {
    if (type === 'PAYMENT_SUCCESS_WEBHOOK' && orderId) {
      [outcome, detail] = await settleOrder(orderId, paymentId, amount);
    } else if (type === 'REFUND_STATUS_WEBHOOK' && refund.cf_refund_id) {
      const processed = String(refund.refund_status || '').toUpperCase() === 'SUCCESS';
      [outcome, detail] = await settleRefund({ id: String(refund.cf_refund_id), status: refund.refund_status, error_description: refund.refund_status_description }, processed);
    } else if ((type === 'PAYMENT_FAILED_WEBHOOK' || type === 'PAYMENT_USER_DROPPED_WEBHOOK') && orderId) {
      // Either way, no payment went through - a dropped checkout is closed
      // out exactly like a declined one, not left sitting in 'created'
      // forever with nothing to show for it.
      const r = await pool.query(`UPDATE ai_credit_purchases SET status = 'failed' WHERE gateway_order_id = $1 AND status = 'created' RETURNING receipt_number`, [orderId]);
      outcome = r.rows[0] ? 'marked_failed' : 'ignored';
      detail = payment.payment_message ? String(payment.payment_message).slice(0, 200) : null;
    }
  } catch (err) {
    outcome = 'error';
    detail = err.message;
    console.error('[cashfree webhook]', type, orderId, err.message);
  }
  await pool.query('UPDATE razorpay_webhook_events SET outcome = $2, detail = $3 WHERE event_id = $1', [eventId, outcome, detail ? String(detail).slice(0, 300) : null]);
  if (outcome === 'error') {
    await pool.query('DELETE FROM razorpay_webhook_events WHERE event_id = $1', [eventId]);
    return { status: 500, outcome };
  }
  return { status: 200, outcome };
}

module.exports = { handle, signatureOk };
