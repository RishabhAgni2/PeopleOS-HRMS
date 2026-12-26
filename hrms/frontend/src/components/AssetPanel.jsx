import { useEffect, useState } from 'react';
import { api } from '../lib/api';

export default function AssetPanel({ role, refreshKey, onRefresh, onError }) {
  const [result, setResult] = useState({ data: [], meta: { page: 1, pageCount: 0, total: 0 } });
  const [employeeResults, setEmployeeResults] = useState([]);
  const [employeeSearch, setEmployeeSearch] = useState('');
  const [selectedEmployeeId, setSelectedEmployeeId] = useState('');
  const [assigningAssetId, setAssigningAssetId] = useState(null);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('ALL');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [showForm, setShowForm] = useState(false);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      const params = new URLSearchParams({ page: String(page), limit: '25', status });
      if (search.trim()) params.set('q', search.trim());
      try {
        const assets = await api(`/assets?${params.toString()}`);
        if (active) setResult(assets);
      } catch (error) {
        if (active) onError(error.message);
      } finally {
        if (active) setLoading(false);
      }
    }, 180);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [page, role, search, status, refreshKey, onError]);

  useEffect(() => {
    if (role !== 'ADMIN' || !assigningAssetId) return undefined;
    let active = true;
    const timer = window.setTimeout(async () => {
      const params = new URLSearchParams({ page: '1', limit: '25', status: 'ACTIVE' });
      if (employeeSearch.trim()) params.set('q', employeeSearch.trim());
      try {
        const directory = await api(`/employees?${params.toString()}`);
        if (active) setEmployeeResults(directory.data || []);
      } catch (error) {
        if (active) onError(error.message);
      }
    }, 180);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [assigningAssetId, employeeSearch, onError, role]);

  async function submitAsset(event) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    setBusy(true);
    onError('');
    try {
      await api('/assets', {
        method: 'POST',
        body: JSON.stringify({
          assetCode: form.get('assetCode'),
          name: form.get('name'),
          category: form.get('category'),
          serialNumber: form.get('serialNumber'),
          notes: form.get('notes'),
        }),
      });
      setShowForm(false);
      formElement.reset();
      await onRefresh();
    } catch (error) {
      onError(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function assignAsset(asset) {
    if (!selectedEmployeeId) {
      onError('Select an active employee first.');
      return;
    }
    setBusy(true);
    onError('');
    try {
      await api(`/assets/${asset.id}/assign`, { method: 'POST', body: JSON.stringify({ employeeId: selectedEmployeeId }) });
      setAssigningAssetId(null);
      setSelectedEmployeeId('');
      setEmployeeSearch('');
      await onRefresh();
    } catch (error) {
      onError(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function returnAsset(assignment) {
    const returnNotes = window.prompt('Optional return or condition notes', '');
    if (returnNotes === null) return;
    setBusy(true);
    onError('');
    try {
      await api(`/assets/assignments/${assignment.id}/return`, {
        method: 'POST',
        body: JSON.stringify({ returnNotes }),
      });
      await onRefresh();
    } catch (error) {
      onError(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function retireAsset(asset) {
    if (!window.confirm(`Retire ${asset.assetCode} (${asset.name})? This cannot be undone.`)) return;
    setBusy(true);
    onError('');
    try {
      await api(`/assets/${asset.id}/retire`, { method: 'POST', body: JSON.stringify({}) });
      await onRefresh();
    } catch (error) {
      onError(error.message);
    } finally {
      setBusy(false);
    }
  }

  const assets = result.data || [];
  const isAdmin = role === 'ADMIN';
  return <section className="panel table-panel asset-panel">
    <div className="table-head">
      <div><h3>Company assets</h3><p>{isAdmin ? `${result.meta?.total || 0} registered assets` : 'Assets assigned to you and your direct reports'}</p></div>
      {isAdmin && <button className="primary" type="button" onClick={() => setShowForm((value) => !value)}>{showForm ? 'Close' : 'Add asset'}</button>}
    </div>

    {showForm && isAdmin && <form className="form-card asset-form" onSubmit={submitAsset}>
      <label>Asset code<input name="assetCode" required maxLength="60" placeholder="LAP-001" /></label>
      <label>Asset name<input name="name" required maxLength="120" placeholder="Laptop" /></label>
      <label>Category<input name="category" required maxLength="60" placeholder="Computer" /></label>
      <label>Serial number<input name="serialNumber" maxLength="120" /></label>
      <label className="wide-field">Notes<textarea name="notes" maxLength="500" /></label>
      <div className="form-actions"><button className="primary" disabled={busy}>Save asset</button><button className="secondary" type="button" onClick={() => setShowForm(false)}>Cancel</button></div>
    </form>}

    <div className="directory-controls asset-controls">
      <label>Search assets<input type="search" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Name, code, category or serial number" /></label>
      {isAdmin && <label>Status<select value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}><option value="ALL">All assets</option><option value="AVAILABLE">Available</option><option value="ASSIGNED">Assigned</option><option value="RETIRED">Retired</option></select></label>}
    </div>

    <div className="table-scroll"><table><thead><tr><th>ASSET</th><th>CATEGORY</th><th>SERIAL</th><th>STATUS</th><th>ASSIGNED TO</th>{isAdmin && <th>ACTIONS</th>}</tr></thead>
      <tbody>{assets.map((asset) => {
        const activeAssignment = asset.assignments.find((assignment) => !assignment.returnedAt);
        return <tr key={asset.id}>
          <td><b>{asset.name}</b><small>{asset.assetCode}</small>{asset.notes && <small>{asset.notes}</small>}</td>
          <td>{asset.category}</td>
          <td>{asset.serialNumber || '—'}</td>
          <td><span className="pill">{asset.status.toLowerCase()}</span></td>
          <td>{activeAssignment ? `${activeAssignment.employee.firstName} ${activeAssignment.employee.lastName}` : '—'}</td>
          {isAdmin && <td className="asset-actions">
            {asset.status === 'AVAILABLE' && <div className="asset-assign">
              {assigningAssetId === asset.id ? <>
                <label className="asset-employee-search">Find an active employee<input type="search" value={employeeSearch} onChange={(event) => { setEmployeeSearch(event.target.value); setSelectedEmployeeId(''); setEmployeeResults([]); }} placeholder="Name, code or email" /></label>
                <select aria-label={`Choose an employee for ${asset.name}`} value={selectedEmployeeId} onChange={(event) => setSelectedEmployeeId(event.target.value)}><option value="">Select employee</option>{employeeResults.map((employee) => <option key={employee.id} value={employee.id}>{employee.firstName} {employee.lastName} · {employee.employeeCode}</option>)}</select>
                <button className="link" type="button" disabled={busy || !selectedEmployeeId} onClick={() => assignAsset(asset)}>Confirm assignment</button>
                <button className="link" type="button" onClick={() => { setAssigningAssetId(null); setSelectedEmployeeId(''); }}>Cancel</button>
              </> : <button className="link" type="button" onClick={() => { setAssigningAssetId(asset.id); setSelectedEmployeeId(''); setEmployeeSearch(''); }}>Assign</button>}
              <button className="link danger-link" type="button" disabled={busy} onClick={() => retireAsset(asset)}>Retire</button>
            </div>}
            {activeAssignment && <button className="link" type="button" disabled={busy} onClick={() => returnAsset(activeAssignment)}>Record return</button>}
            {asset.assignments.length > 0 && <details className="asset-history"><summary>History</summary>{asset.assignments.map((assignment) => <p key={assignment.id}><b>{assignment.employee.firstName} {assignment.employee.lastName}</b> · {new Date(assignment.assignedAt).toLocaleDateString()}{assignment.returnedAt ? ` to ${new Date(assignment.returnedAt).toLocaleDateString()}` : ' · current'}</p>)}</details>}
          </td>}
        </tr>;
      })}</tbody>
    </table></div>
    {loading && <p className="empty" role="status"><small>Loading assets…</small></p>}
    {!loading && assets.length === 0 && <p className="empty"><small>{search ? 'No assets match this search.' : 'No assets are available in this view yet.'}</small></p>}
    {result.meta?.pageCount > 1 && <nav className="pagination" aria-label="Asset pages"><button className="secondary" type="button" disabled={page <= 1 || loading} onClick={() => setPage((current) => current - 1)}>Previous</button><span>Page {page} of {result.meta.pageCount}</span><button className="secondary" type="button" disabled={page >= result.meta.pageCount || loading} onClick={() => setPage((current) => current + 1)}>Next</button></nav>}
  </section>;
}
