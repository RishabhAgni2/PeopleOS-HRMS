import {
  Activity, Building2, CalendarDays, Clock3, FileCheck2, Gift, LayoutDashboard, LifeBuoy, Megaphone, Receipt,
  ClipboardList, LogOut, MapPin, Package, Settings, ShieldCheck, UserMinus, Users, WalletCards,
} from 'lucide-react';
import { signOut } from 'firebase/auth';
import { auth } from '../lib/firebase';
import { disablePushOnThisBrowser } from '../lib/pushNotifications';
import PushNotificationControl from './PushNotificationControl';

const navigationIcons = {
  Overview: LayoutDashboard,
  People: Users,
  Departments: Building2,
  Attendance: Clock3,
  Approvals: FileCheck2,
  Leave: CalendarDays,
  'Comp-off': Gift,
  Offboarding: UserMinus,
  Assets: Package,
  Shifts: Clock3,
  Locations: MapPin,
  Holidays: CalendarDays,
  Reports: Activity,
  Announcements: Megaphone,
  Expenses: Receipt,
  Helpdesk: LifeBuoy,
  Surveys: ClipboardList,
  Payroll: WalletCards,
  Settings,
};

export default function Sidebar({ user, company, companies, activeTab, tabs, onTabChange, onCompanyChange, onError, localDevAuth }) {
  const initials = (user.displayName || user.email || 'U')
    .split(/[ @]/)
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  function cycleCompany() {
    if (companies.length < 2) return;
    const currentIndex = companies.findIndex((item) => item.id === company.id);
    onCompanyChange(companies[(currentIndex + 1) % companies.length]);
  }

  async function logout() {
    if (localDevAuth) {
      localStorage.removeItem('peopleos-dev-uid');
      localStorage.removeItem('companyId');
      window.location.reload();
      return;
    }

    try {
      await disablePushOnThisBrowser();
    } catch {
      // Firebase token deletion is attempted even if the API is unreachable.
    }
    await signOut(auth);
  }

  return (
    <aside className="sidebar">
      <div className="brand">
        <div className="brand-mark"><Activity size={18} /></div>
        <div><b>peopleOS</b><small>WORKFORCE</small></div>
      </div>

      <button className="org-switch" type="button" onClick={cycleCompany} aria-label="Switch company">
        <span className="org-icon"><Building2 size={17} /></span>
        <span className="org-copy"><b>{company.name}</b><small>{company.role.toLowerCase()} workspace</small></span>
        {companies.length > 1 && <span aria-hidden="true">⌄</span>}
      </button>

      <div className="nav-label">WORKSPACE</div>
      <nav aria-label="Main navigation">
        {tabs.map((tab) => {
          const Icon = navigationIcons[tab] || Activity;
          return (
            <button
              key={tab}
              type="button"
              className={`nav-item ${activeTab === tab ? 'selected' : ''}`}
              onClick={() => onTabChange(tab)}
              aria-current={activeTab === tab ? 'page' : undefined}
            >
              <Icon size={18} /> {tab}
              {tab === 'Approvals' && <span className="nav-count">{company.pendingApprovals || ''}</span>}
            </button>
          );
        })}
      </nav>

      <div className="side-bottom">
        <PushNotificationControl companyId={company.id} onError={onError} />
        <div className="help-card">
          <ShieldCheck size={19} />
          <b>Need a hand?</b>
          <small>Visit the help center for quick answers.</small>
          <button type="button">Open help center ↗</button>
        </div>
        <div className="user-row">
          <div className="avatar">{initials}</div>
          <div className="user-info"><b>{user.displayName || 'Team member'}</b><small>{user.email || user.phone}</small></div>
          <button className="icon-btn" type="button" onClick={logout} aria-label="Sign out"><LogOut size={17} /></button>
        </div>
      </div>
    </aside>
  );
}
