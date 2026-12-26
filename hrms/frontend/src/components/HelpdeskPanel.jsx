import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, LifeBuoy, MessageSquare, Send } from 'lucide-react';
import { api } from '../lib/api';
import './HelpdeskPanel.css';

const categories = ['ATTENDANCE', 'PAYROLL', 'LEAVE', 'ACCESS', 'WORKPLACE', 'OTHER'];
const priorities = ['LOW', 'NORMAL', 'HIGH', 'URGENT'];
const statuses = ['OPEN', 'IN_PROGRESS', 'WAITING_ON_EMPLOYEE', 'RESOLVED', 'CLOSED'];

function label(value) {
  return value.toLowerCase().replaceAll('_', ' ');
}

function formatDate(value) {
  return new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export default function HelpdeskPanel({ employeeId, refreshKey, onError }) {
  const [tickets, setTickets] = useState({ data: [], meta: { page: 1, pageCount: 0, total: 0 } });
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [selectedTicket, setSelectedTicket] = useState(null);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let active = true;
    const query = new URLSearchParams({ page: String(page), limit: '20' });
    if (statusFilter) query.set('status', statusFilter);
    setLoading(true);
    api(`/helpdesk?${query}`)
      .then((result) => {
        if (!active) return;
        setTickets(result);
        if (page > Math.max(1, result.meta?.pageCount || 0)) setPage(Math.max(1, result.meta?.pageCount || 0));
      })
      .catch((error) => { if (active) onError(error.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [page, statusFilter, refreshKey, revision, onError]);

  useEffect(() => {
    if (!selectedId) {
      setSelectedTicket(null);
      return undefined;
    }
    let active = true;
    setDetailLoading(true);
    api(`/helpdesk/${selectedId}`)
      .then((result) => { if (active) setSelectedTicket(result); })
      .catch((error) => { if (active) onError(error.message); })
      .finally(() => { if (active) setDetailLoading(false); });
    return () => { active = false; };
  }, [selectedId, revision, refreshKey, onError]);

  async function createTicket(event) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    setBusy(true);
    onError('');
    try {
      const ticket = await api('/helpdesk', {
        method: 'POST',
        body: JSON.stringify({
          subject: form.get('subject'),
          description: form.get('description'),
          category: form.get('category'),
          priority: form.get('priority'),
        }),
      });
      formElement.reset();
      setStatusFilter('');
      setPage(1);
      setSelectedId(ticket.id);
      setRevision((value) => value + 1);
    } catch (error) {
      onError(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function sendReply(event) {
    event.preventDefault();
    if (!selectedTicket) return;
    const formElement = event.currentTarget;
    const body = new FormData(formElement).get('body');
    setBusy(true);
    onError('');
    try {
      await api(`/helpdesk/${selectedTicket.id}/messages`, { method: 'POST', body: JSON.stringify({ body }) });
      formElement.reset();
      setRevision((value) => value + 1);
    } catch (error) {
      onError(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function updateStatus(status) {
    if (!selectedTicket) return;
    setBusy(true);
    onError('');
    try {
      await api(`/helpdesk/${selectedTicket.id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) });
      setRevision((value) => value + 1);
    } catch (error) {
      onError(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function closeTicket() {
    if (!selectedTicket) return;
    setBusy(true);
    onError('');
    try {
      await api(`/helpdesk/${selectedTicket.id}/close`, { method: 'POST', body: JSON.stringify({}) });
      setRevision((value) => value + 1);
    } catch (error) {
      onError(error.message);
    } finally {
      setBusy(false);
    }
  }

  const rows = tickets.data || [];
  return (
    <div className="helpdesk-workspace">
      {employeeId && <section className="panel">
        <div className="panel-heading"><div><h3>Open a helpdesk ticket</h3><p>Describe the issue. Your company support team can reply here.</p></div></div>
        <form className="helpdesk-form" onSubmit={createTicket}>
          <label>Subject<input name="subject" maxLength="160" required /></label>
          <label>Category<select name="category" defaultValue="OTHER">{categories.map((item) => <option key={item} value={item}>{label(item)}</option>)}</select></label>
          <label>Priority<select name="priority" defaultValue="NORMAL">{priorities.map((item) => <option key={item} value={item}>{label(item)}</option>)}</select></label>
          <label className="helpdesk-wide">Issue details<textarea name="description" rows="3" maxLength="4000" required /></label>
          <div className="form-actions helpdesk-wide"><button className="primary" disabled={busy}><LifeBuoy size={15} /> {busy ? 'Opening…' : 'Open ticket'}</button></div>
        </form>
      </section>}

      <div className="helpdesk-layout">
        <section className="panel table-panel helpdesk-list">
          <div className="panel-heading helpdesk-list-heading">
            <div><h3>Helpdesk tickets</h3><p>{tickets.meta?.total || 0} ticket(s) in this view</p></div>
            <label>Status<select aria-label="Filter helpdesk tickets by status" value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value); setPage(1); }}><option value="">All statuses</option>{statuses.map((item) => <option key={item} value={item}>{label(item)}</option>)}</select></label>
          </div>
          <div className="helpdesk-ticket-list">
            {rows.map((ticket) => <button key={ticket.id} type="button" className={`helpdesk-ticket ${selectedId === ticket.id ? 'selected' : ''}`} onClick={() => setSelectedId(ticket.id)}>
              <span className="helpdesk-ticket-title"><b>{ticket.subject}</b><span className={`pill ${label(ticket.status).replaceAll(' ', '-')}`}>{label(ticket.status)}</span></span>
              <small>{ticket.employee.firstName} {ticket.employee.lastName} · {label(ticket.category)} · {formatDate(ticket.updatedAt)}</small>
              <small className="helpdesk-priority">{label(ticket.priority)} priority{ticket.assignedTo?.displayName ? ` · assigned to ${ticket.assignedTo.displayName}` : ''}</small>
            </button>)}
          </div>
          {loading && <p className="empty" role="status"><small>Loading tickets…</small></p>}
          {!loading && rows.length === 0 && <p className="empty"><small>No helpdesk tickets match this view.</small></p>}
          {tickets.meta?.pageCount > 1 && <nav className="pagination" aria-label="Helpdesk ticket pages">
            <button className="secondary" type="button" disabled={page <= 1 || loading} onClick={() => setPage((value) => value - 1)}><ChevronLeft size={15} /> Previous</button>
            <span>Page {page} of {tickets.meta.pageCount}</span>
            <button className="secondary" type="button" disabled={page >= tickets.meta.pageCount || loading} onClick={() => setPage((value) => value + 1)}>Next <ChevronRight size={15} /></button>
          </nav>}
        </section>

        <section className="panel helpdesk-conversation" aria-live="polite">
          {!selectedId && <div className="empty helpdesk-empty"><MessageSquare size={22} /><b>Select a ticket</b><small>Its conversation and available actions will appear here.</small></div>}
          {detailLoading && <p className="empty" role="status"><small>Loading conversation…</small></p>}
          {!detailLoading && selectedId && !selectedTicket && <div className="empty helpdesk-empty"><b>Ticket could not be loaded</b><button className="secondary" type="button" onClick={() => setRevision((value) => value + 1)}>Try again</button></div>}
          {!detailLoading && selectedTicket && <>
            <div className="helpdesk-conversation-heading">
              <div><span className={`pill ${label(selectedTicket.status).replaceAll(' ', '-')}`}>{label(selectedTicket.status)}</span><h3>{selectedTicket.subject}</h3>
                <p>{selectedTicket.employee.firstName} {selectedTicket.employee.lastName} · {label(selectedTicket.category)} · {label(selectedTicket.priority)} priority</p>
              </div>
              {selectedTicket.canManage && selectedTicket.status !== 'CLOSED' && <label>Update status<select aria-label="Update ticket status" value={selectedTicket.status} disabled={busy} onChange={(event) => updateStatus(event.target.value)}>
                {!['IN_PROGRESS', 'WAITING_ON_EMPLOYEE', 'RESOLVED'].includes(selectedTicket.status) && <option value={selectedTicket.status}>{label(selectedTicket.status)}</option>}
                {['IN_PROGRESS', 'WAITING_ON_EMPLOYEE', 'RESOLVED'].map((item) => <option key={item} value={item}>{label(item)}</option>)}
              </select></label>}
              {selectedTicket.employee.id === employeeId && selectedTicket.status === 'RESOLVED' && <button className="secondary" type="button" disabled={busy} onClick={closeTicket}>Close resolved ticket</button>}
            </div>
            <div className="helpdesk-messages">
              <article className="helpdesk-message employee-message">
                <div><b>{selectedTicket.employee.firstName} {selectedTicket.employee.lastName}</b><time>{formatDate(selectedTicket.createdAt)}</time></div>
                <p>{selectedTicket.description}</p>
              </article>
              {(selectedTicket.messages || []).map((message) => <article key={message.id} className={`helpdesk-message ${message.isEmployee ? 'employee-message' : ''}`}>
                <div><b>{message.author.displayName || (message.isEmployee ? `${selectedTicket.employee.firstName} ${selectedTicket.employee.lastName}` : 'Support team')}</b><time>{formatDate(message.createdAt)}</time></div>
                <p>{message.body}</p>
              </article>)}
              {(selectedTicket.messages || []).length === 0 && <p className="empty"><small>No messages yet.</small></p>}
            </div>
            {selectedTicket.canReply && <form className="helpdesk-reply" onSubmit={sendReply}>
              <label htmlFor="helpdesk-reply-body">Reply</label>
              <textarea id="helpdesk-reply-body" name="body" rows="3" maxLength="4000" required />
              <button className="primary" disabled={busy}><Send size={14} /> Send reply</button>
            </form>}
            {!selectedTicket.canReply && <p className="helpdesk-closed-note">This ticket is closed and no longer accepts replies.</p>}
          </>}
        </section>
      </div>
    </div>
  );
}
