const express = require('express');
const { authenticate } = require('../middleware/authenticate');
const { requireCompany } = require('../middleware/companyAccess');
const { requirePermission } = require('../middleware/requirePermission');
const { asyncHandler } = require('../utils/errors');
const controller = require('../controllers/asset.controller');

const router = express.Router();
router.use(authenticate, requireCompany);
router.get('/', requirePermission('assets:read'), asyncHandler(controller.listAssets));
router.post('/', requirePermission('assets:manage'), asyncHandler(controller.createAsset));
router.post('/:assetId/assign', requirePermission('assets:manage'), asyncHandler(controller.assignAsset));
router.post('/assignments/:assignmentId/return', requirePermission('assets:manage'), asyncHandler(controller.returnAsset));
router.post('/:assetId/retire', requirePermission('assets:manage'), asyncHandler(controller.retireAsset));

module.exports = router;
