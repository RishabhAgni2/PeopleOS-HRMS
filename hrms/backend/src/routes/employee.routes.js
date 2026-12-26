const express = require('express');
const { authenticate } = require('../middleware/authenticate');
const { requireCompany } = require('../middleware/companyAccess');
const { requirePermission } = require('../middleware/requirePermission');
const { asyncHandler } = require('../utils/errors');
const controller = require('../controllers/employee.controller');

const router = express.Router();

router.post('/claim', authenticate, asyncHandler(controller.claimInvitation));
router.use(authenticate, requireCompany);
router.get('/', requirePermission('employees:read'), asyncHandler(controller.listEmployees));
router.get('/invitations', requirePermission('invitations:manage'), asyncHandler(controller.listInvitations));
router.post('/import.csv', requirePermission('employees:manage'), asyncHandler(controller.importEmployeeCsv));
router.post('/invitations/:invitationId/regenerate', requirePermission('invitations:manage'), asyncHandler(controller.regenerateInvitation));
router.delete('/invitations/:invitationId', requirePermission('invitations:manage'), asyncHandler(controller.revokeInvitation));
router.get('/:id/locations', requirePermission('employees:read'), asyncHandler(controller.getEmployeeLocations));
router.post('/', requirePermission('employees:manage'), asyncHandler(controller.createEmployee));
router.patch('/:id', requirePermission('employees:manage'), asyncHandler(controller.updateEmployee));
router.patch('/:id/role', requirePermission('employees:manage'), asyncHandler(controller.updateEmployeeRole));
router.patch('/:id/status', requirePermission('employees:manage'), asyncHandler(controller.updateEmployeeStatus));
router.post('/:id/rehire', requirePermission('employees:manage'), asyncHandler(controller.rehireEmployee));
router.put('/:id/locations', requirePermission('employees:manage'), asyncHandler(controller.assignLocations));

module.exports = router;
