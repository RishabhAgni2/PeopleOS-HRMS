const express = require('express');
const { authenticate } = require('../middleware/authenticate');
const { requireCompany } = require('../middleware/companyAccess');
const { requirePermission } = require('../middleware/requirePermission');
const { asyncHandler } = require('../utils/errors');
const controller = require('../controllers/attendance.controller');
const punchRequestController = require('../controllers/punchRequest.controller');
const reconciliationController = require('../controllers/attendanceReconciliation.controller');
const { AppError } = require('../utils/errors');

const router = express.Router();

router.use(authenticate, requireCompany);
const requireLinkedEmployee = (req, res, next) => {
  if (!req.membership.employeeId) return next(new AppError(403, 'Your account is not linked to an employee profile.'));
  return next();
};

router.get('/regularizations', requirePermission('attendance:self'), asyncHandler(punchRequestController.listRegularizations));
router.post('/regularizations', requirePermission('attendance:self'), requireLinkedEmployee, asyncHandler(punchRequestController.createRegularization));
router.patch('/regularizations/:requestId/decision', requirePermission('requests:decide'), asyncHandler(punchRequestController.decideRegularization));
router.post('/reconcile', requirePermission('attendance:company'), asyncHandler(reconciliationController.reconcileCompanyDay));

router.use(requirePermission('attendance:self'), requireLinkedEmployee);

router.get('/today', asyncHandler(controller.getToday));
router.get('/history', asyncHandler(controller.getHistory));
router.get('/summary', asyncHandler(controller.getMonthlySummary));
router.post('/punch-in', asyncHandler(controller.punchIn));
router.post('/punch-out', asyncHandler(controller.punchOut));
router.post('/sync', asyncHandler(controller.syncOfflinePunches));

module.exports = router;
