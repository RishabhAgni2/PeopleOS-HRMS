const prisma = require('../config/database');
const { recordAuditEvent } = require('../services/audit.service');
const { createNotification, createNotifications } = require('../services/notification.service');
const { AppError } = require('../utils/errors');
const { requireInteger, requireOneOf, requireText } = require('../utils/validation');

const STATUSES = ['OPEN', 'IN_PROGRESS', 'WAITING_ON_EMPLOYEE', 'RESOLVED', 'CLOSED'];
const CATEGORIES = ['ATTENDANCE', 'PAYROLL', 'LEAVE', 'ACCESS', 'WORKPLACE', 'OTHER'];
const PRIORITIES = ['LOW', 'NORMAL', 'HIGH', 'URGENT'];

function pagination(query) {
  const page = query.page === undefined ? 1 : requireInteger(query.page, 'page', 1, 10_000);
  const limit = query.limit === undefined ? 25 : requireInteger(query.limit, 'limit', 1, 100);
  return { page, limit, skip: (page - 1) * limit };
}

function canReadTicket(req, ticket) {
  if (req.membership.role === 'ADMIN') return true;
  if (req.membership.employeeId === ticket.employeeId) return true;
  return req.membership.role === 'MANAGER'
    && req.membership.employeeId
    && ticket.employee.managerId === req.membership.employeeId;
}

function canManageTicket(req, ticket) {
  if (ticket.employee.membership?.userId === req.user.id) return false;
  if (req.membership.role === 'ADMIN') return true;
  return req.membership.role === 'MANAGER'
    && req.membership.employeeId
    && ticket.employee.managerId === req.membership.employeeId;
}

function presentTicket(req, ticket) {
  const { managerId, membership, ...employee } = ticket.employee;
  return {
    ...ticket,
    employee,
    canManage: canManageTicket(req, ticket),
    canReply: ticket.status !== 'CLOSED',
  };
}

function ticketInclude() {
  return {
    employee: {
      select: {
        id: true,
        firstName: true,
        lastName: true,
        employeeCode: true,
        managerId: true,
        membership: { select: { userId: true } },
      },
    },
    assignedTo: { select: { id: true, displayName: true } },
  };
}

async function findAccessibleTicket(req, ticketId) {
  const ticket = await prisma.supportTicket.findFirst({
    where: { id: ticketId, companyId: req.companyId },
    include: ticketInclude(),
  });
  if (!ticket || !canReadTicket(req, ticket)) throw new AppError(404, 'Helpdesk ticket not found.');
  return ticket;
}

async function notifyTicketParticipants(transaction, ticket, authorUserId, title, body) {
  let recipients = [];
  const employeeUserId = ticket.employee.membership?.userId;
  if (authorUserId === employeeUserId) {
    const manager = ticket.employee.managerId
      ? await transaction.employee.findFirst({
        where: { id: ticket.employee.managerId, companyId: ticket.companyId },
        select: { membership: { select: { userId: true } } },
      })
      : null;
    const managerUserId = manager?.membership?.userId;
    if (managerUserId) recipients = [managerUserId];
    else {
      const admins = await transaction.membership.findMany({
        where: { companyId: ticket.companyId, role: 'ADMIN' },
        select: { userId: true },
      });
      recipients = admins.map(({ userId }) => userId);
    }
  } else if (employeeUserId) {
    recipients = [employeeUserId];
  }

  const uniqueRecipients = [...new Set(recipients)].filter((userId) => userId !== authorUserId);
  await createNotifications(transaction, uniqueRecipients.map((userId) => ({
    companyId: ticket.companyId,
    userId,
    title,
    body,
  })));
}

async function listTickets(req, res) {
  const { page, limit, skip } = pagination(req.query);
  const where = { companyId: req.companyId };
  if (req.query.status !== undefined) where.status = requireOneOf(req.query.status, 'status', STATUSES);

  if (req.membership.role === 'EMPLOYEE') {
    if (!req.membership.employeeId) throw new AppError(403, 'Your account is not linked to an employee profile.');
    where.employeeId = req.membership.employeeId;
  } else if (req.membership.role === 'MANAGER') {
    if (!req.membership.employeeId) throw new AppError(403, 'Your manager account is not linked to an employee profile.');
    where.OR = [
      { employeeId: req.membership.employeeId },
      { employee: { is: { managerId: req.membership.employeeId } } },
    ];
  }

  const [total, tickets] = await Promise.all([
    prisma.supportTicket.count({ where }),
    prisma.supportTicket.findMany({
      where,
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      skip,
      take: limit,
      include: ticketInclude(),
    }),
  ]);

  res.json({
    data: tickets.map((ticket) => presentTicket(req, ticket)),
    meta: { page, limit, total, pageCount: Math.ceil(total / limit) },
  });
}

async function createTicket(req, res) {
  const employeeId = req.membership.employeeId;
  if (!employeeId) throw new AppError(403, 'Your account is not linked to an employee profile.');
  const subject = requireText(req.body?.subject, 'subject', 160);
  const description = requireText(req.body?.description, 'description', 4000);
  const category = req.body?.category === undefined ? 'OTHER' : requireOneOf(req.body.category, 'category', CATEGORIES);
  const priority = req.body?.priority === undefined ? 'NORMAL' : requireOneOf(req.body.priority, 'priority', PRIORITIES);

  const ticket = await prisma.$transaction(async (transaction) => {
    const employee = await transaction.employee.findFirst({
      where: { id: employeeId, companyId: req.companyId, status: 'ACTIVE' },
      select: { firstName: true, lastName: true },
    });
    if (!employee) throw new AppError(403, 'An active employee profile is required to open a helpdesk ticket.');
    const created = await transaction.supportTicket.create({
      data: { companyId: req.companyId, employeeId, subject, description, category, priority },
      include: ticketInclude(),
    });
    await notifyTicketParticipants(transaction, created, req.user.id, 'New helpdesk ticket', `${employee.firstName} ${employee.lastName} opened a ${category.toLowerCase()} ticket.`);
    return presentTicket(req, created);
  });

  await recordAuditEvent({
    companyId: req.companyId,
    actorId: req.user.id,
    action: 'helpdesk.ticket_created',
    entity: 'SupportTicket',
    entityId: ticket.id,
    metadata: { category, priority },
  });
  res.status(201).json(ticket);
}

async function getTicket(req, res) {
  const ticket = await findAccessibleTicket(req, requireText(req.params.ticketId, 'ticketId', 100));
  const messages = await prisma.supportTicketMessage.findMany({
    where: { companyId: req.companyId, ticketId: ticket.id },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 200,
    include: { author: { select: { id: true, displayName: true } } },
  });
  const employeeUserId = ticket.employee.membership?.userId;
  res.json({
    ...presentTicket(req, ticket),
    messages: messages.reverse().map((message) => ({ ...message, isEmployee: message.author.id === employeeUserId })),
  });
}

async function addMessage(req, res) {
  const ticketId = requireText(req.params.ticketId, 'ticketId', 100);
  const body = requireText(req.body?.body, 'body', 4000);
  const ticket = await findAccessibleTicket(req, ticketId);
  if (ticket.status === 'CLOSED') throw new AppError(409, 'Closed tickets cannot receive new replies.');
  const staffReply = canManageTicket(req, ticket);
  if (req.membership.role !== 'EMPLOYEE' && !staffReply && ticket.employee.membership?.userId !== req.user.id) {
    throw new AppError(403, 'Managers can reply only to tickets from their direct reports.');
  }

  const nextStatus = staffReply
    ? 'WAITING_ON_EMPLOYEE'
    : ticket.status === 'RESOLVED' ? 'OPEN' : ticket.status === 'WAITING_ON_EMPLOYEE' ? 'IN_PROGRESS' : ticket.status;
  const message = await prisma.$transaction(async (transaction) => {
    const updated = await transaction.supportTicket.updateMany({
      where: { id: ticketId, companyId: req.companyId, status: ticket.status },
      data: {
        status: nextStatus,
        ...(nextStatus !== 'RESOLVED' && nextStatus !== 'CLOSED' ? { resolvedAt: null } : {}),
        ...(staffReply && !ticket.assignedToUserId ? { assignedToUserId: req.user.id } : {}),
      },
    });
    if (updated.count !== 1) throw new AppError(409, 'This ticket changed while you were replying. Refresh and try again.');
    const created = await transaction.supportTicketMessage.create({
      data: { companyId: req.companyId, ticketId, authorUserId: req.user.id, body },
      include: { author: { select: { id: true, displayName: true } } },
    });
    await notifyTicketParticipants(
      transaction,
      ticket,
      req.user.id,
      'Helpdesk ticket update',
      staffReply ? 'Your helpdesk ticket has a new response.' : 'An employee replied to a helpdesk ticket.',
    );
    return created;
  }, { isolationLevel: 'Serializable', maxWait: 5000, timeout: 15000 }).catch((error) => {
    if (error.code === 'P2034') throw new AppError(409, 'This ticket changed while you were replying. Refresh and try again.');
    throw error;
  });

  await recordAuditEvent({ companyId: req.companyId, actorId: req.user.id, action: 'helpdesk.message_added', entity: 'SupportTicket', entityId: ticketId });
  res.status(201).json(message);
}

async function updateTicketStatus(req, res) {
  const ticketId = requireText(req.params.ticketId, 'ticketId', 100);
  const status = requireOneOf(req.body?.status, 'status', ['IN_PROGRESS', 'WAITING_ON_EMPLOYEE', 'RESOLVED', 'CLOSED']);
  const ticket = await findAccessibleTicket(req, ticketId);
  if (!canManageTicket(req, ticket)) throw new AppError(403, 'You can manage only tickets from your direct reports or other employees in your company.');
  if (ticket.status === 'CLOSED') throw new AppError(409, 'Closed tickets cannot be changed.');
  if (status === 'CLOSED' && ticket.status !== 'RESOLVED') throw new AppError(409, 'Resolve a ticket before closing it.');

  const now = new Date();
  await prisma.$transaction(async (transaction) => {
    const result = await transaction.supportTicket.updateMany({
      where: { id: ticketId, companyId: req.companyId, status: ticket.status },
      data: {
        status,
        resolvedAt: status === 'RESOLVED' ? now : status === 'CLOSED' ? ticket.resolvedAt : null,
        closedAt: status === 'CLOSED' ? now : null,
        ...(status !== 'CLOSED' && !ticket.assignedToUserId ? { assignedToUserId: req.user.id } : {}),
      },
    });
    if (result.count !== 1) throw new AppError(409, 'This ticket changed while you were updating it. Refresh and try again.');
    await createNotification(transaction, {
      companyId: req.companyId,
      userId: ticket.employee.membership?.userId || req.user.id,
      title: `Helpdesk ticket ${status.toLowerCase().replaceAll('_', ' ')}`,
      body: `Your ticket “${ticket.subject}” is now ${status.toLowerCase().replaceAll('_', ' ')}.`,
    });
  });
  await recordAuditEvent({ companyId: req.companyId, actorId: req.user.id, action: `helpdesk.ticket_${status.toLowerCase()}`, entity: 'SupportTicket', entityId: ticketId, metadata: { status } });
  const updatedTicket = await prisma.supportTicket.findFirst({ where: { id: ticketId, companyId: req.companyId }, include: ticketInclude() });
  res.json(presentTicket(req, updatedTicket));
}

async function closeResolvedTicket(req, res) {
  const ticketId = requireText(req.params.ticketId, 'ticketId', 100);
  const ticket = await findAccessibleTicket(req, ticketId);
  if (ticket.employee.membership?.userId !== req.user.id || ticket.status !== 'RESOLVED') {
    throw new AppError(409, 'Only the employee who opened a resolved ticket can close it.');
  }
  const result = await prisma.supportTicket.updateMany({
    where: { id: ticketId, companyId: req.companyId, employeeId: ticket.employeeId, status: 'RESOLVED' },
    data: { status: 'CLOSED', closedAt: new Date() },
  });
  if (result.count !== 1) throw new AppError(409, 'This ticket changed. Refresh and try again.');
  await recordAuditEvent({ companyId: req.companyId, actorId: req.user.id, action: 'helpdesk.ticket_closed', entity: 'SupportTicket', entityId: ticketId });
  const updatedTicket = await prisma.supportTicket.findFirst({ where: { id: ticketId, companyId: req.companyId }, include: ticketInclude() });
  res.json(presentTicket(req, updatedTicket));
}

module.exports = { listTickets, createTicket, getTicket, addMessage, updateTicketStatus, closeResolvedTicket };
