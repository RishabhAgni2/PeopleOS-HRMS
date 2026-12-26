const express = require('express');
const { authenticate } = require('../middleware/authenticate');
const { requireCompany } = require('../middleware/companyAccess');
const { requirePermission } = require('../middleware/requirePermission');
const { asyncHandler } = require('../utils/errors');
const controller = require('../controllers/payroll.controller');

const router = express.Router();
router.use(authenticate, requireCompany, requirePermission('payroll:manage'));
router.get('/compensation', asyncHandler(controller.listCompensation));
router.put('/compensation/:employeeId', asyncHandler(controller.setCompensation));
router.post('/runs', asyncHandler(controller.createPayrollRun));
router.get('/runs', asyncHandler(controller.listPayrollRuns));
router.get('/runs/:runId/export.csv', asyncHandler(controller.exportPayrollRun));
router.get('/runs/:runId', asyncHandler(controller.getPayrollRun));
router.patch('/runs/:runId/review', asyncHandler(controller.reviewPayrollRun));
router.patch('/runs/:runId/finalize', asyncHandler(controller.finalizePayrollRun));

module.exports = router;
