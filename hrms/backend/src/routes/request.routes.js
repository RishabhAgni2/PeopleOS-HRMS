const express = require('express');
const { authenticate } = require('../middleware/authenticate');
const { requireCompany } = require('../middleware/companyAccess');
const { requirePermission } = require('../middleware/requirePermission');
const { asyncHandler } = require('../utils/errors');
const controller = require('../controllers/request.controller');

const router = express.Router();
router.use(authenticate, requireCompany);
router.post('/leave', requirePermission('requests:self'), asyncHandler(controller.createLeaveRequest));
router.get('/leave-types', requirePermission('requests:self'), asyncHandler(controller.listLeaveTypes));
router.post('/leave-types', requirePermission('requests:company'), asyncHandler(controller.createLeaveType));
router.patch('/leave-types/:leaveTypeId', requirePermission('requests:company'), asyncHandler(controller.updateLeaveType));
router.get('/leave/balances', requirePermission('requests:self'), asyncHandler(controller.listLeaveBalances));
router.post('/leave/balances/adjust', requirePermission('requests:company'), asyncHandler(controller.adjustLeaveBalance));
router.get('/', requirePermission('requests:self'), asyncHandler(controller.listRequests));
router.post('/:requestId/cancel', requirePermission('requests:self'), asyncHandler(controller.cancelLeaveRequest));
router.patch('/:requestId/decision', requirePermission('requests:decide'), asyncHandler(controller.decideLeaveRequest));

module.exports = router;
