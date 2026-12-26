import { Fragment, useEffect, useState } from 'react';
import { Building2, Check, Clock3, Download, MapPin, Megaphone, Plus } from 'lucide-react';
import { api, downloadApiFile } from '../lib/api';
import RosterPanel from '../components/RosterPanel';
import ShiftSwapPanel from '../components/ShiftSwapPanel';
import AssetPanel from '../components/AssetPanel';
import { ExpenseApprovalsPanel, ExpensePanel } from '../components/ExpensePanel';
import HelpdeskPanel from '../components/HelpdeskPanel';
import SurveyPanel from '../components/SurveyPanel';

export default function WorkspacePage({ tab, data, role, employeeId, timezone, onRefresh, onError, onNavigate }) {
  const [showForm, setShowForm] = useState(false);
  const [showBalanceForm, setShowBalanceForm] = useState(false);
  const [payrollEmployeeId, setPayrollEmployeeId] = useState(null);
  const [showPayrollRunForm, setShowPayrollRunForm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [inviteCode, setInviteCode] = useState('');
  const [directoryResult, setDirectoryResult] = useState(null);
  const [directorySearch, setDirectorySearch] = useState('');
  const [directoryStatus, setDirectoryStatus] = useState(role === 'EMPLOYEE' ? 'ALL' : 'ACTIVE');
  const [directoryPage, setDirectoryPage] = useState(1);
  const [directoryLoading, setDirectoryLoading] = useState(false);
  const [directoryRevision, setDirectoryRevision] = useState(0);
  const [payrollDirectory, setPayrollDirectory] = useState({ data: [], meta: null });
  const [payrollDirectoryPage, setPayrollDirectoryPage] = useState(1);
  const [payrollDirectoryLoading, setPayrollDirectoryLoading] = useState(false);
  const [payrollDirectoryRevision, setPayrollDirectoryRevision] = useState(0);
  const [editingEmployeeId, setEditingEmployeeId] = useState(null);
  const [rehireEmployeeId, setRehireEmployeeId] = useState(null);
  const [showInvitations, setShowInvitations] = useState(false);
  const [showCsvImport, setShowCsvImport] = useState(false);
  const [bulkImportResult, setBulkImportResult] = useState(null);
  const [reconcileDate, setReconcileDate] = useState('');
  const [reconcileCursor, setReconcileCursor] = useState(null);
  const [reconcileTotals, setReconcileTotals] = useState(null);
  const [leaveMonth, setLeaveMonth] = useState(() => monthInputValue(timezone));

  useEffect(() => {
    if (tab !== 'People') return undefined;
    let active = true;
    const timer = window.setTimeout(async () => {
      setDirectoryLoading(true);
      const params = new URLSearchParams({ page: String(directoryPage), limit: '25', status: directoryStatus });
      if (directorySearch.trim()) params.set('q', directorySearch.trim());
      try {
        const result = await api(`/employees?${params.toString()}`);
        if (active) setDirectoryResult(result);
      } catch (error) {
        if (active) onError(error.message);
      } finally {
        if (active) setDirectoryLoading(false);
      }
    }, 250);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [tab, directorySearch, directoryStatus, directoryPage, directoryRevision, onError]);

  useEffect(() => {
    if (tab !== 'Payroll') return undefined;
    let active = true;
    setPayrollDirectoryLoading(true);
    api(`/payroll/compensation?page=${payrollDirectoryPage}&limit=100`)
      .then((result) => { if (active) setPayrollDirectory(result); })
      .catch((error) => { if (active) onError(error.message); })
      .finally(() => { if (active) setPayrollDirectoryLoading(false); });

    return () => { active = false; };
  }, [tab, payrollDirectoryPage, payrollDirectoryRevision, onError]);

  async function submitRequest(path, body, method = 'POST') {
    setBusy(true);
    onError('');
    try {
      const result = await api(path, { method, body: JSON.stringify(body) });
      if (result.inviteCode) setInviteCode(result.inviteCode);
      if (path === '/employees' || path.endsWith('/rehire')) setDirectoryRevision((value) => value + 1);
      if (path.endsWith('/rehire')) setRehireEmployeeId(null);
      setShowForm(false);
      if (path === '/payroll/runs') setShowPayrollRunForm(false);
      if (path.startsWith('/payroll/compensation/')) {
        setPayrollEmployeeId(null);
        setPayrollDirectoryRevision((revision) => revision + 1);
      }
      if (path === '/requests/leave/balances/adjust') setShowBalanceForm(false);
      await onRefresh();
    } catch (error) {
      onError(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function importCsv(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const file = form.elements.csv.files?.[0];
    if (!file) return;
    setBusy(true);
    onError('');
    setBulkImportResult(null);
    try {
      const result = await api('/employees/import.csv', { method: 'POST', body: JSON.stringify({ csv: await file.text() }) });
      setBulkImportResult(result);
      setShowCsvImport(false);
      setDirectoryRevision((value) => value + 1);
      await onRefresh();
    } catch (error) {
      onError(error.message);
    } finally {
      setBusy(false);
      form.reset();
    }
  }

  async function reconcileAttendance(event) {
    event.preventDefault();
    setBusy(true);
    onError('');
    try {
      const result = await api('/attendance/reconcile', {
        method: 'POST',
        body: JSON.stringify({ date: reconcileDate, ...(reconcileCursor ? { cursor: reconcileCursor } : {}) }),
      });
      setReconcileCursor(result.nextCursor || null);
      setReconcileTotals((previous) => ({
        processedEmployees: (previous?.processedEmployees || 0) + result.processedEmployees,
        createdAbsent: (previous?.createdAbsent || 0) + result.createdAbsent,
        raceSkipped: (previous?.raceSkipped || 0) + (result.raceSkipped || 0),
        alreadyRecorded: (previous?.alreadyRecorded || 0) + result.summary.alreadyRecorded,
        weeklyOff: (previous?.weeklyOff || 0) + result.summary.weeklyOff,
        onLeave: (previous?.onLeave || 0) + result.summary.onLeave,
        holiday: (previous?.holiday || 0) + result.summary.holiday,
        complete: result.complete,
      }));
      await onRefresh();
    } catch (error) {
      onError(error.message);
    } finally {
      setBusy(false);
    }
  }

  if (tab === 'People') {
    const directory = directoryResult || { data: [], meta: { page: 1, pageCount: 0, total: 0 } };
    const employees = directory.data || [];
    return (
      <section className="panel table-panel">
        <PageHeader title="Employees" detail={`${directory.meta?.total || 0} people in your company`} actionLabel={role === 'ADMIN' ? 'Add employee' : null} onAction={() => setShowForm(!showForm)} />
        {showForm && role === 'ADMIN' && <EmployeeForm busy={busy} onCancel={() => setShowForm(false)} onSubmit={(body) => submitRequest('/employees', body)} onError={onError} />}
        {inviteCode && <div className="invite-result" role="status"><b>One-time invitation code</b><code>{inviteCode}</code><small>Share it through a trusted channel. It expires in seven days.</small><button className="link" type="button" onClick={() => setInviteCode('')}>Dismiss</button></div>}
        {bulkImportResult && <section className="bulk-import-result" role="status"><b>{bulkImportResult.importedCount} employees imported</b><small>{bulkImportResult.message}</small><div className="table-scroll"><table><thead><tr><th>Employee</th><th>Role</th><th>One-time invite code</th></tr></thead><tbody>{bulkImportResult.invitations.map((item) => <tr key={item.id}><td>{item.firstName} {item.lastName} · {item.employeeCode}</td><td>{item.role.toLowerCase()}</td><td><code>{item.inviteCode}</code></td></tr>)}</tbody></table></div><button className="link" type="button" onClick={() => setBulkImportResult(null)}>Dismiss codes</button></section>}
        {showCsvImport && role === 'ADMIN' && <form className="bulk-import-form" onSubmit={importCsv}><b>Import up to 100 employees from CSV</b><small>Required columns in this exact order: firstName, lastName, employeeCode, workEmail, phone, departmentId, managerEmployeeCode, shiftId, joiningDate, role. Manager codes must already belong to an active manager in this company. All rows import together or none do.</small><button className="link" type="button" onClick={downloadEmployeeCsvTemplate}>Download CSV template</button><label>CSV file<input name="csv" type="file" accept=".csv,text/csv" required /></label><div className="form-actions"><button className="primary" disabled={busy}>Validate and import</button><button className="secondary" type="button" onClick={() => setShowCsvImport(false)}>Cancel</button></div></form>}
        <div className="directory-controls">
          <label>Search employees<input type="search" value={directorySearch} onChange={(event) => { setDirectorySearch(event.target.value); setDirectoryPage(1); }} placeholder="Name, employee code or email" /></label>
          {role === 'ADMIN' && <label>Status<select value={directoryStatus} onChange={(event) => { setDirectoryStatus(event.target.value); setDirectoryPage(1); }}><option value="ACTIVE">Active</option><option value="INACTIVE">Inactive</option><option value="ALL">All statuses</option></select></label>}
          {role === 'ADMIN' && <button className="secondary" type="button" onClick={() => setShowInvitations((value) => !value)}>{showInvitations ? 'Hide invitations' : 'Pending invitations'}</button>}
          {role === 'ADMIN' && <button className="secondary" type="button" onClick={() => setShowCsvImport((value) => !value)}>{showCsvImport ? 'Hide CSV import' : 'Import CSV'}</button>}
        </div>
        {role === 'ADMIN' && showInvitations && <InvitationPanel refreshKey={directoryRevision} onCode={setInviteCode} onError={onError} onChanged={() => setDirectoryRevision((value) => value + 1)} />}
        <div className="table-scroll">
          <table><thead><tr><th>EMPLOYEE</th><th>DEPARTMENT</th><th>MANAGER</th><th>SHIFT</th><th>ROLE</th><th>STATUS</th>{role === 'ADMIN' && <th>ACTIONS</th>}</tr></thead>
            <tbody>{employees.map((employee) => <Fragment key={employee.id}>{editingEmployeeId === employee.id ? <tr><td colSpan={role === 'ADMIN' ? 7 : 6}><EmployeeEditForm employee={employee} onCancel={() => setEditingEmployeeId(null)} onError={onError} onSave={async (body) => {
              try {
                await api(`/employees/${employee.id}`, { method: 'PATCH', body: JSON.stringify(body) });
                setEditingEmployeeId(null);
                setDirectoryRevision((value) => value + 1);
              } catch (error) { onError(error.message); }
            }} /></td></tr> : <tr>
              <td><b>{employee.firstName} {employee.lastName}</b><small>{employee.workEmail || employee.employeeCode}</small>{role === 'ADMIN' && employee.employmentPeriods?.length > 0 && <details className="employee-history"><summary>{employee.employmentPeriods.length} employment period(s)</summary>{employee.employmentPeriods.map((period) => <small key={period.id}>{period.startReason.toLowerCase()} · {formatDateOnly(period.startDate)}{period.endDate ? ` to ${formatDateOnly(period.endDate)}` : ' · current'}</small>)}</details>}</td>
              <td>{employee.department?.name || '—'}</td>
              <td>{employee.manager ? `${employee.manager.firstName} ${employee.manager.lastName}` : '—'}</td>
              <td>{employee.shift?.name || '—'}</td>
              <td>{employee.assignmentRole.toLowerCase()}</td>
              <td><span className="pill">{employee.status.toLowerCase()}</span></td>
              {role === 'ADMIN' && <td className="employee-actions"><button className="link" type="button" onClick={() => setEditingEmployeeId(employee.id)}>Edit</button>{employee.status === 'ACTIVE'
                ? <button className="link" type="button" onClick={() => onNavigate('Offboarding')}>Offboarding</button>
                : employee.assignmentRole !== 'ADMIN' && <button className="link" type="button" onClick={() => setRehireEmployeeId(rehireEmployeeId === employee.id ? null : employee.id)}>Rehire</button>}{employee.assignmentRole !== 'ADMIN' && <select aria-label={`Change ${employee.firstName} ${employee.lastName} role`} value={employee.assignmentRole} onChange={async (event) => {
                try {
                  await api(`/employees/${employee.id}/role`, { method: 'PATCH', body: JSON.stringify({ role: event.target.value }) });
                  setDirectoryRevision((value) => value + 1);
                } catch (error) { onError(error.message); }
              }}><option value="EMPLOYEE">Employee</option><option value="MANAGER">Manager</option></select>}</td>}
            </tr>}{rehireEmployeeId === employee.id && <tr><td colSpan="7"><RehireForm employee={employee} timezone={timezone} busy={busy} onCancel={() => setRehireEmployeeId(null)} onSubmit={(body) => submitRequest(`/employees/${employee.id}/rehire`, body)} /></td></tr>}</Fragment>)}</tbody>
          </table>
        </div>
        {directoryLoading && <p className="empty" role="status"><small>Loading employees…</small></p>}
        {!directoryLoading && employees.length === 0 && <p className="empty"><small>{directorySearch ? 'No employees match this search.' : 'No employees in this view yet.'}</small></p>}
        {directory.meta?.pageCount > 1 && <nav className="pagination" aria-label="Employee directory pages"><button className="secondary" type="button" disabled={directoryPage <= 1 || directoryLoading} onClick={() => setDirectoryPage((page) => page - 1)}>Previous</button><span>Page {directoryPage} of {directory.meta.pageCount}</span><button className="secondary" type="button" disabled={directoryPage >= directory.meta.pageCount || directoryLoading} onClick={() => setDirectoryPage((page) => page + 1)}>Next</button></nav>}
      </section>
    );
  }

  if (tab === 'Assets') {
    return <AssetPanel role={role} refreshKey={data?.refreshToken} onRefresh={onRefresh} onError={onError} />;
  }

  if (tab === 'Expenses') {
    return <ExpensePanel role={role} employeeId={employeeId} refreshKey={data?.refreshToken} onError={onError} />;
  }

  if (tab === 'Helpdesk') {
    return <HelpdeskPanel employeeId={employeeId} refreshKey={data?.refreshToken} onError={onError} />;
  }

  if (tab === 'Surveys') {
    return <SurveyPanel role={role} employeeId={employeeId} refreshKey={data?.refreshToken} onError={onError} />;
  }

  if (data == null) return <EmptyState onRefresh={onRefresh} />;

  if (tab === 'Payroll') {
    const compensation = payrollDirectory.data || [];
    const runs = Array.isArray(data.runs) ? data.runs : [];
    return <div className="payroll-workspace">
      <section className="panel table-panel">
        <PageHeader title="Compensation" detail="Private monthly pay settings · administrator access only" />
        <div className="table-scroll">
          <table><thead><tr><th>EMPLOYEE</th><th>BASE</th><th>ALLOWANCES</th><th>DEDUCTIONS</th><th>CURRENCY</th><th>ACTION</th></tr></thead>
            <tbody>{compensation.map((row) => <tr key={row.employeeId}>
              <td>{row.firstName} {row.lastName} · {row.employeeCode}</td>
              <td>{row.compensation?.monthlyBasePay ?? '—'}</td>
              <td>{row.compensation?.monthlyFixedAllowances ?? '—'}</td>
              <td>{row.compensation?.monthlyDeductions ?? '—'}</td>
              <td>{row.compensation?.currency ?? '—'}</td>
              <td><button className="link" type="button" onClick={() => setPayrollEmployeeId(payrollEmployeeId === row.employeeId ? null : row.employeeId)}>{row.compensation ? 'Edit' : 'Set pay'}</button></td>
            </tr>)}
            {compensation.map((row) => payrollEmployeeId === row.employeeId && <tr key={`${row.employeeId}-form`}><td colSpan="6">
              <CompensationForm employee={row} busy={busy} onCancel={() => setPayrollEmployeeId(null)} onSubmit={(body) => submitRequest(`/payroll/compensation/${row.employeeId}`, body, 'PUT')} />
            </td></tr>)}</tbody>
          </table>
        </div>
        {compensation.length === 0 && <p className="empty"><small>No active employees in this company.</small></p>}
        {payrollDirectoryLoading && <p className="empty" role="status"><small>Loading compensation records…</small></p>}
        {payrollDirectory.meta?.pageCount > 1 && <nav className="pagination" aria-label="Compensation pages">
          <button className="secondary" type="button" disabled={payrollDirectoryPage <= 1 || payrollDirectoryLoading} onClick={() => setPayrollDirectoryPage((page) => page - 1)}>Previous</button>
          <span>Page {payrollDirectoryPage} of {payrollDirectory.meta.pageCount}</span>
          <button className="secondary" type="button" disabled={payrollDirectoryPage >= payrollDirectory.meta.pageCount || payrollDirectoryLoading} onClick={() => setPayrollDirectoryPage((page) => page + 1)}>Next</button>
        </nav>}
      </section>

      <section className="panel table-panel">
        <PageHeader title="Monthly payroll" detail="Review a fixed snapshot, then finalize it" actionLabel="Create payroll run" onAction={() => setShowPayrollRunForm(!showPayrollRunForm)} />
        {showPayrollRunForm && <PayrollRunForm busy={busy} onCancel={() => setShowPayrollRunForm(false)} onSubmit={(body) => submitRequest('/payroll/runs', body)} />}
        <div className="table-scroll"><table><thead><tr><th>PERIOD</th><th>STATUS</th><th>EMPLOYEES</th><th>ACTION</th></tr></thead>
          <tbody>{runs.map((run) => <tr key={run.id}>
            <td>{new Date(run.periodStart).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</td>
            <td><span className="pill">{run.status.toLowerCase()}</span></td>
            <td>{run._count?.lines ?? '—'}</td>
            <td className="payroll-actions">
              {run.status === 'DRAFT' && <button className="link" type="button" onClick={async () => {
                try { await api(`/payroll/runs/${run.id}/review`, { method: 'PATCH', body: JSON.stringify({}) }); await onRefresh(); }
                catch (error) { onError(error.message); }
              }}>Review</button>}
              {run.status === 'REVIEWED' && <button className="link" type="button" onClick={async () => {
                try { await api(`/payroll/runs/${run.id}/finalize`, { method: 'PATCH', body: JSON.stringify({}) }); await onRefresh(); }
                catch (error) { onError(error.message); }
              }}>Finalize</button>}
              {run.status === 'FINALIZED' && <button className="link" type="button" onClick={async () => {
                try { await downloadApiFile(`/payroll/runs/${run.id}/export.csv`, `payroll-${new Date(run.periodStart).toISOString().slice(0, 7)}.csv`); }
                catch (error) { onError(error.message); }
              }}>Download CSV</button>}
            </td>
          </tr>)}</tbody>
        </table></div>
        {runs.length === 0 && <p className="empty"><small>No payroll runs yet.</small></p>}
      </section>
    </div>;
  }

  if (tab === 'Departments') {
    const departments = Array.isArray(data) ? data : [];
    return <section className="panel">
      <PageHeader title="Departments" detail={`${departments.length} departments`} actionLabel={role === 'ADMIN' ? 'Add department' : null} onAction={() => setShowForm((value) => !value)} />
      {showForm && role === 'ADMIN' && <DepartmentForm busy={busy} onCancel={() => setShowForm(false)} onSubmit={(body) => submitRequest('/company/departments', body)} />}
      {departments.map((department) => <div className="resource-row" key={department.id}><Building2 /><div><b>{department.name}</b><small>{department._count?.employees || 0} employees</small></div></div>)}
      {departments.length === 0 && <p className="empty"><small>No departments have been configured.</small></p>}
    </section>;
  }

  if (tab === 'Reports') return <ReportsPanel timezone={timezone} />;

  if (tab === 'Attendance') {
    const records = data?.records || [];
    const regularizations = data?.regularizations || [];
    return (
      <>
      <section className="panel table-panel">
        <PageHeader title="Attendance history" detail="Recent attendance records" actionLabel="Export CSV" icon={<Download size={15} />} onAction={() => downloadCsv(records)} />
        <div className="table-scroll">
          <table><thead><tr><th>DATE</th><th>EMPLOYEE</th><th>DEPARTMENT</th><th>CHECK IN</th><th>CHECK OUT</th><th>HOURS</th><th>STATUS</th></tr></thead>
            <tbody>{records.map((row) => <tr key={row.id}>
              <td>{new Date(row.workDate).toLocaleDateString()}</td>
              <td>{row.employee ? `${row.employee.firstName} ${row.employee.lastName}` : 'You'}</td>
              <td>{row.employee?.department?.name || '—'}</td>
              <td>{formatTime(row.checkIn)}</td><td>{formatTime(row.checkOut)}</td>
              <td>{(row.totalMinutes / 60).toFixed(1)}h</td><td>{row.status.toLowerCase().replace('_', ' ')}{row.flaggedOffline && <small className="offline-flag">Offline · review</small>}</td>
            </tr>)}</tbody>
          </table>
        </div>
        {records.length === 0 && <p className="empty"><small>No attendance records yet.</small></p>}
      </section>
      {tab === 'Attendance' && <section className="panel table-panel regularization-panel">
        <PageHeader title="Missed-punch requests" detail="Request a correction or review your team’s submissions" actionLabel={role === 'EMPLOYEE' || role === 'MANAGER' ? 'Request correction' : null} onAction={() => setShowForm((value) => !value)} />
        {showForm && (role === 'EMPLOYEE' || role === 'MANAGER') && <RegularizationForm busy={busy} onCancel={() => setShowForm(false)} onSubmit={(body) => submitRequest('/attendance/regularizations', body)} />}
        <div className="table-scroll"><table><thead><tr><th>EMPLOYEE</th><th>WORK DATE</th><th>REQUESTED IN</th><th>REQUESTED OUT</th><th>REASON</th><th>STATUS</th>{role !== 'EMPLOYEE' && <th>DECISION</th>}</tr></thead><tbody>
          {regularizations.map((request) => <tr key={request.id}><td>{request.employee ? `${request.employee.firstName} ${request.employee.lastName}` : 'You'}</td><td>{new Date(request.date).toLocaleDateString()}</td><td>{formatTime(request.proposedCheckIn)}</td><td>{formatTime(request.proposedCheckOut)}</td><td>{request.reason}</td><td><span className="pill">{request.status.toLowerCase()}</span></td>{role !== 'EMPLOYEE' && <td>{request.status === 'PENDING' && <RegularizationDecisionButtons request={request} onRefresh={onRefresh} onError={onError} />}</td>}</tr>)}
        </tbody></table></div>
        {regularizations.length === 0 && <p className="empty"><small>No missed-punch requests.</small></p>}
      </section>}
      {tab === 'Attendance' && role === 'ADMIN' && <section className="panel attendance-reconcile-panel">
        <PageHeader title="Close a past attendance day" detail="Create ABSENT records only for active, scheduled employees without attendance or approved leave." />
        <form className="reconcile-form" onSubmit={reconcileAttendance}>
          <label>Company work date<input type="date" value={reconcileDate} required onChange={(event) => { setReconcileDate(event.target.value); setReconcileCursor(null); setReconcileTotals(null); }} /></label>
          <button className="primary" disabled={busy || Boolean(reconcileTotals?.complete)}>{reconcileTotals?.complete ? 'Date reconciled' : reconcileCursor ? 'Continue next batch' : 'Reconcile date'}</button>
        </form>
        <p className="reconcile-note">Only past dates are accepted. Existing attendance is preserved; holidays, weekly offs, rostered days off and approved leave are skipped. Processing is bounded to 250 employees per request and can be retried safely.</p>
        {reconcileTotals && <div className="reconcile-summary" role="status"><b>{reconcileTotals.complete ? 'Reconciliation complete' : 'Batch saved; more employees remain'}</b><span>{reconcileTotals.processedEmployees} checked · {reconcileTotals.createdAbsent} marked absent · {reconcileTotals.alreadyRecorded} already recorded · {reconcileTotals.onLeave} on approved leave · {reconcileTotals.weeklyOff + reconcileTotals.holiday} off/holiday · {reconcileTotals.raceSkipped} concurrent records skipped</span></div>}
      </section>}
      </>
    );
  }

  if (tab === 'Leave') {
    const requests = data?.requests || [];
    const leaveTypes = data?.types || [];
    const balances = data?.balances?.data || [];
    const employees = data?.employees || [];
    const actionLabel = role === 'EMPLOYEE' ? 'Request leave' : role === 'ADMIN' ? 'Add leave type' : null;
    return (
      <>
        {role === 'ADMIN' && <section className="panel leave-types-panel">
          <PageHeader title="Leave policies" detail="Configure leave types and yearly allowance" actionLabel={actionLabel} onAction={() => setShowForm(!showForm)} />
          {showForm && <LeaveTypeForm busy={busy} onCancel={() => setShowForm(false)} onSubmit={(body) => submitRequest('/requests/leave-types', body)} />}
          {leaveTypes.map((type) => <div className="resource-row" key={type.id}>
            <CalendarDays /><div><b>{type.name}</b><small>{type.code} · {type.annualAllowanceUnits / 2} days/year · {(type.accrualMode || 'UPFRONT') === 'MONTHLY' ? `${(type.monthlyAccrualUnits || 0) / 2} days monthly` : 'upfront'} · {(type.carryForwardLimitUnits || 0) / 2} days carry cap · {type.active ? 'Active' : 'Inactive'}</small></div>
            <button className="link" type="button" disabled={busy} onClick={async () => {
              setBusy(true);
              try {
                await api(`/requests/leave-types/${type.id}`, { method: 'PATCH', body: JSON.stringify({ active: !type.active }) });
                await onRefresh();
              } catch (error) { onError(error.message); }
              finally { setBusy(false); }
            }}>{type.active ? 'Deactivate' : 'Reactivate'}</button>
          </div>)}
          {leaveTypes.length === 0 && <p className="empty"><small>No leave types configured yet.</small></p>}
        </section>}

        <section className="panel leave-balance-panel">
          <PageHeader title={role === 'EMPLOYEE' ? 'Your leave balance' : 'Team leave balances'} detail="Available, pending and used days for this year" actionLabel={role === 'ADMIN' ? 'Adjust balance' : null} onAction={() => setShowBalanceForm(!showBalanceForm)} />
          {showBalanceForm && role === 'ADMIN' && <BalanceAdjustmentForm busy={busy} employees={employees} leaveTypes={leaveTypes.filter((type) => type.active)} onCancel={() => setShowBalanceForm(false)} onSubmit={(body) => submitRequest('/requests/leave/balances/adjust', body)} />}
          <div className="leave-balance-list">
            {balances.map((balance) => <article className="leave-balance-card" key={balance.id}>
              {role !== 'EMPLOYEE' && <small>{balance.employee.firstName} {balance.employee.lastName} · {balance.employee.employeeCode}</small>}
              <b>{balance.leaveType.name}</b>
              <span><strong>{balance.availableUnits / 2}</strong> available</span>
              <small>{balance.reservedUnits / 2} pending · {balance.usedUnits / 2} used · {balance.allocatedUnits / 2} allocated</small>
            </article>)}
            {balances.length === 0 && <p className="empty"><small>No balances have been created for this year yet.</small></p>}
          </div>
        </section>

        <section className="panel table-panel">
          <PageHeader title="Leave requests" detail="Review and track employee time off" actionLabel={role === 'EMPLOYEE' ? actionLabel : null} onAction={() => setShowForm(!showForm)} />
          {showForm && role === 'EMPLOYEE' && <LeaveForm busy={busy} leaveTypes={leaveTypes} onCancel={() => setShowForm(false)} onSubmit={(body) => submitRequest('/requests/leave', body)} />}
          <section className="leave-calendar-panel" aria-label="Leave calendar">
            <div className="leave-calendar-heading">
              <div><h3>Leave calendar</h3><small>Pending and decided requests for this month</small></div>
              <label htmlFor="leave-calendar-month">Month<input id="leave-calendar-month" type="month" value={leaveMonth} onChange={(event) => { if (event.target.value) setLeaveMonth(event.target.value); }} /></label>
            </div>
            <LeaveCalendar month={leaveMonth} role={role} onError={onError} />
          </section>
          <div className="table-scroll">
            <table><thead><tr><th>EMPLOYEE</th><th>TYPE</th><th>DATES</th><th>DAYS</th><th>STATUS</th><th>{role === 'EMPLOYEE' ? 'ACTION' : 'DECISION'}</th></tr></thead>
              <tbody>{requests.map((request) => <tr key={request.id}>
                <td>{request.employee ? `${request.employee.firstName} ${request.employee.lastName}` : 'You'}</td>
                <td>{request.leaveType?.name || request.type}</td>
                <td>{new Date(request.startDate).toLocaleDateString()} – {new Date(request.endDate).toLocaleDateString()}</td>
                <td>{request.days}{request.halfDay ? ' (half day)' : ''}</td>
                <td><span className="pill">{request.status.toLowerCase()}</span>{request.status === 'PENDING' && <small className="approval-stage">{getLeaveApprovalStage(request)}</small>}</td>
                <td>{role === 'EMPLOYEE'
                  ? ['PENDING', 'APPROVED'].includes(request.status) && <button className="link" type="button" onClick={async () => {
                    try {
                      await api(`/requests/${request.id}/cancel`, { method: 'POST', body: JSON.stringify({}) });
                      await onRefresh();
                    } catch (error) { onError(error.message); }
                  }}>Cancel</button>
                  : request.status === 'PENDING' && <DecisionButtons request={request} onRefresh={onRefresh} onError={onError} />}</td>
              </tr>)}</tbody>
            </table>
          </div>
          {requests.length === 0 && <p className="empty"><small>No leave requests yet.</small></p>}
          {requests.some((request) => request.approvalActions?.length > 0) && <details className="approval-history">
            <summary>Approval and cancellation history</summary>
            {requests.flatMap((request) => request.approvalActions || []).map((action) => <p key={action.id}>
              <b>{action.decision}</b>{action.approverRole ? ` · ${action.approverRole.toLowerCase()}` : ''} · {new Date(action.createdAt).toLocaleString()}{action.note ? ` · ${action.note}` : ''}
            </p>)}
          </details>}
        </section>
      </>
    );
  }

  if (tab === 'Comp-off') {
    return <CompOffPanel data={data} onRefresh={onRefresh} onError={onError} />;
  }

  if (tab === 'Offboarding') {
    return <OffboardingPanel data={data} onRefresh={onRefresh} onError={onError} />;
  }

  if (tab === 'Approvals') {
    const requests = data?.requests || [];
    const regularizations = data?.regularizations || [];
    const swaps = data?.swaps || [];
    const compOffRequests = data?.compOffRequests || [];
    return (
      <>
      <section className="panel table-panel">
        <PageHeader title="Leave requests" detail="Review and track employee time off" actionLabel={role === 'EMPLOYEE' ? 'Request leave' : null} onAction={() => setShowForm(!showForm)} />
        {showForm && role === 'EMPLOYEE' && <LeaveForm busy={busy} onCancel={() => setShowForm(false)} onSubmit={(body) => submitRequest('/requests/leave', body)} />}
        <div className="table-scroll">
          <table><thead><tr><th>EMPLOYEE</th><th>TYPE</th><th>DATES</th><th>DAYS</th><th>STATUS</th>{role !== 'EMPLOYEE' && <th>DECISION</th>}</tr></thead>
            <tbody>{requests.map((request) => <tr key={request.id}>
              <td>{request.employee ? `${request.employee.firstName} ${request.employee.lastName}` : 'You'}</td>
              <td>{request.type}</td><td>{new Date(request.startDate).toLocaleDateString()} – {new Date(request.endDate).toLocaleDateString()}</td>
              <td>{request.days}</td><td><span className="pill">{request.status.toLowerCase()}</span>{request.status === 'PENDING' && <small className="approval-stage">{getLeaveApprovalStage(request)}</small>}</td>
              {role !== 'EMPLOYEE' && <td>{request.status === 'PENDING' && <DecisionButtons request={request} onRefresh={onRefresh} onError={onError} />}</td>}
            </tr>)}</tbody>
          </table>
        </div>
        {requests.length === 0 && <p className="empty"><small>No leave requests yet.</small></p>}
      </section>
      <section className="panel table-panel regularization-panel">
        <PageHeader title="Attendance corrections" detail="Approve or reject direct-report missed-punch requests" />
        <div className="table-scroll"><table><thead><tr><th>EMPLOYEE</th><th>WORK DATE</th><th>REQUESTED IN</th><th>REQUESTED OUT</th><th>REASON</th><th>DECISION</th></tr></thead><tbody>
          {regularizations.map((request) => <tr key={request.id}><td>{request.employee ? `${request.employee.firstName} ${request.employee.lastName}` : 'Employee'}</td><td>{new Date(request.date).toLocaleDateString()}</td><td>{formatTime(request.proposedCheckIn)}</td><td>{formatTime(request.proposedCheckOut)}</td><td>{request.reason}</td><td><RegularizationDecisionButtons request={request} onRefresh={onRefresh} onError={onError} /></td></tr>)}
        </tbody></table></div>
        {regularizations.length === 0 && <p className="empty"><small>No pending attendance corrections.</small></p>}
      </section>
      <section className="panel table-panel regularization-panel">
        <PageHeader title="Shift swap approvals" detail="Both employees have accepted; review their future roster change." />
        <div className="table-scroll"><table><thead><tr><th>REQUESTER</th><th>PARTNER</th><th>DATES AND SHIFTS</th><th>REASON</th><th>DECISION</th></tr></thead><tbody>
          {swaps.map((swap) => <tr key={swap.id}><td>{swap.requester.firstName} {swap.requester.lastName}</td><td>{swap.partner.firstName} {swap.partner.lastName}</td><td>{formatDateOnly(swap.requesterDate)} ({swap.requesterShift.name}) ↔ {formatDateOnly(swap.partnerDate)} ({swap.partnerShift.name})</td><td>{swap.reason}</td><td><ShiftSwapDecisionButtons swap={swap} onRefresh={onRefresh} onError={onError} /></td></tr>)}
        </tbody></table></div>
        {swaps.length === 0 && <p className="empty"><small>No shift swaps are waiting for approval.</small></p>}
      </section>
      <section className="panel table-panel regularization-panel">
        <PageHeader title="Comp-off approvals" detail="Review off-day work credits and future comp-off leave requests." />
        <div className="table-scroll"><table><thead><tr><th>EMPLOYEE</th><th>REQUEST</th><th>DATE</th><th>REASON</th><th>DECISION</th></tr></thead><tbody>
          {compOffRequests.map((request) => <tr key={request.id}>
            <td>{request.employee.firstName} {request.employee.lastName}</td>
            <td>{request.requestType === 'EARN' ? 'Earn one day' : 'Redeem one day'}</td>
            <td>{formatDateOnly(request.date)}</td>
            <td>{request.reason}</td>
            <td><CompOffDecisionButtons request={request} onRefresh={onRefresh} onError={onError} /></td>
          </tr>)}
        </tbody></table></div>
        {compOffRequests.length === 0 && <p className="empty"><small>No comp-off requests are waiting for approval.</small></p>}
      </section>
      <ExpenseApprovalsPanel refreshKey={data} onError={onError} />
      </>
    );
  }

  if (tab === 'Shifts') {
    const shifts = Array.isArray(data) ? data : [];
    return (
      <>
      <section className="panel">
        <PageHeader title="Shift schedules" detail="Manage shift times and weekly offs" actionLabel={role === 'ADMIN' ? 'Create shift' : null} onAction={() => setShowForm(!showForm)} />
        {showForm && role === 'ADMIN' && <ShiftForm busy={busy} onCancel={() => setShowForm(false)} onSubmit={(body) => submitRequest('/shifts', body)} />}
        {shifts.map((shift) => <div className="resource-row" key={shift.id}><Clock3 /><div><b>{shift.name}</b><small>{shift.startTime} – {shift.endTime} · {shift._count?.employees || 0} assigned</small></div></div>)}
        {shifts.length === 0 && <p className="empty"><small>No shifts have been created.</small></p>}
      </section>
      <RosterPanel role={role} shifts={shifts} onError={onError} />
      <ShiftSwapPanel role={role} onError={onError} onRefresh={onRefresh} />
      </>
    );
  }

  if (tab === 'Locations' || tab === 'Holidays') {
    const records = Array.isArray(data) ? data : [];
    const locations = tab === 'Locations';
    return (
      <section className="panel">
        <PageHeader title={locations ? 'Work locations' : 'Company holidays'} detail="Configured for your organization" actionLabel={locations ? 'Add location' : 'Add holiday'} onAction={() => setShowForm(!showForm)} />
        {showForm && (locations
          ? <LocationForm busy={busy} onCancel={() => setShowForm(false)} onSubmit={(body) => submitRequest('/company/locations', body)} />
          : <HolidayForm busy={busy} onCancel={() => setShowForm(false)} onSubmit={(body) => submitRequest('/company/holidays', body)} />)}
        {records.map((item) => <div className="resource-row" key={item.id}><MapPin /><div><b>{item.name}</b><small>{locations ? `${item.latitude}, ${item.longitude} · ${item.radiusMeters}m radius` : new Date(item.date).toLocaleDateString()}</small></div></div>)}
        {records.length === 0 && <p className="empty"><small>No {tab.toLowerCase()} have been added.</small></p>}
      </section>
    );
  }

  if (tab === 'Settings') {
    return <CompanySettings settings={data} onError={onError} onRefresh={onRefresh} />;
  }

  if (tab === 'Announcements') {
    return <AnnouncementPanel onError={onError} onRefresh={onRefresh} />;
  }

  return <EmptyState onRefresh={onRefresh} message="There are no records to show here yet." />;
}

function AnnouncementPanel({ onError, onRefresh }) {
  const [busy, setBusy] = useState(false);
  const [recipientCount, setRecipientCount] = useState(null);

  async function publish(event) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    setBusy(true);
    setRecipientCount(null);
    onError('');
    try {
      const result = await api('/notifications/announcements', {
        method: 'POST',
        body: JSON.stringify({ title: form.get('title'), body: form.get('body') }),
      });
      setRecipientCount(result.recipientCount);
      formElement.reset();
      await onRefresh();
    } catch (error) {
      onError(error.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel">
      <PageHeader title="Company announcements" detail="Send an in-app update to active members of this company" />
      <form className="form-card announcement-form" onSubmit={publish}>
        <label>Title<input name="title" maxLength="120" required /></label>
        <label className="wide-field">Message<textarea name="body" rows="5" maxLength="1200" required /></label>
        <p className="form-hint wide-field">The message appears in each member’s PeopleOS notifications. It is saved in PostgreSQL and recorded in the company audit trail.</p>
        <div className="form-actions wide-field"><button className="primary" disabled={busy}>{busy ? 'Publishing…' : <><Megaphone size={15} /> Publish announcement</>}</button></div>
      </form>
      {recipientCount !== null && <p className="announcement-success" role="status">Announcement sent to {recipientCount} active member{recipientCount === 1 ? '' : 's'}.</p>}
    </section>
  );
}

function CompOffPanel({ data, onRefresh, onError }) {
  const [showRequest, setShowRequest] = useState(false);
  const [requestType, setRequestType] = useState('EARN');
  const [busy, setBusy] = useState(false);
  const balance = data?.balance || {};
  const credits = data?.credits || [];
  const requests = data?.myRequests || [];

  async function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const path = requestType === 'EARN' ? '/compoff/earn' : '/compoff/redeem';
    setBusy(true);
    onError('');
    try {
      await api(path, { method: 'POST', body: JSON.stringify({ date: form.get('date'), reason: form.get('reason') }) });
      setShowRequest(false);
      await onRefresh();
    } catch (error) {
      onError(error.message);
    } finally {
      setBusy(false);
    }
  }

  return <>
    <section className="panel">
      <PageHeader
        title="Comp-off balance"
        detail="Earn a separate credit by working a scheduled day off, then use it for a future workday."
        actionLabel={data?.canRequest ? (showRequest ? 'Close request' : 'New request') : null}
        onAction={() => setShowRequest((value) => !value)}
      />
      <div className="stats compoff-stats">
        <article className="stat"><small>Available</small><strong>{(balance.availableUnits || 0) / 2}</strong><span>days</span></article>
        <article className="stat"><small>Reserved</small><strong>{(balance.reservedUnits || 0) / 2}</strong><span>pending redemption</span></article>
        <article className="stat"><small>Used</small><strong>{(balance.usedUnits || 0) / 2}</strong><span>days</span></article>
      </div>
      {showRequest && <form className="form-grid compoff-form" onSubmit={submit}>
        <label>Request type<select value={requestType} onChange={(event) => setRequestType(event.target.value)}>
          <option value="EARN">Earn comp-off for past off-day work</option>
          <option value="REDEEM">Use comp-off for a future workday</option>
        </select></label>
        <label>{requestType === 'EARN' ? 'Date you worked' : 'Future day off'}<input name="date" type="date" required /></label>
        <label className="wide">Reason<textarea name="reason" rows="2" maxLength="500" required placeholder={requestType === 'EARN' ? 'Describe the work completed on your off-day' : 'Add a short reason for the day off'} /></label>
        <p className="form-hint wide">{requestType === 'EARN'
          ? 'The date must be a holiday, weekly off, or rostered day off. Completed punches and a full workday are required; your manager or an admin reviews the request.'
          : 'Choose a scheduled workday within the next 90 days. One full day is reserved when you submit and consumed only after approval. Comp-off is separate from annual leave.'}</p>
        <div className="form-actions wide"><button className="primary" disabled={busy}>{busy ? 'Submitting…' : 'Submit request'}</button><button className="secondary" type="button" onClick={() => setShowRequest(false)}>Cancel</button></div>
      </form>}
    </section>

    <section className="panel table-panel">
      <PageHeader title="Credit history" detail="Credits expire according to your company policy; oldest eligible credits are used first." />
      <div className="table-scroll"><table><thead><tr><th>WORK DATE</th><th>EXPIRES</th><th>AVAILABLE</th><th>RESERVED</th><th>USED</th><th>LEDGER</th></tr></thead><tbody>
        {credits.map((credit) => <tr key={credit.id}>
          <td>{formatDateOnly(credit.earnedDate)}</td><td>{formatDateOnly(credit.expiresAt)}</td>
          <td>{credit.availableUnits / 2} day(s)</td><td>{credit.reservedUnits / 2} day(s)</td><td>{credit.usedUnits / 2} day(s)</td>
          <td><details><summary>View entries</summary>{credit.entries.map((entry) => <p key={entry.id}>{entry.action} · {new Date(entry.createdAt).toLocaleString()} · {entry.reason}</p>)}</details></td>
        </tr>)}
      </tbody></table></div>
      {credits.length === 0 && <p className="empty"><small>{data?.canRequest ? 'No comp-off credits yet. Submit an earning request after working an eligible day off.' : 'No comp-off credits have been granted for your employee profile.'}</small></p>}
    </section>

    <section className="panel table-panel">
      <PageHeader title="Your request history" detail="Earning and redemption requests with their approval status." />
      <div className="table-scroll"><table><thead><tr><th>REQUEST</th><th>DATE</th><th>REASON</th><th>STATUS</th><th>CREDIT EXPIRY</th></tr></thead><tbody>
        {requests.map((request) => <tr key={request.id}>
          <td>{request.requestType === 'EARN' ? 'Earn one day' : 'Redeem one day'}</td><td>{formatDateOnly(request.date)}</td>
          <td>{request.reason}</td><td><span className="pill">{request.status.toLowerCase()}</span></td>
          <td>{request.credit ? formatDateOnly(request.credit.expiresAt) : request.allocations.map(({ credit }) => formatDateOnly(credit.expiresAt)).join(', ') || '—'}
            {request.canCancel && <button className="link" type="button" onClick={async () => {
              try {
                await api(`/compoff/${request.id}/cancel`, { method: 'POST', body: JSON.stringify({}) });
                await onRefresh();
              } catch (error) { onError(error.message); }
            }}>Cancel</button>}
          </td>
        </tr>)}
      </tbody></table></div>
      {requests.length === 0 && <p className="empty"><small>You have not submitted a comp-off request.</small></p>}
    </section>
  </>;
}

function CompOffDecisionButtons({ request, onRefresh, onError }) {
  async function decide(status) {
    try {
      await api(`/compoff/${request.id}/decision`, { method: 'PATCH', body: JSON.stringify({ status }) });
      await onRefresh();
    } catch (error) {
      onError(error.message);
    }
  }

  return <><button className="approve" type="button" aria-label="Approve comp-off request" onClick={() => decide('APPROVED')}><Check size={14} /></button><button className="reject" type="button" aria-label="Reject comp-off request" onClick={() => decide('REJECTED')}>×</button></>;
}

const offboardingTaskLabels = {
  PENDING_REQUESTS: 'Resolve pending requests',
  ACCESS_REVOCATION: 'Access and account revocation',
  ASSET_RETURN: 'Company asset return',
  KNOWLEDGE_TRANSFER: 'Knowledge transfer',
  FINAL_PAYROLL: 'Final payroll review',
  EXIT_DOCUMENTS: 'Exit documents',
};

function OffboardingPanel({ data, onRefresh, onError }) {
  const [showForm, setShowForm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [employeeSearch, setEmployeeSearch] = useState('');
  const [employees, setEmployees] = useState([]);
  const [employeeLoading, setEmployeeLoading] = useState(false);
  const [employeesRevision, setEmployeesRevision] = useState(0);
  const cases = data?.cases || [];
  const eligibleEmployees = employees.filter((employee) => (
    employee.assignmentRole !== 'ADMIN'
    && !cases.some((offboardingCase) => offboardingCase.status === 'OPEN' && offboardingCase.employeeId === employee.id)
  ));

  useEffect(() => {
    if (!showForm) return undefined;
    let active = true;
    const timer = window.setTimeout(async () => {
      setEmployeeLoading(true);
      const params = new URLSearchParams({ limit: '25', status: 'ACTIVE' });
      if (employeeSearch.trim()) params.set('q', employeeSearch.trim());
      try {
        const result = await api(`/employees?${params.toString()}`);
        if (active) setEmployees(result.data || []);
      } catch (error) {
        if (active) onError(error.message);
      } finally {
        if (active) setEmployeeLoading(false);
      }
    }, 200);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [showForm, employeeSearch, employeesRevision, onError]);

  async function createOffboarding(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    onError('');
    try {
      await api('/offboarding', { method: 'POST', body: JSON.stringify({ employeeId: form.get('employeeId'), lastWorkingDate: form.get('lastWorkingDate'), reason: form.get('reason') }) });
      setShowForm(false);
      setEmployeeSearch('');
      await onRefresh();
    } catch (error) {
      onError(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function closeCase(offboardingCase, action) {
    setBusy(true);
    onError('');
    try {
      await api(`/offboarding/${offboardingCase.id}/${action}`, { method: 'POST', body: JSON.stringify({}) });
      if (action === 'complete') setEmployeesRevision((revision) => revision + 1);
      await onRefresh();
    } catch (error) {
      onError(error.message);
    } finally {
      setBusy(false);
    }
  }

  return <>
    <section className="panel">
      <PageHeader title="Employee offboarding" detail="Keep the employee record and work history. Complete the checklist and resolve open requests before access is removed." actionLabel={showForm ? 'Close form' : 'Start offboarding'} onAction={() => setShowForm((value) => !value)} />
      {showForm && <form className="offboarding-form" onSubmit={createOffboarding}>
        <label>Search active employees<input type="search" value={employeeSearch} onChange={(event) => setEmployeeSearch(event.target.value)} placeholder="Name, employee code or email" /></label>
        <label>Employee<select name="employeeId" required defaultValue="">
          <option value="" disabled>Select an employee</option>
          {eligibleEmployees.map((employee) => <option value={employee.id} key={employee.id}>{employee.firstName} {employee.lastName} · {employee.employeeCode}</option>)}
        </select></label>
        <label>Last working date<input name="lastWorkingDate" type="date" required /></label>
        <label className="offboarding-wide">Reason<textarea name="reason" maxLength="500" rows="2" required /></label>
        {employeeLoading && <small className="offboarding-wide" role="status">Searching employees…</small>}
        <p className="form-hint offboarding-wide">The employee stays active until an admin completes the checklist on or after this date. Completion is blocked while manager reports or employee requests remain unresolved.</p>
        <div className="form-actions offboarding-wide"><button className="primary" disabled={busy || eligibleEmployees.length === 0}>Create case</button><button className="secondary" type="button" onClick={() => setShowForm(false)}>Cancel</button></div>
      </form>}
    </section>

    <section className="offboarding-cases" aria-label="Offboarding cases">
      {cases.map((offboardingCase) => <OffboardingCaseCard key={offboardingCase.id} offboardingCase={offboardingCase} busy={busy} onClose={closeCase} onRefresh={onRefresh} onError={onError} />)}
      {cases.length === 0 && <section className="panel empty"><b>No offboarding cases</b><small>Start a case when an employee’s departure is confirmed.</small></section>}
    </section>
  </>;
}

function OffboardingCaseCard({ offboardingCase, busy, onClose, onRefresh, onError }) {
  const employee = offboardingCase.employee;
  const completedTasks = offboardingCase.tasks.filter((task) => task.status !== 'PENDING').length;

  return <section className="panel offboarding-case">
    <header className="offboarding-case-header">
      <div><h3>{employee.firstName} {employee.lastName} <small>{employee.employeeCode}</small></h3><p>Last working date: {formatDateOnly(offboardingCase.lastWorkingDate)} · {employee.department?.name || 'No department'}</p></div>
      <span className="pill">{offboardingCase.status.toLowerCase()}</span>
    </header>
    <p className="offboarding-reason">{offboardingCase.reason}</p>
    <div className="offboarding-progress" role="status">Checklist: {completedTasks} of {offboardingCase.tasks.length} complete or not applicable</div>
    <div className="offboarding-task-list">
      {offboardingCase.tasks.map((task) => <OffboardingTaskRow key={task.id} task={task} caseId={offboardingCase.id} editable={offboardingCase.status === 'OPEN'} onRefresh={onRefresh} onError={onError} />)}
    </div>
    {offboardingCase.status === 'OPEN' && <div className="offboarding-actions">
      {offboardingCase.canComplete
        ? <button className="primary" type="button" disabled={busy} onClick={() => onClose(offboardingCase, 'complete')}>Complete offboarding</button>
        : <small>Complete every checklist item and wait until the last working date to deactivate access.</small>}
      <button className="link" type="button" disabled={busy} onClick={() => onClose(offboardingCase, 'cancel')}>Cancel case</button>
    </div>}
    {offboardingCase.status === 'COMPLETED' && <p className="offboarding-closed">Access was deactivated on {offboardingCase.completedAt ? new Date(offboardingCase.completedAt).toLocaleString() : 'completion'}; employee history remains available to admins.</p>}
  </section>;
}

function OffboardingTaskRow({ task, caseId, editable, onRefresh, onError }) {
  const [status, setStatus] = useState(task.status);
  const [notes, setNotes] = useState(task.notes || '');
  const [busy, setBusy] = useState(false);

  async function saveTask(event) {
    event.preventDefault();
    setBusy(true);
    try {
      await api(`/offboarding/${caseId}/tasks/${task.id}`, { method: 'PATCH', body: JSON.stringify({ status, notes }) });
      await onRefresh();
    } catch (error) {
      onError(error.message);
    } finally {
      setBusy(false);
    }
  }

  return <form className="offboarding-task" onSubmit={saveTask}>
    <div className="offboarding-task-name"><b>{offboardingTaskLabels[task.taskType] || task.taskType}</b><small>{task.status.toLowerCase().replace('_', ' ')}</small></div>
    {editable ? <>
      <label className="offboarding-task-status">Status<select value={status} onChange={(event) => setStatus(event.target.value)}>
        <option value="PENDING">Pending</option><option value="COMPLETED">Complete</option><option value="NOT_APPLICABLE">Not applicable</option>
      </select></label>
      <label className="offboarding-task-notes">Notes<input value={notes} maxLength={500} onChange={(event) => setNotes(event.target.value)} /></label>
      <button className="secondary" disabled={busy || (status === task.status && notes === (task.notes || ''))}>{busy ? 'Saving…' : 'Save'}</button>
    </> : <span>{task.notes || '—'}</span>}
  </form>;
}

function PageHeader({ title, detail, actionLabel, onAction, icon }) {
  return <div className="table-head"><div><b>{title}</b><small>{detail}</small></div>{actionLabel && <button className="secondary" type="button" onClick={onAction}>{icon || <Plus size={15} />}{actionLabel}</button>}</div>;
}

function DepartmentForm({ busy, onCancel, onSubmit }) {
  function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    onSubmit({ name: form.get('name') });
  }

  return <form className="form-card" onSubmit={submit}>
    <label>Department name<input name="name" required maxLength="60" /></label>
    <div className="form-actions"><button className="primary" disabled={busy}>Create department</button><button className="secondary" type="button" onClick={onCancel}>Cancel</button></div>
  </form>;
}

function EmployeeEditForm({ employee, onCancel, onError, onSave }) {
  const [options, setOptions] = useState({ departments: [], shifts: [], locations: [], managers: [], locationIds: [] });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    Promise.all([
      api('/company/departments'),
      api('/shifts'),
      api('/company/locations'),
      api('/employees?limit=100&assignmentRole=MANAGER'),
      api(`/employees/${employee.id}/locations`),
    ]).then(([departments, shifts, locations, managers, locationIds]) => {
      if (active) setOptions({ departments, shifts, locations, managers: managers.data || [], locationIds });
    }).catch((error) => {
      if (active) onError(error.message);
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [employee.id, onError]);

  function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const updates = {
      firstName: form.get('firstName'),
      lastName: form.get('lastName'),
      workEmail: form.get('workEmail') || null,
      phone: form.get('phone') || null,
      departmentId: form.get('departmentId') || null,
      managerId: form.get('managerId') || null,
      shiftId: form.get('shiftId') || null,
      locationIds: form.getAll('locationIds'),
    };
    const joiningDate = form.get('joiningDate');
    if (employee.status === 'ACTIVE' && joiningDate) updates.joiningDate = joiningDate;
    onSave(updates);
  }

  return <form className="form-card employee-edit-form" onSubmit={submit}>
    {loading && <p className="form-help" role="status">Loading employee assignments…</p>}
    <label>First name<input name="firstName" required maxLength="60" defaultValue={employee.firstName} /></label>
    <label>Last name<input name="lastName" required maxLength="60" defaultValue={employee.lastName} /></label>
    <label>Work email<input name="workEmail" type="email" defaultValue={employee.workEmail || ''} /></label>
    <label>Phone<input name="phone" maxLength="32" defaultValue={employee.phone || ''} /></label>
    <label>Department<select name="departmentId" defaultValue={employee.departmentId || ''}><option value="">No department</option>{options.departments.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
    <label>Manager<select name="managerId" defaultValue={employee.managerId || ''}><option value="">No manager</option>{options.managers.filter((item) => item.id !== employee.id).map((item) => <option key={item.id} value={item.id}>{item.firstName} {item.lastName}</option>)}</select></label>
    <label>Shift<select name="shiftId" defaultValue={employee.shiftId || ''}><option value="">No shift</option>{options.shifts.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
    <label>Joining date<input name="joiningDate" type="date" disabled={employee.status !== 'ACTIVE'} defaultValue={employee.joiningDate ? employee.joiningDate.slice(0, 10) : ''} /></label>
    <fieldset className="wide-field"><legend>Eligible locations</legend>{options.locations.length ? options.locations.map((item) => <label className="check-option" key={item.id}><input type="checkbox" name="locationIds" value={item.id} defaultChecked={options.locationIds.includes(item.id)} />{item.name}</label>) : <small>No active locations configured.</small>}</fieldset>
    <div className="form-actions"><button className="primary" disabled={loading}>Save employee</button><button className="secondary" type="button" onClick={onCancel}>Cancel</button></div>
  </form>;
}

function InvitationPanel({ refreshKey, onCode, onError, onChanged }) {
  const [invitations, setInvitations] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    api('/employees/invitations?status=PENDING&limit=100')
      .then((result) => { if (active) setInvitations(result.data || []); })
      .catch((error) => { if (active) onError(error.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [refreshKey, onError]);

  async function regenerate(invitation) {
    try {
      const result = await api(`/employees/invitations/${invitation.id}/regenerate`, { method: 'POST' });
      onCode(result.inviteCode);
      onChanged();
    } catch (error) { onError(error.message); }
  }

  async function revoke(invitation) {
    if (!window.confirm(`Revoke the invite for ${invitation.employee.firstName} ${invitation.employee.lastName}?`)) return;
    try {
      await api(`/employees/invitations/${invitation.id}`, { method: 'DELETE' });
      onChanged();
    } catch (error) { onError(error.message); }
  }

  return <section className="invitation-panel" aria-label="Pending employee invitations">
    <b>Pending invitations</b>
    {loading && <small role="status">Loading invitations…</small>}
    {!loading && invitations.length === 0 && <small>No pending invitations.</small>}
    {invitations.map((invitation) => <div className="invitation-row" key={invitation.id}>
      <span><b>{invitation.employee.firstName} {invitation.employee.lastName}</b><small>{invitation.employee.employeeCode} · {invitation.role.toLowerCase()} · expires {new Date(invitation.expiresAt).toLocaleDateString()}</small></span>
      <button className="link" type="button" onClick={() => regenerate(invitation)}>Regenerate code</button>
      <button className="link danger-link" type="button" onClick={() => revoke(invitation)}>Revoke</button>
    </div>)}
  </section>;
}

function EmployeeForm({ busy, onCancel, onSubmit, onError }) {
  const [options, setOptions] = useState({ departments: [], shifts: [], locations: [], employees: [] });
  const [loadingOptions, setLoadingOptions] = useState(true);

  useEffect(() => {
    let active = true;
    Promise.all([
      api('/company/departments'),
      api('/shifts'),
      api('/company/locations'),
      api('/employees?limit=100&assignmentRole=MANAGER'),
    ]).then(([departments, shifts, locations, employees]) => {
      if (active) setOptions({ departments, shifts, locations, employees: employees.data || [] });
    }).catch((error) => {
      if (active) onError(error.message);
    }).finally(() => {
      if (active) setLoadingOptions(false);
    });
    return () => { active = false; };
  }, [onError]);

  function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    onSubmit({
      firstName: form.get('firstName'),
      lastName: form.get('lastName'),
      employeeCode: form.get('employeeCode'),
      workEmail: form.get('workEmail') || undefined,
      role: form.get('role'),
      departmentId: form.get('departmentId') || undefined,
      managerId: form.get('managerId') || undefined,
      shiftId: form.get('shiftId') || undefined,
      locationIds: form.getAll('locationIds'),
    });
  }

  return <form className="form-card" onSubmit={submit}>
    {loadingOptions && <p className="form-help" role="status">Loading company assignments…</p>}
    <label>First name<input name="firstName" required maxLength="60" /></label>
    <label>Last name<input name="lastName" required maxLength="60" /></label>
    <label>Employee code<input name="employeeCode" required maxLength="32" /></label>
    <label>Work email<input name="workEmail" type="email" /></label>
    <label>Role<select name="role"><option value="EMPLOYEE">Employee</option><option value="MANAGER">Manager</option></select></label>
    <label>Department<select name="departmentId" defaultValue=""><option value="">No department</option>{options.departments.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
    <label>Reporting manager<select name="managerId" defaultValue=""><option value="">No manager</option>{options.employees.filter((item) => item.assignmentRole === 'MANAGER').map((item) => <option key={item.id} value={item.id}>{item.firstName} {item.lastName}</option>)}</select></label>
    <label>Assigned shift<select name="shiftId" defaultValue=""><option value="">No shift</option>{options.shifts.map((item) => <option key={item.id} value={item.id}>{item.name} ({item.startTime}–{item.endTime})</option>)}</select></label>
    <fieldset className="wide-field"><legend>Eligible work locations</legend>{options.locations.length ? options.locations.map((item) => <label className="check-option" key={item.id}><input type="checkbox" name="locationIds" value={item.id} />{item.name}</label>) : <small>No active locations configured.</small>}</fieldset>
    <div className="form-actions"><button className="primary" disabled={busy || loadingOptions}>Create employee invite</button><button className="secondary" type="button" onClick={onCancel}>Cancel</button></div>
  </form>;
}

function RehireForm({ employee, timezone, busy, onCancel, onSubmit }) {
  function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    onSubmit({ startDate: form.get('startDate'), role: form.get('role'), reason: form.get('reason') });
  }

  return <form className="form-card rehire-form" onSubmit={submit}>
    <label>Rehire date<input name="startDate" type="date" required defaultValue={dateInputValue(new Date(), timezone)} /></label>
    <label>Company role<select name="role" defaultValue={employee.assignmentRole === 'MANAGER' ? 'MANAGER' : 'EMPLOYEE'}><option value="EMPLOYEE">Employee</option><option value="MANAGER">Manager</option></select></label>
    <label className="wide-field">Rehire reason<textarea name="reason" required minLength="3" maxLength="500" /></label>
    <small className="form-help rehire-help">This reuses the employee profile and preserves previous work history. If the employee never claimed an invite, a new one-time invite code will be shown after rehire.</small>
    <div className="form-actions"><button className="primary" disabled={busy}>Confirm rehire</button><button className="secondary" type="button" onClick={onCancel}>Cancel</button></div>
  </form>;
}

function CompensationForm({ employee, busy, onCancel, onSubmit }) {
  function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    onSubmit({
      currency: form.get('currency'),
      monthlyBasePay: form.get('monthlyBasePay'),
      monthlyFixedAllowances: form.get('monthlyFixedAllowances'),
      monthlyDeductions: form.get('monthlyDeductions'),
      effectiveFrom: form.get('effectiveFrom'),
    });
  }

  const current = employee.compensation;
  const currentMonthStart = new Date();
  currentMonthStart.setDate(1);
  return <form className="form-card" onSubmit={submit}>
    <label>Currency<input name="currency" required maxLength="3" defaultValue={current?.currency || 'INR'} /></label>
    <label>Monthly base pay<input name="monthlyBasePay" type="number" min="0" max="9999999999.99" step="0.01" required defaultValue={current?.monthlyBasePay || ''} /></label>
    <label>Fixed monthly allowances<input name="monthlyFixedAllowances" type="number" min="0" max="9999999999.99" step="0.01" defaultValue={current?.monthlyFixedAllowances || '0.00'} /></label>
    <label>Manual monthly deductions<input name="monthlyDeductions" type="number" min="0" max="9999999999.99" step="0.01" defaultValue={current?.monthlyDeductions || '0.00'} /></label>
    <label>Effective from<input name="effectiveFrom" type="date" required defaultValue={current?.effectiveFrom?.slice(0, 10) || currentMonthStart.toISOString().slice(0, 10)} /></label>
    <div className="form-actions"><button className="primary" disabled={busy}>Save compensation</button><button className="secondary" type="button" onClick={onCancel}>Cancel</button></div>
  </form>;
}

function PayrollRunForm({ busy, onCancel, onSubmit }) {
  function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    onSubmit({ periodStart: `${form.get('period')}-01` });
  }

  return <form className="form-card" onSubmit={submit}>
    <label>Payroll month<input name="period" type="month" required defaultValue={new Date().toISOString().slice(0, 7)} /></label>
    <div className="form-actions"><button className="primary" disabled={busy}>Create draft snapshot</button><button className="secondary" type="button" onClick={onCancel}>Cancel</button></div>
  </form>;
}

function BalanceAdjustmentForm({ busy, employees, leaveTypes, onCancel, onSubmit }) {
  function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    onSubmit({
      employeeId: form.get('employeeId'),
      leaveTypeId: form.get('leaveTypeId'),
      year: Number(form.get('year')),
      days: Number(form.get('days')),
      reason: form.get('reason'),
    });
  }

  return <form className="form-card" onSubmit={submit}>
    <label>Employee<select name="employeeId" required defaultValue="">
      <option value="" disabled>Select employee</option>
      {employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.firstName} {employee.lastName} · {employee.employeeCode}</option>)}
    </select></label>
    <label>Leave type<select name="leaveTypeId" required defaultValue="">
      <option value="" disabled>Select leave type</option>
      {leaveTypes.map((type) => <option key={type.id} value={type.id}>{type.name}</option>)}
    </select></label>
    <label>Balance year<input name="year" type="number" min="2000" max="2100" required defaultValue={new Date().getFullYear()} /></label>
    <label>Days to add or remove<input name="days" type="number" min="-366" max="366" step="0.5" required /></label>
    <label className="wide-field">Reason<textarea name="reason" required minLength="3" maxLength="240" /></label>
    <div className="form-actions"><button className="primary" disabled={busy || employees.length === 0 || leaveTypes.length === 0}>Save adjustment</button><button className="secondary" type="button" onClick={onCancel}>Cancel</button></div>
    {employees.length === 0 && <small>No active employees are available to select.</small>}
  </form>;
}

function LeaveTypeForm({ busy, onCancel, onSubmit }) {
  function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const accrualMode = form.get('accrualMode');
    onSubmit({
      code: form.get('code'),
      name: form.get('name'),
      annualAllowanceDays: Number(form.get('annualAllowanceDays')),
      accrualMode,
      monthlyAccrualDays: accrualMode === 'MONTHLY' ? Number(form.get('monthlyAccrualDays')) : 0,
      carryForwardLimitDays: Number(form.get('carryForwardLimitDays')),
    });
  }

  return <form className="form-card" onSubmit={submit}>
    <label>Code<input name="code" required maxLength="40" placeholder="ANNUAL" /></label>
    <label>Name<input name="name" required maxLength="80" placeholder="Annual leave" /></label>
    <label>Yearly allowance (days)<input name="annualAllowanceDays" type="number" min="0" max="366" step="0.5" required defaultValue="18" /></label>
    <label>Accrual method<select name="accrualMode" defaultValue="UPFRONT"><option value="UPFRONT">All at start of year</option><option value="MONTHLY">Earn monthly</option></select></label>
    <label>Monthly accrual (days)<input name="monthlyAccrualDays" type="number" min="0.5" max="30" step="0.5" defaultValue="1.5" /><small>Used only for monthly accrual. Twelve months must not exceed yearly allowance.</small></label>
    <label>Carry-forward cap (days)<input name="carryForwardLimitDays" type="number" min="0" max="366" step="0.5" defaultValue="0" /></label>
    <div className="form-actions"><button className="primary" disabled={busy}>Add leave type</button><button className="secondary" type="button" onClick={onCancel}>Cancel</button></div>
  </form>;
}

function LeaveForm({ busy, leaveTypes, onCancel, onSubmit }) {
  function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    onSubmit({
      leaveTypeId: form.get('leaveTypeId'),
      startDate: form.get('startDate'),
      endDate: form.get('endDate'),
      halfDay: form.has('halfDay'),
      reason: form.get('reason'),
    });
  }

  return <form className="form-card" onSubmit={submit}>
    <label>Leave type<select name="leaveTypeId" required defaultValue="">
      <option value="" disabled>Select a leave type</option>
      {leaveTypes.filter((type) => type.active).map((type) => <option key={type.id} value={type.id}>{type.name} · {type.annualAllowanceUnits / 2} days/year</option>)}
    </select></label>
    <label>Start date<input name="startDate" type="date" required /></label>
    <label>End date<input name="endDate" type="date" required /></label>
    <label className="check-option"><input name="halfDay" type="checkbox" /> Half day (one working day only)</label>
    <label className="wide-field">Reason<textarea name="reason" required minLength="3" maxLength="500" /></label>
    <div className="form-actions"><button className="primary" disabled={busy}>Submit request</button><button className="secondary" type="button" onClick={onCancel}>Cancel</button></div>
  </form>;
}

function ShiftForm({ busy, onCancel, onSubmit }) {
  function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    onSubmit({ name: form.get('name'), startTime: form.get('startTime'), endTime: form.get('endTime'), weeklyOffs: [0, 6], breakMinutes: Number(form.get('breakMinutes')) });
  }

  return <form className="form-card" onSubmit={submit}>
    <label>Shift name<input name="name" required /></label>
    <label>Start time<input name="startTime" type="time" required defaultValue="09:00" /></label>
    <label>End time<input name="endTime" type="time" required defaultValue="17:00" /></label>
    <label>Break minutes<input name="breakMinutes" type="number" min="0" max="240" defaultValue="60" /></label>
    <div className="form-actions"><button className="primary" disabled={busy}>Create shift</button><button className="secondary" type="button" onClick={onCancel}>Cancel</button></div>
  </form>;
}

function LocationForm({ busy, onCancel, onSubmit }) {
  function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    onSubmit({ name: form.get('name'), latitude: Number(form.get('latitude')), longitude: Number(form.get('longitude')), radiusMeters: Number(form.get('radiusMeters')) });
  }

  return <form className="form-card" onSubmit={submit}>
    <label>Location name<input name="name" required /></label>
    <label>Latitude<input name="latitude" type="number" min="-90" max="90" step="any" required /></label>
    <label>Longitude<input name="longitude" type="number" min="-180" max="180" step="any" required /></label>
    <label>Radius in meters<input name="radiusMeters" type="number" min="20" max="5000" defaultValue="150" required /></label>
    <div className="form-actions"><button className="primary" disabled={busy}>Save location</button><button className="secondary" type="button" onClick={onCancel}>Cancel</button></div>
  </form>;
}

function HolidayForm({ busy, onCancel, onSubmit }) {
  function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    onSubmit({ name: form.get('name'), date: form.get('date') });
  }

  return <form className="form-card" onSubmit={submit}>
    <label>Holiday name<input name="name" required /></label>
    <label>Date<input name="date" type="date" required /></label>
    <div className="form-actions"><button className="primary" disabled={busy}>Add holiday</button><button className="secondary" type="button" onClick={onCancel}>Cancel</button></div>
  </form>;
}

function CompanySettings({ settings, onError, onRefresh }) {
  async function updateLeaveApprovalMode(event) {
    event.preventDefault();
    const leaveApprovalMode = new FormData(event.currentTarget).get('leaveApprovalMode');
    try {
      await api('/company/settings', { method: 'PATCH', body: JSON.stringify({ leaveApprovalMode }) });
      await onRefresh();
    } catch (error) {
      onError(error.message);
    }
  }

  async function updateTimezone() {
    const timezone = window.prompt('Company time zone', settings.timezone);
    if (!timezone) return;
    try {
      await api('/company/settings', { method: 'PATCH', body: JSON.stringify({ timezone }) });
      await onRefresh();
    } catch (error) {
      onError(error.message);
    }
  }

  async function updateCompOffValidity() {
    const currentDays = settings.policyJson?.compOffValidityDays ?? 90;
    const value = window.prompt('Comp-off credit validity in days (30–365)', String(currentDays));
    if (value === null || value.trim() === '') return;
    const compOffValidityDays = Number(value);
    if (!Number.isInteger(compOffValidityDays) || compOffValidityDays < 30 || compOffValidityDays > 365) {
      onError('Enter a whole number from 30 through 365.');
      return;
    }
    try {
      await api('/company/settings', { method: 'PATCH', body: JSON.stringify({ compOffValidityDays }) });
      await onRefresh();
    } catch (error) {
      onError(error.message);
    }
  }

  return <section className="panel settings">
    <h3>Company settings</h3><p>Time zone, attendance and approval policies</p>
    <div><span>Company name</span><b>{settings.name}</b></div>
    <div><span>Time zone</span><b>{settings.timezone}</b></div>
    <div><span>Grace period</span><b>{settings.policyJson?.graceMinutes ?? 10} minutes</b></div>
    <div><span>Comp-off credit validity</span><b>{settings.policyJson?.compOffValidityDays ?? 90} days</b></div>
    <div><span>Location required</span><b>{settings.policyJson?.requireLocation ? 'Yes' : 'No'}</b></div>
    <form className="settings-approval-form" onSubmit={updateLeaveApprovalMode}>
      <label htmlFor="leave-approval-mode">Leave approval flow</label>
      <select id="leave-approval-mode" name="leaveApprovalMode" defaultValue={settings.policyJson?.leaveApprovalMode || 'SINGLE'}>
        <option value="SINGLE">Manager or admin approval</option>
        <option value="MANAGER_THEN_ADMIN">Manager, then admin approval</option>
      </select>
      <small>New leave requests use this flow. Existing requests keep their original approval path.</small>
      <button className="secondary" type="submit">Save approval flow</button>
    </form>
    <button className="secondary" type="button" onClick={updateTimezone}>Edit time zone</button>
    <button className="secondary" type="button" onClick={updateCompOffValidity}>Edit comp-off validity</button>
  </section>;
}

function ReportsPanel({ timezone }) {
  const [month, setMonth] = useState(() => monthInputValue(timezone));
  const [page, setPage] = useState(1);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    async function loadReports() {
      setLoading(true);
      setError('');
      const [year, monthNumber] = month.split('-').map(Number);
      const lastDate = new Date(Date.UTC(year, monthNumber, 0)).toISOString().slice(0, 10);
      const query = new URLSearchParams({ month });
      try {
        const [monthly, departments, lateArrivals, attendance] = await Promise.all([
          api(`/reports/monthly?${new URLSearchParams({ month, page: String(page), limit: '100' })}`),
          api(`/reports/departments?${query}`),
          api(`/reports/late-arrivals?${new URLSearchParams({ month, limit: '100' })}`),
          api(`/reports/attendance?${new URLSearchParams({ from: `${month}-01`, to: lastDate, limit: '500' })}`),
        ]);
        if (active) setReport({ monthly, departments, lateArrivals, attendance });
      } catch (loadError) {
        if (active) setError(loadError.message);
      } finally {
        if (active) setLoading(false);
      }
    }
    loadReports();
    return () => { active = false; };
  }, [month, page]);

  const monthlyRows = report?.monthly?.data || [];
  const departmentRows = report?.departments?.data || [];
  const lateRows = report?.lateArrivals?.data || [];
  const attendanceRows = report?.attendance || [];

  return <>
    <section className="panel report-filter">
      <label htmlFor="report-month">Report month</label>
      <input id="report-month" type="month" value={month} onChange={(event) => { if (event.target.value) { setMonth(event.target.value); setPage(1); } }} />
      <small>Report access follows your company role. Managers see their direct reports.</small>
    </section>
    {error && <section className="panel error" role="alert">{error}</section>}
    {loading && <section className="panel" role="status">Loading reports…</section>}

    {!loading && !error && <>
      <section className="panel table-panel">
        <PageHeader title="Monthly employee summary" detail={`${report.monthly.meta.total} active employees`} actionLabel="Export CSV" icon={<Download size={15} />} onAction={() => downloadCsv(monthlyRows)} />
        <div className="table-scroll"><table><thead><tr><th>EMPLOYEE</th><th>DEPARTMENT</th><th>PRESENT</th><th>LATE</th><th>HALF DAY</th><th>ABSENT</th><th>WEEKLY OFF</th><th>LEAVE DAYS</th><th>HOURS</th><th>OVERTIME</th></tr></thead><tbody>
          {monthlyRows.map((row) => <tr key={row.employeeId}><td>{row.firstName} {row.lastName}<small>{row.employeeCode}</small></td><td>{row.department}</td><td>{row.present}</td><td>{row.late}</td><td>{row.halfDay}</td><td>{row.absent}</td><td>{row.weeklyOff}</td><td>{row.leaveDays}</td><td>{row.hoursWorked}</td><td>{row.overtimeHours}</td></tr>)}
        </tbody></table></div>
        {monthlyRows.length === 0 && <p className="empty"><small>No active employees match this report.</small></p>}
        {report.monthly.meta.pageCount > 1 && <div className="report-pagination"><button className="secondary" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Previous</button><span>Page {page} of {report.monthly.meta.pageCount}</span><button className="secondary" disabled={page >= report.monthly.meta.pageCount} onClick={() => setPage((value) => value + 1)}>Next</button></div>}
      </section>

      <section className="panel table-panel">
        <PageHeader title="Department summary" detail="Attendance totals for active employees" actionLabel="Export CSV" icon={<Download size={15} />} onAction={() => downloadCsv(departmentRows)} />
        <div className="table-scroll"><table><thead><tr><th>DEPARTMENT</th><th>EMPLOYEES</th><th>PRESENT</th><th>LATE</th><th>HALF DAY</th><th>ABSENT</th><th>LEAVE DAYS</th><th>HOURS</th><th>OVERTIME</th></tr></thead><tbody>
          {departmentRows.map((row) => <tr key={row.departmentId || 'unassigned'}><td>{row.department}</td><td>{row.employees}</td><td>{row.present}</td><td>{row.late}</td><td>{row.halfDay}</td><td>{row.absent}</td><td>{row.leaveDays}</td><td>{row.hoursWorked}</td><td>{row.overtimeHours}</td></tr>)}
        </tbody></table></div>
        {departmentRows.length === 0 && <p className="empty"><small>No department attendance data yet.</small></p>}
      </section>

      <section className="panel table-panel">
        <PageHeader title="Late arrivals" detail="Most recent late attendance records, up to 100" actionLabel="Export CSV" icon={<Download size={15} />} onAction={() => downloadCsv(lateRows.map((row) => ({ date: row.workDate, employeeCode: row.employee.employeeCode, employee: `${row.employee.firstName} ${row.employee.lastName}`, department: row.employee.department?.name || 'Unassigned', checkIn: row.checkIn })))} />
        <div className="table-scroll"><table><thead><tr><th>DATE</th><th>EMPLOYEE</th><th>DEPARTMENT</th><th>CHECK IN</th></tr></thead><tbody>
          {lateRows.map((row) => <tr key={row.id}><td>{formatDateOnly(row.workDate)}</td><td>{row.employee.firstName} {row.employee.lastName}<small>{row.employee.employeeCode}</small></td><td>{row.employee.department?.name || 'Unassigned'}</td><td>{formatTime(row.checkIn)}</td></tr>)}
        </tbody></table></div>
        {lateRows.length === 0 && <p className="empty"><small>No late arrivals for this month.</small></p>}
      </section>

      <section className="panel table-panel">
        <PageHeader title="Attendance detail" detail={`Up to ${attendanceRows.length} records loaded for the selected month`} actionLabel="Export CSV" icon={<Download size={15} />} onAction={() => downloadCsv(attendanceRows.map((row) => ({ date: row.workDate, employeeCode: row.employee.employeeCode, employee: `${row.employee.firstName} ${row.employee.lastName}`, department: row.employee.department?.name || 'Unassigned', checkIn: row.checkIn, checkOut: row.checkOut, minutes: row.totalMinutes, overtimeMinutes: row.overtimeMinutes, status: row.status })))} />
        <div className="table-scroll"><table><thead><tr><th>DATE</th><th>EMPLOYEE</th><th>DEPARTMENT</th><th>CHECK IN</th><th>CHECK OUT</th><th>HOURS</th><th>STATUS</th></tr></thead><tbody>
          {attendanceRows.map((row) => <tr key={row.id}><td>{formatDateOnly(row.workDate)}</td><td>{row.employee.firstName} {row.employee.lastName}<small>{row.employee.employeeCode}</small></td><td>{row.employee.department?.name || 'Unassigned'}</td><td>{formatTime(row.checkIn)}</td><td>{formatTime(row.checkOut)}</td><td>{(row.totalMinutes / 60).toFixed(1)}</td><td>{row.status.toLowerCase().replace('_', ' ')}{row.flaggedOffline && <small className="offline-flag">Offline · review</small>}</td></tr>)}
        </tbody></table></div>
        {attendanceRows.length === 0 && <p className="empty"><small>No attendance records for this month.</small></p>}
      </section>
    </>}
  </>;
}

function getLeaveApprovalStage(request) {
  if (request.approvalMode !== 'MANAGER_THEN_ADMIN') return 'Manager or admin review';
  return request.approvalStep === 0 ? 'Manager review' : 'Admin review';
}

function LeaveCalendar({ month, role, onError }) {
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [year, monthNumber] = month.split('-').map(Number);
  useEffect(() => {
    let active = true;
    setLoading(true);
    api(`/requests?month=${encodeURIComponent(month)}`)
      .then((result) => { if (active) setRequests(result); })
      .catch((error) => { if (active) onError(error.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [month, onError]);
  if (!year || !monthNumber) return null;
  const firstDay = new Date(Date.UTC(year, monthNumber - 1, 1));
  const dayCount = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const gridStart = new Date(firstDay.getTime() - firstDay.getUTCDay() * 86_400_000);
  const cellCount = Math.ceil((firstDay.getUTCDay() + dayCount) / 7) * 7;
  const days = Array.from({ length: cellCount }, (_, index) => new Date(gridStart.getTime() + index * 86_400_000));
  const monthKey = month;

  return <div className="leave-calendar-scroll">
    {loading && <p className="leave-calendar-loading" role="status">Loading leave requests…</p>}
    <div className="leave-calendar-grid" aria-label={`Leave requests for ${monthKey}`}>
      {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((weekday) => <div className="leave-calendar-weekday" aria-hidden="true" key={weekday}>{weekday}</div>)}
      {days.map((date) => {
        const dateKey = date.toISOString().slice(0, 10);
        const inMonth = date.getUTCMonth() === monthNumber - 1;
        const events = requests.filter((request) => dateKey >= request.startDate.slice(0, 10) && dateKey <= request.endDate.slice(0, 10));
        const accessibleDate = date.toLocaleDateString(undefined, { timeZone: 'UTC', dateStyle: 'full' });
        return <div className={`leave-calendar-day${inMonth ? '' : ' outside-month'}`} role="group" aria-label={`${accessibleDate}, ${events.length} leave request(s)`} key={dateKey}>
          <span className="leave-calendar-day-number">{date.getUTCDate()}</span>
          {events.slice(0, 2).map((request) => {
            const employee = request.employee ? `${request.employee.firstName} ${request.employee.lastName}` : 'You';
            const type = request.leaveType?.name || request.type;
            const label = role === 'EMPLOYEE' ? type : `${employee} · ${type}`;
            return <span className={`leave-calendar-event ${request.status.toLowerCase()}`} title={`${label} · ${request.status.toLowerCase()}`} key={request.id}>{label}<small>{request.status.toLowerCase()}</small></span>;
          })}
          {events.length > 2 && <small className="leave-calendar-overflow">+{events.length - 2} more</small>}
        </div>;
      })}
    </div>
    {!loading && requests.length === 100 && <small className="leave-calendar-loading">Showing up to 100 requests for this month.</small>}
  </div>;
}

function DecisionButtons({ request, onRefresh, onError }) {
  async function decide(status) {
    try {
      await api(`/requests/${request.id}/decision`, { method: 'PATCH', body: JSON.stringify({ status }) });
      await onRefresh();
    } catch (error) {
      onError(error.message);
    }
  }

  return <><button className="approve" type="button" aria-label="Approve" onClick={() => decide('APPROVED')}><Check size={14} /></button><button className="reject" type="button" aria-label="Reject" onClick={() => decide('REJECTED')}>×</button></>;
}

function RegularizationForm({ busy, onCancel, onSubmit }) {
  async function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const payload = {
      date: form.get('date'),
      reason: form.get('reason'),
    };
    for (const field of ['proposedCheckIn', 'proposedCheckOut']) {
      const value = form.get(field);
      if (value) payload[field] = new Date(value).toISOString();
    }
    await onSubmit(payload);
  }

  return <form className="form-card regularization-form" onSubmit={submit}>
    <label>Work date<input type="date" name="date" required /></label>
    <label>Missed check-in<input type="datetime-local" name="proposedCheckIn" /></label>
    <label>Missed check-out<input type="datetime-local" name="proposedCheckOut" /></label>
    <label className="wide-field">Reason<input name="reason" required maxLength="500" /></label>
    <small className="form-help">Submit only the missing time. You can request corrections for the past 30 days. Your manager or company admin must approve.</small>
    <div className="form-actions"><button className="primary" disabled={busy}>Submit request</button><button className="secondary" type="button" onClick={onCancel}>Cancel</button></div>
  </form>;
}

function RegularizationDecisionButtons({ request, onRefresh, onError }) {
  async function decide(status) {
    try {
      await api(`/attendance/regularizations/${request.id}/decision`, { method: 'PATCH', body: JSON.stringify({ status }) });
      await onRefresh();
    } catch (error) {
      onError(error.message);
    }
  }

  return <div className="regularization-actions"><button className="approve" type="button" aria-label="Approve attendance correction" onClick={() => decide('APPROVED')}><Check size={14} /></button><button className="reject" type="button" aria-label="Reject attendance correction" onClick={() => decide('REJECTED')}>×</button></div>;
}

function ShiftSwapDecisionButtons({ swap, onRefresh, onError }) {
  async function decide(status) {
    try {
      await api(`/shifts/swaps/${swap.id}/decision`, { method: 'PATCH', body: JSON.stringify({ status }) });
      await onRefresh();
    } catch (error) { onError(error.message); }
  }
  return <div className="regularization-actions"><button className="approve" type="button" aria-label="Approve shift swap" onClick={() => decide('APPROVED')}><Check size={14} /></button><button className="reject" type="button" aria-label="Reject shift swap" onClick={() => decide('REJECTED')}>×</button></div>;
}

function EmptyState({ onRefresh, message = 'Nothing to show yet.' }) {
  return <section className="panel empty"><CalendarDays /><b>{message}</b><button className="secondary" type="button" onClick={onRefresh}>Refresh</button></section>;
}

function formatTime(value) {
  return value ? new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—';
}

function formatDateOnly(value) {
  const dateText = typeof value === 'string' ? value.slice(0, 10) : new Date(value).toISOString().slice(0, 10);
  return new Date(`${dateText}T00:00:00.000Z`).toLocaleDateString([], { timeZone: 'UTC' });
}

function dateInputValue(value, timeZone = 'UTC') {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(value).reduce((result, part) => {
    result[part.type] = part.value;
    return result;
  }, {});
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function monthInputValue(timeZone = 'UTC') {
  const parts = new Intl.DateTimeFormat('en', { timeZone, year: 'numeric', month: '2-digit' }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}`;
}

function downloadCsv(rows) {
  const columns = Object.keys(rows[0] || {});
  const csvCell = (value) => {
    const text = String(value ?? '');
    const safeText = /^[\t\r\n ]*[=+\-@]/.test(text) ? `'${text}` : text;
    return JSON.stringify(safeText);
  };
  const csv = [columns.join(','), ...rows.map((row) => columns.map((key) => csvCell(row[key])).join(','))].join('\n');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  link.download = 'peopleos-attendance.csv';
  link.click();
  URL.revokeObjectURL(link.href);
}

function downloadEmployeeCsvTemplate() {
  const content = 'firstName,lastName,employeeCode,workEmail,phone,departmentId,managerEmployeeCode,shiftId,joiningDate,role\nAsha,Sharma,EMP-001,asha@example.com,,DEPARTMENT_ID,,SHIFT_ID,2026-12-16,EMPLOYEE\n';
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'peopleos-employee-import-template.csv';
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
