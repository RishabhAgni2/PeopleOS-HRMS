const express = require('express');
const { authenticate } = require('../middleware/authenticate');
const { requireCompany } = require('../middleware/companyAccess');
const { requirePermission } = require('../middleware/requirePermission');
const { asyncHandler } = require('../utils/errors');
const controller = require('../controllers/report.controller');

const router = express.Router();
router.use(authenticate, requireCompany);
router.get('/overview', requirePermission('reports:read:team'), asyncHandler(controller.getOverview));
router.get('/attendance', requirePermission('reports:read:team'), asyncHandler(controller.getAttendanceReport));
router.get('/monthly', requirePermission('reports:read:team'), asyncHandler(controller.getMonthlySummary));
router.get('/departments', requirePermission('reports:read:team'), asyncHandler(controller.getDepartmentSummary));
router.get('/late-arrivals', requirePermission('reports:read:team'), asyncHandler(controller.getLateArrivals));

module.exports = router;
