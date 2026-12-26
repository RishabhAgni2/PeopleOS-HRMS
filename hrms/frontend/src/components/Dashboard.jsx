import { ArrowUpRight, Bell, CalendarDays, Check, Clock3, FileCheck2, MoreHorizontal } from 'lucide-react';

function formatTime(value) {
  return value ? new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '— : —';
}

export default function Dashboard({ company, data, busy, offlinePunchState, onPunch, onNotificationRead, onNavigate }) {
  const isEmployee = company.role === 'EMPLOYEE';
  const attendance = data?.today?.attendance;
  const localCheckIn = offlinePunchState?.checkIn;
  const hasCheckIn = Boolean(attendance?.checkIn || localCheckIn);
  const dayComplete = Boolean(attendance?.checkOut || offlinePunchState?.status === 'COMPLETE');
  const summary = data?.summary || {};
  const overview = data?.overview || {};

  const stats = isEmployee
    ? [
      ['Days present', summary.present ?? '—', 'This month', 'blue'],
      ['Hours worked', `${(summary.hours || 0).toFixed(1)}h`, 'This month', 'green'],
      ['Leave days', summary.leave ?? 0, 'This month', 'purple'],
      ['Overtime', `${(summary.overtime || 0).toFixed(1)}h`, 'This month', 'orange'],
    ]
    : [
      ['Team members', overview.employees ?? '—', 'Active employees', 'blue'],
      ['Present today', overview.present ?? '—', `${overview.attendanceRate ?? 0}% attendance`, 'green'],
      ['On leave', overview.onLeave ?? '—', 'Today', 'purple'],
      ['Late arrivals', overview.late ?? '—', 'Today', 'orange'],
    ];

  return (
    <>
      <section className="welcome">
        <div>
          <div className="spark">✦</div>
          <div>
            <b>{isEmployee ? 'You’re all set for today.' : 'A good day starts with a clear view.'}</b>
            <small>{isEmployee ? 'Keep your attendance up to date and take a moment for yourself.' : 'Here’s the latest view of your team.'}</small>
          </div>
        </div>

        {isEmployee && !hasCheckIn && offlinePunchState?.status !== 'REVIEW' && (
          <button className="primary" type="button" disabled={busy} onClick={() => onPunch('punch-in')}>
            <Clock3 size={17} /> {busy ? 'Punching in…' : 'Punch in'}
          </button>
        )}
        {isEmployee && hasCheckIn && !dayComplete && offlinePunchState?.status !== 'REVIEW' && (
          <button className="primary" type="button" disabled={busy} onClick={() => onPunch('punch-out')}>
            <Clock3 size={17} /> {busy ? 'Punching out…' : 'Punch out'}
          </button>
        )}
        {isEmployee && dayComplete && <span className="complete"><Check size={16} /> Day complete</span>}
        {isEmployee && offlinePunchState?.status === 'REVIEW' && <span className="offline-review">Attendance needs correction</span>}
      </section>

      <section className="stats" aria-label="Summary">
        {stats.map(([label, value, caption, color]) => (
          <article className="stat" key={label}>
            <div className={`stat-icon ${color}`}><span aria-hidden="true">◈</span></div>
            <small>{label}</small>
            <strong>{value}</strong>
            <span>{caption}</span>
          </article>
        ))}
      </section>

      <div className="dash-grid">
        <section className="panel">
          <div className="panel-head">
            <div>
              <h3>{isEmployee ? 'Today’s attendance' : 'Team attendance'}</h3>
              <small>{new Intl.DateTimeFormat('en', { weekday: 'long', month: 'long', day: 'numeric' }).format(new Date())}</small>
            </div>
            <button className="icon-btn" type="button" onClick={() => onNavigate('Attendance')} aria-label="View attendance"><MoreHorizontal size={18} /></button>
          </div>

          {isEmployee ? (
            <>
              <div className="times">
                <div><small>● CHECK IN</small><b>{formatTime(attendance?.checkIn || localCheckIn)}</b><span>{attendance?.flaggedOffline ? 'Offline · manager review' : localCheckIn ? 'Saved offline · pending sync' : attendance?.status || 'Not started'}</span></div>
                <i />
                <div><small>○ CHECK OUT</small><b>{formatTime(attendance?.checkOut)}</b><span>{attendance?.totalMinutes ? `${Math.floor(attendance.totalMinutes / 60)}h ${attendance.totalMinutes % 60}m worked` : 'Not yet'}</span></div>
              </div>
              <div className="shift-note"><Clock3 size={15} /><span>Shift today</span><b>{data?.today?.employee?.shift ? `${data.today.employee.shift.startTime} – ${data.today.employee.shift.endTime}` : 'No shift assigned'}</b></div>
            </>
          ) : (
            <div className="team team-summary">
              <p><span>Present <b>{overview.present ?? 0}</b></span><span>Late <b>{overview.late ?? 0}</b></span><span>Not in <b>{overview.notIn ?? 0}</b></span></p>
              <div className="team-summary-note">Counts reflect employees in your company scope today.</div>
            </div>
          )}
        </section>

        <section className="panel">
          <div className="panel-head">
            <div>
              <h3>{isEmployee ? 'Your recent activity' : 'Pending approvals'}</h3>
              <small>{isEmployee ? 'Your latest workdays' : 'Requests waiting for a decision'}</small>
            </div>
            <button className="link" type="button" onClick={() => onNavigate(isEmployee ? 'Attendance' : 'Approvals')}>View all ↗</button>
          </div>

          {isEmployee ? (
            (data?.history || []).slice(0, 5).map((row) => (
              <div className="activity-row" key={row.id}>
                <div className="datebox"><b>{new Date(row.workDate).getDate()}</b><small>{new Date(row.workDate).toLocaleString('en', { month: 'short' })}</small></div>
                <div className="act-text"><b>{row.status === 'LATE' ? 'Late arrival' : 'Workday'}</b><small>{formatTime(row.checkIn)}</small></div>
                <b>{(row.totalMinutes / 60).toFixed(1)}h</b>
                <span className="pill">{row.status.toLowerCase()}</span>
                {row.flaggedOffline && <small className="offline-flag">Offline · review</small>}
              </div>
            ))
          ) : (
            <div className="empty">
              <FileCheck2 />
              <b>Open your approvals</b>
              <small>Review leave requests from your team.</small>
              <button className="secondary" type="button" onClick={() => onNavigate('Approvals')}>View requests <ArrowUpRight size={14} /></button>
            </div>
          )}
        </section>

        <section className="panel notifications-panel" aria-labelledby="notification-title">
          <div className="panel-head">
            <div><h3 id="notification-title">Notifications</h3><small>Updates for your account</small></div>
            <Bell size={18} aria-hidden="true" />
          </div>
          {(data?.notifications || []).slice(0, 5).map((notification) => (
            <div className={`notification-row ${notification.readAt ? 'read' : ''}`} key={notification.id}>
              <div><b>{notification.title}</b><small>{notification.body}</small><time dateTime={notification.createdAt}>{new Date(notification.createdAt).toLocaleString()}</time></div>
              {!notification.readAt && <button className="link" type="button" onClick={() => onNotificationRead(notification.id)}>Mark read</button>}
            </div>
          ))}
          {(data?.notifications || []).length === 0 && <p className="empty"><small>You’re all caught up.</small></p>}
        </section>
      </div>
    </>
  );
}
