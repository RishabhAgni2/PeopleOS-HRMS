const { AppError } = require('../utils/errors');
const { hasPermission } = require('../policies/permissions');

function requirePermission(permission) {
  return function permissionCheck(req, res, next) {
    if (!req.membership || !hasPermission(req.membership.role, permission)) {
      return next(new AppError(403, 'You do not have permission to perform this action.'));
    }
    next();
  };
}

module.exports = { requirePermission };
