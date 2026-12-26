const express = require('express');
const { authenticate } = require('../middleware/authenticate');
const { requireCompany } = require('../middleware/companyAccess');
const { requirePermission } = require('../middleware/requirePermission');
const { asyncHandler } = require('../utils/errors');
const controller = require('../controllers/shift.controller');
const swapController = require('../controllers/shiftSwap.controller');

const router = express.Router();
router.use(authenticate, requireCompany);
router.get('/swaps/partners', requirePermission('shifts:read'), asyncHandler(swapController.listPartners));
router.get('/swaps', requirePermission('shifts:read'), asyncHandler(swapController.listSwaps));
router.post('/swaps', requirePermission('requests:self'), asyncHandler(swapController.createSwap));
router.post('/swaps/:requestId/partner-response', requirePermission('requests:self'), asyncHandler(swapController.respondAsPartner));
router.patch('/swaps/:requestId/decision', requirePermission('requests:decide'), asyncHandler(swapController.decideSwap));
router.post('/swaps/:requestId/cancel', requirePermission('requests:self'), asyncHandler(swapController.cancelSwap));
router.get('/roster', requirePermission('shifts:read'), asyncHandler(controller.listRoster));
router.get('/', requirePermission('shifts:read'), asyncHandler(controller.listShifts));
router.post('/', requirePermission('shifts:manage'), asyncHandler(controller.createShift));
router.post('/roster', requirePermission('shifts:manage'), asyncHandler(controller.updateRoster));

module.exports = router;
