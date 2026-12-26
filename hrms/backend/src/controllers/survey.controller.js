const prisma = require('../config/database');
const { recordAuditEvent } = require('../services/audit.service');
const { AppError } = require('../utils/errors');
const { requireInteger, requireOneOf, requireText } = require('../utils/validation');
const { normalizeSurveyAnswers, parseSurveyQuestions } = require('../policies/surveys');

const SURVEY_STATUSES = ['DRAFT', 'PUBLISHED', 'CLOSED'];

function pagination(query) {
  const page = query.page === undefined ? 1 : requireInteger(query.page, 'page', 1, 10_000);
  const limit = query.limit === undefined ? 25 : requireInteger(query.limit, 'limit', 1, 100);
  return { page, limit, skip: (page - 1) * limit };
}

function readQuestions() {
  return { orderBy: { position: 'asc' } };
}

async function listSurveys(req, res) {
  const { page, limit, skip } = pagination(req.query);
  const where = { companyId: req.companyId };
  if (req.membership.role === 'ADMIN') {
    if (req.query.status !== undefined) where.status = requireOneOf(req.query.status, 'status', SURVEY_STATUSES);
  } else {
    where.status = 'PUBLISHED';
  }

  const [total, surveys] = await Promise.all([
    prisma.employeeSurvey.count({ where }),
    prisma.employeeSurvey.findMany({
      where,
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      skip,
      take: limit,
      include: {
        questions: readQuestions(),
        _count: { select: { responses: true } },
        ...(req.membership.employeeId ? {
          responses: {
            where: { employeeId: req.membership.employeeId },
            take: 1,
            select: { id: true, submittedAt: true },
          },
        } : {}),
      },
    }),
  ]);

  res.json({
    data: surveys.map(({ _count, responses, ...survey }) => ({
      ...survey,
      responseCount: _count.responses,
      myResponse: responses?.[0] || null,
    })),
    meta: { page, limit, total, pageCount: Math.ceil(total / limit) },
  });
}

async function createSurvey(req, res) {
  const title = requireText(req.body?.title, 'title', 160);
  const description = req.body?.description === undefined || req.body.description === ''
    ? null
    : requireText(req.body.description, 'description', 1200);
  const questions = parseSurveyQuestions(req.body?.questions);
  const survey = await prisma.$transaction(async (transaction) => {
    const created = await transaction.employeeSurvey.create({
      data: {
        companyId: req.companyId,
        createdByUserId: req.user.id,
        title,
        description,
        questions: { create: questions.map(({ position, prompt, type, required, options }) => ({
          companyId: req.companyId,
          position,
          prompt,
          type,
          required,
          ...(options ? { options } : {}),
        })) },
      },
      include: { questions: readQuestions() },
    });
    return created;
  });
  await recordAuditEvent({
    companyId: req.companyId,
    actorId: req.user.id,
    action: 'survey.created',
    entity: 'EmployeeSurvey',
    entityId: survey.id,
    metadata: { questionCount: questions.length },
  });
  res.status(201).json(survey);
}

async function publishSurvey(req, res) {
  const surveyId = requireText(req.params.surveyId, 'surveyId', 100);
  const survey = await prisma.employeeSurvey.findFirst({
    where: { id: surveyId, companyId: req.companyId, status: 'DRAFT' },
    include: { _count: { select: { questions: true } } },
  });
  if (!survey) throw new AppError(404, 'Draft survey not found.');
  if (survey._count.questions < 1) throw new AppError(409, 'A survey needs at least one question before it can be published.');

  const updated = await prisma.employeeSurvey.updateMany({
    where: { id: surveyId, companyId: req.companyId, status: 'DRAFT' },
    data: { status: 'PUBLISHED' },
  });
  if (updated.count !== 1) throw new AppError(409, 'This survey changed while you were publishing it. Refresh and try again.');
  await recordAuditEvent({ companyId: req.companyId, actorId: req.user.id, action: 'survey.published', entity: 'EmployeeSurvey', entityId: surveyId });
  res.json(await prisma.employeeSurvey.findFirst({ where: { id: surveyId, companyId: req.companyId }, include: { questions: readQuestions() } }));
}

async function closeSurvey(req, res) {
  const surveyId = requireText(req.params.surveyId, 'surveyId', 100);
  const updated = await prisma.employeeSurvey.updateMany({
    where: { id: surveyId, companyId: req.companyId, status: 'PUBLISHED' },
    data: { status: 'CLOSED' },
  });
  if (updated.count !== 1) throw new AppError(409, 'Only a published survey can be closed. Refresh and try again.');
  await recordAuditEvent({ companyId: req.companyId, actorId: req.user.id, action: 'survey.closed', entity: 'EmployeeSurvey', entityId: surveyId });
  res.json(await prisma.employeeSurvey.findFirst({ where: { id: surveyId, companyId: req.companyId }, include: { questions: readQuestions() } }));
}

async function submitResponse(req, res) {
  const employeeId = req.membership.employeeId;
  if (!employeeId) throw new AppError(403, 'Your account is not linked to an employee profile.');
  const surveyId = requireText(req.params.surveyId, 'surveyId', 100);
  const answers = req.body?.answers;

  const survey = await prisma.employeeSurvey.findFirst({
    where: { id: surveyId, companyId: req.companyId, status: 'PUBLISHED' },
    include: { questions: readQuestions() },
  });
  if (!survey) throw new AppError(404, 'Published survey not found.');

  const normalized = normalizeSurveyAnswers(survey.questions, answers, req.companyId);

  let response;
  try {
    response = await prisma.$transaction(async (transaction) => {
      const activeSurvey = await transaction.employeeSurvey.findFirst({
        where: { id: surveyId, companyId: req.companyId, status: 'PUBLISHED' },
      });
      if (!activeSurvey) {
        throw new AppError(409, 'This survey is no longer accepting responses.');
      }
      const employee = await transaction.employee.findFirst({
        where: { id: employeeId, companyId: req.companyId, status: 'ACTIVE' },
        select: { id: true },
      });
      if (!employee) throw new AppError(403, 'An active employee profile is required to answer surveys.');
      return transaction.surveyResponse.create({
        data: {
          companyId: req.companyId,
          surveyId,
          employeeId,
          answers: { create: normalized },
        },
        include: { answers: true },
      });
    }, { isolationLevel: 'Serializable', maxWait: 5000, timeout: 15000 });
  } catch (error) {
    if (error.code === 'P2002') throw new AppError(409, 'You have already submitted a response to this survey.');
    if (error.code === 'P2034') throw new AppError(409, 'This response changed while being submitted. Refresh and try again.');
    throw error;
  }

  await recordAuditEvent({
    companyId: req.companyId,
    actorId: req.user.id,
    action: 'survey.response_submitted',
    entity: 'SurveyResponse',
    entityId: response.id,
    metadata: { surveyId, answerCount: normalized.length },
  });
  res.status(201).json({ id: response.id, surveyId: response.surveyId, submittedAt: response.submittedAt });
}

async function getResults(req, res) {
  const surveyId = requireText(req.params.surveyId, 'surveyId', 100);
  const { page, limit, skip } = pagination(req.query);
  const survey = await prisma.employeeSurvey.findFirst({
    where: { id: surveyId, companyId: req.companyId },
    include: { questions: readQuestions(), _count: { select: { responses: true } } },
  });
  if (!survey) throw new AppError(404, 'Survey not found.');

  const [total, responses] = await Promise.all([
    prisma.surveyResponse.count({ where: { companyId: req.companyId, surveyId } }),
    prisma.surveyResponse.findMany({
      where: { companyId: req.companyId, surveyId },
      orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
      skip,
      take: limit,
      include: {
        employee: { select: { id: true, firstName: true, lastName: true, employeeCode: true } },
        answers: { where: { companyId: req.companyId }, include: { question: { select: { id: true, position: true, prompt: true, type: true } } } },
      },
    }),
  ]);

  res.json({
    survey: { id: survey.id, title: survey.title, status: survey.status, questions: survey.questions, responseCount: survey._count.responses },
    data: responses,
    meta: { page, limit, total, pageCount: Math.ceil(total / limit) },
  });
}

module.exports = { listSurveys, createSurvey, publishSurvey, closeSurvey, submitResponse, getResults };
