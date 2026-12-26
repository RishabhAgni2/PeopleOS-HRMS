const express = require('express');
const { authenticate } = require('../middleware/authenticate');
const { requireCompany } = require('../middleware/companyAccess');
const { requirePermission } = require('../middleware/requirePermission');
const { asyncHandler } = require('../utils/errors');
const controller = require('../controllers/company.controller');

const router = express.Router();
router.use(authenticate);
router.get('/', asyncHandler(controller.listCompanies));
router.use(requireCompany);

router.get('/settings', requirePermission('company:read'), asyncHandler(controller.getSettings));
router.patch('/settings', requirePermission('company:manage'), asyncHandler(controller.updateSettings));
router.get('/departments', requirePermission('departments:read'), asyncHandler(controller.listDepartments));
router.post('/departments', requirePermission('departments:manage'), asyncHandler(controller.createDepartment));
router.get('/locations', requirePermission('locations:read'), asyncHandler(controller.listLocations));
router.post('/locations', requirePermission('locations:manage'), asyncHandler(controller.createLocation));
router.get('/holidays', requirePermission('holidays:read'), asyncHandler(controller.listHolidays));
router.post('/holidays', requirePermission('holidays:manage'), asyncHandler(controller.createHoliday));

module.exports = router;
