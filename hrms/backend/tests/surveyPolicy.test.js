const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeSurveyAnswers, parseSurveyQuestions } = require('../src/policies/surveys');

test('survey question parsing trims text and accepts validated question types', () => {
  const questions = parseSurveyQuestions([
    { prompt: '  How was onboarding? ', type: 'TEXT' },
    { prompt: 'Rate onboarding', type: 'RATING', required: false },
    { prompt: 'Would you recommend us?', type: 'SINGLE_CHOICE', options: ['Yes', 'No'] },
  ]);

  assert.deepEqual(questions.map(({ position, prompt, type, required }) => ({ position, prompt, type, required })), [
    { position: 1, prompt: 'How was onboarding?', type: 'TEXT', required: true },
    { position: 2, prompt: 'Rate onboarding', type: 'RATING', required: false },
    { position: 3, prompt: 'Would you recommend us?', type: 'SINGLE_CHOICE', required: true },
  ]);
  assert.deepEqual(questions[2].options, ['Yes', 'No']);
});

test('survey question parsing rejects unbounded, invalid and duplicate choices', () => {
  assert.throws(() => parseSurveyQuestions([]), { statusCode: 400 });
  assert.throws(() => parseSurveyQuestions(Array.from({ length: 31 }, () => ({ prompt: 'Question', type: 'TEXT' }))), { statusCode: 400 });
  assert.throws(() => parseSurveyQuestions([{ prompt: 'Choose', type: 'SINGLE_CHOICE', options: ['Yes', ' yes '] }]), { statusCode: 400 });
  assert.throws(() => parseSurveyQuestions([{ prompt: 'Rate', type: 'RATING', options: ['1', '2'] }]), { statusCode: 400 });
});

test('survey answers are trimmed and normalized to question IDs', () => {
  const answers = normalizeSurveyAnswers([
    { id: 'q-text', type: 'TEXT', required: true },
    { id: 'q-rating', type: 'RATING', required: true },
    { id: 'q-choice', type: 'SINGLE_CHOICE', required: true, options: ['Remote', 'Office'] },
    { id: 'q-optional', type: 'TEXT', required: false },
  ], {
    'q-text': '  Good support  ',
    'q-rating': 5,
    'q-choice': 'Remote',
    'q-optional': '',
  }, 'company-a');

  assert.deepEqual(answers, [
    { companyId: 'company-a', questionId: 'q-text', value: 'Good support' },
    { companyId: 'company-a', questionId: 'q-rating', value: '5' },
    { companyId: 'company-a', questionId: 'q-choice', value: 'Remote' },
  ]);
});

test('survey answers reject missing required values, unknown IDs and invalid rating or choice values', () => {
  const questions = [
    { id: 'q-rating', type: 'RATING', required: true },
    { id: 'q-choice', type: 'SINGLE_CHOICE', required: true, options: ['Remote', 'Office'] },
  ];
  assert.throws(() => normalizeSurveyAnswers(questions, {}, 'company-a'), { statusCode: 400 });
  assert.throws(() => normalizeSurveyAnswers(questions, { 'q-rating': 3, extra: 'value' }, 'company-a'), { statusCode: 400 });
  assert.throws(() => normalizeSurveyAnswers(questions, { 'q-rating': 5.5, 'q-choice': 'Remote' }, 'company-a'), { statusCode: 400 });
  assert.throws(() => normalizeSurveyAnswers(questions, { 'q-rating': 5, 'q-choice': 'Hybrid' }, 'company-a'), { statusCode: 400 });
});
