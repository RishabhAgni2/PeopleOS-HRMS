import { useEffect, useState } from 'react';
import { BarChart3, ChevronLeft, ChevronRight, Plus, Send } from 'lucide-react';
import { api } from '../lib/api';
import './SurveyPanel.css';

const questionTypes = ['TEXT', 'RATING', 'SINGLE_CHOICE'];

function label(value) {
  return value.toLowerCase().replaceAll('_', ' ');
}

function newQuestion() {
  return { prompt: '', type: 'TEXT', required: true, optionsText: '' };
}

function formatDate(value) {
  return new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export default function SurveyPanel({ role, employeeId, refreshKey, onError }) {
  const [surveys, setSurveys] = useState({ data: [], meta: { page: 1, pageCount: 0, total: 0 } });
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [selectedSurvey, setSelectedSurvey] = useState(null);
  const [questions, setQuestions] = useState([newQuestion()]);
  const [results, setResults] = useState(null);
  const [resultsPage, setResultsPage] = useState(1);
  const [resultsLoading, setResultsLoading] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    api(`/surveys?page=${page}&limit=50`)
      .then((result) => {
        if (!active) return;
        setSurveys(result);
        if (page > Math.max(1, result.meta?.pageCount || 0)) setPage(Math.max(1, result.meta?.pageCount || 0));
      })
      .catch((error) => { if (active) onError(error.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [page, refreshKey, revision, onError]);

  useEffect(() => {
    if (role !== 'ADMIN' || !results?.survey?.id) return undefined;
    let active = true;
    setResultsLoading(true);
    api(`/surveys/${results.survey.id}/results?page=${resultsPage}&limit=25`)
      .then((result) => { if (active) setResults(result); })
      .catch((error) => { if (active) onError(error.message); })
      .finally(() => { if (active) setResultsLoading(false); });
    return () => { active = false; };
  }, [role, results?.survey?.id, resultsPage, revision, refreshKey, onError]);

  async function createSurvey(event) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const payloadQuestions = questions.map((question) => ({
      prompt: question.prompt,
      type: question.type,
      required: question.required,
      ...(question.type === 'SINGLE_CHOICE' ? { options: question.optionsText.split('\n').map((option) => option.trim()).filter(Boolean) } : {}),
    }));
    setBusy(true);
    onError('');
    try {
      await api('/surveys', {
        method: 'POST',
        body: JSON.stringify({ title: form.get('title'), description: form.get('description'), questions: payloadQuestions }),
      });
      formElement.reset();
      setQuestions([newQuestion()]);
      setPage(1);
      setResults(null);
      setRevision((value) => value + 1);
    } catch (error) {
      onError(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function changeSurveyStatus(survey, action) {
    setBusy(true);
    onError('');
    try {
      await api(`/surveys/${survey.id}/${action}`, { method: 'POST', body: JSON.stringify({}) });
      if (results?.survey?.id === survey.id) setResults(null);
      setRevision((value) => value + 1);
    } catch (error) {
      onError(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function submitAnswers(event, survey) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const answers = Object.fromEntries(survey.questions.map((question) => [question.id, form.get(`answer_${question.id}`)]));
    setBusy(true);
    onError('');
    try {
      await api(`/surveys/${survey.id}/responses`, { method: 'POST', body: JSON.stringify({ answers }) });
      setSelectedSurvey(null);
      setRevision((value) => value + 1);
    } catch (error) {
      onError(error.message);
    } finally {
      setBusy(false);
    }
  }

  const rows = surveys.data || [];
  return (
    <div className="survey-workspace">
      {role === 'ADMIN' && <section className="panel">
        <div className="panel-heading"><div><h3>Create a company survey</h3><p>Save a draft, then publish it for employee responses.</p></div></div>
        <form className="survey-builder" onSubmit={createSurvey}>
          <label>Survey title<input name="title" maxLength="160" required /></label>
          <label className="survey-wide">Description<textarea name="description" rows="2" maxLength="1200" /></label>
          <div className="survey-question-builder survey-wide">
            <div className="survey-subheading"><b>Questions</b><button type="button" className="secondary" onClick={() => setQuestions((items) => [...items, newQuestion()])} disabled={questions.length >= 30}><Plus size={14} /> Add question</button></div>
            {questions.map((question, index) => <fieldset className="survey-question-card" key={index}>
              <legend>Question {index + 1}</legend>
              <label>Question text<input value={question.prompt} maxLength="1200" required onChange={(event) => setQuestions((items) => items.map((item, itemIndex) => itemIndex === index ? { ...item, prompt: event.target.value } : item))} /></label>
              <label>Answer type<select value={question.type} onChange={(event) => setQuestions((items) => items.map((item, itemIndex) => itemIndex === index ? { ...item, type: event.target.value } : item))}>{questionTypes.map((type) => <option key={type} value={type}>{label(type)}</option>)}</select></label>
              {question.type === 'SINGLE_CHOICE' && <label>Choices (one per line)<textarea rows="3" value={question.optionsText} onChange={(event) => setQuestions((items) => items.map((item, itemIndex) => itemIndex === index ? { ...item, optionsText: event.target.value } : item))} /></label>}
              <label className="survey-required"><input type="checkbox" checked={question.required} onChange={(event) => setQuestions((items) => items.map((item, itemIndex) => itemIndex === index ? { ...item, required: event.target.checked } : item))} /> Required answer</label>
              {questions.length > 1 && <button type="button" className="link danger-link" onClick={() => setQuestions((items) => items.filter((_, itemIndex) => itemIndex !== index))}>Remove question</button>}
            </fieldset>)}
          </div>
          <div className="form-actions survey-wide"><button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save draft'}</button></div>
        </form>
      </section>}

      <section className="panel table-panel survey-list">
        <div className="panel-heading"><div><h3>{role === 'ADMIN' ? 'Company surveys' : 'Available surveys'}</h3><p>{surveys.meta?.total || 0} survey(s) in this view</p></div></div>
        {rows.map((survey) => <article className="survey-row" key={survey.id}>
          <div className="survey-row-copy"><div className="survey-row-title"><b>{survey.title}</b><span className={`pill ${survey.status.toLowerCase()}`}>{label(survey.status)}</span></div>
            {survey.description && <p>{survey.description}</p>}
            <small>{survey.questions.length} question(s) · {role === 'ADMIN' ? `${survey.responseCount} response(s) · ` : ''}{survey.myResponse ? `Completed ${formatDate(survey.myResponse.submittedAt)}` : `${survey.questions.filter((question) => question.required).length} required answer(s)`}</small>
          </div>
          <div className="survey-row-actions">
            {role === 'ADMIN' && survey.status === 'DRAFT' && <button type="button" className="primary" disabled={busy} onClick={() => changeSurveyStatus(survey, 'publish')}>Publish</button>}
            {role === 'ADMIN' && survey.status === 'PUBLISHED' && <button type="button" className="secondary" disabled={busy} onClick={() => changeSurveyStatus(survey, 'close')}>Close</button>}
            {role === 'ADMIN' && <button type="button" className="secondary" onClick={() => { setResults({ survey: { id: survey.id, title: survey.title } }); setResultsPage(1); }}>View responses</button>}
            {role !== 'ADMIN' && survey.status === 'PUBLISHED' && employeeId && <button type="button" className="primary" disabled={Boolean(survey.myResponse)} onClick={() => setSelectedSurvey(survey)}>{survey.myResponse ? 'Submitted' : 'Answer survey'}</button>}
            {role !== 'ADMIN' && survey.status === 'PUBLISHED' && !employeeId && <small>Employee profile is required to respond.</small>}
          </div>
        </article>)}
        {loading && <p className="empty" role="status"><small>Loading surveys…</small></p>}
        {!loading && rows.length === 0 && <p className="empty"><small>{role === 'ADMIN' ? 'No company surveys yet. Create the first draft above.' : 'There are no published surveys right now.'}</small></p>}
        {surveys.meta?.pageCount > 1 && <nav className="pagination" aria-label="Survey pages">
          <button className="secondary" type="button" disabled={page <= 1 || loading} onClick={() => setPage((value) => value - 1)}><ChevronLeft size={15} /> Previous</button>
          <span>Page {page} of {surveys.meta.pageCount}</span>
          <button className="secondary" type="button" disabled={page >= surveys.meta.pageCount || loading} onClick={() => setPage((value) => value + 1)}>Next <ChevronRight size={15} /></button>
        </nav>}
      </section>

      {selectedSurvey && role !== 'ADMIN' && <section className="panel survey-answer-panel">
        <div className="panel-heading"><div><h3>{selectedSurvey.title}</h3><p>{selectedSurvey.description || 'You can submit one response.'}</p></div><button type="button" className="secondary" onClick={() => setSelectedSurvey(null)}>Cancel</button></div>
        <p className="survey-privacy-note">This survey is not anonymous. Company admins can see your answers. You can submit one response and cannot edit it later.</p>
        <form className="survey-answer-form" onSubmit={(event) => submitAnswers(event, selectedSurvey)}>
          {selectedSurvey.questions.map((question, index) => <fieldset key={question.id} className="survey-answer-question">
            <legend>{index + 1}. {question.prompt}{question.required ? ' *' : ' (optional)'}</legend>
            {question.type === 'TEXT' && <textarea name={`answer_${question.id}`} rows="3" maxLength="1000" required={question.required} />}
            {question.type === 'RATING' && <select name={`answer_${question.id}`} required={question.required} defaultValue=""><option value="">Choose a rating</option>{[1, 2, 3, 4, 5].map((rating) => <option key={rating} value={rating}>{rating} / 5</option>)}</select>}
            {question.type === 'SINGLE_CHOICE' && <select name={`answer_${question.id}`} required={question.required} defaultValue=""><option value="">Choose one</option>{question.options.map((option) => <option key={option} value={option}>{option}</option>)}</select>}
          </fieldset>)}
          <div className="form-actions"><button className="primary" disabled={busy}><Send size={14} /> {busy ? 'Submitting…' : 'Submit response'}</button></div>
        </form>
      </section>}

      {role === 'ADMIN' && results?.survey && <section className="panel survey-results">
        <div className="panel-heading"><div><h3><BarChart3 size={17} /> {results.survey.title || 'Survey responses'}</h3><p>{results.survey.responseCount ?? 'Loading'} response(s)</p></div><button type="button" className="secondary" onClick={() => setResults(null)}>Close results</button></div>
        {resultsLoading && <p className="empty" role="status"><small>Loading survey responses…</small></p>}
        {!resultsLoading && results.data?.length === 0 && <p className="empty"><small>No responses have been submitted yet.</small></p>}
        {!resultsLoading && results.data?.map((response) => <article className="survey-response-card" key={response.id}>
          <div className="survey-response-author"><b>{response.employee.firstName} {response.employee.lastName}</b><small>{response.employee.employeeCode} · submitted {formatDate(response.submittedAt)}</small></div>
          {(results.survey.questions || []).map((question) => {
            const answer = response.answers.find((item) => item.questionId === question.id);
            return <div className="survey-response-answer" key={question.id}><b>{question.prompt}</b><p>{answer?.value || 'No answer'}</p></div>;
          })}
        </article>)}
        {results.meta?.pageCount > 1 && <nav className="pagination" aria-label="Survey response pages">
          <button className="secondary" type="button" disabled={resultsPage <= 1 || resultsLoading} onClick={() => setResultsPage((value) => value - 1)}><ChevronLeft size={15} /> Previous</button>
          <span>Page {resultsPage} of {results.meta.pageCount}</span>
          <button className="secondary" type="button" disabled={resultsPage >= results.meta.pageCount || resultsLoading} onClick={() => setResultsPage((value) => value + 1)}>Next <ChevronRight size={15} /></button>
        </nav>}
      </section>}
    </div>
  );
}
