const express = require('express');
const { authenticate } = require('../middleware/authenticate');
const { requireCompany } = require('../middleware/companyAccess');
const { requirePermission } = require('../middleware/requirePermission');
const { asyncHandler } = require('../utils/errors');
const controller = require('../controllers/helpdesk.controller');

const router = express.Router();
router.use(authenticate, requireCompany, requirePermission('helpdesk:self'));

router.get('/', asyncHandler(controller.listTickets));
router.post('/', asyncHandler(controller.createTicket));
router.get('/:ticketId', asyncHandler(controller.getTicket));
router.post('/:ticketId/messages', asyncHandler(controller.addMessage));
router.post('/:ticketId/close', asyncHandler(controller.closeResolvedTicket));
router.patch('/:ticketId/status', requirePermission('helpdesk:manage'), asyncHandler(controller.updateTicketStatus));

module.exports = router;
