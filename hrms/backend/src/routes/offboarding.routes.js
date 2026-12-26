const express = require('express');
const { authenticate } = require('../middleware/authenticate');
const { requireCompany } = require('../middleware/companyAccess');
const { requirePermission } = require('../middleware/requirePermission');
const { asyncHandler } = require('../utils/errors');
const controller = require('../controllers/offboarding.controller');

const router = express.Router();
router.use(authenticate, requireCompany, requirePermission('employees:manage'));
router.get('/', asyncHandler(controller.listCases));
router.post('/', asyncHandler(controller.createCase));
router.patch('/:caseId/tasks/:taskId', asyncHandler(controller.updateTask));
router.post('/:caseId/complete', asyncHandler(controller.completeCase));
router.post('/:caseId/cancel', asyncHandler(controller.cancelCase));

module.exports = router;
