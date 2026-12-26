import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { api } from '../lib/api';

function localDateString(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function addDays(dateText, amount) {
  const date = new Date(`${dateText}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

function mondayOf(date) {
  const result = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const daysSinceMonday = (result.getDay() + 6) % 7;
  result.setDate(result.getDate() - daysSinceMonday);
  return localDateString(result);
}

function dateHeading(dateText) {
  const date = new Date(`${dateText}T00:00:00.000Z`);
  return new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(date);
}

export default function RosterPanel({ role, shifts, onError }) {
  const [from, setFrom] = useState(() => mondayOf(new Date()));
  const [cursorHistory, setCursorHistory] = useState([null]);
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [savingEmployeeId, setSavingEmployeeId] = useState(null);
  const [revision, setRevision] = useState(0);
  const cursor = cursorHistory[cursorHistory.length - 1];
  const dates = useMemo(() => Array.from({ length: 7 }, (_, index) => addDays(from, index)), [from]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const params = new URLSearchParams({ from, limit: '50' });
    if (cursor) params.set('cursor', cursor);
    api(`/shifts/roster?${params.toString()}`)
      .then((data) => { if (active) setResult(data); })
      .catch((error) => { if (active) onError(error.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [from, cursor, revision, shifts, onError]);

  const overrides = new Map((result?.overrides || []).map((item) => [`${item.employeeId}:${item.date.slice(0, 10)}`, item]));

  function changeWeek(days) {
    setFrom((value) => addDays(value, days));
    setCursorHistory([null]);
  }

  async function updateCell(employeeId, date, value) {
    setSavingEmployeeId(employeeId);
    try {
      await api('/shifts/roster', {
        method: 'POST',
        body: JSON.stringify({
          employeeId,
          date,
          isOff: value === 'OFF',
          shiftId: value === 'DEFAULT' || value === 'OFF' ? null : value,
        }),
      });
      setRevision((current) => current + 1);
    } catch (error) {
      onError(error.message);
    } finally {
      setSavingEmployeeId(null);
    }
  }

  const employees = result?.employees || [];
  const canEdit = role === 'ADMIN';

  return <section className="panel table-panel roster-panel">
    <div className="roster-header"><div><h3>Weekly roster</h3><p>View or assign per-day shift overrides</p></div><div className="roster-week-controls"><button className="secondary" type="button" aria-label="Previous week" onClick={() => changeWeek(-7)}><ChevronLeft size={16} /></button><b>{dateHeading(from)} – {dateHeading(dates[6])}</b><button className="secondary" type="button" aria-label="Next week" onClick={() => changeWeek(7)}><ChevronRight size={16} /></button></div></div>
    <div className="roster-table-scroll"><table><thead><tr><th>EMPLOYEE</th>{dates.map((date) => <th key={date}>{dateHeading(date)}</th>)}</tr></thead><tbody>
      {employees.map((employee) => <tr key={employee.id}><td><b>{employee.firstName} {employee.lastName}</b><small>{employee.employeeCode}</small></td>{dates.map((date) => {
        const override = overrides.get(`${employee.id}:${date}`);
        const selected = override ? (override.isOff ? 'OFF' : override.shiftId || 'DEFAULT') : 'DEFAULT';
        const display = override?.isOff ? 'Off' : override?.shift?.name || employee.shift?.name || 'Default shift';
        return <td key={date}>
          {canEdit ? <select aria-label={`Roster for ${employee.firstName} ${employee.lastName} on ${date}`} value={selected} disabled={savingEmployeeId === employee.id || date < result?.today || date > result?.latestRosterDate} onChange={(event) => updateCell(employee.id, date, event.target.value)}>
            <option value="DEFAULT">{employee.shift?.name || 'Default shift'}</option><option value="OFF">Weekly off</option>{(result?.shifts || shifts || []).map((shift) => <option key={shift.id} value={shift.id}>{shift.name}</option>)}
          </select> : <span className={override?.isOff ? 'roster-off' : 'roster-default'}>{display}</span>}
        </td>;
      })}</tr>)}
    </tbody></table></div>
    {loading && <p className="empty" role="status"><small>Loading roster…</small></p>}
    {!loading && employees.length === 0 && <p className="empty"><small>No employees in this roster view.</small></p>}
    <div className="roster-footer"><span>Page {cursorHistory.length}{result?.meta?.nextCursor ? ' · more employees available' : ''}</span><div><button className="secondary" type="button" disabled={loading || cursorHistory.length === 1} onClick={() => setCursorHistory((items) => items.slice(0, -1))}>Previous employees</button><button className="secondary" type="button" disabled={loading || !result?.meta?.nextCursor} onClick={() => setCursorHistory((items) => [...items, result.meta.nextCursor])}>Next employees</button></div></div>
    {!canEdit && <small className="roster-view-note">Managers can view their direct reports. Only admins can change roster assignments.</small>}
  </section>;
}
