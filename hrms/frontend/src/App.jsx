import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { Menu, RefreshCw } from 'lucide-react';
import Dashboard from './components/Dashboard';
import Sidebar from './components/Sidebar';
import CompanySetupPage from './pages/CompanySetupPage';
import LocalDevSignInPage from './pages/LocalDevSignInPage';
import SignInPage from './pages/SignInPage';
import WorkspacePage from './pages/WorkspacePage';
import { api } from './lib/api';
import { auth } from './lib/firebase';

function resolveOfflinePunchState(punches) {
  if (punches.some((punch) => punch.status === 'REJECTED')) return { status: 'REVIEW' };
  let state = null;
  for (const punch of punches) {
    if (punch.operation === 'PUNCH_IN') state = { status: 'IN', checkIn: punch.occurredAt };
    if (punch.operation === 'PUNCH_OUT') state = { status: 'COMPLETE', checkIn: state?.checkIn };
  }
  return state;
}

export default function App() {
  const localDevAuth = import.meta.env.DEV && import.meta.env.VITE_AUTH_DEV_BYPASS === 'true';
  const [firebaseUser, setFirebaseUser] = useState(null);
  const [profile, setProfile] = useState(null);
  const [company, setCompany] = useState(null);
  const [tab, setTab] = useState('Overview');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [offlineStatus, setOfflineStatus] = useState('');
  const [offlinePunchState, setOfflinePunchState] = useState(null);
  const [offlineRejected, setOfflineRejected] = useState([]);

  useEffect(() => {
    if (localDevAuth) {
      const uid = localStorage.getItem('peopleos-dev-uid');
      if (!uid) {
        setLoading(false);
        return undefined;
      }

      setFirebaseUser({ uid, displayName: 'Local developer' });
      api('/auth/me')
        .then((userProfile) => {
          setProfile(userProfile);
          const savedCompanyId = localStorage.getItem('companyId');
          const selectedCompany = userProfile.companies.find((item) => item.id === savedCompanyId)
            || userProfile.companies[0];
          if (selectedCompany) {
            setCompany(selectedCompany);
            localStorage.setItem('companyId', selectedCompany.id);
          }
        })
        .catch((loadError) => setError(loadError.message))
        .finally(() => setLoading(false));
      return undefined;
    }

    if (!auth) {
      setLoading(false);
      return undefined;
    }

    return onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (!user) {
        setProfile(null);
        setCompany(null);
        setLoading(false);
        return;
      }

      try {
        const userProfile = await api('/auth/me');
        setProfile(userProfile);
        const savedCompanyId = localStorage.getItem('companyId');
        const selectedCompany = userProfile.companies.find((item) => item.id === savedCompanyId)
          || userProfile.companies[0];

        if (selectedCompany) {
          setCompany(selectedCompany);
          localStorage.setItem('companyId', selectedCompany.id);
        }
      } catch (loadError) {
        setError(loadError.message);
      } finally {
        setLoading(false);
      }
    });
  }, [localDevAuth]);

  const loadTab = useCallback(async (activeTab = tab) => {
    if (!company) return;
    setError('');

    try {
      if (activeTab === 'Overview') {
        if (company.role === 'EMPLOYEE') {
          const [today, summary, history, notifications] = await Promise.all([
            api('/attendance/today'),
            api('/attendance/summary'),
            api('/attendance/history'),
            api('/notifications'),
          ]);
          setData({ today, summary, history, notifications });
        } else {
          const [overview, notifications] = await Promise.all([
            api('/reports/overview'),
            api('/notifications'),
          ]);
          setData({ overview, notifications });
        }
        return;
      }

      if (activeTab === 'People') {
        setData({});
        return;
      }

      if (activeTab === 'Assets') {
        setData({ refreshToken: Date.now() });
        return;
      }

      if (activeTab === 'Expenses') {
        setData({ refreshToken: Date.now() });
        return;
      }

      if (activeTab === 'Helpdesk') {
        setData({ refreshToken: Date.now() });
        return;
      }

      if (activeTab === 'Surveys') {
        setData({ refreshToken: Date.now() });
        return;
      }

      if (activeTab === 'Leave') {
        const [requests, types, balances, employees] = await Promise.all([
          api('/requests'),
          api('/requests/leave-types'),
          api('/requests/leave/balances'),
          company.role === 'ADMIN' ? api('/employees?limit=100&status=ACTIVE') : Promise.resolve({ data: [] }),
        ]);
        setData({ requests, types, balances, employees: employees.data || [] });
        return;
      }

      if (activeTab === 'Comp-off') {
        setData(await api('/compoff'));
        return;
      }

      if (activeTab === 'Offboarding') {
        setData({ cases: await api('/offboarding') });
        return;
      }

      if (activeTab === 'Approvals') {
        const [requests, regularizations, swaps, compOff] = await Promise.all([
          api('/requests'),
          api('/attendance/regularizations?status=PENDING'),
          api('/shifts/swaps?status=PENDING_APPROVAL'),
          api('/compoff?status=PENDING'),
        ]);
        setData({ requests, regularizations: regularizations.data || [], swaps: swaps.data || [], compOffRequests: compOff.requests || [] });
        return;
      }

      if (activeTab === 'Payroll') {
        setData({ runs: await api('/payroll/runs') });
        return;
      }

      if (activeTab === 'Attendance') {
        const attendancePath = company.role === 'EMPLOYEE' ? '/attendance/history' : '/reports/attendance';
        const [records, regularizations] = await Promise.all([
          api(attendancePath),
          api('/attendance/regularizations'),
        ]);
        setData({ records, regularizations: regularizations.data || [] });
        return;
      }

      if (activeTab === 'Reports') {
        setData({});
        return;
      }

      const pageRoutes = {
        Departments: '/company/departments',
        Attendance: company.role === 'EMPLOYEE' ? '/attendance/history' : '/reports/attendance',
        Leave: '/requests',
        Shifts: '/shifts',
        Locations: '/company/locations',
        Holidays: '/company/holidays',
        Reports: '/reports/attendance',
        Announcements: '/notifications',
        Settings: '/company/settings',
      };

      setData(await api(pageRoutes[activeTab] || '/reports/attendance'));
    } catch (loadError) {
      setError(loadError.message);
      setData(null);
    }
  }, [company, tab]);

  useEffect(() => {
    if (firebaseUser && company) loadTab(tab);
  }, [firebaseUser, company, tab, loadTab]);

  const syncOfflineQueue = useCallback(async () => {
    if (!firebaseUser || !company || company.role !== 'EMPLOYEE') return;
    setOfflineRejected([]);
    try {
      const {
        listOfflinePunches,
        syncOfflinePunches: syncQueuedPunches,
      } = await import('./lib/offlinePunchQueue');
      const before = await listOfflinePunches(company.id, firebaseUser.uid);
      const rejectedBefore = before.filter((punch) => punch.status === 'REJECTED').length;
      setOfflineRejected(before.filter((punch) => punch.status === 'REJECTED'));
      if (!navigator.onLine) {
        setOfflineStatus(before.length ? `${before.length} offline punch(es) are saved on this device.` : '');
        setOfflinePunchState(resolveOfflinePunchState(before));
        return;
      }

      const result = await syncQueuedPunches(company.id, firebaseUser.uid);
      const remaining = await listOfflinePunches(company.id, firebaseUser.uid);
      const rejected = remaining.filter((punch) => punch.status === 'REJECTED').length;
      setOfflineRejected(remaining.filter((punch) => punch.status === 'REJECTED'));
      setOfflinePunchState(resolveOfflinePunchState(remaining));
      if (result.synced) {
        const flaggedCount = (result.results || []).filter((item) => item.status === 'SYNCED' && item.flaggedOffline).length;
        setOfflineStatus(flaggedCount
          ? `${flaggedCount} offline punch(es) synced and flagged for manager review.`
          : `${result.synced} punch(es) synced.`);
        await loadTab('Overview');
      } else if (rejected) {
        setOfflineStatus(`${rejected} offline punch(es) were rejected. Review the saved time and reason, then submit a missed-punch request.`);
      } else if (result.pending || result.retry) {
        setOfflineStatus('Offline punches are waiting to sync. Keep this app open while connected.');
      } else if (rejectedBefore) {
        setOfflineStatus(`${rejectedBefore} offline punch(es) were rejected. Review the saved time and reason, then submit a missed-punch request.`);
      } else {
        setOfflineStatus('');
      }
    } catch (syncError) {
      setOfflineStatus(syncError.message || 'Offline punches could not be synced yet.');
    }
  }, [company, firebaseUser, loadTab]);

  async function clearRejectedPunches() {
    if (!company || !firebaseUser || !window.confirm('Clear rejected offline punch records from this device? Save their times and submit a missed-punch request first.')) return;
    try {
      const { discardRejectedOfflinePunches, listOfflinePunches } = await import('./lib/offlinePunchQueue');
      await discardRejectedOfflinePunches(company.id, firebaseUser.uid);
      const remaining = await listOfflinePunches(company.id, firebaseUser.uid);
      setOfflineRejected([]);
      setOfflinePunchState(resolveOfflinePunchState(remaining));
      setOfflineStatus(remaining.length ? `${remaining.length} offline punch(es) remain in the queue.` : '');
    } catch (discardError) {
      setError(discardError.message);
    }
  }

  useEffect(() => {
    if (!firebaseUser || !company || company.role !== 'EMPLOYEE') return undefined;
    syncOfflineQueue();
    window.addEventListener('online', syncOfflineQueue);
    return () => window.removeEventListener('online', syncOfflineQueue);
  }, [company, firebaseUser, syncOfflineQueue]);

  async function refreshProfile() {
    const updatedProfile = await api('/auth/me');
    setProfile(updatedProfile);
    const selectedCompany = updatedProfile.companies.find((item) => item.id === localStorage.getItem('companyId'))
      || updatedProfile.companies[0];

    setCompany(selectedCompany || null);
    if (selectedCompany) localStorage.setItem('companyId', selectedCompany.id);
  }

  function switchCompany(nextCompany) {
    localStorage.setItem('companyId', nextCompany.id);
    setCompany(nextCompany);
    setTab('Overview');
    setData(null);
  }

  async function recordPunch(action) {
    if (!navigator.geolocation) {
      setError('Location is not supported by this browser.');
      return;
    }

    setBusy(true);
    setError('');
    const storageKey = `peopleos:pending-punch:${company.id}:${firebaseUser.uid}:${action}`;
    let pendingPunch;

    try {
      try {
        pendingPunch = JSON.parse(sessionStorage.getItem(storageKey) || 'null');
      } catch {
        sessionStorage.removeItem(storageKey);
      }

      if (!pendingPunch?.idempotencyKey || !pendingPunch?.payload) {
        const position = await new Promise((resolve, reject) => {
          navigator.geolocation.getCurrentPosition(resolve, reject, {
            enableHighAccuracy: true,
            timeout: 10_000,
          });
        });
        pendingPunch = {
          idempotencyKey: crypto.randomUUID(),
          payload: {
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
            accuracyMeters: position.coords.accuracy,
            clientOccurredAt: new Date().toISOString(),
          },
        };
        sessionStorage.setItem(storageKey, JSON.stringify(pendingPunch));
      }

      if (!navigator.onLine) {
        await saveOfflinePunch(action, pendingPunch);
        sessionStorage.removeItem(storageKey);
        return;
      }

      await api(`/attendance/${action}`, {
        method: 'POST',
        headers: { 'Idempotency-Key': pendingPunch.idempotencyKey },
        body: JSON.stringify(pendingPunch.payload),
      });
      sessionStorage.removeItem(storageKey);
      await loadTab('Overview');
    } catch (punchError) {
      if (punchError.status && punchError.status < 500) sessionStorage.removeItem(storageKey);
      if (punchError.code) {
        setError('Allow location access to record attendance.');
      } else if (!punchError.status || punchError.status >= 500) {
        try {
          await saveOfflinePunch(action, pendingPunch);
          sessionStorage.removeItem(storageKey);
        } catch (queueError) {
          setError(queueError.message);
        }
      } else {
        setError(punchError.message);
      }
    } finally {
      setBusy(false);
    }
  }

  async function saveOfflinePunch(action, pendingPunch) {
    if (!pendingPunch?.idempotencyKey || !pendingPunch?.payload) {
      throw new Error('This punch could not be safely queued. Try again when connected.');
    }
    const occurredAt = pendingPunch.payload.clientOccurredAt || new Date().toISOString();
    const { queueOfflinePunch } = await import('./lib/offlinePunchQueue');
    const count = await queueOfflinePunch({
      companyId: company.id,
      userId: firebaseUser.uid,
      operation: action === 'punch-in' ? 'PUNCH_IN' : 'PUNCH_OUT',
      idempotencyKey: pendingPunch.idempotencyKey,
      occurredAt,
      payload: pendingPunch.payload,
    });
    setOfflinePunchState((current) => action === 'punch-in'
      ? { status: 'IN', checkIn: occurredAt }
      : { status: 'COMPLETE', checkIn: current?.checkIn });
    setOfflineStatus(`Punch saved on this device (${count}/20). It will sync when connected and be flagged for manager review.`);
  }

  async function markNotificationRead(notificationId) {
    try {
      await api(`/notifications/${notificationId}/read`, { method: 'PATCH' });
      await loadTab('Overview');
    } catch (notificationError) {
      setError(notificationError.message);
    }
  }

  if (loading) return <div className="loading">Loading your workspace…</div>;
  if (localDevAuth && !firebaseUser) return <LocalDevSignInPage />;
  if ((!firebaseUser || !auth) && !localDevAuth) return <SignInPage />;
  if (profile?.companies.length === 0) return <CompanySetupPage onComplete={refreshProfile} />;
  if (!company) {
    return (
      <div className="loading">
        <span>{error || 'Loading company…'}</span>
        {error && <button className="secondary" type="button" onClick={() => window.location.reload()}>Try again</button>}
      </div>
    );
  }

  const tabs = company.role === 'EMPLOYEE'
    ? ['Overview', 'Attendance', 'Shifts', 'Leave', 'Comp-off', 'Expenses', 'Helpdesk', 'Surveys', 'Assets']
    : company.role === 'MANAGER'
      ? ['Overview', 'Attendance', 'People', 'Approvals', 'Shifts', 'Leave', 'Comp-off', 'Expenses', 'Helpdesk', 'Surveys', 'Assets']
      : ['Overview', 'People', 'Departments', 'Attendance', 'Approvals', 'Leave', 'Comp-off', 'Expenses', 'Helpdesk', 'Surveys', 'Offboarding', 'Assets', 'Payroll', 'Shifts', 'Locations', 'Holidays', 'Reports', 'Announcements', 'Settings'];

  const today = new Intl.DateTimeFormat('en', {
    weekday: 'short', month: 'short', day: 'numeric',
  }).format(new Date());

  return (
    <div className="shell">
      <Sidebar
        user={profile.user}
        company={company}
        companies={profile.companies}
        activeTab={tab}
        tabs={tabs}
        onTabChange={setTab}
        onCompanyChange={switchCompany}
        onError={setError}
        localDevAuth={localDevAuth}
      />

      <main className="main">
        <header className="topbar">
          <button className="mobile-menu" type="button" aria-label="Open menu"><Menu /></button>
          <div className="breadcrumb">{company.name}<span>/</span><b>{tab}</b></div>
          <div className="top-right">
            <span className="date-chip"><i /> {today}</span>
            <button className="icon-btn" type="button" onClick={() => loadTab(tab)} aria-label="Refresh"><RefreshCw size={16} /></button>
            <div className="avatar avatar-sm">{(profile.user.displayName || profile.user.email || 'U').slice(0, 1).toUpperCase()}</div>
          </div>
        </header>

        <div className="content">
          <div className="heading">
            <div>
              <div className="eyebrow">{tab === 'Overview' ? today.toUpperCase() : company.name.toUpperCase()}</div>
              <h1>{tab === 'Overview' ? `Good morning, ${profile.user.displayName?.split(' ')[0] || 'there'}` : tab}</h1>
              <p>{tab === 'Overview' ? 'Here’s what’s happening with your team today.' : `A clear view of ${tab.toLowerCase()} for your company.`}</p>
            </div>
          </div>

          {error && <div className="error" role="alert">{error}</div>}
          {offlineStatus && <div className={`offline-status${offlinePunchState?.status === 'REVIEW' ? ' review' : ''}`} role="status">
            <span>{offlineStatus}</span>
            {navigator.onLine && <button type="button" className="link" onClick={syncOfflineQueue}>Sync now</button>}
            {offlineRejected.length > 0 && <details className="offline-rejected-details">
              <summary>Rejected punch details</summary>
              {offlineRejected.map((punch) => <p key={punch.queueId}><b>{punch.operation.replace('_', ' ').toLowerCase()}</b> · {new Date(punch.occurredAt).toLocaleString()} · {punch.message}</p>)}
              <button type="button" className="link" onClick={clearRejectedPunches}>Clear rejected records</button>
            </details>}
          </div>}

          {tab === 'Overview' ? (
            <Dashboard
              company={company}
              data={data}
              busy={busy}
              offlinePunchState={offlinePunchState}
              onPunch={recordPunch}
              onNotificationRead={markNotificationRead}
              onNavigate={setTab}
            />
          ) : (
            <WorkspacePage
              key={company.id}
              tab={tab}
              data={data}
              role={company.role}
              employeeId={company.employeeId}
              timezone={company.timezone}
              onRefresh={() => loadTab(tab)}
              onError={setError}
              onNavigate={setTab}
            />
          )}
        </div>
      </main>
    </div>
  );
}
