const express = require('express');
const { authenticate } = require('../middleware/authenticate');
const { asyncHandler } = require('../utils/errors');
const controller = require('../controllers/auth.controller');

const router = express.Router();

router.use(authenticate);
router.get('/me', asyncHandler(controller.getCurrentUser));
router.post('/onboard', asyncHandler(controller.createCompany));

module.exports = router;
