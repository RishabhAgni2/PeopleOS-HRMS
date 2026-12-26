const { AppError } = require('../utils/errors');
const { requireOneOf, requireText } = require('../utils/validation');

const QUESTION_TYPES = ['TEXT', 'RATING', 'SINGLE_CHOICE'];

function parseSurveyQuestions(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 30) {
    throw new AppError(400, 'questions must contain between 1 and 30 questions.');
  }

  return value.map((question, index) => {
    const prompt = requireText(question?.prompt, `questions[${index}].prompt`, 1200);
    const type = requireOneOf(question?.type, `questions[${index}].type`, QUESTION_TYPES);
    const required = question?.required === undefined ? true : question.required;
    if (typeof required !== 'boolean') throw new AppError(400, `questions[${index}].required must be true or false.`);

    let options;
    if (type === 'SINGLE_CHOICE') {
      if (!Array.isArray(question.options) || question.options.length < 2 || question.options.length > 12) {
        throw new AppError(400, `questions[${index}].options must contain 2 to 12 choices.`);
      }
      options = question.options.map((option, optionIndex) => requireText(option, `questions[${index}].options[${optionIndex}]`, 120));
      if (new Set(options.map((option) => option.toLowerCase())).size !== options.length) {
        throw new AppError(400, `questions[${index}].options cannot contain duplicate choices.`);
      }
    } else if (question?.options !== undefined && question.options !== null) {
      throw new AppError(400, `questions[${index}].options are only allowed for single-choice questions.`);
    }

    return { position: index + 1, prompt, type, required, options };
  });
}

function cleanAnswer(question, value, index) {
  if (value === undefined || value === null || value === '') {
    if (question.required) throw new AppError(400, `Answer ${index + 1} is required.`);
    return null;
  }

  const text = typeof value === 'string' ? value.trim() : String(value);
  if (question.type === 'TEXT') {
    if (typeof value !== 'string' || !text || text.length > 1000) {
      throw new AppError(400, `Text answer ${index + 1} must be between 1 and 1000 characters.`);
    }
    return text;
  }
  if (question.type === 'RATING') {
    if (!/^[1-5]$/.test(text)) throw new AppError(400, `Rating answer ${index + 1} must be a whole number from 1 to 5.`);
    return text;
  }
  if (!Array.isArray(question.options) || !question.options.includes(text)) {
    throw new AppError(400, `Choice answer ${index + 1} must match one of the listed choices.`);
  }
  return text;
}

function normalizeSurveyAnswers(questions, answers, companyId) {
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) {
    throw new AppError(400, 'answers must be an object keyed by question ID.');
  }
  const questionIds = new Set(questions.map((question) => question.id));
  if (Object.keys(answers).some((questionId) => !questionIds.has(questionId))) {
    throw new AppError(400, 'Answers include a question that does not belong to this survey.');
  }
  return questions.flatMap((question, index) => {
    const value = cleanAnswer(question, answers[question.id], index);
    return value === null ? [] : [{ companyId, questionId: question.id, value }];
  });
}

module.exports = { parseSurveyQuestions, normalizeSurveyAnswers };
