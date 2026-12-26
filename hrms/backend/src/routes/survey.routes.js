const express = require('express');
const { authenticate } = require('../middleware/authenticate');
const { requireCompany } = require('../middleware/companyAccess');
const { requirePermission } = require('../middleware/requirePermission');
const { asyncHandler } = require('../utils/errors');
const controller = require('../controllers/survey.controller');

const router = express.Router();
router.use(authenticate, requireCompany, requirePermission('surveys:self'));

router.get('/', asyncHandler(controller.listSurveys));
router.post('/', requirePermission('surveys:manage'), asyncHandler(controller.createSurvey));
router.post('/:surveyId/publish', requirePermission('surveys:manage'), asyncHandler(controller.publishSurvey));
router.post('/:surveyId/close', requirePermission('surveys:manage'), asyncHandler(controller.closeSurvey));
router.post('/:surveyId/responses', asyncHandler(controller.submitResponse));
router.get('/:surveyId/results', requirePermission('surveys:manage'), asyncHandler(controller.getResults));

module.exports = router;
