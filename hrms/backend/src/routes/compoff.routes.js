const express = require('express');
const { authenticate } = require('../middleware/authenticate');
const { requireCompany } = require('../middleware/companyAccess');
const { requirePermission } = require('../middleware/requirePermission');
const { asyncHandler } = require('../utils/errors');
const controller = require('../controllers/compoff.controller');

const router = express.Router();
router.use(authenticate, requireCompany);
router.get('/', requirePermission('requests:self'), asyncHandler(controller.listCompOff));
router.post('/earn', requirePermission('requests:self'), asyncHandler(controller.createEarnRequest));
router.post('/redeem', requirePermission('requests:self'), asyncHandler(controller.createRedeemRequest));
router.post('/:requestId/cancel', requirePermission('requests:self'), asyncHandler(controller.cancelCompOffRequest));
router.patch('/:requestId/decision', requirePermission('requests:decide'), asyncHandler(controller.decideCompOffRequest));

module.exports = router;
