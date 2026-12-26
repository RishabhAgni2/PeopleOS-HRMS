const express = require('express');
const { authenticate } = require('../middleware/authenticate');
const { requireCompany } = require('../middleware/companyAccess');
const { requirePermission } = require('../middleware/requirePermission');
const { asyncHandler } = require('../utils/errors');
const controller = require('../controllers/notification.controller');

const router = express.Router();
router.use(authenticate, requireCompany);
router.get('/devices', asyncHandler(controller.listPushDevices));
router.put('/devices', asyncHandler(controller.registerPushDevice));
router.delete('/devices', asyncHandler(controller.removePushDevice));
router.post('/announcements', requirePermission('company:manage'), asyncHandler(controller.publishAnnouncement));
router.get('/', asyncHandler(controller.listNotifications));
router.patch('/:notificationId/read', asyncHandler(controller.markNotificationRead));

module.exports = router;
