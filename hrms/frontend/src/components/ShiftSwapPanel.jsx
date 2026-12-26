import { useEffect, useState } from 'react';
import { api } from '../lib/api';

function displayDate(value) {
  const dateText = typeof value === 'string' ? value.slice(0, 10) : new Date(value).toISOString().slice(0, 10);
  return new Date(`${dateText}T00:00:00.000Z`).toLocaleDateString([], { timeZone: 'UTC' });
}

export default function ShiftSwapPanel({ role, onError, onRefresh }) {
  const [result, setResult] = useState({ data: [], meta: null });
  const [partners, setPartners] = useState({ data: [], meta: null });
  const [partnerPage, setPartnerPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [showForm, setShowForm] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([
      api('/shifts/swaps?limit=50'),
      role === 'ADMIN' ? Promise.resolve({ data: [], meta: null }) : api(`/shifts/swaps/partners?page=${partnerPage}&limit=50`),
    ]).then(([swaps, availablePartners]) => {
      if (active) {
        setResult(swaps);
        setPartners(availablePartners);
      }
    }).catch((error) => { if (active) onError(error.message); });
    return () => { active = false; };
  }, [role, partnerPage, revision, onError]);

  async function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    try {
      await api('/shifts/swaps', { method: 'POST', body: JSON.stringify({ partnerEmployeeId: form.get('partnerEmployeeId'), requesterDate: form.get('requesterDate'), partnerDate: form.get('partnerDate'), reason: form.get('reason') }) });
      setShowForm(false);
      setRevision((value) => value + 1);
      await onRefresh();
    } catch (error) { onError(error.message); }
    finally { setBusy(false); }
  }

  async function respond(request, accept) {
    try {
      await api(`/shifts/swaps/${request.id}/partner-response`, { method: 'POST', body: JSON.stringify({ accept }) });
      setRevision((value) => value + 1);
      await onRefresh();
    } catch (error) { onError(error.message); }
  }

  async function cancel(request) {
    try {
      await api(`/shifts/swaps/${request.id}/cancel`, { method: 'POST', body: JSON.stringify({}) });
      setRevision((value) => value + 1);
      await onRefresh();
    } catch (error) { onError(error.message); }
  }

  const swaps = result.data || [];
  const canRequest = role !== 'ADMIN';

  return <section className="panel table-panel shift-swap-panel">
    <header className="panel-heading"><div><h3>Shift swaps</h3><p>Both employees must agree before a manager or admin approves the change.</p></div>{canRequest && <button className="secondary" type="button" onClick={() => setShowForm((value) => !value)}>{showForm ? 'Close request' : 'Request a swap'}</button>}</header>
    {showForm && canRequest && <form className="form-card shift-swap-form" onSubmit={submit}>
      <label>Swap with<select name="partnerEmployeeId" required defaultValue=""><option value="" disabled>Select a colleague</option>{partners.data.map((employee) => <option key={employee.id} value={employee.id}>{employee.firstName} {employee.lastName} · {employee.employeeCode}{employee.shift ? ` · ${employee.shift.name}` : ''}</option>)}</select></label>
      <label>Your scheduled date<input name="requesterDate" type="date" required /></label>
      <label>Partner’s scheduled date<input name="partnerDate" type="date" required /></label>
      <label className="wide-field">Reason<input name="reason" required maxLength="500" /></label>
      <small className="form-help">Dates must be different scheduled workdays within the next 90 days. Approved leave, holidays, rostered offs and dates with existing attendance cannot be swapped.</small>
      {partners.meta?.pageCount > 1 && <div className="swap-partner-pages"><button className="link" type="button" disabled={partnerPage <= 1} onClick={() => setPartnerPage((page) => page - 1)}>Previous colleagues</button><span>Page {partnerPage} of {partners.meta.pageCount}</span><button className="link" type="button" disabled={partnerPage >= partners.meta.pageCount} onClick={() => setPartnerPage((page) => page + 1)}>Next colleagues</button></div>}
      <div className="form-actions"><button className="primary" disabled={busy || partners.data.length === 0}>Send to partner</button><button className="secondary" type="button" onClick={() => setShowForm(false)}>Cancel</button></div>
      {partners.data.length === 0 && <small>No other active employees are available.</small>}
    </form>}
    <div className="table-scroll"><table><thead><tr><th>REQUESTER</th><th>PARTNER</th><th>SHIFT DATES</th><th>STATUS</th><th>ACTION</th></tr></thead><tbody>
      {swaps.map((swap) => <tr key={swap.id}>
        <td>{swap.requester.firstName} {swap.requester.lastName}</td><td>{swap.partner.firstName} {swap.partner.lastName}</td>
        <td>{displayDate(swap.requesterDate)} ({swap.requesterShift.name}) ↔ {displayDate(swap.partnerDate)} ({swap.partnerShift.name})</td>
        <td><span className="pill">{swap.status.toLowerCase().replaceAll('_', ' ')}</span></td>
        <td className="shift-swap-actions">{swap.isPartner && swap.status === 'PENDING_PARTNER' ? <><button className="link" type="button" onClick={() => respond(swap, true)}>Accept</button><button className="link danger-link" type="button" onClick={() => respond(swap, false)}>Decline</button></> : null}{swap.isRequester && ['PENDING_PARTNER', 'PENDING_APPROVAL'].includes(swap.status) && <button className="link danger-link" type="button" onClick={() => cancel(swap)}>Cancel</button>}</td>
      </tr>)}
    </tbody></table></div>
    {swaps.length === 0 && <p className="empty"><small>No shift swap requests yet.</small></p>}
  </section>;
}
