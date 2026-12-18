const express = require('express');
const rateLimit = require('express-rate-limit');
const { param, body } = require('express-validator');
const router = express.Router();

const validate = require('../middlewares/validate');
const asyncHandler = require('../utils/asyncHandler');
const { success } = require('../utils/response');
const intake = require('../services/messaging/chatIntake.service');

// Public destination for ar_mandate_complete_link's button (/m/:id). No
// auth - the id itself, sent only over WhatsApp, is the access token.
// Rate-limited by IP since there's no account to key off.
const linkLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
});
router.use(linkLimiter);

/**
 * @swagger
 * tags:
 *   - name: Mandate link
 *     description: Public price-range form for a WhatsApp seller who chose Exclusive Mandate (no app account).
 * /mandate-link/{id}:
 *   get:
 *     summary: Listing reference + name to show on the price-range page
 *     tags: [Mandate link]
 *   post:
 *     summary: Submit the minimum and maximum price
 *     tags: [Mandate link]
 */
router.get('/:id', [param('id').isUUID()], validate, asyncHandler(async (req, res) => success(res, 200, 'Mandate link', await intake.getMandateLinkInfo(req.params.id))));
router.post(
  '/:id',
  [param('id').isUUID(), body('minPrice').isFloat({ gt: 0 }), body('maxPrice').isFloat({ gt: 0 })],
  validate,
  asyncHandler(async (req, res) => success(res, 200, 'Price range saved', await intake.submitMandateRange(req.params.id, req.body)))
);

module.exports = router;
