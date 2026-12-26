const express = require('express');
const { authenticate } = require('../middleware/authenticate');
const { requireCompany } = require('../middleware/companyAccess');
const { requirePermission } = require('../middleware/requirePermission');
const { asyncHandler, AppError } = require('../utils/errors');
const controller = require('../controllers/expense.controller');

const router = express.Router();
router.use(authenticate, requireCompany);

router.get('/', requirePermission('expenses:self'), asyncHandler(controller.listClaims));
router.post('/', requirePermission('expenses:self'), asyncHandler((req, res, next) => {
  if (!req.membership.employeeId) return next(new AppError(403, 'Your account is not linked to an employee profile.'));
  return controller.createClaim(req, res, next);
}));
router.post('/:claimId/cancel', requirePermission('expenses:self'), asyncHandler(controller.cancelClaim));
router.patch('/:claimId/decision', requirePermission('expenses:decide'), asyncHandler(controller.decideClaim));

module.exports = router;
