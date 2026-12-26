import { useEffect, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Plus, X } from 'lucide-react';
import { api } from '../lib/api';

const categories = ['TRANSPORT', 'MEALS', 'LODGING', 'SUPPLIES', 'COMMUNICATION', 'OTHER'];
const statuses = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'];

function formatExpenseDate(value) {
  return new Date(value).toLocaleDateString(undefined, { timeZone: 'UTC', year: 'numeric', month: 'short', day: 'numeric' });
}

function formatAmount(claim) {
  return `${claim.currency} ${claim.amount}`;
}

function TableRows({ claims, role, onCancel, actingId }) {
  return claims.map((claim) => (
    <tr key={claim.id}>
      <td>{formatExpenseDate(claim.expenseDate)}</td>
      {role !== 'EMPLOYEE' && <td>{claim.employee.firstName} {claim.employee.lastName}<small>{claim.employee.employeeCode}</small></td>}
      <td>{claim.category.toLowerCase().replace('_', ' ')}</td>
      <td>{claim.merchant || '—'}<small>{claim.description}</small></td>
      <td>{formatAmount(claim)}</td>
      <td><span className={`pill ${claim.status.toLowerCase()}`}>{claim.status.toLowerCase()}</span>{claim.reviewedBy?.displayName && <small>Reviewed by {claim.reviewedBy.displayName}</small>}{claim.decisionNote && <small>{claim.decisionNote}</small>}</td>
      <td>{claim.canCancel && <button className="link" type="button" disabled={actingId === claim.id} onClick={() => onCancel(claim)}>Cancel</button>}</td>
    </tr>
  ));
}

export function ExpensePanel({ role, employeeId, refreshKey, onError }) {
  const [claims, setClaims] = useState({ data: [], meta: { page: 1, pageCount: 0, total: 0 } });
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [actingId, setActingId] = useState(null);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const query = new URLSearchParams({ page: String(page), limit: '25' });
    if (status) query.set('status', status);
    api(`/expenses?${query}`)
      .then((result) => {
        if (!active) return;
        setClaims(result);
        const lastPage = Math.max(1, result.meta?.pageCount || 0);
        if (page > lastPage) setPage(lastPage);
      })
      .catch((error) => { if (active) onError(error.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [page, status, revision, refreshKey, onError]);

  async function submit(event) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    setBusy(true);
    onError('');
    try {
      await api('/expenses', {
        method: 'POST',
        body: JSON.stringify({
          amount: String(form.get('amount')),
          currency: String(form.get('currency')).toUpperCase(),
          category: form.get('category'),
          expenseDate: form.get('expenseDate'),
          merchant: form.get('merchant'),
          description: form.get('description'),
        }),
      });
      formElement.reset();
      setPage(1);
      setStatus('');
      setRevision((value) => value + 1);
    } catch (error) {
      onError(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function cancel(claim) {
    setActingId(claim.id);
    onError('');
    try {
      await api(`/expenses/${claim.id}/cancel`, { method: 'POST', body: JSON.stringify({}) });
      setRevision((value) => value + 1);
    } catch (error) {
      onError(error.message);
    } finally {
      setActingId(null);
    }
  }

  const rows = claims.data || [];
  return (
    <div className="expense-workspace">
      {employeeId ? <section className="panel">
        <div className="panel-heading"><div><h3>New expense claim</h3><p>Submit a claim for an expense from the last 180 days. Future dates are not accepted.</p></div></div>
        <form className="expense-form" onSubmit={submit}>
          <label>Amount<input name="amount" type="number" min="0.01" max="1000000" step="0.01" required /></label>
          <label>Currency<input name="currency" maxLength="3" minLength="3" pattern="[A-Za-z]{3}" defaultValue="INR" required /></label>
          <label>Category<select name="category" defaultValue="TRANSPORT" required>{categories.map((category) => <option key={category} value={category}>{category.toLowerCase().replace('_', ' ')}</option>)}</select></label>
          <label>Expense date<input name="expenseDate" type="date" required /></label>
          <label>Merchant or vendor<input name="merchant" maxLength="120" /></label>
          <label className="expense-wide">Description<textarea name="description" rows="3" maxLength="1200" required /></label>
          <p className="form-hint expense-wide">Receipt uploads are disabled until persistent secure storage is configured. Keep original receipts according to company policy.</p>
          <div className="form-actions expense-wide"><button className="primary" disabled={busy}>{busy ? 'Submitting…' : <><Plus size={15} /> Submit claim</>}</button></div>
        </form>
      </section> : role === 'ADMIN' && <section className="panel empty">
        <b>This admin account is not linked to an employee profile.</b>
        <small>Only linked employee profiles can submit expense claims. You can still review claims submitted by your company.</small>
      </section>}

      <section className="panel table-panel">
        <div className="panel-heading expense-list-heading">
          <div><h3>Expense history</h3><p>{claims.meta?.total || 0} claim(s) in this view</p></div>
          <label>Status<select aria-label="Filter expense claims by status" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}><option value="">All statuses</option>{statuses.map((item) => <option key={item} value={item}>{item.toLowerCase()}</option>)}</select></label>
        </div>
        <div className="table-scroll"><table><thead><tr><th>DATE</th>{role !== 'EMPLOYEE' && <th>EMPLOYEE</th>}<th>CATEGORY</th><th>MERCHANT / DESCRIPTION</th><th>AMOUNT</th><th>STATUS</th><th>ACTION</th></tr></thead>
          <tbody><TableRows claims={rows} role={role} onCancel={cancel} actingId={actingId} /></tbody>
        </table></div>
        {loading && <p className="empty" role="status"><small>Loading expense claims…</small></p>}
        {!loading && rows.length === 0 && <p className="empty"><small>No expense claims match this view.</small></p>}
        {claims.meta?.pageCount > 1 && <nav className="pagination" aria-label="Expense history pages">
          <button className="secondary" type="button" disabled={page <= 1 || loading} onClick={() => setPage((value) => value - 1)}><ChevronLeft size={15} /> Previous</button>
          <span>Page {page} of {claims.meta.pageCount}</span>
          <button className="secondary" type="button" disabled={page >= claims.meta.pageCount || loading} onClick={() => setPage((value) => value + 1)}>Next <ChevronRight size={15} /></button>
        </nav>}
      </section>
    </div>
  );
}

export function ExpenseApprovalsPanel({ refreshKey, onError }) {
  const [claims, setClaims] = useState({ data: [], meta: { page: 1, pageCount: 0 } });
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    api(`/expenses?status=PENDING&reviewable=true&page=${page}&limit=25`)
      .then((result) => {
        if (!active) return;
        setClaims(result);
        const lastPage = Math.max(1, result.meta?.pageCount || 0);
        if (page > lastPage) setPage(lastPage);
      })
      .catch((error) => { if (active) onError(error.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [page, revision, refreshKey, onError]);

  const rows = (claims.data || []).filter((claim) => claim.canDecide);
  return (
    <section className="panel table-panel regularization-panel">
      <div className="panel-heading"><div><h3>Expense approvals</h3><p>Review your direct reports’ claims or company claims as an admin.</p></div></div>
      <div className="table-scroll"><table><thead><tr><th>EMPLOYEE</th><th>DATE / CATEGORY</th><th>MERCHANT / DESCRIPTION</th><th>AMOUNT</th><th>DECISION</th></tr></thead>
        <tbody>{rows.map((claim) => <ExpenseDecisionRow key={claim.id} claim={claim} onError={onError} onDecided={() => setRevision((value) => value + 1)} />)}</tbody>
      </table></div>
      {loading && <p className="empty" role="status"><small>Loading expense approvals…</small></p>}
      {!loading && rows.length === 0 && <p className="empty"><small>No expense claims are waiting for your review.</small></p>}
      {claims.meta?.pageCount > 1 && <nav className="pagination" aria-label="Expense approval pages">
        <button className="secondary" type="button" disabled={page <= 1 || loading} onClick={() => setPage((value) => value - 1)}><ChevronLeft size={15} /> Previous</button>
        <span>Page {page} of {claims.meta.pageCount}</span>
        <button className="secondary" type="button" disabled={page >= claims.meta.pageCount || loading} onClick={() => setPage((value) => value + 1)}>Next <ChevronRight size={15} /></button>
      </nav>}
    </section>
  );
}

function ExpenseDecisionRow({ claim, onError, onDecided }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  async function decide(decision) {
    if (decision === 'REJECT' && !note.trim()) {
      onError('Add a reason before rejecting this claim.');
      return;
    }
    setBusy(true);
    onError('');
    try {
      await api(`/expenses/${claim.id}/decision`, {
        method: 'PATCH',
        body: JSON.stringify({ decision, decisionNote: note.trim() || undefined }),
      });
      onDecided();
    } catch (error) {
      onError(error.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <tr>
      <td>{claim.employee.firstName} {claim.employee.lastName}<small>{claim.employee.employeeCode}</small></td>
      <td>{formatExpenseDate(claim.expenseDate)}<small>{claim.category.toLowerCase().replace('_', ' ')}</small></td>
      <td>{claim.merchant || '—'}<small>{claim.description}</small></td>
      <td>{formatAmount(claim)}</td>
      <td className="expense-decision-cell">
        <input aria-label={`Decision note for ${claim.employee.firstName} ${claim.employee.lastName}`} value={note} maxLength="500" placeholder="Reason if rejecting" onChange={(event) => setNote(event.target.value)} />
        <div><button className="link" type="button" disabled={busy} onClick={() => decide('APPROVE')}><Check size={14} /> Approve</button>
          <button className="link danger-link" type="button" disabled={busy || !note.trim()} onClick={() => decide('REJECT')}><X size={14} /> Reject</button></div>
      </td>
    </tr>
  );
}
